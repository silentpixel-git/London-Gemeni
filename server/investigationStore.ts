// Where an Investigation's Event log lives (ADR-0001). The turn endpoint only
// sees this interface: QA uses the memory store, the deployed function the
// Supabase one built with the caller's own token so RLS applies.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pathsOf, type LogEvent, type LogRow } from '../packages/schema/index.js';
import { EventPayload, WentBack } from '../packages/schema/event.js';
import { WorldEvent } from '../packages/world/schema.js';

export interface StoredInvestigation {
  storyId: string;
  name: string;
  /** The whole log as stored. The next row's seq is its length. */
  rows: LogRow[];
  /** The Events that count now: the path the player is on (packages/schema/path.ts). All either engine is given. */
  events: LogEvent[];
  /** Paths the player went back from, newest first. */
  left: LogEvent[][];
  /** When the newest row was written (ms since epoch); null for an empty log. */
  headAt: number | null;
}

/** The log moved on since it was loaded: another request appended at this seq first. */
export class SeqConflict extends Error {
  constructor(id: string, seq: number) {
    super(`investigation ${id}: seq ${seq} is already taken`);
    this.name = 'SeqConflict';
  }
}

export interface InvestigationStore {
  create(storyId: string, name: string, ownerId: string | null): Promise<{ id: string }>;
  /** null when there is no such Investigation, or the caller may not see it. */
  load(id: string): Promise<StoredInvestigation | null>;
  /** Rows carry consecutive seq values continuing the whole log; a clash throws SeqConflict, a gap any other error. */
  append(id: string, rows: LogRow[]): Promise<void>;
  /** Deletes the Investigation and its log; a missing one is not an error. */
  remove(id: string): Promise<void>;
}

const onItsPath = (rows: LogRow[]) => { const { current, left } = pathsOf(rows); return { rows, events: current, left }; };

/** `now` lets QA age the log to exercise stale-turn recovery. */
export function memoryStore(now: () => number = Date.now): InvestigationStore {
  const investigations = new Map<string, Pick<StoredInvestigation, 'storyId' | 'name' | 'rows' | 'headAt'> & { ownerId: string | null }>();
  return {
    async create(storyId, name, ownerId) {
      const id = randomUUID();
      investigations.set(id, { storyId, name, ownerId, rows: [], headAt: null });
      return { id };
    },
    async load(id) {
      const inv = investigations.get(id);
      return inv ? { storyId: inv.storyId, name: inv.name, ...onItsPath([...inv.rows]), headAt: inv.headAt } : null;
    },
    async append(id, rows) {
      const inv = investigations.get(id);
      if (!inv) throw new Error(`no investigation ${id}`);
      rows.forEach((e, i) => {
        // Mirrors the (investigation_id, seq) primary key.
        if (e.seq < inv.rows.length) throw new SeqConflict(id, e.seq);
        if (e.seq !== inv.rows.length + i) throw new Error(`seq ${e.seq} does not continue the log at ${inv.rows.length + i}`);
      });
      inv.rows.push(...rows);
      if (rows.length) inv.headAt = now();
    },
    async remove(id) {
      investigations.delete(id);
    },
  };
}

export function supabaseStore(client: SupabaseClient): InvestigationStore {
  return {
    async create(storyId, name, ownerId) {
      const { data, error } = await client
        .from('investigations')
        .insert({ owner_id: ownerId, story_id: storyId, name, status: 'active' })
        .select('id')
        .single();
      if (error) throw error;
      return { id: data.id as string };
    },
    async load(id) {
      // One call returns story, name and the whole log as a single jsonb (migration 011), so no row cap applies.
      const { data, error } = await client.rpc('load_investigation', { p_id: id });
      // 22P02: not a uuid at all, which is a miss to the caller, not a server fault.
      if (error?.code === '22P02') return null;
      if (error) throw error;
      if (!data) return null;
      const rows: LogRow[] = data.events.map((r: { seq: number; turn: number; payload: unknown }) => {
        // A World Story's log (ADR-0006) holds its own Events; the two unions share no kind.
        const p = z.union([EventPayload, WorldEvent, WentBack]).safeParse(r.payload);
        if (!p.success) throw new Error(`investigation ${id}: event seq ${r.seq} is corrupt: ${p.error.message}`);
        return { seq: r.seq, turn: r.turn, payload: p.data as EventPayload | WentBack };
      });
      return { storyId: data.story_id as string, name: data.name as string, ...onItsPath(rows), headAt: data.head_at ? Date.parse(data.head_at as string) : null };
    },
    async append(id, rows) {
      if (rows.length === 0) return;
      // Insert and last_event_seq / updated_at (the list's last-played order) in one call (migration 011).
      const { error } = await client.rpc('append_events', { p_id: id, p_events: rows });
      // 23505: unique_violation on the (investigation_id, seq) primary key.
      if (error?.code === '23505') throw new SeqConflict(id, rows[0].seq);
      if (error) throw error;
    },
    async remove(id) {
      // The events go with it (on delete cascade).
      const { error } = await client.from('investigations').delete().eq('id', id);
      if (error) throw error;
    },
  };
}
