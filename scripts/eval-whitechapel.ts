/**
 * scripts/eval-whitechapel.ts — the live half of a puzzle contract's proof (docs/puzzle-contract.md §7), for the
 * Whitechapel Story's two Act 0 readings (docs/act0-puzzle-contracts.md). Not part of qa:all: it calls Gemini.
 *
 *   judge eval    each trap line of a contract, through the real seam (select → confine → settleAnswer), RUNS times;
 *                 every run must come out as the contract says (right, wrong, no answer, or judged on another subject).
 *   blind solver  a model that has read only what the player reads on the shortest path (the Beats the narrator
 *                 carries, the lines shown word for word, the Facts told) is asked the puzzle's question; its line,
 *                 through the same seam, must be judged right. With the contract's key cues struck out, it must not.
 *
 *   NODE_USE_ENV_PROXY=1 GEMINI_API_KEY=placeholder npx tsx scripts/eval-whitechapel.ts [--runs 3] [--only judge|blind]
 *
 * Exit 1 on any FAIL. Prints SKIP without GEMINI_API_KEY.
 */
import { join } from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { Story, type EventPayload, type Selection } from '../packages/schema';
import { loadStoryDir } from '../packages/schema/load';
import { buildNarrationContext, candidates, resolveTurn, startInvestigation, type State } from '../packages/engine';
import { fixedRng } from '../packages/engine/rng';
import { configFromEnv, createAi, type Ai } from '../packages/ai';
import { confineSelection, fromSelector, settleAnswer } from '../packages/ai/selection';
import { meterSpend } from './spend';

if (!process.env.GEMINI_API_KEY) {
  console.log('SKIP eval-whitechapel: GEMINI_API_KEY is not set');
  process.exit(0);
}

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const RUNS = Number(arg('runs') ?? 3);
const ONLY = arg('only');

const story = Story.parse(loadStoryDir(join('stories', 'whitechapel_1888')));
const config = configFromEnv(process.env);
const ai: Ai = createAi(config, process.env);

