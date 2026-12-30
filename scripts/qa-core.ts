/**
 * scripts/qa-core.ts — the new engine driven through the toy Story.
 *
 * This file is the behavioural specification for packages/engine: every
 * built-in verb, every Trigger kind, the Ledger, delayed grants, act entry,
 * endings, determinism and exact replay. It reads as a playthrough.
 *
 * Run: npx tsx scripts/qa-core.ts     Exit 1 on any FAIL.
 */
import { join } from 'node:path';
import { backs, canGoTo, pathsOf, Story, validateStory, type EventPayload, type LogEvent, type LogRow, type Selection } from '../packages/schema';
import { loadStoryDir } from '../packages/schema/load';
import { buildNarrationContext, candidates, fallbackProse, feedOf, personsPresent, shownCarries, initialState, playerView, replay, resolveTurn, startInvestigation, tick, type State } from '../packages/engine';
import { suggestionsFor } from '../services/viewFormat';
import { confineSelection, fromSelector, repairSelectionReply, settleAnswer } from '../packages/ai/selection';
import { buildNarratePrompt, buildSelectPrompt } from '../packages/ai/prompts';
import type { Ai, Judgement } from '../packages/ai/types';
import { fixedRng } from '../packages/engine/rng';
import { prove } from '../packages/engine/prover';

const story = Story.parse(loadStoryDir(join('packages', 'schema', 'fixtures', 'toy')));

