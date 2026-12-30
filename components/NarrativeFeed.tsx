/**
 * components/NarrativeFeed.tsx
 *
 * Scrollable narrative history — the main reading area of the game.
 * Renders the title lockup and the feed: the player's lines, the narrated
 * prose under its scene and act headers (a scene entry closes on who is
 * here and what lies here), the world's events and the narrator's thoughts
 * shown word for word, hints, and an ending, each a feed block; and a turn's
 * notices (a thing picked up, a person come or gone, a lock opened).
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import { Clock, MapPin, Undo2 } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { EASE_OUT, DUR_PANEL } from './motionTokens';
import { ProseBlock, RevealLine } from './ProseBlock';
import { curlQuotes } from './StoryRenderer';
import { Skeleton } from './Skeleton';
import type { FeedItem } from '../packages/schema/view.js';
import { useFeedFollow } from '../hooks/gameState/useFeedFollow';
import { formatClock } from '../services/viewFormat';

interface NarrativeFeedProps {
  history: FeedItem[];
  /** How many of the items were loaded, not played: those are simply there. A new object for each load or new game. */
  loaded: { count: number };
  /** The last item is prose the server is still writing. */
  inFlight: boolean;
  /** The feed is on its way: show placeholders until its first words. */
  isLoading: boolean;
  scrollRef: React.RefObject<HTMLDivElement>;
  /** The command dock's form: the feed never brings text in underneath it. */
  dockRef: React.RefObject<HTMLElement>;
  /** Who tells the story (PlayerView.narrator), for the hint's label; null for a second-person narrator. */
  narrator: string | null;
  /** Puts a command in the input without sending it (a marked thing, a name, a chip). */
  onPrefill: (text: string) => void;
  /** Takes the story back to just before a line the player typed; absent while a request is in flight. */
  onGoBack?: (to: number, line: string) => void;
  /** Told when prose starts coming in and when all of it is out. */
  onRevealing: (revealing: boolean) => void;
}

