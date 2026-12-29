// The personal riff library (Drills & Skills → Riffs), backed by Supabase. Same
// JSON-aggregate model as setlists: the whole app Riff lives in `content`, the
// name is mirrored to `title`. In guest mode (src/lib/guest.ts) the same
// functions read/write the local Dexie `riffs` table instead.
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
import { getOwner, requireOwner } from './auth';

const now = () => Date.now();

async function fetchRiffs(): Promise<Riff[]> {
  const owner = await getOwner();
  if (!owner) return [];
  let riffs: Riff[];
  if (owner.kind === 'local') {
    riffs = (await db.riffs.toArray()).map(normalizeRiff);
  } else {
    const { data, error } = await supabase
      .from('riffs')
      .select('id, title, content')
      .eq('user_id', owner.uid);
    if (error) throw error;
    riffs = (data ?? []).map((r) =>
      normalizeRiff({ ...(r.content as object), id: r.id, name: r.title }),
    );
  }
  riffs.sort((a, b) => a.name.localeCompare(b.name));
  return riffs;
}

export const riffsList = new CloudList<Riff>(fetchRiffs);

export function useRiffs(): Riff[] | undefined {
  return useCloudList(riffsList);
}

/** One library riff: undefined while loading, null when it doesn't exist. */
export function useRiff(id: string | undefined): Riff | null | undefined {
  const riffs = useRiffs();
  return useMemo(() => {
    if (riffs === undefined) return undefined;
    return riffs.find((r) => r.id === id) ?? null;
  }, [riffs, id]);
}

/** Insert or replace a whole riff. */
export async function upsertRiff(riff: Riff): Promise<void> {
  const owner = await requireOwner();
  if (owner.kind === 'local') {
    await db.riffs.put(riff);
    return;
  }
  const { error } = await supabase.from('riffs').upsert({
    id: riff.id,
    user_id: owner.uid,
    title: riff.name,
    content: riff as unknown as Json,
    updated_at: new Date(riff.updatedAt).toISOString(),
  });
  if (error) throw error;
}

export async function createRiff(patch: Partial<Riff> = {}): Promise<string> {
  const riff = newRiff(newId(), patch);
  await upsertRiff(riff);
  await riffsList.refresh();
  return riff.id;
}

export async function updateRiff(riff: Riff): Promise<void> {
  await upsertRiff({ ...riff, updatedAt: now() });
  await riffsList.refresh();
}

/** Copy any riff (a library one, or one from a song) into the library. */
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
  await riffsList.refresh();
}
