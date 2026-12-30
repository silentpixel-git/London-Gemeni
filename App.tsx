/**
 * App.tsx — layout shell
 *
 * Owns:
 *   - isSidebarOpen (affects root layout; both Sidebar and Header need it)
 *   - which modal is open (auth, profile, investigations, diary)
 *   - SupabaseProvider / ErrorBoundary wrappers
 *
 * The game itself is hooks/useInvestigation.ts: the server owns every
 * Investigation (ADR-0001) and the browser renders what it says. Nothing here
 * knows a Story.
 */

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { cssEase, EASE_IN_OUT } from './components/motionTokens';
import { SupabaseProvider, useSupabase } from './components/SupabaseProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FrontPage } from './components/FrontPage/FrontPage';
import { Notification } from './components/Notification';
import { Sidebar, DESK_QUERY } from './components/Sidebar';
import { AccountMenu } from './components/AccountMenu';
import { Header } from './components/Header';
import { NarrativeFeed } from './components/NarrativeFeed';
import { CommandInput } from './components/CommandInput';
import { AuthModal } from './components/AuthModal';
import { EditProfileModal } from './components/EditProfileModal';
import { InvestigationsModal } from './components/InvestigationsModal';
import { DiaryModal, diaryTabTotals, type DiaryTab, type FilledTab } from './components/DiaryModal';
import { DiaryToast } from './components/DiaryToast';
import { useInvestigation, type Entry } from './hooks/useInvestigation';
import { useNotes } from './hooks/useNotes';
import { useShownView } from './hooks/gameState/useShownView';
import { audioManager } from './services/AudioManager';
import { useEntrance, type Leave } from './hooks/gameState/useEntrance';
import { useAppearance } from './hooks/gameState/useAppearance';
import { formatClock, suggestionsFor } from './services/viewFormat';
import { useAudio } from './hooks/useAudio';

const sumTotals = (t: Record<FilledTab, number>) => t.evidence + t.persons + t.documents;

// ── Inner app (has access to Supabase context) ──────────────────────────────

interface AppContentProps {
  entry: Entry;
  onMainMenu: () => void;
  /** The front page is still shut over the game. */
  isCovered: boolean;
  /** The front page's fog is thinning off the game. */
  isArriving: boolean;
  /** There is a page to show, or a failure to report: the cover may lift. */
  onReady: () => void;
}

