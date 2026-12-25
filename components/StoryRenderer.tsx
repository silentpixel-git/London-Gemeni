
import React from 'react';

export interface Mark { phrase: string; name: string }

/**
 * Plain text as it stands in a reveal: words out are text, words fading in carry their opacity, the rest are absent.
 * Words are counted by the whitespace between them, so a word split by markup or a mark is still one word.
 */
export class Reveal {
  word = 0;
  constructor(private opacityOf: (word: number) => number) {}
  get reached() { return this.opacityOf(this.word) > 0; }
  render(text: string): React.ReactNode {
    const parts: React.ReactNode[] = [];
    let plain = '';
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      const opacity = this.opacityOf(this.word);
      if (/^\s/.test(part)) this.word++;
      if (opacity <= 0) continue;
      if (opacity >= 1 || /^\s/.test(part)) { plain += part; continue; }
      parts.push(plain, <span key={this.word} style={{ opacity }}>{part}</span>);
      plain = '';
    }
    parts.push(plain);
    return parts;
  }
}

/**
 * Plain text with each still-unplaced mark's first whole-word occurrence as a button that puts "examine <name>"
 * in the command line. `left` is shared across the block's lines and consumed, so a thing is marked once.
 */
const withMarks = (text: string, left: Mark[] | undefined, onMark: ((name: string) => void) | undefined, key: string, reveal?: Reveal): React.ReactNode => {
  const shown = (t: string) => reveal ? reveal.render(t) : t;
  if (!left?.length || !onMark) return shown(text);
  let best: { m: Mark; at: number; phrase: string } | null = null;
  for (const m of left) {
    const phrase = curlQuotes(m.phrase);
    for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) {
      const before = text[at - 1], after = text[at + phrase.length];
      if ((before && /[\p{L}\p{N}]/u.test(before)) || (after && /[\p{L}\p{N}]/u.test(after))) continue;
      if (!best || at < best.at) best = { m, at, phrase };
      break;
    }
  }
  if (!best) return shown(text);
  left.splice(left.indexOf(best.m), 1);
  const { m, at, phrase } = best;
  const before = shown(text.slice(0, at));
  const reached = !reveal || reveal.reached;
  const marked = shown(phrase);
  return (
    <React.Fragment key={key}>
      {before}
      {/* A span, not a button: a button is an inline block and a phrase of several words could not wrap. */}
      {reached && <span
        role="button"
        tabIndex={0}
        onClick={() => onMark(m.name)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMark(m.name); } }}
        title={`Examine ${m.name}`}
        className="cursor-pointer border-b border-dotted border-lb-accent hover:text-lb-accent-ink hover:border-solid rounded-[2px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lb-accent"
      >
        {marked}
      </span>}
      {withMarks(text.slice(at + phrase.length), left, onMark, `${key}.`, reveal)}
    </React.Fragment>
  );
};

const parseInlineMarkdown = (text: string, left?: Mark[], onMark?: (name: string) => void, reveal?: Reveal) => {
  const shown = (t: string) => reveal ? reveal.render(t) : t;
  const parts = text.split(/(\*\*\*.*?\*\*\*|\*\*.*?\*\*|\*.*?\*|_.*?_)/g);

  return parts.map((part, j) => {
    if (part.startsWith('***') && part.endsWith('***') && part.length >= 6) {
      return <span key={j} className="font-bold italic text-lb-accent">{shown(part.slice(3, -3))}</span>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <span key={j} className="font-bold text-lb-accent">{shown(part.slice(2, -2))}</span>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return <span key={j} className="italic">{withMarks(part.slice(1, -1), left, onMark, `${j}`, reveal)}</span>;
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length >= 2) {
      return <span key={j} className="italic">{withMarks(part.slice(1, -1), left, onMark, `${j}`, reveal)}</span>;
    }

    return <span key={j}>{withMarks(part, left, onMark, `${j}`, reveal)}</span>;
  });
};

