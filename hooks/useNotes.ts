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

function without<T>(from: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = from;
  return rest;
}

export function useNotes(investigationId: string | null) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Unsaved text by box: `new`, `person:<id>`, `note:<id>`. A box is open while it has an entry. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** By the same names: a save on its way, or one that failed. Here and not in the box, which goes when the diary closes. */
  const [saves, setSaves] = useState<Record<string, 'saving' | 'failed'>>({});
  const [attempt, setAttempt] = useState(0);
  const openId = useRef(investigationId);
  openId.current = investigationId;

  useEffect(() => { setNotes([]); setDrafts({}); setSaves({}); }, [investigationId]);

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

  /** `null` closes the box. */
  const setDraft = useCallback((key: string, text: string | null) => {
    if (text !== null) { setDrafts(prev => ({ ...prev, [key]: text })); return; }
    setDrafts(prev => without(prev, key));
    setSaves(prev => without(prev, key));
  }, []);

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

  /** Saves what is in a box and closes it, or keeps it with the failure. */
  const save = useCallback(async (key: string, run: () => Promise<boolean>) => {
    const id = openId.current;
    setSaves(prev => ({ ...prev, [key]: 'saving' }));
    const saved = await run();
    if (openId.current !== id) return;
    if (saved) setDraft(key, null);
    else setSaves(prev => ({ ...prev, [key]: 'failed' }));
  }, [setDraft]);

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

  return { notes, state, drafts, setDraft, saves, save, add, edit, remove, reload };
}

export type Notes = ReturnType<typeof useNotes>;