const bare = (name: string) => name.replace(/^(the|a|an)\s+/i, '');
const listed = (names: string[]) => names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** A scene entry's close: the people here, then the things here as chips. Each puts its command in the input. */
function HereLine({ persons, objects, onPrefill }: { persons: string[]; objects: string[]; onPrefill: (text: string) => void }) {
  if (!persons.length && !objects.length) return null;
  const link = 'appearance-none bg-transparent p-0 m-0 [font:inherit] cursor-pointer rounded-[2px] hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lb-accent';
  return (
    <div className="mt-[1.3em] pt-[1em] border-t border-lb-border font-sans text-[16px] leading-[1.55] grid gap-[0.5em]">
      {persons.length > 0 && (
        <p className="m-0 text-lb-primary">
          {persons.map((p, i) => (
            <React.Fragment key={p}>
              {i > 0 && (i === persons.length - 1 ? ' and ' : ', ')}
              <button type="button" onClick={() => onPrefill(`talk to ${p}`)} className={`${link} font-bold text-lb-accent-ink`}>
                {/* An alias opens the sentence ("the woman in oilskins"): capitalised here, as it is said. */}
                {i === 0 ? p.charAt(0).toUpperCase() + p.slice(1) : p}
              </button>
            </React.Fragment>
          ))}
          {persons.length === 1 ? ' is here.' : ' are here.'}
        </p>
      )}
      {objects.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-lb-primary/75">You see</span>
          {objects.map(o => (
            <button
              key={o}
              type="button"
              onClick={() => onPrefill(`examine ${o}`)}
              className="pressable rounded-full border border-lb-border bg-lb-paper px-[0.75em] py-[0.15em] text-[0.92em] leading-[1.5] text-lb-primary hover:border-lb-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lb-accent"
            >
              {bare(o)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The narrator's inner voice: a brass bar and the thought face, in italic. A hint carries its label. */
function Thought({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <blockquote className="m-0 max-w-[38em] border-l-[3px] border-lb-accent pl-[1.1em] py-[0.15em] font-thought italic text-[18.7px] leading-[1.6] text-lb-primary">
      {label && <span className="block mb-[0.2em] font-sans not-italic text-[14px] text-lb-primary/75">{label}</span>}
      {children}
    </blockquote>
  );
}

type Notice = Extract<FeedItem, { kind: 'notice' }>;

/** What happened, a short line each, its key words in the accent. */
const Notices = ({ lines }: { lines: React.ReactNode[] }) => (
  <div className="grid gap-[0.45em] font-sans text-[17px] leading-[1.55] text-lb-primary">
    {lines.map((line, i) => <p key={i} className="m-0">{line}</p>)}
  </div>
);

type Scene = { location?: string; clock?: number; act?: { id: number; name: string; dateLabel: string } };

/**
 * Deterministic scene chrome above the narrated prose, from engine-verified
 * feed fields (the AI has no hand in it). An act opens as a chapter: its name
 * as a heading, its number and date under it, then the pin, place and time.
 * Any later arrival gets a running head instead: a rule, the place on the left,
 * the time on the right. Renders immediately; the prose fades in below.
 */
function SceneHeader({ location, clock, act, first }: Scene & { first: boolean }) {
  const reducedMotion = useReducedMotion();
  if (!act && !location) return null;
  const time = clock === undefined ? null : formatClock(clock);
  return (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DUR_PANEL, ease: EASE_OUT }}
      // A chapter opening mid-feed (a new act after the player's line) stands clear of what came before.
      className={act && !first ? 'mt-14 mb-7' : 'mb-7'}>
      {act ? (
        <>
          <h2 className="m-0 font-serif font-normal text-[28px] desk:text-[32px] leading-[1.15] tracking-[-0.01em] text-lb-primary">
            {act.name}
          </h2>
          <p className="m-0 mt-1.5 font-sans text-[15px] text-lb-primary/70">Act {act.id}, {act.dateLabel}</p>
          {location && (
            <p className="m-0 mt-5 font-sans text-[16px] desk:text-[18px] leading-[1.3] text-lb-primary">
              {/* Inline, not flex: a flex row takes its baseline from the icon, and the time then sits on the icon's foot. */}
              <MapPin aria-hidden size="0.95em" className="inline text-lb-accent align-[-0.13em] mr-[0.4em]" />
              <span className="font-bold">{location}</span>
              {time && <span className="ml-2.5 text-[0.85em] text-lb-primary/70 whitespace-nowrap">{time}</span>}
            </p>
          )}
        </>
      ) : (
        <p className="m-0 pt-2 border-t border-lb-border flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-sans text-[15px] desk:text-[16px]">
          <span className="font-bold text-lb-primary">{location}</span>
          {time && <span className="text-lb-primary/70 whitespace-nowrap">{time}</span>}
        </p>
      )}
    </motion.div>
  );
}

/** An act's opening before it arrives: name, date, place, then prose, on the same lines. */
const FeedSkeleton = () => (
  <div className="max-w-[684px] mx-auto" data-flip>
    <p role="status" className="sr-only">Opening your investigation</p>
    <Skeleton width="36%" line={37} bar={24} />
    <Skeleton width="30%" line={22} className="mt-1.5" />
    <Skeleton width="26%" line={24} className="mt-5 mb-7" />
    {['100%', '96%', '58%'].map(w => <Skeleton key={w} width={w} line={32} bar={13} />)}
    <Skeleton width="82%" line={32} bar={13} className="mt-5" />
  </div>
);

export function NarrativeFeed({
  history,
  loaded,
  inFlight,
  isLoading,
  scrollRef,
  dockRef,
  narrator,
  onPrefill,
  onGoBack,
  onRevealing,
}: NarrativeFeedProps) {
  const examine = (name: string) => onPrefill(`examine ${name}`);
  const reducedMotion = useReducedMotion();
  const contentRef = useRef<HTMLDivElement>(null);
  // Every block comes in below the last
  // and is followed line by line, so the reader always starts at its first line.
  const follow = useFeedFollow(scrollRef, contentRef, dockRef, history.length);
  const lastPlayerIdx = history.map(h => h.kind).lastIndexOf('player');

  // The feed is read in order: `front` is the text coming in now, and nothing after it is drawn until its last
  // word is out. What was loaded is out already, as is all that came before the player's latest line.
  const [out, setOut] = useState(0);
  const [lastLoaded, setLastLoaded] = useState(loaded);
  if (loaded !== lastLoaded) { setLastLoaded(loaded); setOut(0); }
  else if (out > history.length) setOut(history.length); // a refused turn took its lines back
  let front = reducedMotion ? history.length : Math.max(out, loaded.count, lastPlayerIdx);
  while (front < history.length && history[front].kind === 'player') front++;
  const revealing = front < history.length;
  /** What item `i` needs to come in when its turn does. */
  const reveal = (i: number) => ({ revealing: i === front, onProgress: follow, onDone: () => setOut(i + 1) });
  const line = (i: number, text: string) => <RevealLine text={text} {...reveal(i)} />;
  const skip = () => {
    if (revealing && window.getSelection()?.isCollapsed) setOut(history.length); // don't kill text selection
  };
  // Before paint, so nothing that waits for the text is drawn ahead of it.
  useLayoutEffect(() => {
    onRevealing(revealing);
    return () => onRevealing(false);
  }, [revealing, onRevealing]);
  useLayoutEffect(follow, [front, follow]);

  // A scene entry's who-is-here line closes its turn: after the world events and thoughts shown with that prose.
  const hereAt = new Map<number, { persons: string[]; objects: string[] }>();
  history.forEach((item, i) => {
    if (item.kind !== 'prose' || !item.here) return;
    let j = i;
    const follows = (x: FeedItem) => (x.kind === 'world' || x.kind === 'thought' || x.kind === 'notice' || (x.kind === 'prose' && x.shown)) && !x.alone;
    while (j + 1 < history.length && follows(history[j + 1])) j++;
    hereAt.set(j, item.here);
  });
  const hereLine = (i: number) => {
    const h = i < front ? hereAt.get(i) : undefined; // it closes the turn, once that is out
    return h ? <HereLine persons={h.persons} objects={h.objects} onPrefill={onPrefill} /> : null;
  };

  // A turn's notices belong to the block they follow: below text still coming in, they wait for its last word.
  const noticesAfter = (i: number): Notice[] => {
    const run: Notice[] = [];
    for (let x = history[i + 1]; x?.kind === 'notice' && !x.alone; x = history[i + 1 + run.length]) run.push(x);
    return run;
  };

  return (
  <div
    ref={scrollRef}
    // relative: the sr-only labels below are absolute, and unanchored they stretch the page behind the feed
    className="relative flex-1 overflow-y-auto px-4 desk:px-16"
  >
    {/* Title lockup */}
    <div className="max-w-[684px] mx-auto pt-8 desk:pt-14 mb-12 flex flex-col gap-1.5" data-flip data-lockup>
      <h1 className="m-0 font-serif font-normal text-[clamp(44px,7vw,76px)] leading-[1.05] tracking-[-0.01em] text-lb-primary text-balance">
        London Bleeds
      </h1>
      <p className="m-0 font-serif text-[clamp(22px,3.4vw,40px)] text-lb-primary opacity-90">
        The Whitechapel Diaries
      </p>
    </div>

    {isLoading && !history.some(h => 'text' in h && h.text) && <FeedSkeleton />}

    {/* History: the prose measure, 38em of 18px, so headers, bubbles and the dock end where the prose does */}
    <div ref={contentRef} className="max-w-[684px] mx-auto" data-flip data-feed onClick={skip}>
      <AnimatePresence initial={false}>
        {history.map((item, index) => {
          if (index > front) return null;
          // The player's line: a bubble on the right, the conversational side, so the prose on the left reads as the
          // answer. Not italic and not a heading. The text keeps the prose's colour (the accent is too faint for words).
          if (item.kind === 'player') {
            const { back } = item;
            return (
              <motion.div
                key={index}
                initial={index === lastPlayerIdx ? { y: 12, opacity: 0 } : { opacity: 1 }}
                animate={{ y: 0, opacity: 1 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.25, ease: EASE_OUT }}
                data-line
                className="group relative mt-12 desk:mt-14 mb-5 [@media(hover:none)]:mb-11 flex justify-end max-w-[38em] text-[18px]"
              >
                <p className="m-0 max-w-[80%] bg-lb-primary/[0.06] border border-lb-border rounded-[18px_18px_4px_18px] px-[1em] py-[0.45em] font-sans text-[0.88em] leading-[1.45] text-lb-primary [overflow-wrap:anywhere]">
                  <span className="sr-only">You: </span>{curlQuotes(item.text)}
                </p>
                {/* In the gap under the bubble, so nothing moves when it shows. A touch screen has no hover: always there, and taller. */}
                {back !== undefined && (
                  <button
                    type="button"
                    disabled={!onGoBack}
                    onClick={() => onGoBack?.(back, item.text)}
                    className="absolute top-full right-0 h-5 [@media(hover:none)]:h-10 px-2 flex items-center gap-1.5 font-sans text-[13px] leading-none text-lb-primary/70 hover:text-lb-accent-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity duration-150 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-lb-accent"
                  >
                    <Undo2 size={13} aria-hidden />Go back to here
                  </button>
                )}
              </motion.div>
            );
          }

          // Shown word for word. After the turn's prose they sit a paragraph or so below it; alone, a turn's gap; straight
          // after the player's line (a turn its shown lines carry), the line's own margin is the gap.
          if (item.kind === 'world' || item.kind === 'thought' || item.kind === 'hint') {
            const gap = item.kind === 'hint' ? 'mt-10'
              : item.alone ? 'mt-12 desk:mt-14'
              : history[index - 1]?.kind === 'player' ? undefined
              : item.kind === 'thought' ? 'mt-[1.7em]' : 'mt-[1.2em]';
            return (
              <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`${gap ?? ''} text-[18px]`}>
                {item.kind === 'world' ? (
                  // Something that happened on its own: soft italic, after the clock and the time it happened.
                  <p className="m-0 max-w-[38em] font-sans italic leading-[1.8] text-lb-primary/[0.82]">
                    <span className="not-italic text-lb-accent mr-[0.5em] whitespace-nowrap">
                      <Clock aria-hidden size="0.95em" className="inline align-[-0.12em] mr-[0.35em]" strokeWidth={2} />
                      <span className="text-[0.8em] text-lb-primary/75">{formatClock(item.clock)}</span>
                    </span>
                    {line(index, item.text)}
                  </p>
                ) : (
                  <Thought label={item.kind === 'hint' ? (narrator ? `${narrator} thinks` : 'You think') : undefined}>{line(index, item.text)}</Thought>
                )}
                {hereLine(index)}
              </motion.div>
            );
          }

          if (item.kind === 'notice') {
            const prev = history[index - 1];
            let head = index - 1;
            while (history[head]?.kind === 'notice') head--;
            if (!item.alone && history[head]?.kind === 'prose') return null; // drawn with that prose
            const gap = prev?.kind === 'player' ? '' : prev?.kind === 'notice' ? 'mt-[0.45em]' : item.alone ? 'mt-12 desk:mt-14' : 'mt-[1.2em]';
            return (
              <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`${gap} text-[18px]`}>
                <Notices lines={[line(index, item.text)]} />
                {hereLine(index)}
              </motion.div>
            );
          }

          const text = item.kind === 'ending' ? `**${item.name}**` : item.text;
          const scene: Scene = item.kind === 'prose' ? item : {};
          if (!text && !scene.act && !scene.location) return null;
          const marks = item.kind === 'prose' ? item.marks : undefined;
          const notices = item.kind === 'prose' ? noticesAfter(index) : [];
          const here = (
            <>
              {notices.length > 0 && (
                <div className="mt-[1.2em]">
                  <Notices lines={notices.map((n, k) => index + 1 + k).filter(i => i <= front).map(i => line(i, notices[i - index - 1].text))} />
                </div>
              )}
              {hereLine(index + notices.length)}
            </>
          );
          // Prose that answers no line of the player's (the world moving on its own, a closed turn's coda) is its own
          // moment: a turn's gap above it, as a player's line has.
          // A passage of the story shown after the narrator's prose carries on the same turn: a paragraph's gap. Straight
          // after the player's line (a turn its shown lines carry), it answers that line as prose would: no gap of its own.
          const continues = item.kind === 'prose' && item.shown && !item.alone && history[index - 1]?.kind !== 'player';
          const ownMoment = !continues && index > 0 && history[index - 1].kind !== 'player';
          return (
            <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={ownMoment ? 'mt-12 desk:mt-14' : continues ? 'mt-[1.2em]' : undefined}>
              <SceneHeader location={scene.location} clock={scene.clock} act={scene.act} first={index === 0} />
              <ProseBlock text={text} {...reveal(index)} inFlight={inFlight && index === history.length - 1}
                marks={marks} onMark={examine} after={here} />
            </motion.div>
          );
        })}
      </AnimatePresence>

    </div>
  </div>
  );
}
