/**
 * scripts/qa-stress.ts — the new engine driven through the stress Story
 * (packages/schema/fixtures/stress: "The Saltmarsh Light").
 *
 * Where qa-core proves each mechanic once on a three-room toy, this proves the
 * mechanics that only show up in combination: a companion who follows through
 * a whole act, a rumor that matures across a period boundary, a room that is
 * closed at some hours, a clock Rule that moves a person to meet a proximity
 * Rule, a flag-locked exit opened by a social puzzle, a lockExit/unlockExit
 * pair, a document introduction, per-person fact voices, three endings, and
 * exact replay of every run.
 *
 * Run: npx tsx scripts/qa-stress.ts     Exit 1 on any FAIL.
 */
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Effect, Story, Trigger, inCandidateSet, validateStory, type EventPayload, type Selection } from '../packages/schema';
import { gateNarration } from '../packages/ai/gate';
import { confineSelection } from '../packages/ai/selection';
import { loadStoryDir } from '../packages/schema/load';
import {
  buildNarrationContext, candidates, eligibleTickRules, unintroducedNames, chooseByWeight, currentPeriod, exitLock, personLocation, personsPresent,
  apply, feedOf, hintFor, playerView, replay, resolveTurn, startInvestigation, tick, type State,
} from '../packages/engine';
import { fixedRng } from '../packages/engine/rng';

