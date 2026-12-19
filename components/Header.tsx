/**
 * components/Header.tsx
 *
 * Sticky top bar with:
 *   - Sidebar toggle
 *   - An Engine dot, shown only when the turn endpoint stopped answering
 *   - The diary button
 * The account and settings live at the foot of the left column (AccountMenu).
 */

import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { PanelLeftClose, PanelLeftOpen, BookOpenText } from 'lucide-react';
import { Tooltip } from './Tooltip';

interface HeaderProps {
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** Whether POST /api/turn answered the last request; null before the first. */
  engineOk: boolean | null;
  onOpenDiary: () => void;
  diaryUnreadCount: number;
}

export const Header: React.FC<HeaderProps> = ({
  isSidebarOpen,
  onToggleSidebar,
  engineOk,
  onOpenDiary,
  diaryUnreadCount,
}) => {
  const reducedMotion = useReducedMotion();
  // The diary badge pops (a small scale, never from zero) only when the count goes up.
  const badgeRef = useRef<HTMLSpanElement>(null);
  const lastBadge = useRef(diaryUnreadCount);
  useEffect(() => {
    if (diaryUnreadCount > lastBadge.current && !reducedMotion) {
      badgeRef.current?.animate([{ transform: 'scale(.85)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'cubic-bezier(.23,1,.32,1)' });
    }
    lastBadge.current = diaryUnreadCount;
  }, [diaryUnreadCount, reducedMotion]);
  const hasNewDiaryEntries = diaryUnreadCount > 0;
  const diaryButton = (
    <Tooltip label="Read Watson's Diary">
      <button
        onClick={onOpenDiary}
        className="relative w-10 h-10 rounded-full border border-lb-primary/30 text-lb-primary flex items-center justify-center shrink-0 hover:border-lb-accent hover:text-lb-accent pressable pressable-icon"
        aria-label={hasNewDiaryEntries ? `Read Watson's Diary — ${diaryUnreadCount} new ${diaryUnreadCount === 1 ? 'entry' : 'entries'}` : "Read Watson's Diary"}
      >
        <BookOpenText size={18} />
        {hasNewDiaryEntries && (
          <span ref={badgeRef} className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-lb-accent text-lb-bg text-[10px] font-bold leading-none tabular-nums">
            {diaryUnreadCount > 9 ? '9+' : diaryUnreadCount}
          </span>
        )}
      </button>
    </Tooltip>
  );

  return (
    <header className="sticky top-[env(safe-area-inset-top,0px)] z-30 px-4 py-3 desk:px-16 desk:py-4 flex items-center justify-between gap-3 bg-lb-bg/90 backdrop-blur-sm border-b border-lb-border">

      {/* Left — sidebar toggle + engine dot */}
      <div className="flex items-center gap-3 min-w-0" data-flip>
        <Tooltip label={isSidebarOpen ? 'Hide the panel' : 'Show the panel'}>
          <button
            onClick={onToggleSidebar}
            className="w-10 h-10 flex items-center justify-center rounded-full border border-lb-primary/30 text-lb-primary hover:border-lb-accent hover:text-lb-accent shrink-0 pressable pressable-icon"
            aria-label={isSidebarOpen ? 'Hide the panel' : 'Show the panel'}
          >
            {isSidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          </button>
        </Tooltip>

        {/* Shown only when the turn endpoint stopped answering. */}
        {engineOk === false && (
          <div className="flex items-center gap-1.5 min-w-0 px-3 py-1.5 bg-lb-paper/50 rounded-full border border-lb-border" title="Engine Disconnected">
            <div className="w-1.5 h-1.5 rounded-full bg-red-500" />
            <span className="text-[9px] uppercase tracking-widest text-lb-muted font-bold">Engine</span>
          </div>
        )}
      </div>

      {diaryButton}
    </header>
  );
};
