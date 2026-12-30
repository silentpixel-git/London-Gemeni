/**
 * hooks/useInvestigation.ts
 *
 * The game's state on the client after the cut-over (plan §4 Phase 4). The
 * server owns the Investigation (ADR-0001); this hook only holds what it last
 * said: the feed, the PlayerView, and the prose streaming for the turn in
 * flight. Nothing here knows a Story.
 *
 *  - One request at a time (the server refuses a second with 409 anyway).
 *  - A turn's `done.feed` replaces whatever streamed; a resume replaces the
 *    whole feed. Both come from the server's feedOf, so a reload or a second
 *    browser renders exactly what was seen.
 *  - Idle Ticks: after IDLE_TICK_MS with no key pressed and no turn, while the
 *    tab is visible, the world moves on; at most MAX_IDLE_TICKS in a row until
 *    the player acts again, so an abandoned tab does not narrate forever.
 *  - The last opened Investigation is remembered per browser and resumed on load.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FeedItem, LeftPath, PlayerView } from '../packages/schema/index.js';
import { InvestigationRepository, type InvestigationSummary } from '../services/InvestigationRepository';
import { postTurn, TurnRefused, type TurnBody, type TurnLine } from '../services/turnClient';

/** The Story a new Investigation starts on. */
const DEFAULT_STORY: string = import.meta.env.VITE_DEFAULT_STORY || 'whitechapel_open';
const IDLE_TICK_MS = 120_000;
const MAX_IDLE_TICKS = 3;
const IDLE_POLL_MS = 5_000;
const LAST_KEY = 'lb:lastInvestigation';

/** The turn in flight: the player's line at once, then prose as it streams. */
interface Pending { player?: string; text: string }

function remember(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch { /* storage unavailable: nothing to remember */ }
}
function recall(): string | null {
  try { return localStorage.getItem(LAST_KEY); } catch { return null; }
}

/** The feed plus the turn in flight, as feed items: what NarrativeFeed renders. */
function historyFrom(feed: FeedItem[], pending: Pending | null): FeedItem[] {
  if (!pending) return feed;
  return [
    ...feed,
    ...(pending.player !== undefined ? [{ kind: 'player' as const, text: pending.player }] : []),
    { kind: 'prose', text: pending.text },
  ];
}

export type Entry = { start: string } | { resume: string } | 'picker' | 'reload';

