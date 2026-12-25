/**
 * scripts/qa-open-wager.ts
 *
 * The golden scenario of Act 0 as a World Story (stories/whitechapel_open; docs/act0-open-wager-score.md §8), played
 * through the real handleTurn with the AI's replies written here: won, lost, broken off with none or one answered, an
 * answer at the last moment, two in one line, and left alone to the end. It asserts what must not happen too.
 *
 * Run: npx tsx scripts/qa-open-wager.ts     Exit 1 on any FAIL.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fold, validateWorld, type Proposal, type WorldEvent } from '../packages/world/index.js';
import type { WorldAi } from '../packages/ai/world.js';
import type { Judgement } from '../packages/ai/types.js';
import type { FeedItem, PlayerView } from '../packages/schema/view.js';
import { memoryStore } from '../server/investigationStore.js';
import { handleTurn } from '../server/turn.js';
import { fileWorldLoader } from '../server/worldTurn.js';

/** Answers with no words copied out, so the judge hears the whole line. */
const gave = (...truths: string[]) => truths.map(truth => ({ truth, said: '' }));

let fails = 0;
function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) fails++;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${ok || detail === '' ? '' : `\n       ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}

const ID = 'whitechapel_open';
const load = fileWorldLoader(['stories']), found = load(ID);
if (!found) { console.log(`[FAIL] stories/${ID} is not there`); process.exit(1); }
const story = found;
const valid = validateWorld(JSON.parse(readFileSync(join('stories', ID, 'story.json'), 'utf8')));
check('the story validates', valid.ok, valid.issues);

// ── A game with its AI written out ───────────────────────────────────────────
interface Turn { did?: Partial<Proposal>; again?: Partial<Proposal>; judge?: Judgement[]; write?: string }
interface Seen { status: number; view: PlayerView; feed: FeedItem[]; cues: string[]; refused: string[]; brief: boolean; must: string[]; text: string }
const GIRL = { id: 'hoop_girl', name: 'the girl with the hoop', place: 'street', where: 'by the pillar box', look: ['one stocking down', 'a sixpence shut in her fist', 'a hoop too big for her'], manner: 'Solemn.', truth: 'she has been paid by her sister to stay away for an hour', wants: 'the hour to be over' };
const SAY = ['Holmes looked round at me.', '"So I had supposed," said he.', 'A barrel-organ began again below.', 'I filled my pipe.', 'He laughed outright.', 'The curtain stirred, and hung still.', 'I set my chair straight.', '"Go on," said Holmes.', 'Somebody whistled in the street.', 'He knocked out his pipe upon the sill.', 'I wiped my forehead.', 'There was a burst of cheering a long way off.'];
const SOLDIER = ['soldier', 'sergeant', 'regiment', 'infantry'], ACTOR = ['actor', 'theatr', 'stage', 'costume'];

class Game {
  store = memoryStore(); id = ''; n = 0; turn: Turn = {}; asked: string[][] = []; brief = false; must: string[] = []; text = '';
  ai: WorldAi = {
    tell: async (i, _signal, decided) => { this.asked.push(i.yourLastTryWasRefused ?? []); this.guard('tell', i); this.brief = 'brief' in i; this.must = [];
      const go = decided({ outcome: 'Holmes answers.', about: [], newPeople: [], newThings: [], moved: [], passed: [], signs: [], answers: [], reading: null, told: null, happens: 'A boy shouts in the street.', minutes: 1, ...(this.asked.length > 1 ? this.turn.again ?? this.turn.did : this.turn.did) });
      return go ? this.turn.write ?? SAY[this.n % SAY.length] : '';
    },
    write: async i => { this.brief = 'brief' in i; this.must = i.must ?? []; this.text = i.readStraightAfter ?? ''; this.guard('write', i, true); return this.turn.write ?? SAY[this.n % SAY.length]; },
    check: async i => { this.guard('check', i, true); return { problems: [], learned: [] }; },
    judge: async () => this.turn.judge?.shift() ?? null,
  };
  open = new Set(['old_fellow', 'clergyman']);
  leaks: string[] = [];
  /** Nothing any AI is given says what an unanswered stranger is, but in the player's own lines. `now`: this turn's own verdict is in it, rightly. */
  private guard(job: string, input: object, now = false) {
    if (now && this.must.length && this.turn.judge?.length === 0) return;
    const text = JSON.stringify(input, (k, v) => (k === 'line' ? undefined : v)).toLowerCase();
    for (const [who, words] of [['old_fellow', SOLDIER], ['clergyman', ACTOR]] as const) if (this.open.has(who)) for (const x of words) if (text.includes(x)) this.leaks.push(`${job} turn ${this.n}: ${x}`);
  }
  private async post(body: object): Promise<Seen> {
    this.asked = [];
    const res = await handleTurn(new Request('http://localhost/api/turn', { method: 'POST', body: JSON.stringify(body) }), {
      store: this.store, loadStory: () => null, world: { load, ai: this.ai }, ai: { select: async () => { throw new Error('the older engine was asked'); }, narrate: () => { throw new Error('the older engine was asked'); } },
    });
    const lines = (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
    const done = lines.find(l => l.kind === 'done'), turn = lines.find(l => l.kind === 'turn');
    if (turn?.investigationId) this.id = turn.investigationId;
    return { status: res.status, view: done?.view, feed: done?.feed ?? [], cues: turn?.cues ?? [], refused: this.asked[1] ?? [], brief: this.brief, must: this.must, text: this.text };
  }
  start() { return this.post({ start: { storyId: ID, name: 'QA' } }); }
  async say(line: string | null, turn: Turn = {}) {
    this.n++; this.turn = turn;
    const seen = await this.post(line === null ? { investigationId: this.id, tick: true } : { investigationId: this.id, text: line });
    const w = await this.world();
    if (w.flags.cab_rank_settled !== undefined) this.open.delete('old_fellow');
    if (w.flags.chemist_settled !== undefined) this.open.delete('clergyman');
    return seen;
  }
  async hint() { const r = await this.post({ investigationId: this.id, hint: true }); return r.feed[0]?.kind === 'hint' ? r.feed[0].text : ''; }
  async log() { return (await this.store.load(this.id))!.events.map(e => e.payload as unknown as WorldEvent); }
  async world() { return fold(story, await this.log()); }
  /** To the wager, by the shortest way. */
  async wagered() { await this.start(); await this.say('look down', { did: { newPeople: [GIRL], outcome: 'Holmes reads the girl with the hoop: her sister pays her to stay away.' } }); return this.say('bravo'); }
}
const OLD = { about: [{ phrase: 'he', id: 'old_fellow' }] }, PARSON = { about: [{ phrase: 'he', id: 'clergyman' }] };
const names = (v: PlayerView) => [...v.persons, ...v.objects].map(x => x.name).join(', ');
const prose = (s: Seen) => s.feed.map(f => ('text' in f ? f.text : '')).join('\n');
const scene = (id: string) => (story.scenes.find(s => s.id === id)!.lines ?? []).map(l => l.text);
const plays = (s: Seen, id: string) => scene(id).length > 0 && scene(id).every(t => prose(s).includes(t));
const quiet = console.info; console.info = () => {};

// ── Won ──────────────────────────────────────────────────────────────────────
{
  const g = new Game(), opened = await g.start();
  check('it opens at half past seven, with Holmes and nobody in the street yet', opened.view.clock === 1170 && opened.view.persons.map(p => p.name).join() === 'Sherlock Holmes' && !/old fellow|clergyman|door/.test(names(opened.view)), names(opened.view));
  check('the opening hint is about Holmes', (await g.hint()).startsWith('Holmes had been at the window'));
  const demo = await g.say('look for a clergyman', { did: {}, again: { newPeople: [GIRL], outcome: 'Holmes reads the girl with the hoop: her sister pays her to stay away for an hour.' } });
  check('the first turn is Holmes reading someone new, asked for again if nobody was', demo.refused.length > 0 && demo.cues.includes('glass-down') && (await g.world()).people.hoop_girl?.read === 'told', demo.refused);
  check('the glass is on the mantel, and the strangers are still unknown', (await g.world()).things.opera_glass.at === 'sitting_room' && !/old fellow|clergyman/.test(names(demo.view)), names(demo.view));
  const wager = await g.say('very clever');
  check('the wager follows, word for word', plays(wager, 'wager') && wager.cues.includes('brass-band'), prose(wager));
  check('and both strangers can be looked at', /old fellow by the cab rank/.test(names(wager.view)) && /clergyman across the street/.test(names(wager.view)));
  check('the list holds what matters and nothing else', wager.view.objects.map(o => o.id).sort().join() === 'clergyman,old_fellow,opera_glass,windows', names(wager.view));
  const twin = await g.say('look for an old soldier', { did: { newPeople: [{ ...GIRL, id: 'veteran', name: 'the man with one arm', truth: 'an old soldier begging his fare' }], outcome: 'There is a man with one arm.' } });
  check('there is no second old soldier in the street, and the AI is not told why', twin.refused.length === 1 && !/soldier/i.test(twin.refused[0]) && !(await g.world()).people.veteran, twin.refused);
  await g.say('look at the old fellow', { did: { ...OLD, signs: ['stance', 'leg'], outcome: 'He stands with heels together and chin up.' } });
  const bare = await g.say('look at the clergyman', { did: { ...PARSON, signs: ['glances', 'paint'], outcome: 'He looks down into the book and up again.' } });
  check('the paint cannot be seen without the glass', bare.refused.length === 1 && (await g.world()).flags.paint === undefined && (await g.world()).flags.glances !== undefined, bare.refused);
  const glass = await g.say('look at him through the opera glass', { did: { ...PARSON, passed: [{ thing: 'opera_glass', to: 'player' }], signs: ['paint', 'book'], outcome: 'Through the glass there is a line of colour at his hairline.' } });
  check('it can with it, and both signs are in the diary as written', glass.view.inventory.some(i => /opera glass/.test(i.name)) && ['paint', 'book'].every(id => glass.view.diary.persons.some(p => p.told.some(t => t.text === story.truths.flatMap(x => x.signs).find(x => x.id === id)!.text))), glass.view.diary.persons);
  const ask = await g.say('is he an actor?', { did: { ...PARSON, answers: gave('chemist') }, judge: ['right'] });
  check('a question is no answer', (await g.world()).flags.chemist_settled === undefined && ask.must.length === 0);
  const first = await g.say('the old fellow is an old soldier', { did: { ...OLD, answers: gave('cab_rank') }, judge: ['right'] });
  check('the first is granted, and is in the diary', first.view.diary.clues.map(c => c.name).join() === 'The Old Soldier' && first.must.length > 0, first.view.diary.clues);
  await g.say('ring for Mrs. Hudson', { did: { moved: [{ id: 'mrs_hudson', place: 'sitting_room', where: 'in the doorway' }] } });
  const second = await g.say('the clergyman is an actor', { did: { ...PARSON, answers: gave('chemist') }, judge: ['right'] });
  check('the second is granted, and nothing else follows that turn', second.view.diary.clues.length === 2 && !plays(second, 'closing_won'));
  check('nobody says anything about a third man', !/our door|pavement below|Kemp/i.test(names(second.view) + prose(second)));
  const closing = await g.say('and now?');
  check('then the closing speech, won', plays(closing, 'closing_won') && closing.cues.includes('act-bell') && closing.view.diary.clues.some(c => c.name === 'What Asks to Be Seen'));
  check('with Mrs. Hudson gone and the strangers too', closing.view.persons.map(p => p.name).join() === 'Sherlock Holmes' && !/old fellow|clergyman/.test(names(closing.view)), names(closing.view));
  const paid = await g.say('look down');
  check('then the violin is let alone, and there is a man at the door', plays(paid, 'paid_won') && paid.cues.includes('violin-down') && /the man at our door/.test(names(paid.view)) && !/Kemp/.test(JSON.stringify([paid.view, paid.feed])), names(paid.view));
  check('the glass stays in his hands through it all', paid.view.inventory.some(i => /opera glass/.test(i.name)));
  const bell = await g.say('who is he?');
  check('then the bell', plays(bell, 'bell') && bell.feed.some(f => f.kind === 'notice' && f.text.includes('door bell')) && bell.cues.includes('door-bell'), bell.feed);
  const end = await g.say('go to the door', { did: { moved: [{ id: 'player', place: 'sitting_room', where: 'at the door' }] } });
  check('then he is shown in, after very little, and the act ends', plays(end, 'shown_in') && end.brief && end.view.ended?.name === 'The Windows Left Open' && end.feed[end.feed.length - 1].kind === 'ending' && end.view.persons.some(p => p.name === 'Mr. Kemp'), end.view.persons);
  check('Mrs. Hudson is not in the room when she brings him up', !end.view.persons.some(p => /Hudson/.test(p.name)));
  check('no AI was given an answer before the player gave it', g.leaks.length === 0, g.leaks);
  const said = JSON.stringify(await g.log());
  check('each scene played once', story.scenes.filter(s => (said.match(new RegExp(`"scenes":\\[[^\\]]*"${s.id}"`, 'g')) ?? []).length > 1).length === 0);
}

// ── Hints about the old fellow ───────────────────────────────────────────────
{
  const g = new Game(); await g.wagered();
  await g.say('look at the old fellow', { did: { ...OLD, signs: ['heavy_coat', 'stance'] } });
  const half = await g.hint();
  check('a hint says nothing of a leg nobody has noticed', /not done with the old fellow/.test(half) && !/broken|heels/i.test(half), half);
  await g.say('look again', { did: { ...OLD, signs: ['leg'] } });
  check('and turns over how he stands and walks once both are seen', (await g.hint()).startsWith('Heels together') && /old soldier/.test(await g.hint()));
}

// ── What must not hold it up ─────────────────────────────────────────────────
{
  const g = new Game(); await g.start();
  for (let i = 0; i < 4; i++) await g.say('hm');
  check('if nobody new can be found to read, the evening goes on without', (await g.world()).flags.demonstration !== undefined);
  const h = new Game(); await h.start();
  await h.say('look down', { did: { newPeople: [GIRL], outcome: 'Holmes reads the girl with the hoop: her sister pays her to stay away.', minutes: 20 } });
  const wager = await h.say('read the paper', { did: { minutes: 20 } });
  check('the light is not said to be going before the wager is made', plays(wager, 'wager') && (await h.world()).flags.light_going === undefined);
  await h.say('wait'); await h.say('the old fellow is an old soldier', { did: { ...OLD, answers: gave('cab_rank') }, judge: ['right'] });
  const lost = await h.say('and the other is an actor', { did: { ...PARSON, answers: gave('chemist'), minutes: 20 } });
  const again = await h.say('an actor, I say', { did: { ...PARSON, answers: gave('chemist') }, judge: ['right'] });
  check('an answer nobody could rule on holds the interruption back a turn', lost.status === 200 && (await h.world()).flags.broken_off === undefined && (await h.world()).flags.chemist_right !== undefined, [prose(lost), prose(again)]);
}

// ── Lost, and two answers in one line ────────────────────────────────────────
{
  const g = new Game(); await g.wagered();
  const both = await g.say('the old man is a sailor and the parson is an actor', { did: { about: [...OLD.about, ...PARSON.about], answers: gave('cab_rank', 'chemist') }, judge: ['wrong', 'right'] });
  check('one line answers for both men', both.view.diary.clues.length === 2, both.view.diary.clues);
  const between = await g.hint(), closing = await g.say('well?');
  check('answered in the first minutes, nobody says the light is going', both.view.clock < 1180 && !/light was going/.test(between + prose(closing)), [both.view.clock, between, prose(closing).slice(0, 90)]);
  check('one wrong is lost', plays(closing, 'closing_lost') && !plays(closing, 'closing_won'));
  const paid = await g.say('oh dear');
  check('and the monograph is brought', plays(paid, 'paid_lost') && paid.cues.includes('pages-riffle') && !plays(paid, 'paid_won'));
  await g.say('read it');
  check('the same end', (await g.say('wait')).view.ended?.name === 'The Windows Left Open');
}

// ── Broken off ───────────────────────────────────────────────────────────────
const dusk = async (g: Game) => {
  const lamps = await g.say('talk', { did: { minutes: 15 } });
  const warned = await g.say('talk more', { did: { minutes: 20 } });
  return { lamps, warned };
};
{
  const g = new Game(); await g.wagered();
  await g.say('look at the old fellow', { did: { ...OLD, signs: ['stance'] } });
  const { lamps, warned } = await dusk(g);
  check('the lamps are lit after a quarter to eight', plays(lamps, 'lamplighter') && !prose(lamps).includes('must keep'));
  check('Holmes warns that the light is going', warned.must.length > 0 && !plays(warned, 'broken_off'), warned.must);
  check('and so does a hint', (await g.hint()).startsWith('The light was going.'));
  const off = await g.say('talk on', { did: { minutes: 20 } });
  check('then he breaks the wager off', plays(off, 'broken_off') && off.view.diary.clues.map(c => c.name).join() === 'The Wager, Unfinished', off.view.diary.clues);
  check('the strangers go, and the man at the door is there', !/old fellow|clergyman/.test(names(off.view)) && /the man at our door/.test(names(off.view)), names(off.view));
  const late = await g.say('he was an old soldier', { did: { ...OLD, answers: gave('cab_rank') }, judge: ['right'] });
  check('no answer is taken after it', (await g.world()).flags.cab_rank_settled === undefined && plays(late, 'bell'));
  const end = await g.say('wait');
  check('the same end, and what they were is never told', end.view.ended?.name === 'The Windows Left Open' && !/soldier|actor/i.test(JSON.stringify([end.view, await g.log()]).replace(/he was an old soldier/g, '')) && g.leaks.length === 0, g.leaks);
}
{
  const g = new Game(); await g.wagered();
  await g.say('an old soldier', { did: { ...OLD, answers: gave('cab_rank') }, judge: ['right'] });
  await dusk(g);
  const off = await g.say('talk on', { did: { minutes: 20 } });
  check('broken off with one answered, that one keeps his entry', plays(off, 'broken_off') && off.view.diary.clues.map(c => c.name).join() === 'The Old Soldier,The Wager, Unfinished', off.view.diary.clues);
}
{
  const g = new Game(); await g.wagered();
  await g.say('an old soldier', { did: { ...OLD, answers: gave('cab_rank') }, judge: ['right'] });
  await dusk(g);
  const last = await g.say('and the other is an actor', { did: { ...PARSON, answers: gave('chemist'), minutes: 20 }, judge: ['right'] });
  check('an answer on the very turn is ruled on first', !plays(last, 'broken_off') && last.view.diary.clues.length === 2);
  check('and the ordinary closing follows', plays(await g.say('so'), 'closing_won'));
}

// ── Left alone ───────────────────────────────────────────────────────────────
{
  const g = new Game(); await g.start();
  await g.say(null, { did: { newPeople: [GIRL] } });
  const told = await g.say(null);
  check('left alone, the evening goes on', plays(told, 'wager') && !told.feed.some(f => f.kind === 'player'));
  await g.say('soldier and actor', { did: { about: [...OLD.about, ...PARSON.about], answers: gave('cab_rank', 'chemist') }, judge: ['right', 'right'] });
  for (let i = 0; i < 3; i++) await g.say(null);
  check('and ends by itself', (await g.say(null)).view.ended?.name === 'The Windows Left Open');
}

// ── Hints ────────────────────────────────────────────────────────────────────
{
  const g = new Game(); await g.wagered();
  let got: string | true = '';
  /** Asks for as many hints as are listed, each of which must open so. */
  const starts = async (...want: string[]) => { const got: string[] = []; for (const _ of want) got.push(await g.hint()); return want.every((x, i) => got[i].startsWith(x)) || got.map(x => x.slice(0, 40)).join(' | '); };
  check('the first hints: the nearer man, the other, and the street', (got = await starts('Holmes had pointed out', 'The clergyman stood across', 'There was the whole of')) === true, got);
  await g.say('look at them', { did: { about: [...OLD.about, ...PARSON.about], passed: [{ thing: 'opera_glass', to: 'player' }], signs: ['stance', 'leg', 'paint'] } });
  check('then what the signs suggest, then the answer, then the glass again', (got = await starts('Heels together', 'I had seen that bearing', 'I had not done with the glass')) === true, got);
  await g.say('look at the book', { did: { ...PARSON, signs: ['book'] } });
  check('and his own three rungs, to the answer', (got = await starts('I turned over', 'Paint that no curate', 'Paint at the hairline')) === true, got);
}

console.info = quiet;
console.log(`\nqa:open-wager: ${fails ? `${fails} FAIL` : 'all pass'}`);
process.exit(fails ? 1 : 0);
