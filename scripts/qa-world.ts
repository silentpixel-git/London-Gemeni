/**
 * scripts/qa-world.ts
 *
 * World Stories (packages/world, server/worldTurn.ts, ADR-0006) without a network: the night_halt fixture is played
 * through the real handleTurn with an AI whose replies are written here, faults included. It asserts what the engine
 * refuses, what it catches in a passage, what it remembers, and that a turn is recorded whole or not at all.
 *
 * Run: npx tsx scripts/qa-world.ts     Exit 1 on any FAIL.
 */
import { join } from 'node:path';
import {
  accept, checkInput, cutLeaks, dueScene, faults, fold, happen, initialWorld, nextHint, tellInput, settleFacts, validateWorld, worldFeed, worldView, worn, writeInput, WorldEvent, Proposal,
  type Asked, type Fact, type Reading, type WorldTurned,
} from '../packages/world/index.js';
import { isQuestion } from '../packages/ai/selection.js';
import { soonest, worldGemini, type WorldAi } from '../packages/ai/world.js';
import type { Judgement } from '../packages/ai/types.js';
import { memoryStore, SeqConflict, type InvestigationStore } from '../server/investigationStore.js';
import { handleTurn } from '../server/turn.js';
import { fileWorldLoader } from '../server/worldTurn.js';
import { readFileSync } from 'node:fs';

let fails = 0;
function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) fails++;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}

const FIXTURES = join('packages', 'schema', 'fixtures');
const load = fileWorldLoader([FIXTURES]);
const story = load('night_halt')!;
const P = (p: Partial<Proposal>): Proposal => ({ outcome: 'Nothing much happens.', about: [], newPeople: [], newThings: [], moved: [], passed: [], signs: [], answers: [], reading: null, told: null, happens: null, minutes: 1, ...p });
const T = (did: Partial<Proposal>, more: Partial<WorldTurned> = {}): WorldTurned => ({ kind: 'WorldTurned', text: 'x', did: P(did), scenes: [], passage: 'A line of prose.', learned: [], verdicts: [], notes: { refused: [], caught: [], left: [], ms: {} }, ...more });
const nurse = { id: 'nurse', name: 'the woman with the basket', place: 'platform', where: 'by the weighing machine', look: ['cracked red hands', 'a watch pinned upside down', 'sensible shoes'], manner: 'Short and tired.', truth: 'a midwife going home from a long confinement', wants: 'to sit down' };
/** Answers with no words copied out, so the judge hears the whole line. */
const gave = (...truths: string[]) => truths.map(truth => ({ truth, said: '' }));
const line = (text: string): Asked => ({ line: text, press: false });

// ── The story ────────────────────────────────────────────────────────────────
{
  const raw = JSON.parse(readFileSync(join(FIXTURES, 'night_halt', 'story.json'), 'utf8'));
  check('the fixture validates', validateWorld(raw).ok, validateWorld(raw).issues);
  const broken = (change: (s: any) => void) => { const s = structuredClone(raw); change(s); return validateWorld(s).issues.join(' | '); }; // eslint-disable-line @typescript-eslint/no-explicit-any
  check('a scene waiting on a flag nothing sets fails', broken(s => { s.scenes[1].when.all = ['nobody_sets_this']; }).includes('nothing sets'));
  check('a sign needing a thing that is not there fails', broken(s => { s.truths[0].signs[3].needs = 'telescope'; }).includes('telescope'));
  check('an answer given away in a hint fails', broken(s => { s.hints[1].text = 'He has the look of a prison about him.'; }).includes('given away in look_at_him'));
  check('an answer given away in the opening fails', broken(s => { s.start.opening.push('A warder, perhaps.'); }).includes('given away in opening'));
  check('an answer given away in an id the AI is shown fails', broken(s => { s.truths[0].signs[0].id = 'warder_counts'; }).includes('given away in its ids'));
  check('an answer given away in a thing, a place, another person or a diary line fails', ['things', 'places'].every(k => broken(s => { s[k][0].about = k === 'things' ? 'The prison lamp.' : ['A gaol of an office.']; }).includes('given away in')) && broken(s => { s.people[0].wants = 'to hear about the warder'; }).includes('given away in tolley') && broken(s => { s.scenes[0].diary = { name: 'The Signal', summary: 'The convict train.' }; }).includes('given away in signal'));
  check('scenes that wait on each other fail, and are named', broken(s => { s.scenes[0].when = { all: ['train'] }; s.scenes[1].when.all = ['signal']; }).includes('signal: can never play'));
  check('a hint ladder listed first rung first fails', broken(s => { s.hints.unshift(s.hints.splice(1, 1)[0]); }).includes('must be listed after'));
  check('a story with no ending fails', broken(s => { delete s.scenes[1].ending; }).includes('no ending'));
}

