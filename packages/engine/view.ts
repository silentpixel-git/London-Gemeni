// The player's screen as projections of the log (types: packages/schema/view.ts).
// Server side only: these read the Story so the client never has to.
//
// feedOf groups the log by its closing rows: a turn's group runs to its
// Narrated (Observations follow it and belong to the same turn). Groups not
// yet closed are left out, as is a Narrated with no text (a quiet Tick, or a turn its shown lines carry).
// A group's prose carries the location heading on an arrival (opening, Moved,
// Looked, or an act that put the player somewhere new) and the act heading
// whenever an act begins. Beats shown word for word follow the prose, in log
// order, a world event with the clock it happened at; they stand even when the
// prose is empty (a quiet Tick that only rang a bell). Notices close the turn:
// what happened, one short line each, read off the same Events (noticesOf).
// A HintShown is a block of its own, outside any turn.
import type { BeatShown, Diary, EventPayload, FeedItem, Id, PlayerView, Story } from '../schema/index.js';
import { withThe } from './projections.js';
import { apply, currentAct, currentPeriod, exitLock, initialState, inventory, lockOpen, personsPresent, visibleObjects, type State } from './state.js';

export function feedOf(story: Story, events: EventPayload[]): FeedItem[] {
  const feed: FeedItem[] = [];
  let s = initialState(story, 0);
  let group: EventPayload[] = [];
  let groupFrom = s.location;
  let shown: Array<{ as: BeatShown; text: string; at?: number }> = [];
  let notices: Array<{ text: string; presence?: true }> = [];
  /** The clock as each Rule fired: a clock Rule fires once the clock has run past its time, before its own Effects. */
  const firedAt: Record<Id, number> = {};
  for (const e of events) {
    if (group.length === 0) groupFrom = s.location;
    const before = s;
    s = apply(story, s, e);
    notices.push(...noticesOf(story, before, s, e));
    if (e.kind === 'ObservationRecorded') continue;
    if (e.kind === 'HintShown') {
      const h = story.hints.find(x => x.id === e.hint);
      if (h) feed.push({ kind: 'hint', text: h.text });
      continue;
    }
    if (e.kind === 'RuleFired') firedAt[e.rule] = s.clock;
    if (e.kind === 'BeatQueued' && e.as && e.as !== 'notice') {
      // A clock Rule's event happened at its authored time, which the clock had passed when it fired (a Tick is
      // shorter than a day). Anything else is stamped with the turn's closing clock, the time its heading shows.
      const t = story.rules.find(r => r.id === e.rule)?.trigger;
      const fired = firedAt[e.rule];
      const at = t?.kind === 'clock' && fired !== undefined ? fired - (((fired - t.atMinutes) % 1440) + 1440) % 1440 : undefined;
      shown.push({ as: e.as, text: e.beats.join('\n\n'), ...(at !== undefined ? { at } : {}) });
    }
    if (e.kind !== 'Narrated') { group.push(e); continue; }
    const has = (k: EventPayload['kind']) => group.some(g => g.kind === k);
    const said = group.find(g => g.kind === 'TurnReceived');
    if (said?.kind === 'TurnReceived') feed.push({ kind: 'player', text: said.text });
    if (e.text.trim()) {
      const act = currentAct(story, s);
      const entry = has('InvestigationStarted') || has('ActEntered');
      // An act that begins where the player already stands is a new chapter, not an arrival.
      const scene = has('InvestigationStarted') || has('Moved') || has('Looked') || (has('ActEntered') && s.location !== groupFrom);
      const marks = marksIn(story, s, e.text);
      feed.push({
        kind: 'prose',
        text: e.text,
        ...(scene ? { location: story.locations.find(l => l.id === s.location)!.name, clock: s.clock } : {}),
        ...(entry ? { act: { id: act.id, name: act.name, dateLabel: act.dateLabel } } : {}),
        ...(scene ? { here: { persons: personsPresent(story, s).map(id => personLabel(story, s, id)), objects: listedObjects(story, s).map(id => objectOf(story, id).name) } } : {}),
        ...(marks.length ? { marks } : {}),
      });
    }
    // Shown with nothing else (a quiet Tick's bell): a moment of its own, not a coda to prose.
    const alone = !said && !e.text.trim();
    feed.push(...shown.map((x): FeedItem => {
      const lone = alone ? { alone: true as const } : {};
      if (x.as === 'scene') {
        const marks = marksIn(story, s, x.text);
        return { kind: 'prose', text: x.text, shown: true, ...lone, ...(marks.length ? { marks } : {}) };
      }
      return x.as === 'world' ? { kind: 'world', text: x.text, clock: x.at ?? s.clock, ...lone } : { kind: 'thought', text: x.text, ...lone };
    }));
    shown = [];
    // Where the player has only just arrived, the scene says who is here.
    const arrived = has('InvestigationStarted') || has('Moved') || has('ActEntered');
    // And an ending has the last word: nobody is announced after it.
    const unannounced = arrived || has('GameEnded');
    feed.push(...notices.filter(n => !(unannounced && n.presence)).map((n): FeedItem => ({ kind: 'notice', text: n.text, ...(alone ? { alone: true } : {}) })));
    notices = [];
    const ended = group.find(g => g.kind === 'GameEnded');
    if (ended?.kind === 'GameEnded') feed.push({ kind: 'ending', name: story.endings.find(x => x.id === ended.ending)!.name });
    group = [];
  }
  return feed;
}

