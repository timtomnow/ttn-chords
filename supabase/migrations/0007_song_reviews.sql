-- 0007 — Song submissions, review, and the shared Library.
-- Run in the `ttn-chords` SQL editor after 0001–0006. Additive and idempotent:
-- new tables/columns/functions only; the one constraint change WIDENS
-- songs_owner_or_bundle (no existing row can fail it). No data is rewritten.
--
-- Flow
--   * Anyone (signed-in user OR guest) submits a SNAPSHOT of one of their songs
--     → song_submissions (status 'pending'). Guests insert as the anon role with
--     submitter_id NULL.
--   * At most 10 submissions "under review" (pending or changes_requested) per
--     submitter; all guests share ONE bucket of 10. Enforced by a trigger, so
--     the browser can't get around it.
--   * An admin reviews: approve (approve_submission RPC → a Library song),
--     deny, or — signed-in submissions only — request changes and comment
--     (submission_comments). The submitter can reply and resubmit (update the
--     snapshot back to 'pending').
--   * Library songs are rows in `songs` with is_library = true and no owner:
--     readable by everyone, incl. logged-out guests; written only by admins.

-- ── Library columns on songs ────────────────────────────────────────────────
alter table public.songs add column if not exists is_library boolean not null default false;
-- The submitter's song id this Library song came from (hides the duplicate in
-- their own list; lets an approved update replace the Library copy).
alter table public.songs add column if not exists origin_song_id uuid;
create index if not exists songs_library_idx on public.songs (is_library) where is_library;

-- Widen: a song is personal, bundle content, OR a Library song.
alter table public.songs drop constraint if exists songs_owner_or_bundle;
alter table public.songs add constraint songs_owner_or_bundle
  check (owner_id is not null or bundle_id is not null or is_library);

-- Everyone (anon included — no `to` clause) may read Library songs.
drop policy if exists songs_library_select on public.songs;
create policy songs_library_select on public.songs
  for select using (is_library);
-- (Writes stay with songs_admin_write; owners can't flip is_library because
--  songs_owner_write requires owner_id = auth.uid() and Library rows have none.)

-- ── Submissions ─────────────────────────────────────────────────────────────
create table if not exists public.song_submissions (
  id              uuid primary key default gen_random_uuid(),
  -- The submitter's own song id (cloud row id, or a guest's local id).
  song_id         uuid not null,
  -- NULL = submitted as a guest.
  submitter_id    uuid references public.profiles(id) on delete cascade,
  title           text not null,
  artist          text,
  content         jsonb not null,
  status          text not null default 'pending'
                  check (status in ('pending', 'changes_requested', 'approved', 'denied')),
  library_song_id uuid references public.songs(id) on delete set null,
  reviewed_by     uuid references public.profiles(id) on delete set null,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- A song aggregate is small; refuse anything absurd (abuse guard).
  constraint song_submissions_content_size check (octet_length(content::text) < 1000000)
);
create index if not exists song_submissions_status_idx on public.song_submissions (status, created_at);
create index if not exists song_submissions_submitter_idx on public.song_submissions (submitter_id, status);

alter table public.song_submissions enable row level security;

-- READ: your own; admins all. (Guests can't read rows — they check status via
-- submission_statuses() with the ids they were given.)
drop policy if exists song_submissions_select on public.song_submissions;
create policy song_submissions_select on public.song_submissions
  for select using (
    (submitter_id is not null and submitter_id = auth.uid()) or public.is_admin()
  );

-- INSERT: a signed-in user as themselves, or a guest (no session) as NULL;
-- always 'pending' and never pre-reviewed.
drop policy if exists song_submissions_insert on public.song_submissions;
create policy song_submissions_insert on public.song_submissions
  for insert with check (
    status = 'pending'
    and library_song_id is null and reviewed_by is null and reviewed_at is null
    and (
      (auth.uid() is null and submitter_id is null)
      or (auth.uid() is not null and submitter_id = auth.uid())
    )
  );

-- UPDATE (submitter): resubmit your own while it's still in review — the row
-- goes back to 'pending'; you can't approve it or touch review fields.
drop policy if exists song_submissions_resubmit on public.song_submissions;
create policy song_submissions_resubmit on public.song_submissions
  for update using (
    submitter_id = auth.uid() and status in ('pending', 'changes_requested')
  ) with check (
    submitter_id = auth.uid() and status = 'pending'
    and library_song_id is null and reviewed_by is null
  );

-- Admins: everything (deny, request changes, delete).
drop policy if exists song_submissions_admin on public.song_submissions;
create policy song_submissions_admin on public.song_submissions
  for all using (public.is_admin()) with check (public.is_admin());

