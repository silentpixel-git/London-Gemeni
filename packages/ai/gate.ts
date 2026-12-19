// The invention gate (ADR-0002): prose may not contain a proper noun or a
// numeric specific that appears in neither the turn's context nor the
// Investigation's Observations in scope. Ported from the old engine's
// detector, which caught two live bugs prompt rules had already forbidden:
// a name borrowed from wider canon, and a fabricated quantity.
//
// Story-agnostic on purpose: the only names allowed without context are the
// Story's narrator and its declared lexicon. Everything else must be earned
// by the turn.
import type { NarrationContext, NarrationResult } from '../schema/index.js';
import { PRESSES } from './selection.js';

/** Vocabulary that is never story-specific: honorifics, calendar words, counting. */
const GENERIC = new Set([
  'mr', 'mrs', 'miss', 'ms', 'dr', 'doctor', 'sir', 'madam', 'lord', 'lady', 'master', 'mistress',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'god', 'heaven',
]);
const SMALL_COUNTS = new Set(['one', 'two', 'a', 'an', 'single', 'both', 'half', 'first', 'second']);
const SPELLED = /\b(three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand)\b/gi;

export interface Invention { kind: 'name' | 'number'; token: string }
export interface GateVerdict { ok: boolean; inventions: Invention[] }

/** Everything the narrator was told this turn, flattened. */
function contextHaystack(ctx: NarrationContext): string {
  const parts: string[] = [
    ctx.storyTitle, ctx.act.name, ctx.act.dateLabel, ctx.clock.period, ctx.clock.weather,
    ctx.location.name, ...ctx.location.beats,
    ...ctx.personsPresent.flatMap(p => [p.label, p.disposition, ...p.beats]),
    ...ctx.objectsVisible.map(o => o.name),
    ...ctx.personsNamed.map(p => p.label),
    ...ctx.beats,
    ...ctx.shown,
    ...(ctx.lately ?? []),
    ...ctx.mentions,
    ...ctx.facts.flatMap(f => [f.statement, f.voice ?? '']),
    ...ctx.observations.map(o => o.text),
    ...ctx.ledger.flatMap(l => [...l.told, ...l.heard]),
    ...ctx.transcript.flatMap(t => t.lines.map(l => l.text)),
    ...ctx.lexicon,
    ...(ctx.narrator ? [ctx.narrator.name, ...ctx.narrator.aliases, ...ctx.narrator.voice] : []),
    // From the events, only what the player typed and why an action came to nothing (the engine's own words, or a
    // press for an answer with an authored question). The rest are ids and engine numbers: a person's
    // id is often their real name (licensing it would leak a name before its introduction), and a
    // Tick's draw or minutes are not the world's numbers. Everything an event refers to reaches the
    // narrator by label elsewhere in the context.
    ...ctx.events.flatMap(e => (e.kind === 'TurnReceived' ? [e.text] : e.kind === 'IntentRejected' ? [e.reason] : [])),
  ];
  return parts.join(' \n ').toLowerCase();
}

/**
 * Proper nouns and numeric specifics in `prose` that appear nowhere in the
 * context, each matched whole. Sentence-initial words are skipped:
 * capitalisation there is grammar, not a name, and was the dominant false
 * positive before.
 */
