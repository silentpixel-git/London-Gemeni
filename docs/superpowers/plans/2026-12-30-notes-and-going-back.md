# Notes and going back: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The player can write notes in the diary, and can return to any earlier moment without losing anything.

**Architecture:** Going back appends a `WentBack` row to the log. The store turns the full log into the current path before either engine sees it, so the engines do not change. Notes are a table of their own that the browser reads and writes directly under Supabase's access rules.

**Tech Stack:** TypeScript, React, Zod, Supabase, the repo's `qa:*` scripts. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-30-notes-and-going-back-design.md`

## Global Constraints

- Rows of the `events` table are only ever added. No update, no delete.
- Neither engine ever receives a `WentBack`. Nothing under `packages/engine` or `packages/world` changes.
- Going back and returning make no AI call. A note never passes through `/api/turn`.
- Any moment is open: before a verdict, and after the ending.
- No live Gemini calls in any step.
- The migration is written, never applied: the owner runs it.
- UI words, exactly: `Go back to here`, `Return`, `My notes`, `Add a note`, `Back at <time>. What you left is kept under Investigations.`
- Comments and code follow the files around them. `npm run lint` is clean at every commit.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Nothing is pushed.

## Review Focus

1. **Pressing Go back twice quickly:** one move, no second row in the log (Task 3).
2. **An outdated second tab:** its button goes to the moment it shows, even on a path since left (Task 3).
3. **A turn whose request died:** going back is refused while the turn may be alive, then closes it and works (Task 3).
4. **Going back from an ended game:** the command box comes back with the line in it (Task 4).
5. **A note of only spaces, or with line breaks:** the first cannot be saved, the second keeps its breaks (Task 5).

## Files

| File | Change |
|---|---|
| `packages/schema/event.ts` | `WentBack`, `LogRow` |
| `packages/schema/path.ts` (new) | The current path, the paths left, which rows can be gone to |
| `packages/schema/turn.ts`, `view.ts`, `index.ts` | The `goTo` request; `back` on a player line; `LeftPath`; export |
| `server/investigationStore.ts` | `load` gives the full rows, the current path and the paths left |
| `server/turn.ts`, `server/worldTurn.ts` | Number rows from the full log; answer `goTo`; add `back` and `left` |
| `services/turnClient.ts`, `hooks/useInvestigation.ts` | `left` on a resume; `goTo` |
| `components/NarrativeFeed.tsx`, `InvestigationsModal.tsx`, `App.tsx` | The two buttons and the message |
| `supabase/migrations/014_notes.sql` (new) | The notes table and its access rules |
| `services/NotesRepository.ts`, `hooks/useNotes.ts`, `components/DiaryNotes.tsx` (new) | Notes: storage, state with drafts, screens |
| `components/DiaryModal.tsx` | The fifth tab; notes under a person |
| `scripts/qa-core.ts`, `qa-turn.ts`, `qa-world.ts`, `qa-browser.ts` | Tests |
| `server/TURN.md`, `GLOSSARY.md`, `docs/adr/0001-*.md` | The contract, the words, the decision |

---

### Task 1: The current path

**Files:** Create `packages/schema/path.ts`. Modify `packages/schema/event.ts`, `packages/schema/index.ts`. Test `scripts/qa-core.ts`, new section `going back` before `coverage`.

**Interfaces, produces:**

```ts
// event.ts. WentBack is not a member of EventPayload: no engine handles it.
export const WentBack = z.object({ kind: z.literal('WentBack'), to: z.number().int().min(0) }).strict();
export type LogRow = { seq: number; turn: number; payload: EventPayload | WentBack };

// path.ts
export function pathsOf(rows: LogRow[]): { current: LogEvent[]; left: LogEvent[][] };  // left: newest last row first
export function closesTurn(payload: { kind: string }): boolean;
export function canGoTo(rows: LogRow[], to: number): boolean;
export function backs(path: LogEvent[]): number[];  // per player line, in order: the seq of the row before it
```

- [ ] **Step 1: Write the failing tests.** Rows are built by a helper `r(seq, kind, extra)`. `N` is a `Narrated`, `T(text)` a `TurnReceived`, `B(to)` a `WentBack`. Assertions, on seqs:

