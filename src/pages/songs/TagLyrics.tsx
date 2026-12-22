// Tag lyric beats: after the chords are beat-tagged, read through the lyric and
// tap each syllable that lands on a beat. Each tap pins that syllable to the
// next beat (a "lyric anchor" — see lib/lyricBeats.ts), so the Beats view's dots
// sit exactly where the words fall instead of being estimated between chords.
//
// The lines are drawn with the same layout as the Beats view (lib/beatRow.ts),
// so every tap is previewed live. Tap an anchored syllable again to remove it.
// Edits are held locally until Save. Works on the section POOL (what beat edits
// write to), so a chorus is tagged once for every time it's played.

import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Eraser, SkipForward, Undo2 } from 'lucide-react';
import { updateDifficultySections, useSettings, useSong } from '@/db/repo';
import { BeatChordLine } from '@/components/chords/BeatChordLine';
import { beatStep, isLyricAnchor, layoutSectionBeats } from '@/lib/beatRow';
import {
  beatLabel,
  clearLyricBeats,
  nextCursor,
  placeLyricBeat,
  removeLyricBeat,
} from '@/lib/lyricBeats';
import { defaultLabelForKind } from '@/lib/chordpro';
import { preferFlatsForKey, transposeChordSymbol } from '@/lib/music';
import { sectionsOf } from '@/lib/song';
import { DEFAULT_TS, hasAnyBeats, quarterBeatsPerBar } from '@/lib/timeline';
import type { Section, Song, TimeSignature } from '@/types';

/** Tap step choices, in quarter-note beats. */
const STEPS = [
  { label: '1/8', beats: 0.5 },
  { label: '1/4', beats: 1 },
  { label: 'dotted 1/4', beats: 1.5 },
  { label: '1/2', beats: 2 },
] as const;

