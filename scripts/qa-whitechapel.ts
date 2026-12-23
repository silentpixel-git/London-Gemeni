/**
 * scripts/qa-whitechapel.ts — the golden scenario for the Whitechapel Story
 * (stories/whitechapel_1888), transcribed from the signed-off score:
 * Act 0, docs/act0-wager-score.md (§5 Rules, §6 turn windows).
 *
 * It drives resolveTurn / tick with explicit Selections, as qa-stress does for
 * the stress fixture, and asserts the negatives as well as the path: nothing
 * fires before its window, examining never commits, a question never sets off
 * the closing, the closing's turn never plays the coda, one Actor Clue per
 * branch. It ends with validation, the prover and exact replay.
 *
 * Run: npx tsx scripts/qa-whitechapel.ts     Exit 1 on any FAIL.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Story, validateStory, type EventPayload, type Selection, trimSelection } from '../packages/schema';
import { loadStoryDir } from '../packages/schema/load';
import { buildNarrationContext, candidates, hintFor, shownCarries, personsPresent, playerView, feedOf, replay, resolveTurn, startInvestigation, tick, type State } from '../packages/engine';
import { prove, formatProof } from '../packages/engine/prover';
import { confineSelection, settleAnswer } from '../packages/ai/selection';
import type { Ai } from '../packages/ai/types';
import { fixedRng } from '../packages/engine/rng';
import { clientCues } from '../server/turn';
import { SFX_FILES, type SfxId } from '../services/audioManifest';

const DIR = join('stories', 'whitechapel_1888');

let fails = 0;
const pass = (l: string) => console.log(`[PASS] ${l}`);
const fail = (l: string, d?: string) => { console.error(`[FAIL] ${l}${d ? ` — ${d}` : ''}`); fails++; };
const check = (cond: boolean, label: string, detail?: string) => (cond ? pass(label) : fail(label, detail));
const section = (t: string) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 60 - t.length))}`);
const done = () => { console.log(`\n${fails === 0 ? 'OK' : `${fails} FAILURE(S)`}`); process.exit(fails === 0 ? 0 : 1); };

if (!existsSync(join(DIR, 'story.json'))) {
  fail(`${DIR} exists`, 'the Story has not been written yet');
  done();
}
const raw = loadStoryDir(DIR);
const story = Story.parse(raw);

// ── Harness ──────────────────────────────────────────────────────────────────
type Sel = Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>;
const has = (es: EventPayload[], pred: (e: EventPayload) => boolean) => es.some(pred);
const fired = (es: EventPayload[], rule: string) => has(es, e => e.kind === 'RuleFired' && e.rule === rule);
const clue = (es: EventPayload[], id: string) => has(es, e => e.kind === 'ClueDiscovered' && e.clue === id);
const cue = (es: EventPayload[], sound: string) => has(es, e => e.kind === 'CuePlayed' && e.sound === sound);
/** What the narrator must carry on a full-mode turn: the Beats and each Fact's voice (else its statement). */
const words = (st: State, es: EventPayload[]) => {
  const ctx = buildNarrationContext(story, st, es, 'full');
  const text = [...ctx.beats, ...ctx.facts.map(f => f.voice ?? f.statement)].join(' ');
  return text.split(/\s+/).filter(Boolean).length;
};
const fits = (label: string, st: State, es: EventPayload[]) => { const n = words(st, es); check(n <= 160, `${label} fits the 160-word budget (${n})`); };
/** The hint now, in a run that has asked for none (its log holds no HintShown). */
const hintAt = (st: State) => hintFor(story, st, new Set());
/** Holmes's ask topic that a phrase belongs to, if any. */
const phraseFact = (st: State, phrase: string) => candidates(story, st).topics.find(t => t.person === 'holmes' && t.phrase === phrase && t.direction === 'ask')?.fact;

class Run {
  s: State;
  log: EventPayload[] = [];
  opening: EventPayload[];
  constructor(public seed: number) {
    const o = startInvestigation(story, seed);
    this.s = o.state; this.log.push(...o.events); this.opening = o.events;
  }
  go(text: string, sel: Sel): EventPayload[] {
    const r = resolveTurn(story, this.s, { text, selection: { kind: 'intent', ...sel } }, fixedRng([0]));
    this.log.push(...r.events); this.s = r.state; return r.events;
  }
  idle(): EventPayload[] {
    const r = tick(story, this.s, undefined, fixedRng([0]));
    this.log.push(...r.events); this.s = r.state; return r.events;
  }
  /** A turn on a copy of the State: observed, never logged. */
  probe(text: string, sel: Sel) { return resolveTurn(story, this.s, { text, selection: { kind: 'intent', ...sel } }, fixedRng([0])); }
  talk() { return this.go('talk to holmes', { verb: 'talk', person: 'holmes' }); }
  /** Telling Holmes a reading; `agrees` is the selector's judgement of what the line claimed (ADR-0005 §11). */
  tell(fact: string, agrees = true) { return this.go(`tell holmes about ${fact}`, { verb: 'ask', person: 'holmes', topic: fact, telling: true, agrees }); }
  examine(target: string) { return this.go(`examine ${target}`, { verb: 'examine', target }); }
  visible(id: string) { return candidates(story, this.s).objects.some(o => o.id === id); }
  topic(fact: string, direction: 'ask' | 'tell') { return candidates(story, this.s).topics.some(t => t.person === 'holmes' && t.fact === fact && t.direction === direction); }
  flag(f: string) { return this.s.flags[f] === true; }
  told(fact: string) { return this.s.ledger.holmes?.told.includes(fact) === true; }
  replays() { return isDeepStrictEqual(replay(story, this.log, this.seed), this.s); }
}

/** Every authored line a turn played, in order. */
const beatsOf = (es: EventPayload[]) => es.flatMap(e => (e.kind === 'BeatQueued' ? e.beats : [])).join('\n');
/** The last thing the feed shows for the run's latest turn, closed as a turn its shown lines carry. */
const feedLast = (r: Run) => { const x = feedOf(story, [...r.log, { kind: 'Narrated', text: '', beats: [] }]).at(-1)!; return `${x.kind}:${'text' in x ? x.text : ''}`; };

// ── The opening ──────────────────────────────────────────────────────────────
section('the opening (score §1.1, §2.2)');
{
  const r = new Run(42);
  check(r.s.act === 0 && r.s.location === 'baker_street' && r.s.clock === 1170, 'opens in act 0 at 221B, 7:30 PM');
  check(isDeepStrictEqual(r.s.objects.opera_glass.placement, { kind: 'person', person: 'holmes' }), 'the opera glass is in Holmes\'s hand');
  check(!r.visible('opera_glass'), '…so it is not yet in the Candidate Set');
  check(!r.visible('street_soldier') && !r.visible('street_clergyman'), 'the two figures are not in the street yet');
  check(!r.topic('watson_reading_soldier', 'tell') && !r.topic('watson_reading_clergyman', 'tell'), 'no reading can be told before the wager');
  check(r.topic('holmes_opera_glass', 'ask') && r.topic('holmes_watsons_service', 'ask') && r.topic('holmes_violin', 'ask'), 'Holmes can be asked about his glass, Watson\'s service and the violin from the start');
  check(!r.topic('holmes_heath_road_dust', 'ask'), 'but not about Hampstead before he has read the street');
  check(r.topic('holmes_experiment', 'ask'), 'the afternoon\'s experiment the opening names can be asked about');
  const quiet = r.idle();
  check(!fired(quiet, 'demonstration') && !r.flag('demonstration_given'), 'an idle Tick does not play the demonstration: it waits for the player');
  check(!has(r.opening, e => e.kind === 'RuleFired'), 'the opening fires no scene');
}