```ts
// 0 Started, 1 N, 2 T('a'), 3 N, 4 T('b'), 5 N
check(cur(log) === '0,1,2,3,4,5' && left(log) === '', 'with no going back the path is the log');
// + 6 B(3)
check(cur(back) === '0,1,2,3' && left(back) === '0,1,2,3,4,5', 'going back ends the path there and keeps what was left');
// + 7 B(1)
check(cur(further) === '0,1' && left(further) === '0,1,2,3,4,5', 'going back again without playing leaves nothing new');
// back + 7 T('c'), 8 N
check(cur(on) === '0,1,2,3,7,8' && left(on) === '0,1,2,3,4,5', 'playing on continues from there');
// on + 9 B(5)
check(cur(returned) === '0,1,2,3,4,5' && left(returned) === '0,1,2,3,7,8', 'returning swaps the two');
// returned + 10 B(3), 11 T('d'), 12 N
check(left(third) === '0,1,2,3,7,8|0,1,2,3,4,5', 'each path left is kept, newest first');
check(backs(pathsOf(on).current).join() === '1,3', 'a line goes back to the row before it');
```

  `canGoTo` on a log with `N` at 3 followed by an `ObservationRecorded` at 4 and a `TurnReceived` at 5: true for 4; false for 3, for 5, for the seq of a `WentBack`, for 99. True for a `HintShown`, `WorldStarted`, `WorldTurned` and `WorldHint` row.

- [ ] **Step 2:** `npx tsx scripts/qa-core.ts`. Expected: fails to import `pathsOf`.
- [ ] **Step 3: Implement.** Walk the rows once, keeping the tip and each row's parent; a `WentBack` only moves the tip. A path left ends at a row that has no child and is not the tip. `closesTurn` is true for `Narrated`, `ObservationRecorded`, `HintShown`, `WorldStarted`, `WorldTurned`, `WorldHint`. `canGoTo`: the row exists, closes a turn, and the next row in the log is not an `ObservationRecorded`. `backs` reads `TurnReceived`, and `WorldTurned` with a `text` that is not null.
- [ ] **Step 4:** `npx tsx scripts/qa-core.ts && npm run lint`. Expected: no `[FAIL]`, exit 0.
- [ ] **Step 5: Commit** `Work out the current path of a log that went back`.

### Task 2: The store gives the current path

**Files:** Modify `server/investigationStore.ts`, `server/turn.ts` (`prepareOnce`, `hint`, `closesTurn`), `server/worldTurn.ts`. Test `scripts/qa-turn.ts`, `scripts/qa-world.ts`.

**Interfaces**
- Consumes: `pathsOf`, `closesTurn`, `LogRow`, `WentBack`.
- Produces: `StoredInvestigation { storyId; name; rows: LogRow[]; events: LogEvent[]; left: LogEvent[][]; headAt }`. `rows` is the full log and `events` the current path. `append(id, rows: LogRow[])`.

- [ ] **Step 1: Write the failing tests**, one per engine. Play two turns, append `{ seq: rows.length, turn: 0, payload: { kind: 'WentBack', to } }` straight to the store, with `to` the end of the first turn, then play another turn through `handleTurn`:

```ts
check('a turn after going back is written after the whole log', status === 200 && consecutive(inv.rows.map(e => e.seq)));
check('and is played from the earlier moment', !inv.events.some(e => e.seq > to && e.seq <= wentBackSeq));
```

  In `qa-world.ts` also: the text of the turn left behind is nowhere in `JSON.stringify(input)` of the next `tell` and `write` calls (record both inputs in `calls`).

- [ ] **Step 2:** `npm run qa:turn` and `npm run qa:world`. Expected: FAIL on the new checks (`rows` is undefined).
- [ ] **Step 3: Implement.** Both stores keep and return the full rows and derive `events` and `left` with `pathsOf`. The Supabase store parses each payload with `z.union([EventPayload, WorldEvent, WentBack])`. The next seq is `inv.rows.length` in `worldTurn.ts`; in `turn.ts` it is `inv.rows.length` plus the rows `closeStaleTurn` added. `turn.ts` uses `closesTurn` from `path.ts` and drops its own.
- [ ] **Step 4:** `npm run lint && npm run qa:turn && npm run qa:world && npm run qa:open-wager`. Expected: no `[FAIL]`. If `qa:turn` misses a recording, stop: nothing here may change the AI's input.
- [ ] **Step 5: Commit** `Load an Investigation as the path it is on`.

### Task 3: The goTo request

**Files:** Modify `packages/schema/turn.ts`, `packages/schema/view.ts`, `server/turn.ts`, `server/worldTurn.ts`, `services/turnClient.ts` (types), `server/TURN.md`, `GLOSSARY.md`, `docs/adr/0001-server-authoritative-event-sourced-turn.md`. Test `scripts/qa-turn.ts`, `scripts/qa-world.ts`.

**Interfaces, produces:**

```ts
// TurnRequest gains
z.object({ investigationId: z.string().min(1), goTo: z.number().int().min(0) }).strict()
// FeedItem's player line
{ kind: 'player'; text: string; /** The row the story goes back to for this line to be unsaid. */ back?: number }
// view.ts
export interface LeftPath { to: number; clock: number; line: string | null }
// the `resume` line gains `left: LeftPath[]`; a goTo is answered with a `resume` line
```

