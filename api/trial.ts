/**
 * api/trial.ts — TEMPORARY: three models play the same lines of Act 0, side by side. Delete it, with server/trial.ts
 * and its entries in vercel.json and tsconfig.server.json, once a model is chosen.
 *
 * Answers only on a Vercel preview, which sits behind Vercel's own login. GET is the page; POST checks a key or plays
 * one line. The page holds each game's log and sends it back, so nothing is stored.
 */
import { fileURLToPath } from 'node:url';
import { PAGE, trial } from '../server/trial.js';

const ROOTS = [fileURLToPath(new URL('../stories', import.meta.url))];
const open = () => process.env.VERCEL_ENV === 'preview';

export function GET(): Response {
  return open() ? new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }) : new Response('Not found', { status: 404 });
}

export async function POST(request: Request): Promise<Response> {
  if (!open()) return new Response('Not found', { status: 404 });
  return trial(await request.json(), process.env, ROOTS);
}
