// Song review UI shared by the song page (the owner's panel) and the admin
// review page: a status badge, the comment thread, and the owner's "Submit for
// review" panel. Data: db/cloud/reviews.ts.

import { useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import {
  REVIEW_LIMIT,
  addSubmissionComment,
  submitSong,
  useMySubmission,
  useSubmissionComments,
  type SubmissionStatus,
} from '@/db/repo';
import type { Song } from '@/types';

const STATUS: Record<SubmissionStatus | 'none', { label: string; cls: string }> = {
  none: { label: 'Not in library', cls: 'bg-ink-100 text-ink-500 dark:bg-ink-800 dark:text-ink-400' },
  pending: { label: 'Under review', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  changes_requested: {
    label: 'Changes requested',
    cls: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300',
  },
  approved: { label: 'In library', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
  denied: { label: 'Not accepted', cls: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300' },
};

export function SubmissionBadge({ status }: { status: SubmissionStatus | null | undefined }) {
  const s = STATUS[status ?? 'none'];
  return (
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${s.cls}`}>{s.label}</span>
  );
}

/** A submission's comment thread, with a reply box when `canReply`. */
export function CommentThread({
  submissionId,
  canReply,
  placeholder = 'Write a reply…',
}: {
  submissionId: string;
  canReply: boolean;
  placeholder?: string;
}) {
  const { comments, refresh } = useSubmissionComments(submissionId);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await addSubmissionComment(submissionId, text);
      setText('');
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {comments?.map((c) => (
        <div key={c.id} className="rounded-lg bg-ink-50 px-3 py-2 text-sm dark:bg-ink-800/60">
          <div className="mb-0.5 text-xs text-ink-500">
            <strong className="font-semibold text-ink-700 dark:text-ink-200">{c.authorName}</strong> ·{' '}
            {new Date(c.createdAt).toLocaleString()}
          </div>
          <p className="whitespace-pre-wrap">{c.body}</p>
        </div>
      ))}
      {comments?.length === 0 && !canReply && <p className="text-xs text-ink-400">No comments.</p>}
      {canReply && (
        <div className="flex items-end gap-2">
          <textarea
            className="input min-h-[2.5rem] flex-1 text-sm"
            rows={2}
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn-secondary" onClick={send} disabled={busy || !text.trim()} aria-label="Send">
            <Send size={15} />
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** The owner's panel on their song page: status, submit / resubmit, comments. */
export function ReviewPanel({ song }: { song: Song }) {
  const { isGuest } = useAuth();
  const sub = useMySubmission(song.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  if (sub === undefined) return null;
  const status = sub?.status ?? null;
  const inReview = status === 'pending' || status === 'changes_requested';

  async function submit() {
    const resubmit = inReview;
    const ask = resubmit
      ? 'Send the current version of this song for review (replacing the one waiting)?'
      : `Submit this song for review? An admin will check it and, if it's accepted, add it to the shared Library for everyone.${
          isGuest ? ' As a guest you won’t get comments — it will just be accepted or not.' : ''
        }`;
    if (!confirm(ask)) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      await submitSong(song);
      setDone(resubmit ? 'Sent — the reviewer will see this version.' : 'Submitted for review.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const text: Record<SubmissionStatus | 'none', string> = {
    none: 'Only you can see this song. Submit it for review to add it to the shared Library.',
    pending: isGuest
      ? 'Submitted as a guest — waiting for an admin to accept or decline it.'
      : 'Waiting for an admin to review it. Edited it since? Send the new version.',
    changes_requested: 'The reviewer asked for some changes — see their comments, edit the song, then resubmit.',
    approved: 'This song is in the shared Library. Improved it since? Submit the update for review.',
    denied: 'This song wasn’t accepted into the Library. You can edit it and submit it again.',
  };
  const action: Record<SubmissionStatus | 'none', string | null> = {
    none: 'Submit for review',
    pending: isGuest ? null : 'Send new version',
    changes_requested: 'Resubmit',
    approved: 'Submit update',
    denied: 'Submit again',
  };
  const label = action[status ?? 'none'];

  return (
    <section className="card mb-5 space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label">Library</span>
        <SubmissionBadge status={status} />
        {label && (
          <button className="btn-secondary ml-auto px-3 py-1 text-sm" onClick={submit} disabled={busy}>
            <Send size={14} /> {busy ? 'Sending…' : label}
          </button>
        )}
      </div>
      <p className="text-sm text-ink-500 dark:text-ink-400">{text[status ?? 'none']}</p>
      {!status && (
        <p className="text-xs text-ink-400">Up to {REVIEW_LIMIT} of your songs can be under review at once.</p>
      )}
      {done && <p className="text-sm text-emerald-600 dark:text-emerald-400">{done}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {sub && !isGuest && (
        <details open={status === 'changes_requested'} className="text-sm">
          <summary className="flex cursor-pointer select-none items-center gap-1 text-xs font-semibold uppercase tracking-wide text-ink-500">
            <MessageSquare size={13} /> Comments
          </summary>
          <div className="mt-2">
            <CommentThread submissionId={sub.id} canReply placeholder="Reply to the reviewer…" />
          </div>
        </details>
      )}
    </section>
  );
}
