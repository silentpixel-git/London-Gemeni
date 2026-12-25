// What each of the AI's jobs is given. The engine builds all of it from the fold, so whatever has been established
// or read is in front of whoever writes next: that is the game's memory.
import { PLAYER, type Proposal, type Scene, type WorldStory } from './schema.js';
import { whereIs, worn, yetToCome, type Asked } from './accept.js';
import { asking, known, openTruths, overlooked, sceneText, truthOf, type World } from './state.js';

const RECENT = 6;
const FACTS = 60;

const hour = (story: WorldStory, clock: number) => {
  const m = clock % 1440, h = Math.floor(m / 60) % 12 || 12, q = Math.round((m % 60) / 15);
  const period = [...story.periods].reverse().find(p => m >= p.startMinutes)?.name ?? story.periods[story.periods.length - 1].name;
  return `${period}, ${['about', 'a quarter past', 'half past', 'a quarter to', 'about'][q]} ${q >= 3 ? h % 12 + 1 : h}`;
};

const cast = (story: WorldStory, w: World) => Object.values(w.people).filter(known);
const labelled = (w: World, facts: World['facts']) => facts.slice(-FACTS).map(f => ({ about: w.people[f.subject]?.name ?? w.things[f.subject]?.name ?? f.subject, text: f.text }));
/** All that holds: the facts, and what a set scene said once the passage it came in is no longer among the recent ones. */
const established = (story: WorldStory, w: World) => [
  ...story.scenes.filter(s => s.lines?.length && w.flags[s.id] <= w.turn - RECENT).map(s => ({ about: 'read earlier', text: sceneText(s) })),
  ...labelled(w, w.facts),
];
const recent = (w: World) => w.told.slice(-RECENT).map(t => ({ ...(t.line ? { line: t.line } : {}), text: t.text, ...(t.wrong ? { wrongInThisPassage: t.wrong } : {}) }));
/** What a scene says, for whoever must not get ahead of it. */
const coming = (s?: Scene) => (s ? [...(s.must ?? []), ...(s.lines?.length ? [sceneText(s)] : [])] : []);

/** The passage is written from this too, so it holds the narrator's voice. */
export function tellInput(story: WorldStory, w: World, asked: Asked, refused: string[]) {
  const later = yetToCome(w, asked.line);
  const open = openTruths(story, w), answerable = asking(story, w);
  return {
    voice: story.narrator.voice, setting: story.setting, play: story.play, time: hour(story, w.clock),
    player: { id: PLAYER, name: story.narrator.name, place: w.place, where: w.where },
    places: story.places.map(p => ({ id: p.id, about: p.about, ...(p.id === w.place ? { overlooks: p.overlooks ?? [] } : {}) })),
    people: cast(story, w).map(p => {
      const t = truthOf(story, p.id);
      return {
        id: p.id, name: p.name, place: p.place, where: p.where, look: p.look, manner: p.manner, wants: p.wants,
        ...(p.made ? { truth: p.truth, read: p.read ?? (p.tries ? 'tried' : 'not yet') } : {}),
        ...(t && answerable.includes(t) ? { puzzle: { truth: t.id, question: t.question, ...(t.to ? { answeredTo: t.to } : {}), signs: t.signs.map(g => ({ ...g, seen: w.flags[g.id] !== undefined })) } }
          : t && open.includes(t) ? { neverTold: 'If the player asks or guesses what this person is, whoever is with them has something more pressing on their mind and puts it off to another evening in a few words of their own: no yes, no no, nothing more about that person, and no talk of its being too late or never known.' } : {}),
      };
    }),
    things: Object.values(w.things).map(t => ({ id: t.id, name: t.name, at: t.at, about: t.about, ...(t.item ? { item: true } : {}) })),
    established: established(story, w), recent: recent(w),
    ...(asked.due?.reads ? { readSomeoneNewAloud: asked.due.must ?? [] } : asked.due ? { comesAtTheEndOfThisTurn: coming(asked.due) } : {}),
    ...(asked.due?.brief ? { brief: true } : {}),
    somethingMustHappen: asked.press && !asked.due,
    leaveAlone: worn(story, w, asked.line),
    ...(later.length ? { mayYetTurnUp: later } : {}),
    ...(asked.lot ? { anyoneNew: asked.lot } : {}),
    line: asked.line ?? '(nothing: the player lets a little time pass)',
    ...(refused.length ? { yourLastTryWasRefused: refused } : {}),
  };
}

/** `w`: the world after the turn's doings, before its scenes. `must`: a verdict or a scene's own demands. */
export function writeInput(story: WorldStory, before: World, w: World, line: string | null, did: Proposal, must: string[], scenes: Scene[]) {
  const sight = new Set([w.place, ...overlooked(story, w)]);
  const next = scenes.map(sceneText).filter(Boolean).join('\n\n'), later = yetToCome(before, line);
  const about = new Set([...did.about.map(a => a.id), ...did.newPeople.map(p => p.id), ...did.moved.map(m => m.id)]);
  return {
    voice: story.narrator.voice, narrator: story.narrator.name, setting: story.setting, time: hour(story, w.clock),
    people: cast(story, w).filter(p => p.place === w.place || about.has(p.id))
      .map(p => ({ id: p.id, name: p.name, where: sight.has(p.place) ? p.where : 'not here', look: p.look, manner: p.manner })),
    things: Object.values(w.things).filter(t => sight.has(t.at) || t.at === PLAYER || w.people[t.at]).map(t => {
      const was = before.things[t.id]?.at;
      return `${t.name}: ${was && was !== t.at ? `${whereIs(story, w, was)} when this passage begins, ` : ''}${whereIs(story, w, t.at)}${was && was !== t.at ? ' when it ends' : ''}`;
    }),
    established: established(story, w), recent: recent(before),
    line: line ?? '(the player lets a little time pass)',
    outcome: did.outcome, ...(did.happens ? { alsoHappens: did.happens } : {}),
    ...(later.length ? { mayYetTurnUp: later } : {}),
    ...(must.length ? { must } : {}),
    ...(next ? { readStraightAfter: next } : {}),
    ...(scenes.some(s => s.brief) ? { brief: true } : {}),
    leaveAlone: worn(story, before, line),
  };
}
export type WriteInput = ReturnType<typeof writeInput>;

/**
 * The editor alone is told the authored signs the player has not noticed, so that nothing made up in passing can
 * overrule one. The writer is not: it would tell them.
 */
export function checkInput(story: WorldStory, w: World, given: WriteInput, passage: string) {
  const { voice: _v, leaveAlone: _l, narrator, ...rest } = given;
  const fixed = story.truths.filter(t => known(w.people[t.person]))
    .flatMap(t => t.signs.map(g => ({ about: w.people[t.person].name, text: g.text, noticed: w.flags[g.id] !== undefined })));
  return { player: narrator, ...rest, fixed, passage };
}
