/**
 * scripts/qa-gate.ts — self-test of the invention gate against a real toy turn.
 * Known inventions must be caught; the authored beats, the Story's lexicon and
 * the narrator's own name must pass. Run: npx tsx scripts/qa-gate.ts
 */
import { join } from 'node:path';
import { Story } from '../packages/schema';
import { loadStoryDir } from '../packages/schema/load';
import { buildNarrationContext, initialState, resolveTurn, tick } from '../packages/engine';
import { fixedRng } from '../packages/engine/rng';
import { canonObservations, gateNarration, ParagraphStream, paragraphed, withoutHandling, withoutShown, withQuestion } from '../packages/ai/gate';
import { plainProse, proseSoFar } from '../packages/ai/gemini';

const raw = loadStoryDir(join('packages', 'schema', 'fixtures', 'toy')) as Record<string, unknown>;
raw.narrator = { name: 'Inspector Marsh', aliases: ['the inspector'], voice: ['first person, past tense'] };
raw.lexicon = ['Kent'];
const story = Story.parse(raw);

let fails = 0;
const check = (c: boolean, l: string, d?: string) => { console.log(`[${c ? 'PASS' : 'FAIL'}] ${l}${!c && d ? ` — ${d}` : ''}`); if (!c) fails++; };

const s0 = initialState(story, 1);
const r = resolveTurn(story, s0, { text: 'ask about the key', selection: { kind: 'intent', verb: 'ask', person: 'housekeeper', topic: 'key_in_clock' } }, fixedRng([0]));
const ctx = buildNarrationContext(story, r.state, r.events, 'full');
const verdict = (prose: string, obs: { key: string; subject: string; text: string }[] = []) => gateNarration(ctx, { prose, observations: obs });

check(verdict('The housekeeper said the master kept the study key inside the long-case clock. I thanked her and turned to the clock.').ok, 'authored facts and context names pass');
check(verdict('Marsh is my name, and I was born in Kent.').ok, 'narrator name and lexicon pass');
// A person's id is often their real name. An event naming them by id must not license the name.
{
  const idCtx = { ...ctx, events: [...ctx.events, { kind: 'Spoke' as const, person: 'tarrow' }] };
  const v = gateNarration(idCtx, { prose: 'She glanced at Tarrow and said nothing more.', observations: [] });
  check(!v.ok && v.inventions.some(i => i.token === 'Tarrow'), 'a name known only as an event id is caught', JSON.stringify(v.inventions));
  const typed = { ...idCtx, events: [...idCtx.events, { kind: 'TurnReceived' as const, text: 'ask about Tarrow' }] };
  check(gateNarration(typed, { prose: 'She glanced at Tarrow and said nothing more.', observations: [] }).ok, 'a name the player typed is theirs to hear');
  // A name opening a sentence or a quotation is skipped by the proper-noun scan; the unintroduced list catches it there too.
  const opener = gateNarration(idCtx, { prose: '"Tarrow," she says. Tarrow shrugs.', observations: [] }, ['Tarrow']);
  check(!opener.ok && opener.inventions.some(i => i.token === 'Tarrow'), 'an unintroduced name is caught at the start of a sentence or quotation', JSON.stringify(opener.inventions));
  check(gateNarration(typed, { prose: '"Tarrow," she says.', observations: [] }, ['Tarrow']).ok, 'unless the player typed it');
}
// Names are matched whole: a context word that merely contains one does not license it.
{
  const opened = { ...ctx, observations: [{ key: 'drawer', subject: 'hall', text: 'A drawer stands opened.' }] };
  check(!gateNarration(opened, { prose: 'I nodded to Ned and waited.', observations: [] }).ok, 'a name is matched whole: "Ned" is not earned by "opened"');
  const keepers = { ...ctx, beats: [...ctx.beats, "A sign reads The Keepers' Lodge."] };
  check(gateNarration(keepers, { prose: "I made for the Keeper's Lodge.", observations: [] }).ok, 'a name differing from the context\'s by a plural or possessive s passes');
}
// MoveBlocked names its exit by id on the room the turn began in; after an act change it is not looked up in the new one.
{
  const blocked = buildNarrationContext(story, s0, [{ kind: 'MoveBlocked', exit: 'garden_door', reason: 'locked', lock: null }], 'full');
  const moved = buildNarrationContext(story, s0, [{ kind: 'MoveBlocked', exit: 'garden_door', reason: 'locked', lock: null }, { kind: 'ActEntered', act: 1 }], 'full');
  check(blocked.mentions.includes('the garden door') && !moved.mentions.includes('the garden door'),
    'a blocked way is named, unless an act change moved the player in the same turn', JSON.stringify([blocked.mentions, moved.mentions]));
}
check(!verdict('"Mr Pemberton will be furious," she said.').ok, 'a borrowed name is caught', JSON.stringify(verdict('"Mr Pemberton will be furious," she said.')));
check(!verdict('It had rained for nine days and the clock said 4 o\'clock.').ok, 'numeric specifics are caught');
check(verdict('She said it twice, and I believed both times.').ok, 'small counts pass');
check(!verdict('Fine.', [{ key: 'clock_maker', subject: 'hall_clock', text: 'A brass plate reads Thwaites of Clerkenwell.' }]).ok, 'an invention inside an Observation is caught');
check(verdict('Fine.', [{ key: 'clock_grain', subject: 'hall_clock', text: 'The walnut is worn pale where hands have rested.' }]).ok, 'flavour without names passes');

