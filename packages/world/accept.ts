// The engine's word on a proposed turn. A refusal is a plain sentence the AI is given to try again with; what is
// still wrong after that is cut out, so whatever comes back from here holds together.
import type { Id } from '../schema/common.js';
import { AWAY, PLAYER, type Fact, type Problem, type Proposal, type Scene, type WorldStory } from './schema.js';
import { known, openTruths, overlooked, reachable, type World } from './state.js';

export interface Asked {
  /** The player's line; null when they let time pass. */
  line: string | null;
  /** Something must happen of its own accord this turn. */
  press: boolean;
  /** The scene that plays this turn whatever the player does. */
  due?: Scene;
}

const MAX_NEW = 3;
const MAX_MINUTES = 20;

const STOP = new Set(('about above after again against all almost along also always among another any anything around away back been before behind being below best between beyond both but came can cannot come could did does done down each else enough even ever every everything few find first for from gave get give given goes going gone good had half has have having hear heard her here hers him himself his hold home how into its itself just keep kept knew know known last late least left less let like little long look looked looking made make man many may might mind more most much must near need never next nor not nothing now off often old once one only onto open other others our out over own part people perhaps place put quite rather said same saw say says see seem seemed seen set several shall she should since small some someone something soon still such take taken tell than that the their them then there these they thing things think this those though thought three through time today together told too took toward turn turned two under until upon very want wants was watch way well went were what when where which while who whole whom whose why will with within without woman would yet you young your yours evening night street window room hand hands eyes face').split(' '));

/** The words of a text that carry its sense, for telling whether two texts say the same thing. */
export function telling(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(x => !STOP.has(x)))];
}
const near = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));

/**
 * Words that give an open truth away in a text about its bearer, less any the player said themselves. Of anyone else
 * the words are only words: another man may have been a soldier.
 */
export function leaks(story: WorldStory, w: World, text: string, line: string | null, about: Id[]): string[] {
  const said = (line ?? '').toLowerCase(), low = text.toLowerCase();
  const bare = (name: string) => name.toLowerCase().replace(/^(the|a|an)\s+/, '');
  return openTruths(story, w).filter(t => about.includes(t.person) || low.includes(bare(w.people[t.person].name)))
    .flatMap(t => t.words.filter(x => !said.includes(x.toLowerCase()) && has(text, x)));
}
const has = (text: string, word: string) => new RegExp(`(?<!\\p{L})${word}`, 'iu').test(text);

