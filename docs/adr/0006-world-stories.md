---
status: trial
---

# World Stories: the AI proposes, the engine accepts, an editor reads beside the player

After twenty logged games the owner found the engine linear, forgetful and full of small contradictions, each mended by one more authored line. The logs agree. The narrator was never shown its own earlier prose, so it could not avoid repeating or contradicting it. Improvised detail about anyone not authored was thrown away. Act 0 had grown to 53 Rules and 70 word-for-word lines, against 7 beats left to the narrator. The parser chose from a list, so whatever was not on it came to nothing.

A **World Story** is played another way. Each turn:

1. The AI **proposes** what happens, as data: who is involved, who is new, who moves, what changes hands, what is said. The player waits for this one, so it holds nothing another step can give.
2. The engine **accepts or refuses** (`packages/world/accept.ts`). Everyone mentioned has one identity and is in one place. Things pass only between hands in reach. A sign is seen only by someone who could see it. An authored answer is never said before the player has given one. After a quiet spell something must happen. A refusal goes back once, with its reasons; what is still wrong is cut out.
3. The AI **writes** the passage, in the same reply as the proposal and straight after it; the engine rules on the proposal before any of the passage is shown. When the proposal is refused, answers a Truth or brings on a scene nobody foresaw, that passage is not used and one is written apart. The passage is written with the last passages, everything established and the words lately worn out in front of it.
4. The passage is shown a paragraph at a time as it is written. Code reads each paragraph first, so an answer the player has still to work out is never shown. An **editor** (the AI) reads the whole while the player does, for contradictions, repeats, things dropped and things impossible. What it finds stays as it was read; the passage carries a note of the slip in front of every AI job after it, and the slip is not established. What the reader learned from the passage is established from then on, and only that.

The author writes the skeleton: places, things, the people who matter and what they want, the **Truths** to be worked out and their **Signs**, and a few set scenes kept word for word.

This reverses ADR-0002, which rejected an "AI-driven world, engine guards plot only", and ADR-0003 (parsing by choice from a Candidate Set), for World Stories only. ADR-0001 stands: the log is still the only state. What changed since 0002 is that the engine now holds what the AI makes up, as data, and checks each passage against it, so consistency does not rest on the prompt.

## Considered options

- **Give the old narrator its history and keep the rest.** Rejected: it would repeat less and still could not let anyone new speak, move or be read.
- **One AI call that does all of it.** Rejected: nothing could be refused before it was written, and the engine would learn what had happened by reading prose.
- **Hold the passage back until the editor has read it, and write a faulty one again.** This was the design until 25 December 2026. The owner found the wait of five seconds and more too long, and chose to read the odd slip instead.
- **Always write the passage apart from the proposal.** The design until 25 December 2026. A call takes 1.2 to 1.8 s to begin its answer, and the player waited for that twice. The price of one reply is that whoever writes knows what the player may not be told, so code reads each paragraph as strictly as a proposal. On the same three lines, live, once each: first words after 4.9, 3.6 and 3.5 s apart, 3.9, 3.4 and 2.3 s together.
- **A cheaper, faster model.** Tried on 25 December 2026, eight lines each: Claude Haiku 5.5 and GPT-6 Luna took longer a turn than `gemini-4-helium` (about 12.7 and 9.5 s against 6.5) because more of their work had to be done again.

## Consequences

- A turn costs three or four calls to a better model and takes about five seconds in all; the first paragraph shows sooner, once what happens is settled and it is written. Whole turns on `night_halt`, live, before passages were streamed: median 4.9 to 5.9 s, 95th percentile 7 to 10 s, about 1.8 cents a turn at list price.
- The model matters. On identical input `gemini-2.5-flash` lost the thread and missed answers that `gemini-4-helium` did not.
- A turn is one Event, appended whole. There is no open turn to recover. If the AI gives nothing, the turn is refused and nothing is recorded.
- There is no reachability prover. The validator checks that every flag can be set, that an ending exists and that nothing gives an answer away early.
- Historical accuracy inside improvised detail rests on the prompt and the editor's `period` check. That is weaker than authored text.
- Both engines live side by side, chosen by the Story's `format`. When the owner has played Act 0 on this one, the loser is deleted. Neither is kept for its own sake.
