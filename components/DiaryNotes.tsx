/**
 * components/DiaryNotes.tsx
 *
 * The player's own notes in the diary: the My notes panel (all of them, newest
 * first, with a box for a new one) and the notes under a person. Shown exactly
 * as written; the game never reads them.
 */

import React, { useId, useState } from 'react';
import type { Note } from '../services/NotesRepository';
import type { Notes } from '../hooks/useNotes';

const MAX_LENGTH = 4000; // the table's own limit (014_notes.sql)

const action = 'py-1.5 text-[13px] font-semibold text-lb-primary/70 hover:text-lb-accent-ink underline-offset-4 hover:underline rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-lb-accent disabled:opacity-50';

/** A box to write in. `draft` names its unsaved text, which outlives the box. */
const NoteBox: React.FC<{
  notes: Notes;
  draft: string;
  label: string;
  /** False for the box that is always there. */
  closes?: boolean;
  save: (text: string) => Promise<boolean>;
}> = ({ notes, draft, label, closes = true, save }) => {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = notes.drafts[draft] ?? '';

  const submit = async () => {
    setSaving(true);
    setFailed(false);
    const saved = await save(text.trim());
    setSaving(false);
    if (saved) notes.setDraft(draft, null);
    else setFailed(true);
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea
        id={id}
        value={text}
        onChange={e => notes.setDraft(draft, e.target.value)}
        readOnly={saving}
        maxLength={MAX_LENGTH}
        rows={3}
        autoFocus={closes}
        placeholder="Write a note"
        className="w-full resize-y [field-sizing:content] min-h-[5.25rem] max-h-72 px-3.5 py-2.5 bg-lb-primary/[0.04] border border-lb-primary/30 rounded-lg text-[16px] leading-relaxed text-lb-primary placeholder:text-lb-primary/60 focus:outline-none focus:border-lb-accent"
      />
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={submit}
          disabled={saving || !text.trim()}
          className="px-3.5 py-2 bg-lb-primary text-lb-bg text-[13px] font-bold rounded-md pressable disabled:opacity-50"
        >
          Save note
        </button>
        {closes && <button type="button" onClick={() => notes.setDraft(draft, null)} disabled={saving} className={action}>Cancel</button>}
        <p role="status" className="m-0 text-[14px] text-lb-primary/90">{failed && 'Not saved. Your words are still here; try again.'}</p>
      </div>
    </div>
  );
};

const NoteItem: React.FC<{ notes: Notes; note: Note; about: string | null }> = ({ notes, note, about }) => {
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const draft = `note:${note.id}`;

  const remove = async () => {
    setDeleting(true);
    setFailed(false);
    if (await notes.remove(note.id)) return; // gone, and this with it
    setDeleting(false);
    setAsking(false);
    setFailed(true);
  };

  return (
    <li className="flex flex-col gap-1 pl-3.5 border-l-2 border-lb-accent/60">
      {about && <p className="m-0 text-[13px] text-lb-primary/70">{about}</p>}
      {notes.drafts[draft] !== undefined ? (
        <NoteBox notes={notes} draft={draft} label="Edit note" save={text => notes.edit(note.id, text)} />
      ) : (
        <>
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[16px] leading-relaxed text-lb-primary">{note.text}</p>
          <div className="flex items-center gap-4">
            {asking ? (
              <>
                <span className="text-[13px] text-lb-primary/70">Delete this note?</span>
                <button type="button" onClick={remove} disabled={deleting} className={action}>Yes</button>
                <button type="button" onClick={() => setAsking(false)} disabled={deleting} autoFocus className={action}>No</button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => notes.setDraft(draft, note.text)} className={action}>Edit</button>
                <button type="button" onClick={() => setAsking(true)} className={action}>Delete</button>
              </>
            )}
            <p role="status" className="m-0 text-[14px] text-lb-primary/90">{failed && 'Not deleted. Try again.'}</p>
          </div>
        </>
      )}
    </li>
  );
};

/** Every note, newest first. */
export const NotesPanel: React.FC<{ notes: Notes }> = ({ notes }) => {
  if (notes.state === 'loading') return <p role="status" className="m-0 text-[15px] text-lb-primary/70">Fetching your notes…</p>;
  if (notes.state === 'failed') return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p className="m-0 text-[16px] text-lb-primary">Your notes could not be loaded.</p>
      <button type="button" onClick={notes.reload} className="px-3.5 py-2 border border-lb-primary/30 text-[13px] font-bold rounded-md hover:border-lb-accent pressable">Try again</button>
    </div>
  );
  return (
    <div className="flex flex-col gap-7">
      <NoteBox notes={notes} draft="new" label="New note" closes={false} save={text => notes.add(text, null)} />
      {notes.notes.length > 0 && (
        <ul className="list-none m-0 p-0 flex flex-col gap-5">
          {notes.notes.map(n => <NoteItem key={n.id} notes={notes} note={n} about={n.personName} />)}
        </ul>
      )}
    </div>
  );
};

/** What the player wrote about one person, under what that person has told. */
export const PersonNotes: React.FC<{ notes: Notes; person: { id: string; name: string } }> = ({ notes, person }) => {
  if (notes.state !== 'ready') return null; // My notes says why
  const about = notes.notes.filter(n => n.personId === person.id);
  const draft = `person:${person.id}`;
  const renamed = (n: Note) => n.personName && n.personName.toLowerCase() !== person.name.toLowerCase();
  return (
    <div className="mt-2 flex flex-col items-start gap-3 [&>*]:w-full">
      {about.length > 0 && (
        <ul aria-label="Your notes" className="list-none m-0 p-0 flex flex-col gap-3">
          {about.map(n => <NoteItem key={n.id} notes={notes} note={n} about={renamed(n) ? `Written about ${n.personName}` : null} />)}
        </ul>
      )}
      {notes.drafts[draft] !== undefined
        ? <NoteBox notes={notes} draft={draft} label={`Note about ${person.name}`} save={text => notes.add(text, person)} />
        : <button type="button" onClick={() => notes.setDraft(draft, '')} className={`${action} !w-auto`}>Add a note<span className="sr-only"> about {person.name}</span></button>}
    </div>
  );
};