// A Tick's Events carry the engine's own numbers (the draw, the minutes); they license nothing.
{
  const t = tick(story, s0, 15, fixedRng([0.7312958]));
  const tctx = buildNarrationContext(story, t.state, t.events, 'compact');
  const v = gateNarration(tctx, { prose: 'The carrier said 29 barrels came in, at 12 past the hour, some 15 minutes ago.', observations: [] });
  check(['29', '12', '15'].every(n => v.inventions.some(i => i.token === n)), 'numbers are not licensed by a Tick\'s draw or minutes', JSON.stringify(v.inventions));
  const part = gateNarration({ ...tctx, beats: ['The ledger shows 1290 sacks.'] }, { prose: 'The ledger shows 1290 sacks; 29 were spoiled.', observations: [] });
  check(part.inventions.length === 1 && part.inventions[0].token === '29', 'a number is matched whole, not as part of a longer one', JSON.stringify(part.inventions));
}

// Name shapes and number words (ported from PR 59; review finding M7).
{
  const caught = (prose: string, c = ctx) => gateNarration(c, { prose, observations: [] }).inventions.map(i => i.token).join();
  const same = (prose: string, want: string, label: string, c = ctx) => check(caught(prose, c) === want, label, JSON.stringify([caught(prose, c), want]));
  same('You find Mr. Lestrade waiting, and Dr. Abberline.', 'Lestrade,Abberline', 'a title\'s full stop does not hide the name after it');
  same('It was signed J. Lestrade, and below it MR. Abberline.', 'Lestrade,Abberline', 'nor does an initial\'s, nor a title in capitals');
  same('"Nor could I. Patience was never his virtue," she said.', '', 'the pronoun "I." ends a sentence; it is not an initial');
  same('The constable, McCarthy, nodded to Bo and to Élise Müller.', 'McCarthy,Bo,Élise,Müller', 'inner capitals, two letters and accents are all names');
  same('A card on the mat reads LESTRADE.', 'LESTRADE', 'a name in capitals is caught');
  same('"Go," Pemberton said. "Who is it?" Abberline asked. “Stop—” Kelly cried.', 'Pemberton,Abberline,Kelly', 'a name saying who spoke is caught, however the speech ended');
  same('"Who is it?" Nobody answered. "Is it late?" Outside, rain fell. “But I—”\n\nSilence settled.', '', 'an ordinary word opening the sentence after speech passes');
  same('She said, "Do come in," and then, "It is NOT here. Don\'t ask," and, "Yes, we know."', '', 'ordinary words opening a quotation, or shouted, pass');
  same('A portrait of George III hangs there.', '', 'a Roman numeral is not a name', { ...ctx, lexicon: [...ctx.lexicon, 'George'] });

  same('Some fourteen casks, sixty gallons, a dozen men, the ninth of the month.', 'fourteen,sixty,dozen,ninth', 'teens, tens, a dozen and ordinals are numbers');
  same('She called on the 31st and paid 3s 4d.', '31,3,4', 'a number with letters attached is still a number');

  check(ctx.clock.minutes === 1235, 'the turn above is at 20:35', String(ctx.clock.minutes));
  same('It was gone eight, then thirty-five minutes past eight, and twenty-five to nine by the hall clock.', '', 'the clock\'s time may be told in words');
  same('It was gone ten when she came.', 'ten', 'an hour other than the clock\'s is an invention');
  same('She had nine keys, spoke to eight men, and paid five shillings.', 'nine,eight,five', 'the clock\'s numbers are a time, never a count');
  const waited = { ...ctx, events: [...ctx.events, { kind: 'ClockAdvanced' as const, minutes: 15 }] };
  same('Fifteen minutes crawl by.', '', 'the minutes a turn took may be said', waited);
  same('She had fifteen keys.', 'fifteen', '…but not as a count', waited);
  same('She came fifteen minutes ago.', 'fifteen', '…nor as how long ago something was', waited);

  same('I looked at nine keys on the table, and after eight men I gave nine to her.', 'nine,eight', 'a preposition alone does not make a number a time');
  same('She came at nine in the evening, or at 8:35; it struck eight as I rose, and by then it was five and twenty past.', 'five,twenty', 'a time may be followed by the words that follow a time');
  same('The clock said thirty past eight.', 'thirty', 'a part of the clock\'s number is not the number');
  const after = (minutes: number) => ({ ...ctx, events: [{ kind: 'ClockAdvanced' as const, minutes }] });
  same('I waited five hours.', 'five', 'five minutes do not license five hours', after(5));
  same('I waited five minutes.', 'five', 'nor twenty-five minutes five', after(25));
  same('I waited twenty-five minutes.', '', '…only twenty-five', after(25));
  same('I waited three hours, or 180 minutes.', '', 'whole hours may be said as hours', after(180));
  same('I waited three minutes.', 'three', '…and not as minutes', after(180));

  const obs = (text: string) => canonObservations(ctx, [{ key: 'k', subject: 'hall_clock', text }]).length;
  check(obs('Thwaites made the case.') === 0 && obs('The walnut is worn pale.') === 1,
    'an Observation opening with a word that could be a name is not made canon; the prose stands');
}

