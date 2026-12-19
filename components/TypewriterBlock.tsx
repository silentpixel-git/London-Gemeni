
import React, { useState, useEffect, useLayoutEffect } from 'react';
import { StoryRenderer, type Mark } from './StoryRenderer';

interface TypewriterBlockProps {
  text: string;
  /** Called after each reveal step, once the new text is laid out (the feed follows the caret with it). */
  onProgress?: () => void;
  /** Told when the text starts typing in and when it is all out. */
  onTyping?: (typing: boolean) => void;
  marks?: Mark[];
  onMark?: (name: string) => void;
  /** Shown once the whole text is out (a scene's who-is-here line). */
  after?: React.ReactNode;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const TypewriterBlock: React.FC<TypewriterBlockProps> = ({
  text = "",
  onProgress,
  onTyping,
  marks,
  onMark,
  after,
}) => {
  const [displayedText, setDisplayedText] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  useEffect(() => {
    if (displayedText.length === text.length) {
      setIsTyping(false);
      return;
    }

    if (prefersReducedMotion()) {
      if (displayedText !== text) setDisplayedText(text);
      return;
    }

    setIsTyping(true);

    const timeout = setTimeout(() => {
      const distance = text.length - displayedText.length;
      // 2.4x the original 2/6/12, so the prose keeps pace with a live stream
      // instead of trailing it by seconds. Rate chosen against the four-variant
      // reveal explorer on the throwaway/typewriter-reveal-prototypes branch.
      const chunkSize = distance > 100 ? 29 : (distance > 40 ? 14 : 5);
      setDisplayedText(text.slice(0, displayedText.length + chunkSize));
    }, 12);

    return () => clearTimeout(timeout);
  }, [text, displayedText]);

  useLayoutEffect(() => {
    onProgress?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayedText, isTyping]); // once more when the caret goes: `after` is what the reader follows then

  useEffect(() => {
    if (text.length < displayedText.length) {
      setDisplayedText('');
    }
  }, [text, displayedText]);

  // Before paint, so nothing that waits for the text is drawn ahead of it. A block no longer typed is all out.
  const typingIn = displayedText !== text;
  useLayoutEffect(() => {
    onTyping?.(typingIn);
    return () => onTyping?.(false);
  }, [typingIn, onTyping]);

  const handleSkip = () => {
    if (!window.getSelection()?.isCollapsed) return; // don't kill text selection
    setDisplayedText(text);
  };

  return (
    <div className="relative min-h-[1.8em]" onClick={handleSkip}>
      <StoryRenderer
        marks={marks}
        onMark={onMark}
        text={displayedText}
        caret={isTyping ? <span data-caret className="inline-block w-1.5 h-[1.1em] bg-lb-accent opacity-70 animate-pulse ml-0.5 align-text-bottom translate-y-[-0.1em]" /> : undefined}
      />
      {displayedText === text && after}
    </div>
  );
};
