# Act 0 — The Wager — mechanical score

**Phase 2 of `act-authoring`.** Scored against the signed-off narrative spec,
`docs/act0-wager-spec.md` (sign-off #1, 2026-11-28, all seven decisions as recommended). The engine adds
`grantFact { from }` for decision 7 (ADR-0005 §9).

- **What it does:** pins every Rule, Object, Fact, phrase and number Act 0 needs, in the shape the
  JSON will take.
- **What it is not:** the JSON. Nothing in `stories/` is written until sign-off #2.
- **Spec amendments:** where the score could not follow the spec to the letter, it says so in §8.
  Those amendments are part of this sign-off.

---

## 0. Conventions used throughout

1. **Beats stage; Holmes's Facts speak.** A scene's `playBeat` lines carry action and staging:
   - what Holmes does;
   - what Watson sees;
   - the line or two protected as quotations.

   What Holmes *says* arrives as a Fact granted to the player `from: holmes`. The narrator renders
   that "in their own words; where a voice is given, that is how they put it". This keeps each scene
   inside its word budget, never says a thing twice, and puts every speech in Holmes's Ledger and the
   diary's Persons tab. Every Rule with such a grant names `personsPresent [holmes]`: the validator
   warns otherwise, and an absent teller's grant is recorded unattributed (ADR-0005 §9). Holmes is
   always present in Act 0, so the condition costs nothing.
2. **Quotations are carried as written.** A Beat that is a quotation (in double quotes) is reproduced
   verbatim by the narrator. The protected lines are marked **[Q]**.
3. **File order is load-bearing.** Rules fire in file order and see each other's flags at once. A
   later scene's trigger Rules are listed **before** the scene that unlocks them, so one action can
   never play two scenes. Every Rule in §5 is in file order, and the golden asserts the
   negatives (§7).
4. **Trigger Rules and scene Rules.** Where a scene can be set off two ways (an action or an idle
   Tick), two small trigger Rules set one world-state flag. One scene Rule on that flag carries the
   Effects, so they are written once.
5. **Verbs that never start a scene:** `look` and `inventory` (meta). `ask` never starts the closing
   or the coda (spec: never take over a question). `deduce` never starts the closing or the coda
   (it is a commit).
6. **Budgets:** every scene below lands in `full` (160 words), because a Beat is queued. The opening
   lands in `opening` (220). Word counts given are for the Beats plus the Facts' statements or
   voices, which is what the narrator must carry.

---

## 1. Story scaffold — `stories/whitechapel_1888/story.json`

| Field | Value |
|---|---|
| `id` / `title` | `whitechapel_1888` / "The Whitechapel Diaries" |
| `periods` | `late_night` 0, `dawn` 300, `morning` 420, `afternoon` 720, `evening` 1020, `night` 1200 |
| `weathers` | `clear_warm` "Warm, Clear", `ambience: still_air` |
| `acts[0]` | `id 0`, `name "The Wager"`, `anchorLocation baker_street`, `startClockMinutes 1170`, `dateLabel "Monday 6 August 1888 (Bank Holiday)"`, `weather clear_warm`, `ambience { baker_street: holiday_street }` |
| `opening` | `act 0`, `location baker_street`, beats §1.1 |
| `narrator` | `name "Watson"`, `aliases ["John H. Watson", "Dr Watson"]`. Voice lines from `narration-voice-check` (first person, past tense, a doctor's eye, writing in hindsight, period diction) are written at implementation; they don't change any Rule |
| `quietWeight` | absent. An idle Tick fires whichever single tick Rule is eligible; there is never more than one (§5) |
| `lexicon` | `London`, `English`, `French` |
| `endings` | `prologue_end`, name **"The Windows Left Open"**, beats `["\"It was, I believe, the last evening of that summer on which it did not occur to me to close them.\""]` **[Q]** |

### 1.1 Opening beats (`opening`, 220 words)

1. **[Q]** "It had been a close and airless bank holiday, the sort of day that empties London of
   everyone who can afford to be emptied and leaves the rest of us to sit in our shirtsleeves and
   resent them."
2. Both windows of the sitting room stand open to Baker Street. The holiday comes up off the
   pavement: barrel-organs, a brass band somewhere off, and under it the murmur of a hundred
   thousand people with nothing to do.
3. Holmes's afternoon at the chemistry bench ended a little after seven, when something on it went
   black and stank.
4. Holmes stands at the open window with his hands behind him and **his little opera glass in one
   of them**, looking down into the crowd. **He has not yet said a word.**

- **Quantities:** "a hundred thousand", "seven". Both are in the beat, so the gate finds them in the
  turn's context.
- **Proper nouns:** London (lexicon), Baker Street (location), Holmes (person).

---

## 2. Location and Objects

### 2.1 `baker_street` — name "221B Baker Street"

- **beats:**
  - Late daylight going to dusk; both windows open to the street; the heat of the room.
  - The chemistry bench under the far window, blackened and stinking from the afternoon.
  - The mantelpiece, the violin case on the chair beside it, a monograph on the shelf.
- **exits:** none.
- **ambience:** `baker_street` (overridden to `holiday_street` in act 0).

### 2.2 Objects

The sidebar lists Objects by `name`. Aliases don't reach the selection model, so each Object's
beats carry the words a player would use.

| id | `name` | aliases | placement | hidden | item | beats (gist) |
|---|---|---|---|---|---|---|
| `open_window` | the open window | window, the street | `baker_street` | no | no | Baker Street below, packed with the holiday; the cab rank, the pillar box, the chemist's across the way |
| `crowd` | the holiday crowd | crowd, the people | `baker_street` | no | no | straw hats, children, a sailor; a licensed victualler by the pillar box with his daughter; a man under the lamp, his boots white to the ankle with dust |
| `street_soldier` | the old fellow by the cab rank | old man, soldier | `baker_street` | **yes**, until the wager | no | about sixty; heels together, chin up; a coat too heavy for August; a stick in his left hand he leans on; the left leg swung stiff from the hip; neck burned brick-colour; **under the window, close** |
| `street_clergyman` | the clergyman across the street | curate, parson | `baker_street` | **yes**, until the wager | no | **across the street outside the chemist's**; long black coat, white tie; coat shiny at the seams, cuffs turned, a good hat gone to the bad; a small book open in his hand, lips moving, looks up over the crowd as a man repeating something to himself; **face half-lost under the hat brim in the failing light**. *By eye, nothing in these beats points past the curate* (spec decision 6) |
| `opera_glass` | Holmes's opera glass | opera glass, glass | **`person: holmes`** | no | **yes** | a small French opera glass, good lenses, brass worn bright with use |
| `holmes_violin` | the violin | violin case, fiddle | `baker_street` | no | no | in its open case on the chair; Holmes has been at it, on and off, since Saturday |
| `tobacco_monograph` | the monograph | tobacco monograph | `baker_street` | no | no | on the shelf: Holmes's monograph upon the ashes of the various tobaccos, a hundred and forty varieties, with plates |
| `chemistry_bench` | the chemistry bench | bench, experiment | `baker_street` | no | no | the afternoon's failure: a blackened retort, a smell that has not left the room |
| `mantel` | the mantelpiece | mantel | `baker_street` | no | no | clock, pipe-rack, the Persian slipper, and from the demonstration on, the opera glass (the glass's own placement shows it in the sidebar) |

- **The glass's placement is the only moving part.** It starts with `person: holmes`, which keeps it
  out of the Candidate Set and the sidebar. The demonstration moves it to `baker_street` (rule
  `demonstration`). A glass Rule's `giveItem` puts it in Watson's hand. The lose verdict's
  `moveObject` puts it back.
- **"The Persian slipper"** is a canon object at the mantel. It is a proper adjective, so it must be
  in context wherever the narrator uses it, and the mantel's beats carry it. If that adds risk for no
  return, cut it at implementation; it is scenery.

---

## 3. Holmes — `persons.json`

| Field | Value |
|---|---|
| `id` / `name` | `holmes` / "Sherlock Holmes". No alias, no introduction |
| `schedule` | `{"0": {"default": {"kind": "at", "location": "baker_street"}}}` |
| `disposition` | `neutral`; `setDisposition warm` in the wager scene |
| `beats` | (1) A tall, lean man in shirtsleeves in the heat, at the open window, a pipe within reach. (2) Bored and contemptuous of the holiday's harmlessness; once challenged, playful, competitive and generous when beaten. (3) Precise; separates what he observes from what he infers. (4) Calls Watson "Watson" |

---

## 4. Facts and Clues — `facts.json`, `clues.json`

- Everything is `visibleFromAct: 0`.
- `voices.holmes` is how he says it. It is quoted in the diary's Persons tab and given to the
  narrator as his phrasing.
- "Holmes knows" says how he comes to know it. "via `from`" means the grant that tells it to the
  player also teaches him, so it needs no `knownBy`.

| id | statement | Holmes knows | topics | voice (holmes) |
|---|---|---|---|---|
| `holmes_holiday_dull` | Holmes resents the holiday: London has taken a holiday from wickedness, and nothing in the street needs explaining. | `knownBy` | the holiday, bank holiday, boredom | "London has taken a holiday from wickedness, Watson. I find I resent it." |
| `holmes_opera_glass` | Holmes's opera glass is French and good; he bought it for the opera and uses it for everything else. | `knownBy` | the opera glass, your glass | "The eye is the instrument, Watson. The glass merely brings the street nearer." |
| `holmes_violin` | Holmes has been at the violin on and off since Saturday. | `knownBy` | the violin, your playing | — |
| `holmes_monograph` | Holmes's monograph upon the ashes of the various tobaccos describes a hundred and forty varieties, with plates. | `knownBy` | the monograph, tobacco ash | — |
| `holmes_watsons_service` | Holmes knew Watson for a man back from Afghanistan the day they met, seven years ago. It says nothing of where Watson was wounded. | `knownBy` | afghanistan, peshawar, india, your service | — |
| `holmes_heath_road_dust` | The man under the lamp walked in from Hampstead to save the fare: his boots are white to the ankle with the dust of the Heath road, about four miles of it. | via `from` (demonstration) | hampstead, heath road, his boots | "His boots are white to the ankle with the dust of the Heath road. That is a fact." |
| `holmes_victualler` | The licensed victualler by the pillar box has kept his daughter out an hour past the time her mother allowed. | via `from` (demonstration) | the victualler, the publican, his daughter | — |
| `holmes_observation_vs_inference` | That the boots are dusty is observed; that the man walked is inferred. Nobody else in London notes the difference. | via `from` (demonstration) | observation, inference, your method | "You will note the difference between those two things, Watson, because nobody else in London does." |
| `holmes_the_wager` | The wager: two strangers read correctly, and Holmes will not touch the violin before midnight; fail, and Watson reads the tobacco monograph, plates and all. Holmes holds him to his first answer. | via `from` (wager) | the wager, the bet, the stakes | "Tell me when you have him. I shall hold you to your first answer." **[Q]** |
| `watson_reading_soldier` | The old fellow by the cab rank: an infantryman by his stance; Indian service, and not lately; an old fracture of the left thigh, set in a hurry and healed short; a sergeant, by the look of him, long out of the army and still standing like one. | via the commit | the old soldier, the man by the cab rank | — |
| `watson_reading_clergyman` | Watson's reading of the clergyman across the street, given to Holmes as his answer in the wager. | via the commit | the clergyman, the curate | — |
| `holmes_soldier_grandchild` | The old soldier is waiting for a grandchild: he watches the crowd at the height of a child's head, not a man's. | via `from` (soldier verdict) | the grandchild | "I should only have added that he is waiting for a grandchild." |
| `holmes_actor_reading` | The clergyman is an actor in costume between the matinée and the evening performance at a West End house, in a melodrama with a clergyman in it; greasepaint at the hairline, new lines in a thin script; he is not wanted until the second act. | via `from` (either clergyman verdict) | the actor, greasepaint, the theatre, the second act | — |
| `actor_found_through_glass` | Watson saw the greasepaint through the glass before he gave his answer, and read the actor correctly. Holmes conceded it. | via `from` (win) | the point you conceded | "You have it exactly." |
| `actor_shown_through_glass` | Watson read a poor country curate; Holmes put the glass in his hand, and he saw the greasepaint. A point to Holmes. | via `from` (loss) | the point you won | "You saw a black coat and stopped looking." **[Q]** |
| `holmes_invisible_in_a_crowd` | We see what asks to be seen. A man who asks nothing of anybody might pass under the window every evening for a year and never once be looked at. | via `from` (closing) | being noticed, what asks to be seen | "We see what asks to be seen." **[Q]** |

- **`knownBy` at the start:** holmes for the first five; `player` for none. The two `watson_reading_*`
  Facts reach the player by plain `grantFact` (no `from`) in the wager scene.

| Clue id | name | fact | summary |
|---|---|---|---|
| `clue_old_soldier` | The Old Soldier | `holmes_soldier_grandchild` | An infantryman, India long ago, the left thigh healed short; read correctly. Holmes added that he waits for a grandchild. |
| `clue_actor_found` | The Actor | `actor_found_through_glass` | Not a curate: an actor between performances. I found the greasepaint through the glass before I spoke. |
| `clue_actor_shown` | The Actor | `actor_shown_through_glass` | Not a curate: an actor between performances. I saw a black coat and stopped looking; Holmes put the glass in my hand. |
| `clue_what_asks_to_be_seen` | What Asks to Be Seen | `holmes_invisible_in_a_crowd` | Holmes, at the window: we see what asks to be seen. I could not describe one other person who had passed. |

---

## 5. Rules — `rules.json`, in file order

> **Amended after the consistency review (§8b):** rows #3, #4, #6, #10, #17, #21–#23 change; #16 and #20 are removed; three Rules are added. Where a row below and §8b disagree, §8b holds.

Each row gives:

| Column | Holds |
|---|---|
| Trigger | the trigger kind and its fields |
| When | the conditions |
| once | whether the Rule fires once |
| Effects | in order |
| Narration | the mode and word count (§0.6) |
| Q | the quantities stated |
| Diary | what it adds to the diary |

### 5.1 The coda (listed first so the closing's turn can't also play it)

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 1 | `evening_ends_on_action` | action, verbs **examine, read, take, drop, open, close, use, combine, show, give, talk, move** | `flagsAll [closing_heard]` | yes | `setFlag evening_over` |
| 2 | `evening_ends_on_tick` | tick (weight 1) | `flagsAll [closing_heard]`, `flagsNone [evening_over]` | yes | `setFlag evening_over` |

### 5.2 The closing

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 3 | `closing` | action, same verbs as #1 | `flagsAll [soldier_read, clergyman_read]`, `personsPresent [holmes]` | yes | `playBeat` §5.9-C; `grantFact player holmes_invisible_in_a_crowd from holmes`; `cue lamplighter`*; `setFlag closing_heard` |

- **Narration:** about 140 words. Beats about 95, the thesis voice about 10.
- **Quantities:** "some hundreds" (in the beat).
- **Diary:** *What Asks to Be Seen*.
- *The lamplighter **is** the clock Rule #18 if it hasn't fired yet. #3 carries no lamplighter cue;
  that is decided in §8 (A4).

### 5.3 The verdicts (on the commit: the player tells Holmes a reading)

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 4 | `soldier_verdict` | disclosed `watson_reading_soldier` from `player` to `holmes` | `personsPresent [holmes]` | yes | `playBeat` §5.9-S; `grantFact player holmes_soldier_grandchild from holmes`; `setFlag soldier_read` |
| 5 | `clergyman_verdict_won` | disclosed `watson_reading_clergyman` from `player` to `holmes` | `flagsAll [clergyman_seen_through_glass]`, `personsPresent [holmes]` | yes | `playBeat` §5.9-W; `grantFact player holmes_actor_reading from holmes`; `grantFact player actor_found_through_glass from holmes`; `setFlag wager_won`; `setFlag clergyman_read` |
| 6 | `clergyman_verdict_lost` | as #5 | `flagsNone [clergyman_seen_through_glass]`, `personsPresent [holmes]` | yes | `playBeat` §5.9-L; `moveObject opera_glass → location baker_street`; `grantFact player holmes_actor_reading from holmes`; `grantFact player actor_shown_through_glass from holmes`; `setFlag clergyman_read` |
| 7 | `deduce_soldier` | deduction, `facts [watson_reading_soldier]` | `flagsNone [soldier_read]`, `personsPresent [holmes]` | yes | `grantFact holmes watson_reading_soldier from player` (raises #4) |
| 8 | `deduce_clergyman` | deduction, `facts [watson_reading_clergyman]` | `flagsNone [clergyman_read]`, `personsPresent [holmes]` | yes | `grantFact holmes watson_reading_clergyman from player` (raises #5 or #6) |

- **#4:** about 150 words, including the reading's statement. Quantities: "Peshawar". Diary: *The Old
  Soldier*.
- **#5:** about 130 words. Quantities: none. Diary: *The Actor* (found).
- **#6:** about 150 words. Quantities: none. Diary: *The Actor* (shown).
- **#7 and #8** narrate with their verdict.

### 5.4 The glass (reading through it)

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 9 | `glass_on_clergyman` | action, verbs use, combine; target and secondary each `[opera_glass, street_clergyman]` (either order) | `flagsNone [clergyman_read]` | yes | `setFlag clergyman_seen_through_glass` |
| 10 | `clergyman_examined_with_glass` | action, examine, target `street_clergyman` | `hasItems [opera_glass]`, `flagsNone [clergyman_read]` | yes | `setFlag clergyman_seen_through_glass` |
| 11 | `clergyman_through_glass` | flag `clergyman_seen_through_glass` | — | yes | `giveItem opera_glass`; `playBeat` §5.9-G |
| 12 | `glass_on_soldier` | action, verbs use, combine; target and secondary each `[opera_glass, street_soldier]` | — | yes | `giveItem opera_glass`; `playBeat ["Through the glass, a faded campaign ribbon showed on the old fellow's coat, worn so long it had gone the colour of the cloth."]` |
| 13 | `glass_on_crowd` | action, verbs use, combine; target and secondary each `[opera_glass, crowd]` | — | **no** (texture; repeats) | `giveItem opera_glass`; `playBeat ["The glass brought the street up close: straw hats, a child on a man's shoulders, a sailor arguing with a cabman."]` |
| 14 | `glass_on_window` | action, verbs use, combine; target and secondary each `[opera_glass, open_window]` | — | **no** | `giveItem opera_glass`; `playBeat ["Through the glass the far side of Baker Street jumped forward: the chemist's window, a lamp-post, a dog asleep in a doorway."]` |

- **#11:** about 60 words. Quantities: none.
- **#12–#14:** about 30 words each, in `full`. Quantities: none.

### 5.5 The wager

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 15 | `wager_on_exchange` | action, verbs **talk, ask**, person `holmes` | `flagsAll [demonstration_given]`, `flagsNone [wager_offered]` | yes | `setFlag wager_offered` |
| 16 | `wager_on_tick` | tick (weight 1) | `flagsAll [demonstration_given]`, `flagsNone [wager_offered]` | yes | `setFlag wager_offered` |
| 17 | `wager` | flag `wager_offered` | `personsPresent [holmes]` | yes | `playBeat` §5.9-WG; `revealObject street_soldier`; `revealObject street_clergyman`; `setDisposition holmes warm`; `grantFact player holmes_the_wager from holmes`; `grantFact player watson_reading_soldier`; `grantFact player watson_reading_clergyman` |

- **#17:** about 150 words. Quantities: "midnight", "a hundred and forty" (in the terms beat).

### 5.6 Dusk

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 18 | `lamplighter` | clock `atMinutes 1185` (7:45 PM), `act [0]` | — | yes | `playBeat` with `as: "world"` `["Across the street the lamplighter came along the far pavement with his pole, and the gas went up one lamp at a time."]`; `cue lamplighter` |

- **#18:** one sentence. It joins whatever turn passes 7:45 (§6).

### 5.7 The demonstration (listed last of the scenes, so the wager can't fire on the same action)

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 19 | `holmes_turns_on_action` | action, verbs **examine, read, take, drop, open, close, use, combine, show, give, talk, ask, deduce, move** | `flagsNone [demonstration_given]` | yes | `setFlag demonstration_given` |
| 20 | `holmes_turns_on_tick` | tick (weight 1) | `flagsNone [demonstration_given]` | yes | `setFlag demonstration_given` |
| 21 | `demonstration` | flag `demonstration_given` | `personsPresent [holmes]` | yes | `moveObject opera_glass → location baker_street`; `cue glass_down`; `playBeat` §5.9-D; `grantFact player holmes_victualler from holmes`; `grantFact player holmes_heath_road_dust from holmes`; `grantFact player holmes_observation_vs_inference from holmes` |

- **#21:** about 150 words: Beats about 60, plus three short voices or statements. Quantities: "four"
  (Heath road), "an hour".

### 5.8 The ending (after the coda trigger)

| # | id | Trigger | When | once | Effects |
|---|---|---|---|---|---|
| 22 | `coda_won` | flag `evening_over` | `flagsAll [wager_won]` | yes | `playBeat ["Holmes took up the violin from its case, looked at it, and put it down again; and he kept his word until midnight, which was more than I had dared expect."]`; `endGame prologue_end` |
| 23 | `coda_lost` | flag `evening_over` | `flagsNone [wager_won]` | yes | `cue pages_riffle`; `playBeat ["Holmes took down the monograph upon the ashes of the various tobaccos and laid it in my lap with great tenderness, and I read it, plates and all, until the street was quiet."]`; `endGame prologue_end` |

- **#22 / #23:** about 90 words, `full`. The `GameEnded` event lands the ending's beat, the open
  windows **[Q]**. Quantities: "midnight" (won), none (lost).

### 5.9 Scene Beats

**D — the demonstration** (#21):
1. Holmes speaks without turning from the window.
2. He reads the street for Watson: the victualler and his daughter, the man under the lamp. *(The
   attributed Facts carry what he says.)*
3. He lowers the opera glass and sets it on the mantel.
4. Watson says, with some feeling, that it is a very good parlour trick, and that any man might do
   it who had nothing else to do with his evening.

**WG — the wager** (#17):
1. Holmes turns from the window at "parlour trick". Restate the jab: the Beat must stand alone.
2. Holmes proposes a wager: two people in the street, read correctly. *(Terms in `holmes_the_wager`.)*
3. Watson's thought: that is a prize worth having, the violin silent until midnight. The monograph
   upon the ashes of a hundred and forty tobaccos is the forfeit.
4. Holmes gestures at the window as a man holds open a door: the old fellow on the kerb by the cab
   rank, just under the window, and the clergyman across the street outside the chemist's, his face
   half-lost under his hat brim.
5. **[Q]** "Take your time. I have nothing whatever else to do."

**S — the soldier verdict** (#4):
1. Watson gives his reading aloud *(its statement, `watson_reading_soldier`)*, adding that he knew
   that walk from the base hospital at Peshawar.
2. Holmes is silent a moment, then: "Admirable." He concedes every word, and the leg better than he
   could have seen it.
3. He adds the one thing Watson missed *(`holmes_soldier_grandchild`)*. "One to you, Watson."

**G — through the glass** (#11):
1. Watson takes Holmes's opera glass from the mantel *(if he doesn't already hold it)* and looks
   across the street.
2. Along the clergyman's hairline, beside the ear, a faint brownish line, too even to be dirt. The
   book isn't a prayer-book: a thin paper volume in a coloured wrapper, the lines set out in short,
   uneven lengths.

**W — the clergyman, won** (#5):
1. Watson: no curate, Holmes; that is greasepaint at his hairline, and he is learning a part, not a
   lesson. An actor between performances, still in his costume.
2. Holmes looks at him so long Watson fears some fresh error, then confirms it *(the
   `holmes_actor_reading` Fact)*, sits down rather heavily, and says **[Q]** "I begin to think I
   shall have to find another occupation."

**L — the clergyman, lost** (#6):
1. Watson gives his reading: a curate, a poor parish somewhere in the country, getting tomorrow's
   lesson by heart.
2. **[Q]** "Ah," said Holmes, very gently. "Look again — through the glass this time. Not at his
   coat. At the line of his hair beside the ear, and at the book."
3. Watson looks through the glass and sees the greasepaint and the thin paper script. "Greasepaint,"
   he says, and feels foolish.
4. Holmes explains *(`holmes_actor_reading`)*, takes the glass back to the mantel, and gives the
   rebuke *(`actor_shown_through_glass`, voice [Q])*. "One to me."

**C — the closing** (#3):
1. The light is going; the crowd below has thickened as holiday crowds do once the public-houses
   are the only places still open. Holmes has gone back to the window.
2. **[Q]** "You did very well, Watson. Better than you know." Then: how many people have passed under
   this window since you began? Watson: "Some hundreds." Describe one, any one I did not point out.
3. Watson can't: straw hats, a great many children, a sailor; not one face.
4. **[Q]** "Nor could I. Nor could any constable on any beat in London. We see what asks to be seen.
   A man who asks nothing of anybody — who dresses as the street dresses and walks as the street
   walks — might pass under this window every evening for a year and never once be looked at."
5. He lets the curtain fall, and smiles at Watson's answer that London may be forgiven a little
   dullness once a year, and doesn't reply.

The protected thesis is carried whole in beat 4. The Fact (`holmes_invisible_in_a_crowd`) records it
in the Ledger and the diary.

---

## 6. Turn windows and the clock

The start is 7:30 PM (1170). Costs come from the engine:

| Action | Minutes |
|---|---|
| talk, ask | 5 |
| examine, use, combine | 3 |
| take | 1 |
| deduce | 10 |
| `wait` (a Tick) | 30 |
| idle Tick | 15 |

**Shortest win:**

| Turn | Action | Clock | What fires |
|---|---|---|---|
| — | (opening) | 7:30 | the opening |
| 1 | talk to Holmes | 7:35 | #19 → #21 demonstration |
| 2 | talk to Holmes | 7:40 | #15 → #17 wager |
| 3 | use the glass on the clergyman | 7:43 | #9 → #11 |
| 4 | tell Holmes about the old soldier | 7:48 | #4; and #18 lamplighter as the clock passes 7:45 |
| 5 | tell Holmes about the clergyman | 7:53 | #5 won |
| 6 | examine the crowd | 7:56 | #3 closing |
| 7 | anything (or a Tick) | 7:59–8:00 | #1 → #22 coda (won) → the ending |

- **Shortest loss:** turns 1, 2, then the two tells, then the closing and the coda. Six actions,
  ending about 7:56.
- **The lamplighter** lands between turns 3 and 5 on any short path. On a long path (more examining
  first) it lands on an earlier, quieter turn. Its single sentence fits either way.
- **The period boundary at 8:00 PM (`night`)** may fall on the coda turn. Nothing reads the period
  in Act 0.

**Turn windows, as negatives the golden asserts:**
- **Turn 1:** demonstration yes, wager no (#15 is listed before #19, so it sees the flag unset).
  The glass is not in the Candidate Set before turn 1, and is after it.
- **Turn 2:** the wager. The figures were hidden before it and are visible after. The tell topics
  are absent before it and present after.
- **Telling Holmes:** commits. Examining doesn't. Examining the clergyman *without* the glass in hand
  doesn't set `clergyman_seen_through_glass`.
- **The second verdict's turn:** the closing never fires (its verb is `ask`).
- **The closing's turn:** the coda never fires (#1 is listed before #3).
- **Each branch:** exactly one actor Clue. `wager_won` only on the glass path.

---

## 7. Pre-checks

| Check | Result |
|---|---|
| **Schema fit** | Every row uses existing Triggers (`action`, `flag`, `disclosed`, `deduction`, `clock`, `tick`), Effects (`setFlag`, `playBeat`, `grantFact` with `from`, `revealObject`, `moveObject`, `giveItem`, `setDisposition`, `cue`, `endGame`) and Conditions (`flagsAll`, `flagsNone`, `hasItems`). Nothing story-shaped is needed beyond `grantFact.from`, which is already built |
| **Flags** | Set and read: `demonstration_given` (19/20 → 15/16/21), `wager_offered` (15/16 → 17), `clergyman_seen_through_glass` (9/10 → 5/6/11), `soldier_read` (4 → 3/7), `clergyman_read` (5/6 → 3/8/9/10), `wager_won` (5 → 22/23), `closing_heard` (3 → 1/2), `evening_over` (1/2 → 22/23). None is set without being read, and none is read without being set. All describe world state |
| **Presence** | Holmes is at `baker_street` all act. Every Rule with an attributed grant (#3–#8, #17, #21) names him in `personsPresent`. The figures are Objects |
| **Chronology** | Stated once, in the spec's §C. The Beats above cite it: "a little after seven", "about sixty", "a hundred and forty", "midnight", "Saturday". Nothing restates a date |
| **Spoilers** | Act 0 is the first act. No later Fact exists yet, so nothing to list. Act 1's Facts will list Tabram, Whitechapel and George Yard as `spoilerTerms`; Act 0's beats contain none of them |

**Name collisions** (Candidate Set from the wager on: 9 Objects, plus Holmes):

| Pair | Verdict |
|---|---|
| "glass" vs "window" | different words; "the window glass" isn't a phrase anyone types |
| "the old fellow …" vs "the man under the lamp" (crowd beats) | different Objects, different words. "The man" alone resolves by context (the selection model's tie answer is `none`, which is a clean miss) |
| "the mantelpiece" vs "Holmes's opera glass" (on it) | no shared word |
| "the monograph" (Object) vs `holmes_monograph` (topic) | different candidate kinds: an Object to examine, a topic to ask. No clash |
| "the violin" (Object) vs `holmes_violin` (topic) | as above |

**Topic collisions** (exact duplicates fail `qa:story`; near-synonyms are judged for the same
person):

| Phrases | Verdict |
|---|---|
| `watson_reading_soldier` "the old soldier" vs `holmes_soldier_grandchild` "the grandchild" | distinct |
| `watson_reading_clergyman` "the clergyman" vs `holmes_actor_reading` "the actor" | distinct |
| `actor_found_through_glass` "the point you conceded" vs `actor_shown_through_glass` "the point you won" | near each other, but only one ever exists |
| `holmes_violin` "the violin" vs `holmes_the_wager` "the stakes" | distinct |
| Sweep of every phrase against every other | no exact duplicate; no containment between Facts Holmes knows at the same time |

**Every proper noun the prose puts in front of the player:**

| Name | Where it is |
|---|---|
| London | lexicon |
| Baker Street | location |
| Holmes, Watson | the person, the narrator |
| Hampstead, Heath road | #21's Fact |
| Peshawar | #4's Beat and `holmes_watsons_service` |
| India, Afghanistan | `watson_reading_soldier`, `holmes_watsons_service` |
| West End | `holmes_actor_reading` |
| French | lexicon |
| Persian | mantel beats (see §2.2) |
| Saturday, August, Bank Holiday | calendar words, or `dateLabel` |

**Phrasings that must reach the right verb:**

| Phrase | Must reach |
|---|---|
| "look at the clergyman through the glass" | `use opera_glass` on `street_clergyman`, either order (#9) |
| "examine the clergyman closely" (glass in hand) | #10 |
| "tell Holmes about the soldier" | `ask holmes` with tell topic `watson_reading_soldier` |
| "I think the clergyman is an actor" | `deduce` (#8) or `ask` (tell); either commits |

All four go to the live `select` check at pre-flight (§I of the spec template).

---

## 8. Spec amendments in this score (part of sign-off #2)

**Accepted by the owner, 2026-11-28: A1–A4 as written. Score signed off (sign-off #2), 2026-11-28.**

- **A1. `holmes_soldier_reading` is dropped.**
  - The spec added it so "ask Holmes about the soldier" is answered after the verdict.
  - The engine already does that: once told, Watson's reading is a Fact Holmes *knows*, so it
    becomes askable from him.
  - So `watson_reading_soldier` now carries the full reading. A separate Holmes Fact would collide
    with it.
  - For the clergyman, Watson's reading stays neutral, because its content differs by branch.
    `holmes_actor_reading` answers after the verdict.
- **A2. The lose verdict has one line for both cases.**
  - The spec has Holmes hand Watson the glass, or say "use the glass" if Watson already holds it.
  - The engine has no "not carrying" condition, so the score writes one line that is true either
    way: "Look again — through the glass this time."
  - The glass goes back to the mantel in the same Rule.
- **A3. The closing has no fallback.** It fires on any non-question action. A player who only asks
  questions keeps getting answers, and the act waits. The coda keeps its Tick fallback. The spec left
  this to the score.
- **A4. The lamplighter is a clock Rule at 7:45 PM, not a closing beat.** The voice reference puts
  him in the closing. The spec says "on a `clock` Rule as dusk falls". On short paths he arrives one
  or two turns before the closing, which still reads as "the light was going".
- **A5. Two Objects the spec didn't list: none.** The mantel and the bench were already added in the
  spec.
- **A6 (implementation, after sign-off #2).** Rules #9 and #12–#14 were scored as `combine` triggers.
  The validator requires both members of a `combine` pair to be Items, and the figures, the crowd and
  the window are not. They are therefore `action` triggers on `use`/`combine`, with both Objects in
  both slots so either order matches. The behaviour is unchanged, and no new flag, Effect or phrasing
  is involved.

## 8b. Changes after the `narrative-consistency-reviewer` pass (owner decisions, 2026-11-28)

The review ran on the written JSON. You made four decisions, each as recommended:
- **A1 is reverted.**
- **The demonstration's and the wager's Tick fallbacks are dropped.**
- **The soldier's stick moves to his right hand.**
- **Two gaps are accepted as generic for now:** the glass used with nothing named or on scenery,
  and the open windows and case that cannot be closed.

The rest are data fixes inside the signed-off design.

### Structural (rows)

- **A1 reverted. The soldier is now built like the clergyman:**
  - `watson_reading_soldier` is neutral again: "Watson's reading of the old fellow by the cab rank,
    given to Holmes as his answer in the wager."
  - New `holmes_soldier_reading`, the full reading as Holmes confirms it: about sixty, infantry,
    India long ago, the left thigh healed short, a sergeant. Rule #4 grants it **to Holmes only**
    (`grantFact holmes holmes_soldier_reading`), so it is askable from him afterwards.
  - #4's first Beat now carries the reading itself, with "about sixty", so the commit turn shows what
    Watson said. The reading no longer reaches the narrator at the wager.
- **Topic phrases are split by direction:**
  - The `watson_reading_*` Facts carry "my reading of the soldier" / "my reading of the clergyman".
  - Holmes's own Facts carry the bare names:
    - `holmes_soldier_reading`: "the old soldier", "his leg";
    - `holmes_actor_reading`: adds "the clergyman", "the curate".
  - Before the verdict, Holmes knows none of his own Facts, so only the tell topic is offered. After
    it, a question about the figure meets Holmes's Fact, not the neutral reading.
- **#16 `wager_on_tick` and #20 `holmes_turns_on_tick` are removed.** The narrator renders a Tick in
  one or two sentences, which would squash the scene. The demonstration waits for the first action
  and the wager for the next exchange with Holmes. Idle Ticks before the closing are quiet.
- **#10 `clergyman_examined_with_glass` also takes `read`.** Reading his book with the glass in hand
  counts as the glass.
- **New #24 `clergyman_read_by_eye`** (action `read`, target `street_clergyman`; listed after #10 and
  #11 so the glass case wins; `flagsNone [clergyman_seen_through_glass]`; `once: false`). It plays
  one Beat: "At that distance, in that light, I could not make out a line of it." Reading by eye
  never shows the script.
- **New #25 `glass_returned`** (action `give`, target `opera_glass`, person `holmes`;
  `once: false`).
  - Effects: `moveObject opera_glass → baker_street`, then the Beat "Holmes set it back on the
    mantel without looking at it. 'You may want it yet.'"
  - Without this Rule, a courteous "give Holmes his glass" put it in his hand, out of reach for the
    rest of the act, and silently forfeited the win.
- **New Fact `holmes_experiment`:**
  - statement: "The afternoon's experiment failed a little after seven, when something on the bench
    went black and stank";
  - known by Holmes from the start;
  - topics: "the experiment", "your afternoon".

  The opening names the experiment, so Holmes can be asked about it.
- **`tobacco_monograph` gets a `document`**, the canon title page: "Upon the Distinction between the
  Ashes of the Various Tobaccos: an enumeration of a hundred and forty forms of cigar, cigarette and
  pipe tobacco, with coloured plates illustrating the difference in the ash." Reading it no longer
  asks the narrator to quote text that isn't there. Like any document, examining it reads it, and it
  enters the diary's Documents.

### Words (Beats, Facts, Objects)

- **Budgets:**
  - The wager drops its stakes Beat. The stakes, with "a hundred and forty", are in
    `holmes_the_wager`. Its gesture loses "as a man holds open a door"; its [Q] closing line
    stays.
  - The closing and the lose verdict are trimmed. The lose verdict no longer repeats what the glass
    Beat already shows.
  - Each scene's Beats plus its Facts are under 160 words. The golden measures this.
- **Protected lines are quoted in Beats, not only in voices:**
  - the wager's "Tell me when you have him. I shall hold you to your first answer.";
  - the lose verdict's "You saw a black coat and stopped looking.";
  - the closing's "You did very well, Watson. Better than you know." (now its own Beat).
- **The codas:**
  - The lost coda carries "a hundred and forty".
  - Both codas name the open windows, so the ending's quoted line has its referent.
- **The opening:** the glass is "at his eye" (not behind his back), so the demonstration's "lowered"
  is true.
- **`street_soldier`:**
  - stick in the **right** hand (spec §C corrected);
  - skin "gone to old leather under some hotter sun than ours, long ago" (no recent tan);
  - his gaze "goes along the crowd low down, never at the faces". This is the observation; Holmes's
    grandchild is the inference.
- **`street_clergyman`:** "to the naked eye, from here, there is nothing more to be made of it". It
  no longer contradicts the glass Beat when both play.
- **`crowd`:** "a stout man in his Sunday best by the pillar box with a little girl". The trade is
  Holmes's inference, not the crowd's description.
- **`open_window`:** the landmarks (cab rank, pillar box, chemist's) move to the Objects they belong
  to, so a phrase naming one doesn't tie two candidates.
- **`mantel`:** "Holmes's pipe-rack and a scatter of spent matches". The clock and the letters go:
  they invited "what time is it?" and "read the letters".
- **Facts:**
  - `holmes_watsons_service` names India and Peshawar, and says Holmes has never asked where the
    wound was.
  - `holmes_heath_road_dust` adds the topic "the man under the lamp".
  - `holmes_victualler`'s "his daughter" becomes "the victualler's daughter".
- **`holmes` beats:** "a man in his thirties, the only consulting detective in London".

### Accepted as is (rare, or for the playtest)

- **One deduction naming both readings** fires both verdicts in one turn, which runs over budget.
  It is rare, and the selection prompt invites one Fact at a time.
- **Quotations in the opening and the ending:** the prompt's "unless it is a quotation" rule is
  written for queued Beats. Whether the opening and the ending are carried verbatim is a
  narration-review item for the playtest.

## 8c. Changes after the playtests (blind `game-reviewer`, live `qa-playthrough`; owner decisions 2026-11-28)

Owner decisions, each as recommended:
1. **Telling versus asking** (seam, ADR-0005 §10).
2. **"Look at X through Y" is using Y on X** (seam, ADR-0005 §5).
3. **The wager follows on the next action of any kind.**
4. **The glass stays in Holmes's hand on turn one;** the one-turn miss is accepted.

### Structural
- **Tell phrases go back to plain names.** The seam now keeps a "tell" topic only when the line tells,
  and never offers Holmes as telling Watson's reading back. So the plain names can be used safely:
  - `watson_reading_soldier`: "the old fellow", "the soldier", "the man by the cab rank";
  - `watson_reading_clergyman`: "the clergyman", "the curate", "the man outside the chemist's";
  - `holmes_actor_reading` gives up "the clergyman" / "the curate" and takes "the clergyman in
    costume".

  Any telling about a figure commits, and any question about one is deflected. After the verdict,
  questions meet Holmes's own reading.
- **#15 `wager_on_exchange` fires on any action but `look`/`inventory`,** with no person constraint.
  It stays listed before the demonstration's trigger, so the two never share a turn.
- **#3 `closing` drops `read`.** Reading a document adds its text to the turn and runs past the
  budget.
- **New `clergyman_examined_by_eye`** (action `examine`, target `street_clergyman`;
  `flagsNone [clergyman_seen_through_glass]`; `once: false`; listed after #10 and #11). It plays the
  Beat "To the naked eye, from there, there was nothing more to be made of him." The clergyman's own
  beats no longer say it, so the line can't play alongside the glass.
- **#25 `glass_returned`** gains `flagsNone [evening_over]`, so it never plays on the coda's turn.

### Words
- **The demonstration's Beats no longer carry Watson's jab.** The Facts render after the Beats, so
  the jab came before Holmes's speech and answered nothing. The wager's first Beat carries it, as the
  reason Holmes turns.
- **`holmes_heath_road_dust`'s voice names its man:** "The man under the lamp: his boots are white to
  the ankle…".
- **The glass Beat (#11)** no longer says Watson "took up" the glass. It may already be in his hand.
- **The location's beats** no longer give the hour ("late daylight"); the period does.
- **`holmes_the_wager`** names who does what: "if Watson reads them both, Holmes will not touch the
  violin until midnight…".
- **Every Fact Holmes tells has a voice** in his words, so he never recites a third-person diary
  line: `holmes_victualler`, `holmes_actor_reading`, `holmes_soldier_reading`,
  `actor_found_through_glass`.
- **The golden measures the closing on "examine the crowd",** the score's own path.

### Noted for later (not this act's data)
- Prose is still narrated for a turn after the game has ended (server).
- One `none` refusal named the mechanics ("not an action in itself").
- Stock phrases repeat ("a smile playing on his lips"). This is a narrator-prompt matter.
- `look` doesn't mention the people present.
- The inventory narration omitted the carried glass.

## 8d. Judged answers (owner decision 2026-11-28, after the live re-run)

**The decision:** the player's own words decide each reading (ADR-0005 §11). This replaces spec
decision 6, under which Watson's reading was fixed whatever the player typed.

**What a told answer is judged against:**
- Each `watson_reading_*` Fact keeps its neutral statement. That statement is what the narrator
  sees when the wager grants it.
- It gains an `answer`, which the selector judges a told reading against and which is never
  narrated:
  - **soldier:** "He is an old soldier: an infantryman, Indian service long ago, lame in the left
    leg, probably a sergeant. Any answer that makes him an old soldier or veteran agrees; the
    particulars need not all be given."
  - **clergyman:** "He is no clergyman but an actor in costume, learning his lines. An answer that
    makes him an actor or a player in costume agrees; a curate, parson or clergyman does not."

**The verdicts:** each figure has a right and a wrong verdict, on `disclosed` with `agrees: true` or
`agrees: false`. None of them restates a reading, because the narrator has the player's own line.

| Rule | Beats | Grants | Flags | Clue |
|---|---|---|---|---|
| `soldier_verdict_right` | "I gave Holmes my reading of the old fellow, and said I knew that walk: I had watched it learned in the base hospital at Peshawar." Holmes concedes ("Admirable") and adds the grandchild. "One to you, Watson." | `holmes_soldier_reading` to Holmes; `holmes_soldier_grandchild` to the player from Holmes | `soldier_read`, `soldier_right` | The Old Soldier |
| `soldier_verdict_wrong` | "I gave Holmes my reading of the old fellow." Holmes shakes his head. He corrects it, and the new Fact `soldier_put_right` carries his correction. "One to me." | `holmes_soldier_reading` to Holmes; `soldier_put_right` to the player from Holmes | `soldier_read` | The Old Soldier (missed) |
| `clergyman_verdict_right` | "I gave Holmes my reading of the clergyman." Holmes's long look, then his confirmation, then "I begin to think I shall have to find another occupation." | `holmes_actor_reading` and `actor_found_through_glass`, both to the player from Holmes | `clergyman_read`, `clergyman_right` | The Actor (found) |
| `clergyman_verdict_wrong` | "I gave Holmes my reading of the clergyman." Then "Ah … Look again — through the glass this time…", the greasepaint seen, the glass back on the mantel, and "You saw a black coat and stopped looking. One to me." | `holmes_actor_reading` and `actor_shown_through_glass`, both to the player from Holmes | `clergyman_read` | The Actor (shown) |

**Who wins:**
- `wager_won` is set by `wager_won_on_soldier` (flag `soldier_right` + `flagsAll
  [clergyman_right]`) or by `wager_won_on_clergyman` (the mirror). Watson wins only if **both**
  readings are right.
- The glass is how the clergyman is read rightly. A lucky guess without it also counts: Holmes judges
  the answer, not the method.
- The codas still branch on `wager_won`.

**Removed:** `deduce_soldier` and `deduce_clergyman`. A deduction is not judged, and the prompt now
keeps `deduce` for accusing a culprit. "I think he is an actor" is a telling line.

**New Fact `soldier_put_right`:**
- statement: "Watson misread the old fellow; Holmes put him right: an old soldier, infantry, India
  long ago, the left thigh healed short."
- voice: "No, Watson. An old soldier: infantry, India long ago, the left thigh healed short."
- topics: "where I went wrong".

**New Clue `clue_old_soldier_missed`, named "The Old Soldier":** "I misread him. Holmes put me right:
an old soldier, infantry, India long ago, the left thigh healed short."

**Changed:**
- `clue_actor_found`: "Not a curate: an actor between performances. I named him before Holmes said a
  word."
- `actor_found_through_glass`: "Watson read the actor correctly before Holmes said a word. Holmes
  conceded it."
- `holmes_soldier_reading`'s voice no longer says "your reading": "Infantry; India, and long ago; the
  left thigh healed short; a sergeant."

**The ending's line:** the ending's beat becomes Watson's own sentence, written without quotation
marks ("It was, I believe, the last evening …"), so the narrator can't give it to Holmes.

**The prover's new goal:** `clue_old_soldier_missed`.

**After live QA of judged answers (owner decision 2026-11-28):** told answers are judged by a separate
`gemini-2.5-flash` call, made only on turns that tell an answer. The cheap selector still parses
every turn. The endpoint guards (ADR-0005 §11):
- a question never commits;
- an answer that can't be judged commits nothing;
- a selector's none reason never reaches the narrator.

The two `answer` texts drop their marking words ("any answer that … agrees"); the judge prompt holds
that rule. The wager Beat's dangling "Any man," is gone.

**After the final live QA:**
- The selector no longer sees the hidden answers.
- The judge is given the line's subject as the first subject the line names (ADR-0005 §11), so a
  swapped answer ("the old fellow is an actor") is judged against the old fellow.
- An answer that can't be judged is an in-character miss that says it may be given again.

Data changes:
- **`holmes`** gains a beat: he neither confirms nor denies a reading until he is told one.
- **`holmes_the_wager`'s voice** gives the stakes, not the commit line the wager Beat already
  quotes.
- **"England"** joins the lexicon.

## 8e. Presentation (owner's run, 2026-12-12)

The owner's first run on the preview showed the wager as one unbroken paragraph with literal `\"`
marks. The narrator had pasted all five wager Beats, plus the window's present-tense description, in
order; it had copied their JSON escapes. The causes were in the seam and in this data, so both
changed. Mechanics are unchanged.

Seam (story-agnostic):
- **Backslashes are dropped** from narrated prose.
- **The narrate prompt now covers form:**
  - a new paragraph when someone new speaks or the moment turns;
  - a beat written as finished prose may stand as written, in the narrator's tense, but a beat is
    not a paragraph by itself;
  - speech in quotation marks is kept word for word;
  - a beat that reads as a note is conveyed rather than copied;
  - every fact disclosed this turn is said by the person who discloses it, even where a beat already
    sums it up. A live run had Holmes's readings in the demonstration go unsaid, and the soldier's
    missed detail given to Watson.
- **Beats run in the order things happen:** the beats of what the player's action met come first,
  then the Rule beats it set off. An ending's beats come last. Before, the window's description
  followed the wager it had triggered.

Data changes (taste):
- **`wager`:**
  - The Beat that read as a note ("Two people in the street below, to be read correctly") is now
    Holmes's speech, followed by "He pointed them out" in place of "He gestured at the window".
  - The commit rule and "Take your time" are now one speech: "Tell me when you have one of them. I
    shall hold you to your first answer. Take your time; I have nothing whatever else to do." The
    rule is unchanged; "him" read oddly against two strangers.
  - Five Beats became three.
- **Tense:** the Beats still in the present tense are now in Watson's past tense:
  - `lamplighter`;
  - the three `glass_on_*` Beats;
  - `clergyman_examined_by_eye`.

## 8f. Second run on the preview (owner decisions, 2026-12-13)

The owner's run showed four problems:
- the monograph read as an observation with no stake;
- the lamplighter was told twice;
- the objects list was too long;
- Holmes answered every follow-up question with the line he had already said, and his reading of the
  man under the lamp never said why the man walked.

Seam (story-agnostic):
- **Echoes of shown lines are dropped:** a narrated sentence that shares six words in a row with a
  `world` or `thought` line is removed before `Narrated` is written (`withoutShown`).
- **`scenery` Objects:** examinable, but not listed, chipped or underlined.
- **No marks for "the street"**, or any alias that is one word after its article.

Data:
- **Scenery:** `crowd`, `holmes_violin`, `tobacco_monograph`, `chemistry_bench`, `mantel`. Listed:
  - the open window;
  - the opera glass;
  - after the wager, the two figures.
- **The monograph carries the stake:**
  - `tobacco_monograph` loses its `document`; the canon title moves into its beat.
  - `wager` adds a thought, "The violin silent until midnight was a prize worth having. The forfeit, a
    hundred and forty tobaccos and every one of the plates, did not bear thinking about."
  - The signed-off longer stakes speech did not fit the 160-word budget beside `holmes_the_wager`'s
    voice, so the thought names the forfeit instead.
  - New `monograph_before_wager` (`flagsNone [wager_offered]`): "I had opened it once, on a wet
    Sunday, and never got past the first page."
  - New `monograph_after_wager` (`factsKnown [holmes_the_wager]`, so never on the wager's own turn):
    "I had no intention of touching the monograph unless the terms of a wager obliged me to."
  - `holmes_monograph` voice: "A far more useful document than the newspapers allow, Watson, and you
    have never read past the first page."
  - `coda_lost` ends: "It was the first time I had got past the first page."
- **Why the man walked:** the `holmes_heath_road_dust` voice now opens "The man under the lamp walked
  in from Hampstead to save the fare", then gives the observed fact and the inference.
- **Holmes's follow-ups:** three new Facts, `knownBy []`, are granted to Holmes (no `from`) by
  `demonstration`. Each takes the follow-up topics from the line he has just said:

  | Fact | Topics | Takes them from |
  |---|---|---|
  | `holmes_heath_road_reasoning` | heath road, hampstead, his boots, the dust, the fare | `holmes_heath_road_dust`, which keeps "the man under the lamp" |
  | `holmes_victualler_reasoning` | the victualler, the publican, the pillar box | `holmes_victualler`, which keeps "the victualler's daughter" |
  | `holmes_method_practice` | observation, inference, the difference | `holmes_observation_vs_inference`, which keeps "your method" |

  - The Heath road is sand, not chalk: the prototype's "chalk-pale" was wrong for Hampstead.

After the `narrative-consistency-reviewer` pass (owner: "apply all six rewrites"):
- **The Heath road dries white:** "sand, so pale it dries white on leather", matching the boots, not "pale yellow".
- **Four miles on foot**, not four miles of the Heath road (`holmes_heath_road_dust`, `holmes_heath_road_reasoning`).
- **One motive:** he walked to save the fare; "a man does not walk four miles in his holiday boots, in August, for the
  pleasure of it" replaces the line that said he had no money.
- **The victualler's hands**, broad and scarred from the casks, replace cellarman's chalk on his Sunday best.
- **The crowd's stout man is "forever at his watch"**, so Holmes's evidence can be seen ("a great many children" became "children" to keep the closing under 160 words).
- **The first-page joke is folded into `monograph_after_wager`**: "I had opened it once, on a wet Sunday, and never got
  past the first page. I had no intention of touching it again unless the terms of a wager obliged me to." The
  before-wager rule stays for a first command on the monograph.
- **Mechanical:** `monograph_after_wager` is examine only and `flagsNone [closing_heard]`. The first lines' topics
  became "what you said of …", so a plain question about either person reaches the reasoning.

**The wager no longer crowds turn 2** (owner: "show it word for word").
- **The problem:** the wager fires on the second action, whatever it is, and alone it filled the
  narrator's 160 words (156). Every other second action came to 173–226.
- **The fix:** `wager` plays its three Beats `as: "scene"`, a passage shown word for word as prose
  straight after the narrator's. Its grants are `silent`: `holmes_the_wager` (the scene's last speech
  says the terms) and the two reading slots, which are the player's answers to give, not news.
- **The narrator now carries only the player's own action:** the golden checks all 45 second actions;
  the worst is 70 words, an ask about the Heath road.
- **The stakes are back in Holmes's speech**, as first signed off: "Read them both correctly, and I
  give you my word… you shall not skip the plates. Tell me when you have one of them…".
- **The forfeit thought returns to** "The violin silent until midnight was a prize worth having. The
  forfeit did not bear thinking about."

## 8g. The puzzle contracts in data (owner sign-off 2026-12-14; data asked for 2026-12-16)

The two readings now follow `docs/act0-puzzle-contracts.md`, signed off with decisions A–D as
recommended, and the sharper glass clue chosen on 2026-12-16. Every row below is a delta on the data
at `09bc8f2`.

Seam (story-agnostic):
- **A line shown word for word is never also the narrator's to tell.** `buildNarrationContext` drops
  from `beats` any line that `shown` holds. This is what lets an examine Rule show an Object's own
  description: the `Examined` event no longer hands the narrator the same paragraph to retell.

Data:
- **The question.** `wager`'s last speech opens "Tell me what each of them is, and what he has
  been." `watson_reading_soldier.question` is "What is the old fellow by the cab rank, and what has he
  been?"; `watson_reading_clergyman.question` is "What is the clergyman across the street, and what
  has he been about?"
- **The answer cores.**
  - Soldier: "A former soldier: an old army man, long out of the service."
  - Clergyman: "Not a clergyman at all: an actor in costume."
- **Examine shows the description, every time** (decision C). New `soldier_described` and
  `clergyman_described` (`examine`, `once: false`) play the figure's own two beats `as: "scene"`.
  - **Deviation from the contract:** the Objects keep their full beats rather than shrinking to one
    line. The Candidate Set describes an Object by its beats, and the selector resolves "his leg",
    "the stick" or "the book" from them. The seam row above keeps the narrator from retelling them.
  - The golden checks each scene's beats equal its Object's, so the two cannot drift.
- **By eye.** `clergyman_examined_by_eye` becomes a thought: "To the naked eye, from there, there was
  nothing more to be made of him. I thought of Holmes's opera glass." It also needs `flagsNone
  [clergyman_read]`: after a wrong verdict Holmes has already shown him.
- **The glass Beats are scenes.**
  - `glass_on_soldier` shows the ribbon, and now `once: false`.
  - `clergyman_through_glass` shows the sharper clue: "His face had been wiped in a hurry and not quite
    clean: along his hairline, beside the ear, the cloth had missed a line of colour, laid on, not his
    own, and too even to be dirt." (Reworded 2026-12-19; see the end of this section.) and "And the book was no prayer-book but a
    thin paper volume in a coloured wrapper, printed as a play is printed: a name in capitals, a few
    lines of speech, another name."
  - New `clergyman_glass_again` (use/combine the glass and him, `flagsAll
    [clergyman_seen_through_glass]`, `once: false`, listed before `glass_on_clergyman`) shows the
    same two lines. A second look through the glass is never left to the narrator.
- **The verdicts are scenes**, worded as the contract has them. Their grants to the player are
  `silent`, because the scene says them.
  - `soldier_verdict_right` no longer says Watson knew the walk from Peshawar; that line moves to
    the last hint.
  - `clergyman_verdict_wrong` says "Look again, through the glass" (not "this time": he may already
    have looked) and Holmes now names the actor, which the silent grant of `holmes_actor_reading`
    needs.
- **Holmes's theatre extras are trimmed** (decision B). `holmes_actor_reading` keeps the actor, the
  costume, the greasepaint and the part; the matinée, the West End and the second act go, with the
  topics "the theatre" and "the second act". The two Actor Clue summaries lose "between
  performances".
- **The grandchild's reasoning.** `holmes_soldier_grandchild` is granted silently by the verdict
  scene, so its voice is free to carry the reasoning a second question gets: "Look where his eyes go,
  Watson…". Topics: "the grandchild", "where his eyes go", "his best coat". ("His eyes" and "his
  coat" alone would also name the clergyman's.)
- **The hint ladders** (`Hint.after`) replace `two_figures`, `soldier_left`, `clergyman_left` and
  the old `clergyman_through_glass` hint:

  | Order | Hint | Holds when |
  |---|---|---|
  | 2 | `clergyman_paint` | after `clergyman_seen` |
  | 3 | `clergyman_seen` | the glass on him, clergyman unread |
  | 4 | `soldier_peshawar` | after `soldier_bearing` |
  | 5 | `soldier_bearing` | after `soldier_look` |
  | 6 | `soldier_look` | the wager, soldier unread |
  | 7 | `clergyman_glass` | the wager, clergyman unread (so only once the soldier is read) |

  `verdict_given` stays first; `parlour_trick` and `at_the_window` stay last.

**After the `narrative-consistency-reviewer` pass (2026-12-17).** These fixes keep what the player was shown;
none changes signed-off wording:
- **A first look through the glass after a verdict** still shows the paint and the play: `glass_on_clergyman`
  and `clergyman_examined_with_glass` no longer need `flagsNone [clergyman_read]`.
- **Examining with the glass in hand shows what it showed, every time.** New `clergyman_examined_glass_again`
  (the two glass lines) and `soldier_examined_with_glass` (the ribbon, after his description).
- **Reading his book through the glass** gets a thought, never the narrator's invention: "Even through the
  glass I could not make out the words, only the shape of them: a name in capitals, a few lines of speech,
  another name." (`clergyman_read_through_glass`).
- **`holmes_soldier_reading` is "as Holmes read him"**, not "as Watson read him and Holmes conceded": it is
  Holmes's after a wrong answer too.
- **Topics for the words the player was given:** "the ribbon" on `holmes_soldier_reading`; "the paint on his
  face" and "the play in his hand" on `holmes_actor_reading`.
- **Clues and Facts true on both routes:** "Holmes made me look again", not "sent me back to the glass";
  `clue_old_soldier` no longer says Holmes "filled in the rest".
- **`clergyman_glass` hint:** "…in that light; it wanted Holmes's opera glass", true whether or not Watson
  holds it.

Owner decisions (2026-12-19, "apply both rewrites"):
- **"You saw a black coat, and believed it."** replaces "You saw a black coat and stopped looking", which was
  false for a player who looked through the glass and still answered wrong. Likewise the
  `actor_shown_through_glass` voice ("You saw a black coat, Watson, and believed it.") and `clue_actor_shown`.
- **"And he is waiting for a grandchild."** replaces "I should only have added that…", which read oddly after
  Holmes's own list of infantry, India and sergeant.

- **The glass clue's paint** (owner: "fix the glass paint and the knee wording too"). The approved wording
  had a line "as even as a ruler's" where the paint was "wiped away in a hurry", and paint still "laid on"
  his cheeks while Holmes speaks only of the hairline. Now one story: the face wiped in a hurry, and a line
  of colour the cloth missed at the hairline, "laid on, not his own, and too even to be dirt". It keeps
  "laid on, not his own", the phrase that made the clue sharp. `clergyman_verdict_wrong` says "the paint
  left at his hairline" and the `clergyman_seen` hint "a face wiped in a hurry, a line of paint left at the
  hairline" to match.
- **The gait.** "Swings stiff from the hip and comes down a little short, the knee hardly bending": a thigh
  broken, set in a hurry and healed short leaves the leg shorter as well as the knee stiff from long
  splinting, so the stride now shows what Holmes reads.

## 8h. Mr. Kemp at the bell (delta score; owner sign-off #2, 2026-12-19)

Spec: `docs/act0-kemp-ending-spec.md` (sign-off #1, 2026-12-19). It also carries the two story changes
approved the same day: the losing line and the old fellow's hints.

### Where the score departs from the approved spec

1. **"At last," said Holmes** opens step 4 instead of following the bell. A notice always closes its turn, so
   in step 3 he would have said it before the bell rang.
2. **"three times since I have been standing here"** (the draft's own words) replaces "since the lamps were
   lit". A very quick player can get here before 7:45, when the lamps go up.
3. **"and did not move"** goes from the man's description, which can still be read after he has rung.
4. **A line for the glass on him**, which the spec did not have: "Through the glass I could see the hat going
   round in his hands, an inch at a time, by the brim."

### Rules

Removed: `evening_ends_on_action`, `evening_ends_on_tick`, `coda_won`, `coda_lost`, `closing`.
File order, first in the file, latest step first, so one action never plays two steps (§0.3).
"Any action" is the closing's verb list: examine, read, take, drop, open, close, use, combine, show, give, talk, move.

| id | Trigger | When | once | Effects |
|---|---|---|---|---|
| `shown_in_on_action` | any action | all `bell_rung` | yes | `setFlag caller_shown_in` |
| `shown_in_on_tick` | tick | all `bell_rung`; none `caller_shown_in` | yes | `setFlag caller_shown_in` |
| `bell_on_action` | any action, ask, deduce | all `caller_seen` | yes | `setFlag bell_rung` |
| `bell_on_tick` | tick | all `caller_seen`; none `bell_rung` | yes | `setFlag bell_rung` |
| `caller_on_action` | any action, ask, deduce | all `closing_heard` | yes | `setFlag caller_seen` |
| `caller_on_tick` | tick | all `closing_heard`; none `caller_seen` | yes | `setFlag caller_seen` |
| `closing_won` | as `closing` | as `closing`; all `wager_won` | yes | as `closing` now |
| `closing_lost` | as `closing` | as `closing`; none `wager_won` | yes | as `closing`, its second beat the losing line |
| `caller_seen_won` | flag `caller_seen` | all `wager_won`; Holmes present | yes | scene: violin, then the sighting; `revealObject street_caller`; silent `grantFact holmes_caller_reading` from Holmes |
| `caller_seen_lost` | flag `caller_seen` | none `wager_won`; Holmes present | yes | `cue pages_riffle`; scene: monograph, then the sighting; the same reveal and grant |
| `caller_described` | examine `street_caller` | none | no | scene: his description |
| `glass_on_caller` | use or combine, glass and `street_caller` | none | no | `giveItem opera_glass`; scene: the glass line |
| `door_bell` | flag `bell_rung` | none | yes | notice: "**The door bell** is ringing." |
| `caller_shown_in` | flag `caller_shown_in` | none | yes | `hideObject street_caller`; `summonPerson kemp`; scene: step 4, ending on the act's last line; `endGame prologue_end` |

Changed: `glass_returned` tests `caller_shown_in` in place of `evening_over`. `soldier_described` and
`glass_on_soldier` also set `soldier_looked_at`.

**Asking.** A question may bring on the man and the bell, because the hint invites one, and it is answered
first. It never brings on the last step, which would end the game over a question.

### Turn windows

| Step | Earliest | If the player waits |
|---|---|---|
| Closing | the action after the second verdict (7:43 to 7:55 on the short routes) | it does not play on a Tick, as now |
| Man seen | the next action | first idle Tick |
| Bell | the next | second |
| Shown in, end | the next | third, and the client allows exactly three in a row |

The act grows by two turns. The shortest win was 7 and becomes 9.

### People, Objects, Facts

| | Row |
|---|---|
| `street_door` | added while building, below |
| `kemp` | Person "Mr. Kemp", offstage in act 0, no alias: he is never listed or named before step 4. Beats: heavy, fifty or so, well dressed and wretchedly carried; a tremor he tries to hide |
| `street_caller` | "the man at our door"; aliases "man at the door", "caller"; hidden until step 2; not an item; listed |
| `holmes_caller_reading` | known by nobody at the start; topics "the man at our door", "the man at the bell"; voice: he has walked a great distance, none of it for pleasure |
| Mrs. Hudson | in the prose only |

None of the new names or topics matches an existing one. "The man under the lamp" remains the Hampstead man.

### Diary

No new Clue. He is the next act's business.

### Hints, in file order

| id | When | Text |
|---|---|---|
| `bell_rung` | all `bell_rung` | "The bell had rung. Mrs. Hudson would bring him up directly." |
| `caller_waits` | all `caller_seen` | "The man at our door had still not rung. I could only watch him, and wait." |
| `holmes_still_at_window` | all `closing_heard` | "Holmes had not left the window. Something down there had hold of him, and I had a mind to ask what." |
| `verdict_given` | as now | as now |
| `soldier_peshawar` | as now, after `soldier_bearing` | as now |
| `soldier_bearing` | as now, plus all `soldier_looked_at`; no longer after `soldier_look` | as now |
| `soldier_look` | as now, plus none `soldier_looked_at` | as now |

### Engine: two general changes

- **A turn that ends the game, with the ending's own lines among its shown ones, is carried by them**
  (`shownCarries`). The narrator is not called. Otherwise its prose comes first and could have Kemp in the room
  before the bell is answered. The cost: that last action gets no reply of its own, because the door interrupts it.
- **No "arrives" notice on the turn that ends the game.** It would sit under the act's last line.

### Settled while building

- **The closing is now a scene, shown word for word.** It was narrated. With the losing line it ran three words
  past the 160-word budget, and the spec asks for every step as written. Its grant is silent to match.
- **The evening's trigger Rules now sit last in the file**, latest step first among themselves, and
  `closing_on_action` sets `closing_due`, which plays `closing_won` or `closing_lost`. Listed first, the closing
  played before the answer to whatever the player had just looked at. `glass_returned` tests `bell_rung`.
- **`street_door`, "the street door"** (aliases "door", "door bell", "bell"), there once the bell has
  rung. "Open the door" is the natural next line, and it found nothing. Opening it shows him in. It is down the
  stairs, so it is scenery: understood, never listed in the sitting room nor offered as a Try chip.
- **The engine keeps a bell rung.** The narrator is told of authored notices from the last three turns
  (`lately`); before, Holmes spoke of the man still making up his mind to ring. A wait in which something is
  shown, and a thing revealed with a line shown by the same Rule, no longer call the narrator.
- **The shortest win ends at about eight** (8:04 PM), no longer by 8:00.
- **The prover** no longer tells apart two states that differ only in a flag nothing but a hint reads, a spent
  Rule that only says something, or the period in a Story where nothing keeps hours. The golden gives it 40,000
  states: the ending is eight moves deep.

### Sound

See `docs/act0-sound-spec.md`, which gives the bell, Mr. Kemp's arrival and five other moments a sound.

### The golden, red first

- **Both routes:** man, bell, shown in, one step a turn, by action and by Tick. The negatives: no step plays with
  another, and the man is not visible, Kemp not present and the bell not rung before their steps.
- **Won and lost:** the right closing line and payoff, never the other's; one right and one wrong counts as lost.
- **Questions:** asking brings on the man and the bell, never the end.
- **The end:** the last line is last in the feed, with no notice after it and no narrator call; Kemp is present,
  the street figure gone.
- **Hints:** each new one at its step; after a look at the old fellow, by eye or glass, `soldier_look` never returns.
- **Prover:** Act 0, every Clue and `prologue_end` still REACHABLE.
- **Live:** 20 runs of the closing and the sighting; Kemp is never named before he names himself.

### Notes for Kemp's own case

The draft needs these changed to match: he sits at once, here, where the draft has him stand; he arrives about
eight, not nine, so "sixteen hours" is wrong; and he has already given his name and said she is gone.

## 9. Risks the golden can't see (for the playtest)

- **The glass is invisible on the very first turn.** If the player's first line is about the glass
  ("take the opera glass"), the selection model may answer flavour or none. A rejected or flavour
  turn fires no Rule, so the demonstration waits for the next action. Holmes's beats carry the
  glass, so "examine Holmes" or "talk to Holmes" lands it, and the first idle Tick fires it anyway.
  This is a playtest item: one turn of "you can't" against a glass the opening showed.
- **The commit by "tell".** The selection prompt says topics marked "tell" mean the player would be
  telling. "What do you make of the clergyman, Holmes?" may also map to the tell topic and commit.
  The terms beat ("I shall hold you to your first answer") is the fiction's warning. Watch it in
  play.
- **The two `full`-mode verdicts run close to 160 words.** The gate's fallback is the Beats alone,
  joined. Each Beat list above reads as prose bare.

---

## 10. Next (after sign-off #2)

1. **Golden, red:**
   - `scripts/qa-whitechapel.ts` drives both shortest paths with explicit Selections, plus every
     negative in §6.
   - It runs the prover on `stories/whitechapel_1888` and checks the goals are UNREACHABLE (the
     Story is absent).
   - It is added to `qa:all`.
2. **Implement:** the JSON, until `qa:story`, the golden, the prover (Act 0, the four Clues, the
   ending REACHABLE) and `qa:all` are green. Then `narrative-consistency-reviewer`.
3. **Playtest:**
   - `game-reviewer` (blind);
   - `qa-playthrough` (live narration);
   - your own run, on a deploy with `VITE_DEFAULT_STORY=whitechapel_1888`.

**Amended 2026-12-19 (owner): Watson concludes.** A playtest found the step from the evidence to the answer
too hard. Once the glass has shown it, Watson says what he makes of it, as a `thought`, and that he had better
tell Holmes: the words, and the Rules that play them, are in `docs/act0-puzzle-contracts.md`. It repeats with the
evidence until that person is read. Holmes's question about the clergyman becomes "Well, Watson? What is he, this
clergyman of yours?".

## 8i. Watson knows a soldier, and Mrs. Hudson gets there first (delta; owner sign-off 2026-12-19)

**Status:** approved by the owner in chat and built. Owner's brief, same day: Watson concludes about the
old fellow from his own service in Afghanistan; Mrs. Hudson introduces the visitor, "something about a family
matter"; she beats Watson to the door if he tries to answer it.

| Beat | When | Shown as | Text |
|---|---|---|---|
| Watson concludes, by eye (new) | `street_soldier` examined, wager offered, not `soldier_read`, not yet seen through the glass; each time | thought | "I had seen that bearing on a hundred parade grounds, and that leg in the base hospital at Peshawar, when I came back from Afghanistan. He must be an old soldier. I had better tell Holmes." |
| Watson concludes, by the glass (replaces today's) | as `soldier_concluded` and `_examined` today | thought | "I had served in Afghanistan beside men who wore their ribbons until they faded so. He was an old soldier, beyond a doubt. I had better tell Holmes." |
| Mrs. Hudson is first (new) | Watson tries the street door after the bell; after "At last," | scene | "I was on my feet, but Mrs. Hudson was before me. I had got no further than the landing when I heard her open the street door below." |
| Mrs. Hudson introduces him (new) | always, after "said nothing about the boots." | scene | "\"A gentleman to see you, Mr. Holmes,\" she said. \"He tells me it is a family matter, and that it will not wait.\"" |

- **Hints:** `soldier_bearing` goes; once he has been looked at, the hint is "It remained only to tell Holmes what
  the old fellow had been." The thought now says the rest. `soldier_look` is unchanged.
- **Difficulty:** one look at the old fellow now gives his answer. The clergyman still needs the glass.
- **Going to the door:** "go to the door" and "go downstairs" count as trying the street door. General rule
  (`trimSelection`): moving to an Object here is examining it. So examining the street door gets the landing line
  too: it cannot be seen from the sitting room.
- **Found while playing it:** a right answer on the second figure was sometimes not accepted, because the judge was
  shown the answer on the first. It now sees the earlier lines only when the answer does not name its subject.
- **Unchanged:** Mrs. Hudson is in the prose only, not listed; Mr. Kemp still gives his own name; the last line.
- **Golden, red first:** each line with its condition and its negative (no landing line when he waits or does
  anything else; no conclusion before the wager or after the verdict).