// ── What is refused ──────────────────────────────────────────────────────────
{
  const w = initialWorld(story);
  const no = (p: Partial<Proposal>, asked: Asked = line('x'), from = w) => accept(story, from, asked, P(p));
  check('a person nobody has identified is refused', no({ about: [{ phrase: 'the sailor', id: 'sailor' }] }).refused.some(r => r.includes('"the sailor"')));
  check('one who is listed as new is not', no({ about: [{ phrase: 'her', id: 'nurse' }], newPeople: [nurse] }).refused.length === 0, no({ about: [{ phrase: 'her', id: 'nurse' }], newPeople: [nurse] }).refused);
  const met = fold(story, [T({ newPeople: [nurse] })]);
  const twin = no({ newPeople: [{ ...nurse, id: 'second_nurse', name: 'The woman with the basket' }] }, line('x'), met);
  check('a second version of someone there is refused, and dropped', twin.refused.length === 1 && twin.did.newPeople.length === 0, twin.refused);
  check('the narrator is the player, by name or by id', no({ about: [{ phrase: 'I', id: 'Miss Arkwright' }] }).did.about[0]?.id === 'player');
  check('the player does not leave the place', no({ moved: [{ id: 'player', place: 'platform', where: 'outside' }] }).did.moved.length === 0);
  check('someone who stays put does not leave', no({ moved: [{ id: 'tolley', place: 'away', where: 'home' }] }).did.moved.length === 0);
  check('nobody goes to a place that is not there', no({ moved: [{ id: 'nurse', place: 'chapel', where: 'praying' }] }, line('x'), met).refused.length === 1);
  check('nothing passes by hand between two places', no({ passed: [{ thing: 'hand_lamp', to: 'birdcage_man' }] }).did.passed.length === 0);
  check('a thing passes within a room', no({ passed: [{ thing: 'hand_lamp', to: 'player' }] }).did.passed.length === 1);
  check('a fixture cannot be carried', no({ passed: [{ thing: 'instrument', to: 'player' }] }).did.passed.length === 0);
  check('a sign that needs the lamp is not seen without it', no({ signs: ['cage_label', 'black_boots'] }).did.signs.join() === 'black_boots');
  check('it is seen when the lamp is handed over the same turn', no({ signs: ['cage_label'], passed: [{ thing: 'hand_lamp', to: 'player' }] }).did.signs.join() === 'cage_label');
  const untold = no({ outcome: 'His boots are heavy black issue boots, polished every day for years.' });
  check('a sign told without being listed counts as seen', untold.did.signs.includes('black_boots'), untold.did.signs);
  const early = no({ outcome: 'By the lamp the label shows a crown stamped over a broad arrow on the cage label.' });
  check('one told without what it needs is refused', early.refused.some(r => r.includes('cage_label')) && !early.did.signs.length, early.refused);
  const leak = no({ outcome: 'Mr Tolley winks. He is a warder, plainly.', about: [{ phrase: 'he', id: 'birdcage_man' }] });
  const keeps = (facts: Fact[], at = w, asked = 'x') => settleFacts(story, at, facts, asked).map(f => f.text).join();
  check('an outcome that gives the answer away is refused, and cut', leak.refused.some(r => r.includes('warder')) && !/warder/i.test(leak.did.outcome) && keeps([{ subject: 'birdcage_man', text: 'He works at the prison.' }]) === '', leak);
  check('a word the player said is no leak', no({ outcome: 'She says he is a warder.', about: [{ phrase: 'he', id: 'birdcage_man' }] }, line('I say he is a warder')).refused.length === 0);
  check('the same word about someone else is no leak', no({ outcome: 'Mr Tolley had a brother who was a warder at Durham.', about: [{ phrase: 'Tolley', id: 'tolley' }] }).refused.length === 0);
  check('naming him in the passage is enough to make it one', faults(story, w, 'The man with the birdcage was a warder.', 'x', '', []).length === 1);
  check('a new person is not read aloud before the player tries', no({ newPeople: [nurse], told: 'nurse' }).did.told === null);
  const plain = 'She is a midwife going home from a long confinement.';
  check('unless they ask to have it read', no({ newPeople: [nurse], told: 'nurse', outcome: plain }, { line: 'what do you make of her?', press: false, asks: true }).refused.length === 0 && no({ newPeople: [nurse], told: 'nurse', outcome: plain }, line('ask Tolley to read her')).did.told === 'nurse');
  check('nor in so many words', no({ newPeople: [nurse], outcome: 'She is a midwife going home from a long confinement.' }).refused.some(r => r.includes('before anyone has read them')));
  const tried = fold(story, [T({ newPeople: [nurse] }), T({ reading: { person: 'nurse', verdict: 'partly' } })]);
  check('once the player has tried, it may be told', no({ told: 'nurse' }, line('what is she then?'), tried).did.told === 'nurse');
  check('a quiet spell must be broken', no({}, { line: 'x', press: true }).refused.length === 1 && no({ happens: 'The hatch rattles.' }, { line: 'x', press: true }).refused.length === 0);
  const told2 = no({ newPeople: [nurse], outcome: 'A woman sits down. She is a midwife going home from a long confinement.', happens: 'The midwife talks of the confinement.' }).did;
  check('and what is left says nothing of it', told2.outcome === 'A woman sits down.' && !told2.happens, told2);
  const named = no({ newPeople: [{ ...nurse, id: 'midwife' }], about: [{ phrase: 'her', id: 'midwife' }], moved: [{ id: 'midwife', place: 'platform', where: 'on the bench' }] });
  check('an id that gives a made person away is changed, wherever it is used', !named.refused.length && !JSON.stringify([named.did.newPeople[0].id, named.did.about, named.did.moved]).includes('midwife') && named.did.about[0].id === named.did.newPeople[0].id, named);
  const two = fold(story, [T({ newPeople: [nurse, { ...nurse, id: 'tall', name: 'the tall boy', truth: 'an apprentice run from his indentures' }] })]);
  const cross = no({ reading: { person: 'nurse', verdict: 'right' }, told: 'tall' }, line('she is a midwife'), two);
  check('reading one person does not hand over another', cross.did.told === null && cross.did.reading?.person === 'nurse' && cross.refused.length === 1, cross);
  const both = fold(story, [T({ newPeople: [nurse, { ...nurse, id: 'tall', name: 'the tall boy' }] }), T({ reading: { person: 'tall', verdict: 'wrong' } }), T({ reading: { person: 'nurse', verdict: 'right' }, told: 'tall' })]);
  check('both are remembered when one is read and one told', both.people.nurse.read === 'right' && both.people.tall.tries === 2);
  const odd = no({ about: [{ phrase: 'him', id: 'constructor' }], moved: [{ id: 'constructor', place: 'away', where: 'gone' }] });
  check('an id that means something to JavaScript is only an unknown id', odd.refused.length === 2 && !odd.did.moved.length && !odd.did.about.length, odd);
  check('a new person does not take the id of a place or thing', ['office', 'away', 'hand_lamp'].every(x => no({ newPeople: [{ ...nurse, id: x }] }).did.newPeople.length === 0));
  check('nor two of them one id', no({ newPeople: [nurse, { ...nurse, name: 'the tall boy' }] }).did.newPeople.length === 1);
  check('a new person cannot be put in a place that is not there', no({ newPeople: [nurse], moved: [{ id: 'nurse', place: 'chapel', where: 'praying' }] }).did.moved.length === 0);
  check('a move that names no place is within the place they are in', no({ moved: [{ id: 'nurse', place: '', where: 'on the bench' }] }, line('x'), met).did.moved[0].place === 'platform');
  const boy = fold(story, [T({ newPeople: [{ ...nurse, id: 'boy', name: 'the boy', place: 'office' }], newThings: [{ id: 'note', name: 'a note', at: 'boy', about: 'Folded small.' }] })]);
  const runs = no({ passed: [{ thing: 'note', to: 'player' }], moved: [{ id: 'boy', place: 'away', where: 'gone' }] }, line('take it'), boy);
  check('someone may hand a thing over and go', !runs.refused.length && happen(story, boy, runs).things.note.at === 'player', runs.refused);
  const calls2 = no({ passed: [{ thing: 'note', to: 'player' }], moved: [{ id: 'boy', place: 'office', where: 'in the door' }, { id: 'boy', place: 'away', where: 'gone' }] }, line('x'), { ...boy, people: { ...boy.people, boy: { ...boy.people.boy, place: 'platform' } } });
  check('or come, hand it over and go', !calls2.refused.length && calls2.did.passed.length === 1, calls2.refused);
  const lent = no({ passed: [{ thing: 'hand_lamp', to: 'player' }, { thing: 'hand_lamp', to: 'tolley' }] });
  check('a thing lent and given back is back', happen(story, w, lent).things.hand_lamp.at === 'tolley', lent.did.passed);
  const taken = no({ passed: [{ thing: 'hand_lamp', to: 'boy' }], moved: [{ id: 'boy', place: 'away', where: 'gone' }] }, line('give him the lamp'), boy);
  check('what a sign still needs does not leave with anyone', taken.refused.length === 1 && happen(story, boy, taken).things.hand_lamp.at === 'tolley', taken);
  const holding = fold(story, [T({ newPeople: [{ ...nurse, id: 'boy', name: 'the boy', place: 'office' }] }), T({ passed: [{ thing: 'hand_lamp', to: 'boy' }] })]);
  check('whoever has it leaves it behind', happen(story, holding, no({ moved: [{ id: 'boy', place: 'away', where: 'gone' }] }, line('x'), holding)).things.hand_lamp.at === 'office');
  const guard = no({ newPeople: [{ ...nurse, id: 'guard', name: 'the guard' }] });
  check('someone who has not come yet is not given away', guard.refused.length === 1 && !guard.refused[0].includes('"guard"') && !guard.did.newPeople.length, guard.refused);
  check('the answer said plainly goes to the judge, whatever the AI made of it', no({ about: [{ phrase: 'he', id: 'birdcage_man' }] }, line('He is a prison warder.')).did.answers.map(a => a.truth).join() === 'birdcage' && no({ about: [{ phrase: 'he', id: 'birdcage_man' }] }, { line: 'Is he a prison warder?', press: false, asks: true }).did.answers.length === 0);
  const keys = no({ about: [{ phrase: 'he', id: 'birdcage_man' }], newThings: [{ id: 'keys', name: 'the prison keys', at: 'birdcage_man', about: 'On a ring.' }], happens: 'He drops his prison keys.', moved: [{ id: 'birdcage_man', place: 'platform', where: 'standing like a warder' }] }).did;
  check('nor does a thing, an event or a posture give the answer away', !/prison|warder/i.test(JSON.stringify(keys)), keys);
  const caller = fold(story, [T({ newPeople: [{ ...nurse, place: 'office' }] })]);
  const cleared = no({}, { line: 'x', press: false, due: story.scenes[1] }, caller);
  const walksIn = no({ moved: [{ id: 'nurse', place: 'office', where: 'by the stove' }] }, { line: 'x', press: false, due: story.scenes[1] }, met);
  check('and lets nobody in who comes that very turn', walksIn.refused.length === 1 && happen(story, met, walksIn).people.nurse.place === 'away', walksIn);
  check('a private scene sends callers away, and says so', cleared.refused.length === 1 && cleared.did.moved.some(m => m.id === 'nurse' && m.place === 'away'), cleared);
}

