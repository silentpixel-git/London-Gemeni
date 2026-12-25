/**
 * scripts/spend.ts — what a live script spends on Gemini, counted and capped.
 *
 * Call meterSpend(expected dollars) before the first call, in every script that reaches Gemini, throwaway ones
 * included. It refuses a run expected to pass the cap, counts the tokens Gemini reports on every request (retries and
 * hedged calls too, since it sits on fetch), and refuses further calls at the cap. At the end it prints the bill and
 * adds a line to .gemini-spend.jsonl. The cap is $1 a run; GEMINI_CAP_USD raises it, on the owner's word only.
 *
 * A call that was abandoned reports nothing, so it is counted at a guess: Google may bill it.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Dollars per million tokens, [input, output]; output includes thinking. Third-party listings, December 2026: check them against the bill. */
const PRICES: Record<string, [number, number]> = {
  'gemini-4-helium': [1.5, 7.5],
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-flash-lite': [0.1, 0.4],
};
/** Dollars for one World Story turn, as measured (docs/adr/0006). */
export const WORLD_TURN = 0.018;
/** Output tokens guessed for a call that has not reported yet. */
const GUESSED_OUTPUT = 300;
const LEDGER = join(import.meta.dirname, '..', '.gemini-spend.jsonl');

interface Usage { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
interface Tally { calls: number; input: number; output: number; usd: number }

export function meter(inner: typeof fetch, cap: number) {
  const models: Record<string, Tally> = {};
  let refused = 0;
  const total = () => Object.values(models).reduce((sum, m) => sum + m.usd, 0);

  const metered: typeof fetch = async (url, init) => {
    const href = url instanceof Request ? url.url : String(url);
    const model = /generativelanguage\.googleapis\.com\/.*models\/([^:/?]+):/.exec(href)?.[1];
    if (!model) return inner(url, init);
    const price = PRICES[model];
    if (!price) throw new Error(`no price for ${model}: add it to scripts/spend.ts`);
    const cost = (input: number, output: number) => (input * price[0] + output * price[1]) / 1e6;

    // Counted at a guess while in flight, so that calls sent together cannot pass the cap together.
    const tally = (models[model] ??= { calls: 0, input: 0, output: 0, usd: 0 });
    let held = { input: Math.ceil(String(init?.body ?? '').length / 4), output: GUESSED_OUTPUT };
    if (total() + cost(held.input, held.output) > cap) {
      if (!refused++) console.error(`\nGEMINI CAP: $${cap.toFixed(2)} reached. Further calls are refused, so what follows is incomplete.`);
      throw new Error('Gemini spending cap reached');
    }
    const add = (u: typeof held, sign: 1 | -1) => { tally.input += sign * u.input; tally.output += sign * u.output; tally.usd += sign * cost(u.input, u.output); };
    const settle = (u: typeof held) => { add(held, -1); held = u; add(held, 1); };
    tally.calls++;
    add(held, 1);

    const res = await inner(url, init);
    if (!res.ok) { settle({ input: 0, output: 0 }); return res; }
    const read = (text: string) => { const u = usageIn(text); if (u) settle({ input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) }); };
    if (href.includes(':streamGenerateContent')) {
      void res.clone().text().then(read, () => {});
      return res;
    }
    const text = await res.text();
    read(text);
    return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  return { fetch: metered, models, total, refused: () => refused };
}

/** The usage a reply reports: the reply's own, or the last of a stream's, each of which counts the whole so far. */
function usageIn(text: string): Usage | undefined {
  const parts = text.trimStart().startsWith('data:') ? text.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)) : [text];
  for (const part of parts.reverse()) {
    try { const u = (JSON.parse(part) as { usageMetadata?: Usage }).usageMetadata; if (u) return u; } catch { /* a part cut short */ }
  }
}

export function meterSpend(expected: number): void {
  const cap = Number(process.env.GEMINI_CAP_USD || 1), script = basename(process.argv[1] ?? 'script');
  if (!(cap > 0)) throw new Error('GEMINI_CAP_USD must be a number of dollars above 0');
  console.log(`Gemini: ${script} is expected to cost about $${expected.toFixed(2)}; it stops at $${cap.toFixed(2)}.`);
  if (expected > cap) {
    console.error('Not run: that is over the cap. Run less of it, or ask the owner before raising GEMINI_CAP_USD.');
    process.exit(2);
  }
  const m = meter(globalThis.fetch, cap);
  globalThis.fetch = m.fetch;
  // `timeout` and Ctrl-C end a process without its exit handlers unless they are caught.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code));
  process.on('exit', () => {
    const usd = m.total(), at = new Date().toISOString();
    appendFileSync(LEDGER, `${JSON.stringify({ at, script, usd: Number(usd.toFixed(5)), expected, refused: m.refused(), models: m.models })}\n`);
    for (const [name, t] of Object.entries(m.models)) console.log(`  ${name}: ${t.calls} calls, ${t.input} tokens in, ${t.output} out, $${t.usd.toFixed(4)}`);
    console.log(`Gemini: this run cost about $${usd.toFixed(4)}; today so far on this machine $${spentOn(at.slice(0, 10)).toFixed(2)}.`);
    if (m.refused()) process.exitCode = 2;
  });
}

function spentOn(day: string): number {
  if (!existsSync(LEDGER)) return 0;
  return readFileSync(LEDGER, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { at: string; usd: number }).filter(r => r.at.startsWith(day)).reduce((sum, r) => sum + r.usd, 0);
}
