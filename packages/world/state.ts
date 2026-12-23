// A world is the fold of its Events (ADR-0001). Pure: no I/O, no AI, no clock but the world's own.
import type { Id } from '../schema/common.js';
import { PLAYER, type Fact, type Scene, type Truth, type When, type WorldEvent, type WorldStory, type WorldTurned } from './schema.js';

export interface Body {
  id: Id; name: string; place: Id; where: string; look: string[]; manner: string[]; wants: string;
  /** Brought in by play, with a truth of their own that the player may read. */
  made: boolean;
  truth?: string;
  stays: boolean;
  from?: Id;
  /** The turn the player first met or noticed them; undefined before. */
  met?: number;
  /** Turns on which the player has tried to read them or asked for a reading. */
  tries: number;
  read?: 'right' | 'partly' | 'wrong' | 'told';
}
export interface Held { id: Id; name: string; at: Id; about: string; item: boolean; made: boolean }

export interface World {
  turn: number;
  clock: number;
  place: Id;
  where: string;
  people: Record<Id, Body>;
  things: Record<Id, Held>;
  facts: Array<Fact & { turn: number }>;
  /** Flag → the turn that set it. */
  flags: Record<Id, number>;
  /** Everything read so far, a turn at a time, oldest first. */
  told: Array<{ line: string | null; text: string }>;
  quiet: number;
  /** People and things the player has turned to. */
  touched: Record<Id, true>;
  hints: Record<Id, true>;
  ended: Scene['ending'] | null;
}

export function initialWorld(story: WorldStory): World {
  return {
    turn: 0, clock: story.act.startClockMinutes, place: story.start.place, where: story.start.where,
    people: Object.fromEntries(story.people.map(p => [p.id, {
      id: p.id, name: p.name, place: p.place, where: p.where, look: p.look, manner: p.manner, wants: p.wants,
      made: false, stays: p.stays ?? false, from: p.from, tries: 0, ...(p.place === story.start.place && !p.from ? { met: 0 } : {}),
    }])),
    things: Object.fromEntries(story.things.map(t => [t.id, { id: t.id, name: t.name, at: t.at, about: t.about, item: t.item ?? false, made: false }])),
    facts: [], flags: {}, told: [{ line: null, text: story.start.opening.join('\n\n') }], quiet: 0, touched: {}, hints: {}, ended: null,
  };
}

export const known = (w: World, p: Body): boolean => !p.from || w.flags[p.from] !== undefined;
export const truthOf = (story: WorldStory, person: Id): Truth | undefined => story.truths.find(t => t.person === person);
export const settled = (w: World, t: Truth): boolean => w.flags[`${t.id}_settled`] !== undefined;
/** Truths the player is still to answer, about people they know of. */
export const openTruths = (story: WorldStory, w: World): Truth[] => story.truths.filter(t => known(w, w.people[t.person]) && !settled(w, t));
export const overlooked = (story: WorldStory, w: World): Id[] => story.places.find(p => p.id === w.place)?.overlooks ?? [];
/** Within arm's reach: in the player's hands, in the room, or held by someone in it. */
export const reachable = (w: World, t: Held): boolean => t.at === PLAYER || t.at === w.place || w.people[t.at]?.place === w.place;

/** Whether `when` holds on `turn`. */
export function holds(w: World, when: When, turn: number): boolean {
  const at = (when.all ?? []).map(f => w.flags[f]);
  return at.every(t => t !== undefined && t + (when.wait ?? 0) <= turn)
    && !(when.none ?? []).some(f => w.flags[f] !== undefined)
    && (when.clock === undefined || w.clock >= when.clock);
}

/** The first scene due on `turn` that has not played, in authored order. An idle turn never plays an ending: the player must be there for it. */
export function dueScene(story: WorldStory, w: World, turn: number, idle: boolean): Scene | undefined {
  return w.ended ? undefined : story.scenes.find(s => w.flags[s.id] === undefined && holds(w, s.when, turn) && !(idle && s.ending));
}

