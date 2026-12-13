# The puzzle contract

Every puzzle that moves the game forward gets a contract before any of its data is written.
"Moves the game forward" means solving it sets a flag, a Clue, an act or an ending that something
else reads. The contract is part of the mechanical score (`docs/act-authoring-process.md`, phase 2),
and the owner signs it off with the score (sign-off #2).

## Why it exists

The owner's second Act 0 run (2026-12-13) broke the soldier's reading in two directions at once.
- **The evidence was there, but the player didn't know what it was for.** Examining the old fellow
  showed his heels together, chin up, stiff left leg, a skin tanned under a hotter sun, and through
  the glass a campaign ribbon. Nobody had said what a "reading" was meant to contain, so the player
  had nothing to look for.
- **Then the game solved it for him.** "Tell holmes about the old fellow" makes no claim, yet the
  judge accepted it as right. The verdict then put the answer in Watson's mouth ("I knew that walk").
- **Holmes added a grandchild** that nothing the player had seen supported. Asked about it, he
  repeated the line.

Every oracle passed. They prove the engine's mechanics: flags, reachability, replay. They do not
prove that a person can infer the answer from what the game shows, or that only an answer counts.
The contract closes that gap.

## The parts

### 1. Question

Someone in the story asks the question, in words the player reads exactly as written (a `scene` or
`thought`, or a must-carry beat the golden checks). The question says what shape the answer takes:
"what he is, and what he has been", not "read him". The player never has to guess what counts as an
answer.

### 2. Answer

**Core:** the smallest claim that solves it, one line. It becomes the Fact's `answer`, the only
thing the judge compares against.

**Extras:** details a good answer may add. They are never required, and a wrong extra never makes a
right core wrong. The verdict names them either way, as what the evidence showed.

**Traps:** the answers a reasonable player is likely to give, each marked right, wrong or no
answer. A trap is the puzzle's point when the obvious reading is wrong (the clergyman).

### 3. Evidence

A table of cues. Each cue supports a core element and has:
- the exact words;
- where it is shown (an Object's beats, a Rule's Beat, a hint);
- how the player reaches it;
- its level:
  - **shown:** displayed word for word (`as: "scene"`, `"world"`, `"thought"`, or a hint). It is
    guaranteed.
  - **carried:** a must-carry beat the narrator renders. It is checked by `qa-playthrough`, but it
    can be compressed.

Rules:
- Each core element has **at least two cues**, and **at least one at level shown**.
- Nothing in the core rests on narrator Flavour.
- A gate on the evidence (the glass, a light, a place) is a cue of its own. Something the player
  reads says it is there.

### 4. Commit

- **The Fact, with its `question` and its `answer`.** `answer` is the core. `question` is the
  question as a line, which the judge uses to decide whether a line answers it.
- **The judge's three outcomes:**
  - **no answer:** the line names the subject but does not say what it is. This includes "tell him
    about the old fellow", a description without an identification, and a question. Nothing is
    committed. The person asks for the answer in character, and it can still be given.
  - **wrong:** it identifies something else, or claims something the core rules out.
  - **right:** it identifies the core, in any words.
- **The first-answer rule**, where the story has one ("I shall hold you to your first answer"),
  counts only a line that answers. A non-answer is never anyone's first answer.

### 5. Verdict

- **Right:** the person confirms the answer and names the evidence that led there (the cue table,
  in their voice).
- **Wrong:** the person corrects, and points at the cues the player missed.
- **Neither verdict puts unspoken specifics in the player's mouth.** "I gave Holmes my reading" is
  fine. "I said I knew that walk from Peshawar" is not, unless the player said it.
- **Anything new the verdict adds** (the grandchild, the second act) rests on a cue the player has
  been shown. Its reasoning is a Fact the person can be asked for, with its own topics, so a second
  question gets the reasoning and not a repeat.

### 6. Hints

A ladder of three, in the order the lightbulb gives them:
1. **Where to look:** the subject, and the gate if there is one.
2. **What it means:** points at the cues, and may quote one.
3. **Nearly the answer:** the inference, short of the core's words.

Each step holds only once the step before it has been shown, and while the puzzle is unsolved.
A step may show a cue itself; it never names one the game does not show.

### 7. Proof

Three layers, each transcribed from the contract.
- **Golden** (`scripts/qa-<story>.ts`, deterministic, in `qa:all`):
  - each verdict routes;
  - a no-answer commits nothing and leaves the topic open;
  - the first-answer rule ignores a non-answer;
  - each cue at level shown appears word for word in the feed;
  - each hint step holds only after the one before.
- **Judge eval** (`scripts/eval-<story>.ts`, live AI, run before sign-off of the data and after any
  change to the judge prompt):
  - each trap, the core alone, the core with a wrong extra, an empty tell, a description without an
    identification, a question, and a line about another subject;
  - each with its expected outcome;
  - every line must pass on three runs.
- **Blind solver** (`scripts/eval-<story>.ts`, live AI): a model is given only the feed text a
  player would have read on the shortest path to the commit, plus the question.
  - It must produce an answer the judge rules right.
  - With one shown cue removed per core element, it must not, or the contract records why the
    redundancy is intended.

## What the engine provides, and what it needs

| Need | Today | Needed |
|---|---|---|
| Question shown as written | `playBeat` with `as: "scene"` | — |
| Cues shown as written | `playBeat` with `as` in an action Rule | — |
| A three-way judge | `ai.judge` returns `onSubject`, `agrees`; a content-free line can pass as agreeing | `Fact.question`; the judge returns `answers`; a non-answer is a `none` Selection whose reason asks the question in character |
| Hint ladder | `hintFor` returns the first hint whose conditions hold | `Hint.after`: holds only once that hint has been shown (the server reads shown hints from the log; State is unchanged) |
| Reasoning on a second question | a follow-up Fact the person learns with the verdict (Act 0's Heath road) | — |
| Judge eval and blind solver | `scripts/smoke-gemini.ts` shows a live call works | `scripts/eval-<story>.ts` |

## Template

```markdown
### Puzzle: <name>   (gates: <flag / Clue / act / ending>)

**Question.** Asked by <who>, shown as <scene/thought/beat in rule X>: "<exact words>"

**Answer.**
- Core (`answer`): <one line>
- `question`: "<the question as a line>"
- Extras: <list>
- Traps: | line | outcome |

**Evidence.** | # | cue (exact words) | supports | where | reached by | level |

**Commit.** Fact <id>; topics <phrases>; no-answer reply: "<line>"; first-answer rule: <yes/no>

**Verdicts.** Right: "<beats>"; Wrong: "<beats>"; new claims: | claim | cue | reasoning Fact |

**Hints.** 1 / 2 / 3, each with its conditions

**Proof.** Golden assertions; judge eval lines with outcomes; the blind solver's path
```