// ── What is caught in a passage ──────────────────────────────────────────────
{
  const told = fold(story, [T({}, { passage: 'The sleet had got in under the door and made a small grey pool by the stove.' })]);
  const f = (p: string, l: string | null = 'x', shown = '') => faults(story, told, p, l, shown, ['birdcage_man']).map(x => x.kind).join();
  check('a sound passage has no faults', f('Mr Tolley put a shovel of coal on. "Late again," he said.') === '');
  check('eight words read before are a repeat', f('I saw that the sleet had got in under the door again.') === 'repeat');
  check('so are eight words about to be read', f('She came in white to the buffers with ice.', 'x', story.scenes[1].lines![1].text) === 'repeat');
  check('an open quotation is unfinished', f('Mr Tolley said, "Late again.') === 'unfinished');
  check('a passage that stops short is unfinished', f('Mr Tolley said that the') === 'unfinished');
  check('the answer is a leak until it is settled', f('He was a warder.') === 'leak' && f('He was a warder.', 'is he a warder') === '');
  check('the leaking sentence is cut', cutLeaks(story, told, 'He sat still. "He keeps a prison," said Mr Tolley. The lamp swung.', 'x', ['birdcage_man']) === 'He sat still. The lamp swung.', cutLeaks(story, told, 'He sat still. "He keeps a prison," said Mr Tolley. The lamp swung.', 'x', ['birdcage_man']));
  const same = fold(story, [1, 2, 3, 4].map(n => T({}, { passage: `Tolley lit his briar. Number ${n}.` })));
  check('a word leaned on is named for a rest, a name is not', worn(story, same, null).includes('briar') && !worn(story, same, null).includes('tolley'), worn(story, same, null));
}

// ── What is remembered ───────────────────────────────────────────────────────
{
  const w = fold(story, [
    T({ newPeople: [nurse] }, { learned: [{ subject: 'nurse', text: 'She has a kitten in the basket.' }], text: 'who is that', passage: 'A woman stood by the weighing machine.' }),
    T({ passed: [{ thing: 'hand_lamp', to: 'player' }], moved: [{ id: 'nurse', place: 'platform', where: 'on the bench' }] }, { text: 'borrow the lamp', learned: [{ subject: 'tolley', text: 'Mr Tolley has a bad knee.' }] }),
  ]);
  const p = tellInput(story, w, line('look at her'), []), before = JSON.stringify(p);
  check('whoever play brought in is there next turn, where they last were', p.people.some(x => x.id === 'nurse' && x.where === 'on the bench' && x.truth === nurse.truth));
  check('what was learned is established', p.established.map(f => f.text).join().includes('kitten') && p.established.map(f => f.text).join().includes('bad knee'));
  check('what was read is in front of the writer', p.recent.some(r => r.text.includes('weighing machine')) && writeInput(story, w, w, 'x', P({}), [], []).recent.length === 3);
  check('the lamp is in her hands', p.things.find(t => t.id === 'hand_lamp')!.at === 'player');
  const hands = P({ passed: [{ thing: 'hand_lamp', to: 'player' }] }), start = initialWorld(story);
  check('a thing handed over is told as moving, not as already there', writeInput(story, start, happen(story, start, { did: hands }), 'x', hands, [], []).things.some(t => t === "the hand lamp: with Mr Tolley when this passage begins, in Miss Arkwright's hands when it ends"), writeInput(story, start, happen(story, start, { did: hands }), 'x', hands, [], []).things);
  check('no AI that proposes or writes is given the answer', !/warder|prison/i.test(before) && !/warder|prison/i.test(JSON.stringify(writeInput(story, w, w, 'x', P({}), [], []))));
  const boots = 'The overcoat is new, but the boots', edits = (at: typeof w) => checkInput(story, at, writeInput(story, at, at, 'x', P({}), [], []), 'x');
  check('the editor knows a sign nobody has noticed, and the writer does not', edits(w).fixed.some(f => f.text.startsWith(boots) && !f.noticed) && !JSON.stringify(writeInput(story, w, w, 'x', P({}), [], [])).includes(boots));
  check('nor is the editor given the answer', !/warder|prison/i.test(JSON.stringify(edits(w))));
  check('the writer is not given a private truth either', !JSON.stringify(writeInput(story, w, w, 'x', P({}), [], [])).includes('midwife'));
  const v = worldView(story, [T({ newPeople: [nurse] }, { learned: [{ subject: 'nurse', text: 'She has a kitten in the basket.' }] })]);
  check('nor is the screen', !/midwife|warder|prison/i.test(JSON.stringify(v)) && v.diary.persons.some(x => x.id === 'nurse' && x.told.length === 1), v.diary.persons);
  check('someone not yet come is nowhere on it', !JSON.stringify(v).includes('the guard'));
  check('three quiet turns are counted, and something happening ends them', fold(story, [T({}), T({}), T({})]).quiet === 3 && fold(story, [T({}), T({}), T({ happens: 'A shout.' })]).quiet === 0);
  check('the ending plays a turn after the verdict, waited for or not', dueScene(story, fold(story, [T({}, { verdicts: [{ truth: 'birdcage', right: true }] })]), 2)?.id === 'train' && dueScene(story, fold(story, [T({}, { verdicts: [{ truth: 'birdcage', right: true }] })]), 1) === undefined);
}

