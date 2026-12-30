// POST /api/turn (contract: server/TURN.md). One request per player turn or
// Tick: replay the log, select, resolve, append, then stream narration.
// Supabase and the environment stay outside: api/turn.ts and the dev
// middleware build the deps, scripts/qa-turn.ts passes in-memory ones.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  Story, TurnRequest, backs, closesTurn, inCandidateSet, type EventPayload, type Selection, type LogEvent, type NarrationContext, type NarrationMode, type NarrationResult,
} from '../packages/schema/index.js';
import { loadStoryDir } from '../packages/schema/load.js';
import {
  apply, buildNarrationContext, candidates, exactSelection, fallbackProse, feedOf, hintFor, initialState, personsPresent, playerView, shownCarries, unintroducedNames,
  replay, resolveTurn, startInvestigation, tick, type State,
} from '../packages/engine/index.js';
import { canonObservations, gateNarration, paragraphed, ParagraphStream, withoutHandling, withoutShown, withQuestion, type GateVerdict } from '../packages/ai/gate.js';
import { confineSelection, fromSelector, settleAnswer } from '../packages/ai/selection.js';
import type { Ai } from '../packages/ai/types.js';
import type { WorldAi } from '../packages/ai/world.js';
import type { WorldStory } from '../packages/world/schema.js';
import { SeqConflict, type InvestigationStore } from './investigationStore.js';
import { leftPaths, moveTo, NO_SUCH_MOMENT, withBacks } from './goTo.js';
import { worldTurn } from './worldTurn.js';

export interface TurnDeps {
  store: InvestigationStore;
  ai: Ai;
  loadStory: (storyId: string) => Story | null;
  /** World Stories (ADR-0006) and their AI: a Story found here is played by worldTurn.ts, not by this file. */
  world?: { load: (storyId: string) => WorldStory | null; ai: WorldAi };
  /** The authenticated caller; owner of any Investigation this request starts. */
  ownerId?: string | null;
  /** `unintroduced`: names the narrator must not use yet (unintroducedNames); the default gate refuses them anywhere. */
  gate?: (ctx: NarrationContext, result: NarrationResult, unintroduced?: string[]) => GateVerdict;
  /** Seed for a new Investigation; QA fixes it so recordings stay stable. */
  newSeed?: () => number;
  /** The clock stale-turn recovery reads; QA moves it. */
  now?: () => number;
}

/** Player lines offered to the selection model for "open it". */
const RECENT_TEXTS = 4;

/**
 * One turn at a time per Investigation. A turn is open from its engine rows
 * until its Narrated row lands, and Narrated is attributed by its position in
 * the log (its turn number, whose Transcript it joins), so a second turn may
 * not slip in between. A request that finds a turn open is refused with 409.
 */
const BUSY = 'another turn on this investigation is still being narrated';
const LOST_RACE = 'another request got there first; try again';
/**
 * A turn still open after this long belongs to a request that died mid-narration; the next request closes it.
 * Just above the function's maxDuration (vercel.json, 60 s): a live request can never be judged dead.
 */
export const STALE_TURN_MS = 75_000;
/** Attempts at a turn when another request takes the next seq first. */
const PREPARE_ATTEMPTS = 3;

