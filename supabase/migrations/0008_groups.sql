-- 0008 — Groups: songs linked into access-controlled groups (no copies), the
-- built-in "Everyone" group, and share links (QR codes).
-- Run in the `ttn-chords` SQL editor AFTER 0007.
--
-- What changes (idempotent; no rows deleted. Existing data touched: owner-less
-- bundle songs get is_library = true, plus the link backfills below; and the
-- songs.bundle_id FK becomes ON DELETE SET NULL, so deleting a group never
-- deletes songs):
--   * A group IS a bundle. bundles gains: visibility ('public' = everyone incl.
--     guests, 'restricted' = only people with access), listed (shown in the
--     Store), is_default (the "Everyone" group approvals go to by default).
--   * bundle_songs links songs to groups (many-to-many). Shared songs are
--     owner-less `songs` rows; one song can sit in several groups and an edit
--     shows everywhere. Backfill: every existing bundle song gets a link to
--     its bundle; every 0007 Library song gets a link to "Everyone".
--   * Reading a shared song = it's linked into a public group, or a group the
--     user has an entitlement for. This REPLACES 0007's songs_library_select
--     (Library-by-flag) with group-based access. Existing songs_select (owner /
--     admin / legacy bundle_id) is untouched.
--   * group_links: one secret share token per group (admin-only table — the
--     bundles table is readable by everyone, so the token can't live there).
--     group_by_token() lets anyone holding the link see that group's songs;
--     join_group_by_token() gives a signed-in user lasting access
--     (entitlements.source gains 'link').
--   * approve_submission(id, groups[]) publishes into the chosen groups
--     (default: Everyone). The 0007 one-argument version is dropped (a
--     function, not data).
--   * storefront_bundles / bundle_song_titles read the links and skip groups
--     not listed in the Store.

-- ── Groups = bundles, with access settings ──────────────────────────────────
alter table public.bundles add column if not exists visibility text not null default 'restricted';
alter table public.bundles drop constraint if exists bundles_visibility_check;
alter table public.bundles add constraint bundles_visibility_check
  check (visibility in ('public', 'restricted'));
alter table public.bundles add column if not exists listed boolean not null default true;
alter table public.bundles add column if not exists is_default boolean not null default false;
create unique index if not exists bundles_one_default on public.bundles (is_default) where is_default;

-- The "Everyone" group (public, not in the Store, the default for approvals).
insert into public.bundles (title, description, price_cents, is_active, visibility, listed, is_default)
select 'Everyone', 'Songs every user can play, guests included.', 0, true, 'public', false, true
where not exists (select 1 from public.bundles where is_default);

-- ── Song ↔ group links ──────────────────────────────────────────────────────
create table if not exists public.bundle_songs (
  bundle_id uuid not null references public.bundles(id) on delete cascade,
  song_id   uuid not null references public.songs(id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (bundle_id, song_id)
);
create index if not exists bundle_songs_song_idx on public.bundle_songs (song_id);

-- Older bundle songs are shared songs too: mark them (sets the is_library flag
-- on existing owner-less bundle rows — the only existing data this touches),
-- and stop "delete bundle" from deleting them: the FK now detaches instead of
-- cascading, so deleting a group only unlinks its songs.
update public.songs set is_library = true
where owner_id is null and bundle_id is not null and not is_library;
alter table public.songs drop constraint if exists songs_bundle_id_fkey;
alter table public.songs add constraint songs_bundle_id_fkey
  foreign key (bundle_id) references public.bundles(id) on delete set null;

-- Backfill: existing bundle songs → links; 0007 Library songs → Everyone.
insert into public.bundle_songs (bundle_id, song_id)
select s.bundle_id, s.id from public.songs s where s.bundle_id is not null
on conflict do nothing;
insert into public.bundle_songs (bundle_id, song_id)
select (select id from public.bundles where is_default), s.id
from public.songs s where s.is_library
on conflict do nothing;

-- ── Access helpers (SECURITY DEFINER: read entitlements/links under RLS) ───
create or replace function public.can_access_group(p_bundle uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.bundles b
    where b.id = p_bundle
      and (b.visibility = 'public'
           or exists (select 1 from public.entitlements e
                      where e.bundle_id = b.id and e.user_id = auth.uid()))
  );
$$;

create or replace function public.can_read_shared_song(p_song uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.bundle_songs bs
    where bs.song_id = p_song and public.can_access_group(bs.bundle_id)
  );
$$;

alter table public.bundle_songs enable row level security;

drop policy if exists bundle_songs_select on public.bundle_songs;
create policy bundle_songs_select on public.bundle_songs
  for select using (public.is_admin() or public.can_access_group(bundle_id));

drop policy if exists bundle_songs_admin_write on public.bundle_songs;
create policy bundle_songs_admin_write on public.bundle_songs
  for all using (public.is_admin()) with check (public.is_admin());

-- Shared songs: readable through a group you can access (anon included).
drop policy if exists songs_library_select on public.songs;
drop policy if exists songs_group_select on public.songs;
create policy songs_group_select on public.songs
  for select using (owner_id is null and public.can_read_shared_song(id));

-- ── Share links ─────────────────────────────────────────────────────────────
create table if not exists public.group_links (
  bundle_id  uuid primary key references public.bundles(id) on delete cascade,
  token      text not null unique check (length(token) >= 16),
  created_at timestamptz not null default now()
);
alter table public.group_links enable row level security;
drop policy if exists group_links_admin on public.group_links;
create policy group_links_admin on public.group_links
  for all using (public.is_admin()) with check (public.is_admin());

-- Everything a share link opens: the group and its songs. Anyone with the
-- token (guests included); an unknown token returns nothing.
create or replace function public.group_by_token(p_token text)
returns table (
  group_id uuid, group_title text, group_description text,
  song_id uuid, song_title text, content jsonb
)
language sql
security definer
set search_path = public
stable
as $$
  select b.id, b.title, b.description, s.id, s.title, s.content
  from public.group_links l
  join public.bundles b on b.id = l.bundle_id
  left join public.bundle_songs bs on bs.bundle_id = b.id
  left join public.songs s on s.id = bs.song_id
  where l.token = p_token
  order by s.title;
$$;

-- Signed-in users: keep the group (an entitlement, source 'link').
alter table public.entitlements drop constraint if exists entitlements_source_check;
alter table public.entitlements add constraint entitlements_source_check
  check (source in ('purchase', 'code', 'admin_grant', 'link'));

create or replace function public.join_group_by_token(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  gid uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to keep this group';
  end if;
  select bundle_id into gid from public.group_links where token = p_token;
  if gid is null then
    raise exception 'This link is no longer valid';
  end if;
  insert into public.entitlements (user_id, bundle_id, source)
  values (auth.uid(), gid, 'link')
  on conflict (user_id, bundle_id) do nothing;
  return gid;
end;
$$;

grant execute on function public.group_by_token(text) to anon, authenticated;
grant execute on function public.join_group_by_token(text) to authenticated;
grant execute on function public.can_access_group(uuid) to anon, authenticated;
grant execute on function public.can_read_shared_song(uuid) to anon, authenticated;

-- ── Approval into groups ────────────────────────────────────────────────────
drop function if exists public.approve_submission(uuid);
create or replace function public.approve_submission(p_id uuid, p_bundle_ids uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.song_submissions;
  lib_id uuid;
  targets uuid[];
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve songs';
  end if;
  select * into s from public.song_submissions where id = p_id for update;
  if not found then
    raise exception 'Submission not found';
  end if;
  targets := coalesce(nullif(p_bundle_ids, '{}'), array(select id from public.bundles where is_default));

  -- An update of a song approved before replaces that shared copy.
  select ps.library_song_id into lib_id
  from public.song_submissions ps
  join public.songs lib on lib.id = ps.library_song_id and lib.owner_id is null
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

  insert into public.bundle_songs (bundle_id, song_id)
  select t, lib_id from unnest(targets) t
  on conflict do nothing;

  update public.song_submissions
  set status = 'approved', library_song_id = lib_id,
      reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_id;
  return lib_id;
end;
$$;
grant execute on function public.approve_submission(uuid, uuid[]) to authenticated;

-- ── Store reads through the links; unlisted groups stay out of it ──────────
create or replace function public.storefront_bundles()
returns table (
  id              uuid,
  title           text,
  description     text,
  price_cents     integer,
  square_link_url text,
  song_count      bigint
)
language sql
security definer
set search_path = public
stable
as $$
  select b.id, b.title, b.description, b.price_cents, b.square_link_url,
         (select count(*) from public.bundle_songs bs where bs.bundle_id = b.id) as song_count
  from public.bundles b
  where b.is_active and b.listed
  order by b.created_at;
$$;

create or replace function public.bundle_song_titles(p_bundle_id uuid)
returns table (id uuid, title text)
language sql
security definer
set search_path = public
stable
as $$
  select s.id, s.title
  from public.bundle_songs bs
  join public.songs s on s.id = bs.song_id
  join public.bundles b on b.id = bs.bundle_id
  where bs.bundle_id = p_bundle_id and b.is_active
  order by s.title;
$$;