// ── What a fuller story needs: two puzzles, people brought on late, a question closed unanswered ──
{
  const raw = JSON.parse(readFileSync(join(FIXTURES, 'night_halt', 'story.json'), 'utf8'));
  raw.people.find((p: any) => p.id === 'birdcage_man').hidden = true; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw.people.push({ id: 'sack_boy', name: 'the boy with the sack', place: 'platform', where: 'under the clock', look: ['a boy of fifteen with a wet sack'], manner: ['Sullen.'], wants: 'to be off', stays: true, hidden: true });
  raw.people.push({ id: 'charwoman', name: 'Mrs Pell', place: 'away', where: 'in the scullery', look: ['a mob cap'], manner: ['Brief.'], wants: 'her tea' });
  raw.truths[0].to = 'tolley';
  raw.truths.push({ id: 'sack', person: 'sack_boy', to: 'tolley', answer: 'He is a poacher.', question: 'And the boy?', signs: [{ id: 'feathers', text: 'There is a pheasant feather stuck to the wet sacking.' }], words: ['poach'], right: ['Mr Tolley grants it: a poacher.'], wrong: ['Mr Tolley says he is a poacher.'], settles: ['The boy with the sack is a poacher.'], diary: { name: 'The Boy', right: 'A poacher.', wrong: 'A poacher, as it turned out.' } });
  const both = ['birdcage_settled', 'sack_settled'];
  raw.scenes = [
    { id: 'show', when: {}, private: true, reads: true, must: ['Mr Tolley reads a passenger aloud.'], puts: [{ id: 'hand_lamp', at: 'office' }] },
    { id: 'bet', when: { all: ['show'], wait: 1 }, lines: [{ as: 'scene', text: 'He pointed out two of them.' }], puts: [{ id: 'birdcage_man', at: 'platform' }, { id: 'sack_boy', at: 'platform', where: 'on the weighing machine' }] },
    { id: 'late', when: { all: ['bet'], clock: 1210, notAll: both }, must: ['Mr Tolley says it is getting late.'] },
    { id: 'done', when: { all: both, wait: 1 }, private: true, lines: [{ as: 'scene', text: 'That was the bet.' }] },
    { id: 'stopped', when: { all: ['late'], wait: 1, clock: 1215, notAll: both }, private: true, closes: ['birdcage', 'sack'], lines: [{ as: 'scene', text: 'The bet must keep.' }], puts: [{ id: 'sack_boy', at: 'away' }] },
    { id: 'train', when: { any: ['done', 'stopped'], wait: 1 }, private: true, brief: true, lines: [{ as: 'scene', text: 'The train was in.' }], puts: [{ id: 'guard', at: 'office', where: 'at the hatch', name: 'Mr Ames' }], ending: { id: 'away_north', name: 'Away North' } },
  ];
  raw.hints = [
    { id: 'told', when: { all: ['bet'], none: ['birdcage_settled'] }, after: 'look', gives: 'birdcage', text: 'He was a prison warder.' },
    { id: 'look', when: { all: ['bet'], none: ['birdcage_settled'] }, text: 'I might look at him.' },
    { id: 'boy', when: { all: ['bet'], none: ['sack_settled'] }, text: 'I might look at the boy.' },
    { id: 'always', when: {}, text: 'There was always the stove.' },
  ];
  const v = validateWorld(raw), st = v.story!;
  check('a story with two puzzles, late arrivals and a closed question validates', v.ok, v.issues);
  const bad = (change: (s: any) => void) => { const s = structuredClone(raw); change(s); return validateWorld(s).issues.join(' | '); }; // eslint-disable-line @typescript-eslint/no-explicit-any
  check('a hidden person no scene brings on fails', bad(s => { s.scenes[1].puts.pop(); s.scenes[4].puts = []; }).includes('sack_boy: hidden, and no scene brings them on'));
  check('an answer in a hint not marked as giving it fails', bad(s => { delete s.hints[0].gives; }).includes('given away in told'));
  check('an answer in a scene that may play unanswered fails', bad(s => { s.scenes[5].lines[0].text = 'The warder got in.'; }).includes('given away in train') && !bad(s => { s.scenes[3].lines[0].text = 'So he was a warder.'; }).includes('given away'));
  check('scenes that can never play fail: a circle through "any", a question nothing closes, a flag both set and not', bad(s => { s.scenes[4].when = { any: ['train'] }; s.scenes[3].when = { all: ['stopped'] }; }).includes('train: can never play')
    && bad(s => { s.scenes[5].when = { all: ['sack_closed'] }; s.scenes[4].closes = ['birdcage']; }).includes('train: can never play') && bad(s => { s.scenes[1].when.none = ['show']; }).includes('bet: can never play'));
  check('so does a sign that needs what cannot be carried, and an answer owed to someone who is never there', bad(s => { delete s.things.find((t: any) => t.id === 'hand_lamp').item; }).includes('cannot be carried') && bad(s => { s.truths[0].to = 'charwoman'; }).includes('is never there to be told')); // eslint-disable-line @typescript-eslint/no-explicit-any
  check('and a person put in somebody\'s hands', bad(s => { s.scenes[1].puts[1].at = 'tolley'; }).includes('sack_boy'));
  const Y = (events: WorldTurned[]) => fold(st, events), go = (p: Partial<Proposal>, asked: Asked, at: ReturnType<typeof Y>) => accept(st, at, asked, P(p));
  const w0 = initialWorld(st), show = st.scenes[0];
  check('someone hidden is nowhere yet', !tellInput(st, w0, line('x'), []).people.some(p => p.id === 'birdcage_man') && !worldView(st, []).objects.some(o => o.id === 'birdcage_man'));
  const later = (text: string) => (tellInput(st, w0, line(text), []) as { mayYetTurnUp?: string[] }).mayYetTurnUp;
  check('looked for by name, they may yet turn up, and only the player\'s word is given away', JSON.stringify(later('is there a boy about?')) === '["boy"]' && !later('look about'), later('is there a boy about?'));
  check('"man" alone is anybody, and a mantel is nobody', !later('who is that man down there?') && !later('take it from the mantel') && JSON.stringify(later('is there a man with a birdcage?')) === '["man with the birdcage"]', later('is there a man with a birdcage?'));
  const sought = writeInput(st, w0, w0, 'is there a boy about?', P({}), [], []);
  check('the writer and the editor know it too', JSON.stringify([sought.mayYetTurnUp, checkInput(st, w0, sought, 'x').mayYetTurnUp]) === '[["boy"],["boy"]]', sought.mayYetTurnUp);
  const lot = go({ outcome: 'He says it is an occupation beginning with L. He laughs at the hat.' }, { line: 'x', press: false, lot: { occupationBegins: 'L', tellingSignIn: 'the boots' } }, w0);
  check('the lot is nobody\'s to speak of', lot.refused.length === 1 && lot.did.outcome === 'He laughs at the hat.', [lot.refused, lot.did.outcome]);
  const nobody = go({}, { line: 'x', press: false, due: show }, w0);
  check('a scene that reads someone aloud must have someone', nobody.refused.length === 1, nobody.refused);
  const read = go({ newPeople: [nurse], outcome: 'Mr Tolley says she is a midwife going home from a long confinement.', told: 'nurse' }, { line: 'x', press: false, due: show }, w0);
  check('and may say what they are at once', read.refused.length === 0 && read.did.outcome.includes('midwife') && !('comesAtTheEndOfThisTurn' in tellInput(st, w0, { line: 'x', press: false, due: show }, [])), read);
  const one = T(read.did, { scenes: ['show'] }), after1 = Y([one]);
  check('they are read from then on', after1.people.nurse.read === 'told');
  check('a scene puts a thing down', after1.things.hand_lamp.at === 'office');
  check('but does not take it out of the player\'s hands', Y([T({ ...read.did, passed: [{ thing: 'hand_lamp', to: 'player' }] }, { scenes: ['show'] })]).things.hand_lamp.at === 'player');
  const two = T({}, { scenes: ['bet'] }), w2 = Y([one, two]);
  check('a scene brings people on, where it says', w2.people.sack_boy.where === 'on the weighing machine' && w2.people.birdcage_man.where === 'on the bench under the platform lamp' && worldView(st, [one, two]).objects.some(o => o.id === 'sack_boy'));
  check('a double of someone still to be read is refused, before or after they are known, and not why', [w0, w2].every(at => { const r = go({ newPeople: [{ ...nurse, name: 'the thin man', truth: 'a gaoler on leave from the jail' }] }, line('x'), at); return r.refused.length === 1 && !/gaol|jail|warder|birdcage/i.test(r.refused[0]) && !r.did.newPeople.length; }));
  const cloth = go({ about: [{ phrase: 'the boy', id: 'sack_boy' }], outcome: 'The boy moves his lips each time anyone goes by on the platform, counting.' }, line('look at the boy'), w2);
  check('what is told of one is not a sign seen of another', !cloth.did.signs.length, cloth.did.signs);
  const lad = go({ newPeople: [{ ...nurse, id: 'lad', name: 'the lad' }], about: [{ phrase: 'the lad', id: 'lad' }], outcome: 'The lad moves his lips each time anyone goes by on the platform, counting.' }, line('look for a lad'), w2);
  check('nor when the other is new', !lad.did.signs.length, lad.did.signs);
  const keep = (facts: Fact[], at = w2, asked = 'x') => settleFacts(st, at, facts, asked).map(f => f.text).join();
  check('a sign told in part is kept as it was told', keep([{ subject: 'sack_boy', text: 'A pheasant feather.' }], w2, 'look at the boy') === 'A pheasant feather.');
  const slip = go({ outcome: 'The stove ticks. "The boy is a poacher," says Tolley.' }, line('x'), w2);
  check('an answer is kept by whatever short name its man goes', slip.refused.length === 1 && slip.did.outcome === 'The stove ticks.' && !keep([{ subject: 'sack_boy', text: 'He is a poacher.' }], w2), slip);
  check('and before he has been brought on', !/poach/.test(JSON.stringify(go({ outcome: 'The boy with the sack is a poacher.' }, line('x'), after1).did)) && !keep([{ subject: 'sack_boy', text: 'He is a poacher.' }, { subject: 'sack_boy', text: 'He is cold.' }], after1));
  const double = go({ newPeople: [{ ...nurse, id: 'thin', name: 'the thin man', truth: 'a gaoler on leave' }], about: [{ phrase: 'the thin man', id: 'thin' }], outcome: 'Mr Tolley nods. The thin man waves his cap.' }, line('x'), w2);
  check('someone turned away is not in what happened either', double.did.outcome === 'Mr Tolley nods.' && !double.did.newPeople.length, double.did);
  check('only what someone is makes them a double, not what they wear', !go({ newPeople: [{ ...nurse, id: 'laundress', name: 'the laundress', truth: 'she has lost a shirt', look: ['a shawl of prison grey', 'hands raw to the wrist'] }] }, line('x'), w2).refused.length);
  const scrub = Y([one, T({ moved: [{ id: 'charwoman', place: 'office', where: 'at the door' }] })]);
  const borrowed = go({ passed: [{ thing: 'hand_lamp', to: 'charwoman' }], moved: [{ id: 'charwoman', place: 'away', where: 'gone' }] }, line('lend her the lamp'), scrub);
  check('what a sign will need is kept before anyone knows of the sign', happen(st, scrub, borrowed).things.hand_lamp.at === 'office', borrowed);
  const hailed = [go({ about: [{ phrase: 'him', id: 'birdcage_man' }] }, line('shout down: you are a prison warder!'), w2), go({ about: [{ phrase: 'him', id: 'birdcage_man' }], reading: { person: 'birdcage_man', verdict: 'right' } }, line('shout down: you are a prison warder!'), w2)];
  check('an answer owed to one person is not taken from a shout to another: the AI is asked who was told', hailed.every(h => h.did.answers.length === 0 && h.refused.length === 1 && h.refused[0].includes('Mr Tolley')), hailed.map(h => [h.did.answers, h.refused]));
  check('a statement after a question is a statement', !isQuestion('May I answer now? He is a warder.') && isQuestion('He is a warder. Is he not?'));
  const pair = go({ about: [{ phrase: 'him', id: 'birdcage_man' }, { phrase: 'the boy', id: 'sack_boy' }], answers: gave('birdcage', 'sack') }, line('a carter and a poacher'), w2);
  check('one line may answer two questions', pair.did.answers.map(a => a.truth).join() === 'birdcage,sack');
  const heard = (words: string) => go({ about: [{ phrase: 'him', id: 'birdcage_man' }], answers: [{ truth: 'birdcage', said: words }] }, line('A carter, and the boy is a poacher.'), w2).did.answers.map(a => a.said).join();
  check('the judge hears only what was said of each, and never words the player did not say', heard('a carter') === 'a carter' && heard('a drover') === heard('') && heard('').includes('poacher'));
  check('a line put as a question answers none', go({ answers: gave('birdcage') }, { line: 'is he a warder?', press: false, asks: true }, w2).did.answers.length === 0);
  const pell = Y([one, two, T({ moved: [{ id: 'charwoman', place: 'office', where: 'at the door' }] })]);
  check('an answer said to someone else is left to the AI to hear or not', go({ about: [{ phrase: 'he', id: 'birdcage_man' }, { phrase: 'Mrs Pell', id: 'charwoman' }] }, line('tell Mrs Pell he is a prison warder'), pell).did.answers.length === 0);
  const alone = go({}, { line: 'x', press: false, due: st.scenes[3] }, pell);
  check('a private scene clears everyone who does not live there', alone.refused.length === 1 && happen(st, pell, { did: alone.did }).people.charwoman.place === 'away' && happen(st, pell, { did: alone.did }).people.charwoman.where === 'in the scullery' && happen(st, pell, { did: alone.did }).people.tolley.place === 'office', alone);
  const late = Y([one, two, T({ minutes: 12 })]);
  const answered = (n: number) => T({}, { verdicts: [{ truth: 'birdcage', right: true }, { truth: 'sack', right: false }].slice(0, n) });
  check('"not all" holds until all are done', dueScene(st, late, 3)?.id === 'late' && dueScene(st, Y([one, two, T({ minutes: 12 }), answered(1)]), 4)?.id === 'late' && dueScene(st, Y([one, two, T({ minutes: 12 }), answered(2)]), 4) === undefined);
  check('two verdicts in a turn both hold', Object.keys(Y([one, two, answered(2)]).flags).filter(f => /_(settled|right)$/.test(f)).sort().join() === 'birdcage_right,birdcage_settled,sack_settled');
  const run = [one, two, T({ minutes: 20 }, { scenes: ['late'] }), answered(1), T({}, { scenes: ['stopped'] })], shut = Y(run);
  check('a closed question is not open, not settled and not in the diary', !shut.flags.sack_settled && go({ answers: gave('sack') }, line('a poacher'), shut).did.answers.length === 0 && !worldView(st, run).diary.clues.some(c => c.name === 'The Boy'));
  check('and its answer is still kept', go({ outcome: 'The boy with the sack was a poacher, says Tolley.' }, line('what was the boy?'), shut).refused.length === 1 && tellInput(st, shut, line('x'), []).people.some(p => p.id === 'sack_boy' && 'neverTold' in p) && !/poach/.test(JSON.stringify(tellInput(st, shut, line('x'), []))));
  check('"any" is enough for the next scene', dueScene(st, shut, shut.turn) === undefined && dueScene(st, shut, shut.turn + 1)?.id === 'train');
  const old = (n: number) => JSON.stringify(tellInput(st, Y([one, two, ...Array.from({ length: n }, () => T({}))]), line('x'), []).established).includes('He pointed out two of them.');
  check('what a set scene said is remembered when its passage is no longer recent', !old(0) && !old(5) && old(6) && old(20));
  const end = worldView(st, [...run, T({}, { scenes: ['train'] })]);
  check('a scene may say what someone is now called', end.persons.some(p => p.name === 'Mr Ames') && !!end.ended, end.persons);
  check('a scene may ask for very little before it', writeInput(st, shut, shut, 'x', P({}), [], [st.scenes[5]]).brief === true && !('brief' in writeInput(st, shut, shut, 'x', P({}), [], [st.scenes[3]])));
  const seen = worldView(st, [one, two, T({ signs: ['feathers'] }, { learned: [{ subject: 'sack_boy', text: 'He is cold.' }] })]).diary.persons.find(p => p.id === 'sack_boy')!;
  check('a sign found is in the diary in its own words', seen.told.some(t => t.text === 'There is a pheasant feather stuck to the wet sacking.') && seen.told.length === 2, seen);
  check('and is not written there twice', keep([{ subject: 'sack_boy', text: 'A pheasant feather is stuck to the sacking.' }, { subject: 'sack_boy', text: 'He is cold.' }], happen(st, w2, go({ signs: ['feathers'] }, line('look at the boy'), w2)), 'look at the boy') === 'He is cold.');
  const hint = (shown: string[], at = w2) => nextHint(st, { ...at, hints: Object.fromEntries(shown.map(h => [h, true as const])) })?.id;
  check('hints not yet shown come first, each ladder in turn', [hint([]), hint(['look']), hint(['look', 'told']), hint(['look', 'told', 'boy'])].join() === 'look,told,boy,always', [hint([]), hint(['look']), hint(['look', 'told']), hint(['look', 'told', 'boy'])]);
  check('when all are shown, the first that holds is given again', hint(['look', 'told', 'boy', 'always']) === 'told');
}

