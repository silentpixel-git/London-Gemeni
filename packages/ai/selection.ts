// The membership checks at the seam: a Selection against its Candidate Set, and
// Observations against the narration context. The adapters apply them (README:
// a Selection naming an id outside the set becomes none) and the turn endpoint
// applies the Selection check again. The Selection rule itself lives in the
// schema (inCandidateSet), so the prover reads the same one.
import type { Ai } from './types.js';
import { Verb, inCandidateSet, sharesTopicWord, topicWords, trimSelection, type CandidateSet, type NarrationContext, type NarrationResult, type Selection } from '../schema/index.js';

/** Between who presses for an answer and the question they put: withQuestion (gate.ts) reads it back. */
export const PRESSES = ' presses for an answer: ';

/**
 * The Selection without stray words (trimSelection), or none when it names something the set
 * does not hold. Given the player's line, an ask keeps its topic only when the line shares a word
 * with one of that topic's authored phrases: a question about something else is an ask with no
 * topic (the designed deflection), never a Fact handed out unasked. The mirror of the invention
 * gate, on the selector instead of the narrator.
 */
export function confineSelection(sel: Selection, set: CandidateSet, text?: string): Selection {
  // The selector sees each tell topic's answer; the free text it writes (a flavour subject, a none reason) reaches the
  // player, so a word of an answer the player did not write themselves turns it into a plain miss.
  if (sel.kind !== 'intent' && leaks(sel.kind === 'flavour' ? sel.subject : sel.reason ?? '', set, text)) return { kind: 'none' };
  const trimmed = trimSelection(sel, set);
  if (!inCandidateSet(trimmed, set)) return { kind: 'none', reason: 'selection outside the candidate set' };
  // A line put as a question never tells, whatever the selector made of it: a question cannot commit an answer.
  if (trimmed.kind === 'intent' && trimmed.verb === 'ask' && trimmed.telling && text !== undefined && isQuestion(text)) {
    const { telling: _t, agrees: _a, ...rest } = trimmed; return confineSelection(rest, set, text);
  }
  if (trimmed.kind === 'intent' && trimmed.verb === 'ask') {
    // A judgement means something only on a line that tells.
    if (!trimmed.telling && trimmed.agrees !== undefined) { const { agrees: _a, ...rest } = trimmed; return confineSelection(rest, set, text); }
    // A topic offered only as "tell" is the player telling: a question about that subject is an ask with no topic.
    const offered = trimmed.topic ? set.topics.filter(t => t.fact === trimmed.topic && (!trimmed.person || t.person === trimmed.person)) : [];
    const tellOnly = offered.length > 0 && offered.every(t => t.direction === 'tell');
    if (tellOnly && !trimmed.telling) { const { topic: _t, agrees: _a, ...rest } = trimmed; return rest; }
    // A told answer need not name its subject ("it was the gardener" told of the letter): it is on the subject if it
    // shares a word with the subject's phrases or with its answer. A line about nothing of the kind keeps no topic,
    // so it cannot use an answer up.
    if (tellOnly) {
      if (text === undefined || sharesTopicWord(text, offered.flatMap(t => [t.phrase, ...(t.answer ? [t.answer] : [])]))) return trimmed;
      const { topic: _t, agrees: _a, ...rest } = trimmed; return rest;
    }
  }
  if (text !== undefined && trimmed.kind === 'intent' && trimmed.verb === 'ask' && trimmed.topic) {
    const phrases = set.topics.filter(t => t.fact === trimmed.topic && (!trimmed.person || t.person === trimmed.person)).map(t => t.phrase);
    if (!sharesTopicWord(text, phrases)) { const { topic: _t, ...rest } = trimmed; return rest; }
  }
  return trimmed;
}

/**
 * The tell subject a line names first, by the words of its phrases that belong to that subject alone (a word shared by
 * two subjects' phrases, "man", names neither). Undefined when the line names none of them.
 */
function firstSubjectNamed(text: string, tells: CandidateSet['topics']): string | undefined {
  const owners = new Map<string, Set<string>>();
  for (const t of tells) for (const w of topicWords(t.phrase)) owners.set(w, (owners.get(w) ?? new Set()).add(t.fact));
  for (const w of topicWords(text)) {
    const facts = owners.get(w);
    if (facts?.size === 1) return [...facts][0];
  }
  return undefined;
}