check(!verdict('It had been ten days since the light failed.').ok, 'a spelled number is matched whole: "ten" is not earned by a context word that contains it',
  JSON.stringify(verdict('It had been ten days since the light failed.')));

// A line shown word for word after the prose must not be told twice (seen live: the lamplighter).
{
  const LAMP = 'Across the street the lamplighter came along the far pavement with his pole, and the gas went up one lamp at a time.';
  const prose = 'I reached for the monograph upon the shelf. As I turned the leaves, across the street the lamplighter came along the far pavement with his pole, and the gas went up one lamp at a time.\n\n"Well?" said Holmes.';
  const out = withoutShown(prose, [LAMP]);
  check(out === 'I reached for the monograph upon the shelf.\n\n"Well?" said Holmes.', 'a sentence restating a shown line is dropped, the paragraphs kept', JSON.stringify(out));
  check(withoutShown('The lamps were lit across the street.', [LAMP]) === 'The lamps were lit across the street.', 'a short shared phrase is not an echo');
  check(withoutShown(LAMP, [LAMP]) === '', 'prose that is nothing but the echo goes: the shown line says it');
  // Played live in Act 0: the narrator told Holmes's whole verdict, and the scene then told it again.
  const VERDICT = ['I gave Holmes my reading of the clergyman.', 'Holmes looked at me for so long that I began to fear some fresh error. "Greasepaint at the hairline, not quite wiped away," he said at last, "and a part in a paper wrapper, got by heart on a street corner. An actor, and you had him before I said a word."', 'He sat down rather heavily in his chair. "I begin to think I shall have to find another occupation."'];
  const twice = 'I gave Holmes my reading of the clergyman, and he looked at me for so long that I began to fear some fresh error. “Greasepaint at the hairline, not quite wiped away,” he said at last, “and a part in a paper wrapper, got by heart on a street corner. An actor, and you had him before I said a word.”\n\nHe sat down rather heavily in his chair, adding, “I begin to think I shall have to find another occupation.”';
  check(withoutShown(twice, VERDICT) === '', 'a scene told whole before it is shown is not told twice', JSON.stringify(withoutShown(twice, VERDICT)));
  const gas = ['Across the street the lamplighter came along the far pavement with his pole, and the gas went up one lamp at a time.'];
  const woven = 'I lifted the glass. The evening wore on while I watched, and the lamplighter came along the far pavement with his pole, touching the gas into flame one lamp at a time.';
  check(withoutShown(woven, gas) === 'I lifted the glass.', 'a long run copied into a longer sentence is an echo too', JSON.stringify(withoutShown(woven, gas)));
  check(withoutShown(prose, []) === prose, 'no shown lines, no change');
  const L = 'The lamplighter came along the far pavement with his pole.';
  const mr = withoutShown('Mr. Kemp watched the street from the step. Mr. Kemp saw the lamplighter came along the far pavement with his pole.', [L]);
  check(mr === 'Mr. Kemp watched the street from the step.', 'an abbreviation is not a sentence end: no stray "Mr." is left', JSON.stringify(mr));
  const q = withoutShown('"I saw him. The lamplighter came along the far pavement with his pole," she said. Holmes nodded.', [L]);
  check(q === 'Holmes nodded.', 'a quotation and its attribution go together, never leaving a quote unclosed', JSON.stringify(q));
  const it = withoutShown('I rose. *The lamplighter came along the far pavement with his pole.* Holmes took the letter from the drawer.', [L]);
  check(it === 'I rose. Holmes took the letter from the drawer.', 'an italic sentence end is a sentence end', JSON.stringify(it));
  const stock = 'On the other side of the room Holmes produced the letter from the drawer and laid it open.';
  check(withoutShown(stock, ['On the other side of the road a dog barked twice.']) === stock, 'a stock phrase shared with a shown line is not an echo: it covers too little of the sentence');
  const voiced = '"The lamp was lit at nine and not a minute after," said the housekeeper.';
  check(withoutShown(voiced, ['She had said the lamp was lit at nine and not a minute after, and I believed her.'], ['The lamp was lit at nine and not a minute after.']) === voiced,
    'a line the narrator was given to say (a beat, a Fact\'s voice) is not an echo, even when a thought repeats it');
  const spaced = 'One line.\nAnother line.';
  check(withoutShown(spaced, [L]) === spaced, 'nothing echoes: the prose is returned exactly, spacing and all');
}

