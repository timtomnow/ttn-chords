// Drills & Skills → Riffs: my riff library plus the riffs shared with
// everyone. Create, edit, duplicate, delete, and open one to practise it.
// Admins can share a riff with everyone (or write one that's shared from the
// start); everyone else can practise a shared riff or copy it to their own.

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Copy, Guitar, Pencil, Play, Plus, Trash2, Users } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { TabView } from '@/components/riffs/TabView';
import { BackToTools } from './DrillsHome';
import {
  createRiff,
  deleteRiff,
  saveRiffToLibrary,
  updateRiff,
  useRiffs,
  useSharedRiffs,
} from '@/db/repo';
import { useAuth } from '@/auth/AuthProvider';
import { riffSubtitle } from '@/lib/riff';
import type { Riff } from '@/types';

export function RiffsHome() {
  const riffs = useRiffs();
  const shared = useSharedRiffs();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function onNew(asShared = false) {
    setBusy(true);
    try {
      const id = await createRiff(asShared ? { shared: true, name: 'New shared riff' } : {});
      navigate(`${id}/edit`);
    } catch (err) {
      alert(`Couldn't create a riff: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const newButtons = (
    <>
      {isAdmin && (
        <button type="button" className="btn-secondary" onClick={() => void onNew(true)} disabled={busy}>
          <Users size={16} /> New shared riff
        </button>
      )}
      <button type="button" className="btn-primary" onClick={() => void onNew()} disabled={busy}>
        <Plus size={16} /> New riff
      </button>
    </>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <BackToTools label="Drills & Skills" />
      <PageHeader
        title="Riffs"
        subtitle="Write short tabs, then practise them with the fretboard and a metronome."
      />
      <div className="mb-3 flex flex-wrap justify-end gap-2">{newButtons}</div>

      {riffs === undefined ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : (
        <section className="space-y-3">
          <h2 className="label">My riffs</h2>
          {riffs.length === 0 ? (
            <EmptyState
              icon={Guitar}
              title="No riffs of your own yet"
              description="Pick an instrument, set the bars and rhythm, then tap in the frets — hammer-ons, pull-offs, slides and bends included."
            />
          ) : (
            riffs.map((r) => <RiffCard key={r.id} riff={r} mine isAdmin={isAdmin} />)
          )}
        </section>
      )}

      {!!shared?.length && (
        <section className="mt-8 space-y-3">
          <h2 className="label">Shared riffs</h2>
          <p className="-mt-1 text-xs text-ink-500 dark:text-ink-400">
            From your teacher — practise them, or copy one to My riffs to change it.
          </p>
          {shared.map((r) => (
            <RiffCard key={r.id} riff={r} mine={false} isAdmin={isAdmin} />
          ))}
        </section>
      )}
    </div>
  );
}

function RiffCard({ riff, mine, isAdmin }: { riff: Riff; mine: boolean; isAdmin: boolean }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);
  const canEdit = mine || isAdmin;
  return (
    <div className="card space-y-2 p-3">
      <div className="flex items-center gap-1">
        <Link to={riff.id} className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate font-medium">
            {riff.name || 'Untitled riff'}
            {riff.shared && mine && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                <Users size={10} /> Shared
              </span>
            )}
          </span>
          <span className="block text-xs text-ink-500 dark:text-ink-400">
            {riffSubtitle(riff)}
            {riff.tempo ? ` · ${riff.tempo} BPM` : ''}
          </span>
        </Link>
        {isAdmin && mine && (
          <button
            type="button"
            className={['btn-ghost p-2', riff.shared ? 'text-accent' : ''].join(' ')}
            title={riff.shared ? 'Shared with everyone — tap to stop sharing' : 'Share with everyone'}
            aria-label={riff.shared ? 'Stop sharing' : 'Share with everyone'}
            aria-pressed={!!riff.shared}
            onClick={() => void updateRiff({ ...riff, shared: riff.shared ? undefined : true })}
          >
            <Users size={16} />
          </button>
        )}
        <button
          type="button"
          className="btn-ghost p-2"
          title={mine ? 'Duplicate' : 'Copy to My riffs'}
          aria-label={mine ? 'Duplicate' : 'Copy to My riffs'}
          disabled={copied}
          onClick={async () => {
            await saveRiffToLibrary(riff, mine ? `${riff.name} (copy)` : undefined);
            if (!mine) setCopied(true);
          }}
        >
          {copied ? <span className="text-xs text-accent">Copied</span> : <Copy size={16} />}
        </button>
        {canEdit && (
          <button
            type="button"
            className="btn-ghost p-2 text-red-600"
            title="Delete"
            aria-label="Delete"
            onClick={() => {
              const extra = riff.shared ? ' It is shared — everyone loses it.' : '';
              if (confirm(`Delete “${riff.name}”?${extra} Songs that use it keep their own copy.`)) {
                void deleteRiff(riff.id);
              }
            }}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {riff.notes.length > 0 && (
        <Link to={riff.id} className="block">
          <TabView riff={riff} compact />
        </Link>
      )}
      <div className="flex justify-end gap-2">
        {canEdit && (
          <button type="button" className="btn-secondary h-9 px-3" onClick={() => navigate(`${riff.id}/edit`)}>
            <Pencil size={15} /> Edit
          </button>
        )}
        <button type="button" className="btn-primary h-9 px-3" onClick={() => navigate(riff.id)}>
          <Play size={15} /> Practise
        </button>
      </div>
    </div>
  );
}
