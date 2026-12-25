// The player's screen as projections of a world's log (types: packages/schema/view.ts). Server side only: these read
// the Story, which holds the solution. Nothing here names a truth the player has not settled or been told.
import type { Id } from '../schema/common.js';
import type { FeedItem, PlayerView } from '../schema/view.js';
import { PLAYER, type Settled, type WorldEvent, type WorldStory } from './schema.js';
import { apply, initialWorld, known, overlooked, type World } from './state.js';

const upper = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const actOf = (story: WorldStory) => ({ id: story.act.id, name: story.act.name, dateLabel: story.act.dateLabel });
const here = (w: World) => Object.values(w.people).filter(p => p.place === w.place && known(p));
/** Whether the author means it to matter. Scenery does not, nor does whatever play brought in: listed like the rest, it would send the player after nothing. */
const matters = (story: WorldStory, id: Id) => story.people.some(p => p.id === id) || story.things.some(t => t.id === id && !t.scenery);
/** What is shown as worth a look: whoever has been noticed in a place this one looks on, and the things here. People first: they are the game. */
const around = (story: WorldStory, w: World) => [
  ...Object.values(w.people).filter(p => p.met !== undefined && known(p) && overlooked(story, w).includes(p.place)),
  ...Object.values(w.things).filter(t => t.at === w.place),
].filter(x => matters(story, x.id));
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The first place a passage names each thing or person worth turning to, or carried, never overlapping. */
function marksIn(story: WorldStory, w: World, text: string): Array<{ phrase: string; name: string }> {
  const found = [...around(story, w), ...Object.values(w.things).filter(t => t.at === PLAYER)].flatMap(x => {
    const bare = x.name.replace(/^(the|a|an)\s+/i, '');
    const m = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(bare)}(?![\\p{L}\\p{N}])`, 'iu').exec(text);
    return m ? [{ name: x.name, phrase: m[0], at: m.index, end: m.index + m[0].length }] : [];
  }).sort((a, b) => a.at - b.at || b.phrase.length - a.phrase.length);
  const marks: typeof found = [];
  for (const m of found) if (!marks.some(x => m.at < x.end && m.end > x.at)) marks.push(m);
  return marks.map(({ phrase, name }) => ({ phrase, name }));
}

export function worldFeed(story: WorldStory, events: WorldEvent[]): FeedItem[] {
  const feed: FeedItem[] = [];
  let w = initialWorld(story);
  for (const e of events) {
    const before = w;
    w = apply(story, w, e);
    if (e.kind === 'WorldStarted') {
      const text = story.start.opening.join('\n\n'), marks = marksIn(story, w, text);
      feed.push({
        kind: 'prose', text, location: story.places.find(p => p.id === w.place)!.name, clock: w.clock, act: actOf(story),
        here: { persons: here(w).map(p => p.name), objects: around(story, w).map(x => x.name) }, ...(marks.length ? { marks } : {}),
      });
    } else if (e.kind === 'WorldHint') {
      feed.push({ kind: 'hint', text: story.hints.find(h => h.id === e.hint)!.text });
    } else {
      if (e.text !== null) feed.push({ kind: 'player', text: e.text });
      const marks = marksIn(story, w, e.passage);
      if (e.passage) feed.push({ kind: 'prose', text: e.passage, ...(marks.length ? { marks } : {}) });
      const lines = e.scenes.flatMap(id => story.scenes.find(s => s.id === id)!.lines ?? []);
      // A run of scene lines is one passage.
      let run: string[] = [];
      const flush = () => { if (run.length) { const text = run.join('\n\n'), m = marksIn(story, w, text); feed.push({ kind: 'prose', text, shown: true, ...(m.length ? { marks: m } : {}) }); } run = []; };
      for (const l of lines) {
        if (l.as === 'scene') { run.push(l.text); continue; }
        flush();
        feed.push(l.as === 'world' ? { kind: 'world', text: l.text, clock: w.clock } : { kind: l.as, text: l.text });
      }
      flush();
      feed.push(...notices(before, w).map(text => ({ kind: 'notice' as const, text })));
      if (w.ended && !before.ended) feed.push({ kind: 'ending', name: w.ended.name });
    }
  }
  return feed;
}

function notices(before: World, after: World): string[] {
  if (after.ended) return [];
  const got = Object.values(after.things).filter(t => t.at === PLAYER && before.things[t.id]?.at !== PLAYER).map(t => `**You have:** ${t.name}`);
  const gave = Object.values(after.things).filter(t => t.at !== PLAYER && before.things[t.id]?.at === PLAYER).map(t => `**You no longer have:** ${t.name}`);
  const was = new Set(here(before).map(p => p.id)), is = new Set(here(after).map(p => p.id));
  const came = here(after).filter(p => !was.has(p.id)).map(p => `**${upper(p.name)}** arrives.`);
  const went = here(before).filter(p => !is.has(p.id)).map(p => `**${upper(p.name)}** leaves.`);
  return [...got, ...gave, ...came, ...went];
}

export function worldView(story: WorldStory, events: WorldEvent[]): PlayerView {
  const diary: PlayerView['diary'] = { acts: [actOf(story)], clues: [], persons: [], documents: [] };
  let w = initialWorld(story);
  for (const e of events) {
    w = apply(story, w, e);
    if (e.kind !== 'WorldTurned') continue;
    const note = (id: Id, name: string, summary: string) => diary.clues.push({ id, name, summary, act: story.act.id, clock: w.clock });
    for (const v of e.verdicts) { const t = story.truths.find(x => x.id === v.truth)!; note(t.id, t.diary.name, v.right ? t.diary.right : t.diary.wrong); }
    for (const id of e.scenes) { const s = story.scenes.find(x => x.id === id)!; if (s.diary) note(s.id, s.diary.name, s.diary.summary); }
  }
  // Everything the player has learned of the people they have met, in the order they learned it.
  diary.persons = Object.values(w.people).filter(p => p.met !== undefined && known(p))
    .map(p => ({ id: p.id, name: upper(p.name), told: w.facts.filter(f => f.subject === p.id).map(f => ({ text: f.text })) }))
    .filter(p => p.told.length > 0 || w.people[p.id].place === w.place);
  const place = story.places.find(p => p.id === w.place)!;
  const m = w.clock % 1440;
  const period = [...story.periods].reverse().find(p => m >= p.startMinutes) ?? story.periods[story.periods.length - 1];
  const touched = (id: Id) => (w.touched[id] ? { examined: true as const } : {});
  return {
    storyTitle: story.title, narrator: story.narrator.name, act: actOf(story), clock: w.clock,
    period: { id: period.id, name: period.name }, weather: { id: story.weather.id, name: story.weather.name },
    location: { id: place.id, name: place.name },
    inventory: Object.values(w.things).filter(t => t.at === PLAYER).map(t => ({ id: t.id, name: t.name })),
    persons: here(w).map(p => ({ id: p.id, name: p.name, ...(w.touched[p.id] ? { spokenTo: true as const } : {}) })),
    objects: around(story, w).map(x => ({ id: x.id, name: x.name, ...touched(x.id) })),
    exits: [], ended: w.ended ? { ...w.ended } : null, hint: !w.ended && story.hints.length > 0,
    ambience: { bed: place.ambience ?? null, weather: story.weather.ambience ?? null }, diary,
  };
}

/** Did this turn add to the diary's clues? */
export const noted = (story: WorldStory, e: WorldEvent | Settled): boolean =>
  e.kind === 'WorldTurned' && (e.verdicts.length > 0 || e.scenes.some(id => story.scenes.find(s => s.id === id)?.diary));

/** The sounds a turn makes. */
export function worldCues(story: WorldStory, e: WorldEvent | Settled): Id[] {
  if (e.kind !== 'WorldTurned') return [];
  const seen = story.truths.some(t => t.signs.some(g => g.needs && e.did.signs.includes(g.id)));
  return [
    ...(noted(story, e) ? ['clue-discovered'] : []), ...(e.did.passed.some(p => p.to === PLAYER) ? ['item-pickup'] : []), ...(seen ? ['glass-slide'] : []),
    ...e.scenes.flatMap(id => story.scenes.find(s => s.id === id)?.cues ?? []).map(c => c.replace(/_/g, '-')),
  ];
}