// The narrator occasionally emits the world-event blockquote inline
// (e.g. "...restless energy. > *quote.* Without...") instead of on its own
// line, which Markdown does not treat as a blockquote. Pull any inline
// "> *...*" onto its own line so it renders correctly.
const normalizeInlineBlockquotes = (text: string): string =>
  text.replace(/[ \t]*>[ \t]*(\*[^*\n]+\*)[ \t]*/g, '\n\n> $1\n\n');

// Typographer's quotes for display; the log keeps the plain marks the narrator wrote. A mark opens after the
// start of a line, a space, a bracket or an opening mark, and after a dash or emphasis marker when a word follows
// ("—“Stop”", but "surely—” he"); anything else closes. A single mark before a lowercase letter or a digit is an
// elision ('e, '88), never an opening. Each mark depends on what precedes it and the one character after, so a
// partly streamed line curls as the whole line will, save possibly its last character.
export const curlQuotes = (text: string): string => {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '"' && c !== "'") { out += c; continue; }
    const prev = out[out.length - 1];
    const next = text[i + 1];
    const word = next !== undefined && /[\p{L}\p{N}]/u.test(next);
    const opens = prev === undefined || /[\s([{\u201C\u2018]/.test(prev) || (/[\u2014\u2013*_-]/.test(prev) && (word || next === "'" || next === '"'));
    if (c === '"') out += opens ? '\u201C' : '\u201D';
    else out += opens && !(next !== undefined && /[\p{Ll}\p{N}]/u.test(next)) ? '\u2018' : '\u2019';
  }
  return out;
};

interface StoryRendererProps {
  text: string;
  /** While the text is coming in: how far the nth word has faded in, 0 for not yet out. */
  opacityOf?: (word: number) => number;
  /** Phrases naming things the player could examine (FeedItem marks): each one's first mention is a button. */
  marks?: Mark[];
  onMark?: (name: string) => void;
}

export const StoryRenderer: React.FC<StoryRendererProps> = ({ text = "", opacityOf, marks, onMark }) => {
  const safeText = curlQuotes(normalizeInlineBlockquotes(text || ""));
  const lines = safeText.split('\n');
  const left = marks ? [...marks] : undefined;

  const reveal = opacityOf && new Reveal(opacityOf);
  let first = true;

  return (
    // The reading settings signed off in the feed prototype: Lato 18px / 1.8, a 38em measure (about 74
    // characters), paragraphs 1.2em apart. Turns sit further apart than that (NarrativeFeed), so a turn reads as one unit.
    <div className="
      space-y-[1.2em] font-sans
      text-[18px] leading-[1.8]
      text-lb-primary
      max-w-[38em]
    ">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        if (reveal && !first) reveal.word++;
        first = false;
        if (reveal && !reveal.reached) return null;

        if (line.startsWith('###')) {
          return (
            <div key={i} className="pt-8 pb-4">
              <h4 className="text-sm font-bold tracking-[0.2em] uppercase text-lb-primary opacity-80 font-sans">
                {reveal ? reveal.render(line.replace(/###\s*/, '')) : line.replace(/###\s*/, '')}
              </h4>
            </div>
          );
        }

        if (line.startsWith('>')) {
          return (
            <div key={i} className="pl-6 border-l-[3px] border-lb-accent my-6 py-1">
              <p className="italic text-lb-primary leading-relaxed opacity-90">
                {parseInlineMarkdown(line.replace(/>\s*/, ''), left, onMark, reveal)}
              </p>
            </div>
          );
        }

        if (trimmed.match(/^[\*\-]\s/)) {
          const content = trimmed.replace(/^[\*\-]\s/, '');
          return (
            <div key={i} className="flex items-start gap-3 ml-2 my-2">
              <div className="mt-2.5 w-1.5 min-w-[6px] h-1.5 rounded-full bg-lb-accent opacity-90" />
              <div>{parseInlineMarkdown(content, left, onMark, reveal)}</div>
            </div>
          );
        }

        return (
          <p key={i} className="m-0 p-0">
            {parseInlineMarkdown(trimmed, left, onMark, reveal)}
          </p>
        );
      })}
    </div>
  );
};
