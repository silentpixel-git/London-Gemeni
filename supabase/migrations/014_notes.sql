-- ============================================================
-- Migration 014: The player's own notes
-- London Bleeds: The Whitechapel Diaries
-- ============================================================
-- Run this in your Supabase SQL Editor or via the Supabase CLI.
-- The diary's "My notes" (services/NotesRepository.ts). This migration:
--   1. Creates notes: what the player writes, about one person or about
--      nothing in particular. Written and read by the browser; the turn
--      endpoint and the AI never see them. They belong to the
--      Investigation, not to a moment of it, so going back keeps them.
--   2. Owner-scoped RLS: a note is readable and writable only by the
--      owner of the Investigation it belongs to
-- Until it is run, "My notes" says the notes could not be loaded;
-- everything else works.
--
-- IDEMPOTENT: Safe to run multiple times.
-- NOTE: PostgreSQL does not support CREATE POLICY IF NOT EXISTS — we drop+recreate.
-- ============================================================


-- ============================================================
-- 1. NOTES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.notes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid        NOT NULL REFERENCES public.investigations (id) ON DELETE CASCADE,
  person_id        text,
  -- The name the player knew them by when the note was written: an id can mean someone else after going back.
  person_name      text,
  text             text        NOT NULL CHECK (length(btrim(text)) > 0 AND length(text) <= 4000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notes_investigation_id_idx ON public.notes (investigation_id);

COMMENT ON TABLE public.notes IS 'The player''s own diary notes, per investigation. Never sent to the turn endpoint or the AI.';


-- ============================================================
-- 2. RLS AND GRANTS: THE INVESTIGATION'S OWNER ONLY
-- (WITH CHECK also stops a note being moved to another player's
-- investigation)
-- ============================================================

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notes: owner can all" ON public.notes;
CREATE POLICY "notes: owner can all"
  ON public.notes FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.investigations
      WHERE investigations.id = notes.investigation_id
        AND investigations.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.investigations
      WHERE investigations.id = notes.investigation_id
        AND investigations.owner_id = auth.uid()
    )
  );

-- Guests are anonymous users, who have the `authenticated` role.
REVOKE ALL ON public.notes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notes TO authenticated;


-- ============================================================
-- Done.
-- ============================================================
