// Integrity of a World Story beyond its shape: every id and flag it names exists, and nothing the player reads or the
// writer is given before a truth is settled gives it away. Build-blocking through qa:story.
import { WorldStory, type When } from './schema.js';
import { PLAYER, AWAY } from './schema.js';

export function validateWorld(raw: unknown): { ok: boolean; issues: string[]; story?: WorldStory } {
  const parsed = WorldStory.safeParse(raw);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(i => `${i.path.join('/')}: ${i.message}`) };
  const s = parsed.data, issues: string[] = [];
  const all = [...s.places, ...s.things, ...s.people].map(x => x.id);
  const marks = [...s.scenes.map(x => x.id), ...s.truths.flatMap(t => [t.id, ...t.signs.map(g => g.id)]), ...s.hints.map(h => h.id)];
  for (const list of [all, marks]) for (const id of list.filter((x, i) => list.indexOf(x) !== i)) issues.push(`${id}: used twice`);
  for (const id of [PLAYER, AWAY]) if (all.includes(id)) issues.push(`${id}: reserved`);
  const place = (id: string) => s.places.some(p => p.id === id), person = (id: string) => s.people.some(p => p.id === id), thing = (id: string) => s.things.some(t => t.id === id);
  const at = (where: string, id: string) => { if (id !== PLAYER && id !== AWAY && !place(id) && !person(id)) issues.push(`${where}: nowhere called "${id}"`); };
  const flags = new Set([...s.scenes.map(x => x.id), ...s.truths.flatMap(t => [`${t.id}_settled`, `${t.id}_right`, ...t.signs.map(g => g.id)])]);
  const when = (where: string, w: When) => { for (const f of [...(w.all ?? []), ...(w.none ?? [])]) if (!flags.has(f)) issues.push(`${where}: nothing sets "${f}"`); };
  if (!place(s.start.place)) issues.push(`start: nowhere called "${s.start.place}"`);
  for (const p of s.places) for (const o of p.overlooks ?? []) if (!place(o)) issues.push(`places/${p.id}: overlooks "${o}"`);
  for (const t of s.things) at(`things/${t.id}`, t.at);
  for (const p of s.people) { if (p.place !== AWAY && !place(p.place)) issues.push(`people/${p.id}: nowhere called "${p.place}"`); if (p.from && !s.scenes.some(x => x.id === p.from)) issues.push(`people/${p.id}: no scene "${p.from}"`); }
  for (const x of s.scenes) {
    when(`scenes/${x.id}`, x.when);
    if (!x.lines?.length && !x.must?.length) issues.push(`scenes/${x.id}: nothing to read or carry`);
    for (const p of x.puts ?? []) { at(`scenes/${x.id}`, p.at); if (!thing(p.id) && !person(p.id)) issues.push(`scenes/${x.id}: nothing called "${p.id}"`); }
  }
  const waitsOn = (x: WorldStory['scenes'][number]) => (x.when.all ?? []).flatMap(f => s.scenes.find(y => y.id === f) ?? []);
  /** Every scene that must have played before this one, itself included only when it waits on itself. */
  const before = (x: WorldStory['scenes'][number], seen = new Set<string>()): Set<string> => { for (const y of waitsOn(x)) if (!seen.has(y.id)) { seen.add(y.id); before(y, seen); } return seen; };
  for (const x of s.scenes) if (before(x).has(x.id)) issues.push(`scenes/${x.id}: waits on itself`);
  s.hints.forEach((h, i) => {
    when(`hints/${h.id}`, h.when);
    if (!h.after) return;
    const j = s.hints.findIndex(x => x.id === h.after);
    if (j < 0) issues.push(`hints/${h.id}: no hint "${h.after}"`);
    else if (j <= i) issues.push(`hints/${h.id}: "${h.after}" must be listed after this hint: the ladder runs from its last rung to its first`);
  });
  if (!s.hints.some(h => !h.when.all?.length && !h.when.none?.length && !h.after)) issues.push('hints: none of them always holds');
  if (!s.scenes.some(x => x.ending)) issues.push('scenes: no ending');
  for (const t of s.truths) {
    if (!person(t.person)) issues.push(`truths/${t.id}: nobody called "${t.person}"`);
    for (const g of t.signs) if (g.needs && !thing(g.needs)) issues.push(`truths/${t.id}/${g.id}: nothing called "${g.needs}"`);
    // What is in front of the writer, or the reader, while the truth is still open.
    const settles = (x: WorldStory['scenes'][number]) => (x.when.all ?? []).some(f => f === `${t.id}_settled` || f === `${t.id}_right`);
    const later = new Set(s.scenes.filter(x => settles(x) || [...before(x)].some(id => settles(s.scenes.find(y => y.id === id)!))).map(x => x.id));
    const open: Array<[string, string]> = [
      // Ids are put before the AI too.
      ['its ids', [t.id, t.person, ...t.signs.map(g => g.id)].join(' ').replace(/_/g, ' ')], ['question', t.question], ...t.signs.map((g): [string, string] => [g.id, g.text]),
      ['setting', [...s.setting, ...s.play].join(' ')], ['opening', s.start.opening.join(' ')],
      ...s.places.map((x): [string, string] => [x.id, [x.name, ...x.about].join(' ')]), ...s.things.map((x): [string, string] => [x.id, `${x.name} ${x.about}`]),
      ...s.people.filter(p => !p.from || !later.has(p.from)).map((p): [string, string] => [p.id, [p.name, p.where, ...p.look, ...p.manner, p.wants].join(' ')]),
      ...s.truths.filter(x => x !== t).map((x): [string, string] => [x.id, [x.question, ...x.signs.map(g => g.text), ...x.right, ...x.wrong, ...x.settles, ...Object.values(x.diary)].join(' ')]),
      ...s.scenes.filter(x => !later.has(x.id)).map((x): [string, string] => [x.id, [...(x.lines ?? []).map(l => l.text), ...(x.must ?? []), ...Object.values(x.diary ?? {}), x.ending?.name ?? ''].join(' ')]),
      ...s.hints.filter(h => !(h.when.all ?? []).some(f => f === `${t.id}_settled`)).map((h): [string, string] => [h.id, h.text]),
    ];
    for (const [where, text] of open) for (const w of t.words) if (new RegExp(`(?<!\\p{L})${w}`, 'iu').test(text)) issues.push(`truths/${t.id}: "${w}" is given away in ${where}`);
  }
  return { ok: issues.length === 0, issues, story: s };
}
