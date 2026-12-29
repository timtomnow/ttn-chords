// /songs/:id/riffs/:riffId/practise — practise one of a song's own riffs (the
// copy in `Song.riffs`), opened from the song editor or the ✱ riff markers in
// the player. Works for shared songs too, so students can practise them.

import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { RiffPractice } from '@/components/riffs/RiffPractice';
import { saveRiffToLibrary, useSong } from '@/db/repo';
import { riffSubtitle } from '@/lib/riff';

export function SongRiffPractice() {
  const { id, riffId } = useParams<{ id: string; riffId: string }>();
  const navigate = useNavigate();
  const song = useSong(id);
  const [copied, setCopied] = useState(false);
  if (song === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  const riff = song?.riffs?.find((r) => r.id === riffId);

  // Back to wherever this was opened from (the player or the editor).
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(song ? `/songs/${song.id}` : '/songs'));

  if (!song || !riff) {
    return (
      <div>
        <button className="btn-ghost mb-4" onClick={back}>
          <ArrowLeft size={16} /> Back
        </button>
        <p className="text-sm text-ink-500">That riff isn’t in this song any more.</p>
      </div>
    );
  }

  return (
    <RiffPractice
      key={riff.id}
      riff={riff}
      header={
        <div>
          <button className="btn-ghost -ml-2 mb-2" onClick={back}>
            <ArrowLeft size={16} /> {song.title}
          </button>
          <PageHeader
            title={riff.name || 'Untitled riff'}
            subtitle={riffSubtitle(riff)}
            actions={
              <button
                type="button"
                className="btn-secondary"
                disabled={copied}
                title="Keep a copy in Drills & Skills → Riffs"
                onClick={async () => {
                  await saveRiffToLibrary(riff);
                  setCopied(true);
                }}
              >
                <Copy size={15} /> {copied ? 'Copied' : 'Copy to My riffs'}
              </button>
            }
          />
        </div>
      }
    />
  );
}
