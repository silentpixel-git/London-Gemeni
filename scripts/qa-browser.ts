/**
 * scripts/qa-browser.ts — the Phase 4 acceptance check (docs/engine-rebuild-plan.md §4):
 * Acts 0–I of a Story played in the browser through the real UI, and the same
 * Investigation resumed in a second browser rendering identically.
 *
 * Everything real except the network edges: the Vite dev server serves the
 * actual app, Chromium runs the actual client, and every POST /api/turn is
 * answered by the actual server/turn.ts handleTurn (memory store, stress
 * fixture). Only these are stood in for, in-process:
 *   - Supabase auth and REST (a fake guest session; the investigations list)
 *   - the AI: a scripted selection per typed line (exact commands take the
 *     engine's own fast path) and a narrator that speaks the turn's Beats
 *     and Facts verbatim, so every check reads authored text.
 * No key, no Supabase project, no production code path special-cased.
 *
 *   npx tsx scripts/qa-browser.ts [--screens]     exit 1 on any FAIL
 * --screens writes screenshots to $QA_SCREENS_DIR (default: ./qa-screens).
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { NarrationResult, Selection } from '../packages/schema/index.js';
import type { Ai } from '../packages/ai/types.js';
import { memoryStore } from '../server/investigationStore.js';
import { fileStoryLoader, handleTurn, type TurnDeps } from '../server/turn.js';

// Playwright is not a repo dependency: the cloud image ships it globally, and
// require (unlike import) resolves the global install. Typed loosely on purpose.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Page = any;
type BrowserContext = any;
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: any };
/* eslint-enable @typescript-eslint/no-explicit-any */

