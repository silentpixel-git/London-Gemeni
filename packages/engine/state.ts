// State is nothing but the fold of an Investigation's Events (ADR-0001).
// `apply` is the only writer; everything else derives.
import type {
  BeatShown, Disposition, EventPayload, Id, Lock, Observation, PersonOrPlayer, Placement, Story,
} from '../schema/index.js';
import { boundariesCrossed, periodOf } from './time.js';

export interface ObjectState {
  placement: Placement;
  hidden: boolean;
  container?: { state: 'open' | 'closed' | 'locked'; lock?: Lock };
}

export interface PersonState {
  /** undefined = follow the schedule; null = offstage; an id = pinned there until the act changes. */
  override: Id | null | undefined;
  disposition: Disposition;
  introduced: boolean;
}

export interface TranscriptLine { speaker: 'player' | 'person'; text: string }

export interface State {
  story: Id;
  seed: number;
  turn: number;
  act: number;
  location: Id;
  /** Absolute minutes: the act's startClockMinutes plus elapsed; may exceed 1439 across midnight. */
  clock: number;
  /** Total period boundaries crossed since the Investigation began (scheduled grants mature on it). */
  boundaries: number;
  flags: Record<string, true>;
  objects: Record<Id, ObjectState>;
  /** Overrides of authored exit locks, keyed "location/exit". null = unlocked. */
  exitLocks: Record<string, Lock | null>;
  persons: Record<Id, PersonState>;
  knows: Record<PersonOrPlayer, Record<Id, true>>;
  /** `contrary`: subjects the player answered wrongly to them (ADR-0005 §11): they heard the player's claim, not the Fact. */
  ledger: Record<Id, { told: Id[]; heard: Id[]; contrary?: Id[] }>;
  transcript: Record<Id, TranscriptLine[]>;
  clues: Id[];
  firedRules: Record<Id, number>;
  pendingGrants: Array<{ person: PersonOrPlayer; fact: Id; maturesAtBoundary: number }>;
  examined: Record<Id, true>;
  /** Everyone who has shared a location with the player: who a deduction may accuse. */
  met: Record<Id, true>;
  observations: Observation[];
  ended: Id | null;
  /** The text of the current turn, so Spoke can log the player's line. */
  turnText: string;
  /** Queued beats this turn, consumed by the narration context. Cleared on TurnReceived/TickResolved. */
  beats: Array<{ beats: string[]; as?: BeatShown }>;
  /** The authored notices so far (a bell, a knock), with the turn each was shown on. */
  lately: Array<{ turn: number; text: string }>;
  /** Who this turn involved (Spoke, Shown, Given, FactDisclosed): only they hear its prose. Cleared like `beats`. */
  involved: Id[];
}

export function initialState(story: Story, seed: number): State {
  const act = story.acts.find(a => a.id === story.opening.act)!;
  const s: State = {
    story: story.id,
    seed,
    turn: 0,
    act: act.id,
    location: story.opening.location,
    clock: act.startClockMinutes,
    boundaries: 0,
    flags: {},
    objects: Object.fromEntries(story.objects.map(o => [o.id, {
      placement: o.placement,
      hidden: o.hidden ?? false,
      ...(o.container ? { container: { state: o.container.state, lock: o.container.lock } } : {}),
    }])),
    exitLocks: {},
    persons: Object.fromEntries(story.persons.map(p => [p.id, {
      override: undefined,
      disposition: p.disposition,
      introduced: !p.alias,
    }])),
    knows: {
      player: Object.fromEntries(story.facts.filter(f => f.knownBy.includes('player')).map(f => [f.id, true as const])),
      ...Object.fromEntries(story.persons.map(p => [p.id, Object.fromEntries(
        story.facts.filter(f => f.knownBy.includes(p.id)).map(f => [f.id, true as const]),
      )])),
    },
    ledger: {},
    transcript: {},
    clues: [],
    firedRules: {},
    pendingGrants: [],
    examined: {},
    met: {},
    observations: [],
    ended: null,
    turnText: '',
    beats: [],
    lately: [],
    involved: [],
  };
  return withMet(story, s);
}

/** Presence can change only on these Events; each one records whoever is with the player now as met. */
function withMet(story: Story, s: State): State {
  const fresh = personsPresent(story, s).filter(id => !s.met[id]);
  return fresh.length ? { ...s, met: { ...s.met, ...Object.fromEntries(fresh.map(id => [id, true as const])) } } : s;
}

const TRANSCRIPT_WINDOW = 12;

