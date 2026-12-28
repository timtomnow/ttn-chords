// Admin: review one submitted song. The snapshot is shown exactly as the song
// page would show it; the admin approves it (→ the shared Library), sends it
// back with comments (signed-in submitters only), or declines it.

import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, MessageSquare, X } from 'lucide-react';
import { SongSheet } from '@/pages/songs/SongView';
import { CommentThread, SubmissionBadge } from '@/components/songs/Review';
import { approveSubmission, denySubmission, requestChanges, useSubmission } from '@/db/repo';

export function AdminReview() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const data = useSubmission(id);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (data === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (data === null) {
    return (
      <div>
        <button className="btn-ghost -ml-2 mb-4" onClick={() => navigate('..')}>
          <ArrowLeft size={16} /> Reviews
        </button>
        <p className="text-sm text-ink-500">Submission not found.</p>
      </div>
    );
  }
  const { item, song } = data;
  const guest = item.submitterId === null;
  const open = item.status === 'pending' || item.status === 'changes_requested';

  async function run(f: () => Promise<unknown>, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(true);
    setError('');
    try {
      await f();
      navigate('..');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button className="btn-ghost -ml-2 mb-4" onClick={() => navigate('..')}>
        <ArrowLeft size={16} /> Reviews
      </button>

      <section className="card mb-6 space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <SubmissionBadge status={item.status} />
          <span className="text-sm text-ink-500">
            Submitted by <strong>{item.submitterName ?? 'a guest'}</strong> ·{' '}
            {new Date(item.updatedAt).toLocaleString()}
          </span>
        </div>

        {open && (
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-primary"
              disabled={busy}
              onClick={() =>
                run(
                  () => approveSubmission(item.id),
                  'Approve this song? It will be added to the shared Library for everyone.',
                )
              }
            >
              <Check size={16} /> Approve
            </button>
            <button
              className="btn-ghost text-red-600"
              disabled={busy}
              onClick={() => run(() => denySubmission(item.id), 'Decline this song? It won’t be added to the Library.')}
            >
              <X size={16} /> Decline
            </button>
          </div>
        )}
        {item.status === 'approved' && (
          <p className="text-sm text-ink-500">
            Approved — it’s in the Library. To change it, open it from Songs (admins can edit Library songs).
          </p>
        )}

        {guest ? (
          <p className="text-xs text-ink-400">Guest submission — no comments; approve or decline it.</p>
        ) : (
          <div className="space-y-2 border-t border-ink-200 pt-3 dark:border-ink-800">
            <div className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-ink-500">
              <MessageSquare size={13} /> Comments
            </div>
            <CommentThread submissionId={item.id} canReply={!open} placeholder="Add a comment…" />
            {open && (
              <div className="space-y-2">
                <textarea
                  className="input min-h-[4rem] text-sm"
                  placeholder="What needs improving? (sent with “Request changes”)"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <button
                  className="btn-secondary"
                  disabled={busy || !note.trim()}
                  onClick={() => run(() => requestChanges(item.id, note))}
                >
                  <MessageSquare size={15} /> Request changes
                </button>
              </div>
            )}
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </section>

      <SongSheet song={song} preview />
    </div>
  );
}
