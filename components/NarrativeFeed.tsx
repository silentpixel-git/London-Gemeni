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

interface NarrativeFeedProps {
  history: FeedItem[];
  scrollRef: React.RefObject<HTMLDivElement>;
  /** The command dock's form: the feed never types text underneath it. */
  dockRef: React.RefObject<HTMLElement>;
}

/**
 * Deterministic scene chrome above the narrated prose: the act heading (scene
 * entries only) and the pin + location-name header (any full-mode turn). Data
 * comes from engine-verified fields on the feed item — the AI has no hand
 * in it. Renders immediately; the prose typewrites below.
 */
function SceneHeader({ actHeading, location }: { actHeading?: string; location?: string }) {
  const reducedMotion = useReducedMotion();
  if (!actHeading && !location) return null;
  return (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DUR_PANEL, ease: EASE_OUT }}
      className="mb-6 flex flex-col gap-6">
      {actHeading && (
        <h4 className="m-0 pt-2 text-sm leading-normal font-bold tracking-[0.2em] uppercase text-lb-primary opacity-80 font-sans">
          {actHeading}
        </h4>
      )}
      {location && (
        <div className="flex items-center gap-2">
          <MapPin size={18} className="text-lb-accent shrink-0" />
          <span className="font-sans font-bold text-lb-primary text-[18px]">
            {location}
          </span>
        </div>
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
          const scene: { actHeading?: string; location?: string } = item.kind === 'prose' ? item : {};
          if (!text && !scene.actHeading && !scene.location) return null;
          // Prose that answers no line of the player's (the world moving on its own, a closed turn's coda) is its own
          // moment: a turn's gap above it, as a player's line has.
          const ownMoment = index > 0 && history[index - 1].kind !== 'player';
          // The latest block types in while it streams; earlier ones render whole.
          return (
            <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={ownMoment ? 'mt-12 desk:mt-14' : undefined}>
              <SceneHeader actHeading={scene.actHeading} location={scene.location} />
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
