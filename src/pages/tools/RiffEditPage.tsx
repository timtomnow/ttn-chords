// Drills & Skills → Riffs → Edit: the riff editor on a library riff, with a
// debounced autosave (like the song editor) and a flush before leaving.

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Play, Trash2 } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RiffEditor } from '@/components/riffs/RiffEditor';
import { BackToTools } from './DrillsHome';
import { deleteRiff, updateRiff, useRiff, useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD } from '@/lib/fretboard';
import type { Riff } from '@/types';

export function RiffEditPage() {
  const { id } = useParams();
  const riff = useRiff(id);
  if (riff === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (riff === null) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackToTools to="../.." label="Riffs" />
        <p className="text-sm text-ink-500">That riff doesn’t exist (it may have been deleted).</p>
      </div>
    );
  }
  return <Editor key={riff.id} initial={riff} />;
}

function Editor({ initial }: { initial: Riff }) {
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
      <RiffEditor riff={riff} onChange={setRiff} preferFlats={preferFlats} />
    </div>
  );
}