// ── Follow-ups, the monograph, scenery ─────────────────────────────────────────
section('Holmes\'s follow-ups, the monograph\'s stake, scenery');
{
  const r = new Run(11);
  const listed = () => playerView(story, r.log).objects.map(o => o.id);
  const scenery = ['crowd', 'holmes_violin', 'tobacco_monograph', 'chemistry_bench', 'mantel'];
  check(!listed().some(id => scenery.includes(id)) && listed().includes('open_window'), 'the crowd, violin, monograph, bench and mantel are not listed', JSON.stringify(listed()));
  check(scenery.every(id => r.visible(id)), '…but every one can still be examined');
  const shown = (es: EventPayload[]) => buildNarrationContext(story, r.s, es, 'full').shown;
  const before = r.examine('tobacco_monograph');
  check(fired(before, 'demonstration') && fired(before, 'monograph_before_wager') && shown(before).some(t => /first page/.test(t)), 'the monograph before the wager: Watson never got past the first page');
  const after = (phrase: string) => phraseFact(r.s, phrase);
  check(after('heath road') === 'holmes_heath_road_reasoning' && after('his boots') === 'holmes_heath_road_reasoning' && after('the fare') === 'holmes_heath_road_reasoning',
    'after the demonstration, the Heath road, his boots and the fare ask for his reasoning, not the line he has just said');
  check(after('the publican') === 'holmes_victualler_reasoning' && after('inference') === 'holmes_method_practice', 'likewise the victualler and inference');
  check(after('the man under the lamp') === 'holmes_heath_road_reasoning' && after('the victualler\'s daughter') === 'holmes_victualler_reasoning', 'a plain question about either person gets the reasoning; no topic of the line he has said shares a phrase with it');
  check(/to save the fare/.test(story.facts.find(f => f.id === 'holmes_heath_road_dust')!.voices!.holmes), 'Holmes says why the man walked');
  const wager = r.talk();
  check(fired(wager, 'wager') && shown(wager).some(t => /forfeit/.test(t)) && shown(wager).some(t => /skip the plates/.test(t)), 'the wager: Holmes\'s terms and Watson\'s thought of the forfeit, both word for word');
  const stake = r.examine('tobacco_monograph');
  check(fired(stake, 'monograph_after_wager') && !fired(stake, 'monograph_before_wager') && shown(stake).some(t => /terms of a wager/.test(t)), 'the monograph after the wager: not unless the terms oblige him');
  const late = new Run(13); late.talk(); late.talk();
  late.s = { ...late.s, flags: { ...late.s.flags, closing_heard: true } };
  check(!fired(late.probe('examine the monograph', { verb: 'examine', target: 'tobacco_monograph' }).events, 'monograph_after_wager'), 'not once the evening is closing: the coda may be about to hand him the monograph');
  check(!fired(r.examine('tobacco_monograph'), 'monograph_after_wager'), 'and only once');
  check(r.replays(), 'replays exactly');
  // The wager proposed on the very examine: the stake's thought waits for a later look, after the forfeit.
  const q = new Run(12);
  q.talk();
  const same = q.examine('tobacco_monograph');
  const qs = buildNarrationContext(story, q.s, same, 'full').shown;
  check(fired(same, 'wager') && !fired(same, 'monograph_after_wager') && !qs.some(t => /terms of a wager obliged/.test(t)), 'the wager on the monograph\'s own turn: the stake\'s thought waits', JSON.stringify(qs));
}

