/**
 * components/AccountMenu.tsx
 *
 * The player's name at the foot of the left column, and the menu it opens:
 * Sign In (guest) or the account (signed in), Investigations, Settings, and the
 * way back to the main menu.
 *   - Docked (desk and up): Settings opens as a flyout beside the menu, on
 *     hover or click.
 *   - Drawer (narrow): no room beside it, so Settings slides in inside the menu.
 *
 * Its own layer rather than a child of the Sidebar: with the docked column
 * hidden the avatar stays in the corner, so settings are always in reach. The
 * Sidebar draws the foot it sits on.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { User } from '@supabase/supabase-js';
import type { UserProfile } from '../services/GameRepository';
import {
  ChevronLeft, ChevronRight, ChevronsUpDown, FolderOpen, House, LogIn, LogOut, Pencil, Settings, User as UserIcon,
} from 'lucide-react';
import { SettingsPanel } from './SettingsPanel';
import { Skeleton } from './Skeleton';
import { DESK_QUERY } from './Sidebar';
import { zoomFade } from './motionTokens';
import type { Appearance } from '../hooks/gameState/useAppearance';

interface AccountMenuProps {
  isSidebarOpen: boolean;
  /** Who is playing is not known yet. */
  isLoading: boolean;
  appearance: Appearance;
  /** null for a guest. */
  user: User | null;
  userProfile: UserProfile | null;
  onOpenInvestigations: () => void;
  onOpenAuth: () => void;
  onOpenEditProfile: () => void;
  onMainMenu: () => void;
  onLogout: () => void;
}

/** Hover intent, ms: leaving Settings waits longer, so the pointer can cut the corner to the flyout. */
const HOVER_OPEN_MS = 80;
const HOVER_CLOSE_MS = 220;

const initials = (name: string) => {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 ? words[0][0] + words.at(-1)![0] : name.slice(0, 2)).toUpperCase();
};

/**
 * Two pages side by side (the menu / Settings). The viewport height animates to
 * match whichever page is showing, so neither leaves empty space under it.
 */
const TwoPages: React.FC<{ page1: React.ReactNode; page2: React.ReactNode; showPage2: boolean }> = ({
  page1, page2, showPage2,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const page1Ref = useRef<HTMLDivElement>(null);
  const page2Ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const target = showPage2 ? page2Ref.current : page1Ref.current;
    if (target && viewportRef.current) viewportRef.current.style.height = `${target.offsetHeight}px`;
  }, [showPage2]);

  return (
    <div ref={viewportRef} className="overflow-hidden transition-[height] duration-300 ease-out motion-reduce:transition-none">
      <div className={`flex w-[200%] items-start transition-transform duration-300 ease-out motion-reduce:transition-none ${showPage2 ? '-translate-x-1/2' : ''}`}>
        <div ref={page1Ref} className="w-1/2" inert={showPage2}>{page1}</div>
        <div ref={page2Ref} className="w-1/2" inert={!showPage2}>{page2}</div>
      </div>
    </div>
  );
};