// ── Whole turns through the endpoint ─────────────────────────────────────────
/** `stream`: the first writing comes a few letters at a time; `breaks`: and never ends. */
interface Script { propose: Array<Partial<Proposal> | null>; write?: string[]; stream?: boolean; breaks?: boolean; check?: Array<Partial<Reading>>; judge?: Judgement | null }
type Line = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let script: Script = { propose: [] };
const calls = { propose: 0, together: 0, write: 0, check: 0, judge: 0, refused: [] as string[][], mended: 0, must: [] as string[], shownAtCheck: '', recent: [] as Line[], given: [] as string[] };
const PLAIN = ['Mr Tolley scratched his chin. "Could be," he said.', 'The stove ticked as it cooled.', '"I had an aunt with a parrot," said Mr Tolley.', 'I wiped the glass with my cuff.', 'He offered me half of a pork pie.', 'Someone laughed out there, once.'];
let plain = 0;
async function passage(first: boolean, onText?: (delta: string) => void): Promise<string> {
  const text = script.write?.shift() ?? PLAIN[plain++ % PLAIN.length];
  if (script.stream && onText) for (let i = 0; i < text.length; i += 7) { onText(text.slice(i, i + 7)); await new Promise(r => setTimeout(r)); }
  return script.breaks && first ? '' : text;
}
const ai: WorldAi = {
  async tell(input, _signal, decided, onText) {
    calls.given.push(JSON.stringify(input)); calls.propose++; calls.refused.push(input.yourLastTryWasRefused ?? []);
    const p = script.propose.shift();
    if (p === null || !decided(P(p ?? {}))) return '';
    calls.together++; calls.recent = input.recent;
    return passage(true, onText);
  },
  async write(input, _signal, again, onText) {
    calls.given.push(JSON.stringify(input)); calls.write++; if (again) calls.mended++; calls.must = input.must ?? []; calls.recent = input.recent;
    return passage(!again && !calls.together, onText);
  },
  async check(input) { calls.given.push(JSON.stringify(input)); calls.check++; await new Promise(r => setTimeout(r, 20)); calls.shownAtCheck = streamed; return { problems: [], learned: [], ...script.check?.shift() }; },
  async judge() { calls.judge++; return script.judge ?? null; },
};
/** What has reached the client of the turn in hand. */
let streamed = '';
async function post(store: InvestigationStore, body: object, s: Script = { propose: [] }) {
  script = s; Object.assign(calls, { propose: 0, together: 0, write: 0, check: 0, judge: 0, refused: [], mended: 0, must: [], shownAtCheck: '', given: [] }); streamed = '';
  const res = await handleTurn(new Request('http://localhost/api/turn', { method: 'POST', body: JSON.stringify(body) }), {
    store, loadStory: () => null, world: { load, ai }, ai: { select: async () => { throw new Error('the older engine was asked'); }, narrate: () => { throw new Error('the older engine was asked'); } },
  });
  let raw = '';
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
    raw += chunk;
    streamed = raw.split('\n').slice(0, -1).map(l => JSON.parse(l) as Line).filter(l => l.kind === 'text').map(l => l.delta).join('');
  }
  const lines: Line[] = raw.split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { status: res.status, lines, done: lines.find(l => l.kind === 'done'), turn: lines.find(l => l.kind === 'turn') };
}
{
  const quiet = console.info; console.info = () => {}; // the pipeline logs what it caught; these are planted
  const store = memoryStore();
  const start = await post(store, { start: { storyId: 'night_halt', name: 'QA' } });
  const id = start.turn!.investigationId as string;
  const say = (text: string, s?: Script) => post(store, { investigationId: id, text }, s);
  const log = async () => (await store.load(id))!.events;
  check('a start shows the opening as written, with no AI call', start.done!.feed[0].text === story.start.opening.join('\n\n') && calls.propose + calls.write === 0 && start.done!.feed[0].act.name === 'The Last Down Train');
  check('the sidebar names who is here and who can be seen', start.done!.view.persons.map((p: Line) => p.name).join() === 'Mr Tolley' && start.done!.view.objects.map((o: Line) => o.name).join() === 'the telegraph instrument', start.done!.view.objects);

  const refusedOnce = await say('look for a woman', { propose: [{ about: [{ phrase: 'a woman', id: 'woman' }] }, { newPeople: [nurse], about: [{ phrase: 'a woman', id: 'nurse' }], outcome: 'A woman stands by the weighing machine.' }] });
  check('a refused proposal is asked for once more, with the reason', calls.propose === 2 && calls.refused[1][0]?.includes('"a woman"'), calls.refused);
  check('one row a turn', (await log()).length === 2 && refusedOnce.done!.feed.map((f: Line) => f.kind).join() === 'player,prose');
  check('someone play brought in is neither listed nor underlined, for she leads nowhere', !refusedOnce.done!.view.objects.some((o: Line) => o.id === 'nurse') && !refusedOnce.done!.feed.some((f: Line) => f.marks?.some((m: Line) => m.name === nurse.name)));
  check('but she is there to be looked at', tellInput(story, fold(story, (await log()).map(e => e.payload as unknown as WorldEvent)), line('look at her'), []).people.some(p => p.id === 'nurse'));

  const mended = await say('talk to Tolley', { propose: [{}], write: ['The woman in the long blue cloak had gone. Mr Tolley told me about his knee.'], check: [{
    problems: [{ kind: 'contradiction', quote: 'The woman in the long blue cloak had gone', why: 'She is by the weighing machine.' }, { kind: 'repeat', quote: 'his knee', why: 'Again.' }],
    learned: [{ subject: 'Mr Tolley', text: 'His knee foretells snow.' }, { subject: 'nurse', text: 'The woman in the cloak has gone.' }],
  }] });
  const facts = async () => fold(story, (await log()).map(e => e.payload as unknown as WorldEvent)).facts;
  check('the passage is read before the editor has done with it, and is not written again', calls.mended === 0 && calls.shownAtCheck === mended.done!.narrated.text && calls.shownAtCheck.includes('had gone'), calls);
  check('a slip the player has read is not established', !(await facts()).some(f => /has gone/.test(f.text)), await facts());
  check('what the passage added holds from then on', fold(story, (await log()).map(e => e.payload as unknown as WorldEvent)).facts.some(f => f.subject === 'tolley' && f.text.includes('snow')));
  await say('and then?', { propose: [{}] });
  check('whoever writes next is told of the slip, and of nothing that does not matter to them', JSON.stringify(calls.recent.map(r => r.wrongInThisPassage).filter(Boolean)) === JSON.stringify([['"The woman in the long blue cloak had gone": She is by the weighing machine.']]), calls.recent);

  const THREE = ['Mr Tolley put his boots up on the fender.', 'Rain had begun on the glass, very lightly.', 'He found a biscuit in his waistcoat and halved it.'];
  const flow = await say('sit with him', { propose: [{}], stream: true, write: [THREE.join('\n\n')] });
  check('a passage is shown a paragraph at a time, after the turn line', flow.lines.map(l => l.kind).join() === 'turn,text,text,text,done' && flow.lines[1].delta === THREE[0], flow.lines.map(l => l.delta ?? l.kind));
  check('and what was shown is what is recorded', flow.lines.filter(l => l.kind === 'text').map(l => l.delta).join('') === flow.done!.narrated.text && flow.done!.feed[1].text === THREE.join('\n\n'));
  const slip = await say('what of him', { propose: [{ about: [{ phrase: 'him', id: 'birdcage_man' }] }], stream: true, write: ['Mr Tolley sucked his teeth a while.\n\n"A prison man," he said. The kettle lid jumped.\n\nHe moved it off the heat.'] });
  check('an answer let slip further on is cut out before it is shown', !/prison/.test(JSON.stringify(slip.lines)) && slip.done!.narrated.text === 'Mr Tolley sucked his teeth a while.\n\nThe kettle lid jumped.\n\nHe moved it off the heat.' && calls.mended === 0 && slip.lines.filter(l => l.kind === 'text').map(l => l.delta).join('') === slip.done!.narrated.text, slip.lines);
  const later = await say('go on', { propose: [{}], stream: true, write: ['"That one was in a prison," said Mr Tolley.\n\nHe meant the birdcage man, and winked.', 'Mr Tolley only winked at me.'] });
  check('nor is it shown when only the next words say whose it is', !/prison/.test(JSON.stringify(later.lines)) && calls.mended === 1, later.lines);
  const broken = await say('and so to bed', { propose: [{}], stream: true, breaks: true, write: ['He yawned until his jaw cracked.\n\nThe lamp', 'He yawned until his jaw cracked.\n\nThe lamp burned lower.'] });
  check('a passage that breaks off is finished', calls.mended === 1 && broken.done!.narrated.text.endsWith('burned lower.') && broken.lines[1].delta === 'He yawned until his jaw cracked.', broken.lines);

  const leaky = await say('what is he', { propose: [{ about: [{ phrase: 'he', id: 'birdcage_man' }] }], write: ['Mr Tolley leaned in. "A prison man," he said. He sat back.', 'Mr Tolley leaned over. "A gaol man," he said. He sat down again.'] });
  check('an answer the writer lets slip twice is cut out', leaky.done!.narrated.text === 'Mr Tolley leaned over. He sat down again.', leaky.done!.narrated.text);

  const before = (await log()).length;
  const dead = await say('hello', { propose: [null] });
  check('with no AI the turn is refused and nothing is recorded', dead.status === 503 && (await log()).length === before);
  const quietErr = console.error, quietWarn = console.warn; console.error = console.warn = () => {};
  const mute = await say('He keeps birds', { propose: [{ outcome: 'She says he keeps birds.', answers: gave('birdcage'), happens: 'A bucket goes over outside.' }], judge: null });
  console.error = quietErr; console.warn = quietWarn;
  check('an answer the judge cannot rule on costs nobody anything', mute.status === 200 && calls.must[0].includes(story.truths[0].question));
  const vague = await say('I think I know what he is', { propose: [{ answers: gave('birdcage'), happens: 'The hatch rattles.' }], judge: 'unanswered' });
  check('an answer that is none commits nothing, and is asked for', vague.status === 200 && calls.judge === 1 && calls.must[0].includes(story.truths[0].question) && !fold(story, (await log()).map(e => e.payload as unknown as WorldEvent)).flags.birdcage_settled);
  const idle = await post(store, { investigationId: id, tick: true }, { propose: [{ happens: 'The woman knocks at the hatch.' }] });
  check('left alone, something happens, and no player line is shown', idle.done!.feed.map((f: Line) => f.kind).join() === 'prose' && !idle.done!.view.ended);
  await say('I think he is a parson', { propose: [{ answers: gave('birdcage_man'), minutes: 20 }], judge: 'wrong' });
  check('an answer is judged apart, and its verdict must be told', calls.must[0] === story.truths[0].wrong[0], calls.must);
  const w = worldView(story, (await log()).map(e => e.payload as unknown as WorldEvent));
  check('and is written in the diary', w.diary.clues.map(c => c.summary).join() === story.truths[0].diary.wrong, w.diary.clues);
  check('a scene the clock brings plays the same turn', worldFeed(story, (await log()).map(e => e.payload as unknown as WorldEvent)).some(f => f.kind === 'world' && f.text.includes('signal arm')));
  const fresh2 = (await post(store, { start: { storyId: 'night_halt', name: 'hints' } })).turn!.investigationId;
  const rungs = [await post(store, { investigationId: fresh2, hint: true }), await post(store, { investigationId: fresh2, hint: true })].map(r => r.done!.feed[0].text);
  check('asking again gives the next hint', rungs[0].includes('hardly looked') && rungs[1].includes('had a lamp'), rungs);
  const hint = await post(store, { investigationId: id, hint: true });
  check('a hint costs no turn and no AI', hint.done!.feed[0].kind === 'hint' && calls.propose === 0 && hint.done!.feed[0].text === story.hints[2].text);

  const [a, b] = await Promise.all([say('one', { propose: [{}, {}] }), say('two')]);
  check('of two turns at once, one is recorded and the other refused', [a, b].filter(r => r.done).length === 1 && [a, b].filter(r => r.lines.some(l => l.kind === 'error')).length === 1, [a.lines, b.lines]);
  const ended = a.done ? a : b;
  check('the ending plays a turn after the verdict, as written', ended.done!.view.ended?.name === 'Away North' && ended.done!.feed.map((f: Line) => f.kind).join() === 'player,prose,notice,prose,ending', ended.done!.feed);
  check('after it, no more turns', (await say('hello')).status === 410);
  const resumed = await post(store, { investigationId: id, resume: true });
  check('a resume shows exactly the same feed', JSON.stringify(resumed.lines[0].feed.map(({ back: _, ...f }: Line) => f)) === JSON.stringify(worldFeed(story, (await log()).map(e => e.payload as unknown as WorldEvent))));
  check('every row reads back from the store as it was written', (await log()).every(e => WorldEvent.safeParse(e.payload).success));
  console.info = quiet;
}