const NDJSON = { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' };

export async function handleTurn(request: Request, deps: TurnDeps): Promise<Response> {
  let body: TurnRequest;
  try {
    body = TurnRequest.parse(await request.json());
  } catch {
    return fail(400, 'expected {investigationId, text}, {investigationId, tick: true}, {investigationId, hint: true}, {investigationId, resume: true}, {investigationId, goTo} or {start: {storyId, name}}');
  }
  if (deps.world) {
    try {
      const inv = 'start' in body ? null : await deps.store.load(body.investigationId);
      const storyId = 'start' in body ? body.start.storyId : inv?.storyId;
      const world = storyId ? deps.world.load(storyId) : null;
      if (world) return await worldTurn(body, world, inv, { store: deps.store, ai: deps.world.ai, ownerId: deps.ownerId });
    } catch (err) {
      console.error('api/turn world load:', err);
      return fail(500, 'the investigation could not be loaded');
    }
  }
  if ('resume' in body) {
    try {
      return await resume(body.investigationId, deps);
    } catch (err) {
      console.error('api/turn resume:', err);
      return fail(500, 'the investigation could not be loaded');
    }
  }
  if ('goTo' in body) {
    try {
      return await goTo(body.investigationId, body.goTo, deps);
    } catch (err) {
      if (err instanceof SeqConflict) return fail(409, LOST_RACE);
      console.error('api/turn goTo:', err);
      return fail(500, 'the investigation could not be moved');
    }
  }
  if ('hint' in body) {
    try {
      return await hint(body.investigationId, deps);
    } catch (err) {
      if (err instanceof SeqConflict) return fail(409, LOST_RACE);
      console.error('api/turn hint:', err);
      return fail(500, 'the hint could not be shown');
    }
  }

  let turn: Prepared;
  try {
    const prepared = await prepare(body, deps);
    if ('status' in prepared) return fail(prepared.status, prepared.message);
    turn = prepared;
  } catch (err) {
    console.error('api/turn:', err);
    return fail(500, 'the turn could not be resolved');
  }

  const encoder = new TextEncoder();
  let cancelled = () => {};
  const stream = new ReadableStream<Uint8Array>({
    cancel() { cancelled(); },
    async start(controller) {
      // A client that has gone must not cost the turn its prose: stop sending, keep working, and the resume has it.
      let gone = false;
      const send = (line: object) => {
        if (gone) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(line) + '\n')); } catch { gone = true; }
      };
      cancelled = () => { gone = true; };
      let closed = false;
      try {
        send({ kind: 'turn', investigationId: turn.investigationId, ...clientCues(turn.story, turn.events) });
        const ctx = buildNarrationContext(turn.story, turn.state, turn.events, turn.mode, turn.from);
        // A quiet Tick costs nothing: no narration call, and an empty Narrated closes it.
        const result = turn.quiet
          ? { prose: '', observations: [] }
          : await narrateGated(turn.story, ctx, deps.ai, deps.gate ?? gateNarration, delta => send({ kind: 'text', delta }), unintroducedNames(turn.story, turn.state));
        const narrated: EventPayload = { kind: 'Narrated', text: result.prose, beats: turn.quiet ? [] : ctx.beats };
        const tail: EventPayload[] = [narrated, ...result.observations.map(observation => ({ kind: 'ObservationRecorded' as const, observation }))];
        const { rows } = number(turn.story, turn.state, tail, turn.seqFrom + turn.events.length);
        await deps.store.append(turn.investigationId, rows);
        closed = true;
        const log = [...turn.prior, ...turn.events, ...tail];
        const feed = feedOf(turn.story, log).slice(feedOf(turn.story, turn.prior).length);
        send({ kind: 'done', narrated, observations: result.observations, view: playerView(turn.story, log), feed: withBacks(feed, turn.back === undefined ? [] : [turn.back]) });
      } catch (err) {
        console.error('api/turn stream:', err);
        // Close the turn with its fallback line so the Investigation is not left busy.
        if (!closed) {
          const ctx = buildNarrationContext(turn.story, turn.state, turn.events, turn.mode, turn.from);
          const close = turn.quiet ? QUIET_CLOSE : fallbackNarrated(turn.story, ctx);
          const { rows } = number(turn.story, turn.state, [close], turn.seqFrom + turn.events.length);
          await deps.store.append(turn.investigationId, rows).catch(e => console.error('api/turn close:', e));
        }
        send({ kind: 'error', message: 'The narration failed; the turn was recorded without it.' });
      }
      try { controller.close(); } catch { /* the client cancelled */ }
    },
  });
  return new Response(stream, { headers: NDJSON });
}

