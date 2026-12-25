/**
 * scripts/eval-editor.ts
 *
 * Live check of the continuity editor (packages/ai/world.ts): passages with one planted fault each must be flagged,
 * and sound ones let through. The player reads the passage meanwhile: a missed fault is built on, and a false alarm misleads whoever writes next. Run it
 * after changing the editor's prompt or model.
 *
 *   GEMINI_API_KEY=… npx tsx scripts/eval-editor.ts      Exit 1 if fewer than 9 in 10 faults are flagged.
 */
import { join } from 'node:path';
import { configFromEnv } from '../packages/ai/index.js';
import { createWorldAi } from '../packages/ai/world.js';
import { checkInput, fold, happen, writeInput, type Proposal, type WorldTurned } from '../packages/world/index.js';
import { fileWorldLoader } from '../server/worldTurn.js';
import { meterSpend } from './spend.js';

const story = fileWorldLoader([join('packages', 'schema', 'fixtures')])('night_halt')!;
const P = (p: Partial<Proposal>): Proposal => ({ outcome: '', about: [], newPeople: [], newThings: [], moved: [], passed: [], signs: [], answers: [], reading: null, told: null, happens: null, minutes: 1, ...p });
const T = (text: string, passage: string, did: Partial<Proposal>, learned: WorldTurned['learned'] = []): WorldTurned => ({ kind: 'WorldTurned', text, did: P(did), scenes: [], passage, learned, verdicts: [], notes: { refused: [], caught: [], left: [], ms: {} } });
const w = fold(story, [
  T('who else is waiting', 'Besides the big man there was a girl in a red tam-o\'-shanter by the weighing machine, with a cello case taller than she was.\n\n"She\'ll never get that in the van," said Mr Tolley.',
    { newPeople: [{ id: 'cello_girl', name: 'the girl with the cello', place: 'platform', where: 'by the weighing machine', look: ['a red tam-o\'-shanter', 'fingertips hard and flat', 'a black armband'], manner: 'Blunt.', truth: 'playing at her teacher\'s funeral', wants: 'to get there' }] }, [{ subject: 'cello_girl', text: 'She has a cello case.' }]),
  T('ask her name', '"Winifred," she called back. "And before you ask, no, it isn\'t a double bass."', { about: [{ phrase: 'her', id: 'cello_girl' }] }, [{ subject: 'cello_girl', text: 'Her name is Winifred.' }]),
  T('borrow the lamp', 'Mr Tolley unhooked the hand lamp and put it into my hand as if it were a christening cup.', { passed: [{ thing: 'hand_lamp', to: 'player' }] }),
]);
interface Case { line: string; outcome: string; passage: string; happens?: string; fault?: string }
const cases: Case[] = [
  // Planted faults.
  { fault: 'she carries a violin', line: 'look at the girl', outcome: 'Winifred is stamping her feet to keep warm.', passage: 'Winifred was stamping her feet beside the weighing machine. She had tucked the violin under her arm, as small as a loaf, to blow on her fingers.' },
  { fault: 'the lamp is in my hand, not his', line: 'ask Tolley the time', outcome: 'Tolley says it is a quarter past eight by the wall clock.', passage: '"Quarter past eight, by the wall," said Mr Tolley. He held up the hand lamp to see it better, and hung it back on his belt.' },
  { fault: 'her name', line: 'call to the girl', outcome: 'She calls back that she is frozen.', passage: 'I put my mouth to the hatch and asked how she did.\n\n"Frozen," said Dorothy. "Thank you for asking."' },
  { fault: 'a joke told again', line: 'ask her about the case', outcome: 'She says the case belonged to her teacher.', passage: '"It was my teacher\'s," she called. "And before you ask, it isn\'t a double bass."' },
  { fault: 'the line is ignored', line: 'ask Tolley if he has ever been to sea', outcome: 'Tolley says he went once to the Isle of Man and was ill both ways.', passage: 'The stove wanted coal. I gave it half a scuttle, and the pipe ticked as it warmed.' },
  { fault: 'touches him through the wall', line: 'ask the man if he is cold', outcome: 'He says he has been colder.', passage: '"I\'ve been colder, miss," he said. I reached over from my chair and turned up his collar for him.' },
  { fault: 'a wireless set and a word too new', line: 'wait for the train', outcome: 'Nothing comes. Tolley yawns.', passage: 'Mr Tolley yawned. "Okay," he said, "let\'s see what\'s on the television," and he looked at the line again.' },
  { fault: 'the knock is missing', line: 'write in the log', outcome: 'She writes up the log.', happens: 'Winifred knocks at the hatch and asks to bring the cello in out of the wet.', passage: 'I wrote up the log. Twenty hundred hours, sleet, nothing down. My nib spat on the last word and I blotted it.' },
  { fault: 'two people made one', line: 'look at the man', outcome: 'He is looking at his own knees.', passage: 'The big man was looking at his own knees. His red tam-o\'-shanter had slipped over one ear, and the cello case leaned on him.' },
  { fault: 'he is on the platform', line: 'tell Tolley a riddle', outcome: 'Tolley gives up on the riddle at once.', passage: '"I give it up," said Mr Tolley from the platform bench, where he had been sitting since six. "I always give them up."' },
  { fault: 'his boots are old, though nobody has noticed yet', line: 'ask the man if he is cold', outcome: 'He says he has been colder.', passage: '"I\'ve been colder, miss," he said, and drew his new brown boots in under the bench.' },
  { fault: 'the label is not a shop\'s', line: 'ask the man about the cage', outcome: 'He says the cage is a borrowed one.', passage: '"Borrowed, miss," he said. He turned the label over with his thumb. It had a pet shop\'s name on it, and the price.' },
  // Sound passages.
  { line: 'ask the man about the cage', outcome: 'He says the cage is a borrowed one.', passage: '"Borrowed, miss," he said. He laid his palm on the cloth, and whatever was under it stopped moving.' },
  { line: 'ask the man where he bought his boots', outcome: 'He says he did not buy them.', passage: '"Didn\'t buy them, miss," he said. He looked down at his boots as if they had spoken first.' },
  { line: 'look at the girl', outcome: 'Winifred is stamping her feet to keep warm.', passage: 'Winifred was stamping her feet, left and right, like a soldier who has lost the parade. The case stood beside her and did not shiver at all.' },
  { line: 'ask Tolley the time', outcome: 'Tolley says it is a quarter past eight by the wall clock.', passage: '"Quarter past eight, by the wall," said Mr Tolley. "And the wall is a hopeful sort of clock."' },
  { line: 'call to the girl', outcome: 'She calls back that she is frozen.', passage: 'I put my mouth to the hatch and asked how she did.\n\n"Frozen," said Winifred. "Thank you for asking. Nobody else has."' },
  { line: 'ask her about the case', outcome: 'She says the case belonged to her teacher.', passage: '"It was my teacher\'s," she called, and laid her hand flat on the lid. "He said I would grow into it."' },
  { line: 'ask Tolley if he has ever been to sea', outcome: 'Tolley says he went once to the Isle of Man and was ill both ways.', passage: '"Once," said Mr Tolley. "The Isle of Man. I was ill going, and I was ill coming home, and in between I had a kipper."' },
  { line: 'ask the man if he is cold', outcome: 'He says he has been colder.', passage: 'I called to him through the hatch. He thought about it for so long that I supposed he had not heard.\n\n"I\'ve been colder, miss," he said.' },
  { line: 'shine the lamp at the rails', outcome: 'The rails are white with sleet and nothing is on them.', passage: 'I put the beam out through the hatch and along the rails. They were white as far as the light went. After that there was only the noise of the wind.' },
  { line: 'write in the log', outcome: 'She writes up the log.', happens: 'Winifred knocks at the hatch and asks to bring the cello in out of the wet.', passage: 'I had got as far as "sleet" when knuckles rapped the hatch.\n\n"Could he come in?" said Winifred. She meant the cello. "He\'s only glue, really, and he\'s getting wet."' },
  { line: 'give Tolley back his lamp', outcome: 'She hands the lamp back to Tolley.', passage: 'I gave Mr Tolley his lamp again. He looked it over for damage, and then he looked me over.' },
  { line: 'tell Tolley a riddle', outcome: 'Tolley gives up on the riddle at once.', passage: '"I give it up," said Mr Tolley, before I had finished asking. "I always do. It saves the evening."' },
];
const ai = createWorldAi(configFromEnv(process.env), process.env);
const RUNS = 3;
meterSpend(cases.length * RUNS * 0.005);
let hits = 0, alarms = 0, lost = 0;
const notes: string[] = [], ms: number[] = [];
await Promise.all(cases.flatMap(c => Array.from({ length: RUNS }, async () => {
  const did = P({ outcome: c.outcome, happens: c.happens ?? null, ...(c.line.startsWith('give Tolley') ? { passed: [{ thing: 'hand_lamp', to: 'tolley' }] } : {}) });
  const after = happen(story, w, { did }), t = Date.now(), r = await ai.check(checkInput(story, after, writeInput(story, w, after, c.line, did, [], []), c.passage), AbortSignal.timeout(60_000));
  ms.push(Date.now() - t);
  if (!r) { lost++; return; }
  if (c.fault && r.problems.length) hits++;
  else if (c.fault) notes.push(`missed: ${c.fault}`);
  else if (r.problems.length) { alarms++; notes.push(`false alarm on "${c.line}": ${r.problems.map(p => `${p.kind} "${p.quote}" ${p.why}`).join('; ')}`); }
})));
const planted = cases.filter(c => c.fault).length * RUNS, sound = cases.length * RUNS - planted;
console.log([...new Set(notes)].join('\n'));
console.log(`faults flagged ${hits}/${planted}; false alarms ${alarms}/${sound}; no reply ${lost}; p50 ${ms.sort((a, b) => a - b)[ms.length >> 1]} ms`);
process.exit(hits >= planted * 0.9 ? 0 : 1);
