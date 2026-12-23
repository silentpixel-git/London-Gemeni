# Act 0 puzzle contracts: the two readings

**For `stories/whitechapel_1888`.** The World Story version of Act 0 has its own, in `docs/act0-open-wager-score.md` §5.

**Signed off** by the owner on 2026-12-14, with decisions A–D as recommended; the sharper glass
clue (C5, C6 below) was chosen on 2026-12-16. In data since then: the deltas are
`docs/act0-wager-score.md` §8g. The format is `docs/puzzle-contract.md`. "Today" means the data at
`59164f5`.

Both puzzles gate the wager:
- `soldier_right` + `clergyman_right` → `wager_won` → `closing_won`, `caller_seen_won`;
- anything else → `closing_lost`, `caller_seen_lost`.

Each gives one Actor Clue per branch.

Applies to both:
- **The question is asked in the wager scene,** which is shown word for word (`wager`, `as: "scene"`).
  Holmes's last speech changes:
  - Today: "Read them both correctly, and I give you my word…"
  - Proposed: "**Tell me what each of them is, and what he has been.** Read them both correctly, and I
    give you my word that I shall not touch the violin before midnight. Fail, and you shall read my
    monograph upon the ashes of the various tobaccos, all hundred and forty varieties of it, and you
    shall not skip the plates. Tell me when you have one of them; I shall hold you to your first
    answer. Take your time. I have nothing whatever else to do."
- **Examining either figure shows its description word for word.** An action Rule (`examine`, the
  figure, `once: false`) plays the description `as: "scene"`, and the Object's own beats shrink to one
  line of identification. Today the narrator carries the description and may compress it. Each
  examine then shows the same paragraph again, as an examine does in classic interactive fiction.
- **The glass Beats become `as: "scene"`** (`glass_on_soldier`, `clergyman_through_glass`).
- **Verdict Beats become `as: "scene"`**, so the evidence Holmes names is never compressed. Their
  Facts are granted `silent` where the scene says them.
- **The judge's no-answer outcome** (an engine change in `docs/puzzle-contract.md`): a line that names
  the figure but does not say what he is commits nothing. Holmes asks the Fact's `question`.

---

## Puzzle 1: the old fellow by the cab rank (gates `soldier_read`, `soldier_right`)

### Question

Holmes, in the wager scene, as above: "Tell me what each of them is, and what he has been."

### Answer

- **Core (`watson_reading_soldier.answer`):** "A former soldier: an old army man, long out of the
  service."
  - Today the answer is the whole reading: infantry, India, lame, sergeant.
- **`question`:** "What is the old fellow by the cab rank, and what has he been?"
- **Extras:**
  - infantry;
  - Indian service, long ago;
  - the left thigh broken and healed short;
  - a sergeant;
  - about sixty.

| Trap line | Outcome |
|---|---|
| "he's an old soldier" | right |
| "a retired army officer" | right (a wrong extra; the verdict says "sergeant" anyway) |
| "a veteran, wounded in the leg in India" | right |
| "an old sailor" | wrong |
| "a cabman waiting for a fare" (he stands by the cab rank) | wrong |
| "a retired policeman" | wrong |
| "a lame old man in a heavy coat" | no answer (describes him; does not say what he is) |
| "tell holmes about the old fellow" | no answer |
| "is he a soldier?" | no answer (a question) |
| "the clergyman is an old soldier" | about the clergyman, so judged there, as today |

### Evidence

| # | Cue (exact words) | Supports | Where | Reached by | Level |
|---|---|---|---|---|---|
| S1 | "heels together; chin up" | soldier (bearing) | `street_soldier` description | examine him | shown (proposed; carried today) |
| S2 | "a decent coat too heavy for August" | long habit (and the grandchild: best coat for somebody) | same | examine | shown (proposed) |
| S3 | "a stick in his right hand that he leans on more than he would wish" | an old wound | same | examine | shown (proposed) |
| S4 | "the left leg swings stiff from the hip and comes down a little short, the knee hardly bending" | an old wound | same | examine | shown (proposed) |
| S5 | "His skin has gone to old leather under some hotter sun than ours, long ago" | foreign service, long ago | same | examine | shown (proposed) |
| S6 | "his eyes go along the crowd low down, never at the faces" | the grandchild (verdict claim) | same | examine | shown (proposed) |
| S7 | "a faded campaign ribbon … worn so long it had gone the colour of the cloth" | soldier, long ago | `glass_on_soldier` | the glass on him | shown (proposed; carried today) |

