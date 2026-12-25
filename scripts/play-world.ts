/**
 * scripts/play-world.ts
 *
 * Plays a World Story live against Gemini, off the endpoint, and prints each turn with what the engine refused and the
 * editor caught. Not a test: it is how prompts and stories are read before a person plays them.
 *
 *   GEMINI_API_KEY=… npx tsx scripts/play-world.ts <story dir> <lines file> [runs]
 *
 * The lines file holds one player line a row; "-" lets time pass. Runs go in parallel. AI_WORLD_MODEL picks the model.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { configFromEnv } from '../packages/ai/index.js';
import { createWorldAi } from '../packages/ai/world.js';
import { fold, worldFeed, type WorldEvent } from '../packages/world/index.js';
import { fileWorldLoader, playTurn } from '../server/worldTurn.js';
import { WORLD_TURN, meterSpend } from './spend.js';

const [dir, file, runs = '1'] = process.argv.slice(2);
const story = fileWorldLoader([dirname(dir)])(basename(dir));
if (!story) throw new Error(`no World Story in ${dir}`);
const lines = readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(Boolean);
meterSpend(lines.length * Number(runs) * WORLD_TURN);
const ai = createWorldAi(configFromEnv(process.env), process.env);
const total: number[] = [], first: number[] = [], spent: Record<string, number[]> = {};
let refused = 0, caught = 0, left = 0, lost = 0;
console.info = () => {};

async function run(n: number): Promise<string> {
  const out = [`\n══ run ${n} ══`], events: WorldEvent[] = [{ kind: 'WorldStarted', story: story!.id }];
  for (const line of lines) {
    const w = fold(story!, events);
    if (w.ended) { out.push(`[ended: ${w.ended.name}]`); break; }
    const t = Date.now();
    let began = 0;
    const e = await playTurn(story!, w, line === '-' ? null : line, ai, () => { began ||= Date.now() - t; }), took = Date.now() - t;
    total.push(took);
    if (began) first.push(began);
    if (!e) { lost++; out.push(`\n> ${line}\n[no turn, ${took} ms]`); continue; }
    for (const [k, v] of Object.entries(e.notes.ms)) (spent[k] ??= []).push(v);
    refused += e.notes.refused.length ? 1 : 0; caught += e.notes.caught.length ? 1 : 0; left += e.notes.left.length ? 1 : 0;
    const shown = worldFeed(story!, [...events, e]).slice(worldFeed(story!, events).length).filter(f => f.kind !== 'player').map(f => ('text' in f ? f.text : `[ending: ${f.name}]`));
    events.push(e);
    out.push(`\n> ${line}   [first words ${(began / 1000).toFixed(1)} s, all ${(took / 1000).toFixed(1)} s]\n${shown.join('\n\n')}`);
    out.push(`   = ${e.did.outcome}`);
    for (const p of e.did.newPeople) out.push(`   + ${p.name}: ${p.truth}`);
    if (e.did.happens) out.push(`   ~ ${e.did.happens}`);
    for (const f of e.learned) out.push(`   . ${f.subject}: ${f.text}`);
    if (e.did.signs.length) out.push(`   signs: ${e.did.signs.join(', ')}`);
    for (const v of e.verdicts) out.push(`   verdict: ${v.truth} ${v.right ? 'right' : 'wrong'}`);
    if (e.scenes.length) out.push(`   scenes: ${e.scenes.join(', ')}`);
    for (const r of e.notes.refused) out.push(`   refused: ${r}`);
    for (const p of e.notes.caught) out.push(`   caught ${p.kind}: "${p.quote}" ${p.why}`);
    for (const p of e.notes.left) out.push(`   LEFT ${p.kind}: "${p.quote}" ${p.why}`);
  }
  return out.join('\n');
}
const at = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))];
const texts = await Promise.all(Array.from({ length: Number(runs) }, (_, i) => run(i + 1)));
console.log(texts.join('\n'));
console.log(`\n${total.length} turns; first words p50 ${at(first, 0.5)} ms, p95 ${at(first, 0.95)} ms; whole turn p50 ${at(total, 0.5)} ms, p95 ${at(total, 0.95)} ms, max ${Math.max(...total)} ms; refused ${refused}, caught ${caught}, left ${left}, lost ${lost}`);
console.log(Object.entries(spent).map(([k, v]) => `${k} ${at(v, 0.5)}/${at(v, 0.95)}`).join(', '), '(p50/p95 ms)');