/** The reducer. Pure: returns a new State and never mutates the argument. */
export function apply(story: Story, s: State, e: EventPayload): State {
  switch (e.kind) {
    case 'InvestigationStarted': return initialState(story, e.seed);
    case 'TurnReceived': return { ...s, turn: s.turn + 1, turnText: e.text, beats: [], involved: [] };
    case 'TickResolved': return { ...s, turn: s.turn + 1, turnText: '', beats: [], involved: [] };
    case 'IntentSelected': case 'IntentRejected': case 'FlavourRequested':
    case 'Looked': case 'InventoryChecked': case 'MoveBlocked': case 'OpenBlocked':
    case 'Used': case 'Combined': case 'Deduced': case 'CuePlayed':
      return s;
    case 'Shown': return involve(s, e.person);
    case 'RuleFired': return { ...s, firedRules: { ...s.firedRules, [e.rule]: (s.firedRules[e.rule] ?? 0) + 1 } };
    case 'Moved': return withMet(story, { ...s, location: e.to });
    case 'Examined': return { ...s, examined: { ...s.examined, [e.object]: true } };
    case 'Read': {
      // A 'document' introduction names the person once their document is read.
      const persons = { ...s.persons };
      for (const p of story.persons) {
        if (p.introduction?.kind === 'document' && p.introduction.object === e.object && !persons[p.id].introduced) {
          persons[p.id] = { ...persons[p.id], introduced: true };
        }
      }
      return { ...s, persons, examined: { ...s.examined, [e.object]: true } };
    }
    case 'Taken': return place(s, e.object, { kind: 'inventory' });
    case 'Dropped': return place(s, e.object, { kind: 'location', location: s.location });
    case 'Given': return involve(place(s, e.object, { kind: 'person', person: e.person }), e.person);
    case 'Opened': return container(s, e.object, 'open');
    case 'Closed': return container(s, e.object, 'closed');
    case 'ObjectPlaced': {
      const cur = s.objects[e.object];
      return { ...s, objects: { ...s.objects, [e.object]: { ...cur, placement: e.placement, hidden: e.hidden ?? cur.hidden } } };
    }
    case 'ExitLockChanged': return { ...s, exitLocks: { ...s.exitLocks, [`${e.location}/${e.exit}`]: e.lock } };
    case 'PersonMoved': return withMet(story, { ...s, persons: { ...s.persons, [e.person]: { ...s.persons[e.person], override: e.location } } });
    case 'DispositionChanged': return { ...s, persons: { ...s.persons, [e.person]: { ...s.persons[e.person], disposition: e.disposition } } };
    case 'Spoke': {
      const p = story.persons.find(x => x.id === e.person);
      const introduced = s.persons[e.person].introduced || p?.introduction?.kind === 'self';
      return involve({ ...s, persons: { ...s.persons, [e.person]: { ...s.persons[e.person], introduced } } }, e.person);
    }
    case 'FactDisclosed': {
      const knows = learn(s.knows, e.to, e.fact);
      const person = e.from === 'player' ? e.to : e.from;
      s = involve(involve(s, e.from), e.to);
      if (person === 'player') return { ...s, knows };
      const entry = s.ledger[person] ?? { told: [], heard: [] };
      const add = (list: Id[] = []) => (list.includes(e.fact) ? list : [...list, e.fact]);
      const next = e.from !== 'player' ? { ...entry, told: add(entry.told) }
        : e.agrees === false ? { ...entry, contrary: add(entry.contrary) }
        : { ...entry, heard: add(entry.heard) };
      return { ...s, knows, ledger: { ...s.ledger, [person]: next } };
    }
    case 'FactLearned': return { ...s, knows: learn(s.knows, e.person, e.fact) };
    case 'GrantScheduled': return { ...s, pendingGrants: [...s.pendingGrants, { person: e.person, fact: e.fact, maturesAtBoundary: e.maturesAtBoundary }] };
    case 'ClueDiscovered': return s.clues.includes(e.clue) ? s : { ...s, clues: [...s.clues, e.clue] };
    case 'FlagSet': return { ...s, flags: { ...s.flags, [e.flag]: true } };
    case 'ClockAdvanced': {
      const clock = s.clock + e.minutes;
      const boundaries = s.boundaries + boundariesCrossed(story, s.clock, clock);
      // Matured grants are emitted as FactLearned by the engine; here they only leave the queue.
      return withMet(story, { ...s, clock, boundaries, pendingGrants: s.pendingGrants.filter(g => g.maturesAtBoundary > boundaries) });
    }
    case 'ActEntered': {
      const act = story.acts.find(a => a.id === e.act)!;
      const persons = Object.fromEntries(Object.entries(s.persons).map(([id, p]) => [id, { ...p, override: undefined }]));
      // An act boundary is time enough for every rumour in flight: the engine emits their
      // FactLearned right after this Event, so here they only leave the queue (ADR-0005).
      return withMet(story, { ...s, act: act.id, location: act.anchorLocation, clock: act.startClockMinutes, persons, pendingGrants: [] });
    }
    case 'BeatQueued': return {
      ...s, beats: [...s.beats, { beats: e.beats, ...(e.as ? { as: e.as } : {}) }],
      ...(e.as === 'notice' ? { lately: [...s.lately, ...e.beats.map(text => ({ turn: s.turn, text }))] } : {}),
    };
    case 'Narrated': {
      // A turn its shown lines carried: what was heard is the scene. A quiet Tick's closing row: nothing was said.
      const text = e.text.trim() ? e.text : s.beats.flatMap(b => (b.as === 'scene' ? b.beats : [])).join('\n\n');
      if (!text) return s;
      const transcript = { ...s.transcript };
      for (const id of s.involved) {
        transcript[id] = [...(transcript[id] ?? []), { speaker: 'person' as const, text }].slice(-TRANSCRIPT_WINDOW);
      }
      return { ...s, transcript };
    }
    case 'HintShown': return s;
    case 'ObservationRecorded': {
      const rest = s.observations.filter(o => o.key !== e.observation.key);
      return { ...s, observations: [...rest, e.observation] };
    }
    case 'GameEnded': return { ...s, ended: e.ending };
  }
}

