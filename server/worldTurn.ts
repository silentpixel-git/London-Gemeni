// POST /api/turn for a World Story (ADR-0006; contract: TURN.md). decide → accept → tell, in one reply → check → append.
// When the passage cannot come with the decision, judge and write come between.
// The passage is shown a paragraph at a time as it is written; the AI's check of it runs while the player reads.
// A turn is appended whole once it is settled, so it is recorded entire or not at all: a request that dies leaves the
// log as it was, and there is no open turn to close.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { backs, type FeedItem, type PlayerView, type TurnRequest } from '../packages/schema/index.js';
import {
  accept, belongs, checkInput, cutLeaks, dueScene, faults, fold, happen, nextHint, noted, play, tellInput, settleFacts, soundFacts, worldCues, worldFeed, worldView, writeInput,
  WorldStory, type Problem, type Proposal, type Scene, type Settled, type World, type WorldEvent, type WorldTurned, type WriteInput,
} from '../packages/world/index.js';
import { ParagraphStream, paragraphed } from '../packages/ai/gate.js';
import { isQuestion } from '../packages/ai/selection.js';
import type { WorldAi } from '../packages/ai/world.js';
import { leftPaths, moveTo, NO_SUCH_MOMENT, withBacks } from './goTo.js';
import { SeqConflict, type InvestigationStore, type StoredInvestigation } from './investigationStore.js';