{
  const silent = worldFeed(story, [{ kind: 'WorldStarted', story: 'night_halt' }, T({}, { passage: '', scenes: ['signal'] })]);
  check('a passage cut to nothing leaves no empty paragraph', silent.every(f => !('text' in f) || f.text !== ''), silent);
}

// ── Going back ───────────────────────────────────────────────────────────────
{
  const quiet = console.info; console.info = () => {};
  const store = memoryStore(), id = (await post(store, { start: { storyId: 'night_halt', name: 'back' } })).turn!.investigationId as string;
  const say = (text: string, s: Script) => post(store, { investigationId: id, text }, s);
  await say('sit down', { propose: [{}] });
  const to = (await store.load(id))!.events.at(-1)!.seq;
  await say('ask about the pelican', { propose: [{ newPeople: [nurse], about: [{ phrase: 'a woman', id: 'nurse' }], outcome: 'A woman laughs at the pelican.' }], write: ['A woman laughed at the pelican.'] });
  const wentBack = (await store.load(id))!.rows.length;
  await store.append(id, [{ seq: wentBack, turn: 0, payload: { kind: 'WentBack', to } }]);
  // Refused once, and then an answer to judge, so every writer is asked: tell, write and check.
  const next = await say('listen', { propose: [{ about: [{ phrase: 'the sailor', id: 'sailor' }] }, { answers: gave('birdcage'), happens: 'The hatch rattles.' }], judge: 'unanswered' });
  const inv = (await store.load(id))!;
  check('a turn after going back is written after the whole log', next.status === 200 && inv.rows.map(e => e.seq).join() === [...inv.rows.keys()].join() && inv.events.map(e => e.seq).join() === [0, 1, wentBack + 1].join(), [next.status, inv.events.map(e => e.seq)]);
  check('and no AI is told of what was left', calls.given.length === 4 && !/pelican|basket/.test(calls.given.join()), calls.given.length);

  // The same through the endpoint, past a verdict and past the ending.
  const go = (to: number, from = store) => post(from, { investigationId: id, goTo: to });
  const whole = async () => (await post(store, { investigationId: id, resume: true })).lines[0];
  const rows = async () => (await store.load(id))!.rows.length;
  const before = await whole();
  const ruled = await say('He is a parson', { propose: [{ answers: gave('birdcage'), minutes: 20 }], judge: 'wrong' });
  const over = await say('wait', { propose: [{}] });
  check('the story has ended', !!over.done!.view.ended && (await say('hello', { propose: [] })).status === 410);
  const after = await whole(), tip = (await store.load(id))!.events.at(-1)!.seq;
  const back = (r: Line, text: string) => r.feed.find((f: Line) => f.kind === 'player' && f.text === text)?.back as number;
  check('a player line says where going back to it leads, the same in its turn and in a resume', back(over.done!, 'wait') === tip - 1 && back(after, 'wait') === tip - 1 && back(after, 'He is a parson') === back(ruled.done!, 'He is a parson'));
  const undone = await go(tip - 1);
  check('the ending can be gone back from', undone.status === 200 && undone.lines[0].kind === 'resume' && undone.lines[0].view.ended === null && calls.propose + calls.write + calls.check === 0);
  const gone = await go(back(after, 'He is a parson'));
  check('and so can a verdict: the feed and the diary are those of that moment', JSON.stringify(gone.lines[0].feed) === JSON.stringify(before.feed) && JSON.stringify(gone.lines[0].view) === JSON.stringify(before.view) && before.view.diary.clues.length === 0);
  check('what was left is listed by its clock and last line', JSON.stringify(gone.lines[0].left[0]) === JSON.stringify({ to: tip, clock: after.view.clock, line: 'wait' }), gone.lines[0].left);
  const grown = await rows(), twice = await go(back(after, 'He is a parson'));
  check('pressed twice, it moves once', JSON.stringify(twice.lines) === JSON.stringify(gone.lines) && (await rows()) === grown);
  const again = await say('He was a warder', { propose: [{ answers: gave('birdcage'), happens: 'The hatch rattles.' }], judge: 'right' });
  check('the question can be answered again', again.done!.view.diary.clues[0]?.summary === story.truths[0].diary.right, again.done!.view.diary.clues);
  const returned = await go(tip);
  check('returning brings back exactly what was left', JSON.stringify(returned.lines[0].feed) === JSON.stringify(after.feed) && !!returned.lines[0].view.ended && returned.lines[0].left[0].line === 'He was a warder');
  const still = await rows(), quietErr = console.error; console.error = () => {};
  const refused = [await go(99_999), await go(wentBack), await post(store, { investigationId: 'nobody', goTo: 0 }), await go(1, { ...store, append: async (i, r) => { throw new SeqConflict(i, r[0].seq); } })].map(r => r.status);
  console.error = quietErr;
  check('a moment that is not one is refused, as is a lost race, and nothing is recorded', refused.join() === '400,400,404,409' && (await rows()) === still, refused);
  console.info = quiet;
}

