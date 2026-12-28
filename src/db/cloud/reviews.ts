// Song submissions for sharing, and the admin review queue.
// Schema + rules: supabase/migrations/0007_song_reviews.sql.
//
//  * A submission is a SNAPSHOT of one of the user's songs (the user keeps
//    editing their own copy). Signed-in users submit as themselves; guests
//    submit anonymously and keep the submission ids in localStorage, reading
//    their status through the submission_statuses() RPC (they can't read rows).
//  * At most 10 under review per submitter (all guests share one bucket) — the
//    database enforces it; we turn its error into a friendly message.
//  * Comments only on signed-in submissions (a thread between admin and
//    submitter). Approval publishes a shared song into chosen groups (approve_submission RPC;
//    see groups.ts).

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { newId } from '@/lib/id';
import type { Json, SubmissionStatus } from '@/lib/supabase/types';
import type { Song } from '@/types';
import { CloudList, useCloudList } from './reactive';
import { getOwner, requireUserId } from './auth';
import { catalogList } from './songs';
import { groupsList } from './groups';

export type { SubmissionStatus };

/** One of the current user's (or guest's) submissions. */
export type MySubmission = {
  id: string;
  songId: string;
  status: SubmissionStatus;
  updatedAt: number;
};

/** A submission as the admin queue sees it. */
export type ReviewItem = MySubmission & {
  title: string;
  artist: string | null;
  submitterId: string | null;
  /** Display name / email, or null for a guest. */
  submitterName: string | null;
  createdAt: number;
};

export type SubmissionComment = {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
};

/** Statuses that count against the limit of 10. */
export const UNDER_REVIEW: SubmissionStatus[] = ['pending', 'changes_requested'];
export const REVIEW_LIMIT = 10;

const ts = (iso: string) => new Date(iso).getTime();

// ── Guest submission ids (localStorage) ──────────────────────────────────────

const GUEST_KEY = 'ttn-chords:guest-submissions';

function guestIds(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(GUEST_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function addGuestId(id: string): void {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify([...guestIds(), id]));
  } catch {
    /* storage unavailable: the submission still exists, just untracked here */
  }
}

// ── My submissions ───────────────────────────────────────────────────────────

async function fetchMySubmissions(): Promise<MySubmission[]> {
  const owner = await getOwner();
  if (!owner) return [];
  if (owner.kind === 'local') {
    const ids = guestIds();
    if (!ids.length) return [];
    const { data, error } = await supabase.rpc('submission_statuses', { p_ids: ids });
    if (error) throw error;
    return (data ?? []).map((r) => ({ id: r.id, songId: r.song_id, status: r.status, updatedAt: ts(r.updated_at) }));
  }
  const { data, error } = await supabase
    .from('song_submissions')
    .select('id, song_id, status, updated_at')
    .eq('submitter_id', owner.uid);
  if (error) throw error;
  return (data ?? []).map((r) => ({ id: r.id, songId: r.song_id, status: r.status, updatedAt: ts(r.updated_at) }));
}

export const mySubmissionsList = new CloudList<MySubmission>(fetchMySubmissions);

/** The latest submission of each of my songs, keyed by song id. */
export function useMySubmissions(): Map<string, MySubmission> | undefined {
  const list = useCloudList(mySubmissionsList);
  return useMemo(() => {
    if (!list) return undefined;
    const map = new Map<string, MySubmission>();
    for (const s of list) {
      const prev = map.get(s.songId);
      if (!prev || s.updatedAt > prev.updatedAt) map.set(s.songId, s);
    }
    return map;
  }, [list]);
}

export function useMySubmission(songId: string | undefined): MySubmission | null | undefined {
  const map = useMySubmissions();
  if (map === undefined) return undefined;
  return (songId && map.get(songId)) || null;
}

/** Turn database errors into something a person can act on. */
function friendly(error: { message?: string }): Error {
  const m = error.message ?? '';
  if (m.includes('too_many_under_review')) {
    return new Error(
      `Too many songs under review — at most ${REVIEW_LIMIT} can wait at once. Try again once some have been reviewed.`,
    );
  }
  if (m.includes('content_size')) return new Error('This song is too large to submit.');
  return new Error(m || 'Something went wrong submitting the song.');
}

/**
 * Submit a song for review, or — signed in, while it's still in review —
 * resubmit it (replace the snapshot, back to "pending").
 */
