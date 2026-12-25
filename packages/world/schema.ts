// A World Story: the skeleton an author writes, and what play may add to it (ADR-0006).
// The author fixes the truth of the case, its signs, the people who matter and the few set pieces. Everyone and
// everything else is proposed by the AI as data, accepted or refused by the engine (accept.ts), and only then written.
import { z } from 'zod';
import { ClockMinutes, Id, Period, WeatherState } from '../schema/common.js';

/** Stands wherever a person or place id is expected. */
export const PLAYER = 'player';
/** Where someone who has left the story's places is. */
export const AWAY = 'away';

const Lines = z.array(z.string().min(1));

/**
 * When a scene or hint is due. Its flags are the ids of scenes played and signs seen, and `<truth>_settled`,
 * `<truth>_right` and `<truth>_closed`. `wait` counts whole turns since the last of `all`, or the first of `any`, was
 * set: 0 is the turn that set it.
 */
export const When = z.object({
  all: z.array(Id).optional(),
  /** At least one of these. */
  any: z.array(Id).min(1).optional(),
  none: z.array(Id).optional(),
  /** At least one of these is still not set. */
  notAll: z.array(Id).min(1).optional(),
  wait: z.number().int().min(0).optional(),
  clock: ClockMinutes.optional(),
}).strict();
export type When = z.infer<typeof When>;

export const Place = z.object({
  id: Id,
  name: z.string().min(1),
  about: Lines.min(1),
  /** Places that can be watched and called to from here; nothing passes by hand. */
  overlooks: z.array(Id).optional(),
  ambience: Id.optional(),
}).strict();

export const Thing = z.object({
  id: Id,
  name: z.string().min(1),
  /** The place it is in, the person who has it, or 'player'. */
  at: Id,
  about: z.string().min(1),
  /** It can change hands. */
  item: z.boolean().optional(),
  /** There for the room's sake: it can be examined, but the player is never shown it as worth their attention. */
  scenery: z.boolean().optional(),
}).strict();

export const WorldPerson = z.object({
  id: Id,
  name: z.string().min(1),
  place: Id,
  where: z.string().min(1),
  look: Lines,
  manner: Lines,
  wants: z.string().min(1),
  /** Nobody knows of them until a scene puts them somewhere. */
  hidden: z.boolean().optional(),
  /** They may not leave their place, except in a scene. */
  stays: z.boolean().optional(),
}).strict();

/** Something fixed about a person that the player must work out from its signs and tell. */
export const Truth = z.object({
  id: Id,
  person: Id,
  /** Who the player must tell; anyone, when absent. */
  to: Id.optional(),
  /** Kept from the writer of each turn; only the judge is given it, until the player has answered. */
  answer: z.string().min(1),
  question: z.string().min(1),
  /** What can be seen that points to it. `needs`: a thing that must be in the player's hands. */
  signs: z.array(z.object({ id: Id, text: z.string().min(1), needs: Id.optional() }).strict()).min(1),
  /** Words that give the answer away: no passage may use one before it is settled, unless the player said it, and nobody play brings in may be described by one. */
  words: z.array(z.string().min(3)).min(1),
  /** What must come out when the player answers. */
  right: Lines.min(1),
  wrong: Lines.min(1),
  /** What is established from then on, either way. */
  settles: Lines.min(1),
  diary: z.object({ name: z.string().min(1), right: z.string().min(1), wrong: z.string().min(1) }).strict(),
}).strict();
export type Truth = z.infer<typeof Truth>;

/** A set piece. `lines` are read word for word after the turn's passage; `must` is what the passage itself has to carry. */
export const Scene = z.object({
  id: Id,
  when: When,
  lines: z.array(z.object({ as: z.enum(['scene', 'thought', 'world', 'notice']), text: z.string().min(1) }).strict()).optional(),
  must: Lines.optional(),
  /** Things and people put somewhere; a person may be given a posture, and what they are called from now on. What the player holds stays in their hands. */
  puts: z.array(z.object({ id: Id, at: Id, where: z.string().min(1).optional(), name: z.string().min(1).optional() }).strict()).optional(),
  /** Nobody who does not belong in the player's place may still be there. */
  private: z.boolean().optional(),
  /** Someone new is brought in and read aloud in this turn's passage; the scene waits until somebody is. */
  reads: z.boolean().optional(),
  /** Truths no longer to be answered. One still open is never told, and never ruled on. */
  closes: z.array(Id).optional(),
  /** The passage before it is a sentence or two. */
  brief: z.boolean().optional(),
  cues: z.array(Id).optional(),
  diary: z.object({ name: z.string().min(1), summary: z.string().min(1) }).strict().optional(),
  ending: z.object({ id: Id, name: z.string().min(1) }).strict().optional(),
}).strict();
export type Scene = z.infer<typeof Scene>;

