// Read models over State for the narrator (Phase 3 fills the prompt side).
//
// CONTRACT (Phase 1): buildNarrationContext(story, s, turnEvents, mode)
//   act/clock/location   from State and the Story
//   personsPresent       label = introduced ? name : alias ?? name; beats = person.beats
//   objectsVisible       visibleObjects(here) + inventory, by name; carried marks the inventory
//   personsNamed         persons a turnEvent names (person, suspect, from, to) who are not present, labelled as above
//   events               turnEvents verbatim, less the BeatQueued shown word for word and silent grants (a silent
//                        FactLearned/FactDisclosed, and the Spoke that carries a silently disclosed Fact)
//   beats                in log order: each BeatQueued's beats (without `as`) where it fired, Location.beats on Moved/Looked,
//                        Object.beats on Examined and OpenBlocked, Exit.lockedBeat or the destination's
//                        closedBeat on MoveBlocked, Object.document on Read (after Object.beats when the player
//                        examined it: examining a document reads it); a move's arrival beats after the beats
//                        of Rules that fire on leaving; Ending.beats on GameEnded last; less any line `shown` holds
//   shown                the beats of each BeatQueued with `as`, in log order: the player reads them word for word
//   mentions             what turnEvents refer to by id, in words: the place left, a person's destination,
//                        a way's names, a deduction's Fact statements (never the ids)
//   facts                Facts disclosed or learned by the player THIS turn (from turnEvents), less silent ones, with the
//                        speaker's voice where a FactDisclosed came from a person who has one
//   observations         s.observations whose subject is the location, a present person, or a visible/carried object
//   ledger               for each present person: told/heard statements
//   transcript           for each present person: s.transcript[person] ?? []
//   wordBudget           mode opening 220, full 160, compact 90, flavour 70
import type { EventPayload, Id, NarrationContext, NarrationMode, Story } from '../schema/index.js';
import { apply, currentAct, currentPeriod, inventory, personsPresent, visibleObjects, type State } from './state.js';

const BUDGET: Record<NarrationMode, number> = { opening: 220, full: 160, compact: 90, flavour: 70 };

/**
 * The words of the names of people the player has not been introduced to (an alias stands in for
 * them), for the invention gate: the narrator never sees them, and the gate refuses them anywhere
 * unless the player typed them. Titles ("Mrs.", "Dr") are not names.
 */
