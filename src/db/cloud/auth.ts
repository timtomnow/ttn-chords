// Resolve who owns the data being read/written. Reads the locally persisted
// session — no network call. A signed-in user writes to Supabase (owner_id /
// user_id); a guest (src/lib/guest.ts) writes to the local Dexie tables. A real
// session always takes precedence over the guest flag.

import { supabase } from '@/lib/supabase/client';
import { isGuestMode } from '@/lib/guest';

export type Owner = { kind: 'cloud'; uid: string } | { kind: 'local' };

export async function requireUserId(): Promise<string> {
  const id = await getUserId();
  if (!id) throw new Error('Not signed in');
  return id;
}

/** Non-throwing variant for reads that should simply return nothing when signed
 *  out (e.g. entitlements, entitled bundle songs). */
export async function getUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** Where personal songs/setlists live right now, or null if neither signed in
 *  nor a guest. */
export async function getOwner(): Promise<Owner | null> {
  const uid = await getUserId();
  if (uid) return { kind: 'cloud', uid };
  return isGuestMode() ? { kind: 'local' } : null;
}

export async function requireOwner(): Promise<Owner> {
  const owner = await getOwner();
  if (!owner) throw new Error('Not signed in');
  return owner;
}
