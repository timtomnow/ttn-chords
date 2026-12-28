import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, ListMusic, Minus, MoveHorizontal, Pencil, Play, Plus, Users } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { ReviewPanel } from '@/components/songs/Review';
import {
  copySongToMine,
  useIsSharedSong,
  useSongGroups,
  useSongwriterMode,
  useIsOwnedSong,
  useRhythmPatternsByIds,
  useRhythmSymbolMap,
  useSong,
} from '@/db/repo';
import { ChordLine } from '@/components/chords/ChordLine';
import { ChordChart } from '@/components/chords/ChordChart';
import { ChordPopover } from '@/components/chords/ChordPopover';
import { useChartResolver } from '@/components/chords/useChartResolver';
import { RhythmChart } from '@/components/rhythm/RhythmChart';
import { preferFlatsForKey, transposeChordSymbol } from '@/lib/music';
import { occurrenceLabel, sectionsOf, slotsOf, uniqueChordsInSlots, sortedDifficulties } from '@/lib/song';
import { SongNotes } from './SongNotes';
import type { Song } from '@/types';

export function SongView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const song = useSong(id);

  if (song === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (song === null) {
    return (
      <div>
        <button className="btn-ghost mb-4" onClick={() => navigate('/songs')}>
          <ArrowLeft size={16} /> Back
        </button>
        <p className="text-sm text-ink-500">Song not found.</p>
      </div>
    );
  }
  return <View key={song.id} song={song} />;
}

/**
 * The song page. `preview` (the admin review page) shows the song only — no
 * actions, no notes, no review panel.
 */
export function SongSheet({ song, preview = false }: { song: Song; preview?: boolean }) {
  return <View song={song} preview={preview} />;
}

