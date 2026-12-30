/**
 * scripts/qa-turn.ts
 *
 * Drives POST /api/turn (server/turn.ts, contract server/TURN.md) in-process
 * against the toy Story with the memory store and the `recorded` AI provider:
 * NDJSON line order, the Event log's seq series, replay across requests, the
 * player view and feed, resume, quiet Ticks, Ticks, errors, an out-of-set Selection, both gate rejection
 * branches, the exact-command fast path, and one-turn-at-a-time (409 on an
 * open turn, a lost seq race, a failed or stale turn closed). No key, no network.
 *
 * The recordings in packages/ai/recordings/toy are authored here: the
 * Selections and prose below are the hand-written answers, and
 *   npx tsx scripts/qa-turn.ts --author
 * rewrites the recording files from them (needed whenever the engine or the
 * projections change what a turn's input looks like, since keys hash it).
 */

import { join } from 'node:path';
import { rmSync } from 'node:fs';
import type { CandidateSet, EventPayload, FeedItem, NarrationContext, NarrationResult, PlayerView, Selection } from '../packages/schema/index.js';
import { candidates, exactSelection, initialState, replay } from '../packages/engine/index.js';
import { recorded, recording } from '../packages/ai/recorded.js';
import type { Ai } from '../packages/ai/types.js';
import { memoryStore, SeqConflict, type InvestigationStore } from '../server/investigationStore.js';
import { clientCues, fileStoryLoader, handleTurn, STALE_TURN_MS, type TurnDeps } from '../server/turn.js';

const RECORDINGS = join('packages', 'ai', 'recordings', 'toy');
const AUTHOR = process.argv.includes('--author');
const loadStory = fileStoryLoader([join('stories'), join('packages', 'schema', 'fixtures')]);
const story = loadStory('toy')!; // the toy fixture's directory; its story id is locked_study

// ── The authored answers ────────────────────────────────────────────────────

