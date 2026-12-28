import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Music, Plus, Search, Users } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { createSong, useGroupSections, useMySubmissions, useSongwriterMode, useSongs } from '@/db/repo';
import { SubmissionBadge } from '@/components/songs/Review';
import type { Song } from '@/types';
import { parseChordPro } from '@/lib/chordpro';

export function SongList() {
  const songs = useSongs();
  const sections = useGroupSections();
  const submissions = useMySubmissions();
  const navigate = useNavigate();
  const songwriter = useSongwriterMode();
  const [query, setQuery] = useState('');
  const [importOpen, setImportOpen] = useState(false);

  const match = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list: Song[] | undefined) =>
      !list || !q
        ? list
        : list.filter(
            (s) =>
              s.title.toLowerCase().includes(q) ||
              (s.artist ?? '').toLowerCase().includes(q) ||
              s.tags.some((t) => t.includes(q)),
          );
  }, [query]);
  const filtered = useMemo(() => match(songs), [match, songs]);
  const filteredSections = useMemo(
    () => (sections ?? []).map((g) => ({ ...g, songs: match(g.songs) ?? [] })).filter((g) => g.songs.length),
    [match, sections],
  );
  const shared = (sections ?? []).length > 0;
  const any = (songs?.length ?? 0) > 0 || shared;

  async function quickAdd() {
    const id = await createSong({ title: 'Untitled song' });
    navigate(`${id}/edit`);
  }

  return (
    <div>
      <PageHeader
        title="Songs"
        subtitle="Your songbook"
        actions={
          songwriter ? (
            <>
              <button className="btn-secondary" onClick={() => setImportOpen(true)}>
                Import
              </button>
              <button className="btn-primary" onClick={quickAdd}>
                <Plus size={16} /> New
              </button>
            </>
          ) : undefined
        }
      />

      {any && (
        <div className="relative mb-5">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
          />
          <input
            className="input pl-9"
            placeholder="Search title, artist, or tag…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {songs === undefined ? null : !any ? (
        <EmptyState
          icon={Music}
          title="No songs yet"
          description={
            songwriter
              ? 'Create a song or import ChordPro to get started.'
              : 'Sync a starter library from Settings, or turn on songwriter mode there to add your own.'
          }
          action={
            songwriter ? (
              <button className="btn-primary" onClick={quickAdd}>
                <Plus size={16} /> New song
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {filtered && filtered.length > 0 && (
            <>
              {shared && <h2 className="label mb-2">My songs</h2>}
              <ul className="space-y-2">
                {filtered.map((s) => (
                  <SongRow
                    key={s.id}
                    song={s}
                    onOpen={() => navigate(s.id)}
                    badge={<SubmissionBadge status={submissions?.get(s.id)?.status} />}
                  />
                ))}
              </ul>
            </>
          )}
          {filteredSections.map((g) => (
            <section key={g.id}>
              <h2 className="label mb-2 mt-6 flex items-center gap-1.5">
                {g.visibility === 'public' ? <Users size={13} /> : <Lock size={13} />} {g.title}
              </h2>
              <ul className="space-y-2">
                {g.songs.map((s) => (
                  <SongRow key={s.id} song={s} onOpen={() => navigate(s.id)} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}

function SongRow({ song: s, onOpen, badge }: { song: Song; onOpen: () => void; badge?: React.ReactNode }) {
  return (
    <li>
      <button
        onClick={onOpen}
        className="card flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:border-accent"
      >
        <div className="min-w-0">
          <div className="truncate font-medium">{s.title}</div>
          <div className="truncate text-sm text-ink-500 dark:text-ink-400">
            {[s.artist, s.key && `Key ${s.key}`].filter(Boolean).join(' · ') || '—'}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {s.tags.length > 0 && (
            <div className="hidden gap-1 sm:flex">
              {s.tags.slice(0, 3).map((t) => (
                <span key={t} className="chip">
                  {t}
                </span>
              ))}
            </div>
          )}
          {badge}
        </div>
      </button>
    </li>
  );
}

function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function doImport() {
    setError('');
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const doc = parseChordPro(trimmed);
      const id = await createSong({
        title: doc.meta.title || 'Imported song',
        artist: doc.meta.artist,
        key: doc.meta.key,
        capo: doc.meta.capo,
        tempo: doc.meta.tempo,
        timeSignature: doc.meta.timeSignature,
        sections: doc.sections,
        source: trimmed,
      });
      setText('');
      onClose();
      navigate(id);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import ChordPro"
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={doImport}>
            Import as draft
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-500 dark:text-ink-400">
        Paste ChordPro text. Chords use <code>[G]</code> markers; timing uses the{' '}
        <code>[G@beat]</code> extension. You can clean it up after importing.
      </p>
      <textarea
        className="input min-h-[40vh] font-mono text-xs"
        placeholder={'{title: Song}\n{start_of_verse}\n[G]Amazing [C]grace\n{end_of_verse}'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}