/** A selector's reply with its own words for a none dropped (and any claim that they are the world's): they may echo a verdict, and they would reach the narrator. */
export function fromSelector(sel: Selection): Selection {
  return sel.kind === 'none' && (sel.reason !== undefined || sel.inWorld) ? { kind: 'none' } : sel;
}

/**
 * A line put as a question: with its quotation marks, brackets and closing punctuation set aside, it ends in a
 * question mark (perhaps with a speech tag after it), or (after any form of address, "Mrs Hale, …") it opens with a
 * verb put before its subject ("is it…", "did he…") or "I wonder".
 * Words like what, when or whether often open a statement ("What a fool I was. It was the gardener."), so they count
 * only with the question mark.
 */
export function isQuestion(text: string): boolean {
  const t = text.trim();
  // A question mark with nothing after it but closing quotes or brackets and at most a short speech tag ("I ask.").
  const q = t.lastIndexOf('?');
  if (q >= 0) {
    const after = t.slice(q + 1).replace(/["'”’)\]]/g, '').replace(/[.!]+$/, '').trim().toLowerCase();
    if (after === '' || /^(i|he|she|we|they|you)\s+(ask|asked|say|said|wonder|wondered|enquire|enquired)$/.test(after)) return true;
  }
  // What follows the last question mark, or the whole line: a question opened by a verb, after any quotation mark or form of address ("Mrs Hale, was it…").
  const line = t.slice(q + 1).toLowerCase().replace(/^[\s"'“”‘’()[\]]+/, '');
  const comma = line.indexOf(',');
  const address = comma > 0 && /^[a-z][a-z.' ]{0,30}$/.test(line.slice(0, comma)) && !NO_ADDRESS.test(line.slice(0, comma));
  const clause = address ? line.slice(comma + 1).trim() : line;
  return /^i wonder\b/.test(clause) || INVERTED.test(clause);
}

/** Words no form of address holds: "Mrs Hale", "my dear Hale", but never "the stranger is a smuggler" or "he wrote it". */
const NO_ADDRESS = /\b(a|an|the|he|she|it|they|is|are|was|were|has|have|had|must|could|would|might|may)\b/;
/**
 * A verb put before its subject, which is what makes a question ("was it…", "is the gardener…", "did he…"). An answer
 * that runs on or leaves its subject out opens with the same verb and no subject: "was wounded in India", "has a bad leg".
 */
const INVERTED = new RegExp('^((did|does)\\s+(?!not\\b)'
  + '|(is|are|was|were|has|have|had|can|could|would|should|shall|will|might|may)\\s+(i|you|he|she|it|we|they|there|this|that|these|those)\\b'
  // "has the look of a soldier" is an answer.
  + '|(is|are|was|were|can|could|would|should|shall|will|might|may)\\s+(the|his|her|my|our|your|their)\\b)');

/**
 * The endpoint's last step before the engine (ADR-0005 §11). A told answer on a topic offered only as "tell" is
 * judged by the AI's judge when it has one; an answer that cannot be judged (no judge and no judgement already on the
 * Selection, a failed judge, or a line the judge finds is about some other subject) commits nothing and is a miss that
 * says so, so the player knows to say it again. A line the judge finds names the subject without answering ("tell him
 * about the old fellow", a description) commits nothing either: the person presses for an answer, with the Fact's
 * `question` when it has one (docs/puzzle-contract.md).
 */
export async function settleAnswer(sel: Selection, set: CandidateSet, text: string, recentTexts: string[], ai: Ai): Promise<Selection> {
  if (sel.kind !== 'intent') return sel;
  // "The clergyman is a swindler" sounds like an accusation, and the selector may call it a deduction. One that accuses
  // nobody the line names (the selector can put the person spoken to as the suspect) is weighed as a line told on no subject yet, which moves onto an answer subject by the same rules as any other.
  const suspect = sel.verb === 'deduce' && sel.person ? set.suspects.find(p => p.id === sel.person) : undefined;
  const accused = suspect !== undefined && sharesTopicWord(text, [suspect.name]);
  const deduced = sel.verb === 'deduce' && !accused && !isQuestion(text);
  if (!deduced && (sel.verb !== 'ask' || !sel.telling)) return sel;
  const intent: typeof sel = deduced ? { kind: 'intent', verb: 'ask', telling: true } : sel;
  const chosen = intent.topic ? set.topics.filter(t => t.fact === intent.topic && (!intent.person || t.person === intent.person)) : [];
  const onAnswer = chosen.length > 0 && chosen.every(t => t.direction === 'tell');
  // The answer is about the first subject the line names, whichever the selector chose (it can be swayed by what the
  // line claims): "the old fellow is an actor" is an answer about the old fellow, and so is "the old fellow is a
  // veteran, wounded in India" when the selector heard the person's own war in it and chose a subject they can be asked.
  const tells = set.topics.filter(t => t.direction === 'tell' && (onAnswer ? t.person === chosen[0].person : !intent.person || t.person === intent.person));
  // Off an answer subject, the selector's own subject competes: the line is moved only when it names an answer
  // subject before it ("the key was in the clock, the letter said so" stays about the key).
  // Moving a line onto an answer subject also needs one of that subject's phrases whole ("the old fellow", not "old").
  const whole = (fact: string) => tells.some(t => t.fact === fact && topicWords(t.phrase).every(w => topicWords(text).includes(w)));
  const named = onAnswer ? firstSubjectNamed(text, tells) : (() => { const first = firstSubjectNamed(text, [...tells, ...chosen]); return first && first !== intent.topic && whole(first) ? first : undefined; })();
  if (!onAnswer && !named) return sel;
  // A line moved off the selector's subject commits only on the judge's word that it answers this one ("I was a
  // soldier myself" is about the speaker): otherwise it goes on as the selector chose it.
  const moved = !onAnswer;
  const topic = named ?? intent.topic!;
  const offered = set.topics.filter(t => t.fact === topic && t.direction === 'tell' && (onAnswer ? t.person === chosen[0].person : !intent.person || t.person === intent.person));
  const person = offered[0].person;
  // Said to the narrator as an in-character miss, so the player knows the answer did not land and may give it again.
  const unjudged = (): Selection => ({ kind: 'none', reason: 'the answer did not carry; it may be given again' });
  if (!ai.judge) return moved ? sel : intent.agrees === undefined ? unjudged() : { ...intent, person, topic };
  const question = offered[0].question;
  // The lines before are there to say who "he" is. A line that names its subject needs none, and they can mislead: an
  // answer about the last figure just before this one had the judge call this one off its subject.
  const verdict = await ai.judge({ text, recentTexts: whole(topic) ? [] : recentTexts, subject: offered.map(t => t.phrase).join(', '), answer: offered[0].answer ?? '', ...(question ? { question } : {}) }).catch((err: unknown) => {
    console.warn('judge failed:', err instanceof Error ? err.message : err);
    return null;
  });
  if (moved && verdict !== 'right' && verdict !== 'wrong') return sel;
  if (verdict === null) return unjudged();
  if (verdict === 'unanswered') {
    const who = set.persons.find(p => p.id === person)?.name ?? 'they';
    return { kind: 'none', reason: question ? `${who}${PRESSES}${question}` : `${who} presses for an answer; that was not one yet`, inWorld: true };
  }
  return { ...intent, person, topic, agrees: verdict === 'right' };
}

/** Whether free text carries a word of a tell topic's answer that is neither in the player's line nor in the topic's phrases. */
function leaks(free: string, set: CandidateSet, text?: string): boolean {
  const own = new Set(topicWords(`${text ?? ''} ${set.topics.map(t => t.phrase).join(' ')}`));
  const hidden = new Set(set.topics.flatMap(t => (t.answer ? topicWords(t.answer) : [])).filter(w => !own.has(w)));
  return topicWords(free).some(w => hidden.has(w));
}

/**
 * A selector reply as the Selection schema reads it. Models sometimes put the verb in "kind"
 * ({"kind":"ask", ...}); that is the intent it names, not an unparseable reply.
 */
export function repairSelectionReply(reply: unknown): unknown {
  if (!reply || typeof reply !== 'object') return reply;
  const r = reply as Record<string, unknown>;
  if (typeof r.kind === 'string' && (Verb.options as readonly string[]).includes(r.kind)) {
    const { kind, ...rest } = r;
    return { kind: 'intent', verb: rest.verb ?? kind, ...rest };
  }
  return reply;
}

/** Drop Observations whose subject is not the location, a present person or a visible object. */
export function confineObservations(result: NarrationResult, ctx: NarrationContext): NarrationResult {
  const subjects = new Set<string>([ctx.location.id, ...ctx.personsPresent.map(p => p.id), ...ctx.objectsVisible.map(o => o.id)]);
  return { ...result, observations: result.observations.filter(o => subjects.has(o.subject)) };
}