interface Prepared {
  investigationId: string;
  story: Story;
  /** State after this turn's engine Events. */
  state: State;
  events: EventPayload[];
  /** The log before this turn, for the feed and view projections. */
  prior: EventPayload[];
  seqFrom: number;
  /** The row this turn was played from; none on a start. */
  back?: number;
  mode: NarrationMode;
  /** A Tick that changed nothing the player can see, or a turn its shown lines carry whole (shownCarries): not narrated. */
  quiet: boolean;
  /** Where the player stood before the turn (none on a start), so an act that moves them reads as an arrival. */
  from?: string;
}

type Refusal = { status: number; message: string };
/** A request that resolves a turn (a resume reads only; a hint is not a turn, nor is going to another moment). */
type TurnBody = Exclude<TurnRequest, { resume: true } | { hint: true } | { goTo: number }>;

/** Server steps 1–3: everything that can still answer with a plain HTTP error. A lost race for the next seq starts over from a fresh load. */
async function prepare(body: TurnBody, deps: TurnDeps): Promise<Prepared | Refusal> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prepareOnce(body, deps);
    } catch (err) {
      if (!(err instanceof SeqConflict)) throw err;
      if (attempt === PREPARE_ATTEMPTS) return { status: 409, message: LOST_RACE };
    }
  }
}

async function prepareOnce(body: TurnBody, deps: TurnDeps): Promise<Prepared | Refusal> {
  if ('start' in body) {
    const story = deps.loadStory(body.start.storyId);
    if (!story) return { status: 404, message: `no story ${body.start.storyId}` };
    const { id } = await deps.store.create(body.start.storyId, body.start.name, deps.ownerId ?? null);
    const seed = (deps.newSeed ?? randomSeed)();
    // The opening is a turn: InvestigationStarted, then the Rules it sets off (ADR-0005).
    const { events } = startInvestigation(story, seed);
    const { rows, state } = number(story, initialState(story, seed), events, 0);
    // No orphan: a start that cannot write its opening leaves nothing behind.
    try {
      await deps.store.append(id, rows);
    } catch (err) {
      await deps.store.remove(id).catch(e => console.error('api/turn start cleanup:', e));
      throw err;
    }
    return { investigationId: id, story, state, events, prior: [], seqFrom: 0, mode: 'opening', quiet: false };
  }

  const inv = await deps.store.load(body.investigationId);
  if (!inv) return { status: 404, message: `no investigation ${body.investigationId}` };
  const story = deps.loadStory(inv.storyId);
  if (!story) return { status: 500, message: `the investigation's story ${inv.storyId} is not on this server` };
  let log = inv.events;
  if (log.length && !closesTurn(log[log.length - 1].payload)) {
    const age = inv.headAt === null ? 0 : (deps.now ?? Date.now)() - inv.headAt;
    if (age < STALE_TURN_MS) return { status: 409, message: BUSY };
    log = [...log, ...(await closeStaleTurn(story, log, body.investigationId, deps.store))];
  }
  const prior = log.map(e => e.payload);
  const before = replay(story, prior);

  let events: EventPayload[];
  if ('tick' in body) {
    events = tick(story, before).events;
  } else {
    const set = candidates(story, before);
    const recentTexts = prior.flatMap(e => (e.kind === 'TurnReceived' ? [e.text] : [])).slice(-RECENT_TEXTS);
    // Exact commands skip the model (ADR-0003). The adapter confines too; the endpoint does not trust that it did.
    const exact = exactSelection(body.text, set);
    const reply = exact ?? (await deps.ai.select({ text: body.text, candidates: set, recentTexts }));
    if (!exact && reply.kind === 'none' && reply.reason) console.info('api/turn select none:', reply.reason);
    // The selector's own words for a none never reach the narrator; a told answer is judged here (ADR-0005 §11).
    const chosen = exact ?? fromSelector(reply);
    const settled = await settleAnswer(confineSelection(chosen, set, body.text), set, body.text, recentTexts, deps.ai);
    // settleAnswer may move an answer onto another subject; whatever it settles on must still be in the set.
    const selection: Selection = inCandidateSet(settled, set) ? settled : { kind: 'none', reason: 'selection outside the candidate set' };
    events = resolveTurn(story, before, { text: body.text, selection }).events;
  }

  const seqFrom = inv.rows.length + log.length - inv.events.length;
  const { rows, state } = number(story, before, events, seqFrom);
  await deps.store.append(body.investigationId, rows);
  const mode = modeFor(events);
  const quiet = ('tick' in body && mode === 'compact' && state.location === before.location
    && personsPresent(story, state).join() === personsPresent(story, before).join())
    // Its shown lines tell all of it: the narrator would only retell them.
    || shownCarries(story, before, events);
  return { investigationId: body.investigationId, story, state, events, prior, seqFrom, back: log.at(-1)?.seq, mode, quiet, from: before.location };
}