// ── Looking moves nothing ────────────────────────────────────────────────────
// Sentences the live narrator wrote over an examined thing (Act 0's opera glass).
{
  const DESC = "Holmes's opera glass: a small French glass with good lenses, its brass worn bright with use.";
  const look = (carried: boolean, events: typeof ctx.events = []) => ({ ...ctx, beats: [DESC], facts: [],
    objectsVisible: [{ id: 'opera_glass', name: "Holmes's opera glass", ...(carried ? { carried: true } : {}) }],
    events: [{ kind: 'Examined' as const, object: 'opera_glass' }, ...events] });
  const FINE = "Holmes's opera glass lay upon the table, a small French glass with good lenses, its brass worn bright with use.";
  for (const bad of [
    'I picked it up, noting the fine polish of the metal and the slight scuff upon the leather barrel.',
    'I took it up to satisfy myself upon the grain and mounting of the metal.',
    'I picked it from the table where it lay, noting the quality of the glass.',
    'I lifted it to study the two figures he had set before me.',
    'I reached for the glass.',
    'I turned it over in my hands, noting the steady weight.',
  ]) check(withoutHandling(`${FINE} ${bad} Holmes waited.`, look(false)) === `${FINE} Holmes waited.`, `not held, the sentence that handles it goes: "${bad.slice(0, 34)}..."`, JSON.stringify(withoutHandling(`${FINE} ${bad} Holmes waited.`, look(false))));
  check(withoutHandling(`${FINE} I turned it over in my hand.`, look(true)) === `${FINE} I turned it over in my hand.`, 'held, it may be turned in the hand');
  check(withoutHandling(`${FINE} I laid it down upon the table.`, look(true)) === FINE, 'held, it is not put down');
  check(withoutHandling("I picked up Holmes's opera glass, a small French glass with good lenses, its brass worn bright with use.", look(true)) === null,
    'the whole reply is the mistake: nothing can be kept');
  check(withoutHandling("I picked up Holmes's opera glass, a small French glass with good lenses, its brass worn bright with use. Holmes waited.", look(false)) === null,
    'a sentence that also carries the description is never dropped in silence');
  for (const fine of [
    'I turned it over in my mind.', 'I took it for a Paris make.', 'I put it down to long use.', 'I did not pick it up.', 'I took up my pipe.',
    'Holmes picked it up and set it down again.', '"I picked it up in Paris," said Holmes.',
  ]) check(withoutHandling(`${FINE} ${fine}`, look(false)) === `${FINE} ${fine}`, `left alone: ${fine}`, JSON.stringify(withoutHandling(`${FINE} ${fine}`, look(false))));
  const taken = look(true, [{ kind: 'Taken', object: 'opera_glass' }]);
  check(withoutHandling(`${FINE} I picked it up.`, taken) === `${FINE} I picked it up.`, 'a turn that does move it may say so');
  const authored = { ...look(false), beats: [DESC, 'I picked it up and put it to my eye.'] };
  check(withoutHandling(`${FINE} I picked it up and put it to my eye.`, authored) === `${FINE} I picked it up and put it to my eye.`, 'a beat that handles it is the Story\'s to say');
  check(withoutHandling('I picked it up.', { ...look(false), events: [] }) === 'I picked it up.', 'only a turn that examines something is judged');
}

