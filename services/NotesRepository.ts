// The player's own diary notes (supabase/migrations/014_notes.sql), read and
// written straight from the browser under RLS (the Investigation's owner only).
// They never go through POST /api/turn: neither engine nor the AI sees them.
import { supabase } from '../supabase';

export interface Note {
  id: string;
  /** Who it is about; null for a note about nothing in particular. */
  personId: string | null;
  /** The name the player knew them by when it was written. */
  personName: string | null;
  text: string;
  createdAt: string;
}

const COLUMNS = 'id, person_id, person_name, text, created_at';
type Row = { id: string; person_id: string | null; person_name: string | null; text: string; created_at: string };
const noteOf = (r: Row): Note => ({ id: r.id, personId: r.person_id, personName: r.person_name, text: r.text, createdAt: r.created_at });

export const NotesRepository = {
  /** Newest first. */
  async list(investigationId: string): Promise<Note[]> {
    const { data, error } = await supabase
      .from('notes')
      .select(COLUMNS)
      .eq('investigation_id', investigationId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map(noteOf);
  },

  async add(investigationId: string, text: string, person: { id: string; name: string } | null): Promise<Note> {
    const { data, error } = await supabase
      .from('notes')
      .insert({ investigation_id: investigationId, text, person_id: person?.id ?? null, person_name: person?.name ?? null })
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return noteOf(data);
  },

  async edit(id: string, text: string): Promise<Note> {
    const { data, error } = await supabase
      .from('notes')
      .update({ text, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select(COLUMNS)
      .single();
    if (error) throw error;
    return noteOf(data);
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('notes').delete().eq('id', id);
    if (error) throw error;
  },
};
