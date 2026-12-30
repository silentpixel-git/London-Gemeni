// What leaves the server for the player's screen (server/TURN.md): the
// sidebar, the diary and the feed, as names and labels only. The client never
// holds the Story, since the Story holds the solution. Plain types, no Zod:
// the server builds these from validated data and the client only reads them.
import type { Id } from './common.js';

export interface Named { id: Id; name: string }

export interface PlayerView {
  storyTitle: string;
  /** Who tells the story (Story.narrator.name), for chrome such as the diary's title; null when the Story names none. */
  narrator: string | null;
  act: { id: number; name: string; dateLabel: string };
  /** Absolute minutes since midnight of the act's first day; may exceed 1439. */
  clock: number;
  period: Named;
  weather: Named;
  location: Named;
  inventory: Named[];
  /** People here, by the label the player knows them by (alias until introduced). `spokenTo`: the player has talked to them in this location. */
  persons: Array<Named & { spokenTo?: true }>;
  /** Objects here and not carried. `inside` names the open container holding it; `examined`: the player has examined, read or used it, or used something on it. */
  objects: Array<Named & { closed?: true; inside?: Id; examined?: true }>;
  /** `name` is the exit's first authored name (a command word); `to` the destination's name; `visited`: the player has been there. */
  exits: Array<{ id: Id; name: string; to: string; visited?: true }>;
  ended: Named | null;
  /** The Story offers hints and the game is not over. Not whether one holds now, which would leak the conditions. */
  hint: boolean;
  /** Sound ids for the client's ambience: the bed for this location in this act, the layer for this act's weather. Null: silence. */
  ambience: { bed: Id | null; weather: Id | null };
  diary: Diary;
}

/** Only what the player has discovered: no Clue, Fact or document they have not met. */
export interface Diary {
  /** Acts entered so far, in order. */
  acts: Array<{ id: number; name: string; dateLabel: string }>;
  clues: Array<{ id: Id; name: string; summary: string; act: number; clock: number }>;
  /**
   * People met, with every Fact they have told the player (the Disclosure Ledger), in their own
   * words where the Fact has a voice for them (`quoted`), else as its statement.
   */
  persons: Array<Named & { told: Array<{ text: string; quoted?: true }> }>;
  documents: Array<Named & { text: string }>;
}

/** A path the player went back from: `to` returns to its end, `clock` is the time it stopped at, `line` the last one typed on it. */
export interface LeftPath { to: number; clock: number; line: string | null }

/** One block of the feed. A turn yields its player line, its prose, what it showed word for word, then any ending. A hint is a block of its own. */
export type FeedItem =
  /** `back`: what to send as `goTo` for the story to stand just before this line. Only a line still being answered has none. */
  | { kind: 'player'; text: string; back?: number }
  /**
   * `location` and `clock` head a scene entry (opening, move, look, an act that moves the player);
   * `act` heads an opening or a new act.
   */
  | {
    kind: 'prose'; text: string; location?: string; clock?: number; act?: { id: number; name: string; dateLabel: string };
    /** On a scene entry: who is here and what lies here, by the names the sidebar uses. */
    here?: { persons: string[]; objects: string[] };
    /**
     * Phrases of this prose that name something the player could examine then, each with that thing's name for the
     * command. Only words the prose itself shows: the Story's aliases never leave the server.
     */
    marks?: Array<{ phrase: string; name: string }>;
    /** A passage of the story shown word for word straight after the narrator's prose for the same turn, or straight after the player's line when the shown lines carry the turn (a `scene` Beat). */
    shown?: true;
    /** On a shown passage: the turn showed nothing else (a quiet Tick), so it is a moment of its own. */
    alone?: true;
  }
  /** Something that happened on its own, word for word, at this clock. `alone`: the turn showed nothing else. */
  | { kind: 'world'; text: string; clock: number; alone?: true }
  /** The narrator's inner voice, word for word. `alone` as for a world event. */
  | { kind: 'thought'; text: string; alone?: true }
  /** What happened, in one short line, its key words in `**`: the engine's own, or an authored `notice`. They close a turn. `alone` as for a world event. */
  | { kind: 'notice'; text: string; alone?: true }
  /** A hint the player asked for, in the narrator's inner voice. */
  | { kind: 'hint'; text: string }
  | { kind: 'ending'; name: string };
