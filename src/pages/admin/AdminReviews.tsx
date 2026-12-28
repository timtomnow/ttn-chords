// Admin: songs submitted for sharing. Waiting ones first (oldest first),
// then the ones sent back for changes, then a short history of decisions.

import { Link } from 'react-router-dom';
import { ChevronRight, Inbox } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { SubmissionBadge } from '@/components/songs/Review';
import { useReviewQueue, type ReviewItem } from '@/db/repo';

export function AdminReviews() {
  const queue = useReviewQueue();
  if (queue === undefined) return <p className="text-sm text-ink-500">Loading…</p>;

  const pending = queue.filter((q) => q.status === 'pending');
  const changes = queue.filter((q) => q.status === 'changes_requested');
  const decided = queue
    .filter((q) => q.status === 'approved' || q.status === 'denied')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 20);

  return (
    <div>
      <PageHeader title="Song reviews" subtitle="Songs submitted for sharing — approve them into groups" />
      {queue.length === 0 ? (
        <EmptyState icon={Inbox} title="Nothing to review" description="Submitted songs will show up here." />
      ) : (
        <div className="space-y-6">
          <Group title={`Waiting for review (${pending.length})`} items={pending} empty="All caught up." />
          {changes.length > 0 && <Group title="Changes requested — waiting on the submitter" items={changes} />}
          {decided.length > 0 && <Group title="Recently decided" items={decided} />}
        </div>
      )}
    </div>
  );
}

function Group({ title, items, empty }: { title: string; items: ReviewItem[]; empty?: string }) {
  return (
    <section>
      <h2 className="label mb-2">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-ink-400">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((q) => (
            <li key={q.id}>
              <Link
                to={q.id}
                className="card flex items-center justify-between gap-3 px-4 py-3 transition hover:border-accent"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{q.title}</div>
                  <div className="truncate text-sm text-ink-500 dark:text-ink-400">
                    {[q.artist, q.submitterName ?? 'Guest', new Date(q.updatedAt).toLocaleDateString()]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <SubmissionBadge status={q.status} />
                  <ChevronRight size={16} className="text-ink-400" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
