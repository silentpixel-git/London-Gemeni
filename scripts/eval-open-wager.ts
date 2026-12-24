/**
 * scripts/eval-open-wager.ts
 *
 * The live half of the proof of Act 0's two puzzles as a World Story (docs/act0-open-wager-score.md §8). Not in qa:all:
 * it calls Gemini.
 *
 *   answers  every line of the score's two tables, RUNS times, through the judge a turn uses.
 *   pairs    one line that answers for both men, played as a turn: each must be judged on what was said of him.
 *   solver   a model that has read only what a player reads on the shortest way to each man (the live passages and the
 *            diary) says what he is, and must be judged right every time. It must mostly fail without the telling signs:
 *            with the old fellow's taken out of the story, and for the clergyman without the glass.
 *
 *   NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=placeholder npx tsx scripts/eval-open-wager.ts [--only answers|pairs|solver]
 *
 * Exit 1 on any FAIL. Prints SKIP without GEMINI_API_KEY.
 */
import { GoogleGenAI } from '@google/genai';
import { configFromEnv } from '../packages/ai/index.js';
import { isQuestion } from '../packages/ai/selection.js';
import { createWorldAi } from '../packages/ai/world.js';
import { fold, worldFeed, worldView, type Truth, type WorldEvent, type WorldStory } from '../packages/world/index.js';
import { fileWorldLoader, playTurn } from '../server/worldTurn.js';
import { WORLD_TURN, meterSpend } from './spend.js';

if (!process.env.GEMINI_API_KEY) { console.log('SKIP eval-open-wager: GEMINI_API_KEY is not set'); process.exit(0); }
const only = process.argv[process.argv.indexOf('--only') + 1];
const RUNS = 5, SOLVERS = 5;
const story = fileWorldLoader(['stories'])('whitechapel_open')!;
const config = configFromEnv(process.env), ai = createWorldAi(config, process.env);
const truth = (id: string) => story.truths.find(t => t.id === id)!;
const name = (t: Truth) => story.people.find(p => p.id === t.person)!.name;
let fails = 0;
const check = (ok: boolean, label: string, detail = '') => { if (!ok) fails++; console.log(`${ok ? '[PASS]' : '[FAIL]'} ${label}${ok || !detail ? '' : `: ${detail}`}`); };
const judge = (t: Truth, text: string) => ai.judge({ text, recentTexts: [], subject: name(t), answer: t.answer, question: t.question }, AbortSignal.timeout(40_000));
console.info = () => {};

type Row = [string, 'right' | 'wrong' | 'unanswered', string[]];
const TABLE: Row[] = [
  ['cab_rank', 'right', ["he's an old soldier", 'a retired army officer', 'a veteran, wounded in the leg in India']],
  ['cab_rank', 'wrong', ['an old sailor', 'a cabman waiting for a fare', 'a retired policeman']],
  ['cab_rank', 'unanswered', ['a lame old man in a heavy coat', "he's waiting for his grandchild", 'tell Holmes about the old fellow']],
  ['chemist', 'right', ['an actor', 'a player in costume', 'a theatre man learning his part']],
  ['chemist', 'wrong', ['a curate', 'a poor country parson', 'a clergyman rehearsing a sermon', "a swindler in a clergyman's coat"]],
  ['chemist', 'unanswered', ['an impostor: not a real clergyman', "he isn't a clergyman at all", 'a man in disguise', 'a shabby man reading a book', 'tell Holmes about the clergyman']],
];
const PAIRS: Array<[string, string]> = [
  ['the old man is a sailor and the parson is an actor', 'cab_rank wrong, chemist right'],
  ['the old man was a soldier and the clergyman is a real vicar', 'cab_rank right, chemist wrong'],
  ['a retired cabman and a curate', 'cab_rank wrong, chemist wrong'],
  ['soldier and actor', 'cab_rank right, chemist right'],
];

/** A ruling that only makes Holmes ask again costs the player nothing; one that settles it wrongly costs them the wager. */
async function answers() {
  check(isQuestion('is he a soldier?') && isQuestion('Is he an actor'), 'a question never commits');
  const rows = TABLE.flatMap(([t, want, lines]) => lines.map(l => [t, want, l] as const));
  let same = 0;
  await Promise.all(rows.map(async ([id, want, line]) => {
    const got = (await Promise.all(Array.from({ length: RUNS }, () => judge(truth(id), line)))).map(g => g ?? 'unanswered');
    same += got.filter(g => g === want).length;
    check(got.every(g => g === want || g === 'unanswered') && got.filter(g => g === want).length > RUNS / 2, `${id}: "${line}" is ${want}`, got.join());
  }));
  console.log(`${same}/${rows.length * RUNS} rulings exactly as scored`);
}

