/**
 * hooks/gameState/useEntrance.ts
 *
 * The way from the front page into the game. The cover stays up over the
 * mounting game ('closing') until it has closed and the game has something to
 * show, then clears off it ('lifting') and is gone. A slow server only makes
 * the closed cover last longer.
 *
 * What each phase looks like is FrontPage.module.css and .lb-arriving in
 * index.css; the times here must cover the animations there.
 */

import { useCallback, useEffect, useState } from 'react';
import { audioManager } from '../../services/AudioManager';

/** Fog for a new game; a short fade for everything else, and wherever motion is off. */
export type Leave = 'fog' | 'fade';
export type Phase = 'closing' | 'lifting';

const CLOSE_MS: Record<Leave, number> = { fog: 2900, fade: 450 };
const LIFT_MS: Record<Leave, number> = { fog: 2200, fade: 600 };

export function useEntrance() {
  const [leave, setLeave] = useState<Leave | null>(null);
  const [closed, setClosed] = useState(false);
  const [ready, setReady] = useState(false);
  const phase: Phase | null = !leave ? null : closed && ready ? 'lifting' : 'closing';

  const begin = useCallback((how: Leave | null) => {
    setClosed(false);
    setReady(false);
    setLeave(how);
  }, []);
  /** The game has its first page, or has failed and must be seen saying so. */
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => {
    if (!leave) return;
    const t = window.setTimeout(() => setClosed(true), CLOSE_MS[leave]);
    return () => window.clearTimeout(t);
  }, [leave]);
  useEffect(() => {
    if (!leave || phase !== 'lifting') return;
    audioManager.settleCover();
    const t = window.setTimeout(() => setLeave(null), LIFT_MS[leave]);
    return () => window.clearTimeout(t);
  }, [leave, phase]);

  return { leave, phase, begin, onReady };
}