- [ ] **Step 1: Write the failing tests.** In both suites:
  - The `back` of each player line in a turn's `done.feed` equals the one in a resume. The suite's existing check that a resume renders exactly the turns' own items still passes.
  - `goTo` that `back`: status 200, one `resume` line, the feed ends just before the line, `view.clock` and the diary are those of that moment, `left` is `[{ to, clock, line }]` with the last typed line, and no AI call was made.
  - The same `goTo` again: 200, and `rows.length` has not grown.
  - `goTo` the left path's `to`: the feed equals the one before going back, and the other path is in `left` if it was played on.
  - An outdated tab: after going back and playing on, `goTo` the `back` of a line on the path left. The feed ends just before that line.
  - `goTo: 99`: 400. An Investigation that does not exist: 404. Both leave the log as it was.
  - Two at once: a store whose `append` throws `SeqConflict` answers 409.

  In `qa-turn.ts` only: with a turn open and young, 409; once older than `STALE_TURN_MS`, 200 and the turn is closed first. In `qa-world.ts` only: back past a verdict, the truth is no longer settled and can be answered again; back from the ending, `view.ended` is null and the next line is played.

- [ ] **Step 2:** Run both suites. Expected: FAIL with status 400 for `goTo`.
- [ ] **Step 3: Implement.** Order in each engine's branch: load, 404 if missing; for the older engine close or refuse an open turn exactly as `hint` does; 400 `there is no such moment in this investigation` unless `canGoTo`; append `{ kind: 'WentBack', to }` with the `turn` of row `to`, unless `to` is already the end of the current path; load again and answer as a resume. Each resume and `done` puts `back` on its player lines from `backs`; for a `done` that is the last row before the turn. `left` comes from each left path's view clock and its last player line.
- [ ] **Step 4: Write the documents.** `TURN.md`: the request, its answer and refusals, `back`, `left`, and that the events table now holds rows off the current path. `GLOSSARY.md`: **Path** ("the Events that count now; going back leaves one path and continues from an earlier Event of it"), and Investigation's "single ordered log" adjusted to match. ADR-0001: one dated paragraph saying state is the replay of the current path, and why a marker rather than copying or deleting.
- [ ] **Step 5:** `npm run lint && npm run qa:turn && npm run qa:world && npm run qa:open-wager`. Expected: no `[FAIL]`.
- [ ] **Step 6: Commit** `Go back to any earlier moment of an Investigation`.

### Task 4: Going back on the screen

**Files:** Modify `hooks/useInvestigation.ts`, `components/NarrativeFeed.tsx`, `components/InvestigationsModal.tsx`, `App.tsx`. Test `scripts/qa-browser.ts`, after the idle-Tick check, on `pageA`.

**Interfaces, produces:**
- `useInvestigation` returns `left: LeftPath[]` and `goTo(to: number): Promise<PlayerView | null>` (null when refused or busy). `goTo` holds the same busy lock as `run`, counts as activity for idle Ticks, and applies the answer as `resume` does, through one shared function. `left` is emptied wherever the feed is.
- `NarrativeFeed` gains `onGoBack?: (to: number, line: string) => void`, absent while busy.
- `InvestigationsModal` gains `left: LeftPath[]` and `onReturn: (to: number) => void`.

- [ ] **Step 1: Write the failing browser checks:**
  - Every line in the feed has a button named `Go back to here`; with the keyboard focus on it, it is visible.
  - Pressing it on `take the store key` removes that line and all after it from the feed; the command box holds `take the store key`; the store key is not in the sidebar; the message `Back at` is shown.
  - A reload shows the same feed.
  - The Investigations window shows `Left at` and the last line typed there; `Return` restores the earlier feed exactly, closes the window and empties the command box.
  - Open a second game that the script has already played to an ending through `handleTurn` (the toy Story; `qa-core.ts` holds the commands). Going back one line brings the command box back with that line in it.
- [ ] **Step 2:** `NODE_PATH=<scratchpad>/pw/node_modules QA_BROWSER_CHANNEL=chrome npm run qa:browser`. Expected: the old checks pass and the new ones fail.
- [ ] **Step 3: Implement.** The button is small text under the bubble, right-aligned. Its space is always kept, so nothing moves when it appears: hidden until the line is hovered or the button focused, always visible under `@media (hover: none)`. Without `onGoBack` it is disabled. In `App.tsx`, going back sets the prefill to the line, resets `diarySeen` to the new view's totals, and shows the message as a `success` notification with `formatClock(view.clock)`. Returning clears the prefill instead, so an old line is not put back when the box reappears. The window's row reads `Left at 8.10 pm, after "…"`, the line cut with an ellipsis, or `Left at 8.10 pm` when no line was typed.
- [ ] **Step 4:** Run Step 2 again, then `npm run lint`. Expected: no `[FAIL]`.
- [ ] **Step 5: Commit** `Go back from any line, and return from the investigations window`.

