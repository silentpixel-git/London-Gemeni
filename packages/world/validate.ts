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
  const flags = new Set([...s.scenes.map(x => x.id), ...s.truths.flatMap(t => [`${t.id}_settled`, `${t.id}_right`, `${t.id}_closed`, ...t.signs.map(g => g.id)])]);
  const when = (where: string, w: When) => { for (const f of [...(w.all ?? []), ...(w.any ?? []), ...(w.none ?? []), ...(w.notAll ?? [])]) if (!flags.has(f)) issues.push(`${where}: nothing sets "${f}"`); };
  if (!place(s.start.place)) issues.push(`start: nowhere called "${s.start.place}"`);
  for (const p of s.places) for (const o of p.overlooks ?? []) if (!place(o)) issues.push(`places/${p.id}: overlooks "${o}"`);
  for (const t of s.things) at(`things/${t.id}`, t.at);
  for (const t of s.things) if (t.scenery && t.item) issues.push(`things/${t.id}: scenery that can be carried: the player is never shown it`);
  const bringers = (id: string) => s.scenes.filter(x => x.puts?.some(p => p.id === id && p.at !== AWAY));
  for (const p of s.people) { if (p.place !== AWAY && !place(p.place)) issues.push(`people/${p.id}: nowhere called "${p.place}"`); if (p.hidden && !bringers(p.id).length) issues.push(`people/${p.id}: hidden, and no scene brings them on`); }
  for (const x of s.scenes) {
    when(`scenes/${x.id}`, x.when);
    for (const c of x.closes ?? []) if (!s.truths.some(t => t.id === c)) issues.push(`scenes/${x.id}: closes no truth "${c}"`);
    if (!x.lines?.length && !x.must?.length) issues.push(`scenes/${x.id}: nothing to read or carry`);
    for (const p of x.puts ?? []) { at(`scenes/${x.id}`, p.at); if (!thing(p.id) && !person(p.id)) issues.push(`scenes/${x.id}: nothing called "${p.id}"`); if (person(p.id) && p.at !== AWAY && !place(p.at)) issues.push(`scenes/${x.id}: ${p.id} is not a thing to be put in someone's hands`); }
  }
  // Every flag that some course of play can set, found by playing on from what is there at the start.
  const can = new Set<string>();
  const holdsOnce = (w: When) => (w.all ?? []).every(f => can.has(f) && !w.none?.includes(f)) && (!w.any || w.any.some(f => can.has(f)));
  for (let size = -1; size < can.size;) {
    size = can.size;
    for (const t of s.truths) if (!s.people.find(p => p.id === t.person)?.hidden || bringers(t.person).some(x => can.has(x.id))) for (const f of [`${t.id}_settled`, `${t.id}_right`, ...t.signs.map(g => g.id)]) can.add(f);
    for (const x of s.scenes) if (holdsOnce(x.when)) for (const f of [x.id, ...(x.closes ?? []).map(c => `${c}_closed`)]) can.add(f);
  }
  for (const x of s.scenes) if (!can.has(x.id)) issues.push(`scenes/${x.id}: can never play`);
  s.hints.forEach((h, i) => {
    when(`hints/${h.id}`, h.when);
    if (h.gives && !s.truths.some(t => t.id === h.gives)) issues.push(`hints/${h.id}: gives no truth "${h.gives}"`);
    if (!h.after) return;
    const j = s.hints.findIndex(x => x.id === h.after);
    if (j < 0) issues.push(`hints/${h.id}: no hint "${h.after}"`);
    else if (j <= i) issues.push(`hints/${h.id}: "${h.after}" must be listed after this hint: the ladder runs from its last rung to its first`);
  });
  if (!s.hints.some(h => !Object.keys(h.when).length && !h.after)) issues.push('hints: none of them always holds');
  if (!s.scenes.some(x => x.ending)) issues.push('scenes: no ending');
  for (const t of s.truths) {
    for (const p of [t.person, ...(t.to ? [t.to] : [])]) if (!person(p)) issues.push(`truths/${t.id}: nobody called "${p}"`);
    if (t.to && s.people.find(p => p.id === t.to)?.place !== s.start.place && !bringers(t.to).some(x => x.puts!.some(p => p.id === t.to && p.at === s.start.place))) issues.push(`truths/${t.id}: ${t.to} is never there to be told`);
    for (const g of t.signs) if (g.needs && !s.things.some(x => x.id === g.needs && x.item)) issues.push(`truths/${t.id}/${g.id}: "${g.needs}" is not there, or cannot be carried`);
    // What is in front of the writer, or the reader, while the truth is still open.
    // Only what cannot come before the answer is outside it: one of `all` waits on it, or every one of `any` does.
    const answered = (w: When, seen: string[] = []): boolean => {
      const sure = (f: string): boolean => {
        const x = s.scenes.find(y => y.id === f);
        return f === `${t.id}_settled` || f === `${t.id}_right` || (!!x && !seen.includes(f) && answered(x.when, [...seen, f]));
      };
      return (w.all ?? []).some(sure) || (!!w.any && w.any.every(sure));
    };
    const open: Array<[string, string]> = [
      // Ids are put before the AI too.
      ['its ids', [t.id, t.person, ...t.signs.map(g => g.id)].join(' ').replace(/_/g, ' ')], ['question', t.question], ...t.signs.map((g): [string, string] => [g.id, g.text]),
      ['setting', [...s.setting, ...s.play].join(' ')], ['opening', s.start.opening.join(' ')],
      ...s.places.map((x): [string, string] => [x.id, [x.name, ...x.about].join(' ')]), ...s.things.map((x): [string, string] => [x.id, `${x.name} ${x.about}`]),
      ...s.people.filter(p => !p.hidden || bringers(p.id).some(x => !answered(x.when))).map((p): [string, string] => [p.id, [p.name, p.where, ...p.look, ...p.manner, p.wants].join(' ')]),
      ...s.truths.filter(x => x !== t).map((x): [string, string] => [x.id, [x.question, ...x.signs.map(g => g.text), ...x.right, ...x.wrong, ...x.settles, ...Object.values(x.diary)].join(' ')]),
      ...s.scenes.filter(x => !answered(x.when)).map((x): [string, string] => [x.id, [...(x.lines ?? []).map(l => l.text), ...(x.must ?? []), ...(x.puts ?? []).flatMap(p => [p.where ?? '', p.name ?? '']), ...Object.values(x.diary ?? {}), x.ending?.name ?? ''].join(' ')]),
      ...s.hints.filter(h => h.gives !== t.id && !answered(h.when)).map((h): [string, string] => [h.id, h.text]),
    ];
    for (const [where, text] of open) for (const w of t.words) if (new RegExp(`(?<!\\p{L})${w}`, 'iu').test(text)) issues.push(`truths/${t.id}: "${w}" is given away in ${where}`);
  }
  return { ok: issues.length === 0, issues, story: s };
}