export function unintroducedNames(story: Story, s: State): string[] {
  const TITLES = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'sir', 'lady', 'lord', 'rev', 'inspector', 'sergeant', 'constable']);
  return story.persons
    .filter(p => p.alias && !s.persons[p.id]?.introduced)
    .flatMap(p => p.name.split(/[\s-]+/).map(w => w.replace(/[^A-Za-z']/g, '')))
    .filter(w => w.length >= 3 && !TITLES.has(w.toLowerCase()));
}

/** How many turns an authored notice (a bell, a knock) is kept before the narrator, so nobody speaks as if it had not happened. */
const LATELY_TURNS = 3;

/** `from`: where the player stood before the turn, so an act that brings them somewhere new reads as an arrival. */
export function buildNarrationContext(story: Story, s: State, turnEvents: EventPayload[], mode: NarrationMode, from?: Id): NarrationContext {
  const act = currentAct(story, s);
  const loc = story.locations.find(l => l.id === s.location)!;
  const obj = (id: Id) => story.objects.find(o => o.id === id);
  const fact = (id: Id) => story.facts.find(f => f.id === id);
  const present = personsPresent(story, s);
  const carried = new Set(inventory(s));
  const visible = [...visibleObjects(s, s.location), ...carried];

  // In the order things happen, which is the log's order: what the player's action met, then the Rule Beats it
  // set off where they fired (an advanceAct's transition before the new place), with an ending's Beats last, as
  // the close. One exception to the log: a Rule that fires on leaving fires after Moved (ADR-0005 §4), but its
  // Beats belong to the place left, so a move's arrival Beats wait until those have played.
  const beats: string[] = [];
  const ending: string[] = [];
  let arrival: string[] = [];
  const arrive = () => { beats.push(...arrival); arrival = []; };
  const told = (...xs: string[]) => { arrive(); beats.push(...xs); };
  const examining = turnEvents.some(e => e.kind === 'IntentSelected' && e.verb === 'examine');
  if (mode === 'opening') beats.push(...story.opening.beats);
  // Beats shown word for word are the player's to read, not the narrator's to tell; it hears them only so as not to contradict them.
  const shown: string[] = [];
  for (const e of turnEvents) {
    if (e.kind === 'BeatQueued' && e.as) { shown.push(...e.beats); continue; }
    if (e.kind === 'BeatQueued') {
      if (story.rules.find(r => r.id === e.rule)?.trigger.kind === 'leave') beats.push(...e.beats);
      else told(...e.beats);
      continue;
    }
    if (e.kind === 'Moved') arrival = [...(story.locations.find(l => l.id === e.to)?.beats ?? [])];
    // An act that brings the player somewhere new is an arrival there (no Moved: the act places them).
    else if (e.kind === 'ActEntered' && from !== undefined && from !== s.location && !turnEvents.some(x => x.kind === 'Moved')) told(...loc.beats);
    else if (e.kind === 'Looked') told(...loc.beats);
    else if (e.kind === 'Examined') told(...(obj(e.object)?.beats ?? story.persons.find(p => p.id === e.object)?.beats ?? []));
    // A blocked way or lid reads as the Story wrote it: the exit's lockedBeat, the closed
    // place's closedBeat, the locked container's own beats.
    else if (e.kind === 'MoveBlocked') {
      const exit = loc.exits.find(x => x.id === e.exit);
      const line = e.reason === 'locked' ? exit?.lockedBeat : story.locations.find(l => l.id === exit?.to)?.closedBeat;
      if (line) told(line);
    }
    else if (e.kind === 'OpenBlocked') told(...(obj(e.object)?.beats ?? []));
    else if (e.kind === 'Read') { const o = obj(e.object); if (examining) told(...(o?.beats ?? [])); if (o?.document) told(o.document); }
    else if (e.kind === 'GameEnded') ending.push(...(story.endings.find(x => x.id === e.ending)?.beats ?? []));
  }
  arrive();
  beats.push(...ending);
  // A line shown word for word is never also the narrator's to tell: an Object's description that a Rule shows on
  // examine is not handed over a second time by the Examined event.
  const toTell = beats.filter(b => !shown.includes(b));

  // What the turn's Events refer to by id, in words: the narrator may say these, never the ids.
  const placeName = (id: Id | null) => (id ? story.locations.find(l => l.id === id)?.name : undefined);
  const exitNames = (locId: Id, exitId: Id) => story.locations.find(l => l.id === locId)?.exits.find(x => x.id === exitId)?.names ?? [];
  // MoveBlocked names its exit by id only, on the room the turn began in; an act change may have moved the player since.
  const relocated = turnEvents.some(e => e.kind === 'ActEntered');
  const mentions = [...new Set(turnEvents.flatMap(e => {
    switch (e.kind) {
      case 'Moved': return [placeName(e.from)];
      case 'MoveBlocked': return relocated ? [] : exitNames(s.location, e.exit);
      case 'PersonMoved': return [placeName(e.location)];
      case 'ExitLockChanged': return [placeName(e.location), ...exitNames(e.location, e.exit)];
      case 'Deduced': return e.facts.map(id => fact(id)?.statement);
      default: return [];
    }
  }).filter((x): x is string => !!x))];

  const facts: NarrationContext['facts'] = [];
  const add = (id: Id, speaker?: Id) => {
    const f = fact(id);
    if (!f || facts.some(x => x.id === id)) return;
    const voice = speaker ? f.voices?.[speaker] : undefined;
    facts.push({ id, statement: f.statement, ...(voice ? { voice } : {}) });
  };
  for (const e of turnEvents) {
    if ((e.kind === 'FactLearned' || e.kind === 'FactDisclosed') && e.silent) continue; // a shown Beat says it, or it is the player's to say
    if (e.kind === 'FactLearned' && e.person === 'player') add(e.fact);
    else if (e.kind === 'FactDisclosed' && e.to === 'player') add(e.fact, e.from === 'player' ? undefined : e.from);
  }

  const label = (id: Id) => { const p = story.persons.find(x => x.id === id)!; return s.persons[id].introduced ? p.name : p.alias ?? p.name; };
  // Without a label, an absent person reaches the narrator as a bare id, which is often their real name.
  const named = new Set<Id>();
  for (const e of turnEvents) {
    const ids = 'person' in e ? [e.person] : e.kind === 'Deduced' ? [e.suspect] : e.kind === 'FactDisclosed' ? [e.from, e.to] : [];
    for (const id of ids) if (id && story.persons.some(p => p.id === id) && !present.includes(id)) named.add(id);
  }

  const stmts = (ids: Id[]) => ids.map(id => fact(id)?.statement).filter((x): x is string => !!x);
  const lately = s.lately.filter(n => n.turn < s.turn && n.turn >= s.turn - LATELY_TURNS).map(n => n.text);
  const subjects = new Set<Id>([s.location, ...present, ...visible]);
  return {
    mode,
    storyTitle: story.title,
    ...(story.narrator ? { narrator: { name: story.narrator.name, aliases: story.narrator.aliases ?? [], voice: story.narrator.voice } } : {}),
    lexicon: story.lexicon ?? [],
    act: { id: act.id, name: act.name, dateLabel: act.dateLabel },
    clock: { minutes: s.clock, period: currentPeriod(story, s), weather: story.weathers.find(w => w.id === act.weather)?.name ?? act.weather },
    location: { id: loc.id, name: loc.name, beats: loc.beats },
    personsPresent: present.map(id => ({ id, label: label(id), disposition: s.persons[id].disposition, beats: story.persons.find(x => x.id === id)!.beats })),
    objectsVisible: visible.map(id => ({ id, name: obj(id)!.name, ...(carried.has(id) ? { carried: true } : {}) })),
    personsNamed: story.persons.filter(p => named.has(p.id)).map(p => ({ id: p.id, label: label(p.id) })),
    events: turnEvents.filter(e => !(e.kind === 'BeatQueued' && e.as) && !((e.kind === 'FactLearned' || e.kind === 'FactDisclosed') && e.silent)
      // "Spoke with a fact" asks the narrator to have it said aloud; a silent disclosure is said by what is shown.
      && !(e.kind === 'Spoke' && e.fact && turnEvents.some(d => d.kind === 'FactDisclosed' && d.silent && d.fact === e.fact && d.from === e.person))),
    beats: toTell,
    shown,
    ...(lately.length ? { lately } : {}),
    mentions,
    facts,
    observations: s.observations.filter(o => subjects.has(o.subject)),
    ledger: present.map(person => ({ person, told: stmts(s.ledger[person]?.told ?? []), heard: stmts(s.ledger[person]?.heard ?? []) })),
    transcript: present.map(person => ({ person, lines: s.transcript[person] ?? [] })),
    wordBudget: BUDGET[mode],
  };
}

/**
 * Whether what a turn shows word for word carries all of it, so the narrator would only retell it: something was
 * examined, each thing examined has its whole description among the shown lines (or something was used or
 * taken, or the player spoke to someone with no Fact in answer or told them something, and a "scene" answers it:
 * the scene, or the notice of a thing taken, tells the act as well; or the player only waited, and something was
 * shown to happen), and nothing else happened that
 * is the narrator's to tell (no beat to tell, no Fact said, no move, no miss). Bookkeeping (a Rule fired, a flag, a
 * cue, the clock) is not news, and nor is a placement that leaves a thing where `before` had it (a Rule giving
 * the player what they already hold), or a thing revealed by a Rule that shows a line with it. Nor may anyone come or go on their schedule meanwhile. A turn that ends the game
 * with its ending's own Beats among the shown lines is carried by them whatever else it did, unless a beat is left to
 * tell: the ending has the last word, and prose before it could only run ahead of it. The server does not
 * narrate such a turn.
 */
export function shownCarries(story: Story, before: State, turnEvents: EventPayload[]): boolean {
  const shown = turnEvents.flatMap(e => (e.kind === 'BeatQueued' && e.as ? e.beats : []));
  const described = (id: Id) => {
    const beats = story.objects.find(o => o.id === id)?.beats ?? story.persons.find(p => p.id === id)?.beats ?? [];
    return beats.length > 0 && beats.every(b => shown.includes(b));
  };
  const ended = turnEvents.find(e => e.kind === 'GameEnded');
  const closing = ended?.kind === 'GameEnded' ? story.endings.find(x => x.id === ended.ending)?.beats ?? [] : [];
  if (closing.length > 0 && closing.every(b => shown.includes(b)) && !turnEvents.some(e => e.kind === 'BeatQueued' && !e.as)) return true;
  const scene = turnEvents.some(e => e.kind === 'BeatQueued' && e.as === 'scene');
  // Spoken to with no Fact in answer: a greeting, or a remark that found nothing to say.
  const openSpeech = (e: EventPayload) => e.kind === 'Spoke' && !e.fact;
  // Waiting does nothing but let something happen.
  const waited = shown.length > 0 && turnEvents.some(e => e.kind === 'TickResolved');
  const answered = scene && turnEvents.some(e => waited || e.kind === 'Used' || e.kind === 'Combined' || e.kind === 'Taken' || openSpeech(e) || (e.kind === 'FactDisclosed' && e.from === 'player' && !e.silent));
  let examined = answered || waited;
  /** The Rule now firing has shown a line of its own, which tells what it reveals. */
  let ruleShows = false;
  for (const e of turnEvents) {
    switch (e.kind) {
      case 'TurnReceived': case 'IntentSelected': case 'FlagSet': case 'CuePlayed': case 'ClockAdvanced': case 'TickResolved': continue;
      case 'RuleFired': ruleShows = false; continue;
      case 'BeatQueued': if (e.as) { ruleShows = true; continue; } return false;
      case 'Used': case 'Combined': case 'Taken': case 'ClueDiscovered': case 'DispositionChanged': if (!answered) return false; continue;
      case 'Spoke': if (!answered) return false; continue;
      case 'FactDisclosed': if (!answered || (e.to === 'player' && !e.silent)) return false; continue;
      case 'FactLearned': if (!answered || (e.person === 'player' && !e.silent)) return false; continue;
      case 'Examined': if (!described(e.object)) return false; examined = true; continue;
      case 'ObjectPlaced': {
        if (answered) continue;
        const was = before.objects[e.object];
        if (was && JSON.stringify(was.placement) === JSON.stringify(e.placement) && (ruleShows || e.hidden === undefined || e.hidden === was.hidden)) continue;
        return false;
      }
      default: return false;
    }
  }
  if (!examined) return false;
  // The clock an examine costs can cross a period boundary, and a schedule moves people with no event of its own.
  const after = turnEvents.reduce((x, e) => apply(story, x, e), before);
  return after.location === before.location && personsPresent(story, after).join() === personsPresent(story, before).join();
}

/** A thing's name with its article, unless it has one or is a proper name. */
export const withThe = (n: string) => /^(the|a|an)\s/i.test(n) || /^\p{Lu}/u.test(n) ? n : `the ${n}`;

/**
 * The prose a turn falls back to when narration cannot be had: its authored
 * Beats first, then one plain second-person line per Event of substance. Only
 * names the player already holds (Object and location names, the context's
 * person labels, never a real name before introduction) and generic verbs, so
 * it would pass the invention gate. A quiet Tick has no such Event: empty.
 */
export function fallbackProse(story: Story, ctx: NarrationContext): string {
  const obj = (id: Id) => withThe(story.objects.find(o => o.id === id)?.name ?? 'thing');
  const label = (id: Id) => [...ctx.personsPresent, ...ctx.personsNamed].find(p => p.id === id)?.label;
  const who = (id: Id) => label(id) ?? 'someone';
  /** An examine target or a use secondary may be a person. */
  const thing = (id: Id) => label(id) ?? obj(id);
  // Only the engine's own reasons are in-world; a Selection that named nothing gives the model's or the seam's.
  const selected = ctx.events.some(e => e.kind === 'IntentSelected');
  const sentence = (s: string) => { const t = s.trim(); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]["”]?$/.test(t) ? '' : '.'}` : ''; };
  const lines: string[] = [];
  for (const e of ctx.events) {
    switch (e.kind) {
      case 'Taken': lines.push(`You take ${obj(e.object)}.`); break;
      case 'Dropped': lines.push(`You drop ${obj(e.object)}.`); break;
      case 'Opened': lines.push(`You open ${obj(e.object)}.`); break;
      case 'Closed': lines.push(`You close ${obj(e.object)}.`); break;
      case 'Examined': lines.push(`You examine ${thing(e.object)}.`); break;
      case 'Read': lines.push(`You read ${obj(e.object)}.`); break;
      case 'Given': lines.push(`You give ${obj(e.object)} to ${who(e.person)}.`); break;
      case 'Shown': lines.push(`You show ${obj(e.object)} to ${who(e.person)}.`); break;
      case 'Used': lines.push(`You use ${obj(e.object)}${e.on ? ` on ${thing(e.on)}` : ''}.`); break;
      case 'Combined': lines.push(`You combine ${obj(e.items[0])} and ${obj(e.items[1])}.`); break;
      case 'Moved': lines.push(`You go to ${(story.locations.find(l => l.id === e.to)?.name ?? 'the next place').replace(/^The /, 'the ')}.`); break;
      case 'MoveBlocked': lines.push(`It is ${e.reason}.`); break;
      case 'OpenBlocked': lines.push('It is locked.'); break;
      case 'Spoke':
        // A greeting invites a question only when nothing this turn gave them something to say.
        if (e.greeting) { if (!ctx.beats.length && !ctx.facts.length && !ctx.shown.length) lines.push(sentence(`${who(e.person)} waits for you to ask something in particular.`)); }
        else if (!e.fact) lines.push(sentence(`${who(e.person)} has nothing to add.`));
        break;
      // What a person told the player is the substance of an ask; the context already holds it.
      case 'FactDisclosed': {
        const f = e.to === 'player' && e.from !== 'player' ? ctx.facts.find(x => x.id === e.fact) : undefined;
        if (f) lines.push(sentence(`${who(e.from)} tells you: "${f.voice ?? f.statement}"`));
        break;
      }
      // A miss never denies that something exists: the player may be acting on a thing the prose described.
      case 'IntentRejected': lines.push(selected || e.inWorld ? sentence(e.reason) : 'Nothing comes of it.'); break;
      case 'Looked': lines.push('You look around.'); break;
      case 'InventoryChecked': lines.push('You check what you are carrying.'); break;
      case 'Deduced': lines.push(`You lay out your reasoning${e.suspect ? `, naming ${who(e.suspect)}` : ''}.`); break;
      // The subject is the parser model's words, not the Story's: never echoed ungated.
      case 'FlavourRequested': lines.push('You take a closer look.'); break;
    }
  }
  return [...ctx.beats, ...lines].join(' ');
}
