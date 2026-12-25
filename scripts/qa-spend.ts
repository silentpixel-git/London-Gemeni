/**
 * scripts/qa-spend.ts — the spending meter (scripts/spend.ts) against stood-in replies: what is counted, and that the
 * cap holds. Calls nothing. Run: npx tsx scripts/qa-spend.ts
 */
import { GoogleGenAI } from '@google/genai';
import { meter } from './spend';

let fails = 0;
const check = (c: boolean, l: string, d?: unknown) => { console.log(`[${c ? 'PASS' : 'FAIL'}] ${l}${!c && d !== undefined ? ` — ${JSON.stringify(d)}` : ''}`); if (!c) fails++; };
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
console.error = () => {};

const reply = (usage: object) => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] } }], usageMetadata: usage });
const USAGE = { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 100 };
const ONE = (1000 * 0.3 + 200 * 2.5) / 1e6;
let sent = 0;
const answers = (make: () => Response): typeof fetch => async () => { sent++; await new Promise(r => setTimeout(r, 5)); return make(); };
const json = () => new Response(JSON.stringify(reply(USAGE)), { headers: { 'content-type': 'application/json' } });
const client = new GoogleGenAI({ apiKey: 'none' });
const call = (model = 'gemini-2.5-flash') => client.models.generateContent({ model, contents: 'hello' });
const using = (inner: typeof fetch, cap: number) => { const m = meter(inner, cap); globalThis.fetch = m.fetch; sent = 0; return m; };

{
  const m = using(answers(json), 1), res = await call();
  check(res.text === 'ok', 'the reply reaches the caller whole');
  check(near(m.total(), ONE), 'a call costs what Gemini reports, thinking included', m.models);
}
{
  const stream = () => new Response([{ promptTokenCount: 1000, candidatesTokenCount: 5 }, USAGE].map(u => `data: ${JSON.stringify(reply(u))}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  const m = using(answers(stream), 1);
  let text = '';
  for await (const c of await client.models.generateContentStream({ model: 'gemini-2.5-flash', contents: 'hello' })) text += c.text ?? '';
  await new Promise(r => setTimeout(r, 5));
  check(text === 'okok' && near(m.total(), ONE), 'a stream costs its last count, not the sum of them', [text, m.models]);
}
{
  const m = using(answers(json), ONE * 5);
  const all = await Promise.allSettled(Array.from({ length: 50 }, () => call()));
  check(sent > 0 && sent < 50 && m.refused() === 50 - sent && m.total() <= ONE * 5 + 1e-9, 'calls sent together cannot pass the cap together', [sent, m.total()]);
  check(all.filter(r => r.status === 'rejected').length === m.refused(), 'a refused call fails for its caller');
}
{
  const m = using(answers(() => new Response('{"error":{"code":402}}', { status: 402 })), 1);
  await call().catch(() => {});
  check(m.total() === 0 && m.models['gemini-2.5-flash'].calls === 1, 'a call Gemini turned down is counted and costs nothing', m.models);
}
{
  const m = using(async () => { throw new DOMException('gone', 'AbortError'); }, 1);
  await call().catch(() => {});
  check(m.total() > 0, 'an abandoned call is counted at a guess');
}
{
  using(answers(json), 1);
  const err = await call('gemini-unpriced').then(() => '', (e: Error) => e.message);
  check(sent === 0 && /no price for gemini-unpriced/.test(err), 'a model without a price is not called', err);
}
{
  const m = using(answers(() => new Response('hi')), 1);
  check(await (await fetch('https://example.com/x')).text() === 'hi' && m.total() === 0, 'other hosts pass through uncounted');
}
console.log(`\nqa-spend: ${fails ? `${fails} FAIL` : 'all pass'}`);
process.exit(fails ? 1 : 0);
