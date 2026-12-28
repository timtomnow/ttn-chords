// Tag beats & chords: put timing and chords onto a pasted lyric, one beat at a
// time, previewed live in the Beats view's layout (lib/beatRow.ts).
//
// Three modes over the same working copy:
//   - Lines — give each lyric line a length in beats (most lines 2 bars, a few
//     1 bar…), tap the downbeat word when a line starts with a pickup, and add
//     instrumental bars between lines (lib/lineTiming.ts). The quick way to put
//     a pasted lyric on the beat grid.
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
  Minus,
  Rows3,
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
  beatAnchor,
  chordAt,
  patternLength,
  placeChord,
  reanchorBeat,
  removeChordAt,
  sectionSteps,
  usedChords,
} from '@/lib/chordTagging';
import { parseChordGrid } from '@/lib/chordGrid';
import {
  insertInstrumental,
  layoutPart,
  lineTimes,
  partStart,
  removeInstrumental,
  setLineLength,
  setLineStart,
} from '@/lib/lineTiming';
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

type Mode = 'lines' | 'lyrics' | 'chords';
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
  const modeParam = searchParams.get('mode');
  const mode: Mode = modeParam === 'chords' || modeParam === 'lyrics' ? modeParam : 'lines';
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
  // Opened from the song editor's "time lines & chords" step: go back there.
  const back = searchParams.get('from') === 'edit' ? `/songs/${song.id}/edit` : `/songs/${song.id}/perform`;

  // Lines mode: the length new / laid-out lines get, in quarter-note beats.
  const [lineLen, setLineLen] = useState(() => 2 * quarterBeatsPerBar(songTs));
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

  function fill(p: ChordPattern, at: Pos = sel) {
    if (!at) {
      setMessage('Select the beat the pattern starts on first.');
      return;
    }
    const section = working[at.sectionIndex];
    const ts = tsOf(section);
    if (!patternLength(p.grid, ts)) {
      setMessage(`Pattern ${p.name} is empty — write it like | G | D | Em | C |`);
      return;
    }
    const r = applyPattern(section, ts, at.beat, p.grid);
    if (!r.placed) {
      setMessage(`${labelOf(section)} has no beats yet — give its lines a length in Lines mode first.`);
      return;
    }
    commit(at.sectionIndex, r.section, cursor, at);
    setMessage(`Pattern ${p.name}: placed ${r.placed} chords to the end of ${labelOf(section)}.`);
  }
  const usablePatterns = patterns.filter((p) => parseChordGrid(p.grid).bars.length > 0);

  // ── Lines mode ──
  const sectionEdit = (sectionIndex: number, f: (s: Section, ts: TimeSignature) => Section) => {
    const s = working[sectionIndex];
    const next = f(s, tsOf(s));
    if (next !== s) commit(sectionIndex, next);
  };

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
              ['lines', 'Lines', Rows3],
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
        {mode === 'lines' ? (
          <>
            <p className="text-ink-600 dark:text-ink-300">
              Give each line its length in beats, from its first downbeat to the next line&rsquo;s. Lay
              a part out at one length, then fix the odd line with <strong>−</strong>/<strong>+</strong>.
              If a line starts with a pickup, tap the word that lands on beat 1. <strong>+ Bars</strong>{' '}
              adds bars with no words after a line. Then switch to <strong>Chords</strong>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">Line length</span>
              <div className="flex gap-1">
                {[1, 2, 4].map((bars) => {
                  const beats = bars * quarterBeatsPerBar(songTs);
                  return (
                    <button
                      key={bars}
                      className={lineLen === beats ? 'btn-primary px-2 py-1 text-xs' : 'btn-secondary px-2 py-1 text-xs'}
                      onClick={() => setLineLen(beats)}
                    >
                      {beats / beatStep(songTs)} beats
                    </button>
                  );
                })}
              </div>
              <button
                className="btn-secondary ml-auto px-2 py-1 text-xs"
                onClick={() => {
                  setHistory((h) => [...h, { sections: working, cursor, sel }]);
                  setWorking((ws) =>
                    ws.map((s) =>
                      !s.grid?.trim() && s.lines.some((l) => l.lyric.trim()) ? layoutPart(s, tsOf(s), lineLen) : s,
                    ),
                  );
                  setMessage(null);
                }}
                title="Every lyric line in every part gets this length"
              >
                <Rows3 size={14} /> Lay out all parts
              </button>
            </div>
          </>
        ) : mode === 'lyrics' ? (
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
            <p className="text-xs text-ink-400">
              Chord or beat on the wrong syllable? Press and hold it, slide to the right letter, and
              let go — the beat stays, only the syllable changes.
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
            lineLen={lineLen}
            onLayout={() => sectionEdit(sectionIndex, (s, ts) => layoutPart(s, ts, lineLen))}
            onLineLength={(lineIndex, len) => sectionEdit(sectionIndex, (s, ts) => setLineLength(s, ts, lineIndex, len))}
            onLineStart={(lineIndex, col) =>
              sectionEdit(sectionIndex, (s, ts) => setLineStart(s, ts, lineIndex, col, lineLen))
            }
            onAddBars={(lineIndex) => sectionEdit(sectionIndex, (s, ts) => insertInstrumental(s, ts, lineIndex, lineLen))}
            onRemoveBars={(lineIndex) => sectionEdit(sectionIndex, (s, ts) => removeInstrumental(s, ts, lineIndex))}
            patterns={usablePatterns}
            onFill={(p, beat) => fill(p, { sectionIndex, beat })}
            onReanchor={(lineIndex, beat, col) =>
              sectionEdit(sectionIndex, (s, ts) => reanchorBeat(s, ts, lineIndex, beat, col))
            }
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
  lineLen,
  onLayout,
  onLineLength,
  onLineStart,
  onAddBars,
  onRemoveBars,
  patterns,
  onFill,
  onReanchor,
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
  lineLen: number;
  onLayout: () => void;
  onLineLength: (lineIndex: number, length: number) => void;
  onLineStart: (lineIndex: number, col: number) => void;
  onAddBars: (lineIndex: number) => void;
  onRemoveBars: (lineIndex: number) => void;
  patterns: ChordPattern[];
  onFill: (p: ChordPattern, beat: number) => void;
  onReanchor: (lineIndex: number, beat: number, col: number) => void;
}) {
  const layouts = useMemo(
    () => layoutSectionBeats(section, ts, (c) => transposeChordSymbol(c, 0, preferFlats)),
    [section, ts, preferFlats],
  );
  const times = useMemo(() => lineTimes(section, ts), [section, ts]);
  const step = beatStep(ts);
  const start = partStart(section, ts);
  const hasAnchors = section.lines.some((l) => l.events.some(isLyricAnchor));
  const lyricLines = section.lines.filter((l) => l.lyric.trim());
  const untimedLyricLines = lyricLines.filter((l) => !layouts.get(l.id)).length;
  // A chord-grid part is timed by its grid (recompiled from it in the editor):
  // never re-time or fill it here.
  const gridPart = Boolean(section.grid?.trim());
  const lines = mode === 'lines' && !gridPart;

  return (
    <section data-sec={sectionIndex}>
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
        {labelOf(section)}
        {gridPart && mode !== 'lyrics' && (
          <span className="text-[0.7rem] font-normal normal-case tracking-normal text-ink-400">
            Chord grid — timed by its grid; edit it in the song editor
          </span>
        )}
        {lines && lyricLines.length > 0 && (
          <button
            className={`${untimedLyricLines === lyricLines.length ? 'btn-primary' : 'btn-ghost text-ink-500'} px-1.5 py-0.5 text-[0.7rem] normal-case tracking-normal`}
            onClick={onLayout}
            title="Every lyric line in this part gets this length (each keeps its downbeat word and chords)"
          >
            <Rows3 size={12} /> Lay out at {lineLen / step} beats
          </button>
        )}
        {lines && untimedLyricLines > 0 && untimedLyricLines < lyricLines.length && (
          <span className="text-[0.7rem] font-normal normal-case tracking-normal text-amber-600 dark:text-amber-400">
            {untimedLyricLines} line{untimedLyricLines > 1 ? 's' : ''} not timed — tap a word to slot it in
          </span>
        )}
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
        {mode === 'chords' && !gridPart && start !== null && patterns.length > 0 && (
          <span className="flex items-center gap-1 normal-case tracking-normal">
            <span className="text-[0.7rem] font-normal text-ink-500">Fill part:</span>
            {patterns.map((p) => (
              <button
                key={p.id}
                className="btn-secondary px-1.5 py-0.5 text-[0.7rem]"
                onClick={() => onFill(p, start)}
                title={`Repeat ${p.grid.trim()} through the whole part`}
              >
                <Wand2 size={11} /> {p.name}
              </button>
            ))}
          </span>
        )}
        {mode === 'chords' && untimedLyricLines > 0 && (
          <span className="text-[0.7rem] font-normal normal-case tracking-normal text-amber-600 dark:text-amber-400">
            {untimedLyricLines} line{untimedLyricLines > 1 ? 's' : ''} without beats — time them in Lines mode
          </span>
        )}
      </h3>
      <div className="space-y-3">
        {section.lines.map((line, lineIndex) => {
          const layout = layouts.get(line.id);
          const time = times[lineIndex];
          const anchored = new Set(line.events.filter(isLyricAnchor).map((e) => e.charIndex as number));
          const chorded = new Set(
            line.events.filter((e) => e.chord.trim() && e.charIndex !== undefined).map((e) => e.charIndex),
          );
          // Lines mode: the downbeat syllable is marked; words before it (a pickup) are muted.
          const charCls = (col: number) =>
            lines
              ? time && col === time.col
                ? 'rounded-sm bg-accent/25 underline decoration-accent decoration-2 underline-offset-4'
                : time && col < time.col
                  ? 'text-ink-400 italic hover:bg-accent/10'
                  : 'hover:bg-accent/10'
              : anchored.has(col)
                ? 'rounded-sm bg-accent/25 underline decoration-accent decoration-2 underline-offset-4'
                : chorded.has(col)
                  ? 'text-accent'
                  : 'hover:bg-accent/10';
          const tapChar = lines ? (col: number) => onLineStart(lineIndex, col) : (col: number) => onTap(lineIndex, col);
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
                onClick={() => tapChar(col)}
                title={lines ? 'Make this the downbeat (beat 1) of the line' : undefined}
              >
                {ch}
              </span>
            );

          // ── Lines mode gutter: length stepper; trailing: add / remove bars ──
          const gutter = lines ? (
            time ? (
              <div className="mb-0.5 flex shrink-0 items-center rounded-md bg-ink-100 text-xs dark:bg-ink-800">
                <button
                  className="px-1 py-1 text-ink-500 hover:text-ink-900 disabled:opacity-30 dark:hover:text-ink-100"
                  onClick={() => onLineLength(lineIndex, time.length - step)}
                  disabled={time.length <= step + EPS}
                  aria-label="One beat shorter"
                  title="One beat shorter"
                >
                  <Minus size={12} />
                </button>
                <span className="w-6 text-center font-mono font-semibold tabular-nums" title="Beats in this line">
                  {Math.round((time.length / step) * 100) / 100}
                </span>
                <button
                  className="px-1 py-1 text-ink-500 hover:text-ink-900 dark:hover:text-ink-100"
                  onClick={() => onLineLength(lineIndex, time.length + step)}
                  aria-label="One beat longer"
                  title="One beat longer"
                >
                  <Plus size={12} />
                </button>
              </div>
            ) : (
              <div className="w-[76px] shrink-0" />
            )
          ) : null;
          const trailing =
            lines && time ? (
              time.instrumental ? (
                <span className="mb-0.5 flex shrink-0 items-center gap-1 text-[0.65rem] uppercase tracking-wide text-ink-400">
                  no words
                <button
                  className="btn-ghost mb-0.5 shrink-0 p-1 text-ink-400"
                  onClick={() => onRemoveBars(lineIndex)}
                  title="Remove these bars"
                  aria-label="Remove these bars"
                >
                  <Trash2 size={14} />
                </button>
                </span>
              ) : (
                <button
                  className="btn-ghost mb-0.5 shrink-0 whitespace-nowrap px-1.5 py-0.5 text-[0.7rem] text-ink-400"
                  onClick={() => onAddBars(lineIndex)}
                  title="Add bars with no words after this line (an instrumental gap)"
                >
                  <Plus size={12} /> Bars
                </button>
              )
            ) : null;
          // ── Chords mode gutter: fill a progression from this line ──
          const chordGutter =
            mode === 'chords' && !gridPart && time && patterns.length > 0 ? (
              <div className="mb-0.5 flex shrink-0 gap-0.5">
                {patterns.slice(0, 3).map((p) => (
                  <button
                    key={p.id}
                    className="rounded px-1 py-0.5 text-[0.65rem] font-semibold text-ink-400 hover:bg-accent/15 hover:text-accent"
                    onClick={() => onFill(p, time.start)}
                    title={`Fill ${p.name} from this line to the end of the part`}
                  >
                    {p.name}▸
                  </button>
                ))}
              </div>
            ) : null;

          if (layout) {
            const resing = mode === 'lyrics' && line.lyric.trim() && canResingLine(section, lineIndex);
            return (
              <div key={line.id} className="flex items-end gap-1">
                {gutter}
                {chordGutter}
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
                    renderLyricChar={mode !== 'chords' ? renderChar : undefined}
                    onBeatClick={mode === 'chords' ? onBeatClick : undefined}
                    selectedBeat={selectedBeat}
                    reanchor={
                      mode === 'chords' && !gridPart && line.lyric.trim()
                        ? {
                            info: (beat) => beatAnchor(section, ts, lineIndex, beat),
                            commit: (beat, col) => onReanchor(lineIndex, beat, col),
                          }
                        : undefined
                    }
                  />
                </div>
                {trailing}
              </div>
            );
          }
          // Untimed line: plain. Tappable in Lines/Lyrics mode; dimmed in Chords mode.
          return (
            <div key={line.id} className="flex items-end gap-1">
              {gutter}
              <div
                className={`whitespace-pre font-mono ${mode === 'chords' ? 'text-ink-400 dark:text-ink-500' : mode === 'lyrics' ? 'pl-[26px]' : ''}`}
              >
                {mode !== 'chords' ? line.lyric.split('').map((ch, i) => renderChar(ch, i, i)) : line.lyric || ' '}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