function findInventions(prose: string, ctx: NarrationContext): Invention[] {
  const hay = contextHaystack(ctx);
  // Whole words: "Ned" is not earned by "opened", nor "ten" by "often". A name may differ
  // from the context's word by a plural or possessive s ("the Keeper's" for "The Keepers'").
  const words = new Set(hay.match(/[a-z]+/g) ?? []);
  const earned = (w: string) => words.has(w) || words.has(`${w}s`) || (w.endsWith('s') && words.has(w.slice(0, -1)));
  const found = new Map<string, Invention>();
  const text = prose.replace(/[*_#>]/g, ' ');

  for (const sentence of text.split(/(?<=[.!?"”])\s+/)) {
    const body = sentence.trim().replace(/^[^\s]+\s*/, '');
    for (const m of body.matchAll(/\b([A-Z][a-z]{2,})\b/g)) {
      const lower = m[1].toLowerCase();
      if (GENERIC.has(lower) || earned(lower)) continue;
      found.set(`name:${lower}`, { kind: 'name', token: m[1] });
    }
  }
  // Whole numbers only: "29" is not earned by a context that says "1290".
  const numbers = new Set(hay.match(/\d+/g) ?? []);
  for (const m of text.matchAll(/\b(\d+)\b/g)) {
    if (!numbers.has(m[1])) found.set(`num:${m[1]}`, { kind: 'number', token: m[1] });
  }
  for (const m of text.matchAll(SPELLED)) {
    const lower = m[1].toLowerCase();
    if (SMALL_COUNTS.has(lower) || words.has(lower)) continue;
    found.set(`num:${lower}`, { kind: 'number', token: m[1] });
  }
  return [...found.values()];
}

/**
 * Prose and Observations are both checked; an Observation is canon the moment it is accepted.
 * `unintroduced`: the names of people the player has not been introduced to, which the server
 * passes and the narrator never sees. They are refused anywhere, the start of a sentence or a
 * quotation included ("Ines," she says), unless the player typed them.
 */
export function gateNarration(ctx: NarrationContext, result: NarrationResult, unintroduced: string[] = []): GateVerdict {
  const typed = ctx.events.flatMap(e => (e.kind === 'TurnReceived' ? [e.text.toLowerCase()] : []));
  const leaks = (text: string): Invention[] => unintroduced
    .filter(n => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text) && !typed.some(t => t.includes(n.toLowerCase())))
    .map(token => ({ kind: 'name' as const, token }));
  const inventions = [
    ...findInventions(result.prose, ctx), ...leaks(result.prose),
    ...result.observations.flatMap(o => [...findInventions(o.text, ctx), ...leaks(o.text)]),
  ];
  const seen = new Set<string>();
  const unique = inventions.filter(i => { const k = `${i.kind}:${i.token.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { ok: unique.length === 0, inventions: unique };
}

/** Words of six or more in a row that a sentence shares with a shown line are an echo of it. */
const ECHO_RUN = 6;
/** This many in a row are an echo however long the sentence around them. */
const ECHO_LONG = 9;
const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[’']/g, '').match(/[a-z]+/g) ?? [];
const runsOf = (text: string) => { const w = wordsOf(text); return w.slice(0, Math.max(0, w.length - ECHO_RUN + 1)).map((_, i) => w.slice(i, i + ECHO_RUN).join(' ')); };
const ABBREVIATION = /\b(mr|mrs|ms|dr|st|mme|messrs|rev|capt|col|gen|lt|sgt|no|vol|ch|p|pp|viz|cf|etc)\.$/i;

/** After a question or a cry: the words that say who said it ("he asked.", "Holmes asked."), which belong to the speech. */
const SAID = 'said|asked|cried|replied|answered|inquired|enquired|demanded|exclaimed|called|shouted|returned|repeated|murmured|muttered|whispered|says|asks|cries|replies|answers';
const UNSAID = /[?!…]["”]$/;
const ATTRIBUTION = new RegExp(`^(?:\\p{Ll}|(?:\\p{Lu}[\\p{L}’'.-]*\\s+){1,3}(?:${SAID})(?![\\p{L}’']))`, 'u');
/** Whether `next`, following speech, says who said it; undefined while too little of it has come to tell. */
function attributes(next: string): boolean | undefined {
  if (ATTRIBUTION.test(next)) return true;
  return /^(?:\p{Lu}[\p{L}’'.-]*\s+){0,3}[\p{L}’'.-]*$/u.test(next) && !/\s\p{Ll}[\p{L}’'.-]*\s/u.test(next) ? undefined : false;
}

/** A paragraph that has reached this many words, or sentences, breaks before its next sentence. */
const PARA_WORDS = 50;
const PARA_SENTENCES = 4;
const SENTENCE_END = /[.!?…]["”’'*_)]*$/;

/**
 * The prose set in readable paragraphs as it streams; the prompt asks for them and is not always heeded. Each break
 * is decided where a sentence ends, from what came before it, so what has been sent never changes. Two rules, as
 * printed fiction sets dialogue: when speech ends and the prose moves on, a new paragraph (an attribution after it,
 * "said Holmes.", is part of it); and a paragraph that has reached PARA_WORDS words or PARA_SENTENCES sentences
 * breaks before its next sentence, unless that sentence opens with speech, which keeps the line leading into it.
 * The narrator's own paragraphs are kept, no word changes, and leading and trailing whitespace go. Sentences end as
 * sentencesOf has them: never inside a quotation or after an abbreviation.
 */
export class ParagraphStream {
  private quoted = false;
  /** The sentence so far. */
  private sentence = '';
  private words = 0;
  private sentences = 0;
  private endedSpeech = false;
  /** Whitespace held until the next character shows what it is; `boundary` when it follows a sentence's end. */
  private held = '';
  private boundary = false;
  private started = false;
  /** What has come after a question or a cry, held until it shows whether it says who spoke. */
  private ahead: string | null = null;

  push(delta: string): string {
    let out = '';
    for (const c of delta) {
      if (this.ahead === null && this.held && !/\s/.test(c) && /\p{L}/u.test(c) && !this.quoted && UNSAID.test(this.sentence)) this.ahead = '';
      if (this.ahead !== null) {
        this.ahead += c;
        const said = attributes(this.ahead);
        if (said !== undefined) out += this.settle(said);
        continue;
      }
      out += this.take(c);
    }
    return out;
  }

  /** The held words let go, as the speech's own sentence (`said`) or the start of the next. */
  private settle(said: boolean): string {
    const text = this.ahead!;
    this.ahead = null;
    if (said) { this.held = ' '; this.boundary = false; }
    let out = '';
    for (const c of text) out += this.take(c);
    return out;
  }

  private take(c: string): string {
    if (/\s/.test(c)) {
      if (!this.held) this.boundary = this.endsSentence();
      this.held += c;
      return '';
    }
    const gap = this.held ? this.resolve(c) : '';
    if (c === '“') this.quoted = true;
    else if (c === '”') this.quoted = false;
    else if (c === '"') this.quoted = !this.quoted;
    this.sentence += c;
    this.started = true;
    return gap + c;
  }

  /** Words still held are sent; what is held after them is trailing whitespace. */
  end(): string {
    const out = this.ahead === null ? '' : this.settle(false);
    this.held = '';
    return out;
  }

  private endsSentence(): boolean {
    return !this.quoted && SENTENCE_END.test(this.sentence) && !ABBREVIATION.test(this.sentence.replace(/["”’'*_)]+$/, ''));
  }

  /** The held whitespace, now that `next` follows it: a paragraph break, or as it was. */
  private resolve(next: string): string {
    const held = this.held;
    this.held = '';
    if (!this.started) return '';
    const blank = /\n\s*\n/.test(held);
    // Speech that runs on into a new paragraph leaves its quote open there and opens a fresh one: each paragraph starts unquoted.
    if (blank) this.quoted = false;
    if (this.boundary || blank) {
      this.words += this.sentence.split(/\s+/).filter(Boolean).length;
      this.sentences++;
      this.endedSpeech = /[”"]$/.test(this.sentence);
      this.sentence = '';
    }
    const opensSpeech = next === '“' || (next === '"' && !this.quoted);
    const full = this.words >= PARA_WORDS || this.sentences >= PARA_SENTENCES;
    if (blank || (this.boundary && (this.endedSpeech || (full && !opensSpeech)))) {
      this.words = 0; this.sentences = 0; this.endedSpeech = false;
      return '\n\n';
    }
    if (this.boundary) return ' ';
    this.sentence += held;
    return held;
  }
}

/** The whole prose through a ParagraphStream: the paragraphs the stream showed. */
export function paragraphed(prose: string): string {
  const p = new ParagraphStream();
  return p.push(prose) + p.end();
}

/**
 * Sentences, never broken inside a quotation or after an abbreviation: dropping one must not
 * strand "Mr." or leave a quotation unclosed. A quotation with its attribution is one sentence.
 */
function sentencesOf(para: string): string[] {
  const out: string[] = [];
  let start = 0, quoted = false;
  for (let i = 0; i < para.length; i++) {
    const c = para[i];
    if (c === '“') quoted = true;
    else if (c === '”') quoted = false;
    else if (c === '"') quoted = !quoted;
    if (quoted || !/\s/.test(c) || i === 0) continue;
    const before = para.slice(start, i);
    if (!/[.!?…]["”’'*_)]*$/.test(before) || ABBREVIATION.test(before.replace(/["”’'*_)]+$/, ''))) continue;
    let next = i;
    while (next < para.length && /\s/.test(para[next])) next++;
    if (UNSAID.test(before) && attributes(para.slice(next))) continue;
    out.push(before);
    i = next;
    start = i; i--;
  }
  if (start < para.length) out.push(para.slice(start));
  return out;
}

/**
 * The prose of a turn in which someone presses the player for an answer (selection.ts), with their question in it:
 * it is how the player learns what is wanted, and the narrator now and then only says they were not satisfied.
 */
export function withQuestion(prose: string, ctx: NarrationContext): string {
  const question = ctx.events.flatMap(e => (e.kind === 'IntentRejected' ? [e.reason.split(PRESSES)[1]] : [])).find(q => q?.endsWith('?'));
  return question && !prose.includes('?') ? `${prose}\n\n“${question}”` : prose;
}

/** Events that put a thing somewhere: a turn with one of these may say so. */
const MOVES = new Set<string>(['Taken', 'Dropped', 'Given', 'ObjectPlaced']);

/** Whether the narrator ("I", "you", "we") picks up or puts down the thing called `noun`, or, when it is not `carried`, has it in hand. */
function handles(sentence: string, noun: string, carried: boolean): boolean {
  const said = sentence.replace(/["“][^"”]*["”]?/g, ' ');
  const it = `(?:it|(?:[\\w’'-]+ ){0,4}${noun.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`;
  const acts = [
    `(?:pick|took|take|taking|lift)(?:ed|ing)? up ${it}`,
    `(?:pick|took|take|taking)(?:ed|ing)? ${it} (?:up|from|off|in(?:to)? my|in(?:to)? your)\\b`,
    `lift(?:ed|ing)? ${it}`,
    `reach(?:ed|ing)? (?:out )?for ${it}`,
    `(?:set|setting|put|putting|lay|laid|laying|place|placed|placing|lower|lowered|lowering) ${it} (?:back|aside|upon|on|down(?! to))\\b`,
    `(?:set|setting|put|putting|laid|laying) down ${it}`,
    ...(carried ? [] : [`(?:turn|weigh|held|hold)(?:ed|ing)? ${it}[^.;]{0,30}\\b(?:hands?|fingers|palm)`]),
  ];
  // The narrator is who does it: nobody else is named between, and it is not something left undone.
  const gap = "((?:(?!\\b(?:he|she|they|not|never|without)\\b|n['’]t\\b|\\b[A-Z][a-z])[^.;])*?)";
  return new RegExp(`\\b(?:I|[Yy]ou|[Ww]e)\\b${gap}\\b(?:${acts.join('|')})`).test(said);
}

/**
 * The prose of a turn that examines something, without the sentences in which the narrator picks the thing up or
 * puts it down: the engine moved nothing, so the inventory would contradict them. The prompt says so and is not
 * always heeded. Null when such a sentence cannot simply go, being all there is or carrying the description the
 * beats require; the caller narrates again. A thing some Event did move, or a beat itself handles, is not judged.
 */
export function withoutHandling(prose: string, ctx: NarrationContext): string | null {
  const still = ctx.events.flatMap(e => {
    const o = e.kind === 'Examined' ? ctx.objectsVisible.find(x => x.id === e.object) : undefined;
    if (!o || ctx.events.some(m => MOVES.has(m.kind) && 'object' in m && m.object === o.id)) return [];
    return [{ noun: o.name.split(' ').at(-1)!, carried: !!o.carried }];
  });
  const wrong = (sentence: string) => still.some(o => handles(sentence, o.noun, o.carried));
  if (ctx.beats.some(wrong)) return prose;
  const paras = prose.split(/\n\s*\n/).map(sentencesOf);
  const dropped = paras.flat().filter(wrong);
  if (!dropped.length) return prose;
  const kept = paras.map(p => p.filter(s => !wrong(s)).join(' ').trim()).filter(Boolean).join('\n\n');
  const told = new Set(wordsOf(ctx.beats.join(' ')).filter(w => w.length > 3));
  const left = new Set(wordsOf(kept));
  const lost = new Set(wordsOf(dropped.join(' ')).filter(w => told.has(w) && !left.has(w)));
  return kept && lost.size < 3 ? kept : null;
}

/**
 * The prose without the sentences that restate a line shown word for word straight after it
 * (`ctx.shown`). The prompt forbids it and the narrator still does it. A sentence is an echo when
 * runs of six words it shares with a shown line cover at least half of it, or ECHO_LONG words of it in a row;
 * a run the turn's beats or Facts also hold (`own`) is the narrator's to say and never counts. Unchanged when
 * nothing echoes, and empty when nothing else was said: the shown lines say it.
 */
export function withoutShown(prose: string, shown: string[], own: string[] = []): string {
  const theirs = new Set(own.flatMap(runsOf));
  const runs = new Set(shown.flatMap(runsOf).filter(r => !theirs.has(r)));
  if (runs.size === 0) return prose;
  const echoes = (sentence: string) => {
    const w = wordsOf(sentence);
    const covered = new Set<number>();
    for (let i = 0; i + ECHO_RUN <= w.length; i++) if (runs.has(w.slice(i, i + ECHO_RUN).join(' '))) for (let k = i; k < i + ECHO_RUN; k++) covered.add(k);
    let row = 0, longest = 0;
    for (let i = 0; i < w.length; i++) { row = covered.has(i) ? row + 1 : 0; longest = Math.max(longest, row); }
    return w.length > 0 && (covered.size * 2 >= w.length || longest >= ECHO_LONG);
  };
  const paras = prose.split(/\n\s*\n/).map(sentencesOf);
  if (!paras.some(p => p.some(echoes))) return prose;
  const kept = paras.map(p => p.filter(s => !echoes(s)).join(' ').trim()).filter(Boolean);
  return kept.join('\n\n');
}
