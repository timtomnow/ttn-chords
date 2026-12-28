// Groups: access-controlled sets of shared songs (migration 0008). A group is a
// bundle; songs are LINKED into it (bundle_songs), so one song can sit in
// several groups and an edit shows everywhere.
//
//  * Public groups (the built-in "Everyone", or any the admin opens up) are
//    readable by all — guests included. Restricted groups need access: a
//    purchase, an access code, an admin grant, or a share link.
//  * Share link = a secret token (group_links, admin-only). Anyone with it sees
//    the group's songs (group_by_token); signed-in users can keep the group
//    (join_group_by_token → an entitlement); guests keep the token in this
//    browser (songs.ts linkedTokens).

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { newId } from '@/lib/id';
import type { Json } from '@/lib/supabase/types';
import type { Song } from '@/types';
import { CloudList, useCloudList } from './reactive';
import { getUserId } from './auth';
import {
  catalogList,
  fetchLinkedRows,
  rememberToken,
  songsList,
  useSharedSongs,
  type LinkedGroupRow,
} from './songs';
import { entitlementsList, storefrontList } from './bundles';

export type GroupVisibility = 'public' | 'restricted';

export type Group = {
  id: string;
  title: string;
  description: string | null;
  visibility: GroupVisibility;
  isDefault: boolean;
  songIds: string[];
};

async function fetchGroups(): Promise<Group[]> {
  const [bundles, links, linked] = await Promise.all([
    supabase.from('bundles').select('id, title, description, visibility, is_default'),
    supabase.from('bundle_songs').select('bundle_id, song_id'),
    fetchLinkedRows(),
  ]);
  if (bundles.error) throw bundles.error;
  if (links.error) throw links.error;
  const byId = new Map<string, Group>();
  for (const b of bundles.data ?? []) {
    byId.set(b.id, {
      id: b.id,
      title: b.title,
      description: b.description,
      visibility: b.visibility,
      isDefault: b.is_default,
      songIds: [],
    });
  }
  for (const l of links.data ?? []) byId.get(l.bundle_id)?.songIds.push(l.song_id);
  // Groups opened by a share link this browser holds.
  for (const r of linked) {
    let g = byId.get(r.group_id);
    if (!g) {
      g = { id: r.group_id, title: r.group_title, description: r.group_description, visibility: 'restricted', isDefault: false, songIds: [] };
      byId.set(r.group_id, g);
    }
    if (r.song_id && !g.songIds.includes(r.song_id)) g.songIds.push(r.song_id);
  }
  return [...byId.values()];
}

export const groupsList = new CloudList<Group>(fetchGroups);

export function useGroups(): Group[] | undefined {
  return useCloudList(groupsList);
}

export type GroupSection = {
  id: string;
  title: string;
  isDefault: boolean;
  visibility: GroupVisibility;
  songs: Song[];
};

/**
 * The Songs tab's shared sections: each group the user can see songs in (the
 * default "Everyone" group first), with its songs. Songs the user can read but
 * that sit in no visible group (admins: unlinked ones) go last.
 */
export function useGroupSections(): GroupSection[] | undefined {
  const groups = useCloudList(groupsList);
  const shared = useSharedSongs();
  return useMemo(() => {
    if (!groups || !shared) return undefined;
    const songById = new Map(shared.map((e) => [e.song.id, e.song]));
    const placed = new Set<string>();
    const sections: GroupSection[] = [];
    const ordered = [...groups].sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault) || a.title.localeCompare(b.title),
    );
    for (const g of ordered) {
      const songs = g.songIds.flatMap((id) => (songById.has(id) ? [songById.get(id)!] : []));
      if (!songs.length) continue;
      songs.sort((a, b) => a.title.localeCompare(b.title));
      songs.forEach((s) => placed.add(s.id));
      sections.push({ id: g.id, title: g.title, isDefault: g.isDefault, visibility: g.visibility, songs });
    }
    const rest = shared.filter((e) => !placed.has(e.song.id)).map((e) => e.song);
    if (rest.length) {
      sections.push({ id: '__none', title: 'Not in any group', isDefault: false, visibility: 'restricted', songs: rest });
    }
    return sections;
  }, [groups, shared]);
}