/** A text less the sentences that are `bad`. */
const without = (text: string, bad: (sentence: string) => boolean) =>
  text.split(/\n\n+/).map(p => (p.match(/[^.!?…]+[.!?…]+["”’')]*\s*|[^.!?…]+$/g) ?? []).filter(x => !bad(x)).join('').trim()).filter(Boolean).join('\n\n');

export function accept(story: WorldStory, w: World, asked: Asked, raw: Proposal): { did: Proposal; refused: string[] } {
  const refused: string[] = [];
  const no = (why: string) => { refused.push(why); };
  // "constructor" is the one word an id may be that every record already answers to.
  const slug = (id: string) => id.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^constructor$/, 'constructor_');
  const me = new Set([PLAYER, slug(story.narrator.name), 'me', 'i', 'narrator']);
  const renamed = new Map<Id, Id>();
  const id = (x: string): Id => { const s = slug(x); return me.has(s) ? PLAYER : renamed.get(s) ?? s; };
  const inSight = new Set([w.place, ...overlooked(story, w)]);
  const person = (x: Id) => { const p = w.people[x]; return p && known(w, p) ? p : undefined; };
  const placeOk = (x: string) => x === AWAY || story.places.some(p => p.id === x);
  const same = (a: string, b: string) => a.toLowerCase().replace(/^(the|a|an)\s+/, '') === b.toLowerCase().replace(/^(the|a|an)\s+/, '');

  const fresh = new Set<Id>();
  const someone = (x: Id) => x === PLAYER || fresh.has(x) || !!person(x);
  /** What gives away someone made in play: the words of their truth that neither their looks nor anything `said` already hold. */
  const secret = (p: { name: string; look: string[]; where: string; truth?: string }, said: string) => {
    const shown = telling(`${p.look.join(' ')} ${p.where} ${p.name} ${said}`);
    return telling(p.truth ?? '').filter(t => !shown.some(s => near(s, t)));
  };

  // Who is new. A second version of someone there already is the same person under two ids.
  const newPeople: Proposal['newPeople'] = [];
  for (const p of raw.newPeople) {
    // The player's screen carries ids: one that says what its bearer is gives way to what they are called.
    if (!slug(p.id) || telling(slug(p.id).replace(/_/g, ' ')).some(x => secret(p, '').some(s => near(s, x)))) renamed.set(slug(p.id), slug(p.name));
    const pid = id(p.id), twin = [...Object.values(w.people), ...newPeople].find(q => q.id === pid || same(q.name, p.name));
    if (twin && !someone(twin.id)) { no(`${p.name} is not to be found yet: someone else is, or nobody.`); continue; }
    if (pid === PLAYER || twin) { no(`${p.name} is here already, as "${twin?.id ?? PLAYER}": use that id.`); continue; }
    if (!pid || placeOk(pid) || w.things[pid]) { no(`"${p.id}" cannot be the id of ${p.name}: give them one of their own.`); continue; }
    if (!placeOk(p.place) || p.place === AWAY) { no(`${p.name} is nowhere: "${p.place}" is not one of the places.`); continue; }
    if (newPeople.length >= MAX_NEW) { no(`At most ${MAX_NEW} new people in a turn.`); break; }
    if (!p.look.length || !p.truth.trim()) { no(`${p.name} has no signs to read, or no truth behind them.`); continue; }
    newPeople.push({ ...p, id: pid });
    fresh.add(pid);
  }

  // Everyone spoken of is someone.
  const about = raw.about.map(a => ({ ...a, id: id(a.id) })), ids = about.map(a => a.id);
  const nobody = about.filter(a => !someone(a.id) && !raw.newPeople.some(p => id(p.id) === a.id) && !w.things[a.id] && !raw.newThings.some(t => id(t.id) === a.id) && !placeOk(a.id));
  if (nobody.length) no(`These people have no identity: ${nobody.map(a => `"${a.phrase}"`).join(', ')}. Use the id of someone listed, or put them in newPeople.`);

  const moved = raw.moved.map(m => { const mid = id(m.id); return { ...m, id: mid, place: slug(m.place) || (newPeople.find(p => p.id === mid) ?? person(mid) ?? w).place }; }).filter(m => {
    if (m.id === PLAYER) {
      if (m.place === w.place) return true;
      no(`${story.narrator.name} stays in ${w.place} for this act: something in character keeps them there, or they are turned back at once.`);
      return false;
    }
    const p = person(m.id);
    if (!p && !fresh.has(m.id)) { no(`"${m.id}" cannot move: there is nobody of that id.`); return false; }
    if (!placeOk(m.place)) { no(`"${m.place}" is not one of the places.`); return false; }
    if (p?.stays && m.place !== p.place) { no(`${p.name} does not leave ${p.place}.`); return false; }
    return true;
  });
  /** Everywhere a person is in the course of the turn, first to last. A place is only where it is. */
  const stops = (x: Id): Id[] => x === PLAYER ? [w.place] : placeOk(x) ? [x]
    : [newPeople.find(p => p.id === x)?.place ?? w.people[x].place, ...moved.filter(m => m.id === x).map(m => m.place)];
  const whereabouts = (x: Id) => stops(x)[stops(x).length - 1];

  const newThings = raw.newThings.map(t => ({ ...t, id: slug(t.id), at: id(t.at) })).filter(t => {
    if (!t.id || w.things[t.id] || someone(t.id) || placeOk(t.id)) { no(`"${t.name}" is there already.`); return false; }
    if (leaks(story, w, `${t.name} ${t.about}`, asked.line, [t.at, ...ids]).length) { no(`"${t.name}" gives away what the player has still to work out.`); return false; }
    if (!someone(t.at) && !placeOk(t.at)) { no(`"${t.name}" is nowhere.`); return false; }
    return true;
  });

  let passed: Proposal['passed'] = [];
  const holder = (thing: Id) => [...passed].reverse().find(p => p.thing === thing)?.to ?? w.things[thing]?.at;
  for (const p of raw.passed) {
    const thing = slug(p.thing), to = id(p.to), t = w.things[thing] ?? newThings.find(x => x.id === thing);
    if (!t) { no(`There is no "${p.thing}" to change hands.`); continue; }
    const at = holder(thing) ?? t.at;
    if (at === to) continue;
    if (!someone(to) && !placeOk(to)) { no(`"${p.to}" cannot be given anything.`); continue; }
    if (w.things[thing] && !w.things[thing].item) { no(`${t.name} cannot be carried.`); continue; }
    // By hand: the two are together at some moment of the turn, before one goes or after one comes.
    if (!stops(at).some(x => x !== AWAY && stops(to).includes(x))) { no(`${t.name} is in ${whereabouts(at)}, and "${p.to}" is in ${whereabouts(to)}: nothing passes between them by hand.`); continue; }
    passed.push({ thing, to });
  }
  // A sign is seen when its bearer is in sight and what it needs is in hand.
  const open = openTruths(story, w);
  const signs = [...new Set(raw.signs)].filter(sid => {
    const t = story.truths.find(x => x.signs.some(g => g.id === sid)), g = t?.signs.find(x => x.id === sid);
    if (!t || !g || !person(t.person)) { no(`There is no sign "${sid}" to see.`); return false; }
    if (!inSight.has(w.people[t.person].place)) { no(`${w.people[t.person].name} is out of sight.`); return false; }
    if (g.needs && holder(g.needs) !== PLAYER) { no(`"${sid}" cannot be made out without ${w.things[g.needs].name} in ${story.narrator.name}'s hands: pass it to them this turn, or leave the sign unseen.`); return false; }
    return true;
  });

  // A sign told without being listed is still seen, if it could be.
  const saidAll = [raw.outcome, ...raw.facts.map(f => f.text)].join(' ');
  for (const t of open) for (const g of t.signs) {
    if (signs.includes(g.id) || w.flags[g.id] !== undefined) continue;
    const key = telling(g.text), out = telling(saidAll).filter(o => key.some(k => near(k, o)));
    if (out.length < Math.max(3, Math.ceil(key.length * 0.4))) continue;
    if (g.needs && holder(g.needs) !== PLAYER) no(`This describes "${g.id}" (${out.join(', ')}), which cannot be made out without ${w.things[g.needs].name} in ${story.narrator.name}'s hands. Leave it out, or pass it to them.`);
    else signs.push(g.id);
  }

  let answer = raw.answer ? slug(raw.answer) : null;
  if (answer && !open.some(t => t.id === answer)) {
    const bearer = open.find(t => t.person === answer);
    if (bearer) answer = bearer.id;
    else { no(`"${raw.answer}" is not a truth still to be answered.`); answer = null; }
  }
  if (answer && asked.line === null) answer = null;
  // The player used the very word, of the very person, and was not asking: that is for the judge, whatever the AI took it for.
  if (!answer && asked.line && !asked.line.trim().endsWith('?')) answer = open.find(t => ids.includes(t.person) && t.words.some(x => has(asked.line!, x)))?.id ?? null;

  // Someone made in play is the player's to read first: their truth is not handed over before they have tried, or asked once already.
  let reading = raw.reading ? { ...raw.reading, person: id(raw.reading.person) } : null;
  if (reading && story.truths.some(t => t.person === reading!.person)) { answer ??= open.find(t => t.person === reading!.person)?.id ?? null; reading = null; }
  if (reading && !fresh.has(reading.person) && !person(reading.person)?.truth) reading = null;
  let told = raw.told ? id(raw.told) : null;
  if (told && !fresh.has(told) && !person(told)?.truth) told = null;
  const made = (x: Id) => newPeople.find(p => p.id === x) ?? person(x)!;
  if (told && told !== reading?.person && (fresh.has(told) || person(told)!.tries === 0)) {
    no(`${made(told).name} has not been read yet: give away a sign or two and make ${story.narrator.name} try, and keep what they are for later.`);
    told = null;
  }
  // The same rule, for an outcome that says it without saying that it does.
  const facts = raw.facts.map(f => ({ ...f, subject: id(f.subject) }));
  const outcome = [raw.outcome, raw.happens ?? '', ...facts.map(f => f.text)].join(' ');
  const given: string[] = [];
  for (const x of [...newPeople, ...Object.values(w.people).filter(p => p.truth && p.tries === 0 && !p.read)]) {
    if (told === x.id || reading?.person === x.id) continue;
    const kept = secret(x, `${asked.line ?? ''} ${w.facts.map(f => f.text).join(' ')}`);
    const out = telling(outcome).filter(o => kept.some(s => near(s, o)));
    if (!kept.length || out.length < Math.max(Math.min(2, kept.length), Math.ceil(kept.length * 0.4))) continue;
    no(`This says what ${x.name} is (${out.join(', ')}) before anyone has read them. Say what can be seen, and leave it there.`);
    given.push(...out);
  }
  const tells = (text: string) => telling(text).some(x => given.includes(x));

  const leak = leaks(story, w, outcome, asked.line, ids);
  // An answer that uses the word is the player's business to give: the judge rules on it, and the outcome is only cut.
  if (leak.length && !answer) no(`These words give away what the player has still to work out: ${leak.join(', ')}. Say only what can be seen.`);
  const clean = (text: string) => cutLeaks(story, w, without(text.trim(), tells), asked.line, ids);

  if (asked.press && !asked.due && !raw.happens) no('Nothing has happened of its own accord for some time: someone must do something this turn, in "happens".');
  const happens = (!asked.due && raw.happens && clean(raw.happens)) || null;

  if (asked.due?.private) {
    const company = [...Object.values(w.people).filter(p => p.made), ...newPeople].filter(p => whereabouts(p.id) === w.place);
    if (company.length) {
      no(`${company.map(p => p.name).join(' and ')} must have gone by the end of this turn, with a word to say so: put it in "moved".`);
      for (const p of company) moved.push({ id: p.id, place: AWAY, where: 'gone' });
    }
  }

  // What an open truth's sign needs stays where the player can get it.
  for (const needed of new Set(open.flatMap(t => t.signs.flatMap(g => g.needs ?? [])))) {
    const t = w.things[needed], gone = () => whereabouts(holder(needed)) !== w.place;
    if (!t.item || !reachable(w, t) || !gone()) continue;
    no(`${t.name} may not leave ${w.place}: nobody goes off with it.`);
    passed = passed.filter(p => p.thing !== needed);
    if (gone()) passed.push({ thing: needed, to: w.place });
  }

  return {
    refused,
    did: {
      outcome: clean(raw.outcome) || (asked.line ? `${story.narrator.name} does or says it, and nothing comes of it yet.` : 'A little time passes.'),
      about: about.filter(a => someone(a.id)), newPeople, newThings, moved: moved.map(m => ({ ...m, where: clean(m.where) || 'here' })), passed, signs, answer, reading, told, happens,
      facts: settleFacts(story, w, facts.filter(f => !tells(f.text)), asked.line),
      minutes: Math.min(MAX_MINUTES, Math.max(1, Math.round(raw.minutes) || 1)),
    },
  };
}

/** Facts fit to keep: about someone or something by id, new, and giving nothing away. */
export function settleFacts(story: WorldStory, w: World, facts: Fact[], line: string | null): Fact[] {
  const all = [...Object.values(w.people), ...Object.values(w.things)];
  return facts.map(f => ({ subject: all.find(x => x.id === f.subject || x.name.toLowerCase() === f.subject.toLowerCase())?.id ?? f.subject, text: f.text.trim() }))
    .filter(f => f.text && !leaks(story, w, f.text, line, [f.subject]).length && !w.facts.some(x => x.text === f.text));
}

/** The last resort against a passage that gives a truth away: its sentence goes. */
export function cutLeaks(story: WorldStory, w: World, passage: string, line: string | null, about: Id[]): string {
  const words = leaks(story, w, passage, line, about);
  return words.length ? without(passage, x => words.some(k => has(x, k))) : passage;
}

// ── The passage ──────────────────────────────────────────────────────────────

const RUN = 8;
const wordsOf = (text: string) => text.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\d]+/gu) ?? [];

/** What code can tell is wrong with a passage without reading it for sense. */
export function faults(story: WorldStory, w: World, passage: string, line: string | null, shown: string, about: Id[]): Problem[] {
  const out: Problem[] = [];
  const text = passage.trim();
  if (!/[.!?…]["”’')]*$/.test(text) || (text.match(/"/g) ?? []).length % 2 === 1) out.push({ kind: 'unfinished', quote: text.slice(-60), why: 'It breaks off, or a quotation mark is never closed.' });
  for (const x of leaks(story, w, text, line, about)) out.push({ kind: 'leak', quote: x, why: 'It gives away what the player has still to work out.' });
  const before = new Set<string>();
  for (const t of [...w.told.map(t => t.text), shown]) { const ws = wordsOf(t); for (let i = 0; i + RUN <= ws.length; i++) before.add(ws.slice(i, i + RUN).join(' ')); }
  const ws = wordsOf(text);
  for (let i = 0; i + RUN <= ws.length; i++) if (before.has(ws.slice(i, i + RUN).join(' '))) { out.push({ kind: 'repeat', quote: ws.slice(i, i + RUN).join(' '), why: 'These very words have been read already, or are about to be.' }); break; }
  return out;
}

/** Words the last few passages have leaned on: the narrator is asked to leave them alone for a while. Names and the player's own words are not worn. */
export function worn(story: WorldStory, w: World, line: string | null): string[] {
  const last = w.told.slice(-5).map(t => new Set(telling(t.text)));
  if (last.length < 3) return [];
  const names = new Set(telling([story.narrator.name, line ?? '', ...Object.values(w.people).map(p => p.name), ...Object.values(w.things).map(t => t.name)].join(' ')));
  const count = new Map<string, number>();
  for (const s of last) for (const x of s) count.set(x, (count.get(x) ?? 0) + 1);
  return [...count].filter(([x, n]) => n >= 3 && !names.has(x)).map(([x]) => x);
}

/** Where a thing or person is, as the writer is told it. */
export function whereIs(story: WorldStory, w: World, at: Id): string {
  return at === PLAYER ? `in ${story.narrator.name}'s hands` : w.people[at] ? `with ${w.people[at].name}` : at === w.place ? 'in the room' : `in ${at}`;
}

