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
    ...ctx.mentions,
    ...ctx.facts.flatMap(f => [f.statement, f.voice ?? '']),
    ...ctx.observations.map(o => o.text),
    ...ctx.ledger.flatMap(l => [...l.told, ...l.heard]),
    ...ctx.transcript.flatMap(t => t.lines.map(l => l.text)),
    ...ctx.lexicon,
    ...(ctx.narrator ? [ctx.narrator.name, ...ctx.narrator.aliases, ...ctx.narrator.voice] : []),
    // From the events, only what the player typed. The rest are ids and engine numbers: a person's
    // id is often their real name (licensing it would leak a name before its introduction), and a
    // Tick's draw or minutes are not the world's numbers. Everything an event refers to reaches the
    // narrator by label elsewhere in the context.
    ...ctx.events.flatMap(e => (e.kind === 'TurnReceived' ? [e.text] : [])),
  ];
  return parts.join(' \n ').toLowerCase();
}

/**
 * Proper nouns and numeric specifics in `prose` that appear nowhere in the
 * context. Sentence-initial words are skipped: capitalisation there is
 * grammar, not a name, and was the dominant false positive before.
 */
function findInventions(prose: string, ctx: NarrationContext): Invention[] {
  const hay = contextHaystack(ctx);
  const found = new Map<string, Invention>();
  const text = prose.replace(/[*_#>]/g, ' ');

  for (const sentence of text.split(/(?<=[.!?"”])\s+/)) {
    const body = sentence.trim().replace(/^[^\s]+\s*/, '');
    for (const m of body.matchAll(/\b([A-Z][a-z]{2,})\b/g)) {
      const lower = m[1].toLowerCase();
      if (GENERIC.has(lower) || hay.includes(lower)) continue;
      found.set(`name:${lower}`, { kind: 'name', token: m[1] });
    }
  }
  // Whole numbers only: "29" is not earned by a context that says "1290".
  const numbers = new Set(hay.match(/\d+/g) ?? []);
  for (const m of text.matchAll(/\b(\d+)\b/g)) {
    if (!numbers.has(m[1])) found.set(`num:${m[1]}`, { kind: 'number', token: m[1] });
  }
  // Whole words: "ten" is not earned by "often" or "listen".
  const words = new Set(hay.match(/[a-z]+/g) ?? []);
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

/** Words of six or more in a row that a sentence shares with a shown line make it an echo. */
const ECHO_RUN = 6;
const wordsOf = (text: string) => text.toLowerCase().match(/[a-z]+/g) ?? [];

/**
 * The prose without the sentences that restate a line shown word for word straight after it
 * (`ctx.shown`). The prompt forbids it and the narrator still does it; the player then reads the
 * lamplighter twice. A sentence that shares a run of words with a shown line goes, whatever else it
 * says. If nothing would be left, the prose is kept as it is.
 */
export function withoutShown(prose: string, shown: string[]): string {
  const runs = new Set(shown.flatMap(line => {
    const w = wordsOf(line);
    return w.slice(0, Math.max(0, w.length - ECHO_RUN + 1)).map((_, i) => w.slice(i, i + ECHO_RUN).join(' '));
  }));
  if (runs.size === 0) return prose;
  const echoes = (sentence: string) => {
    const w = wordsOf(sentence);
    for (let i = 0; i + ECHO_RUN <= w.length; i++) if (runs.has(w.slice(i, i + ECHO_RUN).join(' '))) return true;
    return false;
  };
  const kept = prose.split(/\n\s*\n/).map(para => para.split(/(?<=[.!?]["”’]?)\s+/).filter(s => !echoes(s)).join(' ').trim()).filter(Boolean);
  return kept.length ? kept.join('\n\n') : prose;
}
