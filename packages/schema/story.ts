// The Story: everything authored for one game, as data. The engine knows no
// particular Story (ADR-0004).
import { z } from 'zod';
import { ClockMinutes, Conditions, Disposition, Id, Lock, Period, Placement, WeatherState } from './common.js';
import { Rule } from './rule.js';

const Beats = z.array(z.string().min(1));

export const Exit = z.object({
  id: Id,
  /** What the player may call it: "north", "the yard door". */
  names: z.array(z.string().min(1)).min(1),
  to: Id,
  lock: Lock.optional(),
  /** Narrated when the player tries a locked exit. */
  lockedBeat: z.string().optional(),
}).strict();
export type Exit = z.infer<typeof Exit>;

export const Location = z.object({
  id: Id,
  name: z.string().min(1),
  beats: Beats.min(1),
  exits: z.array(Exit),
  /** Closed outside these periods; absent means always open. */
  openPeriods: z.array(Id).min(1).optional(),
  closedBeat: z.string().optional(),
  /** Sound id of the ambient bed played here (the client's table maps it to a file). */
  ambience: Id.optional(),
}).strict();
export type Location = z.infer<typeof Location>;

export const Container = z.object({
  state: z.enum(['open', 'closed', 'locked']),
  lock: Lock.optional(),
}).strict();

export const StoryObject = z.object({
  id: Id,
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)).optional(),
  beats: Beats.min(1),
  placement: Placement,
  /** Can be carried. The inventory is the set of Items whose placement is inventory. */
  item: z.boolean(),
  /** Placed but not yet visible; a revealObject Effect shows it. */
  hidden: z.boolean().optional(),
  /**
   * Examinable, but not listed: scenery for the room's sake, kept out of what the player is
   * shown as worth their attention (the objects list, the "You see" line, the Try chips,
   * underlined names). Everything else about it is an ordinary Object.
   */
  scenery: z.boolean().optional(),
  /** READ shows this text verbatim; examining the Object reads it too. */
  document: z.string().min(1).optional(),
  /** Reading this Object teaches the player this Fact; showing it tells the Fact to the person shown. */
  fact: Id.optional(),
  container: Container.optional(),
}).strict();
export type StoryObject = z.infer<typeof StoryObject>;

export const Place = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('at'), location: Id }),
  z.object({ kind: z.literal('follows'), person: Id }),
  z.object({ kind: z.literal('offstage') }),
]);
export type Place = z.infer<typeof Place>;

export const ScheduleEntry = z.object({
  default: Place,
  byPeriod: z.record(Id, Place).optional(),
}).strict();

export const Introduction = z.discriminatedUnion('kind', [
  /** Introduces themself on first talk. */
  z.object({ kind: z.literal('self') }),
  /** Named once this document Object is read. */
  z.object({ kind: z.literal('document'), object: Id }),
]);

export const Person = z.object({
  id: Id,
  name: z.string().min(1),
  /** Shown instead of the name until the introduction condition is met. */
  alias: z.string().min(1).optional(),
  introduction: Introduction.optional(),
  /** Keys are act ids as strings. An act with no entry means offstage. */
  schedule: z.record(z.string().regex(/^\d+$/), ScheduleEntry),
  disposition: Disposition,
  /** Demeanor and voice notes for the narrator. */
  beats: Beats.min(1),
}).strict();
export type Person = z.infer<typeof Person>;