/** Titles of the visible groups a shared song is in. */
export function useSongGroups(songId: string | undefined): Group[] {
  const groups = useCloudList(groupsList);
  return useMemo(
    () => (songId && groups ? groups.filter((g) => g.songIds.includes(songId)) : []),
    [groups, songId],
  );
}

async function refreshShared(): Promise<void> {
  await Promise.all([groupsList.refresh(), catalogList.refresh(), storefrontList.refresh()]);
}

// ── Share links ──────────────────────────────────────────────────────────────

/** The public URL a share token opens (what the QR code encodes). */
export function groupLinkUrl(token: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}g/${token}`;
}

/** What a share link opens, for the public /g/:token page. */
export type LinkedGroup = { id: string; title: string; description: string | null; songs: Song[] };

export function useGroupByToken(token: string | undefined): LinkedGroup | null | undefined {
  const [group, setGroup] = useState<LinkedGroup | null | undefined>(undefined);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void supabase.rpc('group_by_token', { p_token: token }).then(({ data, error }) => {
      if (!live) return;
      const rows = (data ?? []) as LinkedGroupRow[];
      if (error || !rows.length) {
        setGroup(null);
        return;
      }
      setGroup({
        id: rows[0].group_id,
        title: rows[0].group_title,
        description: rows[0].group_description,
        songs: rows.flatMap((r) =>
          r.song_id && r.song_title && r.content
            ? [{ ...(r.content as unknown as Song), id: r.song_id, title: r.song_title }]
            : [],
        ),
      });
    });
    return () => {
      live = false;
    };
  }, [token]);
  return group;
}

/**
 * Keep a linked group in "Songs": signed-in users get lasting access (an
 * entitlement); guests keep the token in this browser.
 */
export async function keepLinkedGroup(token: string): Promise<void> {
  if (await getUserId()) {
    const { error } = await supabase.rpc('join_group_by_token', { p_token: token });
    if (error) throw new Error(error.message);
    await entitlementsList.refresh();
  } else {
    rememberToken(token);
  }
  await refreshShared();
}

// ── Admin: songs in a group ──────────────────────────────────────────────────

export async function linkSongToGroup(groupId: string, songId: string): Promise<void> {
  const { error } = await supabase.from('bundle_songs').insert({ bundle_id: groupId, song_id: songId });
  if (error && !error.message.includes('duplicate')) throw error;
  await refreshShared();
}

export async function unlinkSongFromGroup(groupId: string, songId: string): Promise<void> {
  const { error } = await supabase.from('bundle_songs').delete().eq('bundle_id', groupId).eq('song_id', songId);
  if (error) throw error;
  await refreshShared();
}

/** Publish a copy of one of the admin's own songs as a shared song in a group. */
export async function copySongIntoGroup(groupId: string, song: Song): Promise<void> {
  const id = newId();
  const clone: Song = { ...song, id, order: 0, createdAt: Date.now(), updatedAt: Date.now() };
  const { error } = await supabase.from('songs').insert({
    id,
    owner_id: null,
    title: clone.title,
    content: clone as unknown as Json,
    is_library: true,
  });
  if (error) throw error;
  await linkSongToGroup(groupId, id);
  await songsList.refresh();
}

// ── Admin: share links ───────────────────────────────────────────────────────

/** A group's current share token, or null (admin). */
export function useGroupToken(groupId: string | undefined): {
  token: string | null | undefined;
  create: () => Promise<void>;
  revoke: () => Promise<void>;
} {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const load = useMemo(
    () => async () => {
      if (!groupId) return setToken(null);
      const { data } = await supabase.from('group_links').select('token').eq('bundle_id', groupId).maybeSingle();
      setToken(data?.token ?? null);
    },
    [groupId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return {
    token,
    // A new token replaces the old one, so old QR codes stop working.
    create: async () => {
      if (!groupId) return;
      const bytes = crypto.getRandomValues(new Uint8Array(18));
      const fresh = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const { error } = await supabase.from('group_links').upsert({ bundle_id: groupId, token: fresh });
      if (error) throw error;
      await load();
    },
    revoke: async () => {
      if (!groupId) return;
      const { error } = await supabase.from('group_links').delete().eq('bundle_id', groupId);
      if (error) throw error;
      await load();
    },
  };
}