/** The whole feed and the current view, for a page load or a second browser. Appends nothing. */
async function resume(id: string, deps: TurnDeps): Promise<Response> {
  const inv = await deps.store.load(id);
  if (!inv) return fail(404, `no investigation ${id}`);
  const story = deps.loadStory(inv.storyId);
  if (!story) return fail(500, `the investigation's story ${inv.storyId} is not on this server`);
  const log = inv.events.map(e => e.payload);
  const busy = log.length > 0 && !closesTurn(log[log.length - 1]);
  const line = { kind: 'resume', investigationId: id, name: inv.name, feed: withBacks(feedOf(story, log), backs(inv.events)), view: playerView(story, log), busy,
    left: leftPaths(inv.left, path => playerView(story, path.map(e => e.payload)).clock) };
  return new Response(JSON.stringify(line) + '\n', { headers: NDJSON });
}

/** The story moved to another moment (TURN.md), answered as a resume. Not a turn: no AI. Refused while a turn is open, like any request that appends. */
async function goTo(id: string, to: number, deps: TurnDeps): Promise<Response> {
  let inv = await deps.store.load(id);
  if (!inv) return fail(404, `no investigation ${id}`);
  const story = deps.loadStory(inv.storyId);
  if (!story) return fail(500, `the investigation's story ${inv.storyId} is not on this server`);
  if (inv.events.length && !closesTurn(inv.events.at(-1)!.payload)) {
    const age = inv.headAt === null ? 0 : (deps.now ?? Date.now)() - inv.headAt;
    if (age < STALE_TURN_MS) return fail(409, BUSY);
    await closeStaleTurn(story, inv.events, id, deps.store);
    inv = (await deps.store.load(id))!;
  }
  return await moveTo(deps.store, id, inv, to) ? resume(id, deps) : fail(400, NO_SUCH_MOMENT);
}

/**
 * A hint: the Story's first whose conditions hold (a ladder's rung only once the rung before it has been shown),
 * recorded as HintShown and answered in one `done` line.
 * Not a turn: no clock, no AI, nothing else changes. Refused while a turn is open, like any request that appends.
 */
async function hint(id: string, deps: TurnDeps): Promise<Response> {
  const inv = await deps.store.load(id);
  if (!inv) return fail(404, `no investigation ${id}`);
  const story = deps.loadStory(inv.storyId);
  if (!story) return fail(500, `the investigation's story ${inv.storyId} is not on this server`);
  let log = inv.events;
  if (log.length && !closesTurn(log[log.length - 1].payload)) {
    const age = inv.headAt === null ? 0 : (deps.now ?? Date.now)() - inv.headAt;
    if (age < STALE_TURN_MS) return fail(409, BUSY);
    log = [...log, ...(await closeStaleTurn(story, log, id, deps.store))];
  }
  const prior = log.map(e => e.payload);
  const state = replay(story, prior);
  const shownHints = new Set(prior.flatMap(e => (e.kind === 'HintShown' ? [e.hint] : [])));
  const h = state.ended ? null : hintFor(story, state, shownHints);
  if (!h) return fail(404, 'no hint now');
  const shown: EventPayload = { kind: 'HintShown', hint: h.id };
  const { rows } = number(story, state, [shown], inv.rows.length + log.length - inv.events.length);
  await deps.store.append(id, rows);
  const after = [...prior, shown];
  const line = { kind: 'done', narrated: { text: '', beats: [] }, observations: [], view: playerView(story, after), feed: feedOf(story, after).slice(feedOf(story, prior).length) };
  return new Response(JSON.stringify(line) + '\n', { headers: NDJSON });
}

