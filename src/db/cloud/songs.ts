// Personal songs, backed by Supabase. The full app Song aggregate is stored in
// the `content` jsonb column (id + title mirrored to columns). These functions
// preserve the exact signatures of the former Dexie repo so consuming
// components didn't have to change. In guest mode (src/lib/guest.ts) the same
// functions read/write the local Dexie `songs` table instead.

import { useMemo } from 'react';
import { supabase } from '@/lib/supabase/client';
import { db } from '@/db/schema';
import { newId } from '@/lib/id';
import { makeDifficulty } from '@/lib/song';
import type { Section, Song } from '@/types';
import type { Database, Json } from '@/lib/supabase/types';
import { CloudList, useCloudList } from './reactive';
import { getOwner, requireOwner } from './auth';

const now = () => Date.now();
type SongRow = Pick<Database['public']['Tables']['songs']['Row'], 'id' | 'title' | 'content'>;

function rowToSong(row: SongRow): Song {
  // content holds the whole aggregate; trust the columns for id/title.
  return { ...(row.content as unknown as Song), id: row.id, title: row.title };
}

async function fetchSongs(): Promise<Song[]> {
  const owner = await getOwner();
  if (!owner) return [];
  let songs: Song[];
  if (owner.kind === 'local') {
    songs = await db.songs.toArray();
  } else {
    // Filter to the signed-in user's own songs explicitly: admins can read all
    // songs via RLS, but the personal library should only show theirs.
    const { data, error } = await supabase
      .from('songs')
      .select('id, title, content')
      .eq('owner_id', owner.uid);
    if (error) throw error;
    songs = (data ?? []).map(rowToSong);
  }
  songs.sort((a, b) => a.order - b.order);
  return songs;
}

// Shared songs: owner-less rows linked into groups (db/cloud/groups.ts). RLS
// returns the ones in a public group (everyone, guests included) or a group
// the user has access to; admins read all. Plus, for anyone holding share
// links (guests, mostly), the songs those links open. `originSongId` is the
// submitter's song a shared song was approved from, so the submitter sees one
// song, not two. Kept out of the personal list (useSongs), which is the
// user's own editable songs.
export type CatalogEntry = { song: Song; originSongId: string | null };