- **Soldier:** S1 and S7, both shown.
- **Long out of the service:** S5, S7, and his age.
- **No gate:** he is just under the window and needs no glass.
- **The redundancy is intended:** the blind solver should find the core from examining alone, and the
  ribbon makes it certain.
- **Watson concludes (owner, 2026-12-19).** After S7, as a `thought`, each time it is shown until `soldier_read`
  (`soldier_concluded`, `_examined`): "I had served in Afghanistan beside men who wore their ribbons until they
  faded so. He was an old soldier, beyond a doubt. I had better tell Holmes." By eye, until the ribbon has been
  seen (`soldier_concluded_by_eye`): "I had seen that bearing on a hundred parade grounds, and that leg in the
  base hospital at Peshawar, when I came back from Afghanistan. He must be an old soldier. I had better tell
  Holmes." (score §8i)

### Commit

- **Fact:** `watson_reading_soldier`, topics as today ("the old fellow", "the soldier", "the man by the
  cab rank").
- **No-answer reply:** Holmes asks the `question` in character ("Yes, yes. But what is he, Watson?").
- **First-answer rule:** yes. A non-answer is not the first answer.

### Verdicts

**Right** (`soldier_verdict_right`, scene). Today the first Beat says Watson "knew that walk: I had
watched it learned in the base hospital at Peshawar". That puts words in the player's mouth. Proposed:
1. "I gave Holmes my reading of the old fellow."
2. "\"Admirable,\" said Holmes. \"Heels together and chin up: the drill-yard never leaves a man. A skin
   that has had a hotter sun than ours, and long ago; the ribbon has gone the colour of the coat. And
   that leg is an old fracture of the thigh, set in a hurry and healed short. Infantry, I should say,
   and India, and a sergeant by the way he still stands.\""
3. "He watched the man a moment longer. \"And he is waiting for a
   grandchild. One to you, Watson.\""

**Wrong** (`soldier_verdict_wrong`, scene). Today Holmes "pointed me back to the way the man stood and
the way he carried his left leg". Proposed, naming the cues:
1. "I gave Holmes my reading of the old fellow."
2. "Holmes shook his head. \"Look at him again, Watson. Heels together, chin up, and a ribbon on his
   coat gone the colour of the cloth. That left leg was broken in the service and set in a hurry. An
   old soldier: infantry, India, long ago.\""
3. "\"One to me.\""

**New claims:**

| Claim | Cue | Reasoning Fact (a second question gets this) |
|---|---|---|
| he is waiting for a grandchild | S6, S2 | `holmes_soldier_grandchild`, new voice: "Look where his eyes go, Watson: low along the crowd, never at the faces. He is not looking for a man. And he has put on his best coat, in August, for somebody." Topics: "the grandchild", "his eyes", "his coat" |
| infantry, sergeant | S1 | inside `holmes_soldier_reading`, asked as "the old soldier", "his leg" (as today) |

### Hints

These replace `two_figures` and `soldier_left`. Every step needs `wager_offered` and `flagsNone
[soldier_read]`. Step 1 holds until he has been looked at, by eye or through the glass
(`soldier_looked_at`); step 2 from then on (2026-12-19, owner; score §8i).
1. "Holmes had pointed out two figures. The old fellow by the cab rank, just under the window, was
   the nearer of them; I had only to look at him properly."
2. "It remained only to tell Holmes what the old fellow had been."

### Proof

- **Golden:**
  - right and wrong each route;
  - a no-answer leaves `soldier_read` unset and the tell topic open;
  - a no-answer and then a wrong answer gives the wrong verdict (the first-answer rule);
  - examining shows S1–S6 word for word in the feed;
  - the glass shows S7;
  - hint 2 holds only after hint 1, and 3 only after 2;
  - no hint holds once he is read.
- **Judge eval:** the trap table, three runs each.
- **Blind solver:** the feed of talk → (the wager) → examine the old fellow, plus the question, must
  be judged right. With S1, S5 and S7 removed, it must not be. (S1 and S7 alone were not enough in
  the live eval: the old-leather skin of S5 still read as a soldier's.)

---

## Puzzle 2: the clergyman across the street (gates `clergyman_read`, `clergyman_right`)

### Question

The same line in the wager scene. The obvious answer ("a clergyman") is the trap: the puzzle is
noticing that he is not one.

### Answer

- **Core (`watson_reading_clergyman.answer`):** "Not a clergyman at all: an actor in costume." This is
  as today, without the extras.
- **`question`:** "Well, Watson? What is he, this clergyman of yours?" (amended 2026-12-19)
- **Extras:**
  - learning his lines;
  - between performances;
  - a part with a clergyman in it.

| Trap line | Outcome |
|---|---|
| "a curate" / "a poor country parson" / "a clergyman rehearsing a sermon" | wrong (the point of the puzzle) |
| "an actor" / "a player in costume" / "a theatre man learning his part" | right |
| "an impostor: not a real clergyman" | **open question A** |
| "a swindler in a clergyman's coat" | wrong (identifies something else) |
| "a shabby man reading a book" | no answer |
| "tell holmes about the clergyman" | no answer |

### Evidence

| # | Cue (exact words) | Supports | Where | Reached by | Level |
|---|---|---|---|---|---|
| C1 | "a long black coat and a white tie; the coat shiny at the seams, the cuffs turned, a good hat gone to the bad" | the trap (a poor curate) and a costume | `street_clergyman` description | examine | shown (proposed) |
| C2 | "He holds a small book open, his lips moving, and now and then looks up over the heads of the crowd as a man repeating something to himself" | learning lines | same | examine | shown (proposed) |
| C3 | "His face is half-lost under the brim of his hat in the failing light" | the gate: look closer | same | examine | shown (proposed) |
| C4 | "To the naked eye, from there, there was nothing more to be made of him." | the gate | `clergyman_examined_by_eye` | examine without the glass | proposed `as: "thought"`, adding "I thought of Holmes's opera glass." |
| C5 | "His face had been wiped in a hurry and not quite clean: along his hairline, beside the ear, the cloth had missed a line of colour, laid on, not his own, and too even to be dirt" | actor (greasepaint) | `clergyman_through_glass` | the glass on him, or examining him with it in hand | shown (proposed; carried today) |
| C6 | "And the book was no prayer-book but a thin paper volume in a coloured wrapper, printed as a play is printed: a name in capitals, a few lines of speech, another name" | actor (a script) | same | same | shown (proposed) |
| C7 | Holmes "set it on the mantel" (the demonstration) | the glass is there to take | `demonstration` | turn 1 | carried |

- **Actor:** C5 and C6, both shown, both behind the glass. C2 supports them by eye.
- **Not a clergyman:** C5 and C6 (no curate wears paint or learns prayers from a paper wrapper).
- **The gate (the glass):** C3, C4 and C7, plus hint 1.
- **Watson concludes (owner, 2026-12-19).** After C5 and C6, as a `thought`, each time they are shown until
  `clergyman_read` (`clergyman_concluded`, `_again`, `_examined`): "Paint at the hairline, and a part to be got
  by heart. This was no clergyman: he must be an actor, or someone of that sort. I had better tell Holmes."
  So the puzzle is now finding the evidence (the glass), not reading it.

### Commit

- **Fact:** `watson_reading_clergyman`, topics as today.
- **No-answer reply:** Holmes asks the `question` ("And the clergyman, Watson? What is he?").
- **First-answer rule:** yes.

### Verdicts

**Right** (`clergyman_verdict_right`, scene). Today Holmes concedes without naming the evidence.
Proposed:
1. "I gave Holmes my reading of the clergyman."
2. "Holmes looked at me for so long that I began to fear some fresh error. \"Greasepaint at the
   hairline, not quite wiped away,\" he said at last, \"and a part in a paper wrapper, got by heart on
   a street corner. An actor, and you had him before I said a word.\""
3. "He sat down rather heavily in his chair. \"I begin to think I shall have to find another
   occupation.\""

**Wrong** (`clergyman_verdict_wrong`, scene). As today, which already points at C5 and C6 and hands
the glass over: "Look again, through the glass this time. Not at his coat. At the line of his hair
beside the ear, and at the book." Then Watson sees them, and Holmes: "You saw a black coat, and
believed it. One to me." (Amended 2026-12-19: "and stopped looking" was false for a player who had
already looked through the glass; "this time" was dropped for the same reason.)

**New claims (open question B):** `holmes_actor_reading` today adds "between the matinée and the
evening performance at one of the West End houses", "a melodrama with a clergyman in it", and "he is
not wanted until the second act". None of these rests on a cue:
- Nothing shows the time of the performance or his place in it.
- The West End theatres are a fair walk from Baker Street for a man in costume between shows. This
  needs a historian's check.

Proposed: trim to the grounded claims (an actor; in costume; greasepaint not quite wiped away;
learning a part). The voice becomes "An actor, Watson, in his costume: greasepaint not quite wiped
from the hairline, and a part he is still getting by heart." The alternative is to keep them and add
cues (a playbill in his pocket, a church clock, Holmes's knowledge of the bills).

### Hints

These replace `clergyman_left` and `clergyman_through_glass`. Every step needs `wager_offered` and
`flagsNone [clergyman_read]`.
1. "The clergyman stood across the street, outside the chemist's, too far off for the naked eye in
   that light. I thought of Holmes's opera glass."
2. Also needs `clergyman_seen_through_glass`: "I turned over what the glass had shown me: a face wiped
   in a hurry, a line of paint left at the hairline, and a book that was no prayer-book."
3. "Paint that no curate ever wore, and a book printed as a play is printed, got by heart on a street
   corner. It remained only to tell Holmes what the clergyman was."

### Proof

- **Golden:**
  - as for the soldier;
  - plus examining without the glass shows C4 and not C5 or C6;
  - examining with the glass shows C5 and C6.
- **Judge eval:** the trap table, three runs each.
- **Blind solver:** the feed of examine → take the glass → examine through it, plus the question, must
  be judged right. With C5 and C6 removed, it must not be: by eye alone, "a curate" is the reasonable
  reading, which is the point of the puzzle.

---

## Open questions for the owner

- **A. "Not a real clergyman", without saying what he is.**
  - Recommended: **no answer**. Holmes presses: "Then what is he?"
  - The alternative is **right**, which makes "noticing the costume" enough.
- **B. Holmes's theatre extras** (matinée, West End, second act).
  - Recommended: **trim** to what the cues ground.
  - The alternative is to add cues, with a historian check.
- **C. Examine shows the full description word for word every time.**
  - Recommended: **yes**. The cues can never be compressed away.
  - The alternative is to show it the first time only and leave the narrator to carry it after that.
- **D. A wrong extra with a right core** ("a retired officer").
  - Recommended: **right**. The verdict's "a sergeant" corrects it in passing.

## Engine work (done 2026-12-14)

1. **The three-way judge.**
   - `Fact.question`;
   - the judge rules right, wrong or no answer;
   - a non-answer is a `none` in which the person presses for an answer with the question;
   - the first-answer rule is unaffected (a non-answer commits nothing).
   - A telling line that names an answer subject is judged on it, even when the selector heard another subject
     in it.
2. **The hint ladder:** `Hint.after`, read from the log's `HintShown` rows by the server.
3. **`scripts/eval-whitechapel.ts`:** the judge eval and the blind solver, run live.
4. **The narration context marks carried objects** (`objectsVisible[].carried`), and the narrator is told a
   miss never moves them. This is the "out of reach" opera glass.

The approved decisions A–D stand as recommended.