function View({ song, preview = false }: { song: Song; preview?: boolean }) {
  const navigate = useNavigate();
  const songwriter = useSongwriterMode();
  const { isAdmin } = useAuth();
  // Bundle (paid) songs aren't the user's to edit — only personal songs are.
  // Shared (group) songs: only admins edit them; everyone else can copy.
  const owned = useIsOwnedSong(song.id);
  const shared = useIsSharedSong(song.id) && !owned;
  const groups = useSongGroups(song.id);
  const canEdit = !preview && songwriter && (owned || (isAdmin && shared));
  const [copying, setCopying] = useState(false);
  const [transpose, setTranspose] = useState(0);
  const difficulties = sortedDifficulties(song);
  const [diffId, setDiffId] = useState(song.defaultDifficultyId);
  // Pool (unique authored parts) vs. slots (performance order — a chorus the
  // arrangement plays four times appears four times).
  const sections = useMemo(() => sectionsOf(song, diffId), [song, diffId]);
  const slots = useMemo(() => slotsOf(song, diffId), [song, diffId]);
  const [popover, setPopover] = useState<{ chord: string; anchor: { x: number; y: number } } | null>(
    null,
  );
  const { resolve, instrument } = useChartResolver();

  const flats = preferFlatsForKey(song.key);
  const chords = useMemo(
    () => uniqueChordsInSlots(slots, transpose, flats),
    [slots, transpose, flats],
  );

  const patternIds = useMemo(
    () => sections.map((s) => s.rhythmPatternId).filter((id): id is string => Boolean(id)),
    [sections],
  );
  const patterns = useRhythmPatternsByIds(patternIds);
  const symbolMap = useRhythmSymbolMap();

  const shownKey = song.key
    ? transposeChordSymbol(song.key, transpose, flats)
    : undefined;

  return (
    <div>
      {!preview && (
      <div className="mb-4 flex items-center justify-between">
        <button className="btn-ghost -ml-2" onClick={() => navigate('/songs')}>
          <ArrowLeft size={16} /> Songs
        </button>
        <div className="flex gap-2">
          {canEdit && (
            <>
              <button className="btn-secondary" onClick={() => navigate('edit')}>
                <Pencil size={15} /> Edit
              </button>
              <button
                className="btn-secondary"
                onClick={() => navigate(diffId ? `tag?d=${encodeURIComponent(diffId)}` : 'tag')}
                title="Tag beats by playing along"
              >
                <MoveHorizontal size={15} /> Tag beats
              </button>
              <button
                className="btn-secondary"
                onClick={() =>
                  navigate(diffId ? `tag-grid?d=${encodeURIComponent(diffId)}` : 'tag-grid')
                }
                title="Tap lyric syllables onto beats, then drop chords on beats"
              >
                <ListMusic size={15} /> Beats &amp; chords
              </button>
            </>
          )}
          <button className="btn-primary" onClick={() => navigate('perform')}>
            <Play size={15} /> Perform
          </button>
        </div>
      </div>
      )}

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">{song.title}</h1>
        <p className="mt-1 text-sm text-ink-500 dark:text-ink-400">
          {[
            song.artist,
            shownKey && `Key ${shownKey}`,
            song.capo ? `Capo ${song.capo}` : null,
            song.tempo && `${song.tempo} BPM`,
            song.timeSignature && `${song.timeSignature.beats}/${song.timeSignature.unit}`,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </p>
      </header>

      {!preview && owned && <ReviewPanel song={song} />}
      {!preview && shared && (
        <section className="card mb-5 flex flex-wrap items-center gap-2 p-3 text-sm">
          <Users size={16} className="text-accent" />
          <span className="text-ink-600 dark:text-ink-300">
            Shared song{groups.length ? ` · ${groups.map((g) => g.title).join(', ')}` : ''}.
            {isAdmin ? ' As an admin you can edit it.' : ''}
          </span>
          <button
            className="btn-secondary ml-auto px-3 py-1 text-sm"
            disabled={copying}
            onClick={async () => {
              setCopying(true);
              try {
                const id = await copySongToMine(song);
                navigate(`/songs/${id}`);
              } finally {
                setCopying(false);
              }
            }}
            title="Copy into your own songs to change it"
          >
            <Copy size={14} /> Make my own copy
          </button>
        </section>
      )}

      {difficulties.length > 1 && (
        <div className="mb-3 flex items-center gap-2">
          <span className="label">Difficulty</span>
          <select
            className="input h-8 w-auto py-0 text-sm"
            value={diffId ?? difficulties[0].id}
            onChange={(e) => setDiffId(e.target.value)}
          >
            {difficulties.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label ? `${d.label} (L${d.level})` : `Level ${d.level}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Transpose control */}
      <div className="mb-5 flex items-center gap-2">
        <span className="label">Transpose</span>
        <div className="flex items-center gap-1">
          <button className="btn-secondary px-2 py-1" onClick={() => setTranspose((t) => t - 1)}>
            <Minus size={14} />
          </button>
          <span className="w-10 text-center text-sm tabular-nums">
            {transpose > 0 ? `+${transpose}` : transpose}
          </span>
          <button className="btn-secondary px-2 py-1" onClick={() => setTranspose((t) => t + 1)}>
            <Plus size={14} />
          </button>
          {transpose !== 0 && (
            <button className="btn-ghost ml-1 text-xs" onClick={() => setTranspose(0)}>
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Chart strip: every chord used, for the active instrument */}
      {chords.length > 0 && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="label">Chords · {instrument?.name}</h2>
          </div>
          <div className="flex flex-wrap gap-4 overflow-x-auto rounded-2xl border border-ink-200 p-4 dark:border-ink-800">
            {chords.map((c) => {
              const chart = resolve(c);
              return chart ? (
                <ChordChart key={c} chart={chart} size="sm" />
              ) : (
                <figure key={c} className="inline-flex flex-col items-center justify-center gap-1">
                  <div className="flex h-16 w-12 items-center justify-center rounded border border-dashed border-ink-300 text-xs text-ink-400 dark:border-ink-700">
                    ?
                  </div>
                  <figcaption className="text-xs font-semibold text-ink-500">{c}</figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      )}

      {/* Body */}
      <div className="space-y-6">
        {slots.map((slot, i) => {
          const section = slot.section;
          const pattern = section.rhythmPatternId
            ? patterns?.get(section.rhythmPatternId)
            : undefined;
          return (
            <section key={slot.key}>
              <h3 className="mb-2 flex flex-wrap items-baseline gap-2 text-sm font-semibold uppercase tracking-wide text-accent">
                {occurrenceLabel(slots, i)}
                {slot.repeat > 1 && <span className="text-ink-400">×{slot.repeat}</span>}
                {slot.transpose !== 0 && (
                  <span className="text-ink-400">
                    {slot.transpose > 0 ? `+${slot.transpose}` : slot.transpose}
                  </span>
                )}
                {slot.notes && (
                  <span className="normal-case tracking-normal text-ink-400">{slot.notes}</span>
                )}
              </h3>
              {pattern && (
                <div className="mb-3 overflow-x-auto">
                  <RhythmChart pattern={pattern} symbols={symbolMap} size="sm" />
                </div>
              )}
              <div className="space-y-2">
                {section.lines.map((line) => (
                  <ChordLine
                    key={line.id}
                    line={line}
                    transpose={transpose + slot.transpose}
                    preferFlats={flats}
                    onChordClick={(chord, anchor) => setPopover({ chord, anchor })}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {!preview && <SongNotes songId={song.id} />}

      {popover && (
        <ChordPopover
          chord={popover.chord}
          anchor={popover.anchor}
          onClose={() => setPopover(null)}
        />
      )}
    </div>
  );
}