// ── The win (score §6, shortest win) ─────────────────────────────────────────
section('the win: glass first');
const win = new Run(7);
{
  // The lightbulb's hint at each stage of the wager, most specific first; the general one only at the start.
  const hints: Array<string | undefined> = [hintAt(win.s)?.id];
  const t1 = win.talk();
  hints.push(hintAt(win.s)?.id);
  check(fired(t1, 'holmes_turns_on_action') && fired(t1, 'demonstration'), 'turn 1: the first action sets off the demonstration');
  check(!fired(t1, 'wager') && !win.flag('wager_offered'), 'turn 1: not the wager in the same turn');
  check(isDeepStrictEqual(win.s.objects.opera_glass.placement, { kind: 'location', location: 'baker_street' }) && win.visible('opera_glass'),
    'turn 1: the glass is set on the mantel and can now be seen');
  check(cue(t1, 'glass_down'), 'turn 1: the glass-down cue');
  fits('turn 1, the demonstration', win.s, t1);
  check(['holmes_victualler', 'holmes_heath_road_dust', 'holmes_observation_vs_inference'].every(f => win.told(f)),
    'turn 1: what he said is on record as told by Holmes (the Ledger)');

  const beforeWager = win.s;
  const t2 = win.talk();
  hints.push(hintAt(win.s)?.id);
  const soldierOnly = hintAt({ ...win.s, flags: { ...win.s.flags, soldier_read: true } })?.id;
  // The same moment with the glass in Watson's hand (taken, or used on the soldier, the crowd or the window first).
  const glassInHand = hintAt({ ...win.s, flags: { ...win.s.flags, soldier_read: true }, objects: { ...win.s.objects, opera_glass: { ...win.s.objects.opera_glass, placement: { kind: 'inventory' } } } });
  // The clergyman read first, the soldier still to do.
  const clergymanFirst = hintAt({ ...win.s, flags: { ...win.s.flags, clergyman_read: true } })?.id;
  check(fired(t2, 'wager_on_exchange') && fired(t2, 'wager'), 'turn 2: the next exchange with Holmes is the wager');
  check(win.visible('street_soldier') && win.visible('street_clergyman'), 'turn 2: the two figures are in the street');
  check(win.topic('watson_reading_soldier', 'tell') && win.topic('watson_reading_clergyman', 'tell'), 'turn 2: both readings can now be told to Holmes');
  check(win.told('holmes_the_wager') && win.s.persons.holmes.disposition === 'warm', 'turn 2: the terms are on record; Holmes warms to it');
  fits('turn 2, the wager', win.s, t2);
  {
    // The wager comes with whatever the player does second; shown word for word, it leaves the narrator that action alone.
    const set = candidates(story, beforeWager);
    const sels: Sel[] = [{ verb: 'talk', person: 'holmes' }, ...set.objects.map(o => ({ verb: 'examine' as const, target: o.id })),
      ...set.topics.filter(t => t.direction === 'ask').map(t => ({ verb: 'ask' as const, person: 'holmes', topic: t.fact })),
      ...set.objects.filter(o => o.id !== 'opera_glass').map(o => ({ verb: 'use' as const, target: 'opera_glass', secondary: o.id }))];
    const loads = sels.map(sel => {
      const r = resolveTurn(story, beforeWager, { text: 'x', selection: { kind: 'intent', ...sel } }, fixedRng([0]));
      return { sel: JSON.stringify(sel), wager: fired(r.events, 'wager'), n: words(r.state, r.events) };
    }).filter(l => l.wager);
    const worst = loads.reduce((a, b) => (b.n > a.n ? b : a));
    // 90, the compact budget: the wager's silent grants make no turn full, so an examine with it is narrated compact.
    check(loads.length >= 15 && worst.n <= 90, `turn 2: every one of ${loads.length} second actions fits even the compact budget with the wager (worst ${worst.n}: ${worst.sel})`);
  }
  const wagerCtx = JSON.stringify(buildNarrationContext(story, win.s, t2, 'full'));
  check(!buildNarrationContext(story, win.s, t2, 'full').events.some(e => e.kind === 'Spoke' && e.fact === 'holmes_the_wager'), 'turn 2: the narrator is not asked to have Holmes say the terms: the scene says them');
  check(!/thigh|infantry|sergeant|greasepaint|actor/i.test(wagerCtx), 'turn 2: no reading reaches the narrator before Watson has given it');

  const self = win.probe('use the glass on the glass', { verb: 'use', target: 'opera_glass', secondary: 'opera_glass' });
  check(!self.state.flags.clergyman_seen_through_glass, 'the glass used on itself counts for nothing');
  const set = candidates(story, win.s);
  const question = confineSelection({ kind: 'intent', verb: 'ask', person: 'holmes', topic: 'watson_reading_clergyman' }, set, 'what do you make of the clergyman, Holmes?');
  check(question.kind === 'intent' && question.topic === undefined, 'asking Holmes about the clergyman is a question, not Watson\'s answer');
  const lost = ([['soldier', 'The old fellow was a soldier, has a war wound.'], ['soldier', 'He is an old soldier, was wounded in India'], ['soldier', 'an old soldier, has a bad leg'],
    ['clergyman', 'The clergyman is an actor, is learning his part'], ['clergyman', 'the clergyman is an actor, is he not']] as const)
    .filter(([who, line]) => { const t = confineSelection({ kind: 'intent', verb: 'ask', person: 'holmes', topic: `watson_reading_${who}`, telling: true }, set, line); return !(t.kind === 'intent' && t.telling && t.topic); });
  check(lost.length === 0, 'an answer with a second clause after a comma reaches the judge', lost.map(l => l[1]).join(' | '));
  const answer = confineSelection({ kind: 'intent', verb: 'ask', person: 'holmes', topic: 'watson_reading_soldier', telling: true }, set, 'tell Holmes the old fellow is a cab driver');
  check(answer.kind === 'intent' && answer.topic === 'watson_reading_soldier', 'telling Holmes anything about the old fellow, even a wrong guess, is the answer');
  const through = confineSelection({ kind: 'intent', verb: 'examine', target: 'street_clergyman', secondary: 'opera_glass' }, set, 'look at the clergyman through the glass');
  check(through.kind === 'intent' && through.verb === 'use' && through.target === 'opera_glass' && through.secondary === 'street_clergyman'
    && win.probe('look at the clergyman through the glass', through as Sel).state.flags.clergyman_seen_through_glass === true,
    '"look at the clergyman through the glass", with the glass on the mantel, is the glass on the clergyman');
  const byEye = win.probe('read the clergyman\'s book', { verb: 'read', target: 'street_clergyman' });
  check(fired(byEye.events, 'clergyman_read_by_eye') && !byEye.state.flags.clergyman_seen_through_glass, 'reading his book by eye: too far to make out, and it counts for nothing');
  const looked = win.probe('examine the clergyman', { verb: 'examine', target: 'street_clergyman' });
  check(fired(looked.events, 'clergyman_examined_by_eye'), 'examining him by eye says the naked eye can make nothing more of him');
  check(!looked.state.flags.clergyman_seen_through_glass && !looked.state.knows.holmes?.watson_reading_clergyman,
    'examining the clergyman by eye neither counts as the glass nor commits a reading');

  const t3 = win.go('look at the clergyman through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_clergyman' });
  check(fired(t3, 'glass_on_clergyman') && fired(t3, 'clergyman_through_glass') && win.flag('clergyman_seen_through_glass'),
    'turn 3: the glass on the clergyman finds the greasepaint');
  check(isDeepStrictEqual(win.s.objects.opera_glass.placement, { kind: 'inventory' }), 'turn 3: Watson now holds the glass');
  const back = win.probe('give holmes his glass', { verb: 'give', target: 'opera_glass', person: 'holmes' });
  check(fired(back.events, 'glass_returned') && isDeepStrictEqual(back.state.objects.opera_glass.placement, { kind: 'location', location: 'baker_street' })
    && candidates(story, back.state).objects.some(o => o.id === 'opera_glass'),
    'giving Holmes his glass puts it back on the mantel, where it can still be used');

  hints.push(hintAt(win.s)?.id);
  const t4 = win.tell('watson_reading_soldier', true);
  hints.push(hintAt(win.s)?.id);
  const lampCtx = buildNarrationContext(story, win.s, t4, 'full');
  const LAMP = 'Across the street the lamplighter came along the far pavement with his pole, and the gas went up one lamp at a time.';
  check(lampCtx.shown.includes(LAMP) && !lampCtx.beats.includes(LAMP), 'turn 4: the lamplighter is a world event, shown as written, not the narrator\'s to tell');
  check(fired(t4, 'soldier_verdict_right') && !fired(t4, 'soldier_verdict_wrong') && win.flag('soldier_right') && clue(t4, 'clue_old_soldier'),
    'turn 4: a right reading of the soldier is a point to Watson; The Old Soldier enters the diary');
  check(win.told('holmes_soldier_grandchild'), 'turn 4: the grandchild is on record as Holmes\'s');
  check(win.log.some(e => e.kind === 'RuleFired' && e.rule === 'lamplighter') && fired(t4, 'lamplighter'), 'turn 4: the clock passes 7:45 and the lamplighter goes by');
  check(!win.topic('watson_reading_soldier', 'tell') && phraseFact(win.s, 'the old soldier') === 'holmes_soldier_reading',
    'after the verdict, "the old soldier" is Holmes\'s reading to ask about, not Watson\'s to tell');
  const t4ctx = buildNarrationContext(story, win.s, t4, 'full');
  const t4shown = t4ctx.shown.join(' ');
  check(JSON.stringify(t4ctx).includes('tell holmes about watson_reading_soldier') && !/infantry|sergeant|Peshawar/i.test(t4ctx.beats.join(' ')),
    'turn 4: the narrator has the player\'s own line, and is handed no reading to tell');
  check(/Admirable/.test(t4shown) && /Heels together and chin up/.test(t4shown) && /a sergeant/.test(t4shown) && /And he is waiting for a grandchild/.test(t4shown) && !/only have added/.test(t4shown) && !/Peshawar/.test(t4shown),
    'turn 4: the verdict is a scene: Holmes names the evidence and adds the grandchild; Watson is given no Peshawar he did not say');
  check(t4.some(e => e.kind === 'FactDisclosed' && e.fact === 'holmes_soldier_grandchild' && e.silent === true), 'turn 4: the grandchild is granted silently, the scene having said it');
  fits('turn 4, the soldier verdict', win.s, t4);

  const asked = win.probe('ask holmes about the grandchild', { verb: 'ask', person: 'holmes', topic: 'holmes_soldier_grandchild' });
  check(!asked.state.flags.closing_heard, 'a question after a verdict is answered and never sets off the closing');
  check(phraseFact(win.s, 'where his eyes go') === 'holmes_soldier_grandchild' && phraseFact(win.s, 'his best coat') === 'holmes_soldier_grandchild'
    && /Look where his eyes go/.test(buildNarrationContext(story, asked.state, asked.events, 'full').facts.map(f => f.voice ?? '').join(' ')),
    'asked about the grandchild, his eyes or his coat, Holmes gives his reasoning');

  const t5 = win.tell('watson_reading_clergyman', true);
  hints.push(hintAt(win.s)?.id);
  const expected = ['at_the_window', 'parlour_trick', 'soldier_look', 'clergyman_seen', 'clergyman_seen', 'verdict_given'];
  check(JSON.stringify(hints) === JSON.stringify(expected) && soldierOnly === 'clergyman_glass',
    'hints follow the wager: the window, the performance, the two figures, the glass, the verdict; the clergyman once the soldier is done', JSON.stringify([hints, soldierOnly]));
  check(glassInHand?.id === 'clergyman_glass' && !/mantel/.test(glassInHand.text),
    'with the glass in Watson\'s hand, the clergyman hint still holds and says nothing of where the glass lies', glassInHand?.text);
  check(clergymanFirst === 'soldier_look', 'the clergyman read first: the hint turns to the old fellow, not to "two figures"', clergymanFirst);
  check(fired(t5, 'clergyman_verdict_right') && !fired(t5, 'clergyman_verdict_wrong') && win.flag('wager_won'), 'turn 5: the clergyman read rightly, after the soldier, wins the wager');
  check(clue(t5, 'clue_actor_found') && !win.s.clues.includes('clue_actor_shown'), 'turn 5: one Actor Clue, the found one');
  check(!win.flag('closing_heard'), 'turn 5: the second verdict is a question, so the closing does not fire');
  const t5shown = buildNarrationContext(story, win.s, t5, 'full').shown.join(' ');
  check(/Greasepaint at the hairline/.test(t5shown) && /another occupation/.test(t5shown), 'turn 5: the verdict is a scene, and Holmes names the evidence');
  fits('turn 5, the clergyman verdict (won)', win.s, t5);
  check(!win.topic('watson_reading_clergyman', 'ask') && !win.topic('watson_reading_clergyman', 'tell') && win.topic('holmes_actor_reading', 'ask'),
    'after the verdict, Holmes is never offered as telling Watson\'s answer back; the actor is his to ask about');

  const t6 = win.examine('crowd');
  check(fired(t6, 'closing_won') && !fired(t6, 'closing_lost') && clue(t6, 'clue_what_asks_to_be_seen') && win.told('holmes_invisible_in_a_crowd'), 'turn 6: the next action is the closing, won; What Asks to Be Seen enters the diary');
  check(/You did very well, Watson/.test(beatsOf(t6)) && !/You lost/.test(beatsOf(t6)), 'turn 6: Holmes gives the win its due');
  fits('turn 6, the closing', win.s, t6);
  check(!win.flag('caller_seen') && !win.visible('street_caller') && !win.s.ended, 'turn 6: the closing\'s turn does not also bring the man at the door');
  check(hintAt(win.s)?.id === 'holmes_still_at_window', 'after the closing the hint is Holmes, still at the window', hintAt(win.s)?.id);

  {
    // Whatever brings the closing on is answered before it: the light does not go and then come back.
    const order = (r: Run, es: EventPayload[], first: RegExp) => { const l = beatsOf(es); return first.test(l) && l.search(first) < l.indexOf('The light was going') && r.flag('closing_heard'); };
    const a = new Run(31), b = new Run(32);
    for (const r of [a, b]) { r.talk(); r.talk(); r.tell('watson_reading_soldier', true); r.tell('watson_reading_clergyman', false); }
    check(order(a, a.examine('street_clergyman'), /long black coat/), 'a figure looked at on the closing\'s turn is described before the closing');
    check(order(b, b.go('glass on him', { verb: 'use', target: 'opera_glass', secondary: 'street_clergyman' }), /laid on, not his own/), '…and so is a first look through the glass');
  }
  const askedWhat = win.probe('ask holmes what he sees', { verb: 'ask', person: 'holmes' });
  check(fired(askedWhat.events, 'caller_seen_won') && shownCarries(story, win.s, askedWhat.events), 'asking Holmes what he sees brings the man on, and the scene is his answer');
  const before7 = win.s;
  const t7 = win.talk();
  check(fired(t7, 'caller_seen_won') && !fired(t7, 'caller_seen_lost') && /violin/.test(beatsOf(t7)) && !/monograph/.test(beatsOf(t7)), 'turn 7: the wager is paid, won, and Holmes points out the man');
  check(shownCarries(story, before7, t7), 'turn 7: the scene answers, so the narrator is not called');
  check(win.visible('street_caller') && win.told('holmes_caller_reading') && !win.flag('bell_rung') && !win.s.ended, 'turn 7: the man can be looked at; the bell has not rung');
  check(!personsPresent(story, win.s).includes('kemp') && !/Kemp/.test(JSON.stringify([playerView(story, win.log), buildNarrationContext(story, win.s, t7, 'full')])), 'turn 7: no one has his name yet, the narrator included');
  check(hintAt(win.s)?.id === 'caller_waits', 'the man seen: the hint is to wait on him', hintAt(win.s)?.id);

  const giveBack = win.probe('give holmes his glass', { verb: 'give', target: 'opera_glass', person: 'holmes' });
  check(fired(giveBack.events, 'glass_returned') && fired(giveBack.events, 'door_bell'), 'the glass can still be given back as the bell rings');
  const lensOn = win.probe('look at the man through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_caller' });
  check(/hat going round in his hands/.test(beatsOf(lensOn.events)) && !/Kemp/.test(beatsOf(lensOn.events)), 'through the glass: the hat going round in his hands');
  const before8 = win.s;
  const t8 = win.examine('street_caller');
  check(fired(t8, 'caller_described') && fired(t8, 'door_bell') && shownCarries(story, before8, t8), 'turn 8: he is described word for word, and the bell rings');
  check(feedLast(win) === 'notice:**The door bell** is ringing.', 'turn 8: the bell closes the turn', feedLast(win));
  check(!win.flag('caller_shown_in') && !win.s.ended && hintAt(win.s)?.id === 'bell_rung', 'turn 8: no one is shown in yet', hintAt(win.s)?.id);

  const answerDoor = win.probe('open the door', { verb: 'open', target: 'street_door' });
  check(answerDoor.state.ended === 'prologue_end' && !candidates(story, before8).objects.some(o => o.id === 'street_door'), 'the bell rung, the door can be answered, and not before');
  check(!playerView(story, win.log).objects.some(o => /door$/.test(o.name) && o.name !== 'the man at our door'), '…but the street door is down the stairs: never listed in the sitting room');
  for (const gone of [{ verb: 'move', exit: 'street_door' }, { verb: 'move', target: 'street_door' }] as const) {
    const went = trimSelection({ kind: 'intent', ...gone }, candidates(story, win.s));
    check(went.kind === 'intent' && /Hudson was before me/.test(beatsOf(win.probe('go to the door', went).events)), 'going to the door is trying it');
  }
  const doorLines = beatsOf(answerDoor.events);
  check(/^"At last," said Holmes\.\nI was on my feet, but Mrs\. Hudson was before me\./.test(doorLines) && doorLines.indexOf('street door below') < doorLines.indexOf('brought him up') && shownCarries(story, win.s, answerDoor.events),
    'Watson at the door: Mrs. Hudson is there first, and the scene answers (§8i)');
  const aside = win.probe('ask holmes about his violin', { verb: 'ask', person: 'holmes', topic: 'holmes_violin' });
  check(!aside.state.ended && !fired(aside.events, 'caller_shown_in'), 'a question never ends the act');
  const before9 = win.s;
  const t9 = win.examine('open_window');
  check(fired(t9, 'caller_shown_in') && /^"At last," said Holmes\./.test(beatsOf(t9)) && /My name is Kemp/.test(beatsOf(t9)), 'turn 9: "At last," and Mr. Kemp is shown in');
  check(!/Hudson was before me/.test(beatsOf(t9)) && /nothing about the boots\.\n"A gentleman to see you, Mr\. Holmes," she said\. "He tells me it is a family matter, and that it will not wait\."\nHolmes had to offer/.test(beatsOf(t9)),
    'turn 9: Mrs. Hudson introduces him, and is not beaten to a door nobody tried');
  check(shownCarries(story, before9, t9), 'turn 9: the ending is shown as written, and the narrator is not called');
  check(personsPresent(story, win.s).includes('kemp') && !win.visible('street_caller') && playerView(story, win.log).persons.some(p => p.name === 'Mr. Kemp'), 'turn 9: he is in the room under his name, and no longer in the street');
  check(has(t9, e => e.kind === 'GameEnded' && e.ending === 'prologue_end') && win.s.ended === 'prologue_end', 'turn 9: the prologue ends the game');
  const shut: EventPayload = { kind: 'Narrated', text: '', beats: [] };
  const close = feedOf(story, [...win.log.slice(0, -t9.length), shut, ...t9, shut]).slice(-2);
  check(close[0].kind === 'prose' && close[0].text.endsWith(story.endings[0].beats[0]) && close[1].kind === 'ending', 'turn 9: the act\'s last line is the last thing read, before the ending\'s name', JSON.stringify(close).slice(-300));
  check(win.s.clock <= 1205, `the shortest win ends at about eight (${win.s.clock})`);
  check(win.replays(), 'the win replays exactly');
}