export const sceneText = (s: Scene): string => (s.lines ?? []).map(l => l.text).join('\n\n');

export function fold(story: WorldStory, events: WorldEvent[]): World {
  return events.reduce((w, e) => apply(story, w, e), initialWorld(story));
}

export function apply(story: WorldStory, s: World, e: WorldEvent): World {
  switch (e.kind) {
    case 'WorldStarted': return initialWorld(story);
    case 'WorldHint': return { ...s, hints: { ...s.hints, [e.hint]: true } };
    case 'WorldTurned': {
      const played = e.scenes.map(id => story.scenes.find(x => x.id === id)!);
      let w = happen(story, s, e);
      for (const scene of played) w = play(w, scene, w.turn);
      const text = [e.passage, ...played.map(sceneText)].filter(Boolean).join('\n\n');
      return {
        ...w,
        facts: [...w.facts, ...e.learned.map(f => ({ ...f, turn: w.turn }))],
        told: [...w.told, { line: e.text, text }],
        quiet: e.did.happens || played.length ? 0 : s.quiet + 1,
      };
    }
  }
}

/** The turn's own doings, before any scene: what accept.ts passed, and a settled truth. */
export function happen(story: WorldStory, s: World, e: Pick<WorldTurned, 'did' | 'verdict'>): World {
  const turn = s.turn + 1, d = e.did;
  const people = { ...s.people }, things = { ...s.things }, flags = { ...s.flags }, touched = { ...s.touched };
  const facts = [...s.facts, ...d.facts.map(f => ({ ...f, turn }))];
  for (const a of d.about) if (people[a.id]) touched[a.id] = true;
  for (const p of d.newPeople) people[p.id] = { id: p.id, name: p.name, place: p.place, where: p.where, look: p.look, manner: [p.manner], wants: p.wants, truth: p.truth, made: true, stays: false, met: turn, tries: 0 };
  for (const t of d.newThings) things[t.id] = { id: t.id, name: t.name, at: t.at, about: t.about, item: true, made: true };
  let where = s.where;
  for (const m of d.moved) {
    if (m.id === PLAYER) where = m.where;
    else people[m.id] = { ...people[m.id], place: m.place, where: m.where };
  }
  for (const p of d.passed) { things[p.thing] = { ...things[p.thing], at: p.to }; touched[p.thing] = true; }
  // An item goes where its holder goes; someone who comes into view has been met.
  for (const p of Object.values(people)) if (p.met === undefined && (p.place === s.place || d.about.some(a => a.id === p.id)) && known(s, p)) people[p.id] = { ...p, met: turn };
  for (const id of d.signs) flags[id] ??= turn;
  for (const id of new Set([d.reading?.person, d.told])) if (id && people[id]) people[id] = { ...people[id], tries: people[id].tries + 1, read: d.reading?.person === id ? d.reading.verdict : people[id].read ?? 'told' };
  if (e.verdict) {
    const t = story.truths.find(x => x.id === e.verdict!.truth)!;
    flags[`${t.id}_settled`] = turn;
    if (e.verdict.right) flags[`${t.id}_right`] = turn;
    facts.push(...t.settles.map(text => ({ subject: t.person, text, turn })));
    touched[t.person] = true;
  }
  return { ...s, turn, clock: s.clock + d.minutes, people, things, flags, touched, facts, where };
}

/** A scene's doings: what it moves, who it makes known, whether it ends the story. */
export function play(w: World, scene: Scene, turn: number): World {
  const people = { ...w.people }, things = { ...w.things };
  for (const { id, at } of scene.puts ?? []) {
    if (things[id]) things[id] = { ...things[id], at };
    else if (people[id]) people[id] = { ...people[id], place: at, where: 'here', met: people[id].met ?? turn };
  }
  const flags = { ...w.flags, [scene.id]: turn };
  // Whoever this scene brings in is known, and noticed, from now on.
  for (const p of Object.values(people)) if (p.from === scene.id && p.met === undefined) people[p.id] = { ...p, met: turn };
  return { ...w, people, things, flags, ended: scene.ending ?? w.ended };
}

