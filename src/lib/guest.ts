// Guest mode: use the app without an account. A guest's songs and setlists live
// in this browser's IndexedDB (the same Dexie tables the app used before the
// cloud move), so nothing is written to Supabase. Creating an account later and
// running Settings → "Import my local data" copies them up.
//
// Module-level (not React state) because the data layer (src/db/cloud) needs to
// read it outside components. Persisted in localStorage so a guest stays a guest
// across reloads. A real session always wins: signing in clears the flag.

const KEY = 'ttn-chords:guest';

type Listener = () => void;

function readStored(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let guest = readStored();
const listeners = new Set<Listener>();

export function isGuestMode(): boolean {
  return guest;
}

export function setGuestMode(on: boolean): void {
  if (on === guest) return;
  guest = on;
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable (private mode quirks) — the in-memory flag still works.
  }
  for (const l of listeners) l();
}

export function subscribeGuestMode(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