// ── Escapes the model wrote twice ─────────────────────────────────────────────
{
  const twice = JSON.stringify({ prose: 'He turned. \\u201cWell, Watson?\\u201d he asked. \\"Yes,\\" said I.', observations: [] });
  const want = 'He turned. “Well, Watson?” he asked. "Yes," said I.';
  check(plainProse(JSON.parse(twice).prose) === want, 'a quotation mark escaped twice reaches the player as a mark, never as its code', plainProse(JSON.parse(twice).prose));
  const seen = Array.from({ length: twice.length }, (_, i) => proseSoFar(twice.slice(0, i + 1)));
  check(seen.every(p => want.startsWith(p)) && seen.at(-1) === want, '…and the stream never shows part of one', seen.find(p => !want.startsWith(p)));
}

// ── A question put to the player is asked ────────────────────────────────────
{
  const Q = 'What is the clergyman across the street, and what has he been about?';
  const pressed = { ...ctx, events: [{ kind: 'IntentRejected' as const, reason: `Sherlock Holmes presses for an answer: ${Q}`, inWorld: true as const }] };
  const vague = 'I spoke of the clergyman. Holmes listened with that half-smile which boded little good.';
  check(withQuestion(vague, pressed) === `${vague}\n\n“${Q}”`, 'pressed for an answer, and the narrator never asked: the question is put', JSON.stringify(withQuestion(vague, pressed)));
  const asked = 'Holmes turned. “Well, Watson, what is he?”';
  check(withQuestion(asked, pressed) === asked, 'asked in other words: left alone');
  check(withQuestion(vague, ctx) === vague, 'nobody pressed: left alone');
}