/** Share-link tokens this browser holds (how guests keep restricted groups). */
const LINKS_KEY = 'ttn-chords:group-links';
export function linkedTokens(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LINKS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberToken(token: string): void {
  try {
    const all = linkedTokens();
    if (!all.includes(token)) localStorage.setItem(LINKS_KEY, JSON.stringify([...all, token]));
  } catch {
    /* storage unavailable */
  }
}

export type LinkedGroupRow = {
  group_id: string;
  group_title: string;
  group_description: string | null;
  song_id: string | null;
  song_title: string | null;
  content: Json | null;
};

/** Rows for every share link held here (unknown / revoked tokens give nothing). */
export async function fetchLinkedRows(): Promise<LinkedGroupRow[]> {
  const results = await Promise.all(
    linkedTokens().map((t) =>
      supabase.rpc('group_by_token', { p_token: t }).then((r) => (r.data ?? []) as LinkedGroupRow[]),
    ),
  );
  return results.flat();
}

async function fetchCatalog(): Promise<CatalogEntry[]> {
  const [{ data, error }, linked] = await Promise.all([
    supabase.from('songs').select('id, title, content, origin_song_id').is('owner_id', null),
    fetchLinkedRows(),
  ]);
  if (error) throw error;
  const out = new Map<string, CatalogEntry>();
  for (const r of data ?? []) out.set(r.id, { song: rowToSong(r), originSongId: r.origin_song_id });
  for (const r of linked) {
    if (r.song_id && r.song_title && r.content && !out.has(r.song_id)) {
      out.set(r.song_id, {
        song: rowToSong({ id: r.song_id, title: r.song_title, content: r.content }),
        originSongId: null,
      });
    }
  }
  return [...out.values()].sort((a, b) => a.song.title.localeCompare(b.song.title));
}

export const songsList = new CloudList<Song>(fetchSongs);
export const catalogList = new CloudList<CatalogEntry>(fetchCatalog);

export function useSongs(): Song[] | undefined {
  return useCloudList(songsList);
}

/** Shared songs the user can see, minus the ones approved from their own songs. */
export function useSharedSongs(): CatalogEntry[] | undefined {
  const personal = useCloudList(songsList);
  const catalog = useCloudList(catalogList);
  return useMemo(() => {
    if (catalog === undefined) return undefined;
    const mine = new Set((personal ?? []).map((s) => s.id));
    return catalog.filter((e) => !e.originSongId || !mine.has(e.originSongId));
  }, [personal, catalog]);
}

/** Every shared song the user can read, unfiltered (admin group editing). */
export function useAllSharedSongs(): CatalogEntry[] | undefined {
  return useCloudList(catalogList);
}

/** True when the song is a shared (group) song rather than one of the user's own. */
export function useIsSharedSong(id: string | undefined): boolean {
  const catalog = useCloudList(catalogList);
  return useMemo(() => Boolean(id && catalog?.some((e) => e.song.id === id)), [catalog, id]);
}

/** Personal + shared songs, for id resolution (setlists, performance). */
function useResolvableSongs(): Song[] | undefined {
  const personal = useCloudList(songsList);
  const shared = useCloudList(catalogList);
  return useMemo(() => {
    if (personal === undefined && shared === undefined) return undefined;
    return [...(personal ?? []), ...(shared ?? []).map((e) => e.song)];
  }, [personal, shared]);
}

export function useSong(id: string | undefined): Song | null | undefined {
  const songs = useResolvableSongs();
  return useMemo(() => {
    if (!id) return null;
    if (songs === undefined) return undefined;
    return songs.find((s) => s.id === id) ?? null;
  }, [songs, id]);
}

export function useSongsByIds(ids: string[]): Map<string, Song> | undefined {
  const songs = useResolvableSongs();
  const key = ids.join(',');
  return useMemo(() => {
    if (songs === undefined) return undefined;
    const want = new Set(ids);
    const map = new Map<string, Song>();
    for (const s of songs) if (want.has(s.id)) map.set(s.id, s);
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs, key]);
}

/** True when the song is the user's own (editable), false for bundle content. */
export function useIsOwnedSong(id: string | undefined): boolean {
  const personal = useCloudList(songsList);
  return useMemo(
    () => Boolean(id && personal?.some((s) => s.id === id)),
    [personal, id],
  );
}


async function getSongById(id: string): Promise<Song | null> {
  const owner = await requireOwner();
  if (owner.kind === 'local') return (await db.songs.get(id)) ?? null;
  const { data, error } = await supabase
    .from('songs')
    .select('id, title, content')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data ? rowToSong(data) : null;
}

/** Insert (or replace by id) a fully-formed Song aggregate owned by the user. */
export async function upsertSong(song: Song): Promise<void> {
  const owner = await requireOwner();
  if (owner.kind === 'local') {
    await db.songs.put(song);
    return;
  }
  const { error } = await supabase.from('songs').upsert({
    id: song.id,
    owner_id: owner.uid,
    title: song.title,
    content: song as unknown as Json,
  });
  if (error) throw error;
}

export async function createSong(
  data: Partial<Song> & Pick<Song, 'title'> & { sections?: Section[] },
): Promise<string> {
  const id = data.id ?? newId();
  const current = songsList.getSnapshot() ?? (await fetchSongs());
  const max = current.reduce((m, s) => Math.max(m, s.order), 0);
  const difficulties = data.difficulties?.length
    ? data.difficulties
    : [makeDifficulty(3, data.sections ?? [])];
  const song: Song = {
    id,
    title: data.title,
    artist: data.artist,
    key: data.key,
    capo: data.capo,
    tempo: data.tempo,
    timeSignature: data.timeSignature,
    tags: data.tags ?? [],
    difficulties,
    defaultDifficultyId: data.defaultDifficultyId ?? difficulties[0].id,
    source: data.source,
    sourceUrl: data.sourceUrl,
    notes: data.notes,
    order: max + 1,
    createdAt: now(),
    updatedAt: now(),
  };
  await upsertSong(song);
  await songsList.refresh();
  return id;
}

async function patchSong(id: string, mutate: (s: Song) => Song): Promise<void> {
  const current = await getSongById(id);
  if (!current) return;
  const next = mutate(current);
  if ((await requireOwner()).kind === 'local') {
    await db.songs.put(next);
    await songsList.refresh();
    return;
  }
  const { error } = await supabase
    .from('songs')
    .update({ title: next.title, content: next as unknown as Json })
    .eq('id', id);
  if (error) throw error;
  // An admin editing a Library song: that list needs the change too.
  if (catalogList.getSnapshot()?.some((e) => e.song.id === id)) await catalogList.refresh();
  await songsList.refresh();
}

export async function updateSong(id: string, patch: Partial<Song>): Promise<void> {
  await patchSong(id, (s) => ({ ...s, ...patch, updatedAt: now() }));
}

/**
 * Replace the sections of one difficulty variant (used by beat editing in the
 * Highway view + Tag beats). Falls back to the default/first variant when
 * `difficultyId` is omitted or no longer matches.
 */
export async function updateDifficultySections(
  songId: string,
  difficultyId: string | undefined,
  sections: Section[],
): Promise<void> {
  await patchSong(songId, (song) => {
    if (!song.difficulties.length) return song;
    const targetId =
      (difficultyId && song.difficulties.some((d) => d.id === difficultyId) && difficultyId) ||
      (song.defaultDifficultyId &&
        song.difficulties.some((d) => d.id === song.defaultDifficultyId) &&
        song.defaultDifficultyId) ||
      song.difficulties[0].id;
    const difficulties = song.difficulties.map((d) =>
      d.id === targetId ? { ...d, sections } : d,
    );
    return { ...song, difficulties, updatedAt: now() };
  });
}

export async function deleteSong(id: string): Promise<void> {
  if ((await requireOwner()).kind === 'local') {
    await db.songs.delete(id);
    await songsList.refresh();
    return;
  }
  const { error } = await supabase.from('songs').delete().eq('id', id);
  if (error) throw error;
  if (catalogList.getSnapshot()?.some((e) => e.song.id === id)) await catalogList.refresh();
  await songsList.refresh();
}

/** Copy a (Library) song into the user's own songs, whole, to edit freely. */
export async function copySongToMine(song: Song): Promise<string> {
  const current = songsList.getSnapshot() ?? (await fetchSongs());
  const max = current.reduce((m, s) => Math.max(m, s.order), 0);
  const id = newId();
  await upsertSong({ ...song, id, order: max + 1, createdAt: now(), updatedAt: now() });
  await songsList.refresh();
  return id;
}