export const WorldStory = z.object({
  format: z.literal('world'),
  id: Id,
  title: z.string().min(1),
  narrator: z.object({ name: z.string().min(1), voice: Lines.min(1) }).strict(),
  act: z.object({ id: z.number().int().min(0), name: z.string().min(1), dateLabel: z.string().min(1), startClockMinutes: ClockMinutes }).strict(),
  periods: z.array(Period).min(1),
  weather: WeatherState,
  /** What is so in this world, and what may not happen in it. */
  setting: Lines.min(1),
  /** How this act is meant to play: what there is to do, and how its people treat it. */
  play: Lines.min(1),
  start: z.object({ place: Id, where: z.string().min(1), opening: Lines.min(1) }).strict(),
  places: z.array(Place).min(1),
  things: z.array(Thing),
  people: z.array(WorldPerson),
  truths: z.array(Truth),
  scenes: z.array(Scene),
  /** `after`: a hint that must have been shown first. `gives`: the truth whose answer it tells outright. */
  hints: z.array(z.object({ id: Id, when: When, after: Id.optional(), gives: Id.optional(), text: z.string().min(1) }).strict()),
  /** Turns with nothing happening of its own accord before something must. */
  quietTurns: z.number().int().min(1),
}).strict();
export type WorldStory = z.infer<typeof WorldStory>;

// ── What the AI proposes ─────────────────────────────────────────────────────

const Fact = z.object({ subject: z.string(), text: z.string().min(1) });
export type Fact = z.infer<typeof Fact>;

/**
 * One turn as data, before a word of it is written. Loose where a model is loose; accept.ts is the strict part.
 * The player waits while it comes: what holds nothing is left out, and what they learn is taken from the passage (Reading).
 */
export const Proposal = z.object({
  /** What happens, in plain sentences, with the substance of what is said. */
  outcome: z.string().min(1),
  /** Every person the line or the outcome mentions, with their id. */
  about: z.array(z.object({ phrase: z.string(), id: z.string() })),
  newPeople: z.array(z.object({
    id: z.string(), name: z.string(), place: z.string(), where: z.string(),
    look: z.array(z.string()), manner: z.string(), truth: z.string(), wants: z.string(),
  })).default([]),
  newThings: z.array(z.object({ id: z.string(), name: z.string(), at: z.string(), about: z.string() })).default([]),
  /** Who changes place or posture, themselves or with help. */
  moved: z.array(z.object({ id: z.string(), place: z.string(), where: z.string() })).default([]),
  /** What changes hands or is put down. */
  passed: z.array(z.object({ thing: z.string(), to: z.string() })).default([]),
  /** Signs of an unsettled truth the player sees this turn. */
  signs: z.array(z.string()).default([]),
  /** The truths the player's line gives an answer to, each with the words of the line that give it. */
  answers: z.array(z.object({ truth: z.string(), said: z.string() })).default([]),
  /** The player says what someone made in play is, and how near they are. */
  reading: z.object({ person: z.string(), verdict: z.enum(['right', 'partly', 'wrong']) }).nullable().default(null),
  /** Someone made in play whose truth is said aloud this turn. */
  told: z.string().nullable().default(null),
  /** What someone does unprompted this turn, if anything. */
  happens: z.string().nullable().default(null),
  minutes: z.number(),
});
export type Proposal = z.infer<typeof Proposal>;

export const ProblemKind = z.enum(['contradiction', 'repeat', 'unanswered', 'impossible', 'period', 'dropped', 'leak', 'unfinished']);
export const Problem = z.object({ kind: ProblemKind, quote: z.string(), why: z.string() });
export type Problem = z.infer<typeof Problem>;

/** The continuity editor's reading of a passage: what is wrong with it, and what it adds that must now hold. */
export const Reading = z.object({ problems: z.array(Problem), learned: z.array(Fact) });
export type Reading = z.infer<typeof Reading>;

// ── What an Investigation stores ─────────────────────────────────────────────

/** A whole turn is one Event, appended once everything in it is settled: a turn is recorded entire or not at all. */
export const WorldEvent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('WorldStarted'), story: Id }),
  z.object({
    kind: z.literal('WorldTurned'),
    /** The player's line; null when they let time pass. */
    text: z.string().nullable(),
    did: Proposal,
    verdicts: z.array(z.object({ truth: Id, right: z.boolean() })),
    scenes: z.array(Id),
    passage: z.string(),
    learned: z.array(Fact),
    /** What was refused, caught and spent on the way: how a run of faults is read back from the log. `left`: faults still in the passage as read. */
    notes: z.object({ refused: z.array(z.string()), caught: z.array(Problem), left: z.array(Problem), ms: z.record(z.string(), z.number()) }),
  }),
  z.object({ kind: z.literal('WorldHint'), hint: Id }),
]);
export type WorldEvent = z.infer<typeof WorldEvent>;
export type WorldTurned = Extract<WorldEvent, { kind: 'WorldTurned' }>;
/** What is known of a turn before its passage is written. */
export type Settled = Pick<WorldTurned, 'kind' | 'did' | 'verdicts' | 'scenes'>;