// ── The loss (score §6, shortest loss) ───────────────────────────────────────
section('the loss: no glass');
{
  const r = new Run(11);
  r.talk(); r.talk();
  r.tell('watson_reading_soldier', true);
  const t = r.tell('watson_reading_clergyman', false);
  check(fired(t, 'clergyman_verdict_wrong') && !fired(t, 'clergyman_verdict_right') && !r.flag('wager_won'), 'a wrong reading of the clergyman loses the wager');
  check(clue(t, 'clue_actor_shown') && !r.s.clues.includes('clue_actor_found'), 'one Actor Clue, the shown one');
  check(isDeepStrictEqual(r.s.objects.opera_glass.placement, { kind: 'location', location: 'baker_street' }), 'Holmes puts the glass back on the mantel');
  check(r.told('holmes_actor_reading') && r.told('actor_shown_through_glass'), 'the actor and the rebuke are on record as Holmes\'s');
  const lossShown = buildNarrationContext(story, r.s, t, 'full').shown.join(' ');
  check(lossShown.includes('You saw a black coat, and believed it.') && !/stopped looking/.test(lossShown) && /An actor, Watson/.test(lossShown) && !/this time/.test(lossShown),
    'the rebuke is a scene, shown as written: Holmes names the actor and sends him back to the glass');
  const after = r.probe('examine the clergyman', { verb: 'examine', target: 'street_clergyman' }).events;
  const late = r.probe('look at the clergyman through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_clergyman' });
  check(late.events.some(e => e.kind === 'BeatQueued' && e.rule === 'clergyman_through_glass'), 'a first look through the glass after the verdict still shows the paint and the play');
  check(fired(after, 'clergyman_described') && !fired(after, 'clergyman_examined_by_eye'), 'examined after the verdict: his description, and no thought of a glass Holmes has already put in his hand');
  fits('the clergyman verdict (lost)', r.s, t);
  const closing = r.examine('crowd');
  check(fired(closing, 'closing_lost') && !fired(closing, 'closing_won') && r.flag('closing_heard'), 'one right and one wrong: the closing, lost');
  check(/You lost, Watson, but you looked\. It is more than most men do\./.test(beatsOf(closing)) && !/very well/.test(beatsOf(closing)), 'Holmes does not call a loss doing well');
  fits('the closing (lost)', r.s, closing);
  const seen = r.idle();
  check(fired(seen, 'caller_seen_lost') && !fired(seen, 'caller_seen_won') && cue(seen, 'pages_riffle') && /monograph/.test(beatsOf(seen)) && !/violin/.test(beatsOf(seen)), 'an idle Tick pays the forfeit, with the riffled pages, and brings the man on');
  check(r.visible('street_caller') && !r.flag('bell_rung'), '…and does not ring the bell');
  const bell = r.idle();
  check(fired(bell, 'door_bell') && !r.s.ended, 'a second idle Tick rings the bell, and no more');
  const end = r.idle();
  check(fired(end, 'caller_shown_in') && r.s.ended === 'prologue_end', 'a third shows him in and ends the act');
  check(r.replays(), 'the loss replays exactly');
}