### Task 5: Notes

**Files:** Create `supabase/migrations/014_notes.sql`, `services/NotesRepository.ts`, `hooks/useNotes.ts`, `components/DiaryNotes.tsx`. Modify `components/DiaryModal.tsx`, `components/InvestigationsModal.tsx`, `App.tsx`. Test `scripts/qa-browser.ts`.

**Interfaces, produces:**

```ts
export interface Note { id: string; personId: string | null; personName: string | null; text: string; createdAt: string }
export const NotesRepository: {
  list(investigationId: string): Promise<Note[]>;                                   // newest first
  add(investigationId: string, text: string, person: Named | null): Promise<Note>;
  edit(id: string, text: string): Promise<Note>;
  remove(id: string): Promise<void>;
};
// useNotes(investigationId: string | null)
{ notes: Note[]; state: 'loading' | 'ready' | 'failed'; drafts: Record<string, string>; setDraft(key: string, text: string | null): void;
  add(text, person): Promise<boolean>; edit(id, text): Promise<boolean>; remove(id): Promise<boolean>; reload(): void }
```

Draft keys: `new`, `person:<id>`, `note:<id>`. Drafts live in the hook, so closing the diary keeps them. They are dropped when another game is opened.

- [ ] **Step 1: Write the migration**, in the style of 009, safe to run twice. Table `public.notes`: `id uuid` primary key defaulting to `gen_random_uuid()`; `investigation_id uuid NOT NULL REFERENCES public.investigations (id) ON DELETE CASCADE`; `person_id text`; `person_name text`; `text text NOT NULL CHECK (length(btrim(text)) > 0 AND length(text) <= 4000)`; `created_at` and `updated_at timestamptz NOT NULL DEFAULT now()`. Index on `investigation_id`. RLS on, with one policy `FOR ALL TO authenticated` whose `USING` and `WITH CHECK` are both the ownership `EXISTS` used in 009. Revoke all from `anon`; grant select, insert, update and delete to `authenticated`.
- [ ] **Step 2: Write the failing browser checks.** `wire` answers `/rest/v1/notes` from an array: GET by `investigation_id`, POST, PATCH and DELETE by `id`, and 500 to every write while `notesDown` is true.
  - My notes is the fifth tab. An empty box, or one with only spaces, cannot be saved.
  - A note with a line break is saved, listed first, and keeps its break.
  - `Add a note` under a person shows the note there and in My notes with the name.
  - Editing changes it. Deleting asks first, and `No` keeps it.
  - While `notesDown`: the text stays in the box and `Not saved` is shown. It is still there after closing and opening the diary, and saves once notes are up.
  - After going back to before the person was met, the note is in My notes and not under Persons.
  - A note whose name differs from the person's current name shows `Written about <name>` under the person.
  - The body of every `/api/turn` request holds no note text.
  - When the first GET fails, My notes says `Your notes could not be loaded.` with a `Try again` button.
- [ ] **Step 3:** Run `qa:browser` as in Task 4. Expected: the new checks fail.
- [ ] **Step 4: Implement.** `DiaryNotes.tsx` holds the note editor, the My notes panel and the notes under a person. The boxes are labelled `textarea`s, at most 4,000 characters, with 16px text or larger so phones do not zoom. Colours follow the note above `DocumentsPanel`. `PersonsPanel` takes the notes and matches them on `personId`; names are compared without regard to capitals. `diaryTabTotals` leaves notes out, so the player's own notes never raise the unread badge; the tab still shows its count. A swipe that starts in a `textarea` does not turn the page. The delete confirmation in the Investigations window becomes `Delete, with its notes?`.
- [ ] **Step 5:** Run `qa:browser` again, then `npm run lint`. Expected: no `[FAIL]`.
- [ ] **Step 6: Commit** `Keep notes of your own in the diary`.

### Task 6: Look at it, and run everything

- [ ] **Step 1:** `npm run qa:all`, `npm run build`, and `qa:browser` with `--screens`. Expected: no `[FAIL]`, exit 0.
- [ ] **Step 2:** Look at the screens at 1280×860 and 390×844, in light and dark: the button, the window's rows, My notes empty and filled, a note under a person, and the failed save. Five tabs must be reachable on the phone. Fix what looks wrong, with a check where one can hold it.
- [ ] **Step 3:** Read `014_notes.sql` against 009 line by line: no path lets one account read, write or move a note into another's game.
- [ ] **Step 4: Commit** any fixes. Then the final whole-branch review.
