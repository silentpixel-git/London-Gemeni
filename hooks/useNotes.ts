/**
 * hooks/useNotes.ts
 *
 * The player's own notes on the open Investigation. They belong to the
 * Investigation and not to a moment of it, so going back changes nothing here.
 * What is being written lives here too, so closing the diary, or a save that
 * fails, never loses it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { NotesRepository, type Note } from '../services/NotesRepository';

export function useNotes(investigationId: string | null) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Unsaved text by box: `new`, `person:<id>`, `note:<id>`. A box is open while it has an entry. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);
  const openId = useRef(investigationId);
  openId.current = investigationId;

  useEffect(() => { setNotes([]); setDrafts({}); }, [investigationId]);

  useEffect(() => {
    if (!investigationId) return;
    let stale = false;
    setState('loading');
    NotesRepository.list(investigationId).then(
      found => { if (!stale) { setNotes(found); setState('ready'); } },
      err => { console.error('notes:', err); if (!stale) setState('failed'); },
    );
    return () => { stale = true; };
  }, [investigationId, attempt]);

  const setDraft = useCallback((key: string, text: string | null) => setDrafts(prev => {
    if (text !== null) return { ...prev, [key]: text };
    const { [key]: _done, ...rest } = prev;
    return rest;
  }), []);

  /** Runs a write; its result is shown only if the same Investigation is still open. False when it failed. */
  const write = useCallback(async <T,>(run: () => Promise<T>, show: (result: T) => void): Promise<boolean> => {
    const id = openId.current;
    try {
      const result = await run();
      if (openId.current !== id) return false;
      show(result);
      return true;
    } catch (err) {
      console.error('notes:', err);
      return false;
    }
  }, []);

  const add = useCallback((text: string, person: { id: string; name: string } | null) => write(
    () => NotesRepository.add(openId.current!, text, person),
    note => setNotes(prev => [note, ...prev]),
  ), [write]);
  const edit = useCallback((id: string, text: string) => write(
    () => NotesRepository.edit(id, text),
    note => setNotes(prev => prev.map(n => (n.id === id ? note : n))),
  ), [write]);
  const remove = useCallback((id: string) => write(
    () => NotesRepository.remove(id),
    () => setNotes(prev => prev.filter(n => n.id !== id)),
  ), [write]);
  const reload = useCallback(() => setAttempt(n => n + 1), []);

  return { notes, state, drafts, setDraft, add, edit, remove, reload };
}

export type Notes = ReturnType<typeof useNotes>;
