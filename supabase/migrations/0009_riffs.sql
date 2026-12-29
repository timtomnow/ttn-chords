-- 0009 — The personal riff library (Drills & Skills → Riffs).
-- Run in the `ttn-chords` SQL editor. Additive + idempotent: creates one new
-- table and its policies; touches no existing data.
--
-- JSON-aggregate model, like setlists: the whole app Riff (instrument, bars,
-- notes with techniques) lives in `content`; the name is mirrored to `title`.
-- Riffs used in songs are COPIED into the song's own content JSON
-- (Song.riffs), so shared songs never depend on a row here.

create table if not exists public.riffs (
  id         uuid primary key,             -- app supplies the id (newId)
  user_id    uuid not null references public.profiles(id) on delete cascade,
  title      text not null,
  content    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists riffs_user_id_idx on public.riffs (user_id);

alter table public.riffs enable row level security;

-- Your own riffs only (admins too, for support).
drop policy if exists riffs_own on public.riffs;
create policy riffs_own on public.riffs
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