const rawStory = loadStoryDir(join('packages', 'schema', 'fixtures', 'stress')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const story = Story.parse(rawStory);
/** A copy of the fixture with authored changes, for the pinned-semantics probes (section 6). */
const variant = (mutate: (raw: any) => void) => { const raw = structuredClone(rawStory); mutate(raw); return raw; }; // eslint-disable-line @typescript-eslint/no-explicit-any

let fails = 0;
const pass = (l: string) => console.log(`[PASS] ${l}`);
const fail = (l: string, d?: string) => { console.error(`[FAIL] ${l}${d ? ` — ${d}` : ''}`); fails++; };
const check = (cond: boolean, label: string, detail?: string) => (cond ? pass(label) : fail(label, detail));
const section = (t: string) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 60 - t.length))}`);

// ── Harness ──────────────────────────────────────────────────────────────────
type Sel = Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>;
const has = (es: EventPayload[], pred: (e: EventPayload) => boolean) => es.some(pred);
const fired = (es: EventPayload[], rule: string) => has(es, e => e.kind === 'RuleFired' && e.rule === rule);
const everFired = new Set<string>();
const everKinds = new Set<string>();

/** One Investigation: its State and the Event log that must replay to it. Probes never touch either. */
class Run {
  s: State;
  log: EventPayload[] = [];
  /** Opens as the server opens: the opening turn and the Rules it sets off. */
  constructor(public name: string, public seed: number, public story: Story = Run.base) {
    const o = startInvestigation(this.story, seed);
    this.s = o.state; this.absorb(o.events, o.state);
  }
  static base: Story;

  go(text: string, sel: Sel, draw = 0): EventPayload[] {
    const r = resolveTurn(this.story, this.s, { text, selection: { kind: 'intent', ...sel } }, fixedRng([draw]));
    return this.absorb(r.events, r.state);
  }
  idle(minutes: number, draw = 0): EventPayload[] {
    const r = tick(this.story, this.s, minutes, fixedRng([draw]));
    return this.absorb(r.events, r.state);
  }
  private absorb(events: EventPayload[], state: State) {
    this.log.push(...events); this.s = state;
    for (const e of events) { everKinds.add(e.kind); if (e.kind === 'RuleFired') everFired.add(e.rule); }
    return events;
  }
  move(exit: string) { return this.go(`go ${exit}`, { verb: 'move', exit }); }
  ask(person: string, topic: string) { return this.go(`ask ${person} about ${topic}`, { verb: 'ask', person, topic }); }
  wait() { return this.go('wait', { verb: 'wait' }); }
  look() { return this.go('look', { verb: 'look' }); }
  where(id: string) { return this.s.objects[id].placement; }
  present() { return personsPresent(this.story, this.s); }
  cand() { return candidates(this.story, this.s); }
  /** A turn on a copy of the state: observed, never logged. */
  probe(sel: Sel, draw = 0) { return resolveTurn(this.story, this.s, { text: 'probe', selection: { kind: 'intent', ...sel } }, fixedRng([draw])); }
  /** Replaying the log from scratch must land on exactly this State. */
  replays(): boolean { return isDeepStrictEqual(replay(this.story, this.log, this.seed), this.s); }
}
Run.base = story;

const ASKABLE = (r: Run, person: string, fact: string, dir: 'ask' | 'tell') =>
  r.cand().topics.some(t => t.person === person && t.fact === fact && t.direction === dir);

/** Shortest honest route into act 1: ines (who knows about the barrels) is asked, then the log is read. */
function toAct1(r: Run) {
  r.move('to_kitchen');
  r.ask('oilskin_woman', 'cargo_was_barrels');
  r.go('read the log', { verb: 'read', target: 'keeper_log' });
}
/** Through act 1 into the lamp room: chest, key, store, cask, tell the cook, hatch, wait for Orrin, wick promise. */
function toAct2(r: Run) {
  toAct1(r);
  r.move('to_jetty'); r.ask('orrin', 'cargo_was_barrels');
  r.go('open chest', { verb: 'open', target: 'tackle_chest' });
  r.go('take key', { verb: 'take', target: 'store_key' });
  r.move('to_kitchen'); r.move('to_store');
  r.go('read cask', { verb: 'read', target: 'oil_cask' });
  r.move('to_kitchen'); r.ask('maud', 'oil_watered');
  r.move('to_tower'); r.ask('dov', 'hatch_sticks');
  r.go('grease hinge', { verb: 'use', target: 'hatch_hinge' });
  r.move('to_kitchen');
  let guard = 0; while (r.s.clock < 960 && guard++ < 20) r.wait();
  r.move('to_jetty'); r.move('to_loft'); r.look();
  r.move('to_jetty'); r.move('to_kitchen'); r.move('to_tower'); r.move('to_lamp_room');
}

// ── 0. The fixture itself ────────────────────────────────────────────────────
section('fixture shape');
{
  check(story.acts.length === 3 && story.acts.map(a => a.id).join() === '0,1,2', 'three acts, ids 0..2');
  check(new Set(story.acts.map(a => a.anchorLocation)).size === 3, 'three different anchor locations');
  check(new Set(story.acts.map(a => a.weather)).size >= 2, 'at least two weather states across the acts');
  check(story.locations.length >= 6 && story.persons.length >= 4 && story.facts.length >= 8 && story.clues.length >= 4 && story.endings.length >= 3 && story.rules.length >= 25,
    'size floor: 6 locations, 4 persons, 8 facts, 4 clues, 3 endings, 25 rules');
  const trig = new Set(story.rules.map(r => r.trigger.kind));
  const eff = new Set(story.rules.flatMap(r => r.effects.map(e => e.kind)));
  const missT = Trigger.options.map((o: any) => o.shape.kind.value as string).filter(k => !trig.has(k as never));
  const missE = Effect.options.map((o: any) => o.shape.kind.value as string).filter(k => !eff.has(k as never));
  check(missT.length === 0, 'every Trigger kind appears in some Rule', missT.join(', '));
  check(missE.length === 0, 'every Effect kind appears in some Rule', missE.join(', '));
}

// ── 1. Act 0: companion absent, closed room, rumor, voices ───────────────────
section('act 0 / closed room / rumor / voice');
const main = new Run('main', 11);
{
  const r = main;
  check(r.s.act === 0 && r.s.location === 'jetty' && r.s.clock === 660 && currentPeriod(story, r.s) === 'morning', 'opening: act 0, jetty, 11:00 (morning)');
  const absent = () => !r.present().includes('dov') && personLocation(story, r.s, 'dov') === null;
  check(absent(), 'companion absent at the jetty in act 0');

  const closed = r.move('to_loft');
  check(has(closed, e => e.kind === 'MoveBlocked' && e.reason === 'closed' && e.lock === null) && r.s.location === 'jetty', 'morning: the net loft is closed → MoveBlocked{closed}');
  const loftLine = story.locations.find(l => l.id === 'net_loft')!.closedBeat!;
  check(buildNarrationContext(story, r.s, closed, 'compact').beats.includes(loftLine), 'the narrator gets the closed place\'s closedBeat', JSON.stringify(buildNarrationContext(story, r.s, closed, 'compact').beats));

  const chestShut = r.probe({ verb: 'open', target: 'tackle_chest' }).events;
  const chestBeats = story.objects.find(o => o.id === 'tackle_chest')!.beats;
  check(has(chestShut, e => e.kind === 'OpenBlocked') && chestBeats.every(b => buildNarrationContext(story, r.s, chestShut, 'compact').beats.includes(b)),
    'a locked container\'s own beats reach the narrator when it will not open');
  check(has(chestShut, e => e.kind === 'OpenBlocked' && e.lock.kind === 'flag'), 'the tackle chest is flag-locked until Orrin speaks');
  check(!fired(chestShut, 'chest_creaks'), 'an action Rule on "open chest" must not fire when the open was blocked',
    'ENGINE BUG: resolveTurn raises the action Firing for every verb result except IntentRejected, so OpenBlocked / MoveBlocked still fire action Rules');
  check(!r.cand().objects.some(o => o.id === 'store_key'), 'key inside the locked chest is not offered');

  const told = r.ask('orrin', 'cargo_was_barrels');
  check(has(told, e => e.kind === 'FactDisclosed' && e.from === 'orrin' && e.to === 'player' && e.fact === 'cargo_was_barrels'), 'Orrin discloses the barrels fact');
  check(has(told, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_barrels'), 'its clue is found');
  check(fired(told, 'orrin_rumor_to_maud') && !fired(told, 'orrin_unlatches_chest'), 'rumor rule fires; the act-1 chest rule does not');
  check(has(told, e => e.kind === 'GrantScheduled' && e.person === 'maud' && e.fact === 'cargo_was_barrels' && e.maturesAtBoundary === 1), 'rumor to Maud scheduled one boundary out');
  const ctx = buildNarrationContext(story, r.s, told, 'full');
  const orrinVoice = story.facts.find(f => f.id === 'cargo_was_barrels')!.voices!.orrin;
  check(ctx.facts.find(f => f.id === 'cargo_was_barrels')?.voice === orrinVoice, "voices: Orrin's phrasing reaches the narration context on the turn of disclosure");
  check(has(told, e => e.kind === 'FactDisclosed') && ctx.facts.find(f => f.id === 'cargo_was_barrels')?.statement.startsWith('Orrin ferried'), 'the plain statement travels with the voice');

  r.move('to_kitchen');
  check(absent() && r.present().includes('maud') && r.present().includes('oilskin_woman'), 'kitchen, act 0: Maud and Ines present, companion still absent');
  check(!ASKABLE(r, 'maud', 'cargo_was_barrels', 'ask'), 'before the boundary: Maud cannot be asked about the barrels');
  check(ASKABLE(r, 'maud', 'cargo_was_barrels', 'tell'), 'before the boundary: the player could only tell Maud');
  check(r.cand().persons.find(p => p.id === 'oilskin_woman')?.name === 'the woman in oilskins', 'Ines is shown by alias before her log is read');
  check(r.s.persons.oilskin_woman.introduced === false, 'persons.oilskin_woman.introduced is false');

  r.wait();
  check(r.s.boundaries === 0 && !ASKABLE(r, 'maud', 'cargo_was_barrels', 'ask'), 'one wait, still morning: still no ask entry for Maud');
  const cross = r.wait();
  check(r.s.boundaries === 1 && currentPeriod(story, r.s) === 'afternoon', 'second wait crosses noon into the afternoon');
  check(has(cross, e => e.kind === 'FactLearned' && e.person === 'maud' && e.fact === 'cargo_was_barrels'), 'the grant matures on the boundary');
  check(ASKABLE(r, 'maud', 'cargo_was_barrels', 'ask') && !ASKABLE(r, 'maud', 'cargo_was_barrels', 'tell'), 'after the boundary: Maud can be asked, and no longer told');
  const second = r.ask('maud', 'cargo_was_barrels');
  check(has(second, e => e.kind === 'FactDisclosed' && e.from === 'maud' && e.to === 'player' && e.fact === 'cargo_was_barrels'), 'asking Maud yields FactDisclosed{from: maud}');
  const ctx2 = buildNarrationContext(story, r.s, second, 'full');
  check(ctx2.facts.find(f => f.id === 'cargo_was_barrels')?.voice === story.facts.find(f => f.id === 'cargo_was_barrels')!.voices!.maud, "voices: Maud's own phrasing, not Orrin's");

  // The loft is open in the afternoon.
  r.move('to_jetty');
  const open = r.move('to_loft');
  check(has(open, e => e.kind === 'Moved' && e.to === 'net_loft') && absent(), 'afternoon: the loft opens → Moved; companion still absent');
  check(fired(open, 'loft_first_look') && has(open, e => e.kind === 'CuePlayed' && e.sound === 'foghorn_far'), 'enter rule fires in the loft, and leaving the jetty played the leave cue');
  const out = r.move('to_jetty');
  check(has(out, e => e.kind === 'CuePlayed' && e.sound === 'foghorn_far') === false, 'leaving the loft is silent');
  r.move('to_kitchen');
  const leaveJetty = main.log.filter(e => e.kind === 'CuePlayed' && e.sound === 'foghorn_far').length;
  check(leaveJetty >= 1, 'leave trigger: leaving the jetty played the foghorn cue');

  // ── Document introduction ─────────────────────────────────────────────────
  section('document introduction');
  check(r.cand().persons.find(p => p.id === 'oilskin_woman')?.name === 'the woman in oilskins', 'still an alias in the kitchen');
  const early = r.log.length;
  const read = r.go('read the log', { verb: 'read', target: 'keeper_log' });
  check(has(read, e => e.kind === 'Read' && e.object === 'keeper_log') && r.s.persons.oilskin_woman.introduced === true, 'reading the log flips persons.oilskin_woman.introduced');
  check(r.cand().persons.find(p => p.id === 'oilskin_woman')?.name === 'Ines Tarrow', 'the candidate name changes to Ines Tarrow');
  check(has(read, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_crane'), 'the log also teaches its fact (clue_crane)');
  check(buildNarrationContext(story, r.s, read, 'full').personsPresent.find(p => p.id === 'oilskin_woman')?.label === 'Ines Tarrow', 'the narration context labels her by name');
  void early;
  check(fired(read, 'log_read_starts_storm') && has(read, e => e.kind === 'ActEntered' && e.act === 1) && r.s.act === 1, 'barrels known → reading the log enters act 1');
}

// ── 2. Act 1: companion follows everywhere ───────────────────────────────────
section('act 1 / companion');
{
  const r = main;
  const dovHere = () => r.present().includes('dov') && personLocation(story, r.s, 'dov') === r.s.location;
  check(r.s.act === 1 && r.s.location === 'kitchen' && r.s.clock === 840 && story.weathers.find(w => w.id === story.acts[1].weather)!.name === 'Squall', 'act 1: kitchen, 14:00, squall');
  check(dovHere(), 'companion present in the kitchen on entering act 1');
  check(r.s.knows.player.storm_due === true, 'entering the kitchen briefed the player (grantFact to player)');
  check(buildNarrationContext(story, r.s, [], 'full').clock.weather === 'Squall', 'narration context reports the act weather');

  const route: Array<[string, string]> = [];
  const step = (exit: string) => { r.move(exit); route.push([exit, r.s.location]); check(dovHere(), `companion present after moving to ${r.s.location}`); };
  step('to_jetty');
  check(!r.present().includes('oilskin_woman') && r.present().includes('orrin'), 'jetty: Orrin is here, Ines is not');

  // Orrin, asked again in act 1, unlatches the chest.
  const again = r.ask('orrin', 'cargo_was_barrels');
  check(fired(again, 'orrin_unlatches_chest') && r.s.flags.chest_ok === true && !fired(again, 'orrin_rumor_to_maud'), 'asking Orrin in act 1 sets chest_ok; the once-only rumor does not repeat');
  check(r.s.knows.player.store_key_in_chest === true, 'and grants the player the store-key fact');
  const op = r.go('open chest', { verb: 'open', target: 'tackle_chest' });
  check(has(op, e => e.kind === 'Opened') && fired(op, 'chest_creaks') && has(op, e => e.kind === 'CuePlayed' && e.sound === 'chest_creak'), 'chest opens; the action rule cues its creak');
  check(r.cand().objects.some(o => o.id === 'store_key' && o.where === 'here'), 'the key inside the open chest is now offered');
  r.go('take key', { verb: 'take', target: 'store_key' });
  check(r.where('store_key').kind === 'inventory', 'key carried');
  check(has(r.idle(15), e => e.kind === 'TickResolved' && e.rule === 'tick_gulls'), 'tick at the jetty draws the gull rule');

  step('to_kitchen');
  const store = r.s.objects.store_key;
  check(exitLock(story, r.s, 'kitchen', 'to_store')?.kind === 'key' && store.placement.kind === 'inventory', 'key was found at the jetty; its lock is in the kitchen');
  // ── Timing puzzle ──
  section('timing puzzle');
  check(r.s.clock < 960 && personLocation(story, r.s, 'orrin') === 'jetty' && !r.s.flags.orrin_at_loft, 'before 16:00: Orrin is at the jetty and the proximity flag is unset', `clock ${r.s.clock}, orrin ${personLocation(story, r.s, 'orrin')}, flag ${r.s.flags.orrin_at_loft}`);
  let guard = 0;
  while (r.s.clock < 960 && guard++ < 20) r.wait();
  check(fired(r.log.slice(-60), 'orrin_ducks_into_loft') && personLocation(story, r.s, 'orrin') === 'net_loft', 'the 16:00 clock rule moved Orrin into the loft (movePerson)');
  check(!r.s.flags.orrin_at_loft, 'with the player elsewhere the proximity flag is still unset');
  step('to_jetty');
  check(!r.present().includes('orrin'), 'the jetty is empty of Orrin now');
  const inLoft = r.move('to_loft');
  check(has(inLoft, e => e.kind === 'Moved' && e.to === 'net_loft') && currentPeriod(story, r.s) === 'afternoon', 'the loft is still open (afternoon) → Moved');
  check(dovHere() && r.present().includes('orrin'), 'in the loft with Orrin and the companion');
  check(fired(inLoft, 'orrin_seen_in_loft') && r.s.flags.orrin_at_loft === true, 'proximity fires on arrival: walking in on Orrin sets orrin_at_loft on the move itself');
  check(fired(inLoft, 'orrin_promises_wick') && r.s.flags.wick_promised === true, 'flag trigger cascades in the same turn: wick_promised');
  const look = r.look();
  check(!fired(look, 'dov_remarks') && !has(look, e => e.kind === 'RuleFired'), 'staying together raises no proximity: the next look fires nothing, not even the repeatable dov_remarks');
  step('to_jetty'); step('to_kitchen');
  step('to_store');
  check(r.s.location === 'oil_store', 'carrying the key opens the oil store');
  check(r.where('store_key').kind === 'nowhere' && exitLock(story, r.s, 'kitchen', 'to_store') === null, 'store_door_snaps: takeItem consumed the key, unlockExit removed the lock');
  const cask = r.go('read the cask', { verb: 'read', target: 'oil_cask' });
  check(has(cask, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'oil_watered') && has(cask, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_oil'), 'reading the cask teaches oil_watered and finds its clue');
  step('to_kitchen');
  // The key is gone but the door stays open for the way back.
  check(r.probe({ verb: 'move', exit: 'to_store' }).events.some(e => e.kind === 'Moved'), 'the oil store can be re-entered without the key');

  // ── Flag-locked exit, social puzzle ──
  section('flag-locked exit / social puzzle');
  const locked = r.move('to_tower');
  check(has(locked, e => e.kind === 'MoveBlocked' && e.reason === 'locked' && e.lock?.kind === 'flag') && r.s.location === 'kitchen', 'tower door: MoveBlocked{locked} before the disclosure');
  check(ASKABLE(r, 'maud', 'oil_watered', 'tell'), 'the player can tell Maud about the oil');
  check(!ASKABLE(r, 'oilskin_woman', 'oil_watered', 'tell') && !ASKABLE(r, 'dov', 'oil_watered', 'tell'), 'nobody else needs telling');
  const tell = r.ask('maud', 'oil_watered');
  check(has(tell, e => e.kind === 'FactDisclosed' && e.from === 'player' && e.to === 'maud' && e.fact === 'oil_watered'), 'telling Maud: FactDisclosed player → maud');
  check(fired(tell, 'maud_unbars_tower') && r.s.flags.tower_unbarred === true, 'disclosed trigger sets tower_unbarred');
  check(r.where('tower_keys').kind === 'person' && (r.where('tower_keys') as { person: string }).person === 'dov', 'moveObject put the ring of keys on Dov');
  step('to_tower');
  check(r.s.location === 'tower_stair', 'tower door: Moved after the disclosure');

  // ── lockExit / unlockExit pair ──
  section('lockExit / unlockExit');
  check(fired(main.log, 'hatch_swells') && exitLock(story, r.s, 'tower_stair', 'to_lamp_room')?.kind === 'key', 'entering the stair locked the hatch (lockExit on an authored-open exit)');
  const stuck = r.move('to_lamp_room');
  const hatchLine = story.locations.find(l => l.id === 'tower_stair')!.exits.find(x => x.id === 'to_lamp_room')!.lockedBeat!;
  check(buildNarrationContext(story, r.s, stuck, 'compact').beats.includes(hatchLine), 'the narrator gets the locked exit\'s lockedBeat');
  check(has(stuck, e => e.kind === 'MoveBlocked' && e.reason === 'locked' && e.lock?.kind === 'key'), 'hatch: MoveBlocked{locked} with a key lock nobody can fetch');
  const early = r.go('grease the hinge', { verb: 'use', target: 'hatch_hinge' });
  check(!fired(early, 'free_hatch') && fired(early, 'hatch_resists') && exitLock(story, r.s, 'tower_stair', 'to_lamp_room') !== null, 'shoving the hinge before learning the knack: it resists, and the hatch stays shut');
  const trick = r.ask('dov', 'hatch_sticks');
  check(fired(trick, 'hatch_trick_learned') && r.s.flags.hatch_trick_known === true, 'learning the trick (from anyone) sets hatch_trick_known');
  const grease = r.go('grease the hinge', { verb: 'use', target: 'hatch_hinge' });
  check(fired(grease, 'free_hatch') && has(grease, e => e.kind === 'ExitLockChanged' && e.lock === null) && exitLock(story, r.s, 'tower_stair', 'to_lamp_room') === null, 'use rule: unlockExit frees the hatch');

  // ── Tick: weights, once-only summon ──
  section('tick rules');
  const eligible = (loc: string) => { const st = { ...r.s, location: loc }; return tick(story, st, 15, fixedRng([0])).events.find(e => e.kind === 'TickResolved'); };
  check((eligible('jetty') as { rule: string | null }).rule === 'tick_gulls', 'jetty: only the gull rule is eligible');
  check((eligible('kitchen') as { rule: string | null }).rule === 'tick_kettle', 'kitchen: only the kettle rule is eligible');
  const summoned = r.idle(15, 0.5);
  check(has(summoned, e => e.kind === 'TickResolved' && e.rule === 'tick_maud_climbs'), 'tower stair: the once-only summon rule is drawn');
  check(r.present().includes('maud') && dovHere(), 'summonPerson brought Maud to the stair; the companion is still there');
  const noMore = r.idle(15, 0.5);
  check(!has(noMore, e => e.kind === 'TickResolved' && e.rule === 'tick_maud_climbs') && has(noMore, e => e.kind === 'TickResolved' && e.rule === null), 'once:true: no second summon (nothing else eligible)');
  r.idle(15, 0.5); // keep the tick log honest: ticks are replayable like any turn

  const up = r.move('to_lamp_room');
  check(has(up, e => e.kind === 'Moved' && e.to === 'lamp_room') && fired(up, 'lamp_room_reached') && has(up, e => e.kind === 'ActEntered' && e.act === 2), 'the freed hatch leads up; entering the lamp room enters act 2');
  check(route.map(x => x[1]).filter((v, i, a) => a.indexOf(v) === i).length >= 3, 'the companion was checked at three or more distinct locations');
}

// ── 3. Act 2: combine, voice, examine, deduce ────────────────────────────────
section('act 2 / combine / deduce');
{
  const r = main;
  check(r.s.act === 2 && r.s.location === 'lamp_room' && r.s.clock === 1140, 'act 2: lamp room, 19:00');
  check(r.present().includes('dov') && !r.present().includes('oilskin_woman'), 'companion present at the top of the tower; Ines is on the stair');
  check(buildNarrationContext(story, r.s, [], 'full').clock.weather === 'Sea fog', 'weather has changed to fog');
  check(fired(r.log.slice(-40), 'drawer_wick') && r.where('lamp_wick').kind === 'inventory', 'giveItem: the promised wick is in the inventory');
  check(!r.cand().objects.some(o => o.id === 'torn_page'), 'the hidden page is not offered');
  check(r.cand().objects.some(o => o.id === 'dust_sheet'), 'the dust sheet is');

  // Tick weights: three eligible Rules in the lamp room (fog bell, dull lens).
  const draw = (d: number) => (tick(story, r.s, 15, fixedRng([d])).events.find(e => e.kind === 'TickResolved') as { rule: string | null }).rule;
  check(draw(0.1) === 'tick_fog_bell' && draw(0.9) === 'tick_lens_dull', 'weighted draw picks among the fog bell and the dull lens');

  check(has(r.idle(15, 0.9), e => e.kind === 'TickResolved' && e.rule === 'tick_lens_dull'), 'logged tick: the dull lens');
  // The prose invites lighting the lamp and putting the wick in the burner: both answer, and point at the real step.
  const light = r.go('light the lamp', { verb: 'use', target: 'lamp_lens' });
  check(fired(light, 'lamp_wants_wick') && !r.s.flags.lamp_primed, 'light the lamp: the dry burner answers, and primes nothing');
  const wick = r.go('put the wick in the burner', { verb: 'use', target: 'lamp_wick', secondary: 'lamp_lens' });
  check(fired(wick, 'wick_wants_oil') && !fired(wick, 'prime_lamp'), 'the wick in the burner: soak it first, and primes nothing');
  const comb = r.go('combine wick and can', { verb: 'combine', target: 'lamp_wick', secondary: 'oil_can' });
  check(has(comb, e => e.kind === 'Combined') && fired(comb, 'prime_lamp'), 'combine → prime_lamp (item order does not matter)');
  check(r.cand().objects.some(o => o.id === 'torn_page') && !r.cand().objects.some(o => o.id === 'dust_sheet'), 'the combine revealed the page and hid the dust sheet');
  check(draw(0.9) === 'tick_lamp_hum', 'primed lamp: a third tick Rule joins the draw');

  const exam = r.go('examine the lens', { verb: 'examine', target: 'lamp_lens' });
  check(fired(exam, 'lens_examined') && fired(exam, 'lens_flaw_noted') && r.s.knows.player.lens_is_cracked === true, 'examine → flag → grantFact to the player (same cascade)');
  check(has(exam, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_lens'), 'clue_lens found');
  const polish = r.go('polish the lens', { verb: 'use', target: 'soft_cloth', secondary: 'lamp_lens' });
  check(has(polish, e => e.kind === 'Used' && e.object === 'soft_cloth' && e.on === 'lamp_lens') && fired(polish, 'polish_lens') && r.s.flags.lens_polished === true, 'use … on … matches a secondary-target Rule');
  check(r.probe({ verb: 'use', target: 'soft_cloth' }).events.some(e => e.kind === 'RuleFired' && e.rule === 'polish_lens') === false, 'a plain use of the cloth does not');

  check(has(r.idle(15, 0.9), e => e.kind === 'TickResolved' && e.rule === 'tick_lamp_hum'), 'logged tick: primed lamp, polished lens → the burner hum');
  const page = r.go('read the page', { verb: 'read', target: 'torn_page' });
  check(has(page, e => e.kind === 'FactLearned' && e.fact === 'log_page_torn') && has(page, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_page'), 'reading the page teaches the fact and finds its clue');
  const half = r.go('deduce partly', { verb: 'deduce', facts: ['oil_watered'] });
  check(has(half, e => e.kind === 'Deduced') && !r.s.ended, 'naming only one of the two facts does not end the game');
  const done = r.go('it was the doctored oil', { verb: 'deduce', facts: ['oil_watered', 'log_page_torn'] });
  check(fired(done, 'deduce_saboteur') && r.s.ended === 'lamp_restored', 'two-fact deduction → lamp_restored');
  check(has(done, e => e.kind === 'BeatQueued') === false && buildNarrationContext(story, r.s, done, 'full').beats.some(b => b.includes('lamp room goes very quiet')), 'the ending beat reaches the narration context');
  check(has(r.go('look', { verb: 'look' }), e => e.kind === 'IntentRejected'), 'turns after the end are rejected');
  check(r.replays(), 'main run: replaying the log reproduces the final State exactly');
}

// ── 4. Branches on fresh Investigations ──────────────────────────────────────
section('key given to the cook');
{
  const r = new Run('give', 21);
  toAct1(r);
  r.move('to_jetty'); r.ask('orrin', 'cargo_was_barrels');
  r.go('open chest', { verb: 'open', target: 'tackle_chest' }); r.go('take key', { verb: 'take', target: 'store_key' });
  r.move('to_kitchen');
  const g = r.go('give the key to Maud', { verb: 'give', target: 'store_key', person: 'maud' });
  check(has(g, e => e.kind === 'Given' && e.object === 'store_key' && e.person === 'maud') && fired(g, 'maud_takes_key'), 'give trigger fires on the right item and person');
  check(r.where('store_key').kind === 'nowhere' && r.s.persons.maud.disposition === 'warm', 'takeItem removed the key; setDisposition warmed Maud');
  check(exitLock(story, r.s, 'kitchen', 'to_store') === null && r.move('to_store').some(e => e.kind === 'Moved'), 'unlockExit: the store opens without the key in hand');
  check(r.replays(), 'give branch replays exactly');
}
section('examining a document reads it');
{
  // The words a player uses for a log or a dipstick are "examine", "check", "look at": they read it.
  const r = new Run('examine_document', 24);
  const chest = r.go('examine the chest', { verb: 'examine', target: 'tackle_chest' });
  check(has(chest, e => e.kind === 'Examined') && !has(chest, e => e.kind === 'Read'), 'examining an Object with no document is still an examine');
  r.move('to_kitchen'); r.ask('oilskin_woman', 'cargo_was_barrels');
  const log = r.go('examine the log', { verb: 'examine', target: 'keeper_log' });
  check(has(log, e => e.kind === 'IntentSelected' && e.verb === 'examine') && has(log, e => e.kind === 'Read' && e.object === 'keeper_log') && !has(log, e => e.kind === 'Examined'),
    'examining the log reads it (the log keeps what was selected)');
  check(fired(log, 'log_read_starts_storm') && r.s.act === 1, 'and fires the read Rule: the act turns as it does on read');
  r.move('to_jetty'); r.ask('orrin', 'cargo_was_barrels');
  r.go('open chest', { verb: 'open', target: 'tackle_chest' });
  r.go('take key', { verb: 'take', target: 'store_key' });
  r.move('to_kitchen'); r.move('to_store');
  const cask = r.go('check the dipstick', { verb: 'examine', target: 'oil_cask' });
  check(has(cask, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'oil_watered') && has(cask, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_oil'),
    'checking the cask\'s dipstick teaches the watered oil, as reading it does');
  check(r.replays(), 'examine-as-read replays exactly');
  const ctx = buildNarrationContext(story, r.s, cask, 'full');
  const caskObj = story.objects.find(o => o.id === 'oil_cask')!;
  check(JSON.stringify(ctx.beats) === JSON.stringify([...caskObj.beats, caskObj.document]), 'the narrator gets the cask\'s own beats, then its document', JSON.stringify(ctx.beats));
  // Ids are unique per kind, not across kinds: a person who shares a document's id is still examined.
  const clash = Story.parse(variant(raw => { raw.objects.push({ id: 'orrin', name: 'tide ledger', beats: ['A ledger of tides.'], placement: { kind: 'location', location: 'oil_store' }, item: false, document: 'High water at six.' }); }));
  const c = new Run('id_clash', 25, clash);
  const looked = c.go('examine the boatman', { verb: 'examine', target: 'orrin' });
  check(has(looked, e => e.kind === 'Examined' && e.object === 'orrin') && !has(looked, e => e.kind === 'Read'), 'examining a person present is never turned into reading an Object out of reach');
}

section('using one thing on another fires a combine Rule');
{
  const r = new Run('use_as_combine', 26);
  toAct2(r);
  const soak = r.go('soak the wick in the oil', { verb: 'use', target: 'lamp_wick', secondary: 'oil_can' });
  check(has(soak, e => e.kind === 'Used') && fired(soak, 'prime_lamp') && r.s.flags.lamp_primed === true, 'use the wick on the oil can primes the lamp, as combining them does');
  check(fired(r.go('light the lamp', { verb: 'use', target: 'lamp_lens' }), 'lamp_primed_waits'), 'light the lamp once primed: it waits for dusk');
  check(r.replays(), 'use-as-combine replays exactly');
}

section('the lamp room before the loft scene');
{
  // Reaching the lamp room in act 1 before Orrin runs for the loft: no promise, but the wick is there.
  const r = new Run('no_promise', 28);
  toAct1(r);
  r.move('to_jetty'); r.ask('orrin', 'cargo_was_barrels');
  r.go('open chest', { verb: 'open', target: 'tackle_chest' }); r.go('take key', { verb: 'take', target: 'store_key' });
  r.move('to_kitchen'); r.move('to_store'); r.go('read cask', { verb: 'read', target: 'oil_cask' });
  r.move('to_kitchen'); r.ask('maud', 'oil_watered');
  r.move('to_tower'); r.ask('dov', 'hatch_sticks'); r.go('shove the hinge', { verb: 'use', target: 'hatch_hinge' });
  const up = r.move('to_lamp_room');
  check(r.s.act === 2 && !r.s.flags.wick_promised && fired(up, 'wick_found') && r.where('lamp_wick').kind === 'inventory', 'act 2 without the promise: the spare wick is found by the lens');
  check(fired(r.go('soak the wick', { verb: 'combine', target: 'lamp_wick', secondary: 'oil_can' }), 'prime_lamp'), 'and the lamp can still be primed');
}

section('names, people examined, mentions, short words');
{
  const r = new Run('names_and_words', 30);
  check(['Ines', 'Tarrow'].every(n => unintroducedNames(story, r.s).includes(n)) && !unintroducedNames(story, r.s).includes('Maud'),
    'the woman in oilskins\' name is withheld until her introduction; people with no alias are not');
  const left = r.move('to_kitchen');
  check(buildNarrationContext(story, r.s, left, 'full', 'jetty').mentions.includes('The Jetty'), 'the place just left reaches the narrator by name (mentions), not by id');
  const looked = r.go('examine the woman in oilskins', { verb: 'examine', target: 'oilskin_woman' });
  const inesBeats = story.persons.find(p => p.id === 'oilskin_woman')!.beats;
  check(inesBeats.every(b => buildNarrationContext(story, r.s, looked, 'compact').beats.includes(b)), 'examining a person gives the narrator their beats');
  r.go('read the log', { verb: 'read', target: 'keeper_log' });
  check(!unintroducedNames(story, r.s).includes('Ines'), 'once the log introduces her, her name is free');
  const k = new Run('keys', 32); toAct1(k);
  const keySel = { kind: 'intent', verb: 'ask', person: 'maud', topic: 'store_key_in_chest' } as const;
  check((confineSelection(keySel, k.cand(), 'ask maud where the keys are kept') as { topic?: string }).topic === 'store_key_in_chest', 'a plural matches a short topic word ("keys" for "key")');
}

section('the diary\'s persons page');
{
  // Three people told the same Fact: each is listed in their own words where the story gives them a voice.
  const r = new Run('diary_voices', 33);
  r.ask('orrin', 'cargo_was_barrels');
  r.move('to_kitchen'); r.ask('oilskin_woman', 'cargo_was_barrels');
  const persons = playerView(story, r.log).diary.persons;
  const barrels = story.facts.find(f => f.id === 'cargo_was_barrels')!;
  check(JSON.stringify(persons.find(p => p.id === 'orrin')?.told) === JSON.stringify([{ text: barrels.voices!.orrin, quoted: true }]),
    'Orrin is listed with what he said, quoted', JSON.stringify(persons.find(p => p.id === 'orrin')?.told));
  check(JSON.stringify(persons.find(p => p.id === 'oilskin_woman')?.told) === JSON.stringify([{ text: barrels.statement }]), 'someone with no voice for it is listed with the Fact\'s statement');
}

section('an act that begins where the player stands');
{
  // Reading the log in the kitchen turns act 1, whose anchor is the kitchen: a new chapter, not an arrival.
  const fr = new Run('feed_in_place', 29);
  const said: EventPayload = { kind: 'Narrated', text: 'prose', beats: [] };
  const log: EventPayload[] = [...fr.log, said];
  log.push(...fr.move('to_kitchen'), said);
  log.push(...fr.ask('oilskin_woman', 'cargo_was_barrels'), said);
  log.push(...fr.go('read the log', { verb: 'read', target: 'keeper_log' }), said);
  const prose = feedOf(story, log).filter(f => f.kind === 'prose') as Array<{ location?: string; act?: { id: number } }>;
  check(fr.s.act === 1 && prose.at(-1)?.act?.id === 1 && prose.at(-1)?.location === undefined, 'an act begun in place gets its chapter heading and no location heading', JSON.stringify(prose.at(-1)));
  check(prose[1]?.location === "The Keepers' Kitchen" && !prose[1]?.act, 'walking into the kitchen still heads the prose with the location');
}

section('early log read');
{
  const r = new Run('early_log', 22);
  r.move('to_kitchen');
  const es = r.go('read the log', { verb: 'read', target: 'keeper_log' });
  check(r.s.persons.oilskin_woman.introduced && r.s.act === 0 && !fired(es, 'log_read_starts_storm'), 'the introduction does not depend on the act change (barrels unknown → still act 0)');
  check(r.replays(), 'early-log branch replays exactly');
}
section('proximity at the origin (suspected engine fault)');
{
  // Orrin is at the jetty until 16:00. A rule that fires on proximity to him AND requires
  // location net_loft should not fire while he stands at the jetty and the player walks to the loft.
  const r = new Run('proximity_probe', 23);
  toAct1(r);
  r.move('to_jetty');
  check(r.present().includes('orrin') && personLocation(story, r.s, 'orrin') === 'jetty', 'setup: Orrin and the player are both at the jetty');
  r.move('to_loft');
  check(r.s.location === 'net_loft' && personLocation(story, r.s, 'orrin') === 'jetty', 'setup: the player is now in the loft; Orrin is still at the jetty');
  check(!r.s.flags.orrin_at_loft, 'proximity Rule with when.location=net_loft must not fire when Orrin is NOT in the loft',
    'ENGINE BUG: proximity is computed from presence at the START of the turn but when.location is checked AFTER the move, so walking out of Orrin\'s room into the rule\'s room fires it');
  check(r.replays(), 'proximity-probe branch replays exactly');
}
section('endings on fresh Investigations');
{
  const bad = new Run('bad', 31);
  const b = bad.go('it was the cook', { verb: 'deduce', facts: [], person: 'maud' });
  check(fired(b, 'deduce_cook') && bad.s.ended === 'wrong_accusation', 'suspect-only deduction → wrong_accusation');
  check(bad.replays(), 'bad ending replays exactly');

  const good = new Run('good', 32);
  toAct2(good);
  check(good.s.act === 2 && good.where('lamp_wick').kind === 'inventory', 'fast route reaches act 2 with the wick');
  good.go('combine', { verb: 'combine', target: 'oil_can', secondary: 'lamp_wick' });
  good.go('read page', { verb: 'read', target: 'torn_page' });
  good.go('deduce', { verb: 'deduce', facts: ['oil_watered', 'log_page_torn'] });
  check(good.s.ended === 'lamp_restored', 'good ending on a fresh game');
  check(good.replays(), 'good ending replays exactly');

  const late = new Run('timeout', 33);
  toAct2(late);
  let guard = 0; while (!late.s.ended && guard++ < 20) late.wait();
  check(late.s.ended === 'ship_lost' && late.s.clock >= 1320, 'ten o\'clock in act 2 → ship_lost');
  check(late.s.persons.oilskin_woman.override === null, 'dismissPerson ran before endGame');
  check(guard <= 8, 'the deadline is a handful of waits away', String(guard));
  check(late.replays(), 'timeout ending replays exactly');
}

// ── 6. Pinned semantics (docs/adr/0005) ──────────────────────────────────────
// Each of the seven decisions, on a variant of the fixture authored here.
const load = (raw: unknown) => Story.parse(raw);
section('pinned 1: the opening counts as entering an act');
{
  const v = load(variant(r => {
    r.rules.push({ id: 'jetty_welcome', trigger: { kind: 'enter', location: 'jetty' }, once: true, effects: [{ kind: 'setFlag', flag: 'welcomed' }] });
    r.rules.push({ id: 'orrin_nods', trigger: { kind: 'proximity', person: 'orrin' }, when: { act: [0] }, once: true, effects: [{ kind: 'setFlag', flag: 'nodded' }] });
  }));
  const r = new Run('opening', 41, v);
  check(fired(r.log, 'jetty_welcome') && r.s.flags.welcomed === true, 'an enter Rule on the opening location fires on the opening turn');
  check(fired(r.log, 'orrin_nods') && r.s.flags.nodded === true, 'a proximity Rule for someone standing there fires on the opening turn');
  check(r.log.every(e => e.kind !== 'TurnReceived'), 'and both before any player turn');
  r.move('to_kitchen');
  check(!fired(r.move('to_jetty'), 'jetty_welcome'), 'once: returning does not fire it again');
  check(r.replays(), 'the opening replays exactly');
}
section('pinned 2: proximity fires on arrival, not every turn');
{
  const r = new Run('arrival', 42);
  const into = r.move('to_kitchen');
  check(fired(into, 'maud_greets'), 'walking into the kitchen: the repeatable maud_greets fires on arrival');
  check(!fired(r.look(), 'maud_greets') && !fired(r.look(), 'maud_greets'), 'and not on the turns the player stays');
  r.move('to_jetty');
  check(fired(r.move('to_kitchen'), 'maud_greets'), 'leaving and coming back is a new arrival');
  check(r.replays(), 'replays exactly');

  const ahead = load(variant(r2 => {
    r2.rules.push({ id: 'meet_ines_starts_act2', trigger: { kind: 'proximity', person: 'oilskin_woman' }, when: { act: [0] }, once: true, effects: [{ kind: 'advanceAct', act: 2 }] });
  }));
  const a = new Run('arrival_act', 43, ahead);
  const met = a.move('to_kitchen');
  check(fired(met, 'meet_ines_starts_act2') && a.s.act === 2 && a.s.location === 'lamp_room', 'a proximity Rule that enters an act does so on the arrival turn itself');
  check(!a.cand().persons.some(p => p.id === 'oilskin_woman'), 'so the next command is chosen against the new act, not against someone who is no longer there');

  const sched = load(variant(r2 => {
    r2.persons.find((p: { id: string }) => p.id === 'orrin').schedule['0'] = { default: { kind: 'at', location: 'jetty' }, byPeriod: { afternoon: { kind: 'at', location: 'kitchen' } } };
    r2.rules.push({ id: 'orrin_comes_in', trigger: { kind: 'proximity', person: 'orrin' }, when: { location: ['kitchen'] }, once: false, effects: [{ kind: 'playBeat', beats: ['The boatman stamps in out of the wind.'] }] });
  }));
  const b = new Run('arrival_schedule', 44, sched);
  b.move('to_kitchen');
  let noon: EventPayload[] = []; let guard = 0;
  while (currentPeriod(sched, b.s) === 'morning' && guard++ < 20) noon = b.idle(15);
  check(fired(noon, 'orrin_comes_in') && b.present().includes('orrin'), 'a schedule that brings someone to the player is an arrival, on the Tick that crosses the period');
  check(!fired(b.idle(15), 'orrin_comes_in'), 'the following Tick, with him still there, fires nothing');
  check(b.replays(), 'replays exactly');
}
section('pinned 3: an act boundary is time enough for every rumour');
{
  const r = new Run('rumour_act', 45);
  const told = r.ask('orrin', 'cargo_was_barrels');
  check(has(told, e => e.kind === 'GrantScheduled' && e.person === 'maud'), 'the rumour to Maud is scheduled one period out, in the morning');
  r.move('to_kitchen');
  const entered = r.go('read the log', { verb: 'read', target: 'keeper_log' });
  const at = entered.findIndex(e => e.kind === 'ActEntered');
  check(at >= 0 && entered.findIndex(e => e.kind === 'FactLearned' && e.person === 'maud' && e.fact === 'cargo_was_barrels') > at,
    'entering act 1 delivers it right after ActEntered, though no period boundary was crossed');
  check(r.s.pendingGrants.length === 0 && ASKABLE(r, 'maud', 'cargo_was_barrels', 'ask'), 'the queue is empty and Maud can be asked at once');
  check(r.replays(), 'replays exactly');

  const tickAct = load(variant(r2 => {
    r2.rules.push({ id: 'tick_jump', trigger: { kind: 'tick' }, when: { act: [0], location: ['jetty'] }, once: true, weight: 100, effects: [{ kind: 'advanceAct', act: 1 }] });
  }));
  const t = new Run('tick_act', 46, tickAct);
  t.idle(15, 0.99);
  check(t.s.act === 1 && t.s.clock === tickAct.acts[1].startClockMinutes, 'a Tick that enters an act starts it at the act\'s own clock, with no Tick minutes added');

  const atStart = validateStory(variant(r2 => {
    r2.rules.push({ id: 'bell_at_start', trigger: { kind: 'clock', atMinutes: 840, act: [1] }, once: true, effects: [{ kind: 'cue', sound: 'bell' }] });
  }));
  check(!atStart.ok && atStart.issues.some(i => i.level === 'fail' && i.at === 'rules/bell_at_start/trigger'), 'a clock Rule restricted to an act, at that act\'s start time, fails validation');
  const daily = validateStory(variant(r2 => {
    r2.rules.push({ id: 'daily_chime', trigger: { kind: 'clock', atMinutes: 840 }, once: false, effects: [{ kind: 'cue', sound: 'bell' }] });
  }));
  check(daily.ok && daily.issues.some(i => i.level === 'warn' && i.at === 'rules/daily_chime/trigger'), 'an unrestricted daily Rule at some act\'s start time only warns');
  const overnight = validateStory(variant(r2 => {
    r2.rules.push({ id: 'midnight', trigger: { kind: 'clock', atMinutes: 0, act: [2] }, once: true, effects: [{ kind: 'cue', sound: 'bell' }] });
  }));
  check(overnight.ok && !overnight.issues.some(i => i.at === 'rules/midnight/trigger'), 'an overnight clock Rule (midnight in an evening act) is accepted silently');
}
section('pinned 4: leave Rules judge from the room being left');
{
  const v = load(variant(r2 => {
    r2.rules.unshift({ id: 'enter_kitchen_listed_first', trigger: { kind: 'enter', location: 'kitchen' }, once: false, effects: [{ kind: 'cue', sound: 'door' }] });
    r2.rules.push({ id: 'orrin_calls_after', trigger: { kind: 'leave', location: 'jetty' }, when: { location: ['jetty'], personsPresent: ['orrin'] }, once: false, effects: [{ kind: 'cue', sound: 'shout' }] });
  }));
  const r = new Run('leave', 47, v);
  const out = r.move('to_kitchen');
  check(fired(out, 'orrin_calls_after'), 'when.location and when.personsPresent are judged from the jetty being left');
  const order = out.filter(e => e.kind === 'RuleFired').map(e => (e as { rule: string }).rule);
  check(order.indexOf('jetty_foghorn') < order.indexOf('orrin_calls_after') && order.indexOf('orrin_calls_after') < order.indexOf('enter_kitchen_listed_first')
    && order.indexOf('enter_kitchen_listed_first') < order.indexOf('maud_greets'),
    'firing order is leave, then enter, then arrivals; Story order holds only within each', order.join(','));
  check(r.replays(), 'replays exactly');
}
section('pinned 5: a player can accuse anyone met; examine and use reach people');
{
  const r = new Run('suspects', 48);
  const accuse = (c: ReturnType<Run['cand']>) => inCandidateSet({ kind: 'intent', verb: 'deduce', facts: [], person: 'maud' }, c);
  check(JSON.stringify(r.cand().suspects.map(p => p.id)) === '["orrin"]', 'at the opening the only suspect is whoever stands there');
  check(!accuse(r.cand()), 'Maud, not yet met, cannot be accused');
  r.move('to_kitchen'); r.move('to_jetty');
  check(r.cand().suspects.some(p => p.id === 'maud') && !r.present().includes('maud') && accuse(r.cand()), 'once met, Maud can be accused from the jetty');
  check(r.cand().suspects.find(p => p.id === 'oilskin_woman')?.name === 'the woman in oilskins', 'suspects carry the label the player knows them by');
  check(inCandidateSet({ kind: 'intent', verb: 'examine', target: 'orrin' }, r.cand()), 'examine accepts a person present');
  check(inCandidateSet({ kind: 'intent', verb: 'use', target: 'tackle_chest', secondary: 'orrin' }, r.cand()), 'use … on accepts a person present');
  check(!inCandidateSet({ kind: 'intent', verb: 'take', target: 'orrin' }, r.cand()) && !inCandidateSet({ kind: 'intent', verb: 'examine', target: 'maud' }, r.cand()),
    'but only for those verbs, and only someone present');
  // What the prose says a thing or person is, the parser can resolve to it: the latch is on the chest.
  const jettyCands = r.cand();
  check(jettyCands.objects.find(o => o.id === 'tackle_chest')?.description.some(b => b.includes('latch')) === true
    && jettyCands.location.description.some(b => b.includes('tackle chest')) && jettyCands.persons.every(p => p.description.length > 0),
    'candidates carry the beats the narrator describes the location, objects and persons from');
  // Flavour the narrator made canon is part of what the prose has said: a detail it invented resolves too.
  const hinge = 'One brass hinge is green with salt.';
  const observed = candidates(story, apply(story, r.s, { kind: 'ObservationRecorded', observation: { key: 'chest_hinge', subject: 'tackle_chest', text: hinge } }));
  check(observed.objects.find(o => o.id === 'tackle_chest')?.description.includes(hinge) === true
    && !observed.persons.some(p => p.description.includes(hinge)) && !observed.location.description.includes(hinge),
    'an Observation joins its own subject\'s description, and no other');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'open', target: 'tackle_chest', secondary: 'latch' }, jettyCands))
    === '{"kind":"intent","verb":"open","target":"tackle_chest"}', 'a field the verb does not read is dropped, not fatal: "break the latch" stays open the chest');
  check(confineSelection({ kind: 'intent', verb: 'open', target: 'latch' }, jettyCands).kind === 'none', 'a field the verb reads is still confined to the set');
  // A question about something else keeps no topic: no Fact is handed out unasked.
  const barrels = { kind: 'intent', verb: 'ask', person: 'orrin', topic: 'cargo_was_barrels' } as const;
  check(JSON.stringify(confineSelection(barrels, jettyCands, 'ask how long he has been working here')) === '{"kind":"intent","verb":"ask","person":"orrin"}',
    'a question that shares no word with the topic\'s phrases is asked with no topic (a deflection)');
  check(['ask him about the barrels', 'what was the cargo?', 'what about that barrel'].every(t => (confineSelection(barrels, jettyCands, t) as { topic?: string }).topic === 'cargo_was_barrels'),
    'a question in the topic\'s words keeps it');
  // A real id in a slot the verb does not read is a misplaced argument: moved to the one slot that takes it,
  // never dropped into a weaker intent (talk to nobody, an accusation of nobody).
  const moved: Array<[Selection, string]> = [
    [{ kind: 'intent', verb: 'talk', target: 'orrin' }, '{"kind":"intent","verb":"talk","person":"orrin"}'],
    [{ kind: 'intent', verb: 'deduce', facts: [], target: 'orrin' }, '{"kind":"intent","verb":"deduce","facts":[],"person":"orrin"}'],
    [{ kind: 'intent', verb: 'move', target: 'to_kitchen' }, '{"kind":"intent","verb":"move","exit":"to_kitchen"}'],
    [{ kind: 'intent', verb: 'show', target: 'tackle_chest', secondary: 'orrin' }, '{"kind":"intent","verb":"show","target":"tackle_chest","person":"orrin"}'],
  ];
  check(moved.every(([sel, want]) => JSON.stringify(confineSelection(sel, jettyCands)) === want),
    'a real id in an unread field moves to the one slot that takes it', JSON.stringify(moved.map(([sel]) => confineSelection(sel, jettyCands))));
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'ask', person: 'orrin', topic: 'whistle_at_neck' }, jettyCands)) === '{"kind":"intent","verb":"ask","person":"orrin"}',
    'an invented topic is dropped: ask with no topic, the designed deflection');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'open', target: 'to_kitchen' }, jettyCands)) === '{"kind":"intent","verb":"move","exit":"to_kitchen"}',
    'open with an exit as target is a move through it');
  check(confineSelection({ kind: 'intent', verb: 'close', target: 'to_kitchen' }, jettyCands).kind === 'none', 'but closing a way is not going through it: none');
  const kitchenRun = new Run('names', 27); kitchenRun.move('to_kitchen');
  const kc = kitchenRun.cand();
  const ways: Array<[Selection, string]> = [
    [{ kind: 'intent', verb: 'use', target: 'bar' }, 'to_tower'],          // "lift the bar": the exit's name, not its id
    [{ kind: 'intent', verb: 'open', target: 'padlock' }, 'to_store'],     // "unlock the padlock"
    [{ kind: 'intent', verb: 'use', target: 'store_key', secondary: 'to_store' }, 'to_store'], // "unlock the store door with the key": its own key
    [{ kind: 'intent', verb: 'open', exit: 'to_store' }, 'to_store'],      // the door in the exit slot
  ];
  check(ways.every(([sel, exit]) => JSON.stringify(confineSelection(sel, kc)) === JSON.stringify({ kind: 'intent', verb: 'move', exit })),
    'a way named by its name, or opened, used or used on, is moved through', JSON.stringify(ways.map(([sel]) => confineSelection(sel, kc))));
  check(confineSelection({ kind: 'intent', verb: 'examine', target: 'bar' }, kc).kind === 'none', 'examining a way is not going through it');
  check(confineSelection({ kind: 'intent', verb: 'use', target: 'keeper_log', secondary: 'padlock' }, kc).kind === 'none', 'anything but the way\'s own key used on it is none, not a move');
  const clashSet = { ...kc, persons: [...kc.persons, { id: 'to_store', name: 'the storeman', description: [] }] };
  check(confineSelection({ kind: 'intent', verb: 'use', target: 'keeper_log', secondary: 'to_store' }, clashSet).kind === 'intent'
    && (confineSelection({ kind: 'intent', verb: 'use', target: 'keeper_log', secondary: 'to_store' }, clashSet) as { verb: string }).verb === 'use',
    'a person sharing an exit\'s id is a person, not a way');
  check(confineSelection({ kind: 'intent', verb: 'use', person: 'tackle_chest' }, jettyCands).kind === 'none',
    'where two slots could take it (use: target or secondary), it stays none');
  const accused = r.go('it was the woman in oilskins', { verb: 'deduce', facts: [], person: 'oilskin_woman' });
  const ctx = buildNarrationContext(story, r.s, accused, 'compact');
  check(!fired(accused, 'deduce_cook') && JSON.stringify(ctx.personsNamed) === '[{"id":"oilskin_woman","label":"the woman in oilskins"}]',
    'an absent suspect reaches the narrator by the label the player knows, not as a bare id', JSON.stringify(ctx.personsNamed));
  check(!gateNarration(ctx, { prose: 'You name her. Far off in the kitchen, Tarrow would not have flinched.', observations: [] }).ok,
    'her surname, which no id carries, is still an invention to the gate (an id like "oilskin_woman" itself still licenses a first name: review finding H8)');
  const diary = playerView(story, r.log).diary.persons.map(p => p.id).sort().join();
  check(diary === r.cand().suspects.map(p => p.id).sort().join(), 'the diary\'s people met are exactly the suspects', diary);
  check(r.replays(), 'replays exactly');
}
section('pinned 6 and 7: visibleFromAct gates speech; knownBy player is honoured');
{
  const v = load(variant(r2 => {
    r2.facts.push({ id: 'relief_overdue', statement: 'The relief boat was due three days ago.', knownBy: ['player'], visibleFromAct: 0, topics: ['the relief boat'] });
    r2.clues.push({ id: 'clue_relief', name: 'Overdue', fact: 'relief_overdue', summary: 'The relief boat is three days late.' });
  }));
  const r = new Run('known_by_player', 49, v);
  check(r.s.knows.player.relief_overdue === true && r.cand().knownFacts.some(f => f.id === 'relief_overdue'), 'a Fact knownBy player is known from the start, and may be named in a deduction');
  check(has(r.log, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_relief') && r.log.every(e => e.kind !== 'TurnReceived'), 'its Clue is found on the opening turn');
  check(ASKABLE(r, 'orrin', 'relief_overdue', 'tell'), 'and the player can tell it to someone who does not know it');
  check(r.replays(), 'replays exactly');

  const early = new Run('early_learning', 50);
  early.move('to_kitchen');
  early.go('read the log', { verb: 'read', target: 'keeper_log' });
  check(early.s.act === 0 && early.s.knows.player.crane_found_at_lamp === true, 'reading a document teaches its Fact before the Fact\'s visibleFromAct (the prover reports it as EARLY)');
  check(!ASKABLE(early, 'maud', 'crane_found_at_lamp', 'ask'), 'but nobody tells the player that Fact before its act');
}

// ── Transcript: only those a turn involved ───────────────────────────────────
section('transcript holds only turns that involve the person');
{
  const r = new Run('transcript', 51);
  r.move('to_kitchen');
  check(r.present().includes('maud') && r.present().includes('oilskin_woman'), 'Maud and Ines share the kitchen');
  r.ask('maud', 'cargo_was_barrels');
  const after = apply(story, r.s, { kind: 'Narrated', text: 'Maud wipes her hands.', beats: [] });
  check(isDeepStrictEqual(after.transcript.maud?.map(l => `${l.speaker}:${l.text}`), ['player:ask maud about cargo_was_barrels', 'person:Maud wipes her hands.']), 'the person addressed gets the player\'s line, then the prose', JSON.stringify(after.transcript.maud));
  check(!after.transcript.oilskin_woman, 'a person present but not addressed gets nothing');
  const look = r.look();
  const looked = apply(story, r.s, { kind: 'Narrated', text: 'The kitchen is warm.', beats: [] });
  check(has(look, e => e.kind === 'Looked') && isDeepStrictEqual(looked.transcript, r.s.transcript), 'a turn that addresses nobody leaves every transcript alone');
  const idle = r.idle(15);
  check(has(idle, e => e.kind === 'TickResolved') && isDeepStrictEqual(apply(story, r.s, { kind: 'Narrated', text: 'Steam rises.', beats: [] }).transcript, r.s.transcript), 'a Tick addresses nobody either');
  check(r.replays(), 'replays exactly');
}

// ── Ambience in the view ─────────────────────────────────────────────────────
section('ambience: the view names sounds from Story data');
{
  const log = (s: Story) => startInvestigation(s, 53).events;
  check(isDeepStrictEqual(playerView(story, log(story)).ambience, { bed: null, weather: null }), 'a Story with no ambience: both null');
  const base = (raw: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    raw.locations.find((l: { id: string }) => l.id === 'jetty').ambience = 'jetty_bed';
    raw.weathers.find((w: { id: string }) => w.id === 'calm').ambience = 'still_air';
  };
  const plain = load(variant(base));
  check(isDeepStrictEqual(playerView(plain, log(plain)).ambience, { bed: 'jetty_bed', weather: 'still_air' }), 'the location\'s bed and the act\'s weather layer');
  const over = load(variant(raw => { base(raw); raw.acts[0].ambience = { jetty: 'jetty_act0' }; }));
  check(playerView(over, log(over)).ambience.bed === 'jetty_act0', 'an act\'s override beats the location\'s bed');
  const bad = validateStory(variant(raw => { raw.acts[0].ambience = { nowhere: 'x' }; }));
  check(!bad.ok && bad.issues.some(i => i.level === 'fail' && i.at === 'acts/0/ambience'), 'an act override for an unknown location fails validation');
}

// ── quietWeight ──────────────────────────────────────────────────────────────
section('quietWeight: "nothing happens" competes in the tick draw');
{
  const total = (rs: { weight?: number }[]) => rs.reduce((n, x) => n + (x.weight ?? 1), 0);
  const eligible = eligibleTickRules(story, new Run('quiet_probe', 52).s);
  const q = load(variant(raw => { raw.quietWeight = total(eligible); })); // a half share
  const base = new Run('quiet', 52, q);
  const rules = eligibleTickRules(q, base.s);
  check(rules.length > 0 && rules.length === eligible.length, 'the jetty has eligible tick Rules', String(rules.length));
  const inRule = tick(q, base.s, 15, fixedRng([0]));
  check(inRule.events.some(e => e.kind === 'TickResolved' && e.rule === rules[0].id) && fired(inRule.events, rules[0].id), 'a draw in the first Rule\'s share fires that Rule');
  const inQuiet = tick(q, base.s, 15, fixedRng([0.75]));
  check(inQuiet.events.some(e => e.kind === 'TickResolved' && e.rule === null) && !inQuiet.events.some(e => e.kind === 'RuleFired'), 'a draw in the quiet share fires nothing (rule null)');
  check(inQuiet.state.clock === base.s.clock + 15, 'the quiet Tick still passes its time');
  const waited = resolveTurn(q, base.s, { text: 'wait', selection: { kind: 'intent', verb: 'wait' } }, fixedRng([0.75]));
  check(waited.events.some(e => e.kind === 'TickResolved' && e.rule === null) && !waited.events.some(e => e.kind === 'RuleFired'), 'the explicit wait verb uses the same draw');
  check(chooseByWeight(rules, 0.999, q.quietWeight) === null && chooseByWeight(rules, 0.999) === rules[rules.length - 1], 'without a quiet weight the last Rule takes the top of the draw (as before)');
  const none = tick(story, base.s, 15, fixedRng([0.999]));
  check(none.events.some(e => e.kind === 'TickResolved' && e.rule !== null), 'no quietWeight: some Rule always fires while one is eligible');
}

section('beats shown word for word, and hints');
{
  // The opening's thought is the player's to read, not the narrator's to tell; a clock Rule's world event keeps its authored time.
  const r = new Run('shown', 41);
  const said: EventPayload = { kind: 'Narrated', text: 'prose', beats: [] };
  const opening = buildNarrationContext(story, r.s, r.log, 'opening');
  const thought = 'Three dark nights, and nobody on the mainland thought to ask why.';
  check(opening.shown.includes(thought) && !opening.beats.includes(thought) && !opening.events.some(e => e.kind === 'BeatQueued' && e.as),
    'a thought beat reaches the narrator only as "shown", never as a beat or an event');
  const log: EventPayload[] = [...r.log, said];
  check(JSON.stringify(feedOf(story, log).map(f => f.kind)) === '["prose","thought"]', 'the opening feed is its prose, then the thought', JSON.stringify(feedOf(story, log)));
  {
    const marked = feedOf(story, [...r.log, { kind: 'Narrated', text: 'You can see rope on the chest. Beside the Tackle chest, a gull.', beats: [] }])[0];
    check(marked.kind === 'prose' && JSON.stringify(marked.here) === JSON.stringify({ persons: ['Orrin Vale'], objects: ['tackle chest'] }),
      'a scene entry says who is here and what lies here, by the sidebar\'s names', JSON.stringify(marked.kind === 'prose' && marked.here));
    check(marked.kind === 'prose' && JSON.stringify(marked.marks) === JSON.stringify([{ phrase: 'Tackle chest', name: 'tackle chest' }]),
      'marks: a thing the player could examine, by its name as the prose spells it, with the name for the command; a one-word alias ("chest") is not a mark', JSON.stringify(marked.kind === 'prose' && marked.marks));
    const articled = Story.parse({ ...story, objects: story.objects.map(o => (o.id === 'tackle_chest' ? { ...o, aliases: [...(o.aliases ?? []), 'the box'] } : o)) });
    const box = feedOf(articled, [...r.log, { kind: 'Narrated', text: 'A gull sat on the box.', beats: [] }])[0];
    check(box.kind === 'prose' && !box.marks?.length, 'an alias that is one word after its article ("the box") is not a mark either', JSON.stringify(box.kind === 'prose' && box.marks));
    // Scenery: the same chest, examinable but not listed anywhere the player is told what is worth their attention.
    const scenic = Story.parse({ ...story, objects: story.objects.map(o => (o.id === 'tackle_chest' ? { ...o, scenery: true } : o)) });
    const plain = feedOf(scenic, [...r.log, { kind: 'Narrated', text: 'Beside the Tackle chest, a gull.', beats: [] }])[0];
    check(plain.kind === 'prose' && JSON.stringify(plain.here?.objects) === '[]' && !plain.marks?.length,
      'scenery is not in the "You see" line and is not underlined', JSON.stringify(plain));
    check(!playerView(scenic, r.log).objects.some(o => o.id === 'tackle_chest'), 'scenery is not in the objects list (nor the Try chips built from it)');
    check(candidates(scenic, r.s).objects.some(o => o.id === 'tackle_chest'), 'scenery is still in the candidate set, so it can be examined');
    const carried = Story.parse({ ...story, objects: story.objects.map(o => (o.item ? { ...o, scenery: true } : o)) });
    check(validateStory(carried).issues.some(i => i.level === 'warn' && /is scenery but also an item/.test(i.message)), 'the validator warns on scenery the player must carry');
  }
  {
    // A scene: the same opening Beat as a passage of the story, and a Fact granted silently beside it.
    const scened = Story.parse({ ...story, rules: story.rules.map(x => (x.id === 'first_thought' ? { ...x, effects: [...x.effects.map(f => (f.kind === 'playBeat' ? { ...f, as: 'scene' as const } : f)),
      { kind: 'grantFact' as const, person: 'player', fact: story.facts[0].id, silent: true }] } : x)) });
    const sr = startInvestigation(scened, 41);
    const sctx = buildNarrationContext(scened, sr.state, sr.events, 'opening');
    check(sctx.shown.includes(thought) && !sctx.beats.includes(thought) && !sctx.facts.some(f => f.id === story.facts[0].id) && !sctx.events.some(e => e.kind === 'FactLearned' && e.silent),
      'a scene Beat reaches the narrator only as "shown", and a silent grant not at all');
    check(sr.state.knows.player[story.facts[0].id] === true, '…yet the silent Fact is learned');
    const sf = feedOf(scened, [...sr.events, said]);
    check(JSON.stringify(sf.map(f => f.kind)) === '["prose","prose"]' && sf[1].kind === 'prose' && sf[1].shown === true && sf[1].text === thought && !sf[1].location,
      'the feed shows the scene as prose of its own, after the narrator\'s, marked shown and with no heading', JSON.stringify(sf));
    const lone = feedOf(scened, [...sr.events, { kind: 'Narrated', text: '', beats: [] }]);
    check(lone.length === 1 && lone[0].kind === 'prose' && lone[0].shown === true && lone[0].alone === true, 'a scene shown with nothing else is a moment of its own (alone)', JSON.stringify(lone));
    const bare = Story.parse({ ...story, rules: [...story.rules, { id: 'hush', trigger: { kind: 'tick' }, once: true, effects: [{ kind: 'grantFact', person: 'player', fact: story.facts[0].id, silent: true }] }] });
    check(validateStory(bare).issues.some(i => i.level === 'warn' && /silent grant/.test(i.message)), 'the validator warns on a silent grant that no shown Beat says');
  }
  check(playerView(story, log).hint && JSON.stringify(hintFor(story, r.s, new Set())?.id) === '"ask_the_cook"', 'act 0: the general hint is on offer');
  const hinted: EventPayload[] = [...log, { kind: 'HintShown', hint: 'ask_the_cook' }];
  const fed = feedOf(story, hinted);
  check(isDeepStrictEqual(replay(story, hinted, 41), r.s) && fed.at(-1)?.kind === 'hint' && fed.length === 3, 'a HintShown changes nothing in the State and is a feed block of its own', JSON.stringify(fed.at(-1)));

  {
    // A hint ladder: each rung holds only once the rung before it has been shown, listed last rung first.
    const laddered = Story.parse({ ...story, hints: [
      { id: 'rung_3', after: 'rung_2', when: { act: [0] }, text: 'The cook keeps the log of the light; ask her for it.' },
      { id: 'rung_2', after: 'rung_1', when: { act: [0] }, text: 'The cook has been here longest of anyone.' },
      { id: 'rung_1', when: { act: [0] }, text: 'Someone on this rock knows more than the log says.' },
      ...story.hints] });
    const climb = (shown: string[]) => hintFor(laddered, r.s, new Set(shown))?.id;
    check(climb([]) === 'rung_1' && climb(['rung_1']) === 'rung_2' && climb(['rung_1', 'rung_2']) === 'rung_3' && climb(['rung_1', 'rung_2', 'rung_3']) === 'rung_3',
      'a hint ladder climbs one rung per hint shown, and stays on its last rung', JSON.stringify([climb([]), climb(['rung_1']), climb(['rung_1', 'rung_2'])]));
    check(validateStory(laddered).ok, 'a ladder listed last rung first validates', JSON.stringify(validateStory(laddered).issues.filter(i => i.level === 'fail')));
    const upsideDown = Story.parse({ ...laddered, hints: [...laddered.hints].reverse() });
    check(validateStory(upsideDown).issues.some(i => i.level === 'fail' && /must be listed after this hint/.test(i.message)), 'a rung listed after the rung it needs fails: it could never be reached');
    const solved: State = { ...r.s, flags: { ...r.s.flags, ladder_solved: true as const } };
    const conditioned = Story.parse({ ...laddered, hints: laddered.hints.map(h => (h.id === 'rung_1' ? { ...h, when: { act: [0], flagsNone: ['ladder_solved'] } } : h)) });
    const all = new Set(['rung_1', 'rung_2', 'rung_3']);
    check(hintFor(conditioned, r.s, all)?.id === 'rung_3' && !['rung_1', 'rung_2', 'rung_3'].includes(hintFor(conditioned, solved, all)?.id ?? ''),
      'a rung holds only while the rung it follows does: solved on the first rung, the whole ladder goes', hintFor(conditioned, solved, all)?.id);
    const shadowed = Story.parse({ ...laddered, hints: [laddered.hints[0], { id: 'always', text: 'z' }, ...laddered.hints.slice(1)] });
    check(validateStory(shadowed).issues.some(i => i.level === 'fail' && /never shown: "always"/.test(i.message)), 'a hint listed after one that always holds wherever it does fails: it is never shown');
    const dangling = Story.parse({ ...story, hints: [{ id: 'lost', after: 'nowhere', text: 'x' }, ...story.hints] });
    check(validateStory(dangling).issues.some(i => i.level === 'fail' && /no hint "nowhere"/.test(i.message)), 'a rung after a hint that does not exist fails');
    const onlyRungs = Story.parse({ ...story, hints: [{ id: 'r2', after: 'r1', text: 'x' }, { id: 'r1', when: { location: ['jetty'] }, text: 'y' }] });
    check(validateStory(onlyRungs).issues.some(i => i.level === 'warn' && /no hint that holds throughout/.test(i.message)), 'a rung is never the hint that holds throughout an act');
  }
  {
    // A question that gives the answer away fails; one that keeps to the subject's words passes.
    const answered = story.facts[0];
    const withQ = (question: string) => Story.parse({ ...story, facts: story.facts.map(f => (f.id === answered.id ? { ...f, answer: 'The keeper drowned himself.', question } : f)) });
    const leaky = validateStory(withQ('How was it that the keeper drowned?'));
    check(leaky.issues.some(i => i.level === 'fail' && /gives the answer away/.test(i.message) && /drowned/.test(i.message)), 'a question carrying a word of the answer that the topics do not hold fails', JSON.stringify(leaky.issues.filter(i => /question/.test(i.at))));
    check(!validateStory(withQ('What do you make of it?')).issues.some(i => /question/.test(i.at)), 'a question in the subject\'s own words passes');
    check(validateStory(withQ('Did the keeper drown?')).issues.some(i => i.level === 'fail' && /gives the answer away/.test(i.message)), 'a near word gives the answer away too ("drown" for "drowned")');
  }

  toAct1(r);
  const atHatch = hintFor(story, { ...r.s, location: 'tower_stair' }, new Set())?.id;
  check(atHatch === 'hatch_trick' && hintFor(story, r.s, new Set())?.id === 'ask_the_cook', 'at the swollen hatch the specific hint comes before the general one', atHatch);
  const before = r.log.length;
  for (let i = 0; i < 40 && !fired(r.log.slice(before), 'orrin_ducks_into_loft'); i++) r.idle(15, 0.999);
  const all: EventPayload[] = [...r.log.slice(0, before), ...r.log.slice(before).flatMap((e): EventPayload[] => e.kind === 'TickResolved' ? [said, e] : [e]), said];
  const world = feedOf(story, all).find(f => f.kind === 'world' && f.text.startsWith('Through the window')) as { clock: number } | undefined;
  check(world?.clock !== undefined && world.clock % 1440 === 960 && world.clock <= r.s.clock, 'a clock Rule\'s world event is stamped with its authored time, not the later turn clock', JSON.stringify(world));
  check(r.replays(), 'the run replays exactly');
  {
    // An arrival's world event is stamped with the arrival's clock, the time its heading shows.
    const up = new Run('stamp_arrival', 43);
    const base: EventPayload[] = [...up.log, said, { kind: 'TurnReceived', text: 'x' }, { kind: 'FlagSet', flag: 'tower_unbarred' }, { kind: 'Moved', from: 'jetty', to: 'kitchen', exit: 'to_kitchen' }, said];
    const climb = resolveTurn(story, replay(story, base, 43), { text: 'go tower', selection: { kind: 'intent', verb: 'move', exit: 'to_tower' } });
    const fed = feedOf(story, [...base, ...climb.events, said]);
    const head = fed.filter(f => f.kind === 'prose').at(-1) as { clock?: number } | undefined;
    const swell = fed.find(f => f.kind === 'world' && f.text.startsWith('Damp has swollen')) as { clock: number } | undefined;
    check(swell !== undefined && head?.clock !== undefined && swell.clock === head.clock, 'an arrival\'s world event carries the arrival\'s time', JSON.stringify([head?.clock, swell]));
    // A clock Rule that changes act before its beat still stamps its own time, not one measured from the new act's start.
    const v = Story.parse(variant(raw => raw.rules.unshift({ id: 'evening_falls', trigger: { kind: 'clock', atMinutes: 900, act: [0] }, once: true,
      effects: [{ kind: 'advanceAct', act: 1 }, { kind: 'playBeat', as: 'world', beats: ['The lamp-room bell rings three.'] }] })));
    const w = new Run('stamp_act', 44, v);
    const log2: EventPayload[] = [...w.log, said];
    for (let i = 0; i < 20 && w.s.act === 0; i++) log2.push(...w.wait(), said);
    const bell = feedOf(v, log2).find(f => f.kind === 'world' && f.text.startsWith('The lamp-room bell')) as { clock: number } | undefined;
    check(bell !== undefined && bell.clock >= 0 && bell.clock % 1440 === 900, 'a clock Rule that changes act stamps its own authored time', JSON.stringify(bell));
  }

  const late = new Run('hint_late', 42);
  toAct2(late);
  check(late.s.act === 2 && hintFor(story, late.s, new Set())?.id === 'light_the_lamp' && playerView(story, late.log).hint, 'act 2 has its own hint');
  const hintless = validateStory(variant(raw => { raw.hints = raw.hints.filter((h: { id: string }) => h.id !== 'light_the_lamp'); }));
  check(hintless.ok && hintless.issues.some(i => i.at === 'hints' && i.message.startsWith('act 2 has no hint')), 'an act with no hint that always holds is warned on', JSON.stringify(hintless.issues.filter(i => i.at === 'hints')));
  const early = validateStory(variant(raw => { raw.hints.push({ id: 'names_ines', text: 'Ines Tarrow knows more than she says.' }); }));
  check(early.issues.some(i => i.at === 'hints/names_ines/text' && i.level === 'warn'), 'a hint that names someone with an alias is warned on: it skips the introduction gate');
  const dupe = validateStory(variant(raw => { raw.hints.push({ ...raw.hints[0] }); }));
  check(!dupe.ok && dupe.issues.some(i => i.at.startsWith('hints')), 'a duplicate hint id fails validation', JSON.stringify(dupe.issues.filter(i => i.level === 'fail')));
}

// ── 5. Coverage ──────────────────────────────────────────────────────────────
section('coverage');
{
  const never = story.rules.map(r => r.id).filter(id => !everFired.has(id));
  check(never.length === 0, 'every Rule fired at least once across the runs', never.join(', '));
  const wanted = ['ExitLockChanged', 'PersonMoved', 'GrantScheduled', 'CuePlayed', 'BeatQueued', 'ObjectPlaced', 'DispositionChanged', 'ActEntered', 'GameEnded', 'ClueDiscovered', 'TickResolved'];
  const missing = wanted.filter(k => !everKinds.has(k));
  check(missing.length === 0, 'the Event kinds each Effect produces were all seen', missing.join(', '));
}

console.log(`\n${fails === 0 ? 'OK' : `${fails} FAILURE(S)`}`);
process.exit(fails === 0 ? 0 : 1);
