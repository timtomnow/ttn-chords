// Tag beats & chords: put timing and chords onto a pasted lyric, one beat at a
// time, previewed live in the Beats view's layout (lib/beatRow.ts).
//
// Two modes over the same working copy:
//   - Lyrics — tap each syllable that lands on a beat; it takes the next beat (a
//     "lyric anchor", lib/lyricBeats.ts). This gives every line its place on the
//     beat grid, so do it first on a lyrics-only song.
//   - Chords — select a beat (click a dot, or arrow keys on a laptop) and tap a
//     chord from the palette (or press 1–9); the selection then moves on by a
//     beat or a bar. Patterns ("A" = `| G | D | Em | C |`, bar-grid syntax) fill
//     a part from the selected beat to its end (lib/chordTagging.ts). Patterns
//     are saved with the song (Song.chordPatterns).
//
// Edits are held locally (with undo) until Save. Works on the section POOL (what
// beat edits write to), so a chorus is tagged once for every time it's played.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Eraser,
  ListMusic,
  Mic2,
  Plus,
  SkipForward,
  Mic,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import { updateDifficultySections, updateSong, useSettings, useSong } from '@/db/repo';
import { BeatChordLine } from '@/components/chords/BeatChordLine';
import { beatStep, isLyricAnchor, layoutSectionBeats } from '@/lib/beatRow';
import {
  beatLabel,
  clearLyricBeats,
  nextCursor,
  placeLyricBeat,
  removeLyricBeat,
} from '@/lib/lyricBeats';
import {
  applyPattern,
  chordAt,
  patternLength,
  placeChord,
  removeChordAt,
  sectionSteps,
  usedChords,
} from '@/lib/chordTagging';
import { parseChordGrid } from '@/lib/chordGrid';
import { defaultLabelForKind } from '@/lib/chordpro';
import { newId } from '@/lib/id';
import { diatonicChords, preferFlatsForKey, transposeChordSymbol } from '@/lib/music';
import { sectionsOf } from '@/lib/song';
import { applySingAlong, canResingLine, type SingTap } from '@/lib/singAlong';
import { SingAlong, type SingScope } from './SingAlong';
import { DEFAULT_TS, quarterBeatsPerBar } from '@/lib/timeline';
import type { ChordPattern, Section, Song, TimeSignature } from '@/types';

/** Lyric tap step choices, in quarter-note beats. */
const STEPS = [
  { label: '1/8', beats: 0.5 },
  { label: '1/4', beats: 1 },
  { label: 'dotted 1/4', beats: 1.5 },
  { label: '1/2', beats: 2 },
] as const;

type Mode = 'lyrics' | 'chords';
type Pos = { sectionIndex: number; beat: number } | null;

const labelOf = (s: Section) => s.label || defaultLabelForKind(s.kind);
const EPS = 1e-6;

export function TagGrid() {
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
  return <Tagger key={song.id} song={song} />;
}

