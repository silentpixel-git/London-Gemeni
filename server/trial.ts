// The three-model trial behind api/trial.ts. TEMPORARY, like it.
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { JudgeReply, buildJudgePrompt } from '../packages/ai/prompts.js';
import { worldOver, type Send } from '../packages/ai/world.js';
import { Proposal, Reading, WorldEvent, fold, worldFeed } from '../packages/world/index.js';
import { fileWorldLoader, playTurn } from './worldTurn.js';

type Env = Record<string, string | undefined>;
interface Reply { text: string; input: number; output: number }
type Request1 = Parameters<Send>[0];

/** What is played, in order. The page sends a line's number, never a line of its own. Null lets time pass. */
export const LINES: (string | null)[] = [
  'What are you looking at, Holmes?',
  'Take the opera glass and study the old fellow by the cab rank',
  'He is an old soldier. The straight back and the stiff leg say so',
  null,
  'Look closely at the clergyman across the street',
  'Is there a woman selling flowers down there? What do you make of her?',
  'Offer Holmes a cigar and ask what went wrong at the bench',
  'He is an actor. That is greasepaint at his hairline',
];

/** Dollars per million tokens, [input, output], at list price. */
export const MODELS = {
  gemini: { name: 'Gemini 4 Helium', key: 'GEMINI_API_KEY', price: [1.5, 7.5], call: gemini },
  haiku: { name: 'Claude Haiku 5.5', key: 'ANTHROPIC_API_KEY', price: [0.1, 0.5], call: haiku },
  luna: { name: 'GPT-6 Luna', key: 'OPENAI_API_KEY', price: [0.1, 0.5], call: luna },
} as const;

async function gemini(key: string, r: Request1): Promise<Reply> {
  const res = await new GoogleGenAI({ apiKey: key }).models.generateContent({
    model: 'gemini-4-helium', contents: [{ role: 'user', parts: [{ text: r.user }] }],
    config: {
      systemInstruction: r.system, temperature: r.temperature, responseMimeType: 'application/json', responseJsonSchema: r.schema, maxOutputTokens: r.maxTokens,
      thinkingConfig: { thinkingBudget: 0 }, abortSignal: r.signal,
    },
  });
  const u = res.usageMetadata;
  return { text: res.text ?? '', input: u?.promptTokenCount ?? 0, output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0) };
}

// Neither of these takes a temperature of its own here: Haiku 5.5 refuses one, and Luna is kept to the same terms.
async function haiku(key: string, r: Request1): Promise<Reply> {
  const d = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
    model: 'claude-haiku-5-5', max_tokens: r.maxTokens, thinking: { type: 'disabled' }, system: r.system, messages: [{ role: 'user', content: r.user }],
    output_config: { format: { type: 'json_schema', schema: r.schema } },
  }, r.signal) as { content: { type: string; text?: string }[]; usage: { input_tokens: number; output_tokens: number } };
  return { text: d.content.find(b => b.type === 'text')?.text ?? '', input: d.usage.input_tokens, output: d.usage.output_tokens };
}

async function luna(key: string, r: Request1): Promise<Reply> {
  const d = await post('https://api.openai.com/v1/chat/completions', { authorization: `Bearer ${key}` }, {
    model: 'gpt-6-luna', max_completion_tokens: r.maxTokens, reasoning_effort: 'none', messages: [{ role: 'system', content: r.system }, { role: 'user', content: r.user }],
    response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: r.schema } },
  }, r.signal) as { choices: { message: { content: string | null } }[]; usage: { prompt_tokens: number; completion_tokens: number } };
  return { text: d.choices[0]?.message.content ?? '', input: d.usage.prompt_tokens, output: d.usage.completion_tokens };
}