export const AccountMenu: React.FC<AccountMenuProps> = ({
  isSidebarOpen, isLoading, appearance, user, userProfile,
  onOpenInvestigations, onOpenAuth, onOpenEditProfile, onMainMenu, onLogout,
}) => {
  const reducedMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDocked, setIsDocked] = useState(() => window.matchMedia(DESK_QUERY).matches);
  const layerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const settingsRowRef = useRef<HTMLButtonElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  /** Where the pointer was last seen since the menu opened; null when the keyboard opened it. */
  const pointerAt = useRef<{ x: number; y: number } | null>(null);

  const name = user ? userProfile?.displayName || user.email || 'Account' : 'Guest';

  const cancelHover = () => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = undefined;
  };
  const close = () => {
    cancelHover();
    setIsOpen(false);
    setIsSettingsOpen(false);
  };
  // Focus goes back to the name first, so a modal opened from here returns it there on close.
  const choose = (action: () => void) => () => {
    triggerRef.current?.focus({ preventScroll: true });
    close();
    action();
  };

  // The column moving, or changing between docked and drawer, closes the menu.
  useEffect(() => close, [isSidebarOpen, isDocked]);
  useEffect(() => {
    const mq = window.matchMedia(DESK_QUERY);
    const onChange = () => setIsDocked(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!layerRef.current?.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // One step back at a time: Settings, then the menu.
      if (isSettingsOpen) { cancelHover(); setIsSettingsOpen(false); settingsRowRef.current?.focus({ preventScroll: true }); }
      else { close(); triggerRef.current?.focus({ preventScroll: true }); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, isSettingsOpen]);

  const openSettings = (e: React.MouseEvent) => {
    cancelHover();
    setIsSettingsOpen(true);
    // Opened from the keyboard (a click with no pointer detail): carry on inside it.
    if (e.detail === 0) requestAnimationFrame(() => settingsRef.current?.querySelector('button')?.focus({ preventScroll: true }));
  };
  // Opened from the keyboard, the menu can appear under a resting pointer, and the browser reports that as a
  // move. So a hover counts only once the pointer is somewhere other than where it was last seen.
  const hoverRow = (wantSettings: boolean) => (e: React.PointerEvent) => {
    if (!isDocked || e.pointerType !== 'mouse') return;
    const last = pointerAt.current;
    pointerAt.current = { x: e.clientX, y: e.clientY };
    if (!last || (last.x === e.clientX && last.y === e.clientY)) return;
    if (wantSettings === isSettingsOpen) { cancelHover(); return; }
    // Already on its way; a moving pointer must not keep putting it off.
    hoverTimer.current ??= window.setTimeout(() => {
      hoverTimer.current = undefined;
      setIsSettingsOpen(wantSettings);
    }, wantSettings ? HOVER_OPEN_MS : HOVER_CLOSE_MS);
  };

  const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lb-accent';
  const row = `w-full min-h-10 flex items-center gap-3 px-3 rounded-lg text-left text-[15px] text-lb-primary hover:bg-lb-primary/[0.06] ${focusRing}`;
  const card = 'bg-lb-paper border border-lb-border rounded-[14px] shadow-xl';
  const avatar = (
    <span className="w-8 h-8 shrink-0 rounded-full grid place-items-center bg-lb-primary text-lb-bg text-xs font-bold">
      {user ? initials(name) : <UserIcon size={16} />}
    </span>
  );
  const rule = <div className="h-px bg-lb-border mx-3 my-1.5" />;

  const menu = (
    <div className="p-1.5">
      <div className="flex items-center gap-3 px-3 pt-2.5 pb-3">
        {avatar}
        <div className="min-w-0">
          <p className="m-0 text-[15px] font-bold truncate">{name}</p>
          <p className="m-0 text-[13px] text-lb-primary/70 truncate">{user ? user.email : 'Not signed in'}</p>
        </div>
      </div>
      {!user && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={choose(onOpenAuth)}
            className="w-full min-h-10 flex items-center justify-center gap-2 rounded-lg bg-lb-primary text-lb-bg text-sm font-bold pressable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lb-accent"
          >
            <LogIn size={16} />Sign in
          </button>
          <p className="m-0 mt-2 text-[13px] leading-snug text-lb-primary/70">Keep your investigation safe in the cloud.</p>
        </div>
      )}
      {rule}
      <div onPointerMove={hoverRow(false)}>
        <button type="button" onClick={choose(onOpenInvestigations)} className={row}>
          <FolderOpen size={16} />Investigations
        </button>
        {user && (
          <button type="button" onClick={choose(onOpenEditProfile)} className={row}>
            <Pencil size={16} />Edit profile
          </button>
        )}
      </div>
      <button
        ref={settingsRowRef}
        type="button"
        onClick={openSettings}
        onPointerMove={hoverRow(true)}
        aria-expanded={isSettingsOpen}
        className={`${row} ${isDocked && isSettingsOpen ? 'bg-lb-primary/[0.06]' : ''}`}
      >
        <Settings size={16} />Settings
        <ChevronRight size={16} className="ml-auto opacity-50" />
      </button>
      <div onPointerMove={hoverRow(false)}>
        {rule}
        <button type="button" onClick={choose(onMainMenu)} className={row}>
          <House size={16} />Back to main menu
        </button>
        {user && (
          <button type="button" onClick={choose(onLogout)} className={row}>
            <LogOut size={16} />Sign out
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-account
      ref={layerRef}
      inert={!isSidebarOpen && !isDocked}
      className={`
        fixed left-0 bottom-0 z-[55] h-[calc(64px+env(safe-area-inset-bottom,0px))] px-3 pt-2
        transition-transform [transition-duration:320ms] ease-drawer desk:transition-none
        ${isSidebarOpen ? 'w-[min(320px,86vw)] desk:w-80' : 'w-[min(320px,86vw)] desk:w-[72px] -translate-x-[105%] desk:translate-x-0'}
      `}
    >
      {/* Before the menu it opens, so Tab goes on into it. */}
      <button
        ref={triggerRef}
        type="button"
        disabled={isLoading}
        onClick={e => {
          if (isOpen) { close(); return; }
          pointerAt.current = e.detail ? { x: e.clientX, y: e.clientY } : null;
          setIsOpen(true);
        }}
        aria-expanded={isOpen}
        aria-label={isLoading ? 'Account, loading' : `Account and settings: ${name}`}
        className={`w-full h-12 flex items-center gap-3 px-2 rounded-[10px] text-left text-lb-primary transition-colors duration-150 enabled:hover:bg-lb-primary/[0.06] ${focusRing} ${isOpen ? 'bg-lb-primary/[0.07]' : ''}`}
      >
        {isLoading ? (
          <>
            <span aria-hidden className="lb-skeleton w-8 h-8 shrink-0 rounded-full bg-lb-primary/[0.11]" />
            {isSidebarOpen && <Skeleton width="120px" line={20} />}
          </>
        ) : (
          <>
            {avatar}
            {isSidebarOpen && (
              <>
                <span className="flex-1 min-w-0 truncate text-[15px] font-bold lb-in-fade">{name}</span>
                <ChevronsUpDown size={16} className="shrink-0 opacity-55" />
              </>
            )}
          </>
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            {...zoomFade(reducedMotion)}
            className={`absolute left-3 bottom-full mb-1.5 origin-bottom-left ${isDocked ? 'w-[296px]' : 'right-3'}`}
          >
            <div className={`${card} max-h-[calc(100dvh-88px)] overflow-x-hidden overflow-y-auto`}>
              {isDocked ? menu : (
                <TwoPages
                  showPage2={isSettingsOpen}
                  page1={menu}
                  page2={
                    <div ref={settingsRef}>
                      <button
                        type="button"
                        onClick={() => setIsSettingsOpen(false)}
                        className={`w-full min-h-11 flex items-center gap-2 px-3.5 text-[15px] font-bold text-left border-b border-lb-border ${focusRing}`}
                      >
                        <ChevronLeft size={16} />Settings
                      </button>
                      <SettingsPanel appearance={appearance} />
                    </div>
                  }
                />
              )}
            </div>
            <AnimatePresence>
              {isDocked && isSettingsOpen && (
                <motion.div
                  ref={settingsRef}
                  {...zoomFade(reducedMotion)}
                  role="group"
                  aria-label="Settings"
                  onPointerEnter={cancelHover}
                  className={`absolute left-full bottom-0 ml-2 w-72 origin-bottom-left max-h-[calc(100dvh-88px)] overflow-y-auto ${card}`}
                >
                  <SettingsPanel appearance={appearance} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