// ── The decision and the passage in one reply ────────────────────────────────
{
  const quiet = console.info; console.info = () => {};
  const store = memoryStore(), id = (await post(store, { start: { storyId: 'night_halt', name: 'one reply' } })).turn!.investigationId as string;
  const say = (text: string, s: Script) => post(store, { investigationId: id, text }, s);
  const sent = (r: { lines: Line[] }) => r.lines.filter(l => l.kind === 'text').map(l => l.delta).join('');
  const bring: Partial<Proposal> = { newPeople: [nurse], about: [{ phrase: 'a woman', id: 'nurse' }], outcome: 'A woman stands by the weighing machine.' };
  const plainly = await say('look about', { propose: [bring], stream: true, write: ['The hatch stuck, and then gave.\n\nA woman stood by the weighing machine.'] });
  check('a plain turn takes one call before it is read', calls.propose === 1 && calls.together === 1 && calls.write === 0 && sent(plainly) === plainly.done!.narrated.text);
  const about = [{ phrase: 'her', id: 'nurse' }], outcome = 'She shifts her basket.';
  const spilt = await say('watch her', { propose: [{ about, outcome }], stream: true, write: ['She was a midwife going home from a long confinement.\n\nShe shifted her basket.', 'She shifted her basket to the other arm.'] });
  check('what only the decision knew is not shown, and the passage is written by one who does not know it', !/midwife/.test(JSON.stringify(spilt.lines)) && calls.write === 1 && calls.mended === 0 && sent(spilt) === 'She shifted her basket to the other arm.', spilt.lines);
  const later = await say('go on watching', { propose: [{ about, outcome }], stream: true, write: ['The rain came on harder.\n\nShe was a midwife going home from a long confinement.\n\nShe sniffed.', 'The rain came on harder.\n\nShe looked up at it, and sniffed.'] });
  check('nor when it comes after something harmless', !/midwife/.test(JSON.stringify(later.lines)) && later.done!.narrated.text.endsWith('and sniffed.') && sent(later) === later.done!.narrated.text, later.lines);
  const sign = await say('look at the man', { propose: [{ about: [{ phrase: 'the man', id: 'birdcage_man' }], outcome: 'He looks at his knees.', happens: 'The hatch rattles.' }], write: [story.truths[0].signs.find(g => !g.needs)!.text, 'He was looking at his own knees.'] });
  check('a sign the decision does not list is not told', sign.done!.narrated.text === 'He was looking at his own knees.' && calls.write === 1, [sign.lines, calls]);
  const cut = await say('and now', { propose: [{ happens: 'He coughs.' }], stream: true, breaks: true, write: ['He', 'He coughed twice into his glove.'] });
  check('one that breaks off before it is read is written apart', calls.write === 1 && calls.mended === 0 && cut.done!.narrated.text === 'He coughed twice into his glove.', cut.lines);
  await say('He is a parson', { propose: [{ about: [{ phrase: 'he', id: 'birdcage_man' }], answers: gave('birdcage'), happens: 'The hatch rattles.' }], judge: 'wrong' });
  check('an answer is judged before a word is written', calls.together === 0 && calls.judge === 1 && calls.write === 1);
  console.info = quiet;

  // The reply as it comes off the wire, a few letters at a time.
  const reply = JSON.stringify({ outcome: 'He says "the passage": it is shut.', about: [], minutes: 2, passage: '"Shut," he said.\n\nIt was.' });
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < reply.length; i += 9) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: reply.slice(i, i + 9) }] } }] })}\r\n\r\n`)); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
  const live = worldGemini({ selectModel: 'x', narrateModel: 'x', judgeModel: 'x', worldModel: 'x' }, 'none'), order: string[] = [];
  const w0 = initialWorld(story), input = tellInput(story, w0, line('x'), []);
  const whole = await live.tell(input, AbortSignal.timeout(5_000), d => { order.push(`${d.outcome} ${d.minutes} ${d.moved.length}`); return true; }, t => order.push(t));
  check('the decision is read before the first word of the passage', order[0] === 'He says "the passage": it is shut. 2 0' && order.slice(1).join('') === whole && whole === '"Shut," he said.\n\nIt was.', [order, whole]);
  let words = 0;
  const stopped = await live.tell(input, AbortSignal.timeout(5_000), () => false, () => { words++; });
  check('and a decision that will not do stops the reply there', stopped === '' && words === 0);
  globalThis.fetch = real;
}

// ── A model that stalls ──────────────────────────────────────────────────────
{
  const after = (ms: number, value: string | null) => new Promise<string>((ok, no) => setTimeout(() => (value === null ? no(new Error('unusable')) : ok(value)), ms));
  const run = async (tries: Array<[number, string | null]>) => { let n = 0; const got = await soonest(() => after(...tries[n++]), 30); return `${got} after ${n}`; };
  check('a call that answers in time is asked once', await run([[5, 'one']]) === 'one after 1');
  check('one that stalls is asked again, and the first to answer is taken', await run([[400, 'one'], [5, 'two']]) === 'two after 2' && await run([[60, 'one'], [400, 'two']]) === 'one after 2');
  check('one that fails is asked again at once', await run([[1, null], [1, 'two']]) === 'two after 2');
  let tries = 0, late = true;
  const led = await soonest(async (stop, lead) => {
    if (++tries === 1) { lead(); await after(60, 'x'); if (stop.aborted) throw new Error('stopped'); return 'one'; }
    late = lead(); return 'two';
  }, 10);
  check('a try that has begun to show is not overtaken', led === 'one' && tries === 1 && late, [led, tries]);
  tries = 0;
  check('and if it breaks off, no other follows it', await soonest(async (_stop, lead) => { tries++; lead(); throw new Error('broke off'); }, 10) === null && tries === 1);
  const bare = Proposal.parse({ outcome: 'Mr Tolley nods.', about: [], minutes: 1 });
  check('a decision may leave out what holds nothing', !accept(story, initialWorld(story), line('nod to Tolley'), bare).refused.length && bare.moved.length === 0 && bare.happens === null);
  check('and two failures are none', await run([[1, null], [1, null]]) === 'null after 2');
}

console.log(`\nqa:world: ${fails ? `${fails} FAIL` : 'all pass'}`);
process.exit(fails ? 1 : 0);