const PORT = 3123;
const ORIGIN = `http://localhost:${PORT}`;
const SUPABASE = 'https://qa.supabase.test';
const SCREENS = process.argv.includes('--screens') ? (process.env.QA_SCREENS_DIR ?? 'qa-screens') : null;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) pass++; else fail++;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${ok || !detail ? '' : `\n       ${detail}`}`);
}

// ── The server, in-process ──────────────────────────────────────────────────

const SELECTIONS: Record<string, Selection> = {
  'ask the woman in oilskins about the barrels': { kind: 'intent', verb: 'ask', person: 'oilskin_woman', topic: 'cargo_was_barrels' },
  "read the keeper's log": { kind: 'intent', verb: 'read', target: 'keeper_log' },
  'ask orrin about the cargo': { kind: 'intent', verb: 'ask', person: 'orrin', topic: 'cargo_was_barrels' },
  'open the tackle chest': { kind: 'intent', verb: 'open', target: 'tackle_chest' },
  'take the store key': { kind: 'intent', verb: 'take', target: 'store_key' },
  'read the oil cask': { kind: 'intent', verb: 'read', target: 'oil_cask' },
};
const ai: Ai = {
  async select(input) {
    const s = SELECTIONS[input.text];
    if (!s) throw new Error(`qa-browser: no scripted selection for ${JSON.stringify(input.text)}`);
    return s;
  },
  async *narrate(ctx) {
    const said = [...ctx.beats, ...ctx.facts.map(f => f.voice ?? f.statement)];
    const result: NarrationResult = { prose: said.join(' ') || 'Nothing comes of it.', observations: [] };
    yield { kind: 'text', delta: result.prose };
    yield { kind: 'done', result };
  },
};
const store = memoryStore();
const listed: Array<{ id: string; name: string; story_id: string; updated_at: string }> = [];
const deps: TurnDeps = {
  store: {
    ...store,
    async create(storyId, name, ownerId) {
      const r = await store.create(storyId, name, ownerId);
      listed.unshift({ id: r.id, name, story_id: storyId, updated_at: new Date().toISOString() });
      return r;
    },
  },
  ai,
  loadStory: fileStoryLoader([join('stories'), join('packages', 'schema', 'fixtures')]),
  ownerId: 'qa-guest',
  gate: () => ({ ok: true, inventions: [] }),
};

const GUEST = {
  id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', is_anonymous: true,
  app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
};
const SESSION = {
  access_token: 'qa-token', refresh_token: 'qa-refresh', token_type: 'bearer',
  expires_in: 3600 * 24 * 365, expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365, user: GUEST,
};

let turnsServed = 0;
async function wire(context: BrowserContext, signedIn = false) {
  const user = signedIn ? { ...GUEST, is_anonymous: false, email: 'qa@example.com' } : GUEST;
  await context.addInitScript((session: string) => {
    if (session) localStorage.setItem('sb-qa-auth-token', session);
  }, signedIn ? JSON.stringify({ ...SESSION, user }) : '');
  await context.route('**/api/turn', async route => {
    const req = route.request();
    const res = await handleTurn(new Request(`${ORIGIN}/api/turn`, { method: 'POST', body: req.postData() ?? '' }), deps);
    const body = await res.text();
    turnsServed++;
    await route.fulfill({ status: res.status, contentType: 'application/x-ndjson', body });
  });
  await context.route(`${SUPABASE}/**`, async route => {
    const url = new URL(route.request().url());
    const json = (status: number, data: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/auth/v1/signup') return json(200, SESSION);
    if (url.pathname === '/auth/v1/user') return json(200, user);
    if (url.pathname === '/auth/v1/token') return json(200, SESSION);
    if (url.pathname.startsWith('/auth/v1/')) return json(200, {});
    if (url.pathname === '/rest/v1/profiles') return json(200, { display_name: 'Watson' });
    if (url.pathname === '/rest/v1/investigations') {
      if (route.request().method() === 'DELETE') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '');
        listed.splice(listed.findIndex(r => r.id === id), 1);
        return route.fulfill({ status: 204, body: '' });
      }
      return json(200, listed);
    }
    return json(200, []);
  });
}

// ── The page ────────────────────────────────────────────────────────────────

const feedText = (page: Page) => page.locator('[data-feed]').innerText();
const sidebarText = (page: Page) => page.locator('aside[aria-label="Case sidebar"]').innerText();

async function settle(page: Page) {
  // A turn is done when the server has answered and the feed has stopped changing.
  let last = '';
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const now = await feedText(page);
    if (now === last && !(await page.getByText(/\.\.\.$/).first().isVisible().catch(() => false))) return;
    last = now;
  }
}

async function say(page: Page, text: string) {
  const before = turnsServed;
  const input = page.locator('form input[type="text"]');
  await input.fill(text);
  await input.press('Enter');
  for (let i = 0; i < 100 && turnsServed === before; i++) await page.waitForTimeout(50);
  await settle(page);
}

async function shot(page: Page, name: string) {
  if (!SCREENS) return;
  mkdirSync(SCREENS, { recursive: true });
  await page.screenshot({ path: join(SCREENS, `${name}.png`) });
}

// ── Run ─────────────────────────────────────────────────────────────────────

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
  env: { ...process.env, VITE_SUPABASE_URL: SUPABASE, VITE_SUPABASE_ANON_KEY: 'qa-anon', VITE_DEFAULT_STORY: 'stress' },
  stdio: ['ignore', 'pipe', 'pipe'],
  // Its own process group, so stopping it also stops the vite under npx.
  detached: true,
});
// Drain the pipes (a full pipe stalls the server); keep the tail for a failure report.
let viteLog = '';
const keepLog = (d: Buffer) => { viteLog = (viteLog + d.toString()).slice(-8000); };
vite.stdout.on('data', keepLog);
vite.stderr.on('data', keepLog);
vite.on('exit', code => { if (code !== null && code !== 0) console.error(`vite exited ${code}\n${viteLog}`); });
const stop = () => { try { process.kill(-vite.pid!, 'SIGTERM'); } catch { /* gone */ } };
process.on('exit', stop);
for (let i = 0; ; i++) {
  try { if ((await fetch(ORIGIN)).ok) break; } catch { /* not up yet */ }
  if (i > 120) { console.error('vite did not start'); process.exit(1); }
  await new Promise(r => setTimeout(r, 500));
}