let fails = 0;
const pass = (l: string) => console.log(`[PASS] ${l}`);
const fail = (l: string, d?: string) => { console.error(`[FAIL] ${l}${d ? ` — ${d}` : ''}`); fails++; };
const check = (cond: boolean, label: string, detail?: string) => (cond ? pass(label) : fail(label, detail));
const section = (t: string) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 60 - t.length))}`);

// ── Harness ──────────────────────────────────────────────────────────────────
// The game opens as the server opens it: the opening turn, with its Rules (ADR-0005).
const opening = startInvestigation(story, 42);
let s: State = opening.state;
const log: EventPayload[] = [...opening.events];
const verbsUsed = new Set<string>();
const has = (es: EventPayload[], pred: (e: EventPayload) => boolean) => es.some(pred);
const fired = (es: EventPayload[], rule: string) => has(es, e => e.kind === 'RuleFired' && e.rule === rule);

function go(text: string, sel: Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>, draw = 0): EventPayload[] {
  verbsUsed.add(sel.verb);
  const r = resolveTurn(story, s, { text, selection: { kind: 'intent', ...sel } }, fixedRng([draw]));
  log.push(...r.events); s = r.state; return r.events;
}
function idle(minutes: number, draw = 0): EventPayload[] {
  const r = tick(story, s, minutes, fixedRng([draw]));
  log.push(...r.events); s = r.state; return r.events;
}
const where = (id: string) => s.objects[id].placement;
const present = () => candidates(story, s).persons.map(p => p.id);

// ── 1. Opening ───────────────────────────────────────────────────────────────
section('opening');
check(s.act === 0 && s.location === 'hall' && s.clock === 1230, 'opening state: act 0, hall, 20:30');
{
  const c = candidates(story, s);
  check(c.objects.some(o => o.id === 'hall_clock' && o.where === 'here'), 'candidates: clock is here');
  check(c.objects.some(o => o.id === 'matches' && o.where === 'carried'), 'candidates: matches are carried');
  check(!c.objects.some(o => o.id === 'brass_key'), 'candidates: key inside a closed clock is not offered');
  check(c.persons.some(p => p.id === 'housekeeper' && p.name === 'the housekeeper'), 'candidates: housekeeper shown by alias before introduction');
  check(c.exits.some(x => x.id === 'study_door'), 'candidates: locked exits are still offered');
  check(c.topics.some(t => t.person === 'housekeeper' && t.fact === 'key_in_clock' && t.direction === 'ask'), 'candidates: she can be asked about the key');
  check(!c.topics.some(t => t.fact === 'gardener_fled'), 'candidates: act-1 fact is not a topic in act 0');
  check(c.knownFacts.length === 0, 'candidates: player knows nothing yet');
}

// ── 2. proximity on arrival, look ────────────────────────────────────────────
section('proximity on arrival / look');
{
  const es = opening.events;
  check(es[0].kind === 'InvestigationStarted', 'the opening turn begins with InvestigationStarted');
  check(fired(es, 'greet_housekeeper'), 'proximity fires on the opening: she is standing there when the game begins');
  check(has(es, e => e.kind === 'BeatQueued') && has(es, e => e.kind === 'DispositionChanged' && e.disposition === 'neutral'), 'its beat and disposition effects land');
  check(s.beats.length === 1, 'state.beats holds the beat for the opening narration');
  check(JSON.stringify(replay(story, es, 42)) === JSON.stringify(s), 'the opening turn replays from its own Events');
  const look = go('look around', { verb: 'look' });
  check(has(look, e => e.kind === 'Looked'), 'look → Looked');
  check(!has(look, e => e.kind === 'RuleFired'), 'staying together raises no proximity: nothing fires on the first look');
  check(s.beats.length === 0, 'beats cleared on the next turn');
  go('look', { verb: 'look' });
  check(s.clock === 1234, 'two looks cost 4 minutes');
}

// ── 3. locked door, inventory, bad target ───────────────────────────────────
section('move blocked / inventory / rejection');
{
  const es = go('go into the study', { verb: 'move', exit: 'study_door' });
  check(has(es, e => e.kind === 'MoveBlocked' && e.reason === 'locked' && e.lock?.kind === 'key'), 'locked exit → MoveBlocked with the key lock');
  check(s.location === 'hall', 'player stays put');
  check(has(go('inventory', { verb: 'inventory' }), e => e.kind === 'InventoryChecked'), 'inventory → InventoryChecked');
  const bad = go('take the rose', { verb: 'take', target: 'rose' });
  check(has(bad, e => e.kind === 'IntentRejected') && !has(bad, e => e.kind === 'Taken'), 'taking an object not here → IntentRejected only');
  check(!has(bad, e => e.kind === 'ClockAdvanced'), 'a rejected intent costs no time');
}

// ── 4. ask → disclosure → ledger → flag rule → delayed grant ────────────────
section('ask / disclosed / ledger');
{
  const es = go('ask her about the key', { verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  check(has(es, e => e.kind === 'Spoke' && e.person === 'housekeeper' && e.fact === 'key_in_clock'), 'Spoke with the fact');
  check(has(es, e => e.kind === 'FactDisclosed' && e.from === 'housekeeper' && e.to === 'player'), 'FactDisclosed person → player');
  check(has(es, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_key'), 'the Clue for that fact is discovered');
  check(fired(es, 'housekeeper_tells_key') && s.flags.knows_key_location === true, 'disclosed trigger fired and set its flag');
  check(fired(es, 'housekeeper_remembers_overnight') && s.pendingGrants.length === 1, 'flag trigger cascaded within the same turn; delayed grant scheduled');
  check(s.ledger.housekeeper?.told.includes('key_in_clock'), 'ledger: she has told the player');
  check(s.knows.player.key_in_clock === true, 'player knows the fact');
  check(s.persons.housekeeper.introduced, 'self-introducing person is named after first exchange');
  check(candidates(story, s).persons[0].name === 'Mrs. Hale', 'candidates now show her name');
  const again = go('ask about the key again', { verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  check(!fired(again, 'housekeeper_tells_key'), 'asking again does not refire the once rule');
  check(s.ledger.housekeeper.told.filter(f => f === 'key_in_clock').length === 1, 'ledger does not duplicate');
  const gated = go('ask about the gardener', { verb: 'ask', person: 'housekeeper', topic: 'gardener_fled' });
  check(has(gated, e => e.kind === 'Spoke' && e.fact === undefined && !e.greeting) && !has(gated, e => e.kind === 'FactDisclosed'), 'act-gated fact: deflection (not a greeting), no disclosure');
  check(!s.knows.housekeeper.master_was_afraid, 'delayed grant has not matured yet');
}

// ── 5. open container, take key, examine, drop/take ─────────────────────────
section('open / take / examine / drop');
{
  const es = go('open the clock', { verb: 'open', target: 'hall_clock' });
  check(has(es, e => e.kind === 'Opened'), 'open → Opened');
  check(fired(es, 'open_clock_knowing'), 'action rule with flag condition fires');
  check(candidates(story, s).objects.some(o => o.id === 'brass_key' && o.where === 'here'), 'key inside the open clock is now offered as here');
  const examined = go('examine the key', { verb: 'examine', target: 'brass_key' });
  check(has(examined, e => e.kind === 'Examined'), 'examine → Examined');
  // A Rule that shows the Object's own description on examine: the narrator is not handed it to tell as well.
  const keyBeats = story.objects.find(o => o.id === 'brass_key')!.beats;
  const shownCtx = buildNarrationContext(story, s, [...examined, { kind: 'BeatQueued', rule: 'any', beats: keyBeats, as: 'scene' }], 'compact');
  check(keyBeats.length > 0 && keyBeats.every(b => shownCtx.shown.includes(b) && !shownCtx.beats.includes(b)) && buildNarrationContext(story, s, examined, 'compact').beats.includes(keyBeats[0]),
    'a line shown word for word is not also a beat to tell; examined without the scene, the description is the narrator\'s');
  // Such a turn is carried whole by what it shows: the narrator is not called to retell it.
  const prior = s;
  const scene: EventPayload = { kind: 'BeatQueued', rule: 'any', beats: keyBeats, as: 'scene' };
  const noop: EventPayload = { kind: 'ObjectPlaced', object: 'brass_key', placement: prior.objects.brass_key.placement, hidden: false };
  const moved: EventPayload = { kind: 'ObjectPlaced', object: 'brass_key', placement: { kind: 'inventory' }, hidden: false };
  check(shownCarries(story, prior, [...examined, scene]) && shownCarries(story, prior, [...examined, scene, noop]),
    'an examine whose description is shown word for word needs no narration (a placement that changes nothing is no news)');
  check(!shownCarries(story, prior, examined) && !shownCarries(story, prior, [...examined, { ...scene, beats: keyBeats.slice(1) }]) && !shownCarries(story, prior, [scene]),
    '…but without the scene, with only part of it, or with nothing examined, the narrator tells it');
  check(!shownCarries(story, prior, [...examined, scene, moved]) && !shownCarries(story, prior, [...examined, scene, { kind: 'BeatQueued', rule: 'any', beats: ['A clock strikes.'] }]),
    '…and anything else the turn did (a thing moved, a beat to tell) is still the narrator\'s');
  {
    // A scene that answers a use or a telling tells the act as well ("Through the glass I looked...").
    const told = (...es: EventPayload[]) => shownCarries(story, prior, [{ kind: 'TurnReceived', text: 'x' }, ...es]);
    const use: EventPayload = { kind: 'Used', object: 'matches', on: 'hall_clock' };
    const tell: EventPayload[] = [{ kind: 'Spoke', person: 'housekeeper', fact: 'gardener_fled' }, { kind: 'FactDisclosed', from: 'player', to: 'housekeeper', fact: 'gardener_fled', agrees: true }];
    const learnt: EventPayload = { kind: 'FactLearned', person: 'player', fact: 'gardener_fled' };
    check(told(use, scene, moved) && told(...tell, scene, { ...learnt, silent: true }), 'a use or a telling that a scene answers needs no narration');
    const got: EventPayload = { kind: 'Taken', object: 'brass_key' };
    check(told(...tell, scene, { kind: 'ClueDiscovered', clue: story.clues[0].id }, { kind: 'DispositionChanged', person: 'housekeeper', disposition: 'warm' }), '…nor does the clue it teaches, or a change of temper');
    check(told(got, scene) && !told(got), 'a thing taken has its notice: with a scene to follow, nothing is left to narrate');
    check(!told(use) && !told(...tell) && !told(use, { ...scene, as: 'world' }) && !told(...tell, scene, learnt) && !told(use, scene, { kind: 'BeatQueued', rule: 'any', beats: ['A clock strikes.'] }),
      '…but without a scene, or with a Fact or a beat still to tell, the narrator tells it');
    const greet: EventPayload = { kind: 'Spoke', person: 'housekeeper', greeting: true }, ask: EventPayload = { kind: 'Spoke', person: 'housekeeper' };
    check(told(greet, scene) && told(ask, scene), 'someone spoken to with no Fact in answer, and a scene answers: nothing is left to narrate');
    check(!told(greet) && !told(ask) && !told(greet, { ...scene, as: 'thought' }) && !told({ ...ask, fact: 'gardener_fled' }, { kind: 'FactDisclosed', from: 'housekeeper', to: 'player', fact: 'gardener_fled' }, scene),
      '…but with no scene, or with a Fact they say aloud, the narrator tells it');
    // The turn that ends the game, its ending's own lines among those shown: they close it, whatever else it did.
    const end: EventPayload = { kind: 'GameEnded', ending: story.endings[0].id }, last: EventPayload = { ...scene, beats: ['The door opened.', ...story.endings[0].beats] };
    const comes: EventPayload = { kind: 'PersonMoved', person: 'housekeeper', location: 'hall' };
    check(told(last, comes, end) && told({ kind: 'Dropped', object: 'brass_key' }, last, end), 'a turn that ends the game on its ending\'s own shown lines needs no narration');
    check(!told(scene, end) && !told(last) && !told(last, { kind: 'BeatQueued', rule: 'any', beats: ['A clock strikes.'] }, end), '…but with the ending\'s lines not shown, no ending, or a beat still to tell, the narrator tells it');
    // A thing a Rule reveals is told by the line the same Rule shows with it.
    const ruleFired: EventPayload = { kind: 'RuleFired', rule: story.rules[0].id }, secret = Object.keys(prior.objects).find(id => prior.objects[id].hidden)!;
    const reveal: EventPayload = { kind: 'ObjectPlaced', object: secret, placement: prior.objects[secret].placement, hidden: false };
    check(shownCarries(story, prior, [...examined, scene, ruleFired, { ...scene, as: 'notice' }, reveal]) && !shownCarries(story, prior, [...examined, scene, ruleFired, reveal]),
      'a thing revealed with a line shown by the same Rule needs no narration; revealed in silence, it does');
    // Waiting does nothing but let something happen: what it shows is all of it.
    const tock: EventPayload = { kind: 'TickResolved', minutes: 30, draw: 0, rule: null };
    check(told(tock, { ...scene, as: 'notice' }) && told(tock, scene, ...tell.map(e => (e.kind === 'FactDisclosed' ? { ...e, from: 'housekeeper', to: 'player', silent: true } as EventPayload : e))) && !told(tock) && !told(tock, { kind: 'BeatQueued', rule: 'any', beats: ['A clock strikes.'] }),
      'a wait in which something is shown needs no narration; one in which nothing is, or a beat is left to tell, does');
    // A bell that rang stays rung: the narrator is told of the authored notices of the last few turns.
    const rang: EventPayload[] = [{ kind: 'TurnReceived', text: 'x' }, { ...scene, as: 'notice', beats: ['**The bell** is ringing.'] }, { kind: 'Narrated', text: 'x', beats: [] }];
    const idle: EventPayload[] = [{ kind: 'TurnReceived', text: 'x' }, { kind: 'Narrated', text: 'x', beats: [] }];
    const lately = (...es: EventPayload[]) => buildNarrationContext(story, replay(story, [...log, ...es]), [], 'compact').lately;
    check(lately(...rang, idle[0])?.join() === '**The bell** is ringing.' && lately(...rang, ...idle, idle[0])?.join() === '**The bell** is ringing.', 'a notice is told to the narrator on the turns after it');
    check(lately(...rang.slice(0, 2)) === undefined && lately(...rang, ...idle, ...idle, ...idle, idle[0]) === undefined, '…not on its own turn, where it is still to come, and not for ever');
    const heard = replay(story, [...log, { kind: 'TurnReceived', text: 'He fled.' }, ...tell, { ...scene, beats: ['She sat down.'] }, { kind: 'Narrated', text: '', beats: [] }]);
    check(heard.transcript.housekeeper.at(-1)?.text === 'She sat down.', 'and the person remembers the scene as what was said', JSON.stringify(heard.transcript.housekeeper.slice(-2)));
  }
  {
    // The examine's minutes carry the clock past a period boundary: the housekeeper's schedule takes her offstage
    // with no PersonMoved. Someone leaving is the narrator's to tell, so the turn is not carried.
    const late: State = { ...startInvestigation(story, 1).state, act: 1, location: 'garden', clock: 1378 };
    const r = resolveTurn(story, late, { text: 'examine the rose', selection: { kind: 'intent', verb: 'examine', target: 'rose' } });
    const roseScene: EventPayload = { kind: 'BeatQueued', rule: 'any', beats: story.objects.find(o => o.id === 'rose')!.beats, as: 'scene' };
    const evs = [...r.events.slice(0, r.events.findIndex(e => e.kind === 'Examined') + 1), roseScene, ...r.events.slice(r.events.findIndex(e => e.kind === 'Examined') + 1)];
    const present = (x: State) => personsPresent(story, x).join();
    check(present(late) !== present(r.state) && !shownCarries(story, late, evs), 'an examine during which someone comes or goes on their schedule is still narrated', `${present(late)} → ${present(r.state)}`);
  }
  check(has(go('take the key', { verb: 'take', target: 'brass_key' }), e => e.kind === 'Taken') && where('brass_key').kind === 'inventory', 'take → carried');
  check(has(go('drop the key', { verb: 'drop', target: 'brass_key' }), e => e.kind === 'Dropped') && where('brass_key').kind === 'location', 'drop → lies here');
  const miss = () => resolveTurn(story, s, { text: 'polish the key on the moon', selection: { kind: 'none' } });
  const held = buildNarrationContext(story, s, miss().events, 'compact').objectsVisible;
  check(held.find(o => o.id === 'brass_key')?.carried === undefined && held.find(o => o.id === 'hall_clock')?.carried === undefined, 'an object lying here is not marked carried');
  go('take key', { verb: 'take', target: 'brass_key' });
  const inHand = buildNarrationContext(story, s, miss().events, 'compact').objectsVisible;
  check(inHand.find(o => o.id === 'brass_key')?.carried === true, 'the narration context marks what the player carries, so a miss cannot put it out of reach', JSON.stringify(inHand));
  check(has(go('close the clock', { verb: 'close', target: 'hall_clock' }), e => e.kind === 'Closed'), 'close → Closed');
  check(has(go('examine the housekeeper', { verb: 'examine', target: 'housekeeper' }), e => e.kind === 'Examined' && e.object === 'housekeeper'), 'a present person can be examined');
}

// ── 6. move with key, leave/enter rules, cue ─────────────────────────────────
section('move / enter / leave');
{
  const es = go('go to the study', { verb: 'move', exit: 'study_door' });
  check(has(es, e => e.kind === 'Moved' && e.to === 'study'), 'carrying the key opens the way');
  check(has(es, e => e.kind === 'CuePlayed' && e.sound === 'clock_chime'), 'leave rule → cue');
  check(fired(es, 'study_is_dark'), 'enter rule with flagsNone fires');
  check(!candidates(story, s).objects.some(o => o.id === 'letter'), 'hidden letter is not offered');
  check(present().length === 0, 'housekeeper stayed in the hall');
  const back = go('back', { verb: 'move', exit: 'to_hall' });
  const fwd = go('study', { verb: 'move', exit: 'study_door' });
  check(!fired(back, 'study_is_dark') && fired(fwd, 'study_is_dark'), 'once:false enter rule fires on every entry');
}

// ── 7. combine, reveal, use ──────────────────────────────────────────────────
section('combine / use');
{
  go('take candle', { verb: 'take', target: 'candle' });
  const es = go('light the candle', { verb: 'combine', target: 'matches', secondary: 'candle' });
  check(has(es, e => e.kind === 'Combined'), 'combine → Combined');
  check(fired(es, 'light_candle'), 'combine trigger matches regardless of item order');
  check(s.flags.candle_lit === true && s.objects.letter.hidden === false, 'flag set and letter revealed');
  check(candidates(story, s).objects.some(o => o.id === 'letter'), 'revealed letter is offered');
  check(has(go('use the candle', { verb: 'use', target: 'candle' }), e => e.kind === 'Used'), 'use → Used');
}

// ── 8. tick: weighted choice recorded, summon ────────────────────────────────
section('tick');
{
  // eligible in authored order: tick_cat(3), tick_fog(1), tick_housekeeper_comes_to_the_light(2) → draw 0.9 selects the third
  const es = idle(15, 0.9);
  const t = es.find(e => e.kind === 'TickResolved');
  check(t?.kind === 'TickResolved' && t.rule === 'tick_housekeeper_comes_to_the_light' && t.draw === 0.9 && t.minutes === 15, 'TickResolved records draw, choice and minutes');
  check(present().includes('housekeeper'), 'summonPerson brought her to the study');
  const cat = idle(15, 0.1);
  check(cat.find(e => e.kind === 'TickResolved')?.kind === 'TickResolved' && (cat.find(e => e.kind === 'TickResolved') as { rule: string | null }).rule === 'tick_cat', 'draw 0.1 selects the cat');
  // A probe on a copy of the state: not logged, so replay stays exact.
  const quiet = tick(story, { ...s, location: 'garden' }, 15, fixedRng([0.5])).events;
  check((quiet.find(e => e.kind === 'TickResolved') as { rule: string | null } | undefined)?.rule === 'tick_fog', 'in the garden only the fog rule is eligible');
}

// ── 9. read → learn → clue → act advance ─────────────────────────────────────
section('read / act entry');
{
  check(has(go('take the letter', { verb: 'take', target: 'letter' }), e => e.kind === 'Taken'), 'the revealed letter can be taken');
  const es = go('read the letter', { verb: 'read', target: 'letter' });
  check(has(es, e => e.kind === 'Read') && has(es, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'letter_confession'), 'read → FactLearned from Object.fact');
  check(has(es, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_letter'), 'Clue discovered');
  check(fired(es, 'read_letter') && fired(es, 'letter_opens_the_garden'), 'action rule set the flag; flag rule cascaded');
  check(has(es, e => e.kind === 'ActEntered' && e.act === 1), 'ActEntered 1');
  check(s.act === 1 && s.location === 'garden' && s.clock === 1290, 'act entry: anchor location, act clock');
  const afraid = es.findIndex(e => e.kind === 'FactLearned' && e.person === 'housekeeper' && e.fact === 'master_was_afraid');
  check(afraid > es.findIndex(e => e.kind === 'ActEntered') && s.knows.housekeeper.master_was_afraid === true && s.pendingGrants.length === 0,
    'act entry delivers the delayed grant still in flight, right after ActEntered');
  check(s.flags.garden_unlocked === true, 'garden unlocked');
  check(present().includes('housekeeper') && s.persons.housekeeper.override === undefined, 'housekeeper is in the garden by schedule, not by a pin');
  check(candidates(story, s).topics.some(t => t.fact === 'gardener_fled' && t.direction === 'ask'), 'act-1 fact is now askable');
  check(candidates(story, s).topics.some(t => t.fact === 'letter_confession' && t.direction === 'tell'), 'player may tell her about the letter');
}

// ── 10. show → disclosure player→person, takeItem/moveObject ────────────────
section('show / give');
{
  const es = go('show her the letter', { verb: 'show', target: 'letter', person: 'housekeeper' });
  check(has(es, e => e.kind === 'Shown') && has(es, e => e.kind === 'FactDisclosed' && e.from === 'player' && e.to === 'housekeeper' && e.fact === 'letter_confession'), 'show → FactDisclosed player → person');
  check(fired(es, 'housekeeper_takes_letter'), 'disclosed trigger from player fires');
  check(where('letter').kind === 'person' && s.persons.housekeeper.disposition === 'trusting', 'takeItem/moveObject/setDisposition landed');
  check(s.ledger.housekeeper.heard.includes('letter_confession'), 'ledger: she has heard it from the player');
  check(has(go('ask about the gardener', { verb: 'ask', person: 'housekeeper', topic: 'gardener_fled' }), e => e.kind === 'FactDisclosed'), 'act-1 fact disclosed now');
  const again = go('take candle', { verb: 'take', target: 'candle' }); // the candle is carried already
  check(has(again, e => e.kind === 'IntentRejected' && e.reason === 'you already have it'), 'take on a carried thing says so, and does not deny it exists');
  const gv = go('give her the candle', { verb: 'give', target: 'candle', person: 'housekeeper' });
  check(has(gv, e => e.kind === 'Given') && where('candle').kind === 'person', 'give → Given, object on the person');
  const talked = go('talk to her', { verb: 'talk', person: 'housekeeper' });
  check(has(talked, e => e.kind === 'Spoke' && e.fact === undefined && e.greeting === true), 'talk → Spoke as a greeting, without a fact');
  const greetCtx = buildNarrationContext(story, s, talked, 'compact');
  const greetLine = fallbackProse(story, greetCtx);
  check(greetLine.includes('waits for you to ask something in particular'), 'talk fallback invites a particular question', greetLine);
  const beatLine = fallbackProse(story, { ...greetCtx, beats: ['She says the clock has stopped.'] });
  check(!beatLine.includes('waits for you to ask'), 'a greeting with a beat this turn lets the beat speak, without the invitation', beatLine);
}

// ── 11. clock rule ───────────────────────────────────────────────────────────
section('clock rule');
{
  const es = go('wait', { verb: 'wait' });
  check(has(es, e => e.kind === 'TickResolved' && e.minutes === 30), 'wait is a 30-minute tick');
  go('wait', { verb: 'wait' }); go('wait', { verb: 'wait' }); go('wait', { verb: 'wait' }); go('wait', { verb: 'wait' }); // past 00:00
  check(fired(log.slice(-40), 'midnight_bells'), 'clock rule fired when the clock passed midnight');
  check(has(log.slice(-40), e => e.kind === 'BeatQueued' && e.as === 'world'), 'its beat is shown as a world event');
  check(present().length === 0, 'housekeeper offstage in late_night by schedule');
}

// ── 12. deduction → ending ───────────────────────────────────────────────────
section('deduce / ending');
{
  const es = go('it was the gardener', { verb: 'deduce', facts: ['letter_confession', 'gardener_fled'] });
  check(has(es, e => e.kind === 'Deduced') && fired(es, 'deduce_gardener'), 'deduction trigger with all facts named');
  check(has(es, e => e.kind === 'GameEnded' && e.ending === 'solved') && s.ended === 'solved', 'game ended: solved');
  const after = go('look', { verb: 'look' });
  check(has(after, e => e.kind === 'IntentRejected') && !has(after, e => e.kind === 'Looked'), 'turns after the end are rejected');
}

// ── 13. replay and determinism ───────────────────────────────────────────────
section('replay / determinism');
{
  const replayed = replay(story, log, 42);
  check(JSON.stringify(replayed) === JSON.stringify(s), 'replaying the log reproduces the final state exactly');
  // Re-run the opening of the scenario with the same draws and compare event streams.
  const run = () => {
    let st = initialState(story, 42); const out: EventPayload[] = [];
    const step = (sel: Selection, d: number) => { const r = resolveTurn(story, st, { text: 'x', selection: sel }, fixedRng([d])); out.push(...r.events); st = r.state; };
    step({ kind: 'intent', verb: 'look' }, 0);
    step({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' }, 0);
    step({ kind: 'intent', verb: 'wait' }, 0.3);
    return JSON.stringify(out);
  };
  check(run() === run(), 'same inputs and draws → identical event stream');
}

// ── 14. other endings on fresh games ─────────────────────────────────────────
section('alternate endings');
{
  s = initialState(story, 7); log.length = 0;
  const es = go('it was the housekeeper', { verb: 'deduce', facts: [], person: 'housekeeper' });
  check(has(es, e => e.kind === 'GameEnded' && e.ending === 'accused_wrongly'), 'naming a suspect alone ends it: accused_wrongly');
  s = initialState(story, 8);
  // get to act 1 quickly via the engine, then wait to 01:00
  go('ask', { verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  go('open', { verb: 'open', target: 'hall_clock' }); go('take', { verb: 'take', target: 'brass_key' });
  go('go', { verb: 'move', exit: 'study_door' }); go('take', { verb: 'take', target: 'candle' });
  go('light', { verb: 'combine', target: 'candle', secondary: 'matches' }); go('read', { verb: 'read', target: 'letter' });
  check(s.act === 1, 'shortest path reaches act 1');
  let guard = 0; while (!s.ended && guard++ < 20) go('wait', { verb: 'wait' });
  check(s.ended === 'unsolved' && s.persons.housekeeper.override === null, 'one o\'clock ends it unsolved and dismisses her');
}

// ── 14b. delayed grant matures on a period boundary, within an act ───────────
section('delayed grant / period boundary');
{
  s = startInvestigation(story, 12).state;
  go('ask her about the key', { verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  check(s.pendingGrants.length === 1 && s.boundaries === 0, 'the grant is scheduled one boundary out (act 0, night)');
  let before = true; let cross: EventPayload[] = []; let guard = 0;
  while (s.boundaries === 0 && guard++ < 10) { before = before && !s.knows.housekeeper.master_was_afraid; cross = go('wait', { verb: 'wait' }); }
  check(before, 'not known on any turn before the boundary');
  check(has(cross, e => e.kind === 'FactLearned' && e.person === 'housekeeper' && e.fact === 'master_was_afraid') && s.act === 0,
    'it matures on the turn the clock crosses into the small hours, still in act 0');
  check(s.pendingGrants.length === 0, 'pending queue emptied');
}

// ── 15. flavour and none selections ──────────────────────────────────────────
section('flavour / none');
{
  s = initialState(story, 9);
  const fl = resolveTurn(story, s, { text: 'look at the ceiling', selection: { kind: 'flavour', subject: 'the ceiling' } }).events;
  check(has(fl, e => e.kind === 'FlavourRequested') && has(fl, e => e.kind === 'ClockAdvanced'), 'flavour → FlavourRequested, costs a look');
  const no = resolveTurn(story, s, { text: 'fly', selection: { kind: 'none' } }).events;
  check(has(no, e => e.kind === 'IntentRejected') && !has(no, e => e.kind === 'ClockAdvanced'), 'none → IntentRejected, costs nothing');
}

// ── 16. player view: what has been tried (the "Try" chips) ──────────────────
section('player view: tried');
{
  let v = initialState(story, 5);
  const vlog: EventPayload[] = [{ kind: 'InvestigationStarted', story: story.id, seed: 5 }];
  const turn = (sel: Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>) => {
    const r = resolveTurn(story, v, { text: sel.verb, selection: { kind: 'intent', ...sel } }, fixedRng([0]));
    vlog.push(...r.events); v = r.state;
  };
  const view0 = playerView(story, vlog);
  check(!view0.objects.some(o => o.examined) && !view0.persons.some(p => p.spokenTo) && !view0.exits.some(x => x.visited),
    'opening view: nothing examined, spoken to or visited', JSON.stringify([view0.objects, view0.persons, view0.exits]));
  check(JSON.stringify(suggestionsFor(view0)) === JSON.stringify(['examine long-case clock', 'examine doormat', 'talk to the housekeeper', 'go study']),
    'chips: objects, then people, then places, at most four, with the sidebar\'s commands', JSON.stringify(suggestionsFor(view0)));

  turn({ verb: 'examine', target: 'mat' });
  turn({ verb: 'talk', person: 'housekeeper' });
  const view1 = playerView(story, vlog);
  check(view1.objects.find(o => o.id === 'mat')?.examined === true && !view1.objects.find(o => o.id === 'hall_clock')?.examined,
    'examine marks only that object', JSON.stringify(view1.objects));
  check(view1.persons.find(p => p.id === 'housekeeper')?.spokenTo === true, 'talk marks the person as spoken to here');
  check(!suggestionsFor(view1).some(c => c.includes('doormat') || c.startsWith('talk to')) && suggestionsFor(view1).includes('go garden'),
    'chips drop what was tried and let the next untried thing in', JSON.stringify(suggestionsFor(view1)));

  turn({ verb: 'read', target: 'hall_clock' });
  check(playerView(story, vlog).objects.find(o => o.id === 'hall_clock')?.examined === true, 'read counts as tried, like examine');
  const usedOn = playerView(story, [...vlog.filter(e => e.kind !== 'Examined' && e.kind !== 'Read'), { kind: 'Used', object: 'mat', on: 'hall_clock' }]).objects;
  check(['mat', 'hall_clock'].every(id => usedOn.find(o => o.id === id)?.examined), 'and so does using a thing, for it and for what it is used on', JSON.stringify(usedOn));

  turn({ verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  turn({ verb: 'open', target: 'hall_clock' }); turn({ verb: 'take', target: 'brass_key' });
  turn({ verb: 'move', exit: 'study_door' });
  const view2 = playerView(story, vlog);
  check(view2.location.id === 'study' && view2.exits.find(x => x.id === 'to_hall')?.visited === true,
    'in the study, the way back to the hall (where the game began) is visited', JSON.stringify(view2.exits));
  turn({ verb: 'move', exit: 'to_hall' });
  check(playerView(story, vlog).exits.find(x => x.id === 'study_door')?.visited === true, 'back in the hall, the study is visited');
}

// ── The prose's world, on this Story ─────────────────────────────────────────
// The same general mechanisms qa:stress proves on the stress Story, here on unrelated content:
// a part named in an Object's beats, a person's trait, a document examined, a miss on scenery.
section('the prose\'s world, on this Story');
{
  let w: State = startInvestigation(story, 42).state;
  const step = (sel: Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>, text = '') => {
    const r = resolveTurn(story, w, { text, selection: { kind: 'intent', ...sel } }, fixedRng([0]));
    w = r.state; return r;
  };
  const hall = candidates(story, w);
  check(hall.objects.find(o => o.id === 'hall_clock')?.description.some(b => b.includes('small door')) === true
    && hall.persons.find(p => p.id === 'housekeeper')?.description.some(b => b.includes('black dress')) === true
    && hall.location.description.some(b => b.includes('mat')),
    'the parser sees each thing\'s description: the clock\'s small door, the housekeeper\'s black dress, the hall');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'open', target: 'hall_clock', secondary: 'small door' }, hall)) === '{"kind":"intent","verb":"open","target":"hall_clock"}',
    'a part as a stray word does not sink the reading: open the small door opens the clock');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'talk', target: 'housekeeper' }, hall)) === '{"kind":"intent","verb":"talk","person":"housekeeper"}',
    'a person in the wrong slot moves to the slot talk reads');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'open', target: 'study_door' }, hall)) === '{"kind":"intent","verb":"move","exit":"study_door"}',
    'opening a door that is an exit is trying the way: open the study door moves through it');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'use', target: 'brass_key', secondary: 'study door' }, hall)) === '{"kind":"intent","verb":"move","exit":"study_door"}',
    'a key used on a door, named by its name rather than its id, is trying the way');
  const miss = resolveTurn(story, w, { text: 'draw the curtains', selection: { kind: 'none', reason: 'no candidate' } });
  check(fallbackProse(story, buildNarrationContext(story, miss.state, miss.events, 'compact')) === 'Nothing comes of it.',
    'a miss on scenery comes to nothing, and denies nothing');
  step({ verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' });
  step({ verb: 'open', target: 'hall_clock' }); step({ verb: 'take', target: 'brass_key' });
  step({ verb: 'move', exit: 'study_door' });
  const desk = step({ verb: 'examine', target: 'desk' });
  check(has(desk.events, e => e.kind === 'Examined' && e.object === 'desk') && !has(desk.events, e => e.kind === 'Read'), 'examining the desk (no document) is an examine');
  const lit = step({ verb: 'use', target: 'matches', secondary: 'candle' }, 'light the candle with the matches');
  check(fired(lit.events, 'light_candle') && w.objects.letter.hidden === false, 'using the matches on the candle fires this Story\'s combine Rule: the flame shows the letter');
  const letter = step({ verb: 'examine', target: 'letter' }, 'look at the letter');
  const letterObj = story.objects.find(o => o.id === 'letter')!;
  check(has(letter.events, e => e.kind === 'Read' && e.object === 'letter') && has(letter.events, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'letter_confession'),
    'looking at the letter reads it and teaches its Fact');
  check(fired(letter.events, 'read_letter') && w.act === 1, 'and fires this Story\'s read Rule: the garden opens, act 1 begins');
  check(JSON.stringify(buildNarrationContext(story, letter.state, letter.events, 'full').beats) === JSON.stringify([...letterObj.beats, letterObj.document]),
    'and the narrator gets the letter\'s own beats, then its text');
  const garden = story.locations.find(l => l.id === w.location)!;
  check(w.location !== 'study' && garden.beats.every(b => buildNarrationContext(story, letter.state, letter.events, 'full', 'study').beats.includes(b))
    && !garden.beats.some(b => buildNarrationContext(story, letter.state, letter.events, 'full', w.location).beats.includes(b)),
    'an act that brings the player somewhere new is narrated as an arrival there; begun in place, it is not');
}

// ── Telling and asking at the seam ───────────────────────────────────────────
// A topic offered as "tell" (the player knows it, the person does not) is the player telling.
// The selector says whether the line tells; a question about that subject is an ask with no topic.
section('telling and asking');
{
  const knows = Story.parse({ ...story, facts: story.facts.map(f => (f.id === 'letter_confession' ? { ...f, knownBy: ['player'] } : f)) });
  let w: State = startInvestigation(knows, 42).state;
  const set = candidates(knows, w);
  check(set.topics.some(t => t.person === 'housekeeper' && t.fact === 'letter_confession' && t.direction === 'tell'), 'the player\'s own Fact is offered to her as a tell topic');
  const asked = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'letter_confession' }, set, 'what do you make of the letter?');
  check(JSON.stringify(asked) === '{"kind":"intent","verb":"ask","person":"housekeeper"}', 'a question about a tell subject keeps no topic: it is an ask, not the player telling');
  const told = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'letter_confession', telling: true }, set, 'tell her about the letter');
  check(told.kind === 'intent' && told.topic === 'letter_confession', 'the same subject, told, keeps its topic');
  const unnamed = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'letter_confession', telling: true }, set, 'it was the gardener who did it');
  check(unnamed.kind === 'intent' && unnamed.topic === 'letter_confession', 'a told answer need not name its subject to count');
  const accuseThing = confineSelection({ kind: 'intent', verb: 'deduce', facts: ['letter_confession'], person: 'mat' }, set, 'i accuse the mat');
  check(accuseThing.kind === 'none', 'a deduction naming a thing as its suspect is no deduction: it could otherwise fire into an ending');
  const offTopic = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'letter_confession', telling: true, agrees: false }, set, 'i am sure it will rain');
  check(offTopic.kind === 'intent' && offTopic.topic === undefined, 'a telling line that shares no word with the subject or its answer does not use the answer up');
  const leak = confineSelection({ kind: 'flavour', subject: 'the blackmail demand that names the gardener' }, set, 'look around the hall');
  check(leak.kind === 'none', 'a flavour subject that would show the player a hidden answer becomes none');
  const ownWords = confineSelection({ kind: 'flavour', subject: 'the gardener' }, set, 'think about the gardener');
  check(ownWords.kind === 'flavour', 'the player\'s own words are never a leak');
  const plain = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' }, set, 'ask her about the key');
  check(plain.kind === 'intent' && plain.topic === 'key_in_clock', 'an ordinary ask needs no telling');
  const object = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'mat' }, set, 'ask her about the mat');
  check(JSON.stringify(object) === '{"kind":"intent","verb":"ask","person":"housekeeper"}', 'an Object given as a topic is the designed deflection, not a rejected line');
  const lens = confineSelection({ kind: 'intent', verb: 'examine', target: 'hall_clock', secondary: 'mat' }, set, 'look at the clock through the mat');
  check(JSON.stringify(lens) === '{"kind":"intent","verb":"use","target":"mat","secondary":"hall_clock"}', 'examining something with an object at hand is using that object on it');
  const byLamp = confineSelection({ kind: 'intent', verb: 'read', target: 'hall_clock', secondary: 'mat' }, set, 'read the clock by the mat');
  check(byLamp.kind === 'intent' && byLamp.verb === 'read' && byLamp.target === 'hall_clock', 'reading something by or with another object is still reading it');
  const both = { ...set, persons: [...set.persons, { id: 'gardener', name: 'The Gardener', description: [] }],
    topics: [...set.topics.filter(t => t.fact !== 'key_in_clock'), { person: 'gardener', fact: 'key_in_clock', phrase: 'the key', direction: 'ask' as const }] };
  const wrongPerson = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' }, both, 'ask her about the key');
  check(JSON.stringify(wrongPerson) === '{"kind":"intent","verb":"ask","person":"housekeeper"}', 'a topic offered only for someone else is the designed deflection, not a rejected line');
  const r = resolveTurn(knows, w, { text: 'tell her about the letter', selection: told }, fixedRng([0]));
  w = r.state;
  check(has(r.events, e => e.kind === 'FactDisclosed' && e.from === 'player' && e.to === 'housekeeper'), 'telling her discloses it to her');
  check(!candidates(knows, w).topics.some(t => t.person === 'housekeeper' && t.fact === 'letter_confession'),
    'once told, she is never offered as telling it back: a person does not repeat to the player what the player told them');
  check(JSON.stringify(repairSelectionReply({ kind: 'ask', person: 'housekeeper', topic: 'key_in_clock' })) === '{"kind":"intent","verb":"ask","person":"housekeeper","topic":"key_in_clock"}',
    'a reply that puts the verb in "kind" is read as that intent');
  check(JSON.stringify(repairSelectionReply({ kind: 'none', reason: 'x' })) === '{"kind":"none","reason":"x"}', 'a well-formed reply is left alone');
}

// ── A told answer is judged ──────────────────────────────────────────────────
// Telling a person a Fact the player holds (an answer, a reading) carries whether what the line claims agrees
// with the Fact's statement; the selector judges it server side, and disclosed Rules may branch on it.
section('a told answer is judged');
{
  const judged = Story.parse({
    ...story,
    facts: story.facts.map(f => (f.id === 'letter_confession' ? { ...f, knownBy: ['player'] } : f)),
    rules: [...story.rules,
      { id: 'told_right', trigger: { kind: 'disclosed', fact: 'letter_confession', from: 'player', agrees: true }, once: true, effects: [{ kind: 'playBeat', beats: ['Right.'] }] },
      { id: 'told_wrong', trigger: { kind: 'disclosed', fact: 'letter_confession', from: 'player', agrees: false }, once: true,
        effects: [{ kind: 'playBeat', beats: ['Wrong.'] }, { kind: 'grantFact', person: 'player', fact: 'master_was_afraid' }] }],
    clues: [...story.clues, { id: 'clue_afraid', name: 'Afraid', fact: 'master_was_afraid', summary: 'He was afraid.' }],
  });
  const w0: State = startInvestigation(judged, 42).state;
  const set = candidates(judged, w0);
  const entry = set.topics.find(t => t.person === 'housekeeper' && t.fact === 'letter_confession' && t.direction === 'tell');
  check(entry?.answer === judged.facts.find(f => f.id === 'letter_confession')!.statement, 'a tell topic carries its answer (here the statement), for the selector to judge against');
  check(set.topics.filter(t => t.direction === 'ask').every(t => t.answer === undefined), 'an ask topic does not: nothing a person knows is shown before it is told');
  const withAnswer = Story.parse({ ...judged, facts: judged.facts.map(f => (f.id === 'letter_confession' ? { ...f, answer: 'It was the gardener.' } : f)) });
  check(candidates(withAnswer, startInvestigation(withAnswer, 42).state).topics.find(t => t.fact === 'letter_confession')?.answer === 'It was the gardener.',
    'a Fact\'s own answer, when it has one, is what the selector judges against; its statement stays what is narrated');
  const tell = (agrees?: boolean) => resolveTurn(judged, w0, { text: 'tell her', selection: { kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'letter_confession', telling: true, ...(agrees === undefined ? {} : { agrees }) } }, fixedRng([0]));
  const right = tell(true), wrong = tell(false), plain = tell();
  check(has(right.events, e => e.kind === 'FactDisclosed' && e.agrees === true) && fired(right.events, 'told_right') && !fired(right.events, 'told_wrong'), 'an agreeing answer fires the Rule that waits for one');
  check(has(wrong.events, e => e.kind === 'FactDisclosed' && e.agrees === false) && fired(wrong.events, 'told_wrong') && !fired(wrong.events, 'told_right'), 'a contrary answer fires the other');
  check(fired(plain.events, 'told_right') && has(plain.events, e => e.kind === 'FactDisclosed' && e.agrees === true), 'an answer not judged is taken as agreeing');
  const untold = confineSelection({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock', agrees: false }, set, 'ask her about the key');
  check(untold.kind === 'intent' && untold.agrees === undefined, 'agrees means nothing on a line that does not tell: dropped');
  const contrary = wrong.state;
  check(contrary.knows.housekeeper?.letter_confession === true && contrary.ledger.housekeeper?.contrary?.includes('letter_confession') === true
    && !contrary.ledger.housekeeper?.heard.includes('letter_confession'),
    'a contrary answer: she knows the subject was answered, and her Ledger records the player\'s contrary claim, not the Fact');
  check(!buildNarrationContext(judged, contrary, wrong.events, 'full').ledger.some(l => l.heard.length > 0),
    'the narrator is never told she heard the right answer the player did not give');
  check(!candidates(judged, contrary).topics.some(t => t.fact === 'letter_confession'), 'and the answered subject is offered in neither direction: the first answer holds');
  const fails = (trigger: object) => validateStory({ ...story, rules: [...story.rules, { id: 'probe', trigger, once: true, effects: [{ kind: 'playBeat', beats: ['x'] }] }] })
    .issues.filter(i => i.level === 'fail' && i.at.startsWith('rules/probe/')).length;
  check(fails({ kind: 'disclosed', fact: 'key_in_clock', from: 'housekeeper', agrees: false }) === 1, 'validator: only the player\'s answers are judged, so agrees on another teller can never fire');
  check(fails({ kind: 'disclosed', fact: 'key_in_clock', to: 'player', agrees: true }) === 1, 'validator: nor on a disclosure to the player');
  check(fails({ kind: 'disclosed', fact: 'key_in_clock', from: 'player', agrees: false }) === 0, 'validator: agrees on the player\'s answer is fine');
  const p = prove(judged);
  check(p.lines.find(l => l.goal.id === 'clue_afraid')?.reachable === true, 'the prover offers the contrary answer too: a Clue only a wrong answer gives is REACHABLE');
}

// ── Settling a told answer at the endpoint ───────────────────────────────────
// A question never tells; a told answer is judged by the AI's judge when it has one, and one that cannot be judged
// commits nothing (ADR-0005 §11).
section('settling a told answer');
{
  const knows = Story.parse({ ...story, facts: story.facts.map(f => (f.id === 'letter_confession' ? { ...f, knownBy: ['player'], answer: 'The gardener wrote it.' } : f)) });
  const set = candidates(knows, startInvestigation(knows, 42).state);
  const told = { kind: 'intent' as const, verb: 'ask' as const, person: 'housekeeper', topic: 'letter_confession', telling: true };
  const q1 = confineSelection(told, set, 'is it the gardener who wrote it?');
  const q2 = confineSelection(told, set, 'I wonder whether the gardener wrote the letter');
  check(q1.kind === 'intent' && q1.topic === undefined && !q1.telling && q2.kind === 'intent' && q2.topic === undefined,
    'a line put as a question never tells, whatever the selector says');
  const stray = confineSelection({ ...told, facts: ['key_in_clock'] } as Selection, set, 'the gardener wrote it');
  check(stray.kind === 'intent' && stray.topic === 'letter_confession' && !('facts' in stray), 'a field the verb never reads (facts on an ask) is dropped, not the answer');
  const looked = confineSelection({ kind: 'intent', verb: 'look', target: 'hall_clock' }, set, 'look at the clock');
  check(JSON.stringify(looked) === '{"kind":"intent","verb":"examine","target":"hall_clock"}', 'look with a target is examining it');
  const around = confineSelection({ kind: 'intent', verb: 'look', target: 'room' }, set, 'look around the room');
  check(JSON.stringify(around) === '{"kind":"intent","verb":"look"}', 'look with a word that names nothing is still a look, never a miss');
  const lookThrough = confineSelection({ kind: 'intent', verb: 'look', target: 'hall_clock', secondary: 'mat' }, set, 'look at the clock through the mat');
  check(JSON.stringify(lookThrough) === '{"kind":"intent","verb":"use","target":"mat","secondary":"hall_clock"}', 'look at X through Y, given as look, is Y used on X');
  const quoted = [`"Did the gardener write it?" I ask.`, `say "was it the gardener who wrote it?"`, `(is it the gardener?)`];
  check(quoted.every(line => { const q = confineSelection(told, set, line); return q.kind === 'intent' && q.topic === undefined; }),
    'a question inside quotation marks or brackets is still a question');
  const statements = ['Holmes, who else but the gardener wrote it', 'When I saw the ink I knew: the gardener wrote the letter',
    'Do not be absurd, the gardener wrote the letter', 'Whether you like it or not, the gardener wrote it', 'What a fool I was. The gardener wrote it.'];
  check(statements.every(line => { const q = confineSelection(told, set, line); return q.kind === 'intent' && q.topic === 'letter_confession'; }),
    'a statement that opens with a question word is still a statement');
  const vocative = confineSelection(told, set, 'Mrs Hale, was it the gardener');
  check(vocative.kind === 'intent' && vocative.topic === undefined, 'a question addressed by name is a question, whoever is named');
  // An answer that runs on after a comma, or leaves its subject out, opens a clause with "is", "was" or "has" and asks nothing.
  const answers = ['The gardener wrote it, has ink on his cuffs', 'He is the writer, was the gardener here for years', 'It is the gardener, is he not',
    'The gardener, was dismissed for the letter', 'the gardener, is hiding the letter', 'was written by the gardener', 'has the hand of the gardener', 'Could be the gardener'];
  const dropped = answers.filter(line => { const q = confineSelection(told, set, line); return !(q.kind === 'intent' && q.topic === 'letter_confession' && q.telling); });
  check(dropped.length === 0, 'an answer that runs on after a comma, or leaves out its subject, is an answer', dropped.join(' | '));
  const unmarked = ['Mrs Hale, is he the gardener', 'was it the gardener', 'tell me, did the gardener write it', 'Is the gardener the writer', 'has she told the gardener', 'is he not the gardener', 'did Hobbs write the letter'];
  const taken = unmarked.filter(line => { const q = confineSelection(told, set, line); return !(q.kind === 'intent' && q.topic === undefined); });
  check(taken.length === 0, 'a question without its question mark is still a question', taken.join(' | '));
  const judging = (verdict: Judgement | null | 'throw'): Ai => ({
    select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ },
    judge: async () => { if (verdict === 'throw') throw new Error('down'); return verdict; },
  });
  const right = await settleAnswer(told, set, 'the gardener wrote it', [], judging('right'));
  const wrong = await settleAnswer({ ...told, agrees: true }, set, 'the cook wrote it', [], judging('wrong'));
  const failed = await settleAnswer(told, set, 'the gardener wrote it', [], judging('throw'));
  const unknown = await settleAnswer(told, set, 'the gardener wrote it', [], judging(null));
  const noJudge = await settleAnswer(told, set, 'the gardener wrote it', [], { select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ } });
  check(right.kind === 'intent' && right.agrees === true && wrong.kind === 'intent' && wrong.agrees === false, 'the judge decides: its verdict replaces the selector\'s');
  check([failed, unknown, noJudge].every(x => x.kind === 'none' && !!x.reason && /again/.test(x.reason)),
    'an answer that cannot be judged (judge down, off the subject, or no judgement at all) commits nothing, and the miss says it may be given again');
  check(!buildSelectPrompt({ text: 'x', candidates: set, recentTexts: [] }).user.includes('The gardener wrote it.'),
    'the selector is never shown a hidden answer: it picks the subject by what the line names, and the judge alone decides');
  const selectorJudged = await settleAnswer({ ...told, agrees: false }, set, 'the cook wrote it', [], { select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ } });
  check(selectorJudged.kind === 'intent' && selectorJudged.agrees === false, 'with no judge, a judgement already on the Selection (a recorded one) stands');
  // Two subjects the player may answer on: the line is about the first one it names, whichever the selector chose.
  const twoSubjects = { ...set, topics: [...set.topics,
    { person: 'housekeeper', fact: 'master_was_afraid', phrase: 'the master', direction: 'tell' as const, answer: 'He was afraid.' }] };
  const asked: string[] = [];
  const recordingJudge: Ai = { select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ },
    judge: async input => { asked.push(input.answer); return 'wrong'; } };
  const swapped = await settleAnswer({ ...told }, twoSubjects, 'the master wrote it', [], recordingJudge);
  check(swapped.kind === 'intent' && swapped.topic === 'master_was_afraid' && asked[0] === 'He was afraid.',
    'an answer about the subject the line names is judged on that subject, even when the selector chose the other one');
  const earlier: string[][] = [];
  const contextJudge: Ai = { ...recordingJudge, judge: async input => { earlier.push(input.recentTexts); return 'wrong'; } };
  await settleAnswer({ ...told }, twoSubjects, 'the master wrote it', ['the letter is hers'], contextJudge);
  await settleAnswer({ ...told }, twoSubjects, 'he wrote it', ['the letter is hers'], contextJudge);
  check(earlier[0].length === 0 && earlier[1].length === 1, 'the judge is given the earlier lines only when this one does not name its subject', JSON.stringify(earlier));
  const answerNamed = await settleAnswer({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock', telling: true }, set, 'the letter was written by the gardener, with the study key', [], judging('right'));
  check(answerNamed.kind === 'intent' && answerNamed.topic === 'letter_confession' && answerNamed.agrees === true,
    'a telling line that names a subject the player answers on is an answer on it, even when the selector chose a subject the person can be asked', JSON.stringify(answerNamed));
  const keyFirst = await settleAnswer({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock', telling: true }, set, 'I am certain the study key was hidden in the clock, the letter said as much', [], judging('wrong'));
  check(keyFirst.kind === 'intent' && keyFirst.topic === 'key_in_clock' && keyFirst.agrees === undefined,
    'a line about a subject they can be asked that mentions an answer subject only after it stays where it is: the answer is not spent', JSON.stringify(keyFirst));
  const onKey = { kind: 'intent' as const, verb: 'ask' as const, person: 'housekeeper', topic: 'key_in_clock', telling: true };
  const offSubject = await settleAnswer(onKey, set, 'the letter and the study key, I found them both', [], judging(null));
  const notAnAnswer = await settleAnswer(onKey, set, 'the letter and the study key, I found them both', [], judging('unanswered'));
  check(JSON.stringify(offSubject) === JSON.stringify(onKey) && JSON.stringify(notAnAnswer) === JSON.stringify(onKey),
    'a line moved onto an answer subject that the judge does not rule right or wrong goes on as the selector chose it: no miss, no press, no answer spent');
  const cabRank = { ...set, topics: [...set.topics, { person: 'housekeeper', fact: 'master_was_afraid', phrase: 'the cab rank', direction: 'tell' as const, answer: 'He was afraid.' }] };
  const oneWord = await settleAnswer(onKey, cabRank, 'the cab was late, and the study key was in the clock', [], judging('wrong'));
  const wholePhrase = await settleAnswer(onKey, cabRank, 'the cab rank is empty, and the study key was in the clock', [], judging('wrong'));
  check(oneWord.kind === 'intent' && oneWord.topic === 'key_in_clock' && wholePhrase.kind === 'intent' && wholePhrase.topic === 'master_was_afraid', 'a line is moved onto an answer subject only by one of its phrases whole, never one word of it', JSON.stringify(oneWord));
  // "The clergyman is a swindler" sounds like an accusation: the selector may hear a deduction in an answer.
  const deduced = { kind: 'intent' as const, verb: 'deduce' as const, facts: ['key_in_clock'] };
  const asDeduction = await settleAnswer(deduced, set, 'the letter is a forgery by a swindler', [], judging('wrong'));
  check(asDeduction.kind === 'intent' && asDeduction.verb === 'ask' && asDeduction.topic === 'letter_confession' && asDeduction.person === 'housekeeper' && asDeduction.agrees === false && asDeduction.facts === undefined && asDeduction.telling === true,
    'a deduction that accuses nobody and names an answer subject is an answer on it, once the judge rules on it', JSON.stringify(asDeduction));
  const stays = await Promise.all([
    settleAnswer(deduced, set, 'the letter and the study key, I found them both', [], judging('unanswered')),
    settleAnswer(deduced, set, 'the letter is a forgery', [], judging('throw')),
    settleAnswer(deduced, set, 'it all fits together at last', [], judging('wrong')),
    settleAnswer(deduced, set, 'is the letter a forgery?', [], judging('wrong')),
  ]);
  const accuses = { ...deduced, person: 'housekeeper' };
  const misplaced = await settleAnswer(accuses, set, 'the letter is a forgery by a swindler', [], judging('wrong'));
  check(misplaced.kind === 'intent' && misplaced.verb === 'ask' && misplaced.topic === 'letter_confession', 'a suspect the line never names is no accusation', JSON.stringify(misplaced));
  check(stays.every(x => JSON.stringify(x) === JSON.stringify(deduced)) && JSON.stringify(await settleAnswer(accuses, set, 'the letter was forged by the housekeeper', [], judging('wrong'))) === JSON.stringify(accuses),
    '…but one the judge does not rule on, that names no subject, asks a question or accuses someone stays a deduction', JSON.stringify(stays));
  const toldNothing = await settleAnswer({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock', telling: true }, set, 'I am sure the study key was in the clock', [], judging('throw'));
  check(toldNothing.kind === 'intent' && toldNothing.topic === 'key_in_clock' && toldNothing.agrees === undefined, 'a telling line about a subject they can be asked, naming no answer, is left as it is and never judged');
  const plainAsk = await settleAnswer({ kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' }, set, 'ask her about the key', [], judging('throw'));
  check(plainAsk.kind === 'intent' && plainAsk.topic === 'key_in_clock', 'an ordinary ask is never sent to the judge');
  check(JSON.stringify(fromSelector({ kind: 'none', reason: 'he is not a cab driver' })) === '{"kind":"none"}', 'a none reason written by the selector never reaches the narrator');

  // A line that names the subject without answering commits nothing: the person presses for an answer, in the Fact's
  // question when it has one (docs/puzzle-contract.md).
  const asking = Story.parse({ ...knows, facts: knows.facts.map(f => (f.id === 'letter_confession' ? { ...f, question: 'Who wrote the letter?' } : f)) });
  const askingSet = candidates(asking, startInvestigation(asking, 42).state);
  const questions: Array<string | undefined> = [];
  const unanswering: Ai = { select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ },
    judge: async input => { questions.push(input.question); return 'unanswered'; } };
  const pressed = await settleAnswer(told, askingSet, 'let me tell you about the letter', [], unanswering);
  const pressedPlain = await settleAnswer(told, set, 'let me tell you about the letter', [], judging('unanswered'));
  const hale = askingSet.persons.find(p => p.id === 'housekeeper')!.name;
  check(pressed.kind === 'none' && pressed.reason === `${hale} presses for an answer: Who wrote the letter?` && questions[0] === 'Who wrote the letter?',
    'a line that does not answer is a miss in which the person presses for an answer with the Fact\'s question; the judge is given the question', JSON.stringify(pressed));
  check(pressedPlain.kind === 'none' && /presses for an answer/.test(pressedPlain.reason ?? ''), 'without a question, the person still presses for an answer');
  check(!buildSelectPrompt({ text: 'x', candidates: askingSet, recentTexts: [] }).user.includes('Who wrote the letter?'), 'the question is for the judge alone, like the answer');
  const before = startInvestigation(asking, 42).state;
  const after = resolveTurn(asking, before, { text: 'let me tell you about the letter', selection: pressed }).state;
  check(!after.knows.housekeeper?.letter_confession && candidates(asking, after).topics.some(t => t.fact === 'letter_confession' && t.direction === 'tell'),
    'a non-answer is nobody\'s first answer: nothing is disclosed and the subject is still the player\'s to answer');
  const pressEvents = resolveTurn(asking, before, { text: 'let me tell you about the letter', selection: pressed }).events;
  check(pressEvents.some(e => e.kind === 'IntentRejected' && e.inWorld === true)
    && fallbackProse(asking, buildNarrationContext(asking, after, pressEvents, 'compact')).includes('Who wrote the letter?'),
    'the press for an answer is said in the world: even the fallback prose puts the question');
}

// ── Looking at a thing moves nothing ─────────────────────────────────────────
section('looking moves nothing');
{
  const s = startInvestigation(story, 42).state;
  const asked = (verb: 'examine' | 'drop', target: string) => {
    const t = resolveTurn(story, s, { text: `${verb} ${target}`, selection: { kind: 'intent', verb, target } });
    return buildNarratePrompt(buildNarrationContext(story, t.state, t.events, 'compact')).user;
  };
  check(/box of matches is in the narrator's hand/.test(asked('examine', 'matches')), 'examining a carried thing, the narrator is told it is already in hand');
  check(/mat is seen from where the narrator stands/.test(asked('examine', 'mat')), 'examining a thing in the room, it is told the thing stays there');
  check(!/THIS TURN/.test(asked('drop', 'matches')), 'an act that does move a thing carries no such line');
}

// ── An Object used on itself is no use ───────────────────────────────────────
section('use on itself');
{
  let w: State = startInvestigation(story, 42).state;
  const r = resolveTurn(story, w, { text: 'use the mat on the mat', selection: { kind: 'intent', verb: 'use', target: 'mat', secondary: 'mat' } }, fixedRng([0]));
  w = r.state;
  check(has(r.events, e => e.kind === 'IntentRejected' && e.reason === 'it cannot be used on itself') && !has(r.events, e => e.kind === 'Used') && w.clock === startInvestigation(story, 42).state.clock,
    'using an Object on itself is refused, as combining it with itself is, so no Rule listing it in both slots fires');
  check(JSON.stringify(confineSelection({ kind: 'intent', verb: 'use', target: 'mat', secondary: 'mat' }, candidates(story, startInvestigation(story, 42).state)))
    === '{"kind":"intent","verb":"use","target":"mat"}',
    'the selector reads a duplicated secondary as a plain use, never as a use on itself');
}

// ── An attributed grant: a Rule's Beat speaks for a person ───────────────────
// grantFact with `from` records the grant as that person telling it, exactly as an
// answered ask does: the Ledger, who heard the turn, the Clue. Built on a copy of
// the toy Story so the fixture (and everything keyed on it) is unchanged.
section('attributed grant');
{
  const told = Story.parse({
    ...story,
    rules: [...story.rules, {
      id: 'housekeeper_volunteers', trigger: { kind: 'action', verb: ['look'] }, when: { personsPresent: ['housekeeper'] }, once: true,
      effects: [
        { kind: 'grantFact', person: 'player', fact: 'letter_confession', from: 'housekeeper' },
        { kind: 'grantFact', person: 'player', fact: 'master_was_afraid' },
      ],
    }, {
      id: 'confession_heard', trigger: { kind: 'disclosed', fact: 'letter_confession', from: 'housekeeper' }, once: true,
      effects: [{ kind: 'playBeat', beats: ['She lowers her voice.'] }],
    }],
  });
  let w: State = startInvestigation(told, 42).state;
  const r = resolveTurn(told, w, { text: 'look around', selection: { kind: 'intent', verb: 'look' } }, fixedRng([0]));
  w = r.state;
  const at = (pred: (e: EventPayload) => boolean) => r.events.findIndex(pred);
  const teaches = at(e => e.kind === 'FactLearned' && e.person === 'housekeeper' && e.fact === 'letter_confession');
  const discloses = at(e => e.kind === 'FactDisclosed' && e.from === 'housekeeper' && e.to === 'player' && e.fact === 'letter_confession');
  check(discloses >= 0 && !has(r.events, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'letter_confession'),
    'a grant with `from` is a disclosure from that person, not a bare learning');
  check(teaches >= 0 && teaches < discloses && w.knows.housekeeper?.letter_confession === true,
    'the teller learns it first if they did not know it: nobody tells what they do not know');
  check(w.ledger.housekeeper?.told.includes('letter_confession') === true, 'the Ledger records it as told by her, as an ask would');
  check(has(r.events, e => e.kind === 'ClueDiscovered' && e.clue === 'clue_letter'), 'and its Clue is discovered');
  check(w.involved.includes('housekeeper'), 'the turn involves her, so she hears its prose');
  check(fired(r.events, 'confession_heard'), 'and a disclosed Rule on that Fact from her fires, as on an ask');
  check(has(r.events, e => e.kind === 'Spoke' && e.person === 'housekeeper' && e.fact === 'letter_confession') && w.persons.housekeeper.introduced,
    'she speaks it (Spoke), so a self-introducing teller is introduced, as on an ask');

  // The same grant, but the player already knows the Fact: still told, as an ask still tells.
  const knew = Story.parse({ ...told, facts: told.facts.map(f => (f.id === 'letter_confession' ? { ...f, knownBy: ['player'] } : f)) });
  const k = resolveTurn(knew, startInvestigation(knew, 42).state, { text: 'look around', selection: { kind: 'intent', verb: 'look' } }, fixedRng([0]));
  check(has(k.events, e => e.kind === 'FactDisclosed' && e.from === 'housekeeper' && e.fact === 'letter_confession')
    && k.state.ledger.housekeeper?.told.includes('letter_confession') === true && fired(k.events, 'confession_heard'),
    'a player who already knows it is still told: the Ledger records it and the disclosed Rule fires');

  // The player tells a person: the other direction, as an ask on a "tell" topic.
  const tells = Story.parse({
    ...story,
    facts: story.facts.map(f => (f.id === 'letter_confession' ? { ...f, knownBy: ['player'] } : f)),
    rules: [...story.rules, { id: 'player_confides', trigger: { kind: 'action', verb: ['look'] }, once: true,
      effects: [{ kind: 'grantFact', person: 'housekeeper', fact: 'letter_confession', from: 'player' }] }],
  });
  const t = resolveTurn(tells, startInvestigation(tells, 42).state, { text: 'look around', selection: { kind: 'intent', verb: 'look' } }, fixedRng([0]));
  check(has(t.events, e => e.kind === 'FactDisclosed' && e.from === 'player' && e.to === 'housekeeper')
    && t.state.ledger.housekeeper?.heard.includes('letter_confession') === true && t.state.knows.housekeeper?.letter_confession === true,
    'from the player to a person: the Ledger records that she heard it');

  // A teller who is not here cannot tell: the grant is recorded unattributed, and nobody absent hears the turn.
  const gone = Story.parse({
    ...story,
    rules: [...story.rules, { id: 'told_from_afar', trigger: { kind: 'action', verb: ['look'] }, once: true,
      effects: [{ kind: 'dismissPerson', person: 'housekeeper' }, { kind: 'grantFact', person: 'player', fact: 'letter_confession', from: 'housekeeper' }] }],
  });
  const g = resolveTurn(gone, startInvestigation(gone, 42).state, { text: 'look around', selection: { kind: 'intent', verb: 'look' } }, fixedRng([0]));
  check(has(g.events, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'letter_confession')
    && !has(g.events, e => e.kind === 'FactDisclosed') && !g.state.involved.includes('housekeeper') && !g.state.ledger.housekeeper,
    'an absent teller: the player learns it, attributed to no one, and she does not hear the turn');
  check(has(r.events, e => e.kind === 'FactLearned' && e.person === 'player' && e.fact === 'master_was_afraid')
    && !w.ledger.housekeeper?.told.includes('master_was_afraid'),
    'a grant without `from` is unchanged: learned, attributed to no one');
  const issues = (effect: object) => validateStory({ ...story, rules: [...story.rules, { id: 'probe', trigger: { kind: 'tick' }, weight: 1, once: true, effects: [effect] }] })
    .issues.filter(i => i.level === 'fail' && i.at.startsWith('rules/probe/'));
  check(issues({ kind: 'grantFact', person: 'player', fact: 'master_was_afraid', from: 'housekeeper', delayPeriods: 1 }).length === 1,
    'validator: a delayed grant cannot be attributed (a rumour arrives, nobody is telling it then)');
  check(issues({ kind: 'grantFact', person: 'housekeeper', fact: 'master_was_afraid', from: 'housekeeper' }).length === 1,
    'validator: nobody tells themself');
  check(issues({ kind: 'grantFact', person: 'player', fact: 'master_was_afraid', from: 'nobody_here' }).length === 1,
    'validator: the teller must be a person in the Story');
  check(issues({ kind: 'grantFact', person: 'player', fact: 'master_was_afraid', from: 'housekeeper' }).length === 0,
    'validator: an attributed grant to the player from a person is fine');
  const twoPeople = Story.parse({ ...story, persons: [...story.persons, { ...story.persons[0], id: 'gardener', name: 'The Gardener', alias: undefined, introduction: undefined }] });
  check(validateStory({ ...twoPeople, rules: [...twoPeople.rules, { id: 'probe', trigger: { kind: 'tick' }, weight: 1, once: true,
    effects: [{ kind: 'grantFact', person: 'housekeeper', fact: 'master_was_afraid', from: 'gardener' }] }] })
    .issues.filter(i => i.level === 'fail' && i.at.startsWith('rules/probe/')).length === 1,
    'validator: an attributed grant has the player on one side (between two people, nobody tells the player anything)');
  const warns = (rule: object) => validateStory({ ...story, rules: [...story.rules, rule] }).issues.filter(i => i.level === 'warn' && i.at.startsWith('rules/probe'));
  check(warns({ id: 'probe', trigger: { kind: 'tick' }, weight: 1, once: true, effects: [{ kind: 'grantFact', person: 'player', fact: 'letter_confession', from: 'housekeeper' }] })
    .some(i => i.message.includes('present')),
    'validator: warns when the Rule does not require the teller present');
  check(warns({ id: 'probe', trigger: { kind: 'tick' }, weight: 1, once: true, when: { personsPresent: ['housekeeper'] },
    effects: [{ kind: 'grantFact', person: 'player', fact: 'letter_confession', from: 'housekeeper' }] }).length === 0,
    'validator: no warning once the Rule requires the teller present');
  check(warns({ id: 'probe', trigger: { kind: 'tick' }, weight: 1, once: true, when: { personsPresent: ['housekeeper'] },
    effects: [{ kind: 'grantFact', person: 'housekeeper', fact: 'gardener_fled', from: 'player' }] })
    .some(i => i.message.includes('gardener_fled')),
    'validator: a grant from the player warns early like a grant to the player (the player learns it in telling it)');
}

// ── Notices ──────────────────────────────────────────────────────────────────
// What the feed says happened, in a line of its own after the turn's prose.
section('notices in the feed');
{
  // The toy's housekeeper waits in the hall, its grandfather clock is closed and its garden door is held by a flag.
  const start: EventPayload[] = [...startInvestigation(story, 1).events, { kind: 'Narrated', text: 'The hall.', beats: [] }];
  const boxed = Story.parse({ ...story, objects: story.objects.map(o => o.id === 'hall_clock'
    ? { ...o, container: { state: 'locked', lock: { kind: 'key', object: 'brass_key' } } } : o) });
  const turn = (events: EventPayload[], o: { text?: string; tick?: true; story?: Story; from?: EventPayload[] } = {}) => {
    const st = o.story ?? story, from = o.from ?? start;
    const open: EventPayload = o.tick ? { kind: 'TickResolved', minutes: 5, draw: 0, rule: null } : { kind: 'TurnReceived', text: 'x' };
    const all: EventPayload[] = [...from, open, ...events, { kind: 'Narrated', text: o.text ?? (o.tick ? '' : 'It was done.'), beats: [] }];
    return feedOf(st, all).slice(feedOf(st, from).length);
  };
  const said = (f: ReturnType<typeof turn>) => JSON.stringify(f.flatMap(i => i.kind === 'notice' ? [i.text] : []));
  const is = (f: ReturnType<typeof turn>, want: string[], label: string) => check(said(f) === JSON.stringify(want), label, said(f));
  const beat = (as: 'world' | 'thought' | 'scene' | 'notice', ...beats: string[]): EventPayload => ({ kind: 'BeatQueued', rule: story.rules[0].id, beats, as });
  const gone: EventPayload = { kind: 'PersonMoved', person: 'housekeeper', location: null };
  const back: EventPayload = { kind: 'PersonMoved', person: 'housekeeper', location: 'hall' };

  const took = turn([{ kind: 'Taken', object: 'brass_key' }]);
  is(took, ['**You picked up:** brass key'], 'a thing taken');
  check(took.map(f => f.kind).join() === 'player,prose,notice', 'it follows the turn\'s prose', took.map(f => f.kind).join());
  is(turn([{ kind: 'Examined', object: 'hall_clock' }]), [], 'looking at a thing is no news');

  const handed: EventPayload = { kind: 'ObjectPlaced', object: 'candle', placement: { kind: 'inventory' }, hidden: false };
  is(turn([handed]), ['**You picked up:** candle'], 'a thing a Rule puts in hand');
  is(turn([{ ...handed, object: 'matches' }]), [], 'a thing already carried: nothing');
  is(turn([{ kind: 'ObjectPlaced', object: 'candle', placement: { kind: 'location', location: 'hall' } }]), [], 'a thing a Rule moves elsewhere: nothing');

  is(turn([gone]), ['**The housekeeper** leaves.'], 'a person goes: by the name the player knows them by');
  is(turn([back], { from: [...start, gone, { kind: 'Narrated', text: 'x', beats: [] }] }), ['**The housekeeper** arrives.'], 'a person comes');
  is(turn([{ kind: 'Spoke', person: 'housekeeper', greeting: true }, gone]), ['**Mrs. Hale** leaves.'], 'once introduced, by name');
  is(turn([{ kind: 'PersonMoved', person: 'housekeeper', location: 'hall' }]), [], 'a person placed where they already are: nothing');
  is(turn([{ kind: 'Moved', from: 'hall', to: 'study', exit: 'study_door' }]), [], 'the player walks away: nobody left');
  is(turn([{ kind: 'Moved', from: 'hall', to: 'study', exit: 'study_door' }, { kind: 'PersonMoved', person: 'housekeeper', location: 'study' }]), [], 'on arrival the who-is-here line says who is there');
  is(turn([{ kind: 'ActEntered', act: 1 }]), [], 'a new act opens on its own scene');
  const alone = turn([gone], { tick: true });
  check(alone.length === 1 && alone[0].kind === 'notice' && alone[0].alone === true, 'on a quiet Tick it is a moment of its own', JSON.stringify(alone));

  is(turn([{ kind: 'Opened', object: 'hall_clock' }], { story: boxed }), ['**The long-case clock** is now open.'], 'a locked thing opened');
  is(turn([{ kind: 'Opened', object: 'hall_clock' }]), [], 'a thing that was only shut: nothing');
  is(turn([{ kind: 'FlagSet', flag: 'garden_unlocked' }]), ['**The way to the Garden** is now open.'], 'a way unlocked by a flag');
  is(turn([{ kind: 'ExitLockChanged', location: 'hall', exit: 'study_door', lock: null }]), ['**The way to the Study** is now open.'], 'a way unlocked by a Rule');
  is(turn([{ kind: 'ExitLockChanged', location: 'garden', exit: 'to_hall', lock: null }]), [], 'a way somewhere else: the player cannot know');
  is(turn([{ kind: 'Taken', object: 'brass_key' }]), ['**You picked up:** brass key'], 'a key in hand does not say what it opens');

  const knock = turn([beat('notice', '**A knock** at the door.'), back], { from: [...start, gone, { kind: 'Narrated', text: 'x', beats: [] }] });
  is(knock, ['**A knock** at the door.', '**The housekeeper** arrives.'], 'an authored notice (a knock, a bell) stands in the order it happened');
  const away = [...start, gone, { kind: 'Narrated', text: 'x', beats: [] } as EventPayload];
  const ends = turn([back, beat('scene', 'She came in.'), { kind: 'GameEnded', ending: story.endings[0].id }], { from: away });
  is(ends, [], 'on the turn that ends the game no one is announced: the ending has the last word');
  check(ends.at(-1)?.kind === 'ending', '…and the ending closes the feed', ends.map(f => f.kind).join());
  const mixed = turn([{ kind: 'Taken', object: 'brass_key' }, beat('thought', 'Odd.'), beat('scene', 'A passage.')]);
  check(mixed.map(f => f.kind).join() === 'player,prose,thought,prose,notice', 'notices close the turn, after everything shown word for word', mixed.map(f => f.kind).join());
}

// ── Going back: which Events count now (packages/schema/path.ts) ──────────────
section('going back');
{
  const rows = (...payloads: Array<{ kind: string } & Record<string, unknown>>) => payloads.map((payload, seq) => ({ seq, turn: 0, payload }) as unknown as LogRow);
  const N = { kind: 'Narrated', text: 'x', beats: [] }, B = (to: number) => ({ kind: 'WentBack', to }), T = (text: string) => ({ kind: 'TurnReceived', text });
  const seqs = (path: Array<{ seq: number }>) => path.map(e => e.seq).join();
  const says = (log: LogRow[], current: string, left: string, label: string) => {
    const p = pathsOf(log), got = `${seqs(p.current)} left ${p.left.map(seqs).join('|')}`;
    check(got === `${current} left ${left}`, label, got);
  };
  const played = [{ kind: 'InvestigationStarted', story: 'x', seed: 1 }, N, T('a'), N, T('b'), N];
  says(rows(), '', '', 'an empty log has an empty path');
  says(rows(...played), '0,1,2,3,4,5', '', 'with no going back the path is the whole log');
  says(rows(...played, B(3)), '0,1,2,3', '0,1,2,3,4,5', 'going back ends the path there and keeps what was left');
  says(rows(...played, B(3), B(1)), '0,1', '0,1,2,3,4,5', 'going back again without playing leaves nothing new');
  const on = [...played, B(3), T('c'), N];
  says(rows(...on), '0,1,2,3,7,8', '0,1,2,3,4,5', 'playing on continues from there');
  says(rows(...on, B(5)), '0,1,2,3,4,5', '0,1,2,3,7,8', 'returning swaps the two');
  says(rows(...on, B(5), B(3), T('d'), N), '0,1,2,3,11,12', '0,1,2,3,7,8|0,1,2,3,4,5', 'each path left is kept, newest first');
  check(backs(pathsOf(rows(...on)).current).join() === '1,3', 'a line goes back to the row before it', backs(pathsOf(rows(...on)).current).join());
  const world = rows({ kind: 'WorldStarted', story: 'x' }, { kind: 'WorldTurned', text: 'a' }, { kind: 'WorldTurned', text: null }, { kind: 'WorldTurned', text: 'b' });
  check(backs(world as LogEvent[]).join() === '0,2', '…in a World Story too, where time passing is no line of the player\'s', backs(world as LogEvent[]).join());
  const seen = { kind: 'ObservationRecorded', observation: { key: 'k', subject: 's', text: 't' } };
  const log = rows(played[0], N, T('a'), N, seen, T('b'), N, { kind: 'HintShown', hint: 'h' }, B(1));
  const open = [0, 1, 2, 3, 4, 5, 6, 7, 8, 99].filter(n => canGoTo(log, n)).join();
  check(open === '1,4,6,7', 'only the end of a finished turn, or a hint, can be gone to', open);
  check(canGoTo(world, 0) && canGoTo(world, 3) && canGoTo(rows({ kind: 'WorldHint', hint: 'h' }), 0), 'every row of a World Story is the end of something');
}

// ── Coverage ─────────────────────────────────────────────────────────────────
section('coverage');
{
  const allVerbs = ['look', 'examine', 'read', 'take', 'drop', 'open', 'close', 'use', 'combine', 'show', 'give', 'talk', 'ask', 'deduce', 'move', 'wait', 'inventory'];
  const missing = allVerbs.filter(v => !verbsUsed.has(v));
  check(missing.length === 0, 'every verb exercised', missing.join(', '));
}

console.log(`\n${fails === 0 ? 'OK' : `${fails} FAILURE(S)`}`);
process.exit(fails === 0 ? 0 : 1);