const SELECTIONS: Record<string, Selection> = {
  'look around': { kind: 'intent', verb: 'look' },
  'ask the housekeeper about the key': { kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' },
  'open the clock': { kind: 'intent', verb: 'open', target: 'hall_clock' },
  'take the key': { kind: 'intent', verb: 'take', target: 'brass_key' },
  // A model that names something not in the Candidate Set.
  'light the lamp': { kind: 'intent', verb: 'use', target: 'ghost_lamp' },
};

const INVENTED = 'Lestrade';
const PROSE = {
  opening: 'The house is dark when you arrive. In the hall a long-case clock ticks, and the housekeeper watches you from the foot of the stairs.',
  look: 'Cold tiles, a worn mat before the study door, and the clock. The housekeeper says the master would not have wanted strangers here.',
  ask: 'She hesitates, then tells you: the master kept the study key inside the long-case clock.',
  open: 'The little door below the face swings open. Exactly where she said it would be.',
  take: 'You take the brass key. It is worn bright at the bow.',
  tick: 'The clock ticks on. A cat crosses the hall without looking at you.',
  rejected: 'You reach for a lamp that is not there.',
  retry: 'You look again: tiles, the mat, the clock, and the housekeeper by the stairs.',
};

function authoredNarration(ctx: NarrationContext): NarrationResult {
  const kinds = new Set(ctx.events.map(e => e.kind));
  if (ctx.beats.some(b => b.includes(INVENTED))) return { prose: PROSE.retry, observations: [] };
  if (ctx.mode === 'opening') {
    return { prose: PROSE.opening, observations: [{ key: 'hall_tiles_cold', subject: 'hall', text: 'The hall tiles are cold enough to feel through a boot.' }] };
  }
  if (kinds.has('TickResolved')) return { prose: PROSE.tick, observations: [] };
  if (kinds.has('IntentRejected')) return { prose: PROSE.rejected, observations: [] };
  if (kinds.has('Taken')) return { prose: PROSE.take, observations: [] };
  if (kinds.has('Opened')) return { prose: PROSE.open, observations: [] };
  if (kinds.has('FactDisclosed')) return { prose: PROSE.ask, observations: [] };
  if (kinds.has('Looked')) return { prose: PROSE.look, observations: [] };
  throw new Error(`no authored narration for ${ctx.mode} ${[...kinds].join(',')}`);
}

const author: Ai = {
  async select(input) {
    const s = SELECTIONS[input.text];
    if (!s) throw new Error(`no authored selection for ${JSON.stringify(input.text)}`);
    return s;
  },
  async *narrate(ctx) {
    yield { kind: 'done', result: authoredNarration(ctx) };
  },
};

if (AUTHOR) rmSync(RECORDINGS, { recursive: true, force: true });
const inner: Ai = AUTHOR ? recording(author, RECORDINGS) : recorded(RECORDINGS);
let selectCalls = 0;
const ai: Ai = { select: input => { selectCalls++; return inner.select(input); }, narrate: ctx => inner.narrate(ctx) };

// ── Harness ─────────────────────────────────────────────────────────────────

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${ok || !detail ? '' : `\n       ${detail}`}`);
}

type Line = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function post(body: unknown, deps: Partial<TurnDeps> & { store: InvestigationStore }) {
  const known = (body as { investigationId?: string }).investigationId;
  const before = known ? (await deps.store.load(known))?.events.length ?? 0 : 0;
  const res = await handleTurn(
    new Request('http://localhost/api/turn', { method: 'POST', body: JSON.stringify(body) }),
    { ai, loadStory, newSeed: () => 42, ...deps },
  );
  const lines: Line[] = (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
  const turn = lines.find(l => l.kind === 'turn');
  const done = lines.find(l => l.kind === 'done');
  const texts = lines.filter(l => l.kind === 'text').map(l => l.delta as string);
  // The client is not told the engine's Events, so QA reads them from the stored log: the rows this request added, minus the Narrated that closes them.
  let engine: { events: EventPayload[]; seqFrom: number } | undefined;
  const id = (turn?.investigationId ?? (body as { investigationId?: string }).investigationId) as string | undefined;
  if (res.status === 200 && id && !('resume' in (body as object))) {
    const rows = (await deps.store.load(id))?.events ?? [];
    const from = Math.max(0, before);
    const open = rows.findIndex((r, i) => i >= from && r.payload.kind !== 'Narrated' && r.payload.kind !== 'ObservationRecorded');
    if (open >= 0) {
      const end = rows.findIndex((r, i) => i > open && r.payload.kind === 'Narrated');
      engine = { events: rows.slice(open, end < 0 ? undefined : end).map(r => r.payload), seqFrom: rows[open].seq };
    }
  }
  return { status: res.status, lines, turn, engine, done, streamed: texts.join(''), kinds: lines.map(l => l.kind as string) };
}

/** turn, then text*, then done: nothing else, nothing out of order. */
function wellOrdered(kinds: string[]): boolean {
  return /^turn(,text)*,done$/.test(kinds.join(','));
}

const ids = (xs: Array<{ id: string }> | undefined) => JSON.stringify((xs ?? []).map(x => x.id));
/** Every turn's own feed items, in order: a resume must render exactly these. */
const feedSoFar: FeedItem[] = [];
const keep = <T extends { done?: Line }>(r: T): T => { feedSoFar.push(...((r.done?.feed ?? []) as FeedItem[])); return r; };

async function logOf(store: InvestigationStore, id: string) {
  return (await store.load(id))!.events;
}

function consecutive(seqs: number[]): boolean {
  return seqs.every((s, i) => s === i);
}

const eventKinds = (r: { engine?: { events: EventPayload[] } }) => (r.engine?.events ?? []).map(e => e.kind);

// ── The playthrough ─────────────────────────────────────────────────────────

const store = memoryStore();

const start = keep(await post({ start: { storyId: 'toy', name: 'QA' } }, { store }));
const id = start.turn?.investigationId as string;
check('start: 200 and NDJSON in order turn → text → done', start.status === 200 && wellOrdered(start.kinds), start.kinds.join(','));
check('start: the stored log opens with InvestigationStarted(locked_study) at seq 0, and the turn line names the new id',
  start.engine?.seqFrom === 0 && eventKinds(start)[0] === 'InvestigationStarted'
  && (start.engine?.events[0] as { story?: string } | undefined)?.story === 'locked_study' && typeof id === 'string');
check('start: the opening is a turn, so the greeting Rule fires on it (ADR-0005)',
  (start.engine?.events ?? []).some(e => e.kind === 'RuleFired' && e.rule === 'greet_housekeeper')
  && (start.done?.narrated.beats as string[]).some(b => b.startsWith('The housekeeper says the master')), eventKinds(start).join(','));
// The authoring stub sends no text chunks; only replay streams.
if (!AUTHOR) check('start: streamed text is the narrated text', start.streamed === start.done?.narrated.text && start.streamed === PROSE.opening);
const startView = start.done?.view as PlayerView | undefined;
check('start: done.view is the opening view, by id and by name',
  startView?.act.id === 0 && startView.location.id === 'hall' && startView.location.name === 'The Hall' && startView.clock === 1230
  && startView.period.id === 'night' && startView.weather.id === 'foggy'
  && ids(startView.inventory) === '["matches"]' && ids(startView.persons) === '["housekeeper"]' && startView.ended === null
  && startView.exits.some(x => x.id === 'study_door' && x.name === 'study' && x.to === 'The Study'),
  JSON.stringify(startView));
check('start: the view holds no Story beyond names, and the diary only who was met (by alias)',
  !JSON.stringify(startView).includes('A cold tiled hall') && JSON.stringify(startView?.diary) === JSON.stringify({ acts: [{ id: 0, name: startView?.act.name, dateLabel: startView?.act.dateLabel }], clues: [], persons: [{ id: 'housekeeper', name: 'the housekeeper', told: [] }], documents: [] }),
  JSON.stringify(startView?.diary));
const startFeed = start.done?.feed as FeedItem[];
check('start: the feed is one prose block headed by the location and the act',
  startFeed.length === 1 && startFeed[0].kind === 'prose' && startFeed[0].location === 'The Hall' && startFeed[0].clock === 1230 && startFeed[0].act?.id === 0
  && startFeed[0].text === start.done?.narrated.text, JSON.stringify(startFeed));
check('start: the Observation is returned and logged',
  start.done?.observations.length === 1
  && (await logOf(store, id)).some(e => e.payload.kind === 'ObservationRecorded' && e.payload.observation.key === 'hall_tiles_cold'));

const callsBeforeLook = selectCalls;
const look = keep(await post({ investigationId: id, text: 'look around' }, { store }));
check('look: the feed is the player line, then prose headed by the location only',
  JSON.stringify((look.done?.feed as FeedItem[]).map(f => f.kind === 'prose' ? [f.kind, f.location ?? null, f.act ?? null] : [f.kind, 'text' in f ? f.text : ''])) === JSON.stringify([['player', 'look around'], ['prose', 'The Hall', null]]),
  JSON.stringify(look.done?.feed));
check('look: an exact command never reaches the selection model', selectCalls === callsBeforeLook);
check('look: NDJSON in order, the turn line before any text', look.status === 200 && wellOrdered(look.kinds), look.kinds.join(','));
const startRows = (start.engine?.events.length ?? 0) + 1 + (start.done?.observations.length ?? 0);
check(`look: seqFrom continues the log after start (${startRows} rows)`, look.engine?.seqFrom === startRows, String(look.engine?.seqFrom));
check('look: resolved as Looked, and the greeting does not repeat',
  eventKinds(look).includes('Looked') && !eventKinds(look).includes('RuleFired'), eventKinds(look).join(','));
check('look: Narrated carries the turn\'s Beats (the hall\'s own)',
  (look.done?.narrated.beats as string[]).some(b => b.includes('A cold tiled hall')), JSON.stringify(look.done?.narrated.beats));

const ask = keep(await post({ investigationId: id, text: 'ask the housekeeper about the key' }, { store }));
const askDiary = (ask.done?.view as PlayerView).diary;
check('ask: the diary gains the Clue, and the housekeeper by name with what she told',
  askDiary.clues.map(c => c.id).join() === 'clue_key' && askDiary.clues[0].act === 0
  && askDiary.persons.some(p => p.id === 'housekeeper' && p.name === 'Mrs. Hale' && p.told.length === 1), JSON.stringify(askDiary));
check('ask: prose with no scene header (nobody moved or looked)',
  (ask.done?.feed as FeedItem[]).some(f => f.kind === 'prose' && f.location === undefined));
check('ask: the housekeeper discloses key_in_clock to the player',
  (ask.engine?.events ?? []).some(e => e.kind === 'FactDisclosed' && e.fact === 'key_in_clock' && e.to === 'player'));

check('the turn line carries no Event payloads, only investigationId, cues and diary',
  [ask, look, start].every(r => Object.keys(r.turn ?? {}).sort().join() === 'cues,diary,investigationId,kind')
  && !JSON.stringify(ask.lines[0]).includes('RuleFired') && !JSON.stringify(start.lines[0]).includes('greet_housekeeper'), JSON.stringify(ask.lines[0]));
check('ask (a Clue): cues name the clue sound and the diary flag is set', ask.turn?.cues.join() === 'clue-discovered' && ask.turn?.diary === true, JSON.stringify(ask.turn));
check('look (a plain turn): no cues, no diary', look.turn?.cues.length === 0 && look.turn?.diary === false, JSON.stringify(look.turn));
const open = keep(await post({ investigationId: id, text: 'open the clock' }, { store }));
check('open: the clock opens, with the authored Beat',
  eventKinds(open).includes('Opened') && eventKinds(open).includes('BeatQueued'), eventKinds(open).join(','));

const clockBeforeTake = (open.done?.view as PlayerView).clock;
const take = keep(await post({ investigationId: id, text: 'take the key' }, { store }));
const carried = (r: { done?: Line }) => ((r.done?.view as PlayerView).inventory).map(i => i.id);
check('take: replayed from the log, the key is now carried',
  eventKinds(take).includes('Taken') && carried(take).includes('brass_key'), JSON.stringify(take.done?.view));
check('take: the clock advanced across requests', (take.done?.view as PlayerView).clock > clockBeforeTake && clockBeforeTake > 1230,
  `${clockBeforeTake} → ${(take.done?.view as PlayerView).clock}`);

check('take: cues name the pickup sound, and no diary entry', take.turn?.cues.join() === 'item-pickup' && take.turn?.diary === false, JSON.stringify(take.turn));
{
  // A Read adds to the diary only for an Object that has a document; a cue id is the Rule's sound with hyphens.
  const doc = story.objects.find(o => o.document)!;
  const plain = story.objects.find(o => !o.document)!;
  const got = (events: EventPayload[]) => JSON.stringify(clientCues(story, events));
  check('clientCues: Read of a document is a diary entry, Read of anything else is not, CuePlayed becomes a hyphenated id, ActEntered a bell',
    got([{ kind: 'Read', object: doc.id }]) === '{"cues":[],"diary":true}' && got([{ kind: 'Read', object: plain.id }]) === '{"cues":[],"diary":false}'
    && got([{ kind: 'CuePlayed', sound: 'pages_riffle' }, { kind: 'ActEntered', act: 1 }]) === '{"cues":["pages-riffle","act-bell"],"diary":false}', got([{ kind: 'Read', object: doc.id }]));
}
const tick = keep(await post({ investigationId: id, tick: true }, { store }));
check('tick: NDJSON in order and the turn is a TickResolved', wellOrdered(tick.kinds) && eventKinds(tick)[0] === 'TickResolved',
  eventKinds(tick).join(','));
check('tick: TickResolved is in the stored log', (await logOf(store, id)).some(e => e.payload.kind === 'TickResolved'));
check('tick: the key is still carried', carried(tick).includes('brass_key'));
check('tick: a Tick whose only news is a world event is not narrated; the feed shows the beat word for word, at the turn\'s clock, with no player line',
  JSON.stringify((tick.done?.feed as FeedItem[]).map(f => f.kind)) === '["world"]' && tick.done?.narrated.text === ''
  && ((tick.done?.feed as FeedItem[])[0] as { alone?: true }).alone === true
  && ((tick.done?.feed as FeedItem[])[0] as { clock?: number }).clock === (tick.done?.view as PlayerView).clock,
  JSON.stringify(tick.done?.feed));

{
  // A hint is not a turn: one HintShown row, no clock, no AI, and a done line whose feed is the hint alone.
  const rowsBefore = (await logOf(store, id)).length;
  const noAi = stubAi({ noSelect: true, narrate: async () => { throw new Error('a hint called the narrator'); } });
  const hinted = keep(await post({ investigationId: id, hint: true }, { store, ai: noAi }));
  const rows = await logOf(store, id);
  check('hint: 200 and a single done line whose feed is the first hint that holds, in the narrator\'s voice',
    hinted.status === 200 && hinted.kinds.join() === 'done' && JSON.stringify(hinted.done?.feed) === JSON.stringify([{ kind: 'hint', text: story.hints.find(h => h.id === 'look_twice')!.text }]),
    `${hinted.status} ${hinted.kinds.join()} ${JSON.stringify(hinted.done?.feed)}`);
  check('hint: one HintShown row, the clock unmoved, the view still offers a hint',
    rows.length === rowsBefore + 1 && rows.at(-1)?.payload.kind === 'HintShown' && consecutive(rows.map(e => e.seq))
    && (hinted.done?.view as PlayerView).clock === (tick.done?.view as PlayerView).clock && (hinted.done?.view as PlayerView).hint === true);
}

const bogus = keep(await post({ investigationId: id, text: 'light the lamp' }, { store }));
check('out-of-set Selection: 200, and IntentRejected rather than IntentSelected',
  bogus.status === 200 && wellOrdered(bogus.kinds) && eventKinds(bogus).includes('IntentRejected') && !eventKinds(bogus).includes('IntentSelected'),
  `${bogus.status} ${eventKinds(bogus).join(',')}`);

const log = await logOf(store, id);
check('the stored log has consecutive seq from 0', consecutive(log.map(e => e.seq)), log.map(e => e.seq).join(','));
check('the stored turn numbers never go backwards', log.every((e, i) => i === 0 || e.turn >= log[i - 1].turn));
const replayed = replay(story, log.map(e => e.payload));
const lastView = bogus.done?.view as PlayerView;
check('replaying the stored log gives the last done.view',
  replayed.location === lastView.location.id && replayed.clock === lastView.clock
  && JSON.stringify(Object.keys(replayed.objects).filter(o => replayed.objects[o].placement.kind === 'inventory').sort())
    === JSON.stringify(carried(bogus).sort()));

// ── Resume: a second browser renders what the first one saw ────────────────

const resumed = await post({ investigationId: id, resume: true }, { store });
const rline = resumed.lines[0];
check('resume: 200 and one resume line, nothing appended',
  resumed.status === 200 && resumed.kinds.join() === 'resume' && rline.busy === false && rline.name === 'QA'
  && (await logOf(store, id)).length === log.length, `${resumed.status} ${resumed.kinds.join(',')}`);
check('resume: the feed is exactly every turn\'s own feed, in order', JSON.stringify(rline.feed) === JSON.stringify(feedSoFar),
  `${(rline.feed as FeedItem[]).length} vs ${feedSoFar.length}`);
check('resume: the view is the last turn\'s view', JSON.stringify(rline.view) === JSON.stringify(lastView));

// ── Errors ──────────────────────────────────────────────────────────────────

const missing = await post({ investigationId: '00000000-0000-0000-0000-000000000000', text: 'look around' }, { store });
check('unknown investigation: 404 and a single error line',
  missing.status === 404 && missing.lines.length === 1 && missing.lines[0].kind === 'error', `${missing.status} ${missing.kinds.join(',')}`);

const noResume = await post({ investigationId: '00000000-0000-0000-0000-000000000000', resume: true }, { store });
check('resume of an unknown investigation: 404 and a single error line', noResume.status === 404 && noResume.kinds.join() === 'error');

const malformed = await post({ investigationId: id }, { store });
check('malformed request: 400 and a single error line',
  malformed.status === 400 && malformed.lines.length === 1 && malformed.lines[0].kind === 'error');

const noStory = await post({ start: { storyId: 'no_such_story', name: 'QA' } }, { store });
check('unknown story: 404 and a single error line', noStory.status === 404 && noStory.kinds.join() === 'error');

// ── The gate ────────────────────────────────────────────────────────────────

async function lookWithGate(gate: TurnDeps['gate']) {
  const s = memoryStore();
  const st = await post({ start: { storyId: 'toy', name: 'QA gate' } }, { store: s, gate });
  return post({ investigationId: st.turn?.investigationId, text: 'look around' }, { store: s, gate });
}

const once = await lookWithGate((_ctx, result) =>
  result.prose === PROSE.look ? { ok: false, inventions: [{ kind: 'name' as const, token: INVENTED }] } : { ok: true, inventions: [] });
check('gate rejects once: the retry\'s prose is the narrated text', once.done?.narrated.text === PROSE.retry, once.done?.narrated.text);
if (!AUTHOR) check('gate rejects once: only the first attempt streamed', once.streamed === PROSE.look && wellOrdered(once.kinds));

const gated: NarrationContext[] = [];
const always = await lookWithGate(ctx => {
  gated.push(ctx);
  return ctx.events.some(e => e.kind === 'Looked') ? { ok: false, inventions: [{ kind: 'name' as const, token: INVENTED }] } : { ok: true, inventions: [] };
});
// The retry's prompt names the rejected word; were the retry judged against that prompt, the word would license itself.
check('gate rejects twice: both attempts are judged against the turn\'s own context, not the retry prompt',
  gated.length >= 2 && gated.every(c => !c.beats.some(b => b.includes(INVENTED))), JSON.stringify(gated.map(c => c.beats[0])));
const fallbackBeats = always.done?.narrated.beats as string[];
check('gate rejects twice: falls back to the Beats then the engine line, no Observations',
  always.done?.narrated.text === `${fallbackBeats.join(' ')} You look around.` && fallbackBeats.length > 0 && always.done?.observations.length === 0,
  always.done?.narrated.text);

// ── Looking moves nothing ───────────────────────────────────────────────────
{
  const examine = async (...replies: string[]) => {
    let asked = 0;
    const narrator: TurnDeps['ai'] = { select: async () => ({ kind: 'intent', verb: 'examine', target: 'mat' }), narrate: async function* () {
      yield { kind: 'done' as const, result: { prose: replies[Math.min(asked++, replies.length - 1)], observations: [] } };
    } };
    const s = memoryStore();
    const st = await post({ start: { storyId: 'toy', name: 'QA looking' } }, { store: s, ai: { ...narrator, narrate: async function* () { yield { kind: 'done' as const, result: { prose: 'You arrive.', observations: [] } }; } } });
    const r = await post({ investigationId: st.turn?.investigationId, text: 'examine mat' }, { store: s, ai: narrator });
    return { text: r.done?.narrated.text as string, asked };
  };
  const GOOD = 'The doormat was coir, frayed at one corner, with nothing underneath but dust.';
  const BAD = 'I picked up the doormat, coir, frayed at one corner, with nothing underneath but dust.';
  const dropped = await examine(`${GOOD} I picked it up and shook it.`);
  check('looking: a sentence that picks the thing up is dropped, with no second call', dropped.text === GOOD && dropped.asked === 1, JSON.stringify(dropped));
  const retried = await examine(BAD, GOOD);
  check('looking: when that sentence carries the description, the narrator is asked once more', retried.text === GOOD && retried.asked === 2, JSON.stringify(retried));
  const twice = await examine(BAD);
  check('looking: wrong twice, the fallback prose still gives the description', twice.asked === 2 && twice.text.startsWith('Coir, frayed at one corner') && !/picked/.test(twice.text), JSON.stringify(twice));
}

// ── Shown lines are not told twice ──────────────────────────────────────────
{
  const SHOWN = 'She crossed to the window and drew the curtain against the dark.';
  const shows = { ...story, rules: [...story.rules, { id: 'curtain', trigger: { kind: 'action' as const, verb: ['take' as const, 'use' as const] }, once: false, effects: [{ kind: 'playBeat' as const, as: 'scene' as const, beats: [SHOWN] }] }] };
  const play = async (intent: object, prose: string) => {
    let asked = 0;
    const s = memoryStore();
    const loadStory = (id: string) => (id === 'toy' ? shows : null);
    const says = (p: string): TurnDeps['ai'] => ({ select: async () => ({ kind: 'intent', ...intent }) as never, async *narrate() { asked++; yield { kind: 'text' as const, delta: p }; yield { kind: 'done' as const, result: { prose: p, observations: [] } }; } });
    const gate = () => ({ ok: true, inventions: [] });
    const st = await post({ start: { storyId: 'toy', name: 'QA twice' } }, { store: s, ai: says('You arrive.'), loadStory, gate });
    asked = 0;
    const r = await post({ investigationId: st.turn?.investigationId, text: 'do it' }, { store: s, ai: says(prose), loadStory, gate });
    return { asked, streamed: r.streamed, kinds: ((r.done?.feed ?? []) as FeedItem[]).map(f => f.kind).join(), text: r.done?.narrated.text };
  };
  const used = await play({ verb: 'use', target: 'matches', secondary: 'mat' }, 'Never asked.');
  check('shown: a use its scene answers is not narrated as well', used.asked === 0 && used.text === '' && used.kinds === 'player,prose', JSON.stringify(used));
  const plain = await play({ verb: 'drop', target: 'matches' }, 'You set the matches down.');
  check('shown: a turn with nothing shown still streams', plain.streamed === 'You set the matches down.' && plain.asked === 1, JSON.stringify(plain));
}
{
  const LINE = 'A cold draught came under the door and the candle guttered.';
  const shows = { ...story, rules: [...story.rules, { id: 'draught', trigger: { kind: 'action' as const, verb: ['drop' as const] }, once: false, effects: [{ kind: 'playBeat' as const, as: 'world' as const, beats: [LINE] }] }] };
  const s = memoryStore();
  const loadStory = (id: string) => (id === 'toy' ? shows : null);
  const ai: TurnDeps['ai'] = { select: async () => ({ kind: 'intent', verb: 'drop', target: 'matches' }) as never, async *narrate() { yield { kind: 'text' as const, delta: LINE }; yield { kind: 'done' as const, result: { prose: LINE, observations: [] } }; } };
  const gate = () => ({ ok: true, inventions: [] });
  const st = await post({ start: { storyId: 'toy', name: 'QA echo' } }, { store: s, ai, loadStory, gate });
  const r = await post({ investigationId: st.turn?.investigationId, text: 'drop them' }, { store: s, ai, loadStory, gate });
  const feed = (r.done?.feed ?? []) as FeedItem[];
  check('shown: prose that only repeats the shown line is dropped, and never streamed', r.streamed === '' && r.done?.narrated.text === '' && feed.map(f => f.kind).join() === 'player,world', JSON.stringify([r.streamed, feed]));
}

// ── A quiet Tick ────────────────────────────────────────────────────────────

{
  // The toy's Act 0 Ticks always fire a Rule; without tick Rules nothing visible changes,
  // except a clock Rule authored here to fire on the first Tick (act 0 opens at 20:30).
  const chime = { id: 'quarter_chime', trigger: { kind: 'clock' as const, atMinutes: 1245, act: [0] }, once: true, effects: [{ kind: 'playBeat' as const, beats: ['The clock strikes the quarter.'] }] };
  const quietToy = { ...story, rules: [...story.rules.filter(r => r.trigger.kind !== 'tick'), chime] };
  const s = memoryStore();
  const loadQuiet = (storyId: string) => (storyId === 'toy' ? quietToy : null);
  let narrations = 0;
  const counting: Ai = { select: async () => ({ kind: 'none' }), async *narrate() { narrations++; yield { kind: 'done', result: { prose: 'Quiet.', observations: [] } }; } };
  const st = await post({ start: { storyId: 'toy', name: 'QA quiet' } }, { store: s, ai: counting, loadStory: loadQuiet, gate: () => ({ ok: true, inventions: [] }) });
  // The first Tick is not quiet: the quarter chimes. (The greeting fired on the opening turn.)
  const greeted = await post({ investigationId: st.turn?.investigationId, tick: true }, { store: s, ai: counting, loadStory: loadQuiet, gate: () => ({ ok: true, inventions: [] }) });
  check('quiet-story Tick with a Beat (a clock Rule) is still narrated', eventKinds(greeted).includes('BeatQueued') && greeted.done?.narrated.text === 'Quiet.', eventKinds(greeted).join(','));
  const before = narrations;
  const quiet = await post({ investigationId: st.turn?.investigationId, tick: true }, { store: s, ai: counting, loadStory: loadQuiet });
  const qlog = await logOf(s, st.turn?.investigationId);
  check('quiet Tick: no narration call, empty prose, empty feed, closed by an empty Narrated',
    quiet.status === 200 && wellOrdered(quiet.kinds) && narrations === before && quiet.done?.narrated.text === ''
    && (quiet.done?.feed as FeedItem[]).length === 0 && qlog.at(-1)?.payload.kind === 'Narrated'
    && eventKinds(quiet).includes('TickResolved'), `${quiet.kinds.join(',')} narrations ${narrations - before}`);
  check('quiet Tick: the clock still moved', (quiet.done?.view as PlayerView).clock > (greeted.done?.view as PlayerView).clock);
}

// ── A turn its shown lines carry ────────────────────────────────────────────

{
  // An examine whose whole description a Rule shows word for word: the narrator would only retell it.
  const clock = story.objects.find(o => o.id === 'hall_clock')!;
  const showClock = { id: 'clock_shown', trigger: { kind: 'action' as const, verb: ['examine' as const], target: ['hall_clock'] }, once: false, effects: [{ kind: 'playBeat' as const, as: 'scene' as const, beats: clock.beats }] };
  const shownToy = { ...story, rules: [...story.rules, showClock] };
  const loadShown = (storyId: string) => (storyId === 'toy' ? shownToy : null);
  let narrations = 0;
  const counting: Ai = {
    select: async () => ({ kind: 'intent', verb: 'examine', target: 'hall_clock' }),
    async *narrate() { narrations++; yield { kind: 'done', result: { prose: 'Prose.', observations: [] } }; },
  };
  let now = 1_000_000;
  let refuse = 0;
  const base = memoryStore(() => now);
  // A store that can refuse the row that closes a turn, as a dying function would leave it.
  const s: InvestigationStore = { ...base, append: async (id, rows) => {
    if (refuse > 0 && rows.some(r => r.payload.kind === 'Narrated')) { refuse--; throw new Error('store down'); }
    return base.append(id, rows);
  } };
  const deps = { store: s, ai: counting, loadStory: loadShown, gate: () => ({ ok: true, inventions: [] }), now: () => now };
  const st = await post({ start: { storyId: 'toy', name: 'QA shown' } }, deps);
  const invId = st.turn?.investigationId as string;
  const before = narrations;
  const looked = await post({ investigationId: invId, text: 'examine the long-case clock' }, deps);
  const feed = (looked.done?.feed ?? []) as FeedItem[];
  check('a turn its shown lines carry: no narration call, empty prose; its feed is the player\'s line, then the description',
    looked.status === 200 && wellOrdered(looked.kinds) && narrations === before && looked.done?.narrated.text === ''
    && feed.length === 2 && feed[0].kind === 'player' && feed[1].kind === 'prose' && feed[1].shown === true && !feed[1].alone && feed[1].text === clock.beats.join('\n\n'),
    `${looked.kinds.join(',')} narrations ${narrations - before} ${JSON.stringify(feed)}`);
  const resumed = await post({ investigationId: invId, resume: true }, deps);
  check('…and a reload renders the same feed', JSON.stringify((resumed.lines[0].feed as FeedItem[]).slice(-2)) === JSON.stringify(feed));
  // The closing row refused once: the stream's own close closes it. Refused twice: the next request's stale close does.
  refuse = 1;
  const once = await post({ investigationId: invId, text: 'examine the long-case clock' }, deps);
  refuse = 2;
  const broken = await post({ investigationId: invId, text: 'examine the long-case clock' }, deps);
  now += STALE_TURN_MS + 1;
  await post({ investigationId: invId, text: 'examine the long-case clock' }, deps);
  const log = await logOf(s, invId);
  const closes = log.filter(e => e.payload.kind === 'Narrated').map(e => (e.payload as { text: string }).text);
  check('a carried turn whose close failed is closed empty, by the stream or by the next request, never with fallback prose',
    once.kinds.includes('error') && broken.kinds.includes('error') && closes.length >= 4 && closes.slice(-4).every(t => t === '') && consecutive(log.map(e => e.seq)), JSON.stringify(closes));
}

// ── The exact-command fast path (ADR-0003) ──────────────────────────────────

const opening: CandidateSet = candidates(story, initialState(story, 42));
const exact = (text: string, set = opening) => JSON.stringify(exactSelection(text, set));
const MOVE_STUDY = JSON.stringify({ kind: 'intent', verb: 'move', exit: 'study_door' });
check('fast path: look, l, "Look around." and inventory, i, z',
  ['look', 'L', 'Look around.'].every(t => exact(t) === '{"kind":"intent","verb":"look"}')
  && ['inventory', 'i'].every(t => exact(t) === '{"kind":"intent","verb":"inventory"}') && exact('z') === '{"kind":"intent","verb":"wait"}');
check('fast path: an exit by any authored name, an abbreviation, or after "go"/"go to"',
  ['north', 'N', 'go north', 'Go to the study door', 'study'].every(t => exact(t) === MOVE_STUDY)
  && exact('e') === JSON.stringify({ kind: 'intent', verb: 'move', exit: 'garden_door' }));
check('fast path: declines an undeclared direction and anything that is not an exact command',
  ['south', 'open the clock', 'look at the clock', 'go'].every(t => exact(t) === 'null'));
check('fast path: declines a word that is also an Object\'s name, or that two exits share',
  exact('study', { ...opening, objects: [...opening.objects, { id: 'study_sign', name: 'Study', where: 'here', description: [] }] }) === 'null'
  && exact('north', { ...opening, exits: [...opening.exits, { id: 'trapdoor', names: ['north'] }] }) === 'null');

// ── One turn at a time ──────────────────────────────────────────────────────

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => (resolve = r));
  return { promise, resolve };
}
const passGate: TurnDeps['gate'] = () => ({ ok: true, inventions: [] });
const QUIET: NarrationResult = { prose: 'Quiet.', observations: [] };

/** The authored Selections, with hooks to hold a request inside select or narrate. */
function stubAi(hooks: { beforeSelect?: () => Promise<void>; narrate?: () => Promise<NarrationResult>; noSelect?: boolean } = {}): Ai {
  return {
    async select(input) {
      if (hooks.noSelect) throw new Error(`select called for ${JSON.stringify(input.text)}`);
      await hooks.beforeSelect?.();
      return SELECTIONS[input.text] ?? { kind: 'none' };
    },
    async *narrate() {
      yield { kind: 'done', result: hooks.narrate ? await hooks.narrate() : QUIET };
    },
  };
}

async function startWith(s: InvestigationStore, extra: Partial<TurnDeps> = {}) {
  const st = await post({ start: { storyId: 'toy', name: 'QA turns' } }, { store: s, ai: stubAi(), gate: passGate, ...extra });
  return st.turn?.investigationId as string;
}
const kindsIn = async (s: InvestigationStore, invId: string) => (await logOf(s, invId)).map(e => e.payload.kind);
const isError = (r: { status: number; kinds: string[] }, status: number) => r.status === status && r.kinds.join() === 'error';

{
  const s = memoryStore();
  const invId = await startWith(s);
  const north = await post({ investigationId: invId, text: 'N' }, { store: s, ai: stubAi({ noSelect: true }), gate: passGate });
  check('fast path through the endpoint: "N" tries the locked study door with no select call',
    north.status === 200 && wellOrdered(north.kinds) && eventKinds(north).includes('MoveBlocked')
    && north.engine?.events.some(e => e.kind === 'IntentSelected' && e.exit === 'study_door'),
    `${north.status} ${eventKinds(north).join(',')}`);
}

{
  const s = memoryStore();
  const invId = await startWith(s);
  const started = deferred();
  const release = deferred();
  const slow = stubAi({ narrate: async () => { started.resolve(); await release.promise; return QUIET; } });
  const first = post({ investigationId: invId, text: 'look around' }, { store: s, ai: slow, gate: passGate });
  await started.promise;
  const second = await post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: stubAi(), gate: passGate });
  check('a turn while another is narrating: 409 and a single error line', isError(second, 409), `${second.status} ${second.kinds.join(',')}`);
  const hintWhileBusy = await post({ investigationId: invId, hint: true }, { store: s, ai: stubAi(), gate: passGate });
  check('a hint while a turn is narrating: 409 too', isError(hintWhileBusy, 409), `${hintWhileBusy.status} ${hintWhileBusy.kinds.join(',')}`);
  release.resolve();
  const done = await first;
  const log = await logOf(s, invId);
  check('…the narrating turn completes, and the log holds only its rows after the opening',
    done.status === 200 && wellOrdered(done.kinds) && consecutive(log.map(e => e.seq))
    && log.filter(e => e.payload.kind === 'TurnReceived').length === 1 && log.at(-1)?.payload.kind === 'Narrated');
}

{
  const s = memoryStore();
  const invId = await startWith(s);
  // Both requests load the same closed log, then both try to append at the same seq.
  const bothLoaded = deferred();
  let arrived = 0;
  const release = deferred();
  const racing = stubAi({
    beforeSelect: async () => { if (++arrived === 2) bothLoaded.resolve(); await bothLoaded.promise; },
    narrate: async () => { await release.promise; return QUIET; },
  });
  const a = post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: racing, gate: passGate });
  const b = post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: racing, gate: passGate });
  // The loser retries, finds the winner's turn open, and is refused before the winner narrates.
  const settled = await Promise.race([a, b]);
  release.resolve();
  const results = [await a, await b];
  const log = await logOf(s, invId);
  check('two turns racing for one seq: one 200, one 409 (not a 500)',
    isError(settled, 409) && results.filter(r => r.status === 200).length === 1, results.map(r => r.status).join(','));
  check('…and the clock was opened once, with seq unbroken',
    consecutive(log.map(e => e.seq)) && log.filter(e => e.payload.kind === 'Opened').length === 1);
}

{
  const s = memoryStore();
  const invId = await startWith(s);
  const failing = stubAi({ narrate: async () => { throw new Error('provider down'); } });
  const broken = await post({ investigationId: invId, text: 'look around' }, { store: s, ai: failing, gate: passGate });
  const kinds = await kindsIn(s, invId);
  check('narration fails: an error line after events, and the turn is closed with its Beats',
    broken.kinds.join() === 'turn,error' && kinds.at(-1) === 'Narrated'
    && ((await logOf(s, invId)).at(-1)?.payload as { text: string }).text.includes('A cold tiled hall'), `${broken.kinds.join(',')} / ${kinds.join(',')}`);
  const next = await post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: stubAi(), gate: passGate });
  check('…so the next turn is not refused', next.status === 200 && eventKinds(next).includes('Opened'), `${next.status}`);
}

{
  let now = 1_000_000;
  const s = memoryStore(() => now);
  const invId = await startWith(s, { now: () => now });
  const started = deferred();
  const hung = stubAi({ narrate: () => { started.resolve(); return new Promise<NarrationResult>(() => {}); } });
  void post({ investigationId: invId, text: 'look around' }, { store: s, ai: hung, gate: passGate, now: () => now });
  await started.promise;
  const early = await post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: stubAi(), gate: passGate, now: () => now });
  now += STALE_TURN_MS + 1;
  const late = await post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: stubAi(), gate: passGate, now: () => now });
  const log = await logOf(s, invId);
  const lookAt = log.findIndex(e => e.payload.kind === 'Looked');
  const nextTurn = log.findIndex((e, i) => i > lookAt && e.payload.kind === 'TurnReceived');
  check('a turn whose request died: 409 while fresh, then closed with its Beats by the next request after the stale limit',
    isError(early, 409) && late.status === 200 && eventKinds(late).includes('Opened') && consecutive(log.map(e => e.seq))
    && log[nextTurn - 1]?.payload.kind === 'Narrated' && late.engine?.seqFrom === nextTurn,
    `${early.status} ${late.status} ${log.map(e => e.payload.kind).join(',')}`);
}

// ── Going back ──────────────────────────────────────────────────────────────

{
  const s = memoryStore();
  const invId = await startWith(s);
  const play = (text: string) => post({ investigationId: invId, text }, { store: s, ai: stubAi(), gate: passGate });
  await play('look around');
  const to = (await s.load(invId))!.events.at(-1)!.seq;
  await play('open the clock');
  const wentBack = (await s.load(invId))!.rows.length;
  await s.append(invId, [{ seq: wentBack, turn: 0, payload: { kind: 'WentBack', to } }]);
  const next = await play('take the key');
  const inv = (await s.load(invId))!;
  check('a turn after going back is written after the whole log', next.status === 200 && consecutive(inv.rows.map(e => e.seq)) && inv.rows.length > wentBack + 1, `${next.status} ${inv.rows.length}`);
  check('…and is played from the earlier moment: the clock was never opened, so the key cannot be taken',
    !inv.events.some(e => (e.seq > to && e.seq <= wentBack) || e.payload.kind === 'Opened' || e.payload.kind === 'Taken') && inv.events.at(-1)!.payload.kind === 'Narrated', inv.events.map(e => e.payload.kind).join());
  check('…and what was left is kept whole', inv.left.length === 1 && inv.left[0].some(e => e.payload.kind === 'Opened'));
}

{
  // The same through the endpoint, as the player does it.
  let now = 1_000_000, asked = 0;
  const s = memoryStore(() => now);
  const invId = await startWith(s, { now: () => now });
  const stub = stubAi({ narrate: async () => { asked++; return QUIET; } });
  const deps = { store: s, ai: stub, gate: passGate, now: () => now };
  const play = (text: string) => post({ investigationId: invId, text }, deps);
  const go = (to: number, more: Partial<TurnDeps> = {}) => post({ investigationId: invId, goTo: to }, { ...deps, ...more });
  const whole = async () => (await post({ investigationId: invId, resume: true }, deps)).lines[0];
  const rows = async () => (await s.load(invId))!.rows.length;
  const lineOf = (feed: FeedItem[], text: string) => feed.find(f => f.kind === 'player' && f.text === text) as { back?: number } | undefined;

  await play('look around');
  const atLook = await whole();
  const opened = await play('open the clock');
  const taken = await play('take the key');
  const full = await whole();
  const back = lineOf(opened.done!.feed, 'open the clock')?.back;
  check('a player line says where going back to it leads, the same in its turn and in a resume',
    back === (await logOf(s, invId)).find(e => e.payload.kind === 'TurnReceived' && e.payload.text === 'open the clock')!.seq - 1
    && lineOf(full.feed, 'open the clock')?.back === back && lineOf(full.feed, 'take the key')?.back === lineOf(taken.done!.feed, 'take the key')?.back, String(back));
  check('with nothing left behind, a resume lists no paths', JSON.stringify(full.left) === '[]');

  const tip = (await logOf(s, invId)).at(-1)!.seq, before = asked;
  const gone = await go(back!);
  check('going back answers as a resume: the feed, clock and diary of that moment, with no AI asked',
    gone.status === 200 && gone.kinds.join() === 'resume' && asked === before
    && JSON.stringify(gone.lines[0].feed) === JSON.stringify(atLook.feed) && JSON.stringify(gone.lines[0].view) === JSON.stringify(atLook.view), `${gone.status} ${gone.kinds.join()}`);
  check('…and lists what was left, by its clock and the last line typed there',
    JSON.stringify(gone.lines[0].left) === JSON.stringify([{ to: tip, clock: (full.view as PlayerView).clock, line: 'take the key' }]), JSON.stringify(gone.lines[0].left));
  const grown = await rows();
  const twice = await go(back!);
  check('pressed twice, it moves once: the log does not grow', twice.status === 200 && (await rows()) === grown && JSON.stringify(twice.lines[0]) === JSON.stringify(gone.lines[0]));

  const other = await play('look around');
  check('the turn played on from there says where going back to it leads', lineOf(other.done!.feed, 'look around')?.back === back);
  const stale = await go(lineOf(full.feed, 'take the key')!.back!);
  const staleFeed = stale.lines[0].feed as FeedItem[];
  check('an outdated tab goes to the moment it shows, on the path it shows',
    stale.status === 200 && JSON.stringify(staleFeed) === JSON.stringify((full.feed as FeedItem[]).slice(0, staleFeed.length)) && !!lineOf(staleFeed, 'open the clock') && !lineOf(staleFeed, 'take the key'));
  const returned = await go(tip);
  check('returning brings back exactly what was left, and keeps the other path',
    JSON.stringify(returned.lines[0].feed) === JSON.stringify(full.feed) && returned.lines[0].left.length === 1 && returned.lines[0].left[0].line === 'look around', JSON.stringify(returned.lines[0].left));

  const still = await rows();
  const quietErr = console.error; console.error = () => {};
  const nowhere = await go(99_999), middle = await go(tip - 1), nobody = await post({ investigationId: 'nobody', goTo: 1 }, deps);
  const lost = await go(back!, { store: { ...s, append: async (id, r) => { throw new SeqConflict(id, r[0].seq); } } });
  console.error = quietErr;
  check('a moment that is not one: 400; no such Investigation: 404; a lost race: 409; and nothing is recorded',
    isError(nowhere, 400) && isError(middle, 400) && isError(nobody, 404) && isError(lost, 409) && (await rows()) === still, [nowhere, middle, nobody, lost].map(r => r.status).join());

  const started = deferred();
  const hung = stubAi({ narrate: () => { started.resolve(); return new Promise<NarrationResult>(() => {}); } });
  void post({ investigationId: invId, text: 'look around' }, { ...deps, ai: hung });
  await started.promise;
  const early = await go(back!);
  now += STALE_TURN_MS + 1;
  const late = await go(back!);
  check('while a turn is being narrated: 409; once its request is known dead the turn is closed, and is among what was left',
    isError(early, 409) && late.status === 200 && JSON.stringify(late.lines[0].feed) === JSON.stringify(atLook.feed)
    && (await s.load(invId))!.left[0].at(-1)!.payload.kind === 'Narrated' && consecutive((await s.load(invId))!.rows.map(e => e.seq)), `${early.status} ${late.status}`);
}

// ── A turn is never silent ──────────────────────────────────────────────────

{
  // 'take the key' after opening the clock carries no authored Beat, so nothing but the engine's own line can be its prose.
  const setup = async (s: InvestigationStore) => {
    const invId = await startWith(s);
    await post({ investigationId: invId, text: 'open the clock' }, { store: s, ai: stubAi(), gate: passGate });
    return invId;
  };
  const proseItem = (feed: FeedItem[] | undefined) => (feed ?? []).find(f => f.kind === 'prose') as { text: string } | undefined;

  const s1 = memoryStore();
  const id1 = await setup(s1);
  const rejected = await post({ investigationId: id1, text: 'take the key' }, { store: s1, ai: stubAi(), gate: () => ({ ok: false, inventions: [] }) });
  check('gate rejects twice on a beat-less turn: the prose is the engine\'s own line, and it is a prose feed item',
    rejected.done?.narrated.beats.length === 0 && rejected.done?.narrated.text === 'You take the brass key.' && proseItem(rejected.done?.feed)?.text === 'You take the brass key.',
    JSON.stringify(rejected.done?.narrated));

  const s2 = memoryStore();
  const id2 = await setup(s2);
  const failing = stubAi({ narrate: async () => { throw new Error('provider down'); } });
  const threw = await post({ investigationId: id2, text: 'take the key' }, { store: s2, ai: failing, gate: passGate });
  const resumedFeed = (await post({ investigationId: id2, resume: true }, { store: s2 })).lines[0].feed as FeedItem[];
  check('narration throws on a beat-less turn: the closed turn holds the engine line, and a resume shows it as prose',
    threw.kinds.join() === 'turn,error' && ((await logOf(s2, id2)).at(-1)?.payload as { text: string }).text === 'You take the brass key.'
    && resumedFeed.some(f => f.kind === 'prose' && f.text === 'You take the brass key.'), JSON.stringify(resumedFeed.slice(-2)));

  const s3 = memoryStore();
  const id3 = await setup(s3);
  const blocked = await post({ investigationId: id3, text: 'N' }, { store: s3, ai: stubAi({ noSelect: true }), gate: () => ({ ok: false, inventions: [] }) });
  const deflected = await post({ investigationId: id3, text: 'light the lamp' }, { store: s3, ai: stubAi(), gate: () => ({ ok: false, inventions: [] }) });
  console.log(`       example fallback lines: ${JSON.stringify([rejected.done?.narrated.text, blocked.done?.narrated.text, deflected.done?.narrated.text])}`);
  check('a blocked exit and a rejected command also fall back to a line, never an empty one',
    blocked.done?.narrated.text.includes('It is locked.') && deflected.done?.narrated.text.length > 0, JSON.stringify([blocked.done?.narrated.text, deflected.done?.narrated.text]));
  check('…and a command that matched nothing names no mechanism (no "selection", no "candidate set")',
    deflected.done?.narrated.text === 'Nothing comes of it.', String(deflected.done?.narrated.text));
}

// ── A client that disconnects does not cost the turn its prose ─────────────

{
  const s = memoryStore();
  const invId = await startWith(s);
  const FULL = 'Cold tiles, the mat, the clock. The housekeeper watches you from the stairs.';
  const release = deferred();
  const slow: Ai = {
    select: async () => ({ kind: 'none' }),
    async *narrate() {
      yield { kind: 'text', delta: 'Cold tiles, ' };
      await release.promise;
      yield { kind: 'done', result: { prose: FULL, observations: [{ key: 'tiles_cold', subject: 'hall', text: 'The tiles are cold.' }] } };
    },
  };
  const res = await handleTurn(new Request('http://localhost/api/turn', { method: 'POST', body: JSON.stringify({ investigationId: invId, text: 'look around' }) }),
    { ai: slow, loadStory, gate: passGate, store: s });
  const reader = res.body!.getReader();
  let seen = '';
  while (!seen.includes('"kind":"text"')) {
    const { done, value } = await reader.read();
    if (done) break;
    seen += new TextDecoder().decode(value);
  }
  await reader.cancel();
  release.resolve();
  for (let i = 0; i < 100 && (await logOf(s, invId)).at(-1)?.payload.kind !== 'ObservationRecorded'; i++) await new Promise(r => setTimeout(r, 10));
  const rows = await logOf(s, invId);
  const narrated = rows.filter(e => e.payload.kind === 'Narrated').at(-1)?.payload as { text: string } | undefined;
  check('the client cancels after the first text delta: the stored Narrated is the narrator\'s full prose, with its Observation, not the fallback',
    narrated?.text === FULL && rows.at(-1)?.payload.kind === 'ObservationRecorded' && consecutive(rows.map(e => e.seq)), `${narrated?.text} / ${rows.map(e => e.payload.kind).join(',')}`);
  const again = await post({ investigationId: invId, resume: true }, { store: s });
  check('…and a resume shows that prose', (again.lines[0].feed as FeedItem[]).some(f => f.kind === 'prose' && f.text === FULL));
}

// ── A failed start leaves no orphan; a lost race says so ───────────────────

{
  const inner = memoryStore();
  const made: string[] = [];
  const failing: InvestigationStore = {
    ...inner,
    async create(...a) { const r = await inner.create(...a); made.push(r.id); return r; },
    async append() { throw new Error('disk full'); },
  };
  const r = await post({ start: { storyId: 'toy', name: 'QA orphan' } }, { store: failing, gate: passGate });
  check('a start whose opening append fails: 500, and the Investigation it created is gone',
    isError(r, 500) && made.length === 1 && (await inner.load(made[0])) === null, `${r.status} made ${made.length}`);
}

{
  const s = memoryStore();
  const invId = await startWith(s);
  const racing: InvestigationStore = { ...s, async append(i, rows) { throw new SeqConflict(i, rows[0].seq); } };
  const r = await post({ investigationId: invId, text: 'open the clock' }, { store: racing, ai: stubAi(), gate: passGate });
  check('three lost races: 409 with its own message, not the "still being narrated" one',
    isError(r, 409) && r.lines[0].message.includes('got there first') && !r.lines[0].message.includes('narrated'), JSON.stringify(r.lines[0]));
}

console.log(`\n${pass} passed, ${fail} failed${AUTHOR ? ` (recordings rewritten in ${RECORDINGS})` : ''}`);
process.exit(fail === 0 ? 0 : 1);
