-- Migration 013: The game starts in dark mode
-- London Bleeds: The Whitechapel Diaries
--
-- Run in: Supabase Dashboard → SQL Editor
--
-- New profiles start dark. Existing 'light' rows move too: 'light' was the
-- column default, so a row cannot say whether anyone chose it. 'auto' stays.

ALTER TABLE public.profiles ALTER COLUMN theme_preference SET DEFAULT 'dark';

UPDATE public.profiles SET theme_preference = 'dark' WHERE theme_preference = 'light';
