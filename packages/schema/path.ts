// The path through an Investigation's log. Rows are only ever added (ADR-0001), so going back adds one too: WentBack,
// after which the story goes on from an earlier row. The Events that count now are the current path; what was played
// beyond that row is a path left behind, which can be returned to. The engines are given the current path and nothing else.
import type { LogEvent, LogRow } from './event.js';

/** `current`: the Events that count now. `left`: every path left behind, whole, the one with the newest last row first. */
export function pathsOf(rows: LogRow[]): { current: LogEvent[]; left: LogEvent[][] } {
  const at = new Map<number, LogEvent>(), before = new Map<number, number>(), goneOnFrom = new Set<number>();
  let tip = -1;
  for (const row of rows) {
    if (row.payload.kind === 'WentBack') { tip = row.payload.to; continue; }
    at.set(row.seq, row as LogEvent);
    before.set(row.seq, tip);
    goneOnFrom.add(tip);
    tip = row.seq;
  }
  const to = (end: number): LogEvent[] => {
    const path: LogEvent[] = [];
    for (let seq = end; at.has(seq); seq = before.get(seq)!) path.push(at.get(seq)!);
    return path.reverse();
  };
  return { current: to(tip), left: [...at.keys()].filter(seq => seq !== tip && !goneOnFrom.has(seq)).reverse().map(to) };
}

/** A turn's last rows are its Narrated and Observations; a hint, and any row of a World Story, stands alone. Anything else last means a turn is open. */
const CLOSING = new Set(['Narrated', 'ObservationRecorded', 'HintShown', 'WorldStarted', 'WorldTurned', 'WorldHint']);
export const closesTurn = (payload: { kind: string }): boolean => CLOSING.has(payload.kind);

/** Whether the story can go on from this row: it is the last of a finished turn, or a hint. */
export function canGoTo(rows: LogRow[], to: number): boolean {
  const i = rows.findIndex(r => r.seq === to);
  return i >= 0 && closesTurn(rows[i].payload) && rows[i + 1]?.payload.kind !== 'ObservationRecorded';
}

/** For each line the player typed on this path, in order: the row before it, which is where going back to it leads. */
export function backs(path: LogEvent[]): number[] {
  return path.flatMap((e, i) => {
    const p = e.payload as { kind: string; text?: string | null };
    return i > 0 && (p.kind === 'TurnReceived' || (p.kind === 'WorldTurned' && p.text !== null)) ? [path[i - 1].seq] : [];
  });
}