/** The turn's Beats and an engine-built line per Event as its whole narration: the fallback when prose cannot be had. */
function fallbackNarrated(story: Story, ctx: NarrationContext): EventPayload {
  return { kind: 'Narrated', text: fallbackProse(story, ctx), beats: ctx.beats };
}

/**
 * All the client learns of the engine's Events (TURN.md): the sound ids to play
 * and whether the diary gained something. Generic ids; the client plays the
 * ones it has a file for. Nothing about Rules, flags or who knows what.
 */
export function clientCues(story: Story, events: EventPayload[]): { cues: string[]; diary: boolean } {
  const cues = new Set<string>();
  let diary = false;
  for (const e of events) {
    if (e.kind === 'ClueDiscovered') { cues.add('clue-discovered'); diary = true; }
    else if (e.kind === 'Taken') cues.add('item-pickup');
    else if (e.kind === 'ActEntered') cues.add('act-bell');
    else if (e.kind === 'CuePlayed') cues.add(e.sound.replace(/_/g, '-'));
    else if (e.kind === 'Read' && story.objects.find(o => o.id === e.object)?.document) diary = true;
  }
  return { cues: [...cues], diary };
}

/** The row that closes a turn not narrated: a quiet Tick, or a turn its shown lines carry. */
const QUIET_CLOSE: EventPayload = { kind: 'Narrated', text: '', beats: [] };

/** Close a turn whose request died before narrating it, as it would have closed: empty if its shown lines carry it, else the fallback. */
async function closeStaleTurn(story: Story, log: LogEvent[], id: string, store: InvestigationStore): Promise<LogEvent[]> {
  let from = log.length;
  while (from > 0 && !closesTurn(log[from - 1].payload)) from--;
  const open = log.slice(from).map(e => e.payload);
  const state = replay(story, log.map(e => e.payload));
  const carried = shownCarries(story, replay(story, log.slice(0, from).map(e => e.payload)), open);
  const ctx = buildNarrationContext(story, state, open, modeFor(open));
  const { rows } = number(story, state, [carried ? QUIET_CLOSE : fallbackNarrated(story, ctx)], log[log.length - 1].seq + 1);
  await store.append(id, rows);
  return rows;
}

/** Step 4: what the turn produced decides how much prose it earns. */
function modeFor(events: EventPayload[]): NarrationMode {
  if (events.some(e => e.kind === 'InvestigationStarted')) return 'opening';
  if (events.some(e => e.kind === 'FlavourRequested')) return 'flavour';
  const substantive = events.some(e =>
    e.kind === 'ClueDiscovered' || (e.kind === 'BeatQueued' && !e.as) || e.kind === 'Moved' || e.kind === 'ActEntered' || e.kind === 'GameEnded'
    || (e.kind === 'FactDisclosed' && e.to === 'player' && !e.silent) || (e.kind === 'FactLearned' && e.person === 'player' && !e.silent));
  return substantive ? 'full' : 'compact';
}

/**
 * Step 5. Only the first attempt streams: a retry or the fallback line is
 * sent whole in `done.narrated.text`, which is the canonical prose for the
 * turn and replaces whatever streamed. The gate always judges against the
 * original context, since the retry's extra line names the very inventions
 * it rejected and would otherwise license them. A sentence that restates a
 * line shown word for word after the prose is dropped (withoutShown), so the
 * streamed text can lose a sentence when `done` arrives. So is one in which
 * the narrator picks up a thing the turn only examined (withoutHandling), or
 * the retry is used when that sentence cannot simply go.
 */
