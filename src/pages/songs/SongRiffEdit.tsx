// /songs/:id/riffs/:riffId — the riff editor on one of a song's own riffs
// (`Song.riffs`). Autosaves into the song (debounced, flushed on leaving) and
// returns to the song editor.

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Save } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RiffEditor } from '@/components/riffs/RiffEditor';
import { saveRiffToLibrary, updateSong, useSettings, useSong } from '@/db/repo';
import { DEFAULT_FRETBOARD } from '@/lib/fretboard';
import type { Riff, Song } from '@/types';

export function SongRiffEdit() {
  const { id, riffId } = useParams<{ id: string; riffId: string }>();
  const navigate = useNavigate();
  const song = useSong(id);
  if (song === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  const riff = song?.riffs?.find((r) => r.id === riffId);
  if (!song || !riff) {
    return (
      <div>
        <button className="btn-ghost mb-4" onClick={() => navigate(song ? `/songs/${song.id}/edit` : '/songs')}>
          <ArrowLeft size={16} /> Back
        </button>
        <p className="text-sm text-ink-500">That riff isn’t in this song any more.</p>
      </div>
    );
  }
  return <Editor key={riff.id} song={song} initial={riff} />;
}

function Editor({ song, initial }: { song: Song; initial: Riff }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const preferFlats = { ...DEFAULT_FRETBOARD, ...settings?.fretboard }.preferFlats;
  const [riff, setRiff] = useState(initial);
  const [saved, setSaved] = useState(true);
  const [copied, setCopied] = useState(false);
  const latest = useRef(riff);
  latest.current = riff;

  // Write only this riff into whatever the song's riffs are now.
  const write = (r: Riff) =>
    updateSong(song.id, {
      riffs: (song.riffs ?? []).map((x) => (x.id === r.id ? { ...r, updatedAt: Date.now() } : x)),
    });
  const writeRef = useRef(write);
  writeRef.current = write;

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved(false);
    const h = setTimeout(() => {
      void writeRef.current(latest.current).then(() => setSaved(true));
    }, 600);
    return () => clearTimeout(h);
  }, [riff]);

  async function done() {
    if (!saved) await write(latest.current);
    navigate(`/songs/${song.id}/edit`);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between">
        <button className="btn-ghost -ml-2" onClick={() => void done()}>
          <ArrowLeft size={16} /> {song.title}
        </button>
        <span className="flex items-center gap-1 text-xs text-ink-400">
          {saved ? (
            <>
              <Check size={14} /> Saved
            </>
          ) : (
            'Saving…'
          )}
        </span>
      </div>
      <PageHeader
        title="Edit riff"
        subtitle="This riff belongs to the song. Saving a copy to My riffs lets you practise it in Drills & Skills."
        actions={
          <button
            type="button"
            className="btn-secondary"
            onClick={async () => {
              await saveRiffToLibrary(latest.current);
              setCopied(true);
            }}
            disabled={copied}
          >
            <Save size={15} /> {copied ? 'Saved to My riffs' : 'Save to My riffs'}
          </button>
        }
      />
      <RiffEditor riff={riff} onChange={setRiff} preferFlats={preferFlats} />
    </div>
  );
}
