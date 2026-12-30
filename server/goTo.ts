// Going back, and returning to what was left (TURN.md): the parts both engines share. A move is one row, WentBack;
// what counts after it is worked out when the log is loaded (packages/schema/path.ts).
import { canGoTo, type FeedItem, type LeftPath, type LogEvent } from '../packages/schema/index.js';
import type { InvestigationStore, StoredInvestigation } from './investigationStore.js';

/** Move the story to the end of row `to`. False when there is no such moment. Already there: nothing is written, so a second press costs nothing. */
export async function moveTo(store: InvestigationStore, id: string, inv: StoredInvestigation, to: number): Promise<boolean> {
  if (!canGoTo(inv.rows, to)) return false;
  if (inv.events.at(-1)?.seq !== to) {
    await store.append(id, [{ seq: inv.rows.length, turn: inv.rows.find(r => r.seq === to)!.turn, payload: { kind: 'WentBack', to } }]);
  }
  return true;
}
export const NO_SUCH_MOMENT = 'there is no such moment in this investigation';

/** Each player line of the feed with the row going back to it leads to. `backs`: one for each, in order (backs, path.ts). */
export function withBacks(feed: FeedItem[], backs: number[]): FeedItem[] {
  let i = 0;
  return feed.map(f => (f.kind === 'player' && i < backs.length ? { ...f, back: backs[i++] } : f));
}

/** The paths left behind, as the player knows them: the clock they stopped at and the last line typed there. */
export function leftPaths(left: LogEvent[][], clockAt: (path: LogEvent[]) => number): LeftPath[] {
  return left.map(path => {
    const texts = path.flatMap(e => { const p = e.payload as { kind: string; text?: string | null }; return (p.kind === 'TurnReceived' || p.kind === 'WorldTurned') && p.text ? [p.text] : []; });
    return { to: path.at(-1)!.seq, clock: clockAt(path), line: texts.at(-1) ?? null };
  });
}