// ── The other routes (score §5) ──────────────────────────────────────────────
section('the other routes');
{
  const r = new Run(3);
  r.examine('open_window');
  check(r.flag('demonstration_given') && !r.flag('wager_offered'), 'examining the window first sets off the demonstration');
  const idle = r.idle();
  check(!fired(idle, 'wager') && !r.flag('wager_offered'), 'an idle Tick does not play the wager: it waits for an exchange with Holmes');
  r.examine('chemistry_bench');
  check(r.flag('wager_offered'), 'the next action of any kind brings the wager');
  r.go('take the opera glass', { verb: 'take', target: 'opera_glass' });
  const reads = r.probe('read his book', { verb: 'read', target: 'street_clergyman' });
  check(fired(reads.events, 'clergyman_examined_with_glass') && !fired(reads.events, 'clergyman_read_by_eye'), 'reading his book with the glass in hand counts as the glass');
  const closeAt = r.s;
  const closely = r.examine('street_clergyman');
  check(shownCarries(story, closeAt, closely), 'examining him with the glass in hand is carried by what it shows (the glass, already held, is no news)');
  check(fired(closely, 'clergyman_examined_with_glass') && r.flag('clergyman_seen_through_glass'), 'examining the clergyman with the glass in hand counts as the glass');
  check(!fired(closely, 'clergyman_examined_by_eye'), '…and the naked-eye line does not play with it');
  const closeShown = buildNarrationContext(story, r.s, closely, 'full').shown;
  const at = (re: RegExp) => closeShown.findIndex(l => re.test(l));
  check(at(/long black coat/) >= 0 && at(/long black coat/) < at(/laid on, not his own/) && at(/laid on, not his own/) < at(/printed as a play is printed/),
    '…and shows his description, then the paint and the play, in that order', JSON.stringify(closeShown));
  const crowd1 = r.go('look at the crowd through the glass', { verb: 'use', target: 'opera_glass', secondary: 'crowd' });
  const crowd2 = r.go('look at the crowd through the glass', { verb: 'use', target: 'opera_glass', secondary: 'crowd' });
  check(fired(crowd1, 'glass_on_crowd') && fired(crowd2, 'glass_on_crowd'), 'the glass on the crowd always answers (it repeats)');
  const soldier = r.go('look at the old fellow through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_soldier' });
  check(fired(soldier, 'glass_on_soldier') && !r.flag('soldier_read'), 'the glass on the soldier adds the ribbon and commits nothing');
  const ded = r.probe('i deduce the clergyman is an actor', { verb: 'deduce', facts: ['watson_reading_clergyman'] });
  check(!has(ded.events, e => e.kind === 'RuleFired'), 'a deduction is not an answer: only telling Holmes is judged');
  const wrongSoldier = r.tell('watson_reading_soldier', false);
  check(fired(wrongSoldier, 'soldier_verdict_wrong') && !r.flag('soldier_right') && clue(wrongSoldier, 'clue_old_soldier_missed') && !r.s.clues.includes('clue_old_soldier'),
    'a wrong reading of the soldier is a point to Holmes; The Old Soldier (missed) enters the diary');
  check(r.told('soldier_put_right'), 'Holmes\'s correction is on record as his');
  const again = r.probe('tell holmes the old fellow is a soldier after all', { verb: 'ask', person: 'holmes', topic: 'watson_reading_soldier', telling: true, agrees: true });
  check(!has(again.events, e => e.kind === 'RuleFired') && !again.state.flags.soldier_right, 'the first answer holds: a second try about the soldier counts for nothing');
  const rightClergyman = r.tell('watson_reading_clergyman', true);
  check(fired(rightClergyman, 'clergyman_verdict_right') && !r.flag('wager_won'), 'a right clergyman after a wrong soldier is one each: the wager is lost');
  check(!r.flag('closing_heard'), 'and the verdict does not set off the closing');
  check(r.replays(), 'this route replays exactly');
}

