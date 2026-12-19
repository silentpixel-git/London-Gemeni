/**
 * components/Skeleton.tsx
 *
 * One placeholder bar for a line of text still loading. It sits in a box as
 * tall as the line it stands for (`line`), so the real text lands in its place.
 * Decorative: the region it fills says it is loading.
 */

import React from 'react';

interface SkeletonProps {
  width: string;
  /** Line height of the text it stands for, px. */
  line: number;
  /** Bar height, px; half the line unless given. */
  bar?: number;
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ width, line, bar = line / 2, className = '' }) => (
  <div aria-hidden className={`flex items-center ${className}`} style={{ height: line }}>
    <span className="lb-skeleton block rounded bg-lb-primary/[0.11]" style={{ width, height: bar }} />
  </div>
);