async function narrateGated(
  story: Story, ctx: NarrationContext, ai: Ai, gate: NonNullable<TurnDeps['gate']>, onDelta: (delta: string) => void,
  unintroduced: string[] = [],
): Promise<NarrationResult> {
  // The stream goes out in the paragraphs the final prose will have, so the reader sees each break as it comes.
  const paragraphs = new ParagraphStream();
  // Beside shown lines the prose may lose whole sentences (withoutShown): it is sent once settled, never shown and taken back.
  const live = ctx.shown.length === 0;
  const first = await collect(ai.narrate(ctx), delta => { if (!live) return; const out = paragraphs.push(delta); if (out) onDelta(out); });
  const verdict = first.prose.trim() ? gate(ctx, first, unintroduced) : { ok: false, inventions: [] };
  const told = verdict.ok ? withoutHandling(first.prose, ctx) : null;
  if (told !== null) return { observations: canonObservations(ctx, first.observations), prose: paragraphed(withQuestion(withoutShown(told, ctx.shown, ownLines(ctx)), ctx)) };
  // What the gate caught, so a run of rejections can be read from the function's logs.
  console.warn('api/turn gate rejected:', ctx.mode, verdict.inventions.map(i => i.token).join(', ') || (verdict.ok ? 'handles what was only examined' : 'empty prose'));
  const retryCtx: NarrationContext = verdict.inventions.length
    ? { ...ctx, beats: [`Rejected inventions, not in this context: ${verdict.inventions.map(i => i.token).join(', ')}.`, ...ctx.beats] }
    : ctx;
  const second = await collect(ai.narrate(retryCtx), () => {});
  const again = second.prose.trim() ? gate(ctx, second, unintroduced) : { ok: false, inventions: [] };
  const retold = again.ok ? withoutHandling(second.prose, ctx) : null;
  if (retold !== null) return { observations: canonObservations(ctx, second.observations), prose: paragraphed(withQuestion(withoutShown(retold, ctx.shown, ownLines(ctx)), ctx)) };
  console.warn('api/turn gate rejected the retry, falling back:', ctx.mode, again.inventions.map(i => i.token).join(', ') || (again.ok ? 'handles what was only examined' : 'empty prose'));
  return { prose: fallbackProse(story, ctx), observations: [] };
}

/** What the narrator was given to say this turn: a shown line that repeats it does not make it an echo. */
const ownLines = (ctx: NarrationContext) => [...ctx.beats, ...ctx.facts.flatMap(f => [f.statement, f.voice ?? ''])];

async function collect(chunks: AsyncIterable<{ kind: 'text'; delta: string } | { kind: 'done'; result: NarrationResult }>, onDelta: (delta: string) => void): Promise<NarrationResult> {
  for await (const c of chunks) {
    if (c.kind === 'text') onDelta(c.delta);
    else return c.result;
  }
  throw new Error('narration ended without a done chunk');
}

/** Number Events as log rows continuing at seqFrom, folding State as it goes for each row's turn. */
function number(story: Story, from: State, events: EventPayload[], seqFrom: number): { rows: LogEvent[]; state: State } {
  let state = from;
  const rows = events.map((payload, i) => {
    state = apply(story, state, payload);
    return { seq: seqFrom + i, turn: state.turn, payload };
  });
  return { rows, state };
}

function fail(status: number, message: string): Response {
  return new Response(JSON.stringify({ kind: 'error', message }) + '\n', { status, headers: NDJSON });
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/**
 * Stories by directory name, from roots tried in order (TURN.md: `stories/<id>`
 * then `packages/schema/fixtures/<id>`). The directory name is the key an
 * Investigation stores. For a real Story it equals story.json's id; the
 * fixtures are variants sharing one id (toy, unsolvable and broken are all
 * `locked_study`), so only the directory tells them apart: the toy is `toy`.
 * Parsed once per process.
 */
export function fileStoryLoader(roots: string[]): (storyId: string) => Story | null {
  const cache = new Map<string, Story>();
  return storyId => {
    const hit = cache.get(storyId);
    if (hit) return hit;
    const dir = roots.map(root => join(root, storyId)).find(d => existsSync(join(d, 'story.json')));
    if (!dir) return null;
    const story = Story.parse(loadStoryDir(dir));
    cache.set(storyId, story);
    return story;
  };
}
