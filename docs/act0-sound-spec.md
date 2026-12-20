# Act 0: more sound (delta spec and score)

**Status:** plan approved by the owner (chat, 2026-12-19) and built, with the takes the owner
picked by ear.

**Classification:** delta to Act 0. Sound cues only: no line of prose, flag, gate, hint or clock changes.
The takes were generated with ElevenLabs (`eleven_text_to_sound_v3`); the owner picked one of four for each:
door bell 2, street door 3, boots 3, violin 2, opera glass 3, brass band 1, retort 4.

**Replaces:** "None for the bell" in `docs/act0-wager-score.md` §8h, Sound.

## The cues

| Moment | Rule | Cue | Heard |
|---|---|---|---|
| Holmes proposes the wager | `wager` | `brass_band` | once; 12 s, fading |
| Looking through the opera glass | `clergyman_through_glass`, `clergyman_glass_again`, `clergyman_examined_glass_again`, `soldier_examined_with_glass`, `glass_on_soldier`, `glass_on_crowd`, `glass_on_window`, `glass_on_caller` | `glass_slide` | every time |
| Holmes's closing speech | `closing_won`, `closing_lost` | `act_bell` (the church bell already in the game, unheard in Act 0 so far) | once |
| Won: the violin picked up and put down | `caller_seen_won` | `violin_down` | once |
| The door bell | `door_bell` | `door_bell` | once |
| Mr. Kemp is shown in | `caller_shown_in` | `caller_arrives`: the street door, then boots on the stairs, joined in one file | once |
| Examining the chemistry bench | new: `bench_examined`, action `examine` on `chemistry_bench`, its only effect the cue | `retort` | once |

The losing route keeps `pages_riffle`. Examining the violin stays silent: a plucked string is already the
sound of a clue found.

## Files and mix

- New files go in `public/audio/sfx/`, each with a line in `services/audioManifest.ts`, at the level of the
  existing one-shots (levelled in the file, so none needs an `SFX_TRIM`). Leading silence is cut; the boots are six steps, 3.6 s
  (the owner's limit is 4 s).
- A cue plays as its turn arrives, before the prose. That suits all of these: the bell is heard, then read.

## Golden, red first (`scripts/qa-whitechapel.ts`)

- Each cue sounds in its own turn, on the won and lost routes, by action and by waiting.
- Negatives: no bell before `bell_rung`; no violin when lost, no pages when won; no glass when a figure is
  examined by eye; the bench only the first time.
- The feed and the clock are the same as before the change.