/** What an Event says happened, where the player can tell: something taken, someone come or gone, a lock opened here. */
function noticesOf(story: Story, before: State, after: State, e: EventPayload): Array<{ text: string; presence?: true }> {
  const lead = (words: string, rest: string) => ({ text: `**${words.charAt(0).toUpperCase()}${words.slice(1)}** ${rest}` });
  switch (e.kind) {
    case 'BeatQueued': return e.as === 'notice' ? e.beats.map(text => ({ text })) : [];
    // A Rule may put it in hand (giveItem), and may give what is already there.
    case 'Taken': case 'ObjectPlaced': {
      const held = (s: State) => s.objects[e.object].placement.kind === 'inventory';
      return held(after) && !held(before) ? [lead('You picked up:', objectOf(story, e.object).name)] : [];
    }
    case 'Opened': return before.objects[e.object].container?.state === 'locked' ? [lead(withThe(objectOf(story, e.object).name), 'is now open.')] : [];
    // Not on taking a key: that would say which lock it fits.
    case 'FlagSet': case 'ExitLockChanged': {
      const here = story.locations.find(l => l.id === after.location)!;
      const open = (s: State, exit: Id) => lockOpen(s, exitLock(story, s, here.id, exit));
      return here.exits.filter(x => !open(before, x.id) && open(after, x.id))
        .map(x => lead(`the way to ${story.locations.find(l => l.id === x.to)!.name.replace(/^The /, 'the ')}`, 'is now open.'));
    }
    case 'PersonMoved': case 'ClockAdvanced': {
      const was = personsPresent(story, before), is = personsPresent(story, after);
      const say = (id: Id, what: string) => ({ ...lead(personLabel(story, after, id), what), presence: true as const });
      return [...is.filter(id => !was.includes(id)).map(id => say(id, 'arrives.')), ...was.filter(id => !is.includes(id)).map(id => say(id, 'leaves.'))];
    }
    default: return [];
  }
}

const objectOf = (story: Story, id: Id) => story.objects.find(o => o.id === id)!;
const personLabel = (story: Story, s: State, id: Id) => {
  const p = story.persons.find(x => x.id === id)!;
  return s.persons[id].introduced ? p.name : p.alias ?? p.name;
};
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The Objects here the player is shown as worth their attention: scenery can be examined but is not listed. */
function listedObjects(story: Story, s: State): Id[] {
  return visibleObjects(s, s.location).filter(id => !objectOf(story, id).scenery);
}

/**
 * Where the prose names an Object the player could examine then (listed here, or carried): its first mention, by its name
 * (with or without a leading article) or an alias of two words or more after its article, the longer words where two start together,
 * never overlapping. A one-word alias is a parser word ("can", "log", "match") and too often means something else.
 */