function Tagger({ song }: { song: Song }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const difficultyId = searchParams.get('d') ?? song.defaultDifficultyId;
  const mode: Mode = searchParams.get('mode') === 'chords' ? 'chords' : 'lyrics';
  const setMode = (m: Mode) =>
    setSearchParams(
      (p) => {
        p.set('mode', m);
        return p;
      },
      { replace: true },
    );
  const flats = preferFlatsForKey(song.key);
  const songTs = song.timeSignature ?? settings?.defaultTimeSignature ?? DEFAULT_TS;
  const tsOf = useCallback((s: Section): TimeSignature => s.timeSignature ?? songTs, [songTs]);

  const initial = useMemo(() => sectionsOf(song, difficultyId), [song, difficultyId]);
  const [working, setWorking] = useState<Section[]>(initial);
  const [history, setHistory] = useState<{ sections: Section[]; cursor: Pos; sel: Pos }[]>([]);
  const [patterns, setPatterns] = useState<ChordPattern[]>(
    () => song.chordPatterns ?? [{ id: newId(), name: 'A', grid: '' }],
  );
  const [patternsDirty, setPatternsDirty] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [singScope, setSingScope] = useState<SingScope | null>(null);
  const dirty = history.length > 0 || patternsDirty;
  const back = `/songs/${song.id}/perform`;

  // Lyrics mode
  const [cursor, setCursor] = useState<Pos>(null);
  const [step, setStep] = useState<number>(() => beatStep(songTs));
  // Chords mode
  const [sel, setSel] = useState<Pos>(null);
  const [advance, setAdvance] = useState<'beat' | 'bar'>('bar');
  const [extraChords, setExtraChords] = useState<string[]>([]);
  const [newChord, setNewChord] = useState('');

  const palette = useMemo(() => {
    const out: string[] = [];
    for (const c of [...usedChords(working), ...extraChords, ...diatonicChords(song.key).map((d) => d.symbol)])
      if (!out.includes(c)) out.push(c);
    return out;
  }, [working, extraChords, song.key]);

  function commit(sectionIndex: number, next: Section, nextCursor: Pos = cursor, nextSel: Pos = sel) {
    setHistory((h) => [...h, { sections: working, cursor, sel }]);
    setWorking((ws) => ws.map((s, i) => (i === sectionIndex ? next : s)));
    setCursor(nextCursor);
    setSel(nextSel);
    setMessage(null);
  }

  function applyTake(taps: SingTap[], takeMode: 'parts' | 'line', grid: number) {
    setSingScope(null);
    if (!taps.length) return;
    const r = applySingAlong(working, taps, tsOf, takeMode, grid);
    setHistory((h) => [...h, { sections: working, cursor, sel }]);
    setWorking(r.sections);
    const parts = [...new Set(taps.map((t) => t.token.sectionIndex))].map((i) => labelOf(working[i]));
    setMessage(
      `Pinned ${r.tagged} of ${taps.length} words to 1/${grid} notes in ${parts.join(', ')} — the rest sit between them. Check below and tap to fix.`,
    );
  }

  function undo() {
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setWorking(last.sections);
    setCursor(last.cursor);
    setSel(last.sel);
  }

  async function save() {
    setSaving(true);
    try {
      await updateDifficultySections(song.id, difficultyId, working);
      if (patternsDirty) {
        await updateSong(song.id, {
          chordPatterns: patterns.filter((p) => p.grid.trim()),
        });
      }
      navigate(back);
    } finally {
      setSaving(false);
    }
  }

  // ── Lyrics mode ──
  function tapLyric(sectionIndex: number, lineIndex: number, col: number) {
    const section = working[sectionIndex];
    const existing = section.lines[lineIndex].events.find(
      (e) => e.charIndex === col && isLyricAnchor(e),
    );
    if (existing) {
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
    commit(sectionIndex, r.section, { sectionIndex, beat: nextCursor(r.section, r.beat, step) });
  }

  function skip() {
    const c = cursor ?? { sectionIndex: 0, beat: -step };
    setCursor({ ...c, beat: nextCursor(working[c.sectionIndex], c.beat, step) });
  }

  // ── Chords mode ──
  /** Move the selection by `n` beat steps, crossing into neighbouring parts. */
  const moveSel = useCallback(
    (n: number) => {
      setSel((cur) => {
        const all: { sectionIndex: number; beat: number }[] = [];
        working.forEach((s, si) => sectionSteps(s, tsOf(s)).forEach((b) => all.push({ sectionIndex: si, beat: b })));
        if (!all.length) return cur;
        if (!cur) return all[0];
        const i = all.findIndex((p) => p.sectionIndex === cur.sectionIndex && Math.abs(p.beat - cur.beat) < EPS);
        const j = Math.min(Math.max((i < 0 ? 0 : i) + n, 0), all.length - 1);
        return all[j];
      });
    },
    [working, tsOf],
  );

  const stepsPer = (si: number, unit: 'beat' | 'bar') => {
    const ts = tsOf(working[si]);
    return unit === 'bar' ? Math.round(quarterBeatsPerBar(ts) / beatStep(ts)) : 1;
  };

  const pick = useCallback(
    (chord: string) => {
      if (!sel) {
        setMessage('Select a beat first — click a dot, or use the arrow keys.');
        return;
      }
      const section = working[sel.sectionIndex];
      const r = placeChord(section, tsOf(section), sel.beat, chord);
      if (!r.placed) {
        setMessage('That beat isn’t on a timed line yet — tag its lyric beats first.');
        return;
      }
      commit(sel.sectionIndex, r.section);
      moveSel(stepsPer(sel.sectionIndex, advance));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sel, working, advance, tsOf, moveSel],
  );

  const removeSel = useCallback(() => {
    if (!sel || !chordAt(working[sel.sectionIndex], sel.beat)) return;
    commit(sel.sectionIndex, removeChordAt(working[sel.sectionIndex], sel.beat));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, working]);

  function fill(p: ChordPattern) {
    if (!sel) {
      setMessage('Select the beat the pattern starts on first.');
      return;
    }
    const section = working[sel.sectionIndex];
    const ts = tsOf(section);
    if (!patternLength(p.grid, ts)) {
      setMessage(`Pattern ${p.name} is empty — write it like | G | D | Em | C |`);
      return;
    }
    const r = applyPattern(section, ts, sel.beat, p.grid);
    commit(sel.sectionIndex, r.section);
    setMessage(`Pattern ${p.name}: placed ${r.placed} chords to the end of ${labelOf(section)}.`);
  }

  // Laptop keys: ←/→ a beat, ↑/↓ (or Shift+←/→) a bar, 1–9 a palette chord,
  // Backspace/Delete removes, Esc deselects.
  useEffect(() => {
    if (mode !== 'chords') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const bar = sel ? stepsPer(sel.sectionIndex, 'bar') : 4;
      if (e.key === 'ArrowRight') moveSel(e.shiftKey ? bar : 1);
      else if (e.key === 'ArrowLeft') moveSel(e.shiftKey ? -bar : -1);
      else if (e.key === 'ArrowDown') moveSel(bar);
      else if (e.key === 'ArrowUp') moveSel(-bar);
      else if (e.key === 'Backspace' || e.key === 'Delete') removeSel();
      else if (e.key === 'Escape') setSel(null);
      else if (/^[1-9]$/.test(e.key) && palette[Number(e.key) - 1]) pick(palette[Number(e.key) - 1]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, sel, moveSel, removeSel, pick, palette]);

  // Keep the selected beat on screen while arrowing through a long song.
  useEffect(() => {
    if (!sel) return;
    document
      .querySelector(`[data-sec="${sel.sectionIndex}"] [data-beat="${sel.beat}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [sel]);

  function addChord() {
    const c = newChord.trim();
    if (!c) return;
    if (!palette.includes(c)) setExtraChords((x) => [...x, c]);
    setNewChord('');
  }

  function editPattern(id: string, patch: Partial<ChordPattern>) {
    setPatterns((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    setPatternsDirty(true);
  }

  const posText = (p: Pos, withChord: boolean) => {
    if (!p) return null;
    const s = working[p.sectionIndex];
    if (!s) return null;
    const ts = tsOf(s);
    const chord = withChord ? chordAt(s, p.beat) : undefined;
    return `${labelOf(s)} · ${beatLabel(p.beat, quarterBeatsPerBar(ts), beatStep(ts))}${chord ? ` · ${chord}` : ''}`;
  };

  if (singScope) {
    return (
      <div className="flex h-full flex-col">
        <SingAlong
          sections={working}
          scope={singScope}
          ts={songTs}
          initialTempo={song.tempo ?? settings?.defaultTempo ?? 100}
          onApply={applyTake}
          onCancel={() => setSingScope(null)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          className="btn-ghost -ml-2"
          onClick={() => {
            if (!dirty || window.confirm('Discard your changes?')) navigate(back);
          }}
        >
          <ArrowLeft size={16} /> Back
        </button>
        <div className="mr-auto truncate text-sm text-ink-500">Tag beats & chords · {song.title}</div>
        <div className="flex rounded-lg bg-ink-100 p-0.5 dark:bg-ink-800">
          {(
            [
              ['lyrics', 'Lyrics', Mic2],
              ['chords', 'Chords', ListMusic],
            ] as const
          ).map(([m, label, Icon]) => (
            <button
              key={m}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-sm ${
                mode === m ? 'bg-white shadow-sm dark:bg-ink-700' : 'text-ink-500'
              }`}
              onClick={() => setMode(m)}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
        <button className="btn-secondary" onClick={undo} disabled={!history.length} title="Undo">
          <Undo2 size={16} />
        </button>
        <button className="btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      {/* Mode panel */}
      <div className="mb-3 space-y-2 rounded-lg border border-ink-200 p-3 text-sm dark:border-ink-700">
        {mode === 'lyrics' ? (
          <>
            <p className="text-ink-600 dark:text-ink-300">
              Tap each syllable that lands on a beat; it takes the next beat. Tag every line so
              chords have beats to go on. Tap a tagged syllable again to remove it; use{' '}
              <strong>Skip beat</strong> for a held word or a pickup.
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
                Next:{' '}
                <strong className="text-ink-800 dark:text-ink-100">
                  {posText(cursor, false) ?? 'the first syllable you tap'}
                </strong>
              </span>
              <button className="btn-secondary px-2 py-1 text-xs" onClick={skip} title="Skip a beat">
                <SkipForward size={14} /> Skip beat
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-ink-200 pt-2 dark:border-ink-700">
              <button className="btn-primary px-3 py-1 text-sm" onClick={() => setSingScope({ kind: 'parts' })}>
                <Mic2 size={14} /> Sing along
              </button>
              <span className="text-xs text-ink-500">
                Faster: sing the lyric with the metronome and tap once per word. The mic beside a
                line re-sings just that line.
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              {palette.map((c, i) => (
                <button
                  key={c}
                  className="btn-secondary px-2.5 py-1 font-mono text-sm font-semibold"
                  onClick={() => pick(c)}
                  title={i < 9 ? `Key ${i + 1}` : undefined}
                >
                  {i < 9 && <span className="mr-1 text-[0.65rem] font-normal text-ink-400">{i + 1}</span>}
                  {transposeChordSymbol(c, 0, flats)}
                </button>
              ))}
              <form
                className="flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  addChord();
                }}
              >
                <input
                  className="input w-20 px-2 py-1 font-mono text-sm"
                  placeholder="Add…"
                  value={newChord}
                  onChange={(e) => setNewChord(e.target.value)}
                  aria-label="Add a chord to the palette"
                />
                <button className="btn-ghost px-1.5 py-1" type="submit" title="Add chord">
                  <Plus size={14} />
                </button>
              </form>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink-500">
                Selected:{' '}
                <strong className="text-ink-800 dark:text-ink-100">
                  {posText(sel, true) ?? 'click a beat dot'}
                </strong>
              </span>
              <button
                className="btn-ghost px-2 py-1 text-xs"
                onClick={removeSel}
                disabled={!sel || !chordAt(working[sel.sectionIndex], sel.beat)}
              >
                <Trash2 size={14} /> Remove chord
              </button>
              <span className="ml-auto flex items-center gap-1 text-ink-500">
                Then move
                {(['beat', 'bar'] as const).map((a) => (
                  <button
                    key={a}
                    className={advance === a ? 'btn-primary px-2 py-0.5 text-xs' : 'btn-secondary px-2 py-0.5 text-xs'}
                    onClick={() => setAdvance(a)}
                  >
                    1 {a}
                  </button>
                ))}
              </span>
            </div>
            <p className="hidden text-xs text-ink-400 md:block">
              Keys: ←/→ beat · ↑/↓ or Shift+←/→ bar · 1–9 chord · Delete removes · Esc deselects
            </p>

            <details className="rounded-md bg-ink-50 p-2 dark:bg-ink-800/50" open={patterns.some((p) => p.grid)}>
              <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wide text-ink-500">
                Patterns
              </summary>
              <p className="mt-1 text-xs text-ink-500">
                Write a repeating progression, one chord per bar — <code>| G | D | Em | C |</code>,
                or <code>| Em D |</code> for two beats each. Select a beat, then <strong>Fill</strong> repeats it to
                the end of that part (replacing chords there).
              </p>
              <div className="mt-2 space-y-1.5">
                {patterns.map((p) => {
                  const parsed = p.grid.trim() ? parseChordGrid(p.grid) : null;
                  const bars = parsed?.bars.length ?? 0;
                  return (
                    <div key={p.id} className="flex flex-wrap items-center gap-1.5">
                      <input
                        className="input w-12 px-2 py-1 text-center font-semibold"
                        value={p.name}
                        onChange={(e) => editPattern(p.id, { name: e.target.value })}
                        aria-label="Pattern name"
                      />
                      <input
                        className="input min-w-0 flex-1 px-2 py-1 font-mono"
                        placeholder="| G | D | Em | C |"
                        value={p.grid}
                        onChange={(e) => editPattern(p.id, { grid: e.target.value })}
                        aria-label={`Pattern ${p.name}`}
                      />
                      <span className="w-12 text-xs text-ink-400">{bars ? `${bars} bar${bars > 1 ? 's' : ''}` : ''}</span>
                      <button
                        className="btn-secondary px-2 py-1 text-xs"
                        onClick={() => fill(p)}
                        disabled={!sel || !bars}
                        title="Repeat from the selected beat to the end of the part"
                      >
                        <Wand2 size={14} /> Fill
                      </button>
                      <button
                        className="btn-ghost px-1.5 py-1"
                        onClick={() => {
                          setPatterns((ps) => ps.filter((x) => x.id !== p.id));
                          setPatternsDirty(true);
                        }}
                        title="Delete pattern"
                      >
                        <Trash2 size={14} />
                      </button>
                      {parsed && parsed.unknownChords.length > 0 && (
                        <span className="w-full text-xs text-amber-600 dark:text-amber-400">
                          Not chords: {parsed.unknownChords.join(', ')}
                        </span>
                      )}
                    </div>
                  );
                })}
                <button
                  className="btn-ghost px-2 py-1 text-xs"
                  onClick={() => {
                    const used = new Set(patterns.map((p) => p.name));
                    const name = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((l) => !used.has(l)) ?? '?';
                    setPatterns((ps) => [...ps, { id: newId(), name, grid: '' }]);
                    setPatternsDirty(true);
                  }}
                >
                  <Plus size={14} /> Pattern
                </button>
              </div>
            </details>
          </>
        )}
        {message && <p className="text-amber-600 dark:text-amber-400">{message}</p>}
      </div>

      {/* Song */}
      <div className="flex-1 space-y-6 overflow-y-auto pb-24 text-lg">
        {working.map((section, sectionIndex) => (
          <TagSection
            key={section.id}
            sectionIndex={sectionIndex}
            section={section}
            ts={tsOf(section)}
            preferFlats={flats}
            mode={mode}
            selectedBeat={sel?.sectionIndex === sectionIndex ? sel.beat : undefined}
            onBeatClick={(beat) => setSel({ sectionIndex, beat })}
            onTap={(lineIndex, col) => tapLyric(sectionIndex, lineIndex, col)}
            onStartHere={() => setCursor({ sectionIndex, beat: 0 })}
            onClear={() => commit(sectionIndex, clearLyricBeats(section))}
            onSingLine={(lineIndex) => setSingScope({ kind: 'line', sectionIndex, lineIndex })}
          />
        ))}
      </div>
    </div>
  );
}

function TagSection({
  sectionIndex,
  section,
  ts,
  preferFlats,
  mode,
  selectedBeat,
  onBeatClick,
  onTap,
  onStartHere,
  onClear,
  onSingLine,
}: {
  sectionIndex: number;
  section: Section;
  ts: TimeSignature;
  preferFlats: boolean;
  mode: Mode;
  selectedBeat?: number;
  onBeatClick: (beat: number) => void;
  onTap: (lineIndex: number, col: number) => void;
  onStartHere: () => void;
  onClear: () => void;
  onSingLine: (lineIndex: number) => void;
}) {
  const layouts = useMemo(
    () => layoutSectionBeats(section, ts, (c) => transposeChordSymbol(c, 0, preferFlats)),
    [section, ts, preferFlats],
  );
  const hasAnchors = section.lines.some((l) => l.events.some(isLyricAnchor));
  const untimedLyricLines = section.lines.filter((l) => l.lyric.trim() && !layouts.get(l.id)).length;

  return (
    <section data-sec={sectionIndex}>
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
        {labelOf(section)}
        {mode === 'lyrics' && (
          <button
            className="btn-ghost px-1.5 py-0.5 text-[0.7rem] normal-case tracking-normal text-ink-500"
            onClick={onStartHere}
            title="Point the next tap at bar 1, beat 1 of this part"
          >
            Start here
          </button>
        )}
        {mode === 'lyrics' && hasAnchors && (
          <button
            className="btn-ghost px-1.5 py-0.5 text-[0.7rem] normal-case tracking-normal text-ink-500"
            onClick={onClear}
            title="Remove this part's lyric beats"
          >
            <Eraser size={12} /> Clear
          </button>
        )}
        {mode === 'chords' && untimedLyricLines > 0 && (
          <span className="text-[0.7rem] font-normal normal-case tracking-normal text-amber-600 dark:text-amber-400">
            {untimedLyricLines} line{untimedLyricLines > 1 ? 's' : ''} without beats — tag lyric beats first
          </span>
        )}
      </h3>
      <div className="space-y-3">
        {section.lines.map((line, lineIndex) => {
          const layout = layouts.get(line.id);
          const anchored = new Set(line.events.filter(isLyricAnchor).map((e) => e.charIndex as number));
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
            const resing = mode === 'lyrics' && line.lyric.trim() && canResingLine(section, lineIndex);
            return (
              <div key={line.id} className="flex items-end gap-1">
                {mode === 'lyrics' && (
                  <button
                    className={`btn-ghost mb-0.5 shrink-0 p-1 text-ink-400 ${resing ? '' : 'invisible'}`}
                    onClick={() => onSingLine(lineIndex)}
                    title="Sing this line again"
                    aria-label="Sing this line again"
                  >
                    <Mic size={14} />
                  </button>
                )}
                <div className="min-w-0 overflow-x-auto">
                  <BeatChordLine
                    layout={layout}
                    className="text-[1em]"
                    renderLyricChar={mode === 'lyrics' ? renderChar : undefined}
                    onBeatClick={mode === 'chords' ? onBeatClick : undefined}
                    selectedBeat={selectedBeat}
                  />
                </div>
              </div>
            );
          }
          // Untimed line: plain. Tappable in Lyrics mode; dimmed in Chords mode.
          return (
            <div
              key={line.id}
              className={`whitespace-pre font-mono ${mode === 'chords' ? 'text-ink-400 dark:text-ink-500' : 'pl-[26px]'}`}
            >
              {mode === 'lyrics' ? line.lyric.split('').map((ch, i) => renderChar(ch, i, i)) : line.lyric || ' '}
            </div>
          );
        })}
      </div>
    </section>
  );
}