const browser = await chromium.launch({ channel: process.env.QA_BROWSER_CHANNEL });
try {
  const a = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await wire(a);
  const pageA = await a.newPage();
  pageA.setDefaultTimeout(8000);
  const errors: string[] = [];
  pageA.on('pageerror', e => errors.push(String(e)));
  await pageA.clock.install();
  await pageA.goto(ORIGIN);

  await pageA.getByRole('button', { name: 'Log in', exact: true }).click();
  await pageA.getByPlaceholder('your@email.com').waitFor();
  await pageA.keyboard.press('Escape');
  check('cover and login do not advance the game', turnsServed === 0);
  await pageA.getByRole('button', { name: 'Start new game' }).click();
  await pageA.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageA);
  check('the opening is narrated in the feed, headed by its act and location',
    (await feedText(pageA)).includes('The Jetty') && (await feedText(pageA)).includes('The relief boat leaves you'));
  check('the sidebar shows the opening location, people and exits from the view',
    /The Jetty/.test(await sidebarText(pageA)) && /The Keepers' Kitchen/.test(await sidebarText(pageA)));
  await shot(pageA, '1-opening');

  // Act 0
  await say(pageA, 'kitchen');
  check('an exact command (an exit name) moves the player', /The Keepers' Kitchen/.test((await sidebarText(pageA)).split('\n').slice(0, 3).join(' ')));
  check('a person is listed by alias until introduced', (await sidebarText(pageA)).includes('the woman in oilskins'));
  await say(pageA, 'ask the woman in oilskins about the barrels');
  check('the player line and the answer both reach the feed', (await feedText(pageA)).includes('ask the woman in oilskins about the barrels'));
  await say(pageA, "read the keeper's log");
  const act1Feed = await feedText(pageA);
  check('reading the log enters act 1: the feed carries the new act heading', /THE KITCHEN|The Kitchen/.test(act1Feed), act1Feed.slice(-400));
  check('the document introduction names her in the sidebar', (await sidebarText(pageA)).includes('Ines Tarrow'), await sidebarText(pageA));
  await shot(pageA, '2-act1');

  // Act I
  for (const line of ['jetty', 'ask orrin about the cargo', 'open the tackle chest', 'take the store key']) await say(pageA, line);
  check('act 1 play: the store key, taken from the opened chest, is carried', (await sidebarText(pageA)).includes('store key'), await sidebarText(pageA));
  for (const line of ['kitchen', 'store']) await say(pageA, line);
  check('…and entering the oil store snaps it into the lock (a Rule takes it)', !(await sidebarText(pageA)).includes('store key'));
  await say(pageA, 'read the oil cask');
  if (process.env.QA_DEBUG) {
    for (const e of (await store.load(listed[0].id))!.events) {
      const k = e.payload.kind;
      if (k === 'TurnReceived' || k === 'IntentRejected' || k === 'IntentSelected' || k === 'OpenBlocked' || k === 'Opened' || k === 'Taken') console.log('   ', e.turn, JSON.stringify(e.payload));
    }
  }
  // A world event: waiting in the kitchen sets the kettle singing, shown word for word under the clock.
  for (const line of ['kitchen', 'wait']) await say(pageA, line);
  check('a world event is shown word for word after the turn\'s prose', (await feedText(pageA)).includes('The kettle begins to sing on the range.'));
  await shot(pageA, '2a-world');

  // A hint: the lightbulb asks, the hint lands in the feed in the narrator's voice, and nothing else moves.
  const clockBefore = (await sidebarText(pageA)).match(/\d+\.\d\d [ap]m/)?.[0];
  await pageA.getByRole('button', { name: 'Gather your thoughts' }).click();
  await pageA.getByText('The cook has been here longest').first().waitFor({ timeout: 10000 });
  await settle(pageA);
  check('the lightbulb shows a hint in the feed, and the clock does not move', (await sidebarText(pageA)).match(/\d+\.\d\d [ap]m/)?.[0] === clockBefore, clockBefore);
  await shot(pageA, '2b-hint');
  check('no page errors while playing', errors.length === 0, errors.join('\n'));

  // The diary
  await pageA.getByRole('button', { name: /diary/i }).first().click();
  const diary = pageA.getByRole('dialog').filter({ hasText: 'Diary' });
  await diary.waitFor();
  await diary.getByRole('tab', { name: /evidence/i }).click().catch(async () => { await diary.getByText('Evidence').first().click(); });
  await pageA.waitForTimeout(200);
  const diaryText = await diary.innerText();
  check('the diary lists the clues found, by name', /clue|Crane|Oil/i.test(diaryText) && !diaryText.includes('No evidence yet'), diaryText.slice(0, 400));
  await shot(pageA, '3-diary');
  await pageA.keyboard.press('Escape');
  await pageA.waitForTimeout(300);

  const id = listed[0].id;
  const finalA = await feedText(pageA);
  const sideA = await sidebarText(pageA);

  // A second browser on the same Investigation
  const b = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await wire(b, true);
  const pageB = await b.newPage();
  if (process.env.QA_DEBUG) {
    pageB.on('console', (m: { text(): string }) => console.log('   B console:', m.text()));
    pageB.on('pageerror', (e: unknown) => console.log('   B error:', String(e)));
  }
  await pageB.goto(ORIGIN);
  await pageB.getByRole('button', { name: 'Continue game' }).click();
  if (process.env.QA_DEBUG) { await pageB.waitForTimeout(4000); console.log('   B body:', (await pageB.locator('body').innerText()).slice(0, 600)); }
  await pageB.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageB);
  check('a second browser resumes the investigation and renders the feed identically', (await feedText(pageB)) === finalA,
    `A ${finalA.length} chars, B ${(await feedText(pageB)).length} chars`);
  check('…and the sidebar identically', (await sidebarText(pageB)) === sideA);
  await shot(pageB, '4-second-browser');
  await pageB.getByRole('button', { name: /^Account and settings/ }).click();
  await pageB.waitForTimeout(300);
  await shot(pageB, '4a-account-menu');
  await pageB.keyboard.press('Escape');
  await pageB.setViewportSize({ width: 390, height: 844 });
  await pageB.waitForTimeout(300);
  await shot(pageB, '5-phone');

  // Reload in the first browser: resume, not a new game
  await pageA.reload();
  await pageA.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageA);
  check('a reload resumes the same investigation, identical feed', (await feedText(pageA)) === finalA);

  // Back to the main menu and into the same investigation again
  await pageA.getByRole('button', { name: /^Account and settings/ }).click();
  await pageA.getByRole('button', { name: 'Back to main menu' }).click();
  const continueGame = pageA.getByRole('button', { name: 'Continue game' });
  await continueGame.waitFor({ timeout: 15000 });
  await shot(pageA, '7-main-menu');
  await pageA.reload();
  await continueGame.waitFor({ timeout: 15000 });
  check('the main menu stays after a reload', await pageA.locator('[data-feed]').count() === 0);
  await continueGame.click();
  await pageA.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageA);
  check('back to the main menu and Continue game resumes the identical feed', (await feedText(pageA)) === finalA);

  // Idle Ticks
  const ticksBefore = (await store.load(id))!.events.filter(e => e.payload.kind === 'TickResolved').length;
  await pageA.clock.fastForward(130_000);
  for (let i = 0; i < 40 && turnsServed > 0; i++) {
    if ((await store.load(id))!.events.filter(e => e.payload.kind === 'TickResolved').length > ticksBefore) break;
    await pageA.waitForTimeout(100);
  }
  const ticksAfter = (await store.load(id))!.events.filter(e => e.payload.kind === 'TickResolved').length;
  check('two idle minutes with no input send one Tick', ticksAfter === ticksBefore + 1, `${ticksBefore} → ${ticksAfter}`);

  // Going back from a line, and returning to what was left
  // A page of its own: the one above runs on a stopped clock.
  const d = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await wire(d, true);
  const pageD = await d.newPage();
  pageD.setDefaultTimeout(8000);
  await pageD.goto(ORIGIN);
  await pageD.getByRole('button', { name: 'Continue game' }).click();
  await pageD.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageD);
  const input = pageD.locator('form input[type="text"]').last();
  const goBacks = pageD.getByRole('button', { name: 'Go back to here' });
  const beforeBack = await feedText(pageD);
  const typed = (await store.load(id))!.events.filter(e => e.payload.kind === 'TurnReceived').length;
  check('every line the player typed can be gone back to', typed > 5 && await goBacks.count() === typed, `${typed} lines, ${await goBacks.count()} buttons`);
  await goBacks.first().focus();
  await pageD.keyboard.press('Shift+Tab');
  await pageD.keyboard.press('Tab');
  await pageD.waitForTimeout(250);
  check('…and the button shows when the keyboard reaches it', await goBacks.first().evaluate((el: Element) => document.activeElement === el && getComputedStyle(el).opacity === '1'));
  const keyLine = pageD.locator('[data-line]').filter({ hasText: 'take the store key' });
  await keyLine.hover();
  await pageD.waitForTimeout(250);
  await shot(pageD, '9-go-back');
  await keyLine.getByRole('button', { name: 'Go back to here' }).click();
  await pageD.getByText(/^Back at \d+\.\d\d [ap]m\. What you left is kept under Investigations\.$/).waitFor({ timeout: 5000 }).catch(() => {});
  check('going back says where the story stands and where the rest is kept', await pageD.getByText('What you left is kept under Investigations.').count() === 1);
  await shot(pageD, '9a-gone-back');
  await settle(pageD);
  const backFeed = await feedText(pageD);
  check('the feed stops before the line, and the line is in the command box to change',
    beforeBack.startsWith(backFeed.trimEnd()) && backFeed.includes('open the tackle chest') && !backFeed.includes('take the store key') && await input.inputValue() === 'take the store key', backFeed.slice(-200));
  check('the store key is no longer carried, as at that moment', /Carried\s+Nothing carried/i.test(await sidebarText(pageD)), await sidebarText(pageD));
  await pageD.reload();
  await pageD.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await settle(pageD);
  check('a reload shows the same moment', (await feedText(pageD)) === backFeed);
  await input.fill('something half written');
  const investigations = pageD.getByRole('dialog').filter({ hasText: 'Investigations' });
  const openList = async () => { await pageD.getByRole('button', { name: /^Account and settings/ }).click(); await pageD.getByRole('button', { name: /investigations/i }).click(); await investigations.waitFor(); };
  await openList();
  check('what was left is listed with the game, by its time and last line', /Left at \d+\.\d\d [ap]m, after “wait”/.test(await investigations.innerText()), await investigations.innerText());
  await pageD.waitForTimeout(300);
  await shot(pageD, '9b-left');
  await investigations.getByRole('button', { name: /^Return/ }).click();
  await investigations.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  await settle(pageD);
  check('Return brings all of it back and closes the window', (await feedText(pageD)) === beforeBack && !(await investigations.isVisible()));
  check('…and empties the command box, whose line belonged to the moment left', await input.inputValue() === '', await input.inputValue());

  // From an ending: a game played to its end here, opened in the browser.
  const post = (body: object) => handleTurn(new Request(`${ORIGIN}/api/turn`, { method: 'POST', body: JSON.stringify(body) }), {
    ...deps, ai: { ...ai, select: async i => (i.text === 'it was the housekeeper' ? { kind: 'intent', verb: 'deduce', facts: [], person: 'housekeeper' } : { kind: 'intent', verb: 'look' }) } }).then(r => r.text());
  await post({ start: { storyId: 'toy', name: 'Played out' } });
  const over = listed[0].id;
  await post({ investigationId: over, text: 'look' });
  await post({ investigationId: over, text: 'it was the housekeeper' });
  await openList();
  await investigations.getByRole('button', { name: /Played out/ }).first().click();
  await investigations.waitFor({ state: 'hidden', timeout: 5000 });
  await settle(pageD);
  check('an ended game has no command box', await input.count() === 0);
  await pageD.locator('[data-line]').filter({ hasText: 'it was the housekeeper' }).getByRole('button', { name: 'Go back to here' }).click();
  await settle(pageD);
  check('going back from the ending gives it back, with the line in it', await input.count() === 1 && await input.inputValue() === 'it was the housekeeper');
  await openList();
  await investigations.getByRole('button', { name: /^Return/ }).click();
  await settle(pageD);
  check('and the ending can be returned to', await input.count() === 0);

  const THOUGHT = 'Three dark nights, and nobody on the mainland thought to ask why.';
  // The reveal, with motion on: every frame of the opening, whose prose has a thought after it.
  const c = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'no-preference' });
  await wire(c);
  const pageC = await c.newPage();
  await pageC.goto(ORIGIN);
  // Evaluated as strings: tsx wraps a named function in a helper the page does not have.
  await pageC.evaluate(`{
    window.seen = [];
    const look = () => {
      const feed = document.querySelector('[data-feed]');
      if (feed) seen.push([feed.innerText, feed.querySelectorAll('span[style*="opacity"]').length, document.querySelector('main[data-phase]')?.dataset.phase ?? '']);
      requestAnimationFrame(look);
    };
    look();
  }`);
  await pageC.getByRole('button', { name: 'Start new game' }).click();
  await pageC.getByText('The relief boat leaves you').first().waitFor({ timeout: 15000 });
  await shot(pageC, '8-revealing');
  await pageC.getByText(THOUGHT).first().waitFor({ timeout: 15000 });
  await settle(pageC);
  const frames = (await pageC.evaluate('seen')) as Array<[string, number, string]>;
  const proseIn = (t: string) => /The relief boat[^]*?(?=\n|$)/.exec(t)?.[0].trim() ?? '';
  const opening = proseIn(frames.at(-1)![0]);
  check('the fog closes over the front page, and no word of the opening comes in behind it',
    frames.some(([,, phase]) => phase === 'closing') && frames.every(([t,, phase]) => phase !== 'closing' || !t));
  check('…it lifts as the opening comes in, and leaves nothing over the game',
    frames.some(([t,, phase]) => phase === 'lifting' && !!proseIn(t))
      && await pageC.locator('main[data-phase]').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  const steps = [...new Set(frames.map(([t]) => proseIn(t)))].filter(Boolean);
  check('prose with a thought after it comes in word by word, each word fading',
    steps.length > 8 && steps.every(x => opening.startsWith(x)) && frames.some(([, fading]) => fading > 0), JSON.stringify(steps));
  check('…the thought waits for its last word', frames.at(-1)![0].includes(THOUGHT) && frames.every(([t]) => !t.includes('Three dark') || proseIn(t) === opening), frames.at(-1)![0]);
  const thoughtIn = (t: string) => /Three dark nights[^\n]*/.exec(t)?.[0].trim() ?? '';
  const thoughtSteps = [...new Set(frames.map(([t]) => thoughtIn(t)))].filter(Boolean);
  check('…then comes in word by word itself', thoughtSteps.length > 4 && thoughtSteps.every(x => THOUGHT.startsWith(x)), JSON.stringify(thoughtSteps));
  check('…who is here comes after it', frames.every(([t]) => !/ (is|are) here\./.test(t) || t.includes(THOUGHT)) && / (is|are) here\./.test(frames.at(-1)![0]), frames.at(-1)![0]);
  check('…and nothing is left half faded', frames.at(-1)![1] === 0);

  await pageC.locator('form input[type="text"]').fill('kitchen');
  await pageC.locator('form input[type="text"]').press('Enter');
  await pageC.locator('[data-feed] span[style*="opacity"]').first().waitFor();
  const skipped = await pageC.evaluate(`(async () => {
    const feed = document.querySelector('[data-feed]');
    const before = feed.innerText.length;
    feed.querySelector('span[style*="opacity"]').click();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { before, after: feed.innerText.length, fading: feed.querySelectorAll('span[style*="opacity"]').length };
  })()`) as { before: number; after: number; fading: number };
  await settle(pageC);
  check('a click brings out the rest at once', skipped.fading === 0 && skipped.after > skipped.before && skipped.after === (await feedText(pageC)).length, JSON.stringify(skipped));
  await pageC.reload();
  await pageC.getByText(THOUGHT).first().waitFor({ timeout: 15000 });
  check('a loaded feed is there whole, not revealed again', await pageC.locator('[data-feed] span[style*="opacity"]').count() === 0);
} finally {
  await browser.close();
  stop();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