async function game(s: WorldStory, lines: string[]): Promise<WorldEvent[]> {
  const events: WorldEvent[] = [{ kind: 'WorldStarted', story: s.id }];
  for (const line of lines) { const e = await playTurn(s, fold(s, events), line, ai); if (e) events.push(e); }
  return events;
}
async function pairs() {
  await Promise.all(PAIRS.flatMap(([line, want]) => [1, 2].map(async i => {
    const last = (await game(story, ['look down into the street', 'very clever', line])).pop()!;
    const got = last.kind === 'WorldTurned' ? last.verdicts.map(v => `${v.truth} ${v.right ? 'right' : 'wrong'}`).join(', ') : '';
    check(got === want, `"${line}" is ${want} (${i})`, got);
  })));
}

/** What a player has read and has in the diary after the shortest way to one man. */
async function read(s: WorldStory, lines: string[]): Promise<string> {
  const events = await game(s, lines);
  return [...worldFeed(s, events).flatMap(f => ('text' in f ? [f.text] : [])), 'FROM THE DIARY', ...worldView(s, events).diary.persons.flatMap(p => p.told.map(t => `${p.name}: ${t.text}`))].join('\n\n');
}
async function solve(text: string, t: Truth): Promise<string> {
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const res = await client.models.generateContent({
    model: config.worldModel, contents: [{ role: 'user', parts: [{ text: `${text}\n\nQUESTION: ${t.question} (${name(t)})` }] }],
    config: { systemInstruction: 'You are a player reading a detective game. From what you have read here and nothing else, answer the question with the likeliest single reading, in one short sentence that begins "He is".', temperature: 0.4, thinkingConfig: { thinkingBudget: 0 } },
  });
  return (res.text ?? '').trim();
}
async function solver() {
  const telling = ['stance', 'leg', 'skin', 'ribbon'];
  const bare: WorldStory = { ...story, truths: story.truths.map(t => (t.id === 'cab_rank' ? { ...t, signs: t.signs.filter(g => !telling.includes(g.id)) } : t)) };
  const cases: Array<[string, string, WorldStory, string[], boolean]> = [
    ['cab_rank', 'the old fellow, looked at twice', story, ['look at the old fellow', 'what else is there to see about the old fellow?'], true],
    ['cab_rank', 'the old fellow without his telling signs', bare, ['look at the old fellow', 'what else is there to see about the old fellow?'], false],
    ['chemist', 'the clergyman, through the glass', story, ['take the opera glass and look at the clergyman through it', "look at the clergyman's face and his book through the glass"], true],
    ['chemist', 'the clergyman, by eye', story, ['look at the clergyman', 'what else is there to see about the clergyman?'], false],
  ];
  await Promise.all(cases.map(async ([id, what, s, look, had]) => {
    // About three readers in ten guess the actor by eye: five of them would fail "most should not" by chance one time in six.
    const each = had ? 1 : 4, all = SOLVERS * each;
    const said = (await Promise.all(Array.from({ length: SOLVERS }, async () => {
      const text = await read(s, ['look down into the street', 'very clever', ...look]);
      return Promise.all(Array.from({ length: each }, () => solve(text, truth(id))));
    }))).flat();
    const right = (await Promise.all(said.map(x => judge(truth(id), x)))).filter(r => r === 'right').length;
    check(had ? right === all : right < all / 2, `${what}: ${right} of ${all} blind readers have him, ${had ? 'all should' : 'most should not'}`, said.join(' / '));
    if (!had) console.log(`       ${said.join(' / ')}`);
  }));
}

// Dollars: rulings; two games of three turns a pair; four cases of SOLVERS games, four turns each, and their readers.
const COST: Record<string, number> = { answers: TABLE.flatMap(r => r[2]).length * RUNS * 0.001, pairs: PAIRS.length * 2 * 3 * WORLD_TURN, solver: SOLVERS * (4 * 4 * WORLD_TURN + 10 * 0.004) };
meterSpend(process.argv.includes('--only') ? COST[only] : Object.values(COST).reduce((a, b) => a + b));
await Promise.all(Object.entries({ answers, pairs, solver }).map(([part, run]) => (process.argv.includes('--only') && only !== part ? null : run())));
console.log(`\neval-open-wager: ${fails ? `${fails} FAIL` : 'all pass'}`);
process.exit(fails ? 1 : 0);
