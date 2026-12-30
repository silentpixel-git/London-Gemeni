# Notes and going back: design

Status: waiting for the owner's approval. Nothing is built.

## What it is for

Moonmist showed two things worth having. The player keeps notes of their own, and a wrong turn is not final. The game
gives both without ever saying what matters.

- **Goal:** the player can write notes in the diary, and can return to any earlier moment without losing anything.
- **Not a goal:** named save points, notes about places, search, or showing the paths as a tree.
- **Would make it a failure:** a note reaching the AI, going back losing play for good, or either feature hinting at a solution.

## Going back

**What the player sees**

- Each of the player's own lines has a small **Go back to here** button. It shows on hover or keyboard focus, and always
  on a touch screen. It is off while a turn is being written.
- Pressing it returns the story to just before that line. The feed, sidebar, clock and diary all follow, and the line is
  put in the command box, replacing what was there. Nothing is sent until the player sends it.
- There is no "are you sure", because nothing is lost. A short message says so: "Back at 7.40 pm. What you left is kept
  under Investigations."
- Under the open game in the Investigations window, each path left behind is listed, newest first, with its time, the last
  line typed on it, and a **Return** button. Returning keeps the path being left in the same way.
- Any moment is open: before one of Holmes's verdicts, and after the ending (owner's decision, 30 December 2026).

```
  Investigation 3   CURRENT                          [Open] [Delete]
    Left at 8.10 pm, after "Tell Holmes he is a sailor"     [Return]
```

**How it works**

- Going back appends one row to the log: `{ kind: 'WentBack', to: <seq> }`, meaning "the story goes on from the end of
  event `to`". Rows are still only ever added, so the database rules stay as they are.
- One pure function turns the full log into the **current path**: the events that count now. A row's path is the path of
  the row before it plus itself; a `WentBack` row's path is the path of the row it names. The same function finds the
  paths left behind: each last event that nothing continues from and that is not on the current path.
- This happens where the log is loaded, before either engine sees it. Both engines get the current path and never meet a
  `WentBack`, so neither changes how it plays, and the AI is never told what happened on another path.
- The next free row number must come from the full log, not from the length of the current path. Both turn handlers use
  the current path today (`server/worldTurn.ts`, `server/turn.ts`) and change to a number the store gives them.
- One new request serves both buttons: `{ investigationId, goTo: <seq> }`. It answers like a resume, with the whole feed
  and view. It makes no AI call. It is refused with 409 while a turn is open, and with 400 if `goTo` is not the end of a
  finished turn (or a shown hint) in this game.
- Each player line in the feed carries the row number to go back to, and a resume lists the paths left behind. An
  outdated second tab therefore goes to the moment it shows, not to a different one.

## Notes

**What the player sees**

- A fifth diary tab, **My notes**, with a box to write in and the notes below it, newest first. ("Quick notes" is taken by
  a later plan in `docs/diary-design.md`.)
- **Add a note** under each person in Persons. The note shows there and in My notes, with the name the person had when it
  was written.
- Notes can be edited, and deleted after a confirmation. They stay when the player goes back. One about somebody not yet
  met on this path shows in My notes only.
- If saving fails, the text stays in the box and the diary says it was not saved.
- Deleting a game deletes its notes, and the confirmation says so.

**How it works**

- A new `notes` table: id, investigation, person id and person name (both may be empty), text, created, updated. Only the
  owner of the game can read or write its notes. They go when the game goes.
- The browser reads and writes it directly, as it already does for the list of games. Notes never pass through
  `/api/turn`, so no prompt can hold one.
- A guest's notes stay with them when they sign in, because the account keeps its id.
- The AI can reuse a person's id for somebody else on another path. Where a note's name differs from the person's current
  name, Persons shows the name it was written about.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **A marker in the log (proposed)** | One game, one set of notes, nothing deleted, works for both engines | Both handlers must number new rows from the full log |
| A copy of the game for each return | Simple to build | The list fills with near-copies, and notes are split between them |
| Deleting the later rows | Smallest log | Play is gone for good, and the rule that the log is never rewritten must be loosened |

I recommended the marker in chat, and the owner answered the remaining question without objecting to it. Approving this
document settles the choice.

## What the owner does

Run migration `014_notes.sql` in the Supabase SQL editor. Until then, going back works and My notes says it cannot be
loaded. Existing games keep working.

## How we know it works

All of these run without live AI calls, so they cost nothing.

- `qa:core`: the path function: back, back again, return, back from a returned path, and which paths count as left.
- `qa:world` and `qa:turn`: go back and play on in each engine; past a verdict; after the ending; while a turn is open; two
  requests at once; a row number that is not a finished turn; and that the AI's input holds nothing from the path left.
- `qa:browser`: both buttons, the line back in the box, the same feed after a reload, and notes added, edited, deleted,
  kept after going back, and kept in the box when saving fails.
- `npm run qa:all`, and a look at both features on a desktop and a phone-sized screen.
- The table's access rules can only be proved against Supabase, so I read them closely and the owner's first note is the
  live check.

`server/TURN.md`, `GLOSSARY.md` and ADR-0001 are updated in the same change.

## My calls, open to correction

- No confirmation before going back.
- Paths left behind are listed for the open game only, and all of them are kept.
- Notes are about a person or about nothing in particular, not about places.