// ── The puzzle contracts (docs/act0-puzzle-contracts.md; score §8g) ──────────
section('the puzzle contracts: the question, the evidence shown, the hint ladders');
{
  const fact = (id: string) => story.facts.find(f => f.id === id)!;
  const objBeats = (id: string) => story.objects.find(o => o.id === id)!.beats;
  const ruleBeats = (id: string) => story.rules.find(x => x.id === id)?.effects.flatMap(e => (e.kind === 'playBeat' ? e.beats : [])) ?? [];
  const ctxOf = (r: Run, es: EventPayload[]) => buildNarrationContext(story, r.s, es, 'full');
  const shownText = (r: Run, es: EventPayload[]) => ctxOf(r, es).shown.join(' ');
  const showsAll = (r: Run, es: EventPayload[], lines: string[]) => lines.every(l => ctxOf(r, es).shown.includes(l));
  /** Ask for a hint as the lightbulb does: each one shown goes on the log's record. */
  const ladder = (r: Run, shown: Set<string>, n: number) => Array.from({ length: n }, () => { const h = hintFor(story, r.s, shown); if (h) shown.add(h.id); return h?.id; });

  const soldier = fact('watson_reading_soldier'), clergyman = fact('watson_reading_clergyman');
  check(/old fellow/.test(soldier.question ?? '') && /clergyman/.test(clergyman.question ?? ''), 'each reading carries the question Holmes presses with');
  check(/former soldier/i.test(soldier.answer ?? '') && !/sergeant|india|infantry|leg/i.test(soldier.answer ?? ''), 'the soldier\'s answer is the core alone', soldier.answer);
  check(/actor in costume/i.test(clergyman.answer ?? '') && !/performances|lines/i.test(clergyman.answer ?? ''), 'the clergyman\'s answer is the core alone', clergyman.answer);
  check(!/matin|West End|second act/i.test(JSON.stringify(fact('holmes_actor_reading'))), 'Holmes\'s reading of the actor claims nothing the cues do not ground (decision B)');
  check(isDeepStrictEqual(ruleBeats('soldier_described'), objBeats('street_soldier')) && isDeepStrictEqual(ruleBeats('clergyman_described'), objBeats('street_clergyman')),
    'the examine scenes are the figures\' own descriptions, word for word');

  // The old fellow: a no-answer, the evidence, the ladder, then a wrong answer.
  const r = new Run(21);
  r.talk();
  const w = r.talk();
  check(shownText(r, w).includes('Tell me what each of them is, and what he has been.'), 'the wager scene asks the question');
  const pressing: Ai = { select: async () => ({ kind: 'none' }), narrate: async function* () { /* unused */ }, judge: async () => 'unanswered' };
  const told: Selection = { kind: 'intent', verb: 'ask', person: 'holmes', topic: 'watson_reading_soldier', telling: true };
  const press = await settleAnswer(told, candidates(story, r.s), 'tell holmes about the old fellow', [], pressing);
  check(press.kind === 'none' && press.inWorld === true && !!soldier.question && (press.reason ?? '').includes(soldier.question),
    'a line that does not say what he is: Holmes presses with the question', JSON.stringify(press));
  const none = resolveTurn(story, r.s, { text: 'tell holmes about the old fellow', selection: press }, fixedRng([0]));
  r.log.push(...none.events); r.s = none.state;
  check(!r.flag('soldier_read') && r.topic('watson_reading_soldier', 'tell'), '…and commits nothing: the old fellow is unread, his answer still to give');

  const exAt = r.s;
  const ex = r.examine('street_soldier');
  check(shownCarries(story, exAt, ex), 'the first examine of him is carried by the scene too: the narrator is not called');
  check(fired(ex, 'soldier_described') && showsAll(r, ex, objBeats('street_soldier')), 'examining the old fellow shows his description word for word (S1–S6)');
  check(/comes down a little short/.test(objBeats('street_soldier').join(' ')), 'the stride shows the thigh healed short, as Holmes reads it');
  check(!objBeats('street_soldier').some(b => ctxOf(r, ex).beats.includes(b)), '…and the narrator is not handed it to tell again');
  { const at = r.s; const again = r.examine('street_soldier');
    check(showsAll(r, again, objBeats('street_soldier')) && shownCarries(story, at, again), '…every time he is examined, and the turn is carried by the scene: the narrator is not called to retell it'); }
  check(/base hospital at Peshawar.*Afghanistan\. He must be an old soldier/.test(shownText(r, ex)) && shownText(r, ex).indexOf('Peshawar') > shownText(r, ex).indexOf('never at the faces'), 'by eye, Watson knows him for a soldier from his own service, after the description (§8i)');
  { const w = new Run(27); w.talk();
    check(!/Peshawar/.test(w.visible('street_soldier') ? beatsOf(w.examine('street_soldier')) : ''), '…and not before the wager'); }
  const shown = new Set<string>();
  const steps = ladder(r, shown, 4);
  check(JSON.stringify(steps) === JSON.stringify(['soldier_told', 'soldier_told', 'soldier_told', 'soldier_told']), 'once he has been looked at, the hint is to tell Holmes', JSON.stringify(steps));
  check(hintFor(story, r.s, new Set())?.id === 'soldier_told', '…and "look at him properly" never comes back');
  { const g = new Run(26); g.talk(); g.talk();
    check(JSON.stringify(ladder(g, new Set(), 2)) === JSON.stringify(['soldier_look', 'soldier_look']), 'until he is looked at, the hint is to look at him');
    g.go('look at the old fellow through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_soldier' });
    check(hintFor(story, g.s, new Set(['soldier_look']))?.id === 'soldier_told', '…and looking through the glass counts'); }
  const ribbon = r.go('look at the old fellow through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_soldier' });
  check(/faded campaign ribbon/.test(shownText(r, ribbon)), 'the glass on him shows the ribbon word for word (S7)');
  check(/faded campaign ribbon/.test(shownText(r, r.go('look at the old fellow through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_soldier' }))), '…every time');
  const withGlass = r.examine('street_soldier');
  check(fired(withGlass, 'soldier_described') && /faded campaign ribbon/.test(shownText(r, withGlass)), 'examined with the glass in hand: his description, then the ribbon');
  check(/served in Afghanistan beside men/.test(shownText(r, ribbon)) && /served in Afghanistan beside men/.test(shownText(r, withGlass)) && !/Peshawar/.test(shownText(r, ribbon) + shownText(r, withGlass)),
    'through the glass the ribbon is what settles it, and he concludes once, not twice');
  const wrong = r.tell('watson_reading_soldier', false);
  check(!/Peshawar|beside men/.test(beatsOf(r.probe('examine him', { verb: 'examine', target: 'street_soldier' }).events)), '…and once Holmes has answered, he concludes nothing more');
  const wrongShown = shownText(r, wrong);
  check(fired(wrong, 'soldier_verdict_wrong') && /Heels together, chin up/.test(wrongShown) && /colour of the cloth/.test(wrongShown) && /An\s+old soldier/.test(wrongShown),
    'after a no-answer, a wrong answer is still the first: the wrong verdict, a scene that names the cues');
  check(wrong.some(e => e.kind === 'FactDisclosed' && e.fact === 'soldier_put_right' && e.silent === true), '…and its correction is granted silently');
  check(!/^soldier_/.test(hintFor(story, r.s, shown)?.id ?? ''), 'no hint about the old fellow once he is read');

  // The clergyman: by eye, the ladder, the glass, again.
  const c = new Run(22);
  c.talk(); c.talk();
  const eyeAt = c.s;
  const eye = c.examine('street_clergyman');
  check(shownCarries(story, eyeAt, eye), 'examining the clergyman by eye is carried by the scene and the thought');
  const eyeShown = ctxOf(c, eye).shown;
  check(fired(eye, 'clergyman_described') && showsAll(c, eye, objBeats('street_clergyman')), 'examining the clergyman shows his description word for word (C1–C3)');
  check(eye.some(e => e.kind === 'BeatQueued' && e.rule === 'clergyman_examined_by_eye' && e.as === 'thought' && /nothing more to be made of him/.test(e.beats.join(' ')) && /opera glass/.test(e.beats.join(' '))),
    'by eye there is nothing more to be made of him, and Watson thinks of the glass (C4), as a thought');
  check(eyeShown.findIndex(l => /long black coat/.test(l)) < eyeShown.findIndex(l => /nothing more to be made/.test(l)), '…after the description');
  check(!/laid on|printed as a play/.test(eyeShown.join(' ')), '…and nothing of the paint or the play by eye');
  c.tell('watson_reading_soldier', true);
  const cShown = new Set<string>();
  check(JSON.stringify(ladder(c, cShown, 2)) === JSON.stringify(['clergyman_glass', 'clergyman_glass']), 'the soldier read: the clergyman\'s first hint, the glass');
  const g = c.go('look at the clergyman through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_clergyman' });
  check(/laid on, not his own/.test(shownText(c, g)) && /printed as a play is printed/.test(shownText(c, g)), 'the glass on him shows the paint and the play word for word (C5, C6)');
  check(/wiped in a hurry and not quite clean/.test(shownText(c, g)) && !/ruler/.test(shownText(c, g)), 'the paint is what a hurried wipe leaves, not a ruled edge');
  const g2 = c.go('look at the clergyman through the glass', { verb: 'use', target: 'opera_glass', secondary: 'street_clergyman' });
  check(fired(g2, 'clergyman_glass_again') && /laid on, not his own/.test(shownText(c, g2)) && /printed as a play is printed/.test(shownText(c, g2)), '…every time');
  const cSteps = ladder(c, cShown, 3);
  check(JSON.stringify(cSteps) === JSON.stringify(['clergyman_seen', 'clergyman_paint', 'clergyman_paint']), 'after the glass the clergyman\'s hints climb from what it showed', JSON.stringify(cSteps));
  const again = c.examine('street_clergyman');
  check(fired(again, 'clergyman_described') && /laid on, not his own/.test(shownText(c, again)), 'examined again with the glass in hand: his description, and the paint again');
  const book = c.go('read his book', { verb: 'read', target: 'street_clergyman' });
  check(/a name in capitals/.test(shownText(c, book)) && !fired(book, 'clergyman_read_by_eye'), 'reading his book through the glass: only the shape of a play, never its words');
  const v = c.tell('watson_reading_clergyman', true);
  check(fired(v, 'clergyman_verdict_right') && v.some(e => e.kind === 'FactDisclosed' && e.fact === 'holmes_actor_reading' && e.silent === true), 'the right verdict grants the actor silently, the scene having said it');
  check(hintFor(story, c.s, cShown)?.id === 'verdict_given', 'both read: no puzzle hint, only the settled wager');
  check(r.replays() && c.replays(), 'both runs replay exactly');

  // Watson's conclusions: a thought after the evidence, each time it is seen, until that person is read.
  const ACTOR = /he must be an actor, or someone of that sort. I had better tell Holmes/, ARMY = /He was an old soldier, beyond a doubt. I had better tell Holmes/;
  const lens = (target: string) => ({ verb: 'use' as const, target: 'opera_glass', secondary: target });
  const last = (run: Run, evs: EventPayload[], line: RegExp) => { const all = ctxOf(run, evs).shown.filter(l => !/lamplighter/.test(l)); return all.filter(l => line.test(l)).length === 1 && line.test(all[all.length - 1])
    && evs.some(e => e.kind === 'BeatQueued' && e.as === 'thought' && line.test(e.beats.join(' '))); };
  for (const [name, target, line, answer] of [['clergyman', 'street_clergyman', ACTOR, 'watson_reading_clergyman'], ['old fellow', 'street_soldier', ARMY, 'watson_reading_soldier']] as const) {
    const u = new Run(23); u.talk(); u.talk();
    check(!line.test(shownText(u, u.examine(target))), `the ${name} by eye: not what Watson concludes through the glass`);
    const at = u.s; const first = u.go('glass on him', lens(target));
    check(last(u, first, line) && shownCarries(story, at, first), `the glass on the ${name}: the evidence, then once, last, Watson's conclusion; the narrator is not called`, shownText(u, first).slice(-200));
    check(last(u, u.go('glass on him', lens(target)), line) && last(u, u.examine(target), line), '…and again each time he is seen so');
    u.tell(answer, true);
    check(!line.test(shownText(u, u.go('glass on him', lens(target)))) && !line.test(shownText(u, u.examine(target))), '…until Holmes has been told');
    const e = new Run(24); e.talk(); e.talk(); e.go('take the glass', { verb: 'take', target: 'opera_glass' });
    check(last(e, e.examine(target), line), `the ${name} first examined with the glass in hand: concluded once, last`);
    const w = new Run(25); w.talk(); w.talk(); w.tell(answer, false);
    check(!line.test(shownText(w, w.go('glass on him', lens(target)))) && !line.test(shownText(w, w.examine(target))), '…and never after a wrong answer');
  }
  check(story.facts.find(f => f.id === 'watson_reading_clergyman')!.question === 'Well, Watson? What is he, this clergyman of yours?', 'Holmes asks after the clergyman as a person would');
}