function marksIn(story: Story, s: State, text: string): Array<{ phrase: string; name: string }> {
  const found = [...listedObjects(story, s), ...inventory(s)].flatMap(id => {
    const o = objectOf(story, id);
    const words = new Set([o.name, o.name.replace(/^(the|a|an)\s+/i, ''), ...(o.aliases ?? []).filter(a => /\s/.test(a.trim().replace(/^(the|a|an)\s+/i, '')))]);
    return [...words].flatMap(w => [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}])`, 'giu'))]
      .map(m => ({ id, name: o.name, phrase: m[0], at: m.index!, end: m.index! + m[0].length })));
  }).sort((a, b) => a.at - b.at || b.phrase.length - a.phrase.length);
  const done = new Set<Id>();
  const marks: typeof found = [];
  for (const m of found) {
    if (done.has(m.id) || marks.some(x => m.at < x.end && m.end > x.at)) continue;
    marks.push(m); done.add(m.id);
  }
  return marks.map(({ phrase, name }) => ({ phrase, name }));
}

export function playerView(story: Story, events: EventPayload[]): PlayerView {
  const diary: Diary = { acts: [], clues: [], persons: [], documents: [] };
  // What the player has tried, for the client's "Try" chips: Objects examined, read or used (or used on),
  // people spoken to (per location, as "person@location"), locations visited.
  const examined = new Set<Id>();
  const spoken = new Set<string>();
  const visited = new Set<Id>();
  let s = initialState(story, 0);
  const enterAct = (st: State) => {
    const a = currentAct(story, st);
    if (!diary.acts.some(x => x.id === a.id)) diary.acts.push({ id: a.id, name: a.name, dateLabel: a.dateLabel });
  };
  for (const e of events) {
    s = apply(story, s, e);
    if (e.kind === 'InvestigationStarted' || e.kind === 'ActEntered' || e.kind === 'Moved') visited.add(s.location);
    if (e.kind === 'Examined' || e.kind === 'Read') examined.add(e.object);
    if (e.kind === 'Used') { examined.add(e.object); if (e.on) examined.add(e.on); }
    if (e.kind === 'Combined') e.items.forEach(i => examined.add(i));
    if (e.kind === 'Spoke') spoken.add(`${e.person}@${s.location}`);
    if (e.kind === 'InvestigationStarted' || e.kind === 'ActEntered') enterAct(s);
    else if (e.kind === 'ClueDiscovered' && !diary.clues.some(c => c.id === e.clue)) {
      const c = story.clues.find(x => x.id === e.clue)!;
      diary.clues.push({ id: c.id, name: c.name, summary: c.summary, act: s.act, clock: s.clock });
    } else if (e.kind === 'Read' && !diary.documents.some(d => d.id === e.object)) {
      const o = story.objects.find(x => x.id === e.object)!;
      if (o.document) diary.documents.push({ id: o.id, name: o.name, text: o.document });
    }
  }

  const label = (id: Id) => {
    const p = story.persons.find(x => x.id === id)!;
    return s.persons[id].introduced ? p.name : p.alias ?? p.name;
  };
  // What each person told the player, as they said it: their voice for the Fact, else its statement.
  const said = (person: Id, factId: Id) => {
    const f = story.facts.find(x => x.id === factId)!;
    const voice = f.voices?.[person];
    return voice ? { text: voice, quoted: true as const } : { text: f.statement };
  };
  // The people met are exactly the suspects a deduction may name (state.met, ADR-0005).
  diary.persons = Object.keys(s.met).map(id => ({ id, name: label(id), told: (s.ledger[id]?.told ?? []).map(f => said(id, f)) }));

  const objName = (id: Id) => story.objects.find(o => o.id === id)!.name;
  const loc = story.locations.find(l => l.id === s.location)!;
  const act = currentAct(story, s);
  const period = currentPeriod(story, s);
  const ending = s.ended ? story.endings.find(x => x.id === s.ended)! : null;
  return {
    storyTitle: story.title,
    narrator: story.narrator?.name ?? null,
    act: { id: act.id, name: act.name, dateLabel: act.dateLabel },
    clock: s.clock,
    period: { id: period, name: story.periods.find(p => p.id === period)!.name },
    weather: { id: act.weather, name: story.weathers.find(w => w.id === act.weather)?.name ?? act.weather },
    location: { id: loc.id, name: loc.name },
    inventory: inventory(s).map(id => ({ id, name: objName(id) })),
    persons: personsPresent(story, s).map(id => ({ id, name: label(id), ...(spoken.has(`${id}@${s.location}`) ? { spokenTo: true as const } : {}) })),
    objects: listedObjects(story, s).map(id => {
      const o = s.objects[id];
      return {
        id,
        name: objName(id),
        ...(o.container && o.container.state !== 'open' ? { closed: true as const } : {}),
        ...(o.placement.kind === 'container' ? { inside: o.placement.container } : {}),
        ...(examined.has(id) ? { examined: true as const } : {}),
      };
    }),
    exits: loc.exits.map(x => ({ id: x.id, name: x.names[0], to: story.locations.find(l => l.id === x.to)!.name, ...(visited.has(x.to) ? { visited: true as const } : {}) })),
    ended: ending ? { id: ending.id, name: ending.name } : null,
    // Whether the Story offers hints at all, not whether one holds now: a button that came and went with the
    // conditions would tell the player that something unseen had changed. Each act has a hint that always holds (qa:story).
    hint: !ending && story.hints.length > 0,
    ambience: {
      bed: act.ambience?.[loc.id] ?? loc.ambience ?? null,
      weather: story.weathers.find(w => w.id === act.weather)?.ambience ?? null,
    },
    diary,
  };
}