export const Fact = z.object({
  id: Id,
  statement: z.string().min(1),
  /** Who knows it at the start. 'player' means the player starts knowing it (and finds its Clue on the opening turn). */
  knownBy: z.array(Id),
  /**
   * Earliest act in which a person may tell the player this Fact. It does not
   * stop the player learning it earlier from a document or a Rule; the prover
   * reports any path that does (ADR-0005).
   */
  visibleFromAct: z.number().int().min(0),
  /** Phrases the player might use to ask about it. */
  topics: z.array(z.string().min(1)).min(1),
  /** How a given person phrases it, when the plain statement would not do. */
  voices: z.record(Id, z.string().min(1)).optional(),
  /** Words that would leak this Fact if they appeared in a beat visible earlier. */
  spoilerTerms: z.array(z.string().min(1)).optional(),
  /**
   * For a Fact the player tells as their answer: the right answer, shown only to the selector to judge a told answer
   * (ADR-0005 §11), never narrated. Without it the statement is the answer.
   */
  answer: z.string().min(1).optional(),
  /**
   * For a Fact the player tells as their answer: the question the answer answers, as a line ("What is the old fellow,
   * and what has he been?"). The judge uses it to tell a line that answers from one that only names the subject; a line
   * that does not answer commits nothing, and the person puts this question again (docs/puzzle-contract.md). It must
   * not give the answer away: the validator fails a word of the answer that is not in the Fact's topics.
   */
  question: z.string().min(1).optional(),
}).strict();
export type Fact = z.infer<typeof Fact>;

export const Clue = z.object({
  id: Id,
  name: z.string().min(1),
  fact: Id,
  /** The diary line. */
  summary: z.string().min(1),
  connections: z.array(Id).optional(),
}).strict();
export type Clue = z.infer<typeof Clue>;

export const Act = z.object({
  id: z.number().int().min(0),
  name: z.string().min(1),
  anchorLocation: Id,
  startClockMinutes: ClockMinutes,
  /** Free text shown in the sidebar, e.g. "9 November 1888". */
  dateLabel: z.string().min(1),
  weather: Id,
  /** Location id → sound id: overrides that location's own bed during this act. */
  ambience: z.record(Id, Id).optional(),
}).strict();
export type Act = z.infer<typeof Act>;

export const Ending = z.object({
  id: Id,
  name: z.string().min(1),
  beats: Beats.min(1),
}).strict();
export type Ending = z.infer<typeof Ending>;

/**
 * A nudge the player can ask for. The first in authored order whose `when` holds is shown, word for word, in the
 * narrator's inner voice; order them from the most specific to the most general.
 */
export const Hint = z.object({
  id: Id,
  when: Conditions.optional(),
  /**
   * A rung of a hint ladder: this hint holds only once the hint named here has been shown. List the ladder from its
   * last rung to its first, so the next rung up comes before the one the player has already seen.
   */
  after: Id.optional(),
  text: z.string().min(1),
}).strict();
export type Hint = z.infer<typeof Hint>;

/** Who tells the story and how. Voice lines are authored style constraints, e.g. "first person, past tense". */
export const Narrator = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string().min(1)).optional(),
  voice: Beats.min(1),
}).strict();
export type Narrator = z.infer<typeof Narrator>;

export const Opening = z.object({
  act: z.number().int().min(0),
  location: Id,
  beats: Beats.min(1),
}).strict();

export const Story = z.object({
  id: Id,
  title: z.string().min(1),
  /** The day's divisions, in clock order. At least two. */
  periods: z.array(Period).min(2),
  weathers: z.array(WeatherState).min(1),
  acts: z.array(Act).min(1),
  opening: Opening,
  narrator: Narrator.optional(),
  /** Weight of "nothing happens" in an idle Tick's draw, against the eligible tick Rules' weights. Absent: some Rule fires whenever one is eligible. */
  quietWeight: z.number().int().min(1).optional(),
  /** Words the narrator may use freely although no turn context names them (a city, a nationality, a deity). */
  lexicon: z.array(z.string().min(1)).optional(),
  locations: z.array(Location).min(1),
  objects: z.array(StoryObject),
  persons: z.array(Person),
  facts: z.array(Fact),
  clues: z.array(Clue),
  rules: z.array(Rule),
  endings: z.array(Ending).min(1),
  hints: z.array(Hint).default([]),
}).strict();
export type Story = z.infer<typeof Story>;