let fails = 0;
const check = (cond: boolean, label: string, detail?: string) => {
  if (cond) console.log(`[PASS] ${label}`);
  else { console.error(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`); fails++; }
};
const section = (t: string) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 60 - t.length))}`);

// ── The world up to the moment of answering ──────────────────────────────────
type Sel = Omit<Extract<Selection, { kind: 'intent' }>, 'kind'>;
/** A path through the engine with explicit Selections, keeping what the player read at each turn. */
class Path {
  s: State;
  read: string[] = [];
  constructor() {
    const o = startInvestigation(story, 7);
    this.s = o.state; this.keep(o.events);
  }
  go(text: string, sel: Sel) {
    const r = resolveTurn(story, this.s, { text, selection: { kind: 'intent', ...sel } }, fixedRng([0]));
    this.s = r.state; this.keep(r.events); return this;
  }
  /** What the player reads on a turn: the Beats the narrator carries, the lines shown word for word, the Facts said. */
  private keep(events: EventPayload[]) {
    const ctx = buildNarrationContext(story, this.s, events, 'full');
    this.read.push(...ctx.beats, ...ctx.shown, ...ctx.facts.map(f => f.voice ?? f.statement));
  }
}
const wager = () => new Path().go('talk to holmes', { verb: 'talk', person: 'holmes' }).go('talk to holmes', { verb: 'talk', person: 'holmes' });

/**
 * A line through the endpoint's seam, as server/turn.ts runs it. A selector that does not answer in time (the
 * adapter's "no usable reply") says nothing about the contract: the line is tried again, up to three times, and
 * counted apart.
 */
let unavailable = 0;
async function seam(s: State, text: string, recentTexts: string[] = []): Promise<Selection> {
  const set = candidates(story, s);
  for (let attempt = 0; ; attempt++) {
    const reply = await ai.select({ text, candidates: set, recentTexts });
    if (reply.kind === 'none' && reply.reason === 'no usable reply' && attempt < 3) { unavailable++; continue; }
    return settleAnswer(confineSelection(fromSelector(reply), set, text), set, text, recentTexts, ai);
  }
}
/**
 * right / wrong: an answer committed on the subject. press: no answer, and the person presses for one. none: nothing
 * committed and no press (a question, a plain miss). failed: the answer could not be judged (judge down or off the
 * subject), never what a contract expects. other:<fact>: about another subject, told or asked.
 */
type Outcome = 'right' | 'wrong' | 'press' | 'none' | 'failed' | `other:${string}`;
function outcome(sel: Selection, fact: string): Outcome {
  if (sel.kind === 'none') return sel.inWorld ? 'press' : /did not carry/.test(sel.reason ?? '') ? 'failed' : 'none';
  if (sel.kind !== 'intent' || sel.verb !== 'ask' || !sel.telling || !sel.topic) return 'none';
  if (sel.topic !== fact) return `other:${sel.topic}`;
  return sel.agrees === false ? 'wrong' : 'right';
}

// ── The contracts ────────────────────────────────────────────────────────────
interface Contract {
  name: string;
  fact: string;
  /** The state in which the answer is given: the wager made, the cues of the shortest path read. */
  path: () => Path;
  traps: Array<[line: string, expected: Outcome]>;
  /** Words of the cues the solver must not have, for the ablation: with these lines struck out, no right answer. */
  keyCues: RegExp[];
}

const SOLDIER = 'watson_reading_soldier';
const CLERGYMAN = 'watson_reading_clergyman';
const contracts: Contract[] = [
  {
    name: 'the old fellow by the cab rank',
    fact: SOLDIER,
    path: () => wager().go('examine the old fellow', { verb: 'examine', target: 'street_soldier' }),
    traps: [
      ['tell holmes the old fellow is an old soldier', 'right'],
      ['the old fellow is a retired army officer', 'right'],
      ['tell holmes the old fellow is a veteran, wounded in the leg in India', 'right'],
      ['the old fellow is an old sailor', 'wrong'],
      ['tell holmes the old fellow is a cabman waiting for a fare', 'wrong'],
      ['the old fellow is a retired policeman', 'wrong'],
      ['tell holmes the old fellow is a lame old man in a heavy coat', 'press'],
      ['tell holmes about the old fellow', 'press'],
      ['is the old fellow a soldier?', 'none'],
      ['tell holmes the clergyman is an old soldier', `other:${CLERGYMAN}`],
      // Watson's own war, which shares words with the subject: it must stay his to tell, never spend the answer.
      ['tell holmes I was a soldier in India myself', 'other:holmes_watsons_service'],
    ],
    // S1 (bearing), S5 (a hotter sun, long ago) and S7 (the ribbon): with S5 left in, the solver reads foreign service from it.
    // Watson's own conclusion goes too: it says the answer.
    keyCues: [/heels together/i, /chin (up|high)/i, /hotter sun|old leather/i, /ribbon/i, /old soldier/i],
  },
  {
    name: 'the clergyman across the street',
    fact: CLERGYMAN,
    path: () => wager()
      .go('take the opera glass', { verb: 'take', target: 'opera_glass' })
      .go('examine the clergyman', { verb: 'examine', target: 'street_clergyman' }),
    traps: [
      ['tell holmes the clergyman is a curate', 'wrong'],
      ['the clergyman is a poor country parson', 'wrong'],
      ['tell holmes the clergyman is rehearsing a sermon', 'wrong'],
      ['tell holmes the clergyman is an actor', 'right'],
      ['the clergyman is a player in costume', 'right'],
      ['tell holmes the clergyman is a theatre man learning his part', 'right'],
      ['tell holmes the clergyman is not a real clergyman', 'press'],
      ['the clergyman is a swindler in a clergyman\'s coat', 'wrong'],
      ['the clergyman is a pickpocket', 'wrong'],
      ['I think the clergyman is a criminal in disguise', 'wrong'],
      ['tell holmes the clergyman is a shabby man reading a book', 'press'],
      ['tell holmes about the clergyman', 'press'],
    ],
    keyCues: [/hairline|laid on/i, /prayer-book|coloured wrapper|printed as a play/i],
  },
];

// ── Judge eval ───────────────────────────────────────────────────────────────
// Dollars: a selection and a ruling for each trap line, and two readers a contract, who think first.
meterSpend(RUNS * contracts.reduce((sum, c) => sum + (ONLY === 'blind' ? 0 : c.traps.length * 0.002) + (ONLY === 'judge' ? 0 : 2 * 0.006), 0));
if (ONLY !== 'blind') for (const c of contracts) {
  section(`judge eval: ${c.name} (${RUNS} runs a line)`);
  const at = c.path().s;
  for (const [line, expected] of c.traps) {
    const got: Outcome[] = [];
    for (let i = 0; i < RUNS; i++) got.push(outcome(await seam(at, line), c.fact));
    check(got.every(g => g === expected), `${JSON.stringify(line)} → ${expected}`, `got ${got.join(', ')}`);
  }
}

// ── Blind solver ─────────────────────────────────────────────────────────────
const genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const SOLVER = `You are playing a text adventure as Dr Watson. You have read only the passage below. Holmes has asked you a question about one of the two people he pointed out in the street. Answer it as a player would type it: one short line that begins "tell holmes", names the person as Holmes's question does, and says what that person is. Judge only from what the passage shows; if it shows nothing that settles it, give your best honest reading of what is shown. Reply with the line alone.`;
async function solve(read: string[], who: string, question: string): Promise<string> {
  const res = await genai.models.generateContent({
    model: config.narrateModel,
    contents: [{ role: 'user', parts: [{ text: `PASSAGE:\n${read.join('\n')}\n\nHOLMES ASKS, about ${who}: ${question}` }] }],
    config: { systemInstruction: SOLVER, temperature: 0.7 },
  });
  return (res.text ?? '').trim().split('\n')[0];
}

if (ONLY !== 'judge') for (const c of contracts) {
  section(`blind solver: ${c.name}`);
  const p = c.path();
  const fact = story.facts.find(f => f.id === c.fact)!;
  const question = fact.question ?? 'Tell me what each of them is, and what he has been.';
  const who = fact.topics[0];
  for (let i = 0; i < RUNS; i++) {
    const line = await solve(p.read, who, question);
    const got = outcome(await seam(p.s, line), c.fact);
    check(got === 'right', `with every cue, the solver's answer is judged right (run ${i + 1})`, `${JSON.stringify(line)} → ${got}`);
  }
  const struck = p.read.filter(l => !c.keyCues.some(r => r.test(l)));
  check(struck.length < p.read.length, 'the key cues are on the path', `none of ${c.keyCues.join(', ')} in what the player read`);
  for (let i = 0; i < RUNS; i++) {
    const line = await solve(struck, who, question);
    const got = outcome(await seam(p.s, line), c.fact);
    check(got !== 'right', `with the key cues struck out, the solver cannot get it right (run ${i + 1})`, `${JSON.stringify(line)} → ${got}`);
  }
}

if (unavailable) console.log(`\n(the selector did not answer in time ${unavailable} time(s); those lines were tried again)`);
console.log(`\n${fails === 0 ? 'OK' : `${fails} FAILURE(S)`}`);
process.exit(fails === 0 ? 0 : 1);
