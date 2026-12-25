# Act 0, The Wager, as a World Story: mechanical score

**Status:** signed off (#2) by the owner in chat, 2026-12-23, and built as `stories/whitechapel_open`. Scored against `docs/act0-open-wager-spec.md` (sign-off #1: decisions 2026-12-23, the interruption scene the same day). What the build does differently is in §9, with the corrections the owner asked for after sign-off.

**What it pins:** when each scene plays, what the engine enforces, the two puzzles, the hints and the diary. The columns of the older score table that concern Rules, topics and word budgets have no meaning for a World Story and are left out.

**What stays open:** the wording of the instructions given to the AI (setting, manners, how the act is meant to play). They are tuned in playtests. They may not change anything pinned here.

## 1. For sign-off

1. **Seven new lines the player can read.** §5, marked *new*: three hints, two hints put to a new use, one changed diary entry and Mr. Kemp's name in the sidebar.
2. **Twelve small engine rules.** §6. Each is general and tested on the neutral fixture first. Three were in the approved spec; the other nine are what the scenes turned out to need.
3. **How long an evening is.** A turn has been taking about a minute and a half of story time (15 minutes in 10 to 12 turns, over eight live games). So Holmes gives his warning at about turn 20 and Mr. Kemp breaks in at about turn 30. *Recommended.* Starting the clock earlier or later moves both.
4. **Clues you find are written in the diary word for word.** The AI describes a clue in its own words when you see it; the authored sentence goes under that person in the diary. *Recommended:* your puzzle rules ask for evidence shown exactly, and this keeps that while the prose stays free.
5. **The last scene also plays if you only wait,** as you approved for the present act. A turn passes by itself after two minutes without a key pressed, three times at most.

## 2. Chronology

| | |
|---|---|
| Date | Monday 6 August 1888 (Bank Holiday) |
| Opens | 7:30 p.m. (1170) |
| Lamplighter | from 7:45 (1185) |
| Holmes's warning | from 8:00 (1200) |
| The interruption | from 8:15 (1215), and at least one turn after the warning |
| Weather | Warm, clear. Sunset about 7:40 |

The clock moves 1 to 3 minutes on most turns and never more than 20.

## 3. Places, people, things

**Places.** The sitting room (`sitting_room`, "221B Baker Street"), which overlooks Baker Street (`street`). Watson does not leave the first. Sound bed `holiday_street`.

| Person | Name shown | Starts | Known from | Moves |
|---|---|---|---|---|
| `holmes` | Sherlock Holmes | the sitting room, at the window | the start | never leaves |
| `mrs_hudson` | Mrs. Hudson | below stairs | the start | comes and goes until the closing speech or the interruption; then below |
| `old_fellow` | the old fellow by the cab rank | the street | the wager | stays until the wager is over or broken off, then gone |
| `clergyman` | the clergyman across the street | the street | the wager | the same |
| `kemp` | the man at our door; **Mr. Kemp** once shown in | the street | the wager paid or broken off | stays at the door; shown in by the last scene only |

Before a person is known they are not in the sidebar, the AI is not told of them, and a search for them finds someone else or nobody.

| Thing | Starts | Can change hands | Notes |
|---|---|---|---|
| `opera_glass`, Holmes's opera glass | with Holmes | yes | on the mantel after the demonstration unless Watson has it; never leaves the room |
| `violin`, `monograph` | the sitting room | no | the stakes |
| `windows`, `bench` | the sitting room | no | |

Descriptions are those of `stories/whitechapel_1888/objects.json`.

## 4. Scenes

In authored order. The first one due plays; another may follow in the same turn. "After X" means the next turn after X. **Alone** means that anyone who does not live in the room has left by the end of that turn.

| Scene | Due when | Alone | What plays | What it changes | Sound |
|---|---|---|---|---|---|
| `demonstration` | turn 1, whatever is typed | yes | live: Holmes reads one or two new people in the street, observation first, inference after, one detail only the glass could show | they count as read; the glass goes to the mantel | `glass_down` |
| `wager` | after `demonstration` | yes | the approved text, with the changed first lines | the two strangers become known | `brass_band` |
| `lamplighter` | 7:45, unless a closing or the interruption has begun | no | as now | | `lamplighter` |
| `light_going` | 8:00, after the wager, either stranger unanswered | no | live: the light is going; no answer yet, or only one; the wager cannot outlast it | | |
| `closing_won` | after the second verdict, both right | yes | as now, with two changed lines | diary; the strangers go | `act_bell` |
| `closing_lost` | after the second verdict, not both right | yes | as now, with two changed lines | the same | `act_bell` |
| `paid_won` | after `closing_won` | yes | as now, with one changed line | Kemp at the door | `violin_down` |
| `paid_lost` | after `closing_lost` | yes | as now, with two changed lines | Kemp at the door | `pages_riffle` |
| `broken_off` | 8:15, after `light_going`, either stranger unanswered | yes | the approved interruption | both questions closed; diary; the strangers go; Kemp at the door | `act_bell` |
| `bell` | after `paid_won`, `paid_lost` or `broken_off` | yes | "**The door bell** is ringing." and "At last," said Holmes. | | `door_bell` |
| `shown_in` | after `bell` | yes | as now, with two changed lines; live prose before it is a sentence or two | Kemp comes in as Mr. Kemp; ending `prologue_end`, The Windows Left Open | `caller_arrives` |

- **Every scene plays once.** Each turn from the closing speech or the interruption to the end has a scene of its own, and all of them are "alone", so nobody invented can walk in on them.
- **An answer is ruled on before scenes are chosen.** So the last answer, given on the very turn the interruption was due, gives the closing speech on the next turn instead.
- **With nothing else happening for three turns,** somebody must do something unprompted.
- **The present act's line for a player who tried the door first** ("Mrs. Hudson was before me") is dropped: live prose answers whatever they tried.

## 5. The two puzzles, the hints and the diary

These replace the contracts in `docs/act0-puzzle-contracts.md` for this Story only.

### The old fellow

- **Asked:** in the wager. When an answer is no answer: "What is the old fellow by the cab rank, and what has he been?"
- **Right:** a former soldier, an old army man. Extra details do not matter.
- **Signs:** *stance* (heels together, chin up), *leg* (the stick in his right hand; the left leg stiff from the hip and a little short), *skin* (old leather, under a hotter sun than ours, long ago), *eyes* (low along the crowd, never at the faces), *coat* (too heavy for August), and through the glass *ribbon* (a campaign ribbon faded to the colour of the cloth).
- **Holmes, right:** as the spec. He does not mention the ribbon. "One to you, Watson."
- **Holmes, wrong:** as the spec. "One to me."

| Line | Ruling |
|---|---|
| "he's an old soldier", "a retired army officer", "a veteran, wounded in the leg in India" | right |
| "an old sailor", "a cabman waiting for a fare", "a retired policeman" | wrong |
| "a lame old man in a heavy coat", "he's waiting for his grandchild", "tell Holmes about the old fellow" | no answer |
| "is he a soldier?" | no answer: a question never commits (code, not the judge) |

### The clergyman

- **Asked:** in the wager. When an answer is no answer: "Well, Watson? What is he, this clergyman of yours?"
- **Right:** an actor in costume, or a player of some kind.
- **Signs by eye:** *coat* (it has seen too many winters; a good hat gone to the bad), *glances* (down into a small book and up over the crowd, as if repeating something), *distance* (neither his face nor the page can be made out from here).
- **Signs through the glass:** *paint* (a line of colour left at the hairline beside the ear, laid on, too even to be dirt), *book* (a thin paper volume, printed as a play is: a name in capitals, a few lines of speech, another name).
- **Holmes, right and wrong:** as the spec.

| Line | Ruling |
|---|---|
| "an actor", "a player in costume", "a theatre man learning his part" | right |
| "a curate", "a poor country parson", "a clergyman rehearsing a sermon", "a swindler in a clergyman's coat" | wrong |
| "an impostor: not a real clergyman", "he isn't a clergyman at all", "a man in disguise", "a shabby man reading a book", "tell Holmes about the clergyman" | no answer |

**Checked live, 2026-12-23:** all these lines but the question, and one that answers for both men, five times each on two models. 114 of 115 came out as above on each. The one miss on each was a wrong answer taken for no answer, so Holmes asks again. With the present act's wording of the answer, "an actor" was once ruled wrong and "a man in disguise" was ruled right every time.

**Only what Holmes hears counts.** Said to somebody else, or called down to the street, it is no answer.

### Hints

Asking costs no time. The first hint that applies and has not been shown is given; when all have been, the first that applies is given again.

| When | Text |
|---|---|
| after the bell | "The bell had rung. Mrs. Hudson would bring him up directly." |
| Kemp at the door | "The man at our door had still not rung. I could only watch him, and wait." |
| after the closing speech | "Holmes had not left the window. Something down there had hold of him, and I had a mind to ask what." |
| both answered | "The wager was settled, and the evening was getting on. I had a mind to look down at the street once more before it was dark." |
| after the warning | "The light was going. Holmes was still waiting for his answer, and would not wait past dark." |
| the old fellow, no sign seen | "Holmes had pointed out two figures. The old fellow by the cab rank, just under the window, was the nearer of them; I had only to look at him properly." |
| the old fellow, some sign seen but not both *stance* and *leg* | "I had not done with the old fellow. There was his stance to be looked at, and there was his walk." |
| *stance* and *leg* both seen | *new:* "Heels together and chin up, on a crowded kerb where nobody had asked it of him; and a leg that had been broken once, and set in a hurry. I had seen both before, and not in Baker Street." |
| then | *new use:* "I had seen that bearing on a hundred parade grounds, and that leg in the base hospital at Peshawar, when I came back from Afghanistan. He must be an old soldier. I had better tell Holmes." |
| the clergyman, nothing seen through the glass | "The clergyman stood across the street, outside the chemist's, too far off for the naked eye; it wanted Holmes's opera glass." |
| only one of the two seen | *new:* "I had not done with the glass. There was his face to be looked at, and there was the page." |
| both seen | "I turned over what the glass had shown me: a face wiped in a hurry, a line of paint left at the hairline, and a book that was no prayer-book." |
| then | "Paint that no curate ever wore, and a book printed as a play is printed. It remained only to tell Holmes what the clergyman was." |
| then | *new use:* "Paint at the hairline, and a part to be got by heart. This was no clergyman: he must be an actor, or someone of that sort. I had better tell Holmes." |
| before the wager | "I had a strong opinion about Holmes's little performance, and a mind to tell him so." |
| before anything | "Holmes had been at the window since his experiment went black, and had not said a word. I might ask him what he found so absorbing down there." |
| when none of these is left | *new:* "There was the whole of Baker Street to look at, and Holmes to talk to." |

The two lines marked *new use* are what Watson says aloud in the present act. Here they are the last rung, for a player who asks.

### Diary

| Entry | When | Text |
|---|---|---|
| The Old Soldier, The Actor | each verdict | as now, right or wrong |
| What Asks to Be Seen | the closing speech | *changed:* "Holmes, at the window: we see what asks to be seen. I could not describe one person we had not singled out." |
| The Wager, Unfinished | the interruption | as approved |
| Under Persons | always | everyone met, what was learned of them, and each sign found, in its authored words |

## 6. What the engine must learn

| # | Rule | Needed by |
|---|---|---|
| 1 | A scene or hint can wait for *any* of several things, or hold while *not all* of several are done | the warning, `closing_lost`, `broken_off`, `bell`, the hints |
| 2 | A person can be hidden until a scene brings them on, and a scene can say where they stand and what they are now called. Replaces the present rule, which allows one scene only | the strangers, Mr. Kemp |
| 3 | "Alone" clears everyone who does not live in the room, not only those the AI invented | Mrs. Hudson |
| 4 | A scene can have someone new read aloud at once (*in the spec*) | the demonstration |
| 5 | One line can answer two questions (*in the spec*), and a question can name who must hear the answer | the wager |
| 6 | A scene can close a question without a ruling (*in the spec*). Nobody then says the answer, and the answer is still guarded | the interruption |
| 7 | Nobody the AI brings in may resemble an unanswered puzzle: the engine refuses them without saying why. The AI cannot simply be told "no other soldiers", because that would give it the answer | both strangers |
| 8 | A sign found is written in the diary in its authored words | both puzzles |
| 9 | Hints not yet shown come first, and a hint may be marked as telling the answer | the hint ladders |
| 10 | The ending may play when the player only waits | `shown_in` |
| 11 | A scene can ask for very short prose before it | `shown_in` |
| 12 | A scene does not take a thing out of the player's hands | the glass |

A line put as a question never commits: the check the present engine uses is shared, not written again.

## 7. Pre-checks

| Check | Result |
|---|---|
| Every scene can come due | Yes, by the three paths: both answered right; both answered, not both right; not both answered by 8:15 |
| No two endings on one path | `closing_*` need both answered; `broken_off` needs one unanswered and closes it |
| Every flag used is set by something | Yes. The validator enforces it when the data exists |
| Names that could be confused | None among the authored. A double of anyone there is refused already |
| Answers given away before their time | The words that name each answer are listed with it. The validator checks them against everything shown or given to the AI, except hints marked as telling it |
| Evidence | The soldier: *stance* and *leg* by eye, *skin* in support, *ribbon* to be sure. The actor: *paint* and *book*, both through the glass, *glances* in support by eye |
| Anything a verdict adds that nothing showed | None. The grandchild rests on *eyes* and *coat* |

## 8. How it will be proved

1. **A scripted run, written first and failing,** with the AI's replies written by hand:
   - won, lost, broken off with none answered, broken off with one, the last-moment answer, and two answers in one line;
   - and what must not happen: a stranger known before the wager, a sign seen without the glass, an answer taken after the interruption, Mrs. Hudson in the room when she brings Kemp up, Kemp named before he names himself, a second old soldier in the street.
2. **The table of answers,** live, against the real data.
3. **A blind solver:** given only what a player reads, it must get each man right; with the key signs struck out, it must not.
4. **Live games** from start to each of the three ends, read for contradictions, then a blind review by `game-reviewer`.
5. Then you play it.

## 9. What the build does differently

But for the corrections below, nothing a scene, a sign, a verdict or a hint says has changed. These have:

- **Ids.** Mr. Kemp's is `caller`, because the AI and the browser both see ids and his name is not to be known before he gives it. The two *coat* signs are `heavy_coat` and `worn_coat`, because an id belongs to one sign. The glass is called "the opera glass".
- **The opening is in the past tense.** It was written in the present for the older engine, whose AI turned it into Watson's past. Here it is shown as written.
- **The blind solver for the clergyman** is run without the glass, not with his key signs struck out: with them gone, the AI is free to put something else in their place, and what it chose was a play-book. Without the glass is also what the puzzle promises. About three readers in ten still guess him by eye, from the way he uses his book; with the glass all do.
- **People made up in play start from a lot.** The engine draws a letter for what they do for a living and a place for the sign that settles it. Left to itself the AI made nearly everybody a bookbinder with ink on one thumb.
- **Watson may decline.** If he will have none of the wager, Holmes lets it be: it stands till dark, and he takes up chess, cards or supper instead. Those take as long as they would, so an evening spent on them reaches Mr. Kemp in about ten turns, where one spent only talking takes about thirty.

### Corrected after sign-off

Asked for by the owner, 2026-12-23: the first five, then four more of the same kinds that the review of those found. Each was untrue in some game. The tables above and the spec's quotations carry the new words.

| Was | Is | Why |
|---|---|---|
| The clergyman's lips move, by eye | "He held a small book open. He looked down into it, and up over the heads of the crowd, and down again, as a man does who is repeating something to himself." | His face cannot be made out from the window |
| The hint about the old fellow's stance and leg came after any sign | It waits for both. Until then: "I had not done with the old fellow. There was his stance to be looked at, and there was his walk." | It told what had not been seen |
| "The light was going, and Holmes had turned back to the window." The hint before it: "the light was going out of the street" | "The evening was getting on, and Holmes had turned back to the window." The hint: "The wager was settled, and the evening was getting on. I had a mind to look down at the street once more before it was dark." | Both men can be answered for by 7:33, before sunset |
| "You saw a black coat, and believed it", to any wrong answer. The diary said the same | "You looked at him, and did not see him." The diary: "Not a curate: an actor in costume, getting his part by heart. I looked at him and did not see him; Holmes made me look again." | It is not so of "a swindler in a clergyman's coat", nor of a wrong guess made after the paint was found |
| "From beside him I saw a heavy man" | "I looked down, and saw a heavy man of fifty or so" | Watson may be in his chair |
| The clergyman's coat "was shiny at the seams, the cuffs had been turned" | "The long black coat had seen too many winters, and a good hat had gone to the bad." | Too fine to see across a street where his face cannot be made out |
| The hint once the paint and the book are seen: "got by heart on a street corner" | Cut | It rests on *glances*, which may not have been seen |
| The hint about the glass: "too far off for the naked eye in that light" | "in that light" is cut | It can be given at 7:32, before sunset |
| "not one of us got up to shut it out" | "not one of us moved to shut it out" | Watson may be standing |