const AppContent: React.FC<AppContentProps> = ({ entry, onMainMenu, isCovered, isArriving, onReady }) => {
  const { user, isGuest, isAuthReady, isNewUser, userProfile, authError, logout } = useSupabase();
  // Open by default on desktop (lg+); closed on smaller devices where the
  // sidebar is an overlay drawer that would otherwise cover the game.
  const [isSidebarOpen, setIsSidebarOpen] = useState(
    () => typeof window === 'undefined' || window.matchMedia(DESK_QUERY).matches,
  );

  // Below lg the sidebar covers most of the screen, so it must never be left
  // open once the viewport drops into drawer territory — on rotate, on a
  // desktop window being narrowed, or on a first paint that measured a wider
  // viewport than the one the player ends up with. Widening again deliberately
  // does NOT re-open it: a closed sidebar on desktop is the player's choice.
  useEffect(() => {
    const mq = window.matchMedia(DESK_QUERY);
    const closeIfNarrow = () => { if (!mq.matches) setIsSidebarOpen(false); };
    closeIfNarrow();
    mq.addEventListener('change', closeIfNarrow);
    return () => mq.removeEventListener('change', closeIfNarrow);
  }, []);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isFirstRunProfile, setIsFirstRunProfile] = useState(false);
  const [isInvestigationsOpen, setIsInvestigationsOpen] = useState(false);
  const [isDiaryOpen, setIsDiaryOpen] = useState(false);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const inv = useInvestigation({ entry, userId: isAuthReady ? user?.id ?? null : null });
  const notes = useNotes(inv.investigationId);
  // A new game's first words wait for the cover to lift, or they would fade in unseen behind it.
  const isHeld = isCovered && typeof entry === 'object' && 'start' in entry;
  const view = isHeld ? null : inv.view;
  // What the panels say waits for the prose that tells it.
  const { shown, shownDiaryNoted, onRevealing } = useShownView(inv.investigationId, view, inv.diaryNoted);
  // Nothing to show yet, but something is coming: signing in, resuming the last investigation, or opening a new
  // one. Auth ready without a user means there is no backend to wait for.
  const isGameLoading = !inv.view && (!isAuthReady || (!!user && !inv.isReady) || inv.isBusy);
  useEffect(() => { if (!isGameLoading) onReady(); }, [isGameLoading, onReady]);
  const appearance = useAppearance({ user, userProfile, clock: inv.view?.clock });

  // Ambient bed from what the player can see; one-shots from the latest turn's cues.
  useAudio({
    bed: inv.view?.ambience.bed ?? null,
    weather: inv.view?.ambience.weather ?? null,
    cues: inv.cues,
    soundEffects: appearance.soundEffects,
    ambientAudio: appearance.ambientAudio,
  });

  // Turn errors surface as a notification.
  useEffect(() => {
    if (inv.error) setNotification({ message: inv.error, type: 'error' });
  }, [inv.error]);
  useEffect(() => {
    if (authError) setNotification({ message: authError, type: 'error' });
  }, [authError]);

  // ── Diary: unread badge, new-tab dots, and a toast when play records something ──
  const totals = shown ? diaryTabTotals(shown.diary) : null;
  const [diarySeen, setDiarySeen] = useState<Record<FilledTab, number> | null>(null);
  const [diaryNewTabs, setDiaryNewTabs] = useState<Set<DiaryTab>>(new Set());
  const [isDiaryToastShown, setIsDiaryToastShown] = useState(false);
  const diaryUnreadCount = totals ? Math.max(0, sumTotals(totals) - (diarySeen ? sumTotals(diarySeen) : 0)) : 0;
  const openDiary = () => {
    if (totals) {
      setDiaryNewTabs(new Set((Object.keys(totals) as FilledTab[]).filter(t => totals[t] > (diarySeen?.[t] ?? 0))));
      setDiarySeen(totals);
    }
    setIsDiaryToastShown(false);
    setIsDiaryOpen(true);
  };
  const closeDiary = useCallback(() => setIsDiaryOpen(false), []);
  // A note that failed to save with the diary closed would otherwise go unsaid.
  const noteFailed = Object.values(notes.saves).includes('failed');
  useEffect(() => {
    if (noteFailed && !isDiaryOpen) setNotification({ message: 'Your note was not saved. It is still in the diary.', type: 'error' });
  }, [noteFailed, isDiaryOpen]);
  // Another Investigation: the diary starts over, everything in it already "seen".
  useEffect(() => {
    setDiarySeen(inv.view ? diaryTabTotals(inv.view.diary) : null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv.investigationId]);
  // "Noted in the diary": the server said the latest turn added a Clue or a document.
  useEffect(() => {
    if (isDiaryOpen || !shownDiaryNoted) return;
    setIsDiaryToastShown(true);
    const t = window.setTimeout(() => setIsDiaryToastShown(false), 2400);
    return () => window.clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownDiaryNoted]);

  const dockRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // A sidebar click puts its command in the input; the nonce re-applies the
  // same command if it is clicked twice.
  const [prefill, setPrefill] = useState<{ text: string; nonce: number } | null>(null);
  // "Try" chips: things in view not yet tried (services/viewFormat.ts), when the setting is on.
  const suggestions = appearance.showSuggestions && shown ? suggestionsFor(shown) : [];
  const prefillCommand = useCallback((text: string) => setPrefill(p => ({ text, nonce: (p?.nonce ?? 0) + 1 })), []);

  // Another moment of the same game. What the diary then holds has been seen; what is found again counts as new.
  const goTo = async (to: number): Promise<boolean> => {
    const then = await inv.goTo(to);
    if (!then) return false;
    setDiarySeen(diaryTabTotals(then.diary));
    setNotification({ message: `Back at ${formatClock(then.clock)}. What you left is kept under Investigations.`, type: 'success' });
    return true;
  };
  const goBack = async (to: number, line: string) => { if (await goTo(to)) prefillCommand(line); };
  // What stands in the command box belonged to the moment left.
  const returnTo = async (to: number) => { if (await goTo(to)) { prefillCommand(''); setIsInvestigationsOpen(false); } };

  // Desktop sidebar toggle: one layout change, then FLIP each piece that moves
  // ([data-flip]: the sidebar, header controls, title, feed column, command
  // dock). The text column has a fixed max width, so it only glides sideways;
  // animating the width instead reflowed the column on every frame.
  const flipFrom = useRef<Map<Element, number> | null>(null);
  const toggleSidebar = () => {
    if (window.matchMedia(DESK_QUERY).matches && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const els = [...document.querySelectorAll('[data-flip]')];
      flipFrom.current = new Map(els.map(el => [el, el.getBoundingClientRect().left]));
      els.forEach(el => el.getAnimations().forEach(a => a.cancel()));
    }
    setIsSidebarOpen(s => !s);
  };
  useLayoutEffect(() => {
    const from = flipFrom.current;
    if (!from) return;
    flipFrom.current = null;
    from.forEach((left, el) => {
      const dx = left - el.getBoundingClientRect().left;
      if (dx) el.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'none' }],
        { duration: 260, easing: cssEase(EASE_IN_OUT) },
      );
    });
  }, [isSidebarOpen]);

  // Nothing open once the player's investigations are loaded: choose or begin one.
  useEffect(() => {
    if (inv.isReady && !inv.investigationId) setIsInvestigationsOpen(true);
  }, [inv.isReady, inv.investigationId]);

  // A signed-in (not guest) player with no display name yet: the first-run profile prompt, once.
  const firstRunShownFor = useRef<string | null>(null);
  useEffect(() => {
    if (!user || isGuest || !isNewUser || firstRunShownFor.current === user.id) return;
    firstRunShownFor.current = user.id;
    setIsAuthModalOpen(false);
    setIsFirstRunProfile(true);
    setIsEditProfileOpen(true);
  }, [user, isGuest, isNewUser]);
  // Signing in closes the sign-in modal.
  useEffect(() => { if (user && !isGuest) setIsAuthModalOpen(false); }, [user, isGuest]);

  const openInvestigations = () => {
    void inv.refreshList();
    setIsInvestigationsOpen(true);
  };

  const handleOpenEditProfile = () => {
    setIsFirstRunProfile(false);
    setIsEditProfileOpen(true);
  };

  const handleCloseEditProfile = () => {
    setIsEditProfileOpen(false);
    setIsFirstRunProfile(false);
  };

  // Swipe to open/close the sidebar drawer on mobile (matches the Sidebar's
  // desk:hidden overlay behavior — desktop keeps the sidebar docked, no swipe).
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || window.matchMedia(DESK_QUERY).matches) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx > 0 && start.x < 40 && !isSidebarOpen) {
      setIsSidebarOpen(true);
    } else if (dx < 0 && isSidebarOpen) {
      setIsSidebarOpen(false);
    }
  };

  const history = isHeld ? [] : inv.history;

  return (
    <div
      className={`flex h-screen h-dvh w-full overflow-hidden font-sans selection:bg-lb-accent selection:text-white bg-lb-bg text-lb-primary ${isArriving ? 'lb-arriving' : ''}`}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >

      {/* Mobile overlay — closes sidebar on outside tap */}
      <div
        className={`fixed inset-0 bg-black/50 z-40 desk:hidden transition-opacity duration-300 ${
          isSidebarOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={() => setIsSidebarOpen(false)}
      />

      {notification && (
        <Notification
          message={notification.message}
          type={notification.type}
          onClose={() => { setNotification(null); inv.clearError(); }}
        />
      )}

      <DiaryToast show={isDiaryToastShown} />

      <Sidebar
        isSidebarOpen={isSidebarOpen}
        onClose={() => { if (!window.matchMedia(DESK_QUERY).matches) setIsSidebarOpen(false); }}
        onPrefill={prefillCommand}
        view={shown}
        isLoading={isGameLoading || (!!view && !shown)}
      />

      <AccountMenu
        isSidebarOpen={isSidebarOpen}
        // A signed-in player's name arrives with the profile, after the session.
        isLoading={!isAuthReady || (!!user && !isGuest && !userProfile && !isNewUser)}
        appearance={appearance}
        user={isGuest ? null : user}
        userProfile={userProfile}
        onOpenInvestigations={openInvestigations}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onOpenEditProfile={handleOpenEditProfile}
        onMainMenu={onMainMenu}
        onLogout={logout}
      />

      <div className="flex-1 flex flex-col h-full relative w-full min-w-0">
        <Header
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={toggleSidebar}
          engineOk={inv.engineOk}
          onOpenDiary={openDiary}
          diaryUnreadCount={diaryUnreadCount}
        />

        <NarrativeFeed
          history={history}
          loaded={inv.loaded}
          inFlight={!!inv.pending}
          isLoading={isGameLoading}
          scrollRef={scrollRef}
          dockRef={dockRef}
          narrator={view?.narrator ?? null}
          onPrefill={prefillCommand}
          onGoBack={inv.isBusy ? undefined : goBack}
          onRevealing={onRevealing}
        />

        <CommandInput
          isLoading={inv.isBusy || !inv.investigationId}
          isGameOver={!!shown?.ended}
          history={history}
          onAction={inv.send}
          dockRef={dockRef}
          prefill={prefill}
          suggestions={suggestions}
          // Offered until the next turn: asking again would only repeat it.
          onHint={view?.hint && history.at(-1)?.kind !== 'hint' ? inv.hint : undefined}
        />
      </div>

      {/* Modals */}
      <InvestigationsModal
        isOpen={isInvestigationsOpen}
        investigations={inv.investigations}
        activeId={inv.investigationId}
        isGuest={isGuest}
        canClose={!!inv.investigationId}
        isBusy={inv.isBusy}
        left={inv.left}
        onReturn={returnTo}
        onOpen={async id => { if (await inv.resume(id)) setIsInvestigationsOpen(false); }}
        onStart={async name => { setIsInvestigationsOpen(false); if (!(await inv.start(name))) setIsInvestigationsOpen(true); }}
        onDelete={id => { void inv.remove(id); }}
        onClose={() => setIsInvestigationsOpen(false)}
      />
      <DiaryModal
        isOpen={isDiaryOpen}
        onClose={closeDiary}
        view={shown}
        newTabs={diaryNewTabs}
        notes={notes}
      />
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
      />
      <EditProfileModal
        isOpen={isEditProfileOpen}
        onClose={handleCloseEditProfile}
        isFirstRun={isFirstRunProfile}
      />
    </div>
  );
};

// ── Root wrapper ─────────────────────────────────────────────────────────────

const App: React.FC = () => {
  const [entry, setEntry] = useState<Entry | null>(() => window.history.state?.playing ? 'reload' : null);

  const { leave, phase, begin, onReady } = useEntrance();
  // Each visit to the front page is a new one: the last one's sound went with the player.
  const [visit, setVisit] = useState(0);

  const play = (action: Entry, how: Leave) => {
    window.history.replaceState({ ...window.history.state, playing: true }, '');
    begin(how);
    setEntry(action);
  };
  const mainMenu = () => {
    window.history.replaceState({ ...window.history.state, playing: false }, '');
    audioManager.stopCover();
    begin(null);
    setVisit(v => v + 1);
    setEntry(null);
  };

  return (
    <ErrorBoundary>
      <SupabaseProvider autoGuest={!!entry}>
        {entry && (
          <AppContent entry={entry} onMainMenu={mainMenu} onReady={onReady}
            isCovered={phase === 'closing'} isArriving={phase === 'lifting' && leave === 'fog'} />
        )}
        {(!entry || leave) && <FrontPage key={visit} onPlay={play} leave={leave} phase={phase} />}
      </SupabaseProvider>
    </ErrorBoundary>
  );
};

export default App;
