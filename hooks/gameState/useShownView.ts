/**
 * hooks/gameState/useShownView.ts
 *
 * The PlayerView as far as the reader has got. The server's view arrives whole
 * while the turn's prose is still typing in, so anything drawn from it at once
 * (the sidebar, the diary, the Try chips) would tell who comes in before the
 * story does. The last view stands until the prose that tells the new one is out.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerView } from '../../packages/schema/index.js';

interface Held { id: string | null; view: PlayerView | null; diaryNoted: number }

export function useShownView(id: string | null, view: PlayerView | null, diaryNoted: number) {
  // The ref is read by the effect below, which can run before the state it mirrors has rendered.
  const typing = useRef(false);
  const [isTyping, setIsTyping] = useState(false);
  const onTyping = useCallback((now: boolean) => { typing.current = now; setIsTyping(now); }, []);

  const [held, setHeld] = useState<Held>({ id, view, diaryNoted });
  useEffect(() => {
    if (typing.current) return;
    setHeld(h => (h.id === id && h.view === view ? h : { id, view, diaryNoted }));
  }, [id, view, diaryNoted, isTyping]);

  // Never another Investigation's view, nor one that has been closed.
  const shown = view && held.id === id ? held.view : null;
  return { shown, shownDiaryNoted: held.diaryNoted, onTyping };
}