async function post(url: string, headers: Record<string, string>, body: object, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 400)}`);
  return res.json();
}

/** The two strict dialects take no length limits and no dialect marker; Zod still holds the reply to them. */
export function plain(schema: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(schema, (k, v) => (k === '$schema' || k === 'minLength' ? undefined : v)));
}

/** An error as the page may show it: a provider can quote part of a key back. */
const said = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\b(sk-|AIza)[^\s"',}]*/g, '[key]').slice(0, 400);

const Body = z.union([
  z.object({ check: z.enum(['gemini', 'haiku', 'luna']) }).strict(),
  z.object({ play: z.enum(['gemini', 'haiku', 'luna']), line: z.number().int().min(0).max(LINES.length - 1), events: z.array(WorldEvent).max(LINES.length) }).strict(),
]);

export async function trial(raw: unknown, env: Env, roots: string[]): Promise<Response> {
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return Response.json({ error: 'bad request' }, { status: 400 });
  const body = parsed.data, model = MODELS['check' in body ? body.check : body.play], key = env[model.key]?.trim();
  if (!key) return Response.json({ error: `${model.key} is not set for this preview` });

  const count = { calls: 0, unfinished: 0, usd: 0 }, errors: string[] = [];
  const send: Send = async r => {
    count.calls++;
    try {
      const got = await model.call(key, { ...r, schema: plain(r.schema) });
      count.usd += (got.input * model.price[0] + got.output * model.price[1]) / 1e6;
      return got.text;
    } catch (err) {
      count.unfinished++;
      // The slower of two tries is stopped on purpose; that is no error.
      if (!r.signal.aborted || (r.signal.reason as Error | undefined)?.name === 'TimeoutError') errors.push(said(err));
      throw err;
    }
  };

  if ('check' in body) {
    // With the game's own reply shapes, so that a shape a provider refuses is found here, and is ready for the first turn.
    const t = Date.now();
    await Promise.allSettled([Proposal, z.object({ passage: z.string() }), Reading, JudgeReply].map(s => send({
      system: 'Fill every field as briefly as you can. Lists are empty.', user: 'A test.', schema: z.toJSONSchema(s) as Record<string, unknown>, temperature: 0, maxTokens: 400, signal: AbortSignal.timeout(45_000),
    })));
    return Response.json({ ok: !errors.length, ms: Date.now() - t, usd: count.usd, ...(errors.length ? { error: errors[0] } : {}) });
  }

  const story = fileWorldLoader(roots)('whitechapel_open');
  if (!story) return Response.json({ error: 'the story is not in this deployment' });
  const events: WorldEvent[] = body.events.length ? body.events : [{ kind: 'WorldStarted', story: story.id }];
  const w = fold(story, events);
  if (w.ended) return Response.json({ ended: true });
  const ai = worldOver(send, async (input, signal) => {
    const p = buildJudgePrompt(input);
    const r = JudgeReply.parse(JSON.parse(await send({ system: p.system, user: p.user, schema: p.responseSchema, temperature: 0, maxTokens: 1_024, signal: AbortSignal.any([AbortSignal.timeout(7_000), ...(signal ? [signal] : [])]) })));
    return !r.onSubject ? null : !r.answers ? 'unanswered' : r.agrees ? 'right' : 'wrong';
  });
  const t = Date.now();
  const e = await playTurn(story, w, LINES[body.line], ai).catch((err: unknown) => { errors.push(said(err)); return null; });
  const ms = Date.now() - t;
  if (!e) return Response.json({ ms, ...count, errors, error: 'no turn came' });
  const shown = worldFeed(story, [...events, e]).slice(worldFeed(story, events).length).flatMap(f => (f.kind !== 'player' && 'text' in f ? [f.text] : []));
  return Response.json({
    ms, steps: e.notes.ms, ...count, errors, shown, events: [...events, e], refused: e.notes.refused, caught: e.notes.caught, left: e.notes.left,
    verdicts: e.verdicts.map(v => (v.right ? 'right' : 'wrong')),
  });
}

export const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Model trial</title>
<style>
body{font:16px/1.5 Georgia,serif;margin:0;padding:24px;background:#f6f2e9;color:#241f18}h1{margin:0 0 4px;font-size:26px}p{margin:0 0 10px}
button{font:inherit;padding:8px 16px;margin:8px 8px 16px 0;background:#241f18;color:#fff;border:0;border-radius:4px;cursor:pointer}button:disabled{opacity:.4;cursor:default}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;background:#fff}th,td{border:1px solid #d9d0bd;padding:8px 12px;text-align:left;vertical-align:top}
#sum td,#sum th,#keys td{font-family:system-ui,sans-serif;font-size:14px}h2{font-size:18px;margin:28px 0 8px}.row{display:grid;grid-template-columns:repeat(3,minmax(260px,1fr));gap:12px}
.cell{background:#fff;border:1px solid #d9d0bd;padding:12px}.cell b{font:600 13px system-ui,sans-serif}.meta{font:13px/1.45 system-ui,sans-serif;color:#665c4c}.bad{color:#a1260d}
</style>
<h1>Three models, one evening</h1>
<p class="meta">Each model plays the same ${LINES.length} lines of Act 0 as its own game. A run costs about $0.20 at list price, nearly all of it Gemini. Nothing is saved: take a screenshot before you leave.</p>
<button id="check">1. Check the keys</button><button id="play" disabled>2. Play the ${LINES.length} lines</button>
<div class="wrap"><table id="keys"></table></div><div class="wrap"><table id="sum"></table></div><div id="out" class="wrap"></div>
<script>
const M=${JSON.stringify(Object.fromEntries(Object.entries(MODELS).map(([id, m]) => [id, m.name])))},L=${JSON.stringify(LINES)};
const $=id=>document.getElementById(id),el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const post=async b=>{try{const r=await fetch('/api/trial',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});return r.headers.get('content-type')?.includes('json')?await r.json():{error:'HTTP '+r.status}}catch(e){return{error:String(e)}}};
const row=(t,cells,h)=>{const tr=t.appendChild(el('tr'));cells.forEach(c=>tr.append(el(h?'th':'td',null,c)))};
const s=ms=>(ms/1000).toFixed(1)+' s',mid=a=>{const b=[...a].sort((x,y)=>x-y),n=b.length;return n?s(n%2?b[(n-1)/2]:(b[n/2-1]+b[n/2])/2):'–'};
let good=[];
$('check').onclick=async()=>{$('check').disabled=true;$('play').disabled=true;$('keys').replaceChildren();row($('keys'),['Key','Result'],1);
 const r=await Promise.all(Object.keys(M).map(async m=>{const x=await post({check:m});row($('keys'),[M[m],x.ok?'Works':'Failed: '+x.error]);return x.ok&&m}));
 good=Object.keys(M).filter(m=>r.includes(m));$('check').disabled=false;$('play').disabled=!good.length};
$('play').onclick=async()=>{$('check').disabled=$('play').disabled=true;$('out').replaceChildren();const all=Object.fromEntries(good.map(m=>[m,[]]));
 const cells=L.map(l=>{$('out').append(el('h2',null,'> '+(l??'(let time pass)')));const d=$('out').appendChild(el('div','row'));return Object.fromEntries(good.map(m=>{const c=d.appendChild(el('div','cell'));c.append(el('b',null,M[m]),el('p','meta','…'));return[m,c]}))});
 const total=()=>{const t=$('sum');t.replaceChildren();row(t,['Model','Turns','Middle wait','Longest','Decide','Write','Check','Refused','Mistakes caught','Mistakes left','Lost','Cost'],1);
  good.forEach(m=>{const a=all[m],k=a.filter(x=>x.shown),n=f=>k.filter(x=>x[f].length).length,st=j=>mid(k.map(x=>x.steps[j]).filter(Boolean));
   row(t,[M[m],a.length,mid(a.map(x=>x.ms)),a.length?s(Math.max(...a.map(x=>x.ms))):'–',st('propose'),st('write'),st('check'),n('refused'),n('caught'),n('left'),a.length-k.length,'$'+a.reduce((q,x)=>q+(x.usd||0),0).toFixed(4)])})};
 await Promise.all(good.map(async m=>{let events=[];for(let i=0;i<L.length;i++){const c=cells[i][m];c.lastChild.textContent='playing…';const x=await post({play:m,line:i,events});c.lastChild.remove();
  if(x.ended){c.append(el('p','meta','The act had already ended.'));continue}
  if(x.events)events=x.events;all[m].push({ms:0,...x});total();
  c.append(el('p','meta',(x.ms?s(x.ms):'')+(x.verdicts?.length?' · judged '+x.verdicts.join(', '):'')+(x.calls?' · '+x.calls+' calls':'')));
  if(x.error)c.append(el('p','bad',x.error));(x.shown||[]).forEach(p=>c.append(el('p',null,p)));
  (x.refused||[]).forEach(r=>c.append(el('p','meta','Refused: '+r)));(x.left||[]).forEach(r=>c.append(el('p','meta bad','Mistake left ('+r.kind+'): '+r.why)));
  if(x.errors?.length)c.append(el('p','meta bad',x.errors.join(' | ')))}}));
 $('check').disabled=$('play').disabled=false};
</script></html>`;
