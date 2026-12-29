// Drills & Skills → Riffs → Edit: the riff editor on a library riff, with a
// debounced autosave (like the song editor) and a flush before leaving.

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Play, Trash2, Users } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/ui/PageHeader';
import { RiffEditor } from '@/components/riffs/RiffEditor';
import { BackToTools } from './DrillsHome';
import { deleteRiff, updateRiff, useRiff, useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD } from '@/lib/fretboard';
import type { Riff } from '@/types';

export function RiffEditPage() {
  const { id } = useParams();
  const found = useRiff(id);
  const { isAdmin } = useAuth();
  if (found === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (found === null || (!found.mine && !isAdmin)) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackToTools to="../.." label="Riffs" />
        <p className="text-sm text-ink-500">
          {found === null
            ? 'That riff doesn’t exist (it may have been deleted).'
            : 'This is a shared riff — copy it to My riffs to change it.'}
        </p>
      </div>
    );
  }
  return <Editor key={found.riff.id} initial={found.riff} canShare={isAdmin} />;
}

function Editor({ initial, canShare }: { initial: Riff; canShare: boolean }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const preferFlats = { ...DEFAULT_FRETBOARD, ...settings?.fretboard }.preferFlats;
  const [riff, setRiff] = useState(initial);
  const [saved, setSaved] = useState(true);
  const latest = useRef(riff);
  latest.current = riff;

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved(false);
    const h = setTimeout(() => {
      void updateRiff(latest.current).then(() => setSaved(true));
    }, 600);
    return () => clearTimeout(h);
  }, [riff]);

  async function go(to: string) {
    if (!saved) await updateRiff(latest.current);
    navigate(to, { relative: 'path' });
  }

  return (
    <div className="mx-auto max-w-3xl">
      <button
        type="button"
        onClick={() => void go('../..')}
        className="mb-2 text-sm text-ink-500 hover:text-accent dark:text-ink-400"
      >
        ‹ Riffs
      </button>
      <PageHeader
        title={riff.name || 'Untitled riff'}
        subtitle={saved ? 'Saved' : 'Saving…'}
        actions={
          <>
            <button
              type="button"
              className="btn-ghost p-2 text-red-600"
              title="Delete riff"
              aria-label="Delete riff"
              onClick={async () => {
                if (!confirm(`Delete “${riff.name}”?`)) return;
                await deleteRiff(riff.id);
                navigate('../..', { relative: 'path' });
              }}
            >
              <Trash2 size={16} />
            </button>
            <button type="button" className="btn-primary" onClick={() => void go('..')}>
              <Play size={16} /> Practise
            </button>
          </>
        }
      />
      {canShare && (
        <label className="card mb-4 flex cursor-pointer items-center justify-between gap-3 p-3">
          <span className="flex items-center gap-2 text-sm">
            <Users size={16} className="text-accent" />
            <span>
              Shared with everyone
              <span className="block text-xs text-ink-500 dark:text-ink-400">
                Everyone (guests too) sees it under Drills &amp; Skills → Riffs and can practise it.
              </span>
            </span>
          </span>
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-accent"
            checked={!!riff.shared}
            onChange={(e) => setRiff({ ...riff, shared: e.target.checked || undefined })}
          />
        </label>
      )}
      <RiffEditor riff={riff} onChange={setRiff} preferFlats={preferFlats} />
    </div>
  );
}
