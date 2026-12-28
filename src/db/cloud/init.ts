// Wire the data caches to "who is using the app": when the signed-in user
// changes (login, logout, account switch) or guest mode is entered/left, drop
// cached collections and refetch for the new owner. Call initCloudSync() once on
// app start.

import { supabase } from '@/lib/supabase/client';
import { isGuestMode, subscribeGuestMode } from '@/lib/guest';
import { songsList, entitledSongsList, libraryList } from './songs';
import { mySubmissionsList, reviewQueueList } from './reviews';
import { setlistsList } from './setlists';
import { storefrontList, entitlementsList } from './bundles';
import { notificationsList } from './notifications';

// Per-owner caches: dropped and refetched when the owner changes.
const userScoped = [
  songsList,
  setlistsList,
  entitledSongsList,
  entitlementsList,
  notificationsList,
  mySubmissionsList,
  reviewQueueList,
];

let currentUserId: string | null = null;
let lastOwnerKey: string | null = null;
let initialized = false;

/** 'user:<id>' when signed in (a session wins over the guest flag), 'guest' in
 *  guest mode, null when neither. */
function ownerKey(): string | null {
  if (currentUserId) return `user:${currentUserId}`;
  return isGuestMode() ? 'guest' : null;
}

function sync(): void {
  const key = ownerKey();
  if (key === lastOwnerKey) return;
  lastOwnerKey = key;
  for (const list of userScoped) {
    list.reset();
    if (key) void list.refresh();
  }
  // The storefront is the same for everyone (active bundles); just re-pull so
  // a fresh login reflects any newly-activated bundles.
  void storefrontList.refresh();
  // The Library is the same for everyone (guests too); re-pull on any change.
  void libraryList.refresh();
}

export function initCloudSync(): void {
  if (initialized) return;
  initialized = true;
  supabase.auth.onAuthStateChange((_event, session) => {
    currentUserId = session?.user.id ?? null;
    sync();
  });
  subscribeGuestMode(sync);
}