export function TagLyrics() {
  const { id } = useParams<{ id: string }>();
  const song = useSong(id);
  const navigate = useNavigate();
  if (song === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (song === null) {
    return (
      <div>
        <button className="btn-ghost mb-4" onClick={() => navigate('/songs')}>
          <ArrowLeft size={16} /> Songs
        </button>
        <p className="text-sm text-ink-500">Song not found.</p>
      </div>
    );
  }
  return <LyricTagger key={song.id} song={song} />;
}

type Cursor = { sectionIndex: number; beat: number } | null;

function LyricTagger({ song }: { song: Song }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const [searchParams] = useSearchParams();
  const difficultyId = searchParams.get('d') ?? song.defaultDifficultyId;
  const flats = preferFlatsForKey(song.key);
  const songTs = song.timeSignature ?? settings?.defaultTimeSignature ?? DEFAULT_TS;

  const initial = useMemo(() => sectionsOf(song, difficultyId), [song, difficultyId]);
  const [working, setWorking] = useState<Section[]>(initial);
  const [history, setHistory] = useState<{ sections: Section[]; cursor: Cursor }[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [step, setStep] = useState<number>(() => beatStep(songTs));
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = history.length > 0;
  const back = `/songs/${song.id}/perform`;

  const tsOf = (s: Section): TimeSignature => s.timeSignature ?? songTs;

  function commit(sectionIndex: number, next: Section, nextCur: Cursor) {
    setHistory((h) => [...h, { sections: working, cursor }]);
    setWorking((ws) => ws.map((s, i) => (i === sectionIndex ? next : s)));
    setCursor(nextCur);
    setMessage(null);
  }

  function tap(sectionIndex: number, lineIndex: number, col: number) {
    const section = working[sectionIndex];
    const existing = section.lines[lineIndex].events.find(
      (e) => e.charIndex === col && isLyricAnchor(e),
    );
    if (existing) {
      // Untag, and point the cursor back at that beat so a re-tap lands there.
      const beat = existing.beat!.n / existing.beat!.d;
      commit(sectionIndex, removeLyricBeat(section, existing.id), { sectionIndex, beat });
      return;
    }
    const cur = cursor && cursor.sectionIndex === sectionIndex ? cursor.beat : null;
    const r = placeLyricBeat(section, lineIndex, col, cur, step);
    if (!r.ok) {
      setMessage(r.error);
      return;
    }
    commit(sectionIndex, r.section, {
      sectionIndex,
      beat: nextCursor(r.section, r.beat, step),
    });
  }

  function skip() {
    if (!cursor) return;
    setCursor({
      ...cursor,
      beat: nextCursor(working[cursor.sectionIndex], cursor.beat, step),
    });
  }

  function undo() {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setWorking(last.sections);
    setCursor(last.cursor);
  }

  async function save() {
    setSaving(true);
    try {
      await updateDifficultySections(song.id, difficultyId, working);
      navigate(back);
    } finally {
      setSaving(false);
    }
  }

  if (!hasAnyBeats(song, difficultyId)) {
    return (
      <div className="space-y-4">
        <button className="btn-ghost -ml-2" onClick={() => navigate(back)}>
          <ArrowLeft size={16} /> Back
        </button>
        <p className="text-sm text-ink-500">
          Tag the chord beats first — lyric beats are placed between them.
        </p>
        <button
          className="btn-primary"
          onClick={() =>
            navigate(
              `/songs/${song.id}/tag${difficultyId ? `?d=${encodeURIComponent(difficultyId)}` : ''}`,
            )
          }
        >
          Tag beats
        </button>
      </div>
    );
  }

  const cursorSection = cursor ? working[cursor.sectionIndex] : undefined;
  const cursorText =
    cursor && cursorSection
      ? `${cursorSection.label || defaultLabelForKind(cursorSection.kind)} · ${beatLabel(
          cursor.beat,
          quarterBeatsPerBar(tsOf(cursorSection)),
          beatStep(tsOf(cursorSection)),
        )}`
      : 'Tap the syllable on the first beat after a chord';

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          className="btn-ghost -ml-2"
          onClick={() => {
            if (!dirty || window.confirm('Discard your lyric beat changes?')) navigate(back);
          }}
        >
          <ArrowLeft size={16} /> Back
        </button>
        <div className="mr-auto text-sm text-ink-500">Tag lyric beats · {song.title}</div>
        <button className="btn-secondary" onClick={undo} disabled={!dirty} title="Undo">
          <Undo2 size={16} />
        </button>
        <button className="btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      <div className="mb-3 space-y-2 rounded-lg border border-ink-200 p-3 text-sm dark:border-ink-700">
        <p className="text-ink-600 dark:text-ink-300">
          Tap each syllable that lands on a beat; it takes the next beat. Chords already mark their
          beats. Tap a tagged syllable again to remove it.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="label">Step</span>
          <div className="flex gap-1">
            {STEPS.map((s) => (
              <button
                key={s.label}
                className={step === s.beats ? 'btn-primary px-2 py-1 text-xs' : 'btn-secondary px-2 py-1 text-xs'}
                onClick={() => setStep(s.beats)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <span className="ml-auto text-ink-500">
            Next: <strong className="text-ink-800 dark:text-ink-100">{cursorText}</strong>
          </span>
          <button
            className="btn-secondary px-2 py-1 text-xs"
            onClick={skip}
            disabled={!cursor}
            title="Skip a beat (a held syllable)"
          >
            <SkipForward size={14} /> Skip beat
          </button>
        </div>
        {message && <p className="text-amber-600 dark:text-amber-400">{message}</p>}
      </div>

      {/* Lyrics */}
      <div className="flex-1 space-y-6 overflow-y-auto pb-24 text-lg">
        {working.map((section, sectionIndex) => (
          <TagSection
            key={section.id}
            section={section}
            ts={tsOf(section)}
            preferFlats={flats}
            onTap={(lineIndex, col) => tap(sectionIndex, lineIndex, col)}
            onClear={() => commit(sectionIndex, clearLyricBeats(section), null)}
          />
        ))}
      </div>
    </div>
  );
}

function TagSection({
  section,
  ts,
  preferFlats,
  onTap,
  onClear,
}: {
  section: Section;
  ts: TimeSignature;
  preferFlats: boolean;
  onTap: (lineIndex: number, col: number) => void;
  onClear: () => void;
}) {
  const layouts = useMemo(
    () => layoutSectionBeats(section, ts, (c) => transposeChordSymbol(c, 0, preferFlats)),
    [section, ts, preferFlats],
  );
  const hasAnchors = section.lines.some((l) => l.events.some(isLyricAnchor));

  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
        {section.label || defaultLabelForKind(section.kind)}
        {hasAnchors && (
          <button
            className="btn-ghost px-1.5 py-0.5 text-[0.7rem] normal-case tracking-normal text-ink-500"
            onClick={onClear}
            title="Remove this part's lyric beats"
          >
            <Eraser size={12} /> Clear
          </button>
        )}
      </h3>
      <div className="space-y-3">
        {section.lines.map((line, lineIndex) => {
          const layout = layouts.get(line.id);
          const anchored = new Set(
            line.events.filter(isLyricAnchor).map((e) => e.charIndex as number),
          );
          const chorded = new Set(
            line.events.filter((e) => e.chord.trim() && e.charIndex !== undefined).map((e) => e.charIndex),
          );
          const charCls = (col: number) =>
            anchored.has(col)
              ? 'rounded-sm bg-accent/25 underline decoration-accent decoration-2 underline-offset-4'
              : chorded.has(col)
                ? 'text-accent'
                : 'hover:bg-accent/10';
          const renderChar = (ch: string, col: number | null, i: number) =>
            col === null || !ch.trim() ? (
              <span key={i} className={col === null ? 'text-ink-300 dark:text-ink-600' : undefined}>
                {ch}
              </span>
            ) : (
              <span
                key={i}
                role="button"
                tabIndex={-1}
                className={`cursor-pointer ${charCls(col)}`}
                onClick={() => onTap(lineIndex, col)}
              >
                {ch}
              </span>
            );

          if (layout) {
            return (
              <div key={line.id} className="overflow-x-auto">
                <BeatChordLine layout={layout} renderLyricChar={renderChar} className="text-[1em]" />
              </div>
            );
          }
          // Untimed line: plain, still tappable (a tap can time it from neighbours).
          return (
            <div key={line.id} className="whitespace-pre font-mono">
              {line.lyric.split('').map((ch, i) => renderChar(ch, i, i))}
            </div>
          );
        })}
      </div>
    </section>
  );
}
