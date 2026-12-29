// The riff library (Drills & Skills → Riffs), backed by Supabase. Same
// JSON-aggregate model as setlists: the whole app Riff lives in `content`, the
// name is mirrored to `title`, and `shared` is its own column (migration 0010).
//
// Two lists:
//  * riffsList       — MY riffs. Signed in: my `riffs` rows. Guest: the local
//                      Dexie `riffs` table.
//  * sharedRiffsList — riffs an admin has shared with everyone (minus my own,
//                      which already show in my list). Read by everyone,
//                      guests included (RLS: `shared` rows are public).
//
// Songs never reference these rows: a riff used in a song is COPIED into
// `Song.riffs`, so shared songs carry their riffs to everyone.

import { useMemo } from 'react';
import { supabase } from '@/lib/supabase/client';
import { db } from '@/db/schema';
import { newId } from '@/lib/id';
import { copyRiff, newRiff, normalizeRiff } from '@/lib/riff';
import type { Riff } from '@/types';
import type { Json } from '@/lib/supabase/types';
import { CloudList, useCloudList } from './reactive';
import { getOwner, getUserId, requireOwner } from './auth';

const now = () => Date.now();

/** Who owns each cloud riff we've read, so an admin editing someone else's
 *  shared riff doesn't take it over on save. */
const ownerOf = new Map<string, string>();

type RiffRow = { id: string; title: string; content: Json; shared: boolean; user_id: string };

function rowToRiff(r: RiffRow): Riff {
  ownerOf.set(r.id, r.user_id);
  return normalizeRiff({ ...(r.content as object), id: r.id, name: r.title, shared: r.shared });
}

const byName = (a: Riff, b: Riff) => a.name.localeCompare(b.name);

async function fetchRiffs(): Promise<Riff[]> {
  const owner = await getOwner();
  if (!owner) return [];
  let riffs: Riff[];
  if (owner.kind === 'local') {
    riffs = (await db.riffs.toArray()).map((r) => normalizeRiff({ ...r, shared: false }));
  } else {
    const { data, error } = await supabase
      .from('riffs')
      .select('id, title, content, shared, user_id')
      .eq('user_id', owner.uid);
    if (error) throw error;
    riffs = (data ?? []).map(rowToRiff);
  }
  return riffs.sort(byName);
}

async function fetchSharedRiffs(): Promise<Riff[]> {
  const uid = await getUserId();
  let q = supabase.from('riffs').select('id, title, content, shared, user_id').eq('shared', true);
  if (uid) q = q.neq('user_id', uid);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(rowToRiff).sort(byName);
}

export const riffsList = new CloudList<Riff>(fetchRiffs);
export const sharedRiffsList = new CloudList<Riff>(fetchSharedRiffs);

export function useRiffs(): Riff[] | undefined {
  return useCloudList(riffsList);
}

export function useSharedRiffs(): Riff[] | undefined {
  return useCloudList(sharedRiffsList);
}

/**
 * One riff from my library or the shared ones: undefined while loading, null
 * when it doesn't exist. `mine` says whether it's in my own library.
 */
export function useRiff(id: string | undefined): { riff: Riff; mine: boolean } | null | undefined {
  const mine = useRiffs();
  const shared = useSharedRiffs();
  return useMemo(() => {
    const own = mine?.find((r) => r.id === id);
    if (own) return { riff: own, mine: true };
    const sh = shared?.find((r) => r.id === id);
    if (sh) return { riff: sh, mine: false };
    if (mine === undefined || shared === undefined) return undefined;
    return null;
  }, [mine, shared, id]);
}

/** Insert or replace a whole riff. Only admins can change `shared` (enforced
 *  by a trigger); everyone else just sends back what they read. */
export async function upsertRiff(riff: Riff): Promise<void> {
  const owner = await requireOwner();
  if (owner.kind === 'local') {
    const { shared: _s, ...local } = riff;
    void _s;
    await db.riffs.put(local);
    return;
  }
  const { shared, ...content } = riff;
  const { error } = await supabase.from('riffs').upsert({
    id: riff.id,
    user_id: ownerOf.get(riff.id) ?? owner.uid,
    title: riff.name,
    content: content as unknown as Json,
    shared: !!shared,
    updated_at: new Date(riff.updatedAt).toISOString(),
  });
  if (error) throw error;
  ownerOf.set(riff.id, ownerOf.get(riff.id) ?? owner.uid);
}

async function refreshBoth(): Promise<void> {
  await Promise.all([riffsList.refresh(), sharedRiffsList.refresh()]);
}

export async function createRiff(patch: Partial<Riff> = {}): Promise<string> {
  const riff = newRiff(newId(), patch);
  await upsertRiff(riff);
  await refreshBoth();
  return riff.id;
}

export async function updateRiff(riff: Riff): Promise<void> {
  await upsertRiff({ ...riff, updatedAt: now() });
  await refreshBoth();
}

/** Copy any riff (a library one, a shared one, or one from a song) into my library. */
export async function saveRiffToLibrary(riff: Riff, name?: string): Promise<string> {
  const copy = copyRiff(riff, newId(), name ? { name } : {});
  await upsertRiff(copy);
  await riffsList.refresh();
  return copy.id;
}

export async function deleteRiff(id: string): Promise<void> {
  if ((await requireOwner()).kind === 'local') {
    await db.riffs.delete(id);
  } else {
    const { error } = await supabase.from('riffs').delete().eq('id', id);
    if (error) throw error;
  }
  await refreshBoth();
}
