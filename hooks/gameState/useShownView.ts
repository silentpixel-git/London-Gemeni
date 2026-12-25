/**
 * hooks/gameState/useShownView.ts
 *
 * The PlayerView as far as the reader has got. The server's view arrives whole
 * while the turn's prose is still coming in, so anything drawn from it at once
 * (the sidebar, the diary, the Try chips) would tell who comes in before the
 * story does. The last view stands until the prose that tells the new one is out.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerView } from '../../packages/schema/index.js';

interface Held { id: string | null; view: PlayerView | null; diaryNoted: number }

export function useShownView(id: string | null, view: PlayerView | null, diaryNoted: number) {
  // The ref is read by the effect below, which can run before the state it mirrors has rendered.
  const revealing = useRef(false);
  const [isRevealing, setIsRevealing] = useState(false);
  const onRevealing = useCallback((now: boolean) => { revealing.current = now; setIsRevealing(now); }, []);

  const [held, setHeld] = useState<Held>({ id, view, diaryNoted });
  useEffect(() => {
    if (revealing.current) return;
    setHeld(h => (h.id === id && h.view === view ? h : { id, view, diaryNoted }));
  }, [id, view, diaryNoted, isRevealing]);

  // Never another Investigation's view, nor one that has been closed.
  const shown = view && held.id === id ? held.view : null;
  return { shown, shownDiaryNoted: held.diaryNoted, onRevealing };
}