export async function submitSong(song: Song): Promise<void> {
  const owner = await getOwner();
  if (!owner) throw new Error('Sign in or continue as a guest first.');
  const latest = (mySubmissionsList.getSnapshot() ?? (await fetchMySubmissions()))
    .filter((s) => s.songId === song.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const snapshot = { title: song.title, artist: song.artist ?? null, content: song as unknown as Json };

  if (owner.kind === 'local') {
    if (latest && UNDER_REVIEW.includes(latest.status)) {
      throw new Error('This song is already under review.');
    }
    // Guests can't read the row back, so the id is minted here and remembered.
    const id = newId();
    const { error } = await supabase
      .from('song_submissions')
      .insert({ id, song_id: song.id, submitter_id: null, ...snapshot });
    if (error) throw friendly(error);
    addGuestId(id);
  } else if (latest && UNDER_REVIEW.includes(latest.status)) {
    const { error } = await supabase
      .from('song_submissions')
      .update({ ...snapshot, status: 'pending' })
      .eq('id', latest.id);
    if (error) throw friendly(error);
  } else {
    const { error } = await supabase
      .from('song_submissions')
      .insert({ song_id: song.id, submitter_id: owner.uid, ...snapshot });
    if (error) throw friendly(error);
  }
  await Promise.all([mySubmissionsList.refresh(), reviewQueueList.refresh()]);
}

// ── Comments ─────────────────────────────────────────────────────────────────

async function names(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  // RLS: you can read your own profile; admins can read all. Anyone else shows
  // as "Reviewer".
  const { data } = await supabase.from('profiles').select('id, display_name, email').in('id', unique);
  return new Map((data ?? []).map((p) => [p.id, p.display_name || p.email || 'User']));
}

/** A submission's comment thread, with a refresh after posting. */
export function useSubmissionComments(submissionId: string | undefined): {
  comments: SubmissionComment[] | undefined;
  refresh: () => Promise<void>;
} {
  const [comments, setComments] = useState<SubmissionComment[] | undefined>(undefined);
  const refresh = useCallback(async () => {
    if (!submissionId) {
      setComments([]);
      return;
    }
    const { data, error } = await supabase
      .from('submission_comments')
      .select('id, author_id, body, created_at')
      .eq('submission_id', submissionId)
      .order('created_at');
    if (error) {
      console.error('[reviews] comments', error);
      setComments([]);
      return;
    }
    const who = await names((data ?? []).map((c) => c.author_id));
    setComments(
      (data ?? []).map((c) => ({
        id: c.id,
        authorId: c.author_id,
        authorName: who.get(c.author_id) ?? 'Reviewer',
        body: c.body,
        createdAt: ts(c.created_at),
      })),
    );
  }, [submissionId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { comments, refresh };
}

export async function addSubmissionComment(submissionId: string, body: string): Promise<void> {
  const uid = await requireUserId();
  const text = body.trim();
  if (!text) return;
  const { error } = await supabase
    .from('submission_comments')
    .insert({ submission_id: submissionId, author_id: uid, body: text });
  if (error) throw friendly(error);
}

// ── Admin: the review queue ──────────────────────────────────────────────────

async function fetchReviewQueue(): Promise<ReviewItem[]> {
  const owner = await getOwner();
  if (owner?.kind !== 'cloud') return [];
  // RLS hands non-admins only their own rows; the page is admin-guarded anyway.
  const { data, error } = await supabase
    .from('song_submissions')
    .select('id, song_id, submitter_id, title, artist, status, created_at, updated_at')
    .order('created_at', { ascending: true });
  if (error) throw error;
  const rows = data ?? [];
  const who = await names(rows.flatMap((r) => (r.submitter_id ? [r.submitter_id] : [])));
  return rows.map((r) => ({
    id: r.id,
    songId: r.song_id,
    status: r.status,
    title: r.title,
    artist: r.artist,
    submitterId: r.submitter_id,
    submitterName: r.submitter_id ? (who.get(r.submitter_id) ?? 'User') : null,
    createdAt: ts(r.created_at),
    updatedAt: ts(r.updated_at),
  }));
}

export const reviewQueueList = new CloudList<ReviewItem>(fetchReviewQueue);

export function useReviewQueue(): ReviewItem[] | undefined {
  return useCloudList(reviewQueueList);
}

/** Submissions waiting on the admin (pending only — changes requested waits on the user). */
export function usePendingReviewCount(): number {
  const list = useCloudList(reviewQueueList);
  return useMemo(() => (list ?? []).filter((s) => s.status === 'pending').length, [list]);
}

/** One submission with its song snapshot (admin review page). */
export function useSubmission(id: string | undefined): { item: ReviewItem; song: Song } | null | undefined {
  const queue = useCloudList(reviewQueueList);
  const [song, setSong] = useState<Song | null | undefined>(undefined);
  useEffect(() => {
    if (!id) return;
    let live = true;
    void supabase
      .from('song_submissions')
      .select('content')
      .eq('id', id)
      .maybeSingle()
      .then(({ data }) => {
        if (live) setSong(data ? (data.content as unknown as Song) : null);
      });
    return () => {
      live = false;
    };
    // Re-read when the queue changes (a resubmission replaces the snapshot).
  }, [id, queue]);
  const item = queue?.find((q) => q.id === id);
  if (queue === undefined || song === undefined) return undefined;
  return item && song ? { item, song } : null;
}

async function afterDecision(): Promise<void> {
  await Promise.all([
    reviewQueueList.refresh(),
    mySubmissionsList.refresh(),
    catalogList.refresh(),
    groupsList.refresh(),
  ]);
}

/** Approve into these groups (empty = the default "Everyone" group). */
export async function approveSubmission(id: string, groupIds: string[] = []): Promise<string> {
  const { data, error } = await supabase.rpc('approve_submission', { p_id: id, p_bundle_ids: groupIds });
  if (error) throw friendly(error);
  await afterDecision();
  return data;
}

async function decide(id: string, status: 'denied' | 'changes_requested'): Promise<void> {
  const uid = await requireUserId();
  const { error } = await supabase
    .from('song_submissions')
    .update({ status, reviewed_by: uid, reviewed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw friendly(error);
}

export async function denySubmission(id: string): Promise<void> {
  await decide(id, 'denied');
  await afterDecision();
}

/** Send a signed-in submission back with a comment saying what to improve. */
export async function requestChanges(id: string, comment: string): Promise<void> {
  if (comment.trim()) await addSubmissionComment(id, comment);
  await decide(id, 'changes_requested');
  await afterDecision();
}