const NDJSON = { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' };
/** Every AI call of a turn ends by then; the function itself is stopped at 60 s (vercel.json). */
const TURN_MS = 50_000;
/** Player lines the judge is given beside the one it judges. */
const RECENT_LINES = 4;
/** Scenes that may follow one another in a turn. */
const MAX_SCENES = 3;

export interface WorldDeps { store: InvestigationStore; ai: WorldAi; ownerId?: string | null }

const SIGNS = ['how they walk or stand', 'their hands', 'their shoes', 'something they carry', 'how a garment is worn, cut or mended', 'their hair or face', 'a habit they have when they think nobody is looking', 'how the people near them treat them', 'what their eyes keep going to'];
const draw = <T>(from: T[]): T => from[Math.floor(Math.random() * from.length)];

/** World Stories by directory name, from roots tried in order; null for a missing one or one in the older format. Parsed once per process. */
export function fileWorldLoader(roots: string[]): (storyId: string) => WorldStory | null {
  const cache = new Map<string, WorldStory | null>();
  return id => {
    if (!cache.has(id)) {
      const file = roots.map(r => join(r, id, 'story.json')).find(f => existsSync(f));
      const raw = file ? JSON.parse(readFileSync(file, 'utf8')) as { format?: string } : null;
      cache.set(id, raw?.format === 'world' ? WorldStory.parse(raw) : null);
    }
    return cache.get(id)!;
  };
}

/** `inv`: the loaded Investigation; absent on a start. */
export async function worldTurn(body: TurnRequest, story: WorldStory, inv: StoredInvestigation | null, deps: WorldDeps): Promise<Response> {
  try {
    if ('start' in body) {
      const { id } = await deps.store.create(body.start.storyId, body.start.name, deps.ownerId ?? null);
      const event: WorldEvent = { kind: 'WorldStarted', story: story.id };
      try {
        await append(deps.store, id, 0, 0, event);
      } catch (err) {
        await deps.store.remove(id).catch(e => console.error('api/turn start cleanup:', e));
        throw err;
      }
      return turned(story, id, [], event);
    }
    const id = body.investigationId;
    const prior = payloads(inv!.events);
    if ('resume' in body) return resumed(story, id, inv!);
    if ('goTo' in body) return await moveTo(deps.store, id, inv!, body.goTo) ? resumed(story, id, (await deps.store.load(id))!) : refuse(400, NO_SUCH_MOMENT);

    const w = fold(story, prior);
    let event: WorldEvent;
    if ('hint' in body) {
      const h = nextHint(story, w);
      if (!h) return refuse(404, 'no hint now');
      event = { kind: 'WorldHint', hint: h.id };
    } else {
      if (w.ended) return refuse(410, 'This part of the story has ended.');
      return await told(story, id, prior, inv!, w, 'text' in body ? body.text : null, deps);
    }
    await append(deps.store, id, inv!.rows.length, w.turn, event);
    return turned(story, id, prior, event);
  } catch (err) {
    if (err instanceof SeqConflict) return refuse(409, 'another request got there first; try again');
    console.error('api/turn world:', err);
    return refuse(500, 'the turn could not be resolved');
  }
}

/** A played turn. The answer starts with its first words, so a turn that comes to nothing before then is still refused with a status of its own. */
function told(story: WorldStory, id: string, prior: WorldEvent[], inv: StoredInvestigation, w: World, line: string | null, deps: WorldDeps): Promise<Response> {
  return new Promise(answer => {
    const encoder = new TextEncoder();
    let out: ReadableStreamDefaultController<Uint8Array> | undefined, gone = false;
    // A client that has gone must not cost the player the turn: stop sending, keep working, and the resume has it.
    const send = (l: object) => { if (!gone) try { out!.enqueue(encoder.encode(JSON.stringify(l) + '\n')); } catch { gone = true; } };
    const open = (e: Settled) => {
      if (out) return;
      answer(new Response(new ReadableStream<Uint8Array>({ start(c) { out = c; }, cancel() { gone = true; } }), { headers: NDJSON }));
      send(opening(story, id, e));
    };
    const fail = (status: number, message: string) => { if (out) send({ kind: 'error', message }); else answer(refuse(status, message)); };
    void (async () => {
      try {
        const event = await playTurn(story, w, line, deps.ai, (e, delta) => { open(e); send({ kind: 'text', delta }); });
        if (!event) return fail(503, 'The story could not go on just then, and nothing was lost. Try that again.');
        await append(deps.store, id, inv.rows.length, w.turn + 1, event);
        open(event);
        send(done(story, prior, event, inv.events.at(-1)!.seq));
      } catch (err) {
        if (err instanceof SeqConflict) return fail(409, 'another request got there first; try again');
        console.error('api/turn world:', err);
        fail(500, 'The turn could not be recorded, so it did not happen. Try that again.');
      } finally {
        try { out?.close(); } catch { /* the client cancelled */ }
      }
    })();
  });
}

/** One turn, settled. `line` null lets time pass; `show` is given the passage as it may be read. Null when the AI gave nothing to go on. */
export async function playTurn(story: WorldStory, w: World, line: string | null, ai: WorldAi, show: (turn: Settled, delta: string) => void = () => {}): Promise<WorldTurned | null> {
  const signal = AbortSignal.timeout(TURN_MS);
  const ms: Record<string, number> = {};
  const timed = async <T>(job: string, run: Promise<T>): Promise<T> => { const t = Date.now(); const out = await run; ms[job] = (ms[job] ?? 0) + Date.now() - t; return out; };

  // What happens.
  const asked = { line, asks: line !== null && isQuestion(line), press: line === null || w.quiet >= story.quietTurns, due: dueScene(story, w, w.turn + 1), lot: { occupationBegins: draw([...'ABCDFGHLMNOPRSTUVW']), tellingSignIn: draw(SIGNS) } };

  // Set once a decision is in, and again if it is asked for twice or an answer in it is judged.
  let raw: Proposal | undefined, did!: Proposal, now!: World, scenes: Scene[] = [], given!: WriteInput, settled!: Settled;
  const all: string[] = [];
  /** What follows of itself from what was decided, and what a passage of it is written from. */
  const settle = (verdicts: WorldTurned['verdicts'], must: string[], unruled: string[]) => {
    now = happen(story, w, { did, verdicts });
    scenes = [];
    for (let after = now; scenes.length < MAX_SCENES;) {
      const next = dueScene(story, after, after.turn);
      if (!next || (next.private && Object.values(after.people).some(p => p.place === after.place && !belongs(story, after, p.id)))) break;
      // Nobody new to read: put off, but not for ever.
      if (next.reads && (next !== asked.due || (!did.newPeople.length && w.quiet < story.quietTurns))) break;
      // An answer nobody could rule on is not shut out by the same turn.
      if (next.closes?.some(c => unruled.includes(c))) break;
      scenes.push(next);
      after = play(after, next, after.turn);
    }
    given = writeInput(story, w, now, line, did, [...must, ...scenes.flatMap(s => s.must ?? [])], scenes);
    settled = { kind: 'WorldTurned', did, verdicts, scenes: scenes.map(s => s.id) };
  };

  // The passage is shown a paragraph at a time. One waits for the next while code finds fault with what has come so far;
  // for that, a word that gives any truth away is a fault whoever it is said of, since what follows may yet say who is meant.
  const anyone = story.truths.map(t => t.person);
  const wrong = (passage: string, about: string[]) => faults(story, now, passage, line, given.readStraightAfter ?? '', about);
  /** Whoever decides knows more than may be told. A passage that says what the decision itself would be refused for, or tells a sign it does not list, says too much. */
  const overtold = (passage: string): Problem[] => {
    const as = accept(story, w, asked, { ...raw!, outcome: passage });
    const signs = as.did.signs.filter(s => !did.signs.includes(s));
    return [...as.refused, ...(signs.length ? ['It tells of something the player has not noticed.'] : [])].map(why => ({ kind: 'leak', quote: '', why }));
  };
  let shown = '', written = '', together = false;
  const give = (upTo: string) => { if (upTo.length > shown.length) { show(settled, upTo.slice(shown.length)); shown = upTo; } };
  let paragraphs = new ParagraphStream();
  const onText = (delta: string) => {
    written += paragraphs.push(delta);
    const whole = written.slice(0, Math.max(0, written.lastIndexOf('\n\n')));
    if (whole.length > shown.length && !wrong(whole, anyone).length && !(together && overtold(whole).length)) give(whole);
  };

  // What happens, and the passage with it when nothing stands in the way: a refusal, an answer to be judged, a scene that was not foreseen.
  const decided = (turn: Proposal) => {
    const { did: fit, refused } = accept(story, w, asked, turn);
    raw = turn; did = fit; all.push(...refused); why = refused;
    settle([], [], []);
    return together = !refused.length && !did.answers.length && scenes.length === (asked.due ? 1 : 0) && scenes[0] === asked.due;
  };
  let why: string[] = [];
  let draft = paragraphed(await timed('tell', ai.tell(tellInput(story, w, asked, []), signal, decided, onText)));
  if (!raw) return null;
  if (why.length) draft = paragraphed(await timed('tell', ai.tell(tellInput(story, w, asked, why), signal, decided, onText)));

  const over = together && draft ? overtold(draft) : [];
  if (!shown && (!draft || over.length)) {
    together = false;
    written = '';
    paragraphs = new ParagraphStream();
    // Whether an answer is right. One that is none commits nothing: the player is asked for it plainly.
    const verdicts: WorldTurned['verdicts'] = [], must: string[] = [];
    const truths = story.truths.flatMap(t => { const a = did.answers.find(x => x.truth === t.id); return a ? [{ ...t, said: a.said }] : []; });
    const rulings = truths.length ? await timed('judge', Promise.all(truths.map(t => ai.judge({
      text: t.said, recentTexts: w.told.flatMap(x => (x.line ? [x.line] : [])).slice(-RECENT_LINES), subject: w.people[t.person].name, answer: t.answer, question: t.question,
    }, signal)))) : [];
    truths.forEach((t, i) => {
      if (rulings[i] === 'right' || rulings[i] === 'wrong') {
        verdicts.push({ truth: t.id, right: rulings[i] === 'right' });
        must.push(...(rulings[i] === 'right' ? t.right : t.wrong));
      } else must.push(`Nobody takes this for an answer yet. The question is put plainly: ${t.question}`);
    });
    settle(verdicts, must, truths.filter((_, i) => rulings[i] === null).map(t => t.id));
    draft = paragraphed(await timed('write', ai.write(given, signal, undefined, onText)));
  }

  const about = did.about.map(a => a.id), beyond = together && over.length > 0;
  const caught: Problem[] = draft ? [...wrong(draft, about), ...over] : shown ? [{ kind: 'unfinished', quote: shown.slice(-60), why: 'It breaks off there.' }] : [];
  // One that says too much is never read, whole or in part, beyond what has been shown.
  let passage = beyond ? shown : draft || shown;
  // Written again only while nothing has been read, or when what has been read cannot go on.
  if ((draft && wrong(draft, about).length && !shown) || (shown && (!draft || beyond))) {
    const mended = paragraphed(await timed('write', ai.write(given, signal, { draft: passage, problems: caught })));
    if (mended && (!draft || beyond || wrong(mended, about).length <= caught.length)) passage = mended;
    passage = cutLeaks(story, now, passage, line, about);
  } else if (caught.some(p => p.kind === 'leak')) {
    passage = [shown, cutLeaks(story, now, draft.slice(shown.length).trim(), line, anyone)].filter(Boolean).join('\n\n');
  }
  if (!passage && !scenes.some(s => s.lines?.length)) return null;
  // A passage that was written again replaces what was shown, with the turn's feed.
  if (passage.startsWith(shown)) give(passage);

  // An editor's eye on it while the player reads. What it finds stays as it was read, and whoever goes on from the passage is told (state.ts).
  const reading = passage ? await timed('check', ai.check(checkInput(story, now, given, passage), signal)) : null;
  const found = reading?.problems ?? [], left = [...(passage ? wrong(passage, about) : []), ...found];
  if (all.length || caught.length || left.length) console.info('api/turn world:', JSON.stringify({ refused: all, caught, left }));
  return { ...settled, text: line, passage, learned: settleFacts(story, now, soundFacts(reading?.learned ?? [], found), line), notes: { refused: all, caught: [...caught, ...found], left, ms } };
}

async function append(store: InvestigationStore, id: string, seq: number, turn: number, payload: WorldEvent): Promise<void> {
  await store.append(id, [{ seq, turn, payload: payload as never }]);
}

function turned(story: WorldStory, id: string, prior: WorldEvent[], event: WorldEvent): Response {
  return reply([...(event.kind === 'WorldHint' ? [] : [opening(story, id, event)]), done(story, prior, event)]);
}

function opening(story: WorldStory, id: string, event: Settled | WorldEvent): object {
  return { kind: 'turn', investigationId: id, cues: worldCues(story, event), diary: noted(story, event) };
}

/** `back`: the row a played turn went on from. */
function done(story: WorldStory, prior: WorldEvent[], event: WorldEvent, back?: number): object {
  const log = [...prior, event];
  const feed: FeedItem[] = worldFeed(story, log).slice(worldFeed(story, prior).length);
  const view: PlayerView = worldView(story, log);
  return { kind: 'done', narrated: { text: event.kind === 'WorldTurned' ? event.passage : '', beats: [] }, observations: [], view, feed: back === undefined ? feed : withBacks(feed, [back]) };
}

/** The store types its payloads as the older engine's; a World Story's log holds only WorldEvents. */
const payloads = (path: StoredInvestigation['events']) => path.map(e => e.payload as unknown as WorldEvent);

/** The whole feed, the current view and the paths left behind. */
function resumed(story: WorldStory, id: string, inv: StoredInvestigation): Response {
  const log = payloads(inv.events);
  return reply([{ kind: 'resume', investigationId: id, name: inv.name, feed: withBacks(worldFeed(story, log), backs(inv.events)), view: worldView(story, log), busy: false,
    left: leftPaths(inv.left, path => fold(story, payloads(path)).clock) }]);
}

const reply = (lines: object[], status = 200) => new Response(lines.map(l => JSON.stringify(l) + '\n').join(''), { status, headers: NDJSON });
const refuse = (status: number, message: string) => reply([{ kind: 'error', message }], status);
