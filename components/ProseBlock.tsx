/**
 * components/ProseBlock.tsx
 *
 * Text that comes into the feed: a passage of prose, or a line (a thought, an event, a notice). While `revealing`,
 * its words fade in one after another at a steady pace of the client's own: the narrator's text arrives in bursts
 * of a hundred characters or so, and authored text whole. The feed (NarrativeFeed) decides which one text is revealing.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Reveal, StoryRenderer, curlQuotes, type Mark } from './StoryRenderer';

/** Between one word and the next. */
const WORD_MS = 30;
/** A long passage goes faster, so that its last word starts by now. */
const PASSAGE_MS = 2300;
const FADE_MS = 200;

export interface RevealProps {
  text: string;
  revealing: boolean;
  /** More text may still arrive. */
  inFlight?: boolean;
  /** Called as words come out, once they are laid out (the feed follows them). */
  onProgress: () => void;
  /** The last word is all in. */
  onDone: () => void;
}

const gapsIn = (text: string) => text.match(/\s+/g)?.length ?? 0;

function commonPrefix(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

/** How far each word has faded in, 0 for not yet out; undefined once all of it is simply there. */
function useReveal({ text, revealing, inFlight = false, onProgress, onDone }: RevealProps): ((word: number) => number) | undefined {
  /** When each word out so far started to fade in. */
  const born = useRef<number[]>([]);
  const lastText = useRef('');
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!revealing) return;
    const starts = born.current;
    // The final prose can differ from what streamed (the gate asked again): the words they share stay out.
    if (!text.startsWith(lastText.current)) starts.length = Math.min(starts.length, gapsIn(commonPrefix(lastText.current, text)));
    lastText.current = text;
    // A word is whole once a space follows it, or nothing more is coming.
    const words = gapsIn(text) + (inFlight ? 0 : 1);
    const gap = Math.min(WORD_MS, PASSAGE_MS / words);
    // Time spent waiting for text is not made up for.
    let next = Math.max(performance.now(), (starts.at(-1) ?? 0) + gap);
    let frame = 0;
    const tick = (t: number) => {
      for (; starts.length < words && next <= t; next += gap) starts.push(next);
      setNow(t);
      if (starts.length < words || t - (starts.at(-1) ?? 0) < FADE_MS) frame = requestAnimationFrame(tick);
      else if (!inFlight) onDone();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, revealing, inFlight]);

  const out = born.current.length;
  useLayoutEffect(() => {
    onProgress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out, revealing, text]);

  return revealing ? word => (word < out ? (now - born.current[word]) / FADE_MS : 0) : undefined;
}

interface ProseBlockProps extends RevealProps {
  marks?: Mark[];
  onMark?: (name: string) => void;
  /** Shown once the whole text is out (a scene's who-is-here line). */
  after?: React.ReactNode;
}

export function ProseBlock({ marks, onMark, after, ...reveal }: ProseBlockProps) {
  const opacityOf = useReveal(reveal);
  return (
    <div className="relative min-h-[1.8em]">
      <StoryRenderer text={reveal.text} marks={marks} onMark={onMark} opacityOf={opacityOf} />
      {!reveal.revealing && after}
    </div>
  );
}

/** A line shown word for word, its **key words** in the accent. */
export function RevealLine(props: RevealProps) {
  const opacityOf = useReveal(props);
  const reveal = opacityOf && new Reveal(opacityOf);
  const shown = (t: string) => reveal ? reveal.render(t) : t;
  return (
    <>
      {curlQuotes(props.text).split('**').map((part, i) => i % 2
        ? <b key={i} className="font-bold text-lb-accent-ink">{shown(part)}</b>
        : <React.Fragment key={i}>{shown(part)}</React.Fragment>)}
    </>
  );
}
