
import React from 'react';

const parseInlineMarkdown = (text: string) => {
  const parts = text.split(/(\*\*\*.*?\*\*\*|\*\*.*?\*\*|\*.*?\*|_.*?_)/g);

  return parts.map((part, j) => {
    if (part.startsWith('***') && part.endsWith('***') && part.length >= 6) {
      return <span key={j} className="font-bold italic text-lb-accent">{part.slice(3, -3)}</span>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <span key={j} className="font-bold text-lb-accent">{part.slice(2, -2)}</span>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return <span key={j} className="italic">{part.slice(1, -1)}</span>;
    }
    if (part.startsWith('_') && part.endsWith('_') && part.length >= 2) {
      return <span key={j} className="italic">{part.slice(1, -1)}</span>;
    }

    return <span key={j}>{part}</span>;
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
// partly typed line curls as the whole line will, save possibly its last character.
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
  /** Typewriter caret. Rendered inside the final block so it sits against the
      last character rather than dropping onto its own line beneath the prose. */
  caret?: React.ReactNode;
}

export const StoryRenderer: React.FC<StoryRendererProps> = ({ text = "", caret }) => {
  const safeText = curlQuotes(normalizeInlineBlockquotes(text || ""));
  const lines = safeText.split('\n');

  // Blank lines render nothing, so the caret belongs on the last line that has
  // content. Before any text has arrived there is no block to put it in, and it
  // falls back to the wrapper.
  let caretLine = -1;
  if (caret) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].trim()) { caretLine = i; break; }
    }
  }

  return (
    // The prototype's prose: 18px / 1.8 (16px on narrow screens) and a 68ch measure. Paragraphs of one turn
    // sit closer (0.9em) than turns do (NarrativeFeed), so a turn reads as one unit.
    <div className="
      space-y-[0.9em] font-sans
      text-[16px] desk:text-[18px] leading-[1.8]
      text-lb-primary
      max-w-[68ch]
    ">
      {caretLine === -1 && caret}
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        const tail = i === caretLine ? caret : null;

        if (line.startsWith('###')) {
          return (
            <div key={i} className="pt-8 pb-4">
              <h4 className="text-sm font-bold tracking-[0.2em] uppercase text-lb-primary opacity-80 font-sans">
                {line.replace(/###\s*/, '')}
                {tail}
              </h4>
            </div>
          );
        }

        if (line.startsWith('>')) {
          return (
            <div key={i} className="pl-6 border-l-[3px] border-lb-accent my-6 py-1">
              <p className="italic text-lb-primary leading-relaxed opacity-90">
                {parseInlineMarkdown(line.replace(/>\s*/, ''))}
                {tail}
              </p>
            </div>
          );
        }

        if (trimmed.match(/^[\*\-]\s/)) {
          const content = trimmed.replace(/^[\*\-]\s/, '');
          return (
            <div key={i} className="flex items-start gap-3 ml-2 my-2">
              <div className="mt-2.5 w-1.5 min-w-[6px] h-1.5 rounded-full bg-lb-accent opacity-90" />
              <div>{parseInlineMarkdown(content)}{tail}</div>
            </div>
          );
        }

        return (
          <p key={i} className="m-0 p-0">
            {parseInlineMarkdown(line)}
            {tail}
          </p>
        );
      })}
    </div>
  );
};
