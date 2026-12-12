/**
 * components/NarrativeFeed.tsx
 *
 * Scrollable narrative history — the main reading area of the game.
 * Renders the title lockup and the feed: the player's lines and the
 * narrated prose, each prose block under its scene and act headers. An
 * ending arrives as a feed block like any other.
 */

import React, { useRef } from 'react';
import { MapPin } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { EASE_OUT, DUR_PANEL } from './motionTokens';
import { StoryRenderer, curlQuotes } from './StoryRenderer';
import { TypewriterBlock } from './TypewriterBlock';
import type { FeedItem } from '../packages/schema/view.js';
import { useFeedFollow } from '../hooks/gameState/useFeedFollow';
import { formatClock } from '../services/viewFormat';

interface NarrativeFeedProps {
  history: FeedItem[];
  scrollRef: React.RefObject<HTMLDivElement>;
  /** The command dock's form: the feed never types text underneath it. */
  dockRef: React.RefObject<HTMLElement>;
}

type Scene = { location?: string; clock?: number; act?: { id: number; name: string; dateLabel: string } };

/**
 * Deterministic scene chrome above the narrated prose, from engine-verified
 * feed fields (the AI has no hand in it). An act opens as a chapter: its name
 * as a heading, its number and date under it, then the pin, place and time.
 * Any later arrival gets a running head instead: a rule, the place on the left,
 * the time on the right. Renders immediately; the prose typewrites below.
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

export function NarrativeFeed({
  history,
  scrollRef,
  dockRef,
}: NarrativeFeedProps) {
  const reducedMotion = useReducedMotion();
  const contentRef = useRef<HTMLDivElement>(null);
  // Every block types in below the last
  // and is followed line by line, so the reader always starts at its first line.
  const follow = useFeedFollow(scrollRef, contentRef, dockRef, history.length);
  const lastPlayerIdx = history.map(h => h.kind).lastIndexOf('player');

  return (
  <div
    ref={scrollRef}
    className="flex-1 overflow-y-auto px-4 desk:px-16"
  >
    {/* Title lockup */}
    <div className="max-w-3xl mx-auto pt-8 desk:pt-14 mb-12 flex flex-col gap-1.5" data-flip>
      <h1 className="m-0 font-serif font-normal text-[clamp(44px,7vw,76px)] leading-[1.05] tracking-[-0.01em] text-lb-primary text-balance">
        London Bleeds
      </h1>
      <p className="m-0 font-serif text-[clamp(22px,3.4vw,40px)] text-lb-primary opacity-90">
        The Whitechapel Diaries
      </p>
    </div>

    {/* History */}
    <div ref={contentRef} className="max-w-3xl mx-auto" data-flip>
      <AnimatePresence initial={false}>
        {history.map((item, index) => {
          // Player command line
          if (item.kind === 'player') {
            return (
              <motion.div
                key={index}
                initial={index === lastPlayerIdx ? { y: 12, opacity: 0 } : { opacity: 1 }}
                animate={{ y: 0, opacity: 1 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.25, ease: EASE_OUT }}
                className="mt-12 desk:mt-14 mb-4"
              >
                {/* The player's line opens a turn: the prose's size, so it is not shrunk away from what answers
                    it, but italic after an accent caret, so it reads as Watson's intent and not as a heading or a
                    quotation (the bar belongs to blockquotes). The text keeps the prose's colour: the accent on
                    parchment is about 3:1, too faint for body-size text. */}
                <p className="m-0 flex gap-2.5 text-lb-primary font-sans italic text-[16px] desk:text-[18px] leading-[1.6] [overflow-wrap:anywhere]">
                  <span aria-hidden className="text-lb-accent not-italic font-bold select-none">&rsaquo;</span>
                  <span><span className="sr-only">You: </span>{curlQuotes(item.text)}</span>
                </p>
              </motion.div>
            );
          }

          const text = item.kind === 'ending' ? `**${item.name}**` : item.text;
          const scene: Scene = item.kind === 'prose' ? item : {};
          if (!text && !scene.act && !scene.location) return null;
          // Prose that answers no line of the player's (the world moving on its own, a closed turn's coda) is its own
          // moment: a turn's gap above it, as a player's line has.
          const ownMoment = index > 0 && history[index - 1].kind !== 'player';
          // The latest block types in while it streams; earlier ones render whole.
          return (
            <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={ownMoment ? 'mt-12 desk:mt-14' : undefined}>
              <SceneHeader location={scene.location} clock={scene.clock} act={scene.act} first={index === 0} />
              {index === history.length - 1
                ? <TypewriterBlock text={text} onProgress={follow} />
                : <StoryRenderer text={text} />}
            </motion.div>
          );
        })}
      </AnimatePresence>

    </div>
  </div>
  );
}
