// POST /api/turn for a World Story (ADR-0006; contract: TURN.md). propose → accept → judge → write → check → append.
// A turn is appended whole once it is settled, so it is recorded entire or not at all: a request that dies leaves the
// log as it was, and there is no open turn to close.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FeedItem, PlayerView, TurnRequest } from '../packages/schema/index.js';
import {
  accept, belongs, checkInput, cutLeaks, dueScene, faults, fold, happen, nextHint, noted, play, proposeInput, settleFacts, worldCues, worldFeed, worldView, writeInput,
  WorldStory, type Problem, type Scene, type World, type WorldEvent, type WorldTurned,
} from '../packages/world/index.js';
import { paragraphed } from '../packages/ai/gate.js';
import { isQuestion } from '../packages/ai/selection.js';
import type { WorldAi } from '../packages/ai/world.js';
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
    // The store types its payloads as the older engine's; a World Story's log holds only WorldEvents.
    const prior = inv!.events.map(e => e.payload as unknown as WorldEvent);
    if ('resume' in body) return reply([{ kind: 'resume', investigationId: id, name: inv!.name, feed: worldFeed(story, prior), view: worldView(story, prior), busy: false }]);

    const w = fold(story, prior);
    let event: WorldEvent;
    if ('hint' in body) {
      const h = nextHint(story, w);
      if (!h) return refuse(404, 'no hint now');
      event = { kind: 'WorldHint', hint: h.id };
    } else {
      if (w.ended) return refuse(410, 'This part of the story has ended.');
      const played = await playTurn(story, w, 'text' in body ? body.text : null, deps.ai);
      if (!played) return refuse(503, 'The story could not go on just then, and nothing was lost. Try that again.');
      event = played;
    }
    await append(deps.store, id, inv!.events.length, event.kind === 'WorldTurned' ? w.turn + 1 : w.turn, event);
    return turned(story, id, prior, event);
  } catch (err) {
    if (err instanceof SeqConflict) return refuse(409, 'another request got there first; try again');
    console.error('api/turn world:', err);
    return refuse(500, 'the turn could not be resolved');
  }
}

/** One turn, settled. `line` null lets time pass. Null when the AI gave nothing to go on. */
export async function playTurn(story: WorldStory, w: World, line: string | null, ai: WorldAi): Promise<WorldTurned | null> {
  const signal = AbortSignal.timeout(TURN_MS);
  const ms: Record<string, number> = {};
  const timed = async <T>(job: string, run: Promise<T>): Promise<T> => { const t = Date.now(); const out = await run; ms[job] = (ms[job] ?? 0) + Date.now() - t; return out; };

  // What happens.
  const asked = { line, asks: line !== null && isQuestion(line), press: line === null || w.quiet >= story.quietTurns, due: dueScene(story, w, w.turn + 1), lot: { occupationBegins: draw([...'ABCDFGHLMNOPRSTUVW']), tellingSignIn: draw(SIGNS) } };
  const first = await timed('propose', ai.propose(proposeInput(story, w, asked, []), signal));
  if (!first) return null;
  let { did, refused } = accept(story, w, asked, first);
  const all = [...refused];
  if (refused.length) {
    const second = await timed('propose', ai.propose(proposeInput(story, w, asked, refused), signal));
    if (second) { ({ did, refused } = accept(story, w, asked, second)); all.push(...refused); }
  }

  // Whether an answer is right. One that is none commits nothing: the player is asked for it plainly.
  const verdicts: WorldTurned['verdicts'] = [];
  const must: string[] = [];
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

  // What follows of itself.
  const now = happen(story, w, { did, verdicts });
  const scenes: Scene[] = [];
  for (let after = now; scenes.length < MAX_SCENES;) {
    const next = dueScene(story, after, after.turn);
    if (!next || (next.private && Object.values(after.people).some(p => p.place === after.place && !belongs(story, after, p.id)))) break;
    // Nobody new to read: put off, but not for ever.
    if (next.reads && (next !== asked.due || (!did.newPeople.length && w.quiet < story.quietTurns))) break;
    // An answer nobody could rule on is not shut out by the same turn.
    if (next.closes?.some(c => truths.some((t, i) => t.id === c && rulings[i] === null))) break;
    scenes.push(next);
    after = play(after, next, after.turn);
  }
  must.push(...scenes.flatMap(s => s.must ?? []));

  // The passage, and an editor's eye on it before the player's.
  const given = writeInput(story, w, now, line, did, must, scenes);
  const shown = given.readStraightAfter ?? '', about = did.about.map(a => a.id);
  const draft = paragraphed(await timed('write', ai.write(given, signal)));
  if (!draft) return null;
  const read = async (passage: string) => {
    const reading = await timed('check', ai.check(checkInput(story, now, given, passage), signal));
    return { passage, problems: [...faults(story, now, passage, line, shown, about), ...(reading?.problems ?? [])], learned: reading?.learned ?? [] };
  };
  let best = await read(draft);
  const caught: Problem[] = best.problems;
  if (caught.length) {
    const mended = paragraphed(await timed('write', ai.write(given, signal, { draft, problems: caught })));
    if (mended) { const again = await read(mended); if (again.problems.length <= caught.length) best = again; }
  }
  const passage = cutLeaks(story, now, best.passage, line, about);
  if (!passage && !scenes.some(s => s.lines?.length)) return null;
  if (all.length || caught.length) console.info('api/turn world:', JSON.stringify({ refused: all, caught, left: best.problems }));
  return { kind: 'WorldTurned', text: line, did, verdicts, scenes: scenes.map(s => s.id), passage, learned: settleFacts(story, now, best.learned, line), notes: { refused: all, caught, left: best.problems, ms } };
}

async function append(store: InvestigationStore, id: string, seq: number, turn: number, payload: WorldEvent): Promise<void> {
  await store.append(id, [{ seq, turn, payload: payload as never }]);
}

function turned(story: WorldStory, id: string, prior: WorldEvent[], event: WorldEvent): Response {
  const log = [...prior, event];
  const feed: FeedItem[] = worldFeed(story, log).slice(worldFeed(story, prior).length);
  const view: PlayerView = worldView(story, log);
  return reply([
    ...(event.kind === 'WorldHint' ? [] : [{ kind: 'turn', investigationId: id, cues: worldCues(story, event), diary: noted(story, event) }]),
    { kind: 'done', narrated: { text: event.kind === 'WorldTurned' ? event.passage : '', beats: [] }, observations: [], view, feed },
  ]);
}

const reply = (lines: object[], status = 200) => new Response(lines.map(l => JSON.stringify(l) + '\n').join(''), { status, headers: NDJSON });
const refuse = (status: number, message: string) => reply([{ kind: 'error', message }], status);