// ── The sounds (docs/act0-sound-spec.md) ─────────────────────────────────────
section('the sounds: each with its own moment');
{
  /** The turn's cues in order, less the lamplighter: the clock brings him on in whichever turn it reaches. */
  const cuesOf = (es: EventPayload[]) => es.flatMap(e => (e.kind === 'CuePlayed' && e.sound !== 'lamplighter' ? [e.sound] : [])).join(' ');
  const plays = (es: EventPayload[], want: string, label: string) => check(cuesOf(es) === want, label, `got "${cuesOf(es)}"`);
  const use = (r: Run, on: string) => r.go(`look at ${on} through the glass`, { verb: 'use', target: 'opera_glass', secondary: on });

  const w = new Run(7);
  plays(w.talk(), 'glass_down', 'the demonstration: the glass set down, and nothing else');
  plays(w.talk(), 'brass_band', 'the wager: the band');
  plays(w.examine('street_clergyman'), '', 'a figure examined by eye is silent');
  plays(use(w, 'street_clergyman'), 'glass_slide', 'the first look through the glass');
  plays(w.examine('street_clergyman'), 'glass_slide', 'examined again, glass in hand');
  plays(use(w, 'street_clergyman'), 'glass_slide', 'the glass on him again');
  for (const on of ['street_soldier', 'crowd', 'open_window']) plays(w.probe(`glass on ${on}`, { verb: 'use', target: 'opera_glass', secondary: on }).events, 'glass_slide', `the glass on ${on}`);
  plays(w.probe('examine the soldier', { verb: 'examine', target: 'street_soldier' }).events, 'glass_slide', 'the soldier examined, glass in hand');
  w.tell('watson_reading_clergyman'); w.tell('watson_reading_soldier');
  check(!w.log.some(e => e.kind === 'CuePlayed' && ['act_bell', 'door_bell', 'caller_arrives', 'violin_down'].includes(e.sound)), 'no bell, caller or violin before the closing');
  plays(w.examine('crowd'), 'act_bell', 'won: the closing, a far church bell');
  plays(w.examine('crowd'), 'violin_down', 'won: the violin, and no pages');
  plays(w.probe('glass on him', { verb: 'use', target: 'opera_glass', secondary: 'street_caller' }).events, 'glass_slide door_bell', 'the glass on the man at the door, and then he rings');
  plays(w.examine('crowd'), 'door_bell', 'won: the door bell');
  plays(w.examine('crowd'), 'caller_arrives', 'won: the street door and the stairs');

  const l = new Run(11);
  l.talk(); l.talk();
  l.tell('watson_reading_soldier', true); l.tell('watson_reading_clergyman', false);
  plays(l.examine('crowd'), 'act_bell', 'lost: the closing has the same bell');
  plays(l.idle(), 'pages_riffle', 'lost: the pages, and no violin');
  plays(l.idle(), 'door_bell', 'lost: the door bell, by waiting');
  plays(l.idle(), 'caller_arrives', 'lost: he is brought up');

  const b = new Run(5);
  plays(b.examine('chemistry_bench').filter(e => !(e.kind === 'CuePlayed' && e.sound === 'glass_down')), 'retort', 'the bench: a clink of glass');
  check(!cue(b.examine('chemistry_bench'), 'retort'), '…the first time only');

  const named = new Set(story.rules.flatMap(r => r.effects.flatMap(e => (e.kind === 'cue' ? [e.sound] : []))));
  for (const sound of named) {
    const [id] = clientCues(story, [{ kind: 'CuePlayed', sound }]).cues;
    const file = SFX_FILES[id as SfxId];
    check(!!file && existsSync(join('public', file)), `${sound} has a sound file`, file ?? 'not registered');
  }
}

// ── Validation and the prover ────────────────────────────────────────────────
section('validation and the prover');
{
  const v = validateStory(raw);
  check(v.ok, 'the Story validates', v.issues.filter(i => i.level === 'fail').map(i => `${i.at}: ${i.message}`).join('; '));
  check(v.issues.length === 0, 'with no warnings', v.issues.map(i => `${i.at}: ${i.message}`).join('; '));
  // The ending lies eight moves deep, past the default cap.
  const p = prove(story, { maxStates: 40000 });
  const want = ['clue_old_soldier', 'clue_old_soldier_missed', 'clue_actor_found', 'clue_actor_shown', 'clue_what_asks_to_be_seen', 'prologue_end'];
  for (const id of want) {
    const line = p.lines.find(l => l.goal.id === id);
    check(line?.reachable === true, `prover: ${id} REACHABLE`, line ? 'UNREACHABLE' : 'not a goal');
  }
  check(!p.capped && p.errors.length === 0, 'prover: the search is not capped and the engine never threw', p.capped ? 'capped' : formatProof(p));
  check(p.early.length === 0, 'prover: no Fact reaches the player before its act');
}

done();