-- The under-review limit. SECURITY DEFINER so it counts rows the caller can't
-- see (other guests' submissions).
create or replace function public.enforce_submission_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  open_count integer;
begin
  -- Every write is stamped (decisions, resubmits), so "latest" means latest.
  new.updated_at := now();
  -- The limit applies only when a row enters review (insert, or a denied /
  -- approved one reopened).
  if tg_op = 'UPDATE' and old.status in ('pending', 'changes_requested') then
    return new;
  end if;
  if new.status not in ('pending', 'changes_requested') then
    return new;
  end if;
  select count(*) into open_count
  from public.song_submissions
  where status in ('pending', 'changes_requested')
    and submitter_id is not distinct from new.submitter_id
    and id <> new.id;
  if open_count >= 10 then
    raise exception 'too_many_under_review'
      using hint = 'At most 10 songs can be under review at once.';
  end if;
  return new;
end;
$$;

drop trigger if exists song_submissions_limit on public.song_submissions;
create trigger song_submissions_limit
  before insert or update on public.song_submissions
  for each row execute function public.enforce_submission_limit();

-- ── Comments (signed-in submissions only) ───────────────────────────────────
create table if not exists public.submission_comments (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.song_submissions(id) on delete cascade,
  author_id     uuid not null references public.profiles(id) on delete cascade,
  body          text not null check (length(body) between 1 and 4000),
  created_at    timestamptz not null default now()
);
create index if not exists submission_comments_sub_idx
  on public.submission_comments (submission_id, created_at);

alter table public.submission_comments enable row level security;

-- READ: the submitter of that submission, or admins.
drop policy if exists submission_comments_select on public.submission_comments;
create policy submission_comments_select on public.submission_comments
  for select using (
    public.is_admin() or exists (
      select 1 from public.song_submissions s
      where s.id = submission_id and s.submitter_id = auth.uid()
    )
  );

-- INSERT: as yourself, on a signed-in submission you made (or any, as admin).
-- Guest submissions (submitter_id NULL) never take comments.
drop policy if exists submission_comments_insert on public.submission_comments;
create policy submission_comments_insert on public.submission_comments
  for insert with check (
    author_id = auth.uid() and exists (
      select 1 from public.song_submissions s
      where s.id = submission_id
        and s.submitter_id is not null
        and (s.submitter_id = auth.uid() or public.is_admin())
    )
  );

drop policy if exists submission_comments_admin_delete on public.submission_comments;
create policy submission_comments_admin_delete on public.submission_comments
  for delete using (public.is_admin());

-- ── RPCs ────────────────────────────────────────────────────────────────────

-- Approve: publish the snapshot as a Library song (or update the Library copy
-- an earlier approval of the same song by the same submitter created), in one
-- transaction. Admin only. Returns the Library song id.
create or replace function public.approve_submission(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.song_submissions;
  lib_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve songs';
  end if;
  select * into s from public.song_submissions where id = p_id for update;
  if not found then
    raise exception 'Submission not found';
  end if;

  select ps.library_song_id into lib_id
  from public.song_submissions ps
  join public.songs lib on lib.id = ps.library_song_id and lib.is_library
  where ps.song_id = s.song_id
    and ps.status = 'approved'
    and ps.submitter_id is not distinct from s.submitter_id
    and ps.id <> s.id
  order by ps.reviewed_at desc
  limit 1;

  if lib_id is null then
    lib_id := gen_random_uuid();
    insert into public.songs (id, owner_id, bundle_id, title, content, is_library, origin_song_id)
    values (lib_id, null, null, s.title,
            jsonb_set(s.content, '{id}', to_jsonb(lib_id::text)), true, s.song_id);
  else
    update public.songs
    set title = s.title,
        content = jsonb_set(s.content, '{id}', to_jsonb(lib_id::text))
    where id = lib_id;
  end if;

  update public.song_submissions
  set status = 'approved', library_song_id = lib_id,
      reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_id;
  return lib_id;
end;
$$;

-- Status lookup for guests (who can't read submission rows): only the ids they
-- hold, and only non-sensitive fields.
create or replace function public.submission_statuses(p_ids uuid[])
returns table (id uuid, song_id uuid, status text, updated_at timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select s.id, s.song_id, s.status, s.updated_at
  from public.song_submissions s
  where s.id = any(p_ids);
$$;

grant execute on function public.submission_statuses(uuid[]) to anon, authenticated;
grant execute on function public.approve_submission(uuid) to authenticated;