export function useInvestigation({ userId, entry = 'reload' }: { userId: string | null; entry?: Entry }) {
  const initialEntry = useRef(entry);
  const [investigationId, setInvestigationId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [feed, setFeed] = useState<FeedItem[]>([]);
  /** How much of the feed was loaded rather than played (NarrativeFeed draws it whole). */
  const [loaded, setLoaded] = useState({ count: 0 });
  /** Where the player went back from, for the Investigations window to return to. */
  const [left, setLeft] = useState<LeftPath[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [view, setView] = useState<PlayerView | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [investigations, setInvestigations] = useState<InvestigationSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Initial load for this user finished (list fetched, last Investigation resumed or not). */
  const [isReady, setIsReady] = useState(false);
  /** Whether POST /api/turn answered the last request: the header's Engine dot. null before the first. */
  const [engineOk, setEngineOk] = useState<boolean | null>(null);
  /** Sound ids the server named for the latest turn (empty after a resume, so nothing replays). */
  const [cues, setCues] = useState<string[]>([]);
  /** Counts the turns that added to the diary, so each one can raise its toast. */
  const [diaryNoted, setDiaryNoted] = useState(0);

  const busy = useRef(false);
  const idRef = useRef<string | null>(null);
  const lastActivity = useRef(Date.now());
  const idleTicks = useRef(0);

  const open = useCallback((id: string | null, nextName: string) => {
    idRef.current = id;
    setInvestigationId(id);
    setName(nextName);
    remember(id);
  }, []);

  const refreshList = useCallback(async () => {
    try { setInvestigations(await InvestigationRepository.list()); }
    catch (err) { console.error('investigations list:', err); }
  }, []);

  /** Run one request; false when another is in flight or it was refused. */
  const run = useCallback(async (body: TurnBody, player?: string): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setIsBusy(true);
    setError(null);
    const isTick = 'tick' in body;
    // A hint is answered whole, in one line: nothing streams, so there is no turn in flight to show.
    if (!isTick && !('hint' in body)) setPending({ player, text: '' });
    let resync = false;
    let ok = true;
    const onLine = (line: TurnLine) => {
      if (line.kind === 'turn') {
        if ('start' in body) open(line.investigationId, body.start.name);
        setCues(line.cues);
        if (line.diary) setDiaryNoted(n => n + 1);
      } else if (line.kind === 'text') {
        setPending(p => ({ player: p?.player, text: (p?.text ?? '') + line.delta }));
      } else if (line.kind === 'done') {
        setFeed(f => [...f, ...line.feed]);
        setView(line.view);
        setPending(null);
      } else if (line.kind === 'error') {
        // The server says what became of the turn; fetch the canonical feed.
        resync = true;
        setError(line.message);
      }
    };
    try {
      await postTurn(body, onLine);
      setEngineOk(true);
    } catch (err) {
      ok = false;
      // A refusal (busy, not found, signed out) is the endpoint answering; anything else is it not.
      setEngineOk(err instanceof TurnRefused && err.status < 500);
      setPending(null);
      if (err instanceof TurnRefused && err.status === 409) {
        if (!isTick) setError('The last turn is still being written. Try again in a moment.');
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      busy.current = false;
      setIsBusy(false);
      lastActivity.current = Date.now();
    }
    if (resync && idRef.current) {
      setPending(null);
      await resume(idRef.current, true); // eslint-disable-line @typescript-eslint/no-use-before-define
    }
    return ok;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Everything as the server now has it: a loaded Investigation, or this one at another moment. `resync`: the turn just played is in it. */
  const showWhole = useCallback((line: Extract<TurnLine, { kind: 'resume' }>, resync = false) => {
    open(line.investigationId, line.name);
    setFeed(line.feed);
    if (!resync) setLoaded({ count: line.feed.length });
    setLeft(line.left);
    setView(line.view);
    setPending(null);
    setCues([]);
    idleTicks.current = 0;
    lastActivity.current = Date.now();
  }, [open]);

  /** Load an Investigation's whole feed and view. Read-only on the server. `resync`: the turn just played is in it. */
  const resume = useCallback(async (id: string, resync = false): Promise<boolean> => {
    try {
      let got: Extract<TurnLine, { kind: 'resume' }> | null = null;
      await postTurn({ investigationId: id, resume: true }, line => { if (line.kind === 'resume') got = line; });
      const line = got as Extract<TurnLine, { kind: 'resume' }> | null;
      if (!line) return false;
      showWhole(line, resync);
      return true;
    } catch (err) {
      if (err instanceof TurnRefused && err.status === 404) {
        if (recall() === id) remember(null);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      return false;
    }
  }, [showWhole]);

  /**
   * Go to another moment: just before a line (its `back`), or the end of a path left behind (its `to`). What is left
   * stays in the log. The view of that moment, or null when it was refused or a request is in flight.
   */
  const goTo = useCallback(async (to: number): Promise<PlayerView | null> => {
    if (busy.current || !idRef.current) return null;
    busy.current = true;
    setIsBusy(true);
    setError(null);
    try {
      let got: Extract<TurnLine, { kind: 'resume' }> | null = null;
      await postTurn({ investigationId: idRef.current, goTo: to }, line => { if (line.kind === 'resume') got = line; });
      const line = got as Extract<TurnLine, { kind: 'resume' }> | null;
      if (!line) return null;
      showWhole(line);
      return line.view;
    } catch (err) {
      setError(err instanceof TurnRefused && err.status === 409 ? 'The last turn is still being written. Try again in a moment.' : err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      busy.current = false;
      setIsBusy(false);
    }
  }, [showWhole]);

  const start = useCallback(async (investigationName: string) => {
    setFeed([]);
    setLeft([]);
    setLoaded({ count: 0 });
    setView(null);
    idleTicks.current = 0;
    const ok = await run({ start: { storyId: DEFAULT_STORY, name: investigationName } });
    void refreshList();
    return ok;
  }, [run, refreshList]);

  const send = useCallback(async (text: string) => {
    if (!idRef.current) return;
    idleTicks.current = 0;
    await run({ investigationId: idRef.current, text }, text);
  }, [run]);

  /** Ask for a hint: shown in the feed, costs no time. The view says whether one is on offer. */
  const hint = useCallback(async () => {
    if (!idRef.current) return;
    await run({ investigationId: idRef.current, hint: true });
  }, [run]);

  const remove = useCallback(async (id: string) => {
    try {
      await InvestigationRepository.remove(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (id === idRef.current) {
      open(null, '');
      setFeed([]);
      setLeft([]);
      setView(null);
    }
    await refreshList();
  }, [open, refreshList]);

  // A new user (sign-in, sign-out, a fresh guest): forget everything, list theirs, resume their last.
  // The remembered id is left alone here: it is what gets resumed below.
  useEffect(() => {
    idRef.current = null;
    setInvestigationId(null);
    setName('');
    setFeed([]);
    setLeft([]);
    setView(null);
    setPending(null);
    setInvestigations([]);
    setIsReady(false);
    if (!userId) return;
    let cancelled = false;
    (async () => {
      await refreshList();
      if (cancelled) return;
      const action = initialEntry.current;
      initialEntry.current = 'reload';
      if (typeof action === 'object' && 'start' in action) {
        await start(action.start);
      } else {
        const last = typeof action === 'object' ? action.resume : action === 'reload' ? recall() : null;
        if (last) await resume(last);
      }
      if (!cancelled) setIsReady(true);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Idle Ticks.
  useEffect(() => {
    const onKey = () => { lastActivity.current = Date.now(); };
    window.addEventListener('keydown', onKey);
    const timer = window.setInterval(() => {
      if (!idRef.current || busy.current || document.visibilityState !== 'visible') return;
      if (idleTicks.current >= MAX_IDLE_TICKS || Date.now() - lastActivity.current < IDLE_TICK_MS) return;
      idleTicks.current++;
      void run({ investigationId: idRef.current, tick: true });
    }, IDLE_POLL_MS);
    return () => { window.removeEventListener('keydown', onKey); window.clearInterval(timer); };
  }, [run]);

  // No idle Ticks once the game has ended.
  useEffect(() => { if (view?.ended) idleTicks.current = MAX_IDLE_TICKS; }, [view?.ended]);

  return {
    investigationId, name, feed, loaded, left, pending, view, isBusy, investigations, error, isReady, cues, diaryNoted, engineOk,
    history: historyFrom(feed, pending),
    start, send, hint, goTo, resume, remove, refreshList, clearError: () => setError(null),
  };
}
