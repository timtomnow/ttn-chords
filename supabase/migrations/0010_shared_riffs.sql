-- 0010 — Shared riffs: admins can share a riff with everyone (signed-in users
-- AND guests), shown under Drills & Skills → Riffs. Run in the `ttn-chords`
-- SQL editor AFTER 0009. Additive + idempotent: adds one column (default
-- false, so every existing riff stays private), a guard trigger, and replaces
-- the riffs policies. No data is changed or removed.

alter table public.riffs add column if not exists shared boolean not null default false;
create index if not exists riffs_shared_idx on public.riffs (shared) where shared;

-- Only admins may share / unshare (same pattern as profiles.role).
create or replace function public.guard_riff_shared()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.shared and not public.is_admin() then
      raise exception 'Only admins can share riffs';
    end if;
  elsif new.shared is distinct from old.shared and not public.is_admin() then
    raise exception 'Only admins can share riffs';
  end if;
  return new;
end;
$$;

drop trigger if exists riffs_guard_shared on public.riffs;
create trigger riffs_guard_shared
  before insert or update on public.riffs
  for each row execute function public.guard_riff_shared();

-- Read: shared riffs (everyone, anon included), your own, or admin.
-- Write: your own, or admin. (Replaces 0009's single riffs_own policy.)
drop policy if exists riffs_own on public.riffs;
drop policy if exists riffs_select on public.riffs;
drop policy if exists riffs_write on public.riffs;

create policy riffs_select on public.riffs
  for select using (shared or user_id = auth.uid() or public.is_admin());

create policy riffs_write on public.riffs
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
