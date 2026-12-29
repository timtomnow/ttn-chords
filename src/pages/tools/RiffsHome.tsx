// Drills & Skills → Riffs: the personal riff library. Create, edit, duplicate,
// delete, and open one to practise it. Riffs live in the cloud (or locally for
// guests) and can be dropped into songs from the song editor.

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Copy, Guitar, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { TabView } from '@/components/riffs/TabView';
import { BackToTools } from './DrillsHome';
import { createRiff, deleteRiff, saveRiffToLibrary, useRiffs } from '@/db/repo';
import { getFretboardInstrument } from '@/lib/fretboard';
import type { Riff } from '@/types';

export function RiffsHome() {
  const riffs = useRiffs();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function onNew() {
    setBusy(true);
    try {
      const id = await createRiff();
      navigate(`${id}/edit`);
    } catch (err) {
      alert(`Couldn't create a riff: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const newButton = (
    <button type="button" className="btn-primary" onClick={onNew} disabled={busy}>
      <Plus size={16} /> New riff
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <BackToTools label="Drills & Skills" />
      <PageHeader
        title="Riffs"
        subtitle="Write short tabs, then practise them with the fretboard and a metronome."
        actions={riffs?.length ? newButton : undefined}
      />
      {riffs === undefined ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : riffs.length === 0 ? (
        <EmptyState
          icon={Guitar}
          title="No riffs yet"
          description="Pick an instrument, set the bars and rhythm, then tap in the frets — hammer-ons, pull-offs, slides and bends included."
          action={newButton}
        />
      ) : (
        <div className="space-y-3">
          {riffs.map((r) => (
            <RiffCard key={r.id} riff={r} />
          ))}
        </div>
      )}
    </div>
  );
}

function RiffCard({ riff }: { riff: Riff }) {
  const navigate = useNavigate();
  return (
    <div className="card space-y-2 p-3">
      <div className="flex items-center gap-2">
        <Link to={riff.id} className="min-w-0 flex-1">
          <span className="block truncate font-medium">{riff.name || 'Untitled riff'}</span>
          <span className="block text-xs text-ink-500 dark:text-ink-400">
            {getFretboardInstrument(riff.instrument).label} · {riff.bars.length} bar
            {riff.bars.length === 1 ? '' : 's'} · {riff.timeSignature.beats}/{riff.timeSignature.unit}
            {riff.tempo ? ` · ${riff.tempo} BPM` : ''}
          </span>
        </Link>
        <button
          type="button"
          className="btn-ghost p-2"
          title="Duplicate"
          aria-label="Duplicate"
          onClick={() => void saveRiffToLibrary(riff, `${riff.name} (copy)`)}
        >
          <Copy size={16} />
        </button>
        <button
          type="button"
          className="btn-ghost p-2 text-red-600"
          title="Delete"
          aria-label="Delete"
          onClick={() => {
            if (confirm(`Delete “${riff.name}”? Songs that use it keep their own copy.`)) {
              void deleteRiff(riff.id);
            }
          }}
        >
          <Trash2 size={16} />
        </button>
      </div>
      {riff.notes.length > 0 && (
        <Link to={riff.id} className="block">
          <TabView riff={riff} compact />
        </Link>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary h-9 px-3" onClick={() => navigate(`${riff.id}/edit`)}>
          <Pencil size={15} /> Edit
        </button>
        <button type="button" className="btn-primary h-9 px-3" onClick={() => navigate(riff.id)}>
          <Play size={15} /> Practise
        </button>
      </div>
    </div>
  );
}