/** The turn involves this person: they get the player's line once (a Tick has none) and will hear the prose. */
function involve(s: State, who: PersonOrPlayer): State {
  if (who === 'player' || s.involved.includes(who)) return s;
  const heard = s.turnText ? [...(s.transcript[who] ?? []), { speaker: 'player' as const, text: s.turnText }].slice(-TRANSCRIPT_WINDOW) : s.transcript[who];
  return { ...s, involved: [...s.involved, who], transcript: heard ? { ...s.transcript, [who]: heard } : s.transcript };
}
function place(s: State, object: Id, placement: Placement): State {
  return { ...s, objects: { ...s.objects, [object]: { ...s.objects[object], placement, hidden: false } } };
}
function container(s: State, object: Id, state: 'open' | 'closed'): State {
  const cur = s.objects[object];
  if (!cur.container) return s;
  return { ...s, objects: { ...s.objects, [object]: { ...cur, container: { ...cur.container, state } } } };
}
function learn(knows: State['knows'], who: PersonOrPlayer, fact: Id): State['knows'] {
  return { ...knows, [who]: { ...(knows[who] ?? {}), [fact]: true } };
}

/** Fold a whole log. Replay is this and nothing else. */
export function replay(story: Story, events: EventPayload[], seed = 0): State {
  return events.reduce((s, e) => apply(story, s, e), initialState(story, seed));
}

// ── Derived views used by the engine and the projections ─────────────────────

export function currentPeriod(story: Story, s: State): Id { return periodOf(story, s.clock); }

export function currentAct(story: Story, s: State) { return story.acts.find(a => a.id === s.act)!; }

/** Where a person is now: the override if any, else the schedule for this act and period. */
export function personLocation(story: Story, s: State, personId: Id, depth = 0): Id | null {
  const ps = s.persons[personId];
  if (!ps || depth > story.persons.length) return null;
  if (ps.override !== undefined) return ps.override;
  const person = story.persons.find(p => p.id === personId)!;
  const entry = person.schedule[String(s.act)];
  if (!entry) return null;
  const place = entry.byPeriod?.[currentPeriod(story, s)] ?? entry.default;
  switch (place.kind) {
    case 'at': return place.location;
    case 'offstage': return null;
    case 'follows': return place.person === 'player' ? s.location : personLocation(story, s, place.person, depth + 1);
  }
}

export function personsPresent(story: Story, s: State): Id[] {
  return story.persons.filter(p => personLocation(story, s, p.id) === s.location).map(p => p.id);
}

/** The lock currently on an exit: the override if any, else the authored one. */
export function exitLock(story: Story, s: State, location: Id, exitId: Id): Lock | null {
  const key = `${location}/${exitId}`;
  if (key in s.exitLocks) return s.exitLocks[key];
  return story.locations.find(l => l.id === location)?.exits.find(x => x.id === exitId)?.lock ?? null;
}

/** A lock yields to a set flag or a carried key. */
export function lockOpen(s: State, lock: Lock | null): boolean {
  if (!lock) return true;
  if (lock.kind === 'flag') return s.flags[lock.flag] === true;
  return s.objects[lock.object]?.placement.kind === 'inventory';
}

export function inventory(s: State): Id[] {
  return Object.entries(s.objects).filter(([, o]) => o.placement.kind === 'inventory').map(([id]) => id);
}

/**
 * Objects the player can target here: not hidden, lying in this location, or
 * inside an open container that is itself visible here. Carried Items are
 * reported separately by `inventory`.
 */
export function visibleObjects(s: State, location: Id): Id[] {
  const here = new Set<Id>();
  for (const [id, o] of Object.entries(s.objects)) {
    if (!o.hidden && o.placement.kind === 'location' && o.placement.location === location) here.add(id);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, o] of Object.entries(s.objects)) {
      if (here.has(id) || o.hidden || o.placement.kind !== 'container') continue;
      const c = s.objects[o.placement.container];
      if (here.has(o.placement.container) && c.container?.state === 'open') { here.add(id); grew = true; }
    }
  }
  return [...here];
}

/** Whether a person may say a Fact now: they know it and the act allows it. */
export function canTell(story: Story, s: State, personId: Id, factId: Id): boolean {
  const f = story.facts.find(x => x.id === factId);
  return !!f && s.knows[personId]?.[factId] === true && f.visibleFromAct <= s.act;
}