// ── Paragraphs ───────────────────────────────────────────────────────────────
{
  // Two paragraphs a narrator wrote on the preview, each a single block.
  const opening = 'It had been a close and airless bank holiday, the sort of day that empties London of everyone who can afford to be emptied and leaves the rest of us to sit in our shirtsleeves and resent them. Both windows of our sitting room at 221B Baker Street stood open to the street. The holiday came up off the pavement in barrel-organs, a brass band somewhere off, and under it the murmur of a hundred thousand people with nothing to do, while the chemistry bench under the far window remained blackened and stinking from Holmes\'s afternoon experiment. He stood at the open window with his little opera glass at his eye, looking down into the crowd, and had not yet said a word.';
  const split = paragraphed(opening).split('\n\n');
  check(split.length === 2 && split[0].endsWith('open to the street.') && split[1].startsWith('The holiday came up'),
    'a paragraph that has reached 50 words breaks before its next sentence', JSON.stringify(split));
  const speech = 'The open window looked down on Baker Street, packed with the holiday from kerb to kerb. Holmes spoke without turning from the window, his voice level in the dusk. “The licensed victualler by the pillar box has kept his daughter out an hour past the time her mother allowed, and will be made to pay for it.” He continued without a pause, gesturing toward the thoroughfare below. “The man under the lamp walked in from Hampstead to save the fare. I observe that his boots are white to the ankle. I infer that he walked.” He lowered the little opera glass and set it on the mantel, adding, “You will note the difference between those two things, Watson.”';
  const parts = paragraphed(speech).split('\n\n');
  check(parts.length === 3 && parts[0].endsWith('pay for it.”') && parts[1].startsWith('He continued') && parts[1].endsWith('he walked.”') && parts[2].startsWith('He lowered'),
    'when speech ends and the prose moves on, a new paragraph; each speech keeps the line that leads into it', JSON.stringify(parts));
  const short = '“Admirable,” said Holmes. He lit his pipe.';
  check(paragraphed(short) === short, 'an attribution after the speech is not a new paragraph, nor is a short paragraph split');
  check(paragraphed(`${speech}\n\n${short}`).split('\n\n').length === 4 && paragraphed(paragraphed(speech)) === paragraphed(speech), 'existing paragraphs are kept, and it settles: applied twice, nothing more changes');
  for (const said of ['“What is he, and what has he been about?” he asked.', '“Well?” Holmes asked, and waited.', '“An actor!” I cried.', '“Well?” Mrs. Hudson said.'])
    check(paragraphed(`He turned. ${said} I rose.`) === `He turned. ${said} I rose.`, `who said it stays with a question or a cry: ${said}`, JSON.stringify(paragraphed(`He turned. ${said} I rose.`)));
  check(paragraphed('“What is he?”\n\nhe asked.') === '“What is he?” he asked.', 'even where the narrator broke the line itself');
  check(paragraphed('“What is he?” Holmes turned from the window.') === '“What is he?”\n\nHolmes turned from the window.', 'what he does next is still a new paragraph');
  check(paragraphed('“I say, sir!” I began, leaning out.') === '“I say, sir!” I began, leaning out.' && paragraphed('“What is he?” He began to pace.') === '“What is he?”\n\nHe began to pace.', '"I began," says who spoke; "He began to pace" does not');
  check(paragraphed('“What is he?” Holmes') === '“What is he?”\n\nHolmes', 'prose that stops short loses nothing');
  check(paragraphed('') === '', 'empty prose stays empty');
  const runOn = 'Holmes leaned back. "The first point is the boots. They are white to the ankle.\n\n"The second point is the hat. It is new. It is cheap. It was bought today." He smiled. I rose. I went out. I came back.';
  check(paragraphed(runOn).split('\n\n').length === 3 && paragraphed(runOn).includes('bought today."\n\nHe smiled.'),
    'speech running on into a new paragraph, its quote left open, does not hold the quote open for the rest', JSON.stringify(paragraphed(runOn)));
  // Streamed: each break is decided as the sentence before it ends, so the stream shows the final paragraphs as it goes.
  const whole = `  ${opening}\n\n${speech} ${short}\n\n“Yes.” “No,” said I. “Why?” Holmes asked. “Why?” Holmes rose. “Why?” he asked.  `;
  const streamed = (size: number) => { const p = new ParagraphStream(); let out = ''; for (let i = 0; i < whole.length; i += size) out += p.push(whole.slice(i, i + size)); return out + p.end(); };
  check([1, 2, 3, 7, 13, 50, whole.length].every(n => streamed(n) === paragraphed(whole)), 'streamed in chunks of any size, the paragraphs are the final ones', JSON.stringify([streamed(3), paragraphed(whole)]));
  const live = new ParagraphStream();
  const first = live.push('He rose. “Come, Watson.”');
  check(!first.includes('\n') && live.push(' He took his hat.') === '\n\nHe took his hat.' && live.end() === '', 'a break is sent as soon as the next sentence begins, never later', JSON.stringify(first));
}

console.log(`\n${fails === 0 ? 'OK' : `${fails} FAILURE(S)`}`);

process.exit(fails === 0 ? 0 : 1);
