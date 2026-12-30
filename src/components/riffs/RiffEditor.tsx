// The riff editor: pick the instrument (which sets the tab's strings), the
// number of bars, each bar's rhythm grid (8ths, 16ths, triplets …), then the
// notes. Tap a cell of the tab to put the cursor there and tap a fret number —
// or tap the fretboard, which enters that exact string and fret. Several
// strings on one step make a double-stop / chord. The note under the cursor
// gets its techniques here: hammer-on, pull-off, slide, tap, bend (½ / full /
// 1½, with release), slide off (into nothing, down / up), vibrato, harmonic,
// ghost, dead (x), palm mute, length.
// Copy bars repeats a bar or a phrase (several bars) elsewhere — riffs repeat,
// often with small changes — growing the riff if it runs past the end.
//
// Stateless about storage: the riff comes in, every edit goes out through
// `onChange`. The library page and the song's riff page decide where it's saved.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Minus,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { TabView } from './TabView';
import { RiffFretboard } from './RiffFretboard';
import { useRiffPlayer } from './useRiffPlayer';
import { Field, selectClass } from '@/components/tools/FretboardSetup';
import { TempoInput } from '@/components/inputs/TempoInput';
import { newId } from '@/lib/id';
import { noteName } from '@/lib/music';
import { FRETBOARD_INSTRUMENTS, MAX_FRET, visibleFrets } from '@/lib/fretboard';
import {
  BEND_OPTIONS,
  DEFAULT_RIFF_TEMPO,
  LINK_OPTIONS,
  MAX_RIFF_BARS,
  RIFF_KEYS,
  RIFF_TIME_SIGNATURES,
  SLIDE_OUT_OPTIONS,
  SUBDIVISIONS,
  bendText,
  copyBars,
  noteAt,
  notesLostByInstrument,
  notesInBars,
  num,
  previousOnString,
  removeNote,
  riffSteps,
  riffStrings,
  setBarCount,
  setInstrument,
  setNote,
  setSubdivision,
  setTimeSignature,
  shiftFrets,
  updateNote,
} from '@/lib/riff';
import type { Riff, RiffInstrument, RiffNote } from '@/types';
import type { TabCursor } from './TabView';

const FRET_WINDOWS = [
  { start: 0, label: 'Frets 0–12' },
  { start: 5, label: 'Frets 5–17' },
  { start: 12, label: 'Frets 12–24' },
];

export function RiffEditor({
  riff,
  onChange,
  preferFlats = false,
}: {
  riff: Riff;
  onChange: (riff: Riff) => void;
  preferFlats?: boolean;
}) {
  const steps = useMemo(() => riffSteps(riff), [riff]);
  const strings = riffStrings(riff.instrument);
  const [cursor, setCursor] = useState<TabCursor>({ string: strings.length - 1, step: 0 });
  const [advance, setAdvance] = useState(true);
  const [windowStart, setWindowStart] = useState(0);

  // Keep the cursor on the grid when bars / strings change under it.
  const cur: TabCursor = {
    string: Math.min(cursor.string, strings.length - 1),
    step: Math.min(cursor.step, steps.length - 1),
  };
  const step = steps[cur.step];
  const note = step ? noteAt(riff, cur.string, step.beat) : undefined;
  const prev = note ? previousOnString(riff, note) : undefined;

  // Copy bars: defaults to "the bar before the cursor's → the cursor's bar",
  // re-suggested whenever the cursor moves to another bar.
  const cursorBar = step?.bar ?? 0;
  const [copy, setCopy] = useState({ from: 0, through: 0, to: 1 });
  useEffect(() => {
    setCopy(
      cursorBar > 0
        ? { from: cursorBar - 1, through: cursorBar - 1, to: cursorBar }
        : { from: 0, through: 0, to: 1 },
    );
  }, [cursorBar]);
  const barCount = riff.bars.length;
  const copyFrom = Math.min(copy.from, barCount - 1);
  const copyThrough = Math.max(copyFrom, Math.min(copy.through, barCount - 1));
  const copyTo = Math.min(copy.to, barCount, MAX_RIFF_BARS - 1);
  const copyCount = copyThrough - copyFrom + 1;

  const doCopy = () => {
    const n = Math.min(copyCount, MAX_RIFF_BARS - copyTo);
    const overwritten = copyTo < barCount ? notesInBars(riff, copyTo, Math.min(n, barCount - copyTo)) : 0;
    if (overwritten && !confirm(`${overwritten} note(s) in the target bar(s) will be replaced. Continue?`)) return;
    const next = copyBars(riff, copyFrom, copyCount, copyTo, newId);
    onChange(next);
    // Land on the copy, ready to tweak the variation.
    const first = riffSteps(next).findIndex((s) => s.bar === copyTo);
    if (first >= 0) setCursor({ string: cur.string, step: first });
  };

  const player = useRiffPlayer({
    riff,
    tempo: riff.tempo ?? DEFAULT_RIFF_TEMPO,
    countInBars: 0,
    loop: false,
    click: false,
    sound: true,
  });

  const move = (dStep: number, dString = 0) =>
    setCursor({
      step: Math.max(0, Math.min(steps.length - 1, cur.step + dStep)),
      string: Math.max(0, Math.min(strings.length - 1, cur.string + dString)),
    });

  const putFret = (fret: number, at: TabCursor = cur) => {
    const s = steps[at.step];
    if (!s) return;
    onChange(setNote(riff, at.string, s.beat, fret, newId));
    if (advance) setCursor({ string: at.string, step: Math.min(steps.length - 1, at.step + 1) });
    else setCursor(at);
  };

  const putDead = () => {
    if (!step) return;
    const base = note ? riff : setNote(riff, cur.string, step.beat, 0, newId);
    const n = noteAt(base, cur.string, step.beat)!;
    onChange(updateNote(base, n.id, { dead: true, link: undefined, bend: undefined, slideOut: undefined }));
    if (advance) move(1);
  };

  const clearCell = () => {
    if (note) onChange(removeNote(riff, note.id));
  };

  const patchNote = (patch: Partial<RiffNote>) => {
    if (note) onChange(updateNote(riff, note.id, patch));
  };

  // Desktop keyboard: arrows move, digits type a fret (two digits within a
  // moment make 10–24), x = dead note, Backspace/Delete clears.
  const typed = useRef<{ digits: string; at: number; cell: TabCursor } | null>(null);
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight') move(1);
    else if (e.key === 'ArrowLeft') move(-1);
    else if (e.key === 'ArrowUp') move(0, 1);
    else if (e.key === 'ArrowDown') move(0, -1);
    else if (e.key === 'Backspace' || e.key === 'Delete') clearCell();
    else if (e.key === 'x' || e.key === 'X') putDead();
    else if (/^\d$/.test(e.key)) {
      const nowMs = Date.now();
      const pending = typed.current;
      if (pending && nowMs - pending.at < 700 && (pending.digits === '1' || pending.digits === '2')) {
        const two = Number(pending.digits + e.key);
        if (two <= MAX_FRET) {
          // Second digit: overwrite the cell the first one went into.
          typed.current = null;
          putFret(two, pending.cell);
          e.preventDefault();
          return;
        }
      }
      typed.current = { digits: e.key, at: nowMs, cell: cur };
      putFret(Number(e.key));
    } else return;
    e.preventDefault();
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const changeInstrument = (instrument: RiffInstrument) => {
    const lost = notesLostByInstrument(riff, instrument);
    if (lost && !confirm(`${lost} note(s) are on strings the new instrument doesn't have and will be removed. Continue?`)) {
      return;
    }
    onChange(setInstrument(riff, instrument));
  };

  const changeBars = (n: number) => {
    const next = setBarCount(riff, n);
    if (next.notes.length < riff.notes.length && !confirm('Removing bars deletes the notes in them. Continue?')) {
      return;
    }
    onChange(next);
  };

  const frets = visibleFrets(windowStart, 12);
  const playing = player.playing;
  const cursorLabel = step
    ? `${noteName(strings[cur.string] % 12, preferFlats)} string · bar ${step.bar + 1}, beat ${
        Math.floor(step.inBar / step.subdivision) + 1
      }${step.beatStart ? '' : step.count === '·' ? '+' : step.count}`
    : '';

  return (
    <div className="space-y-4">
      {/* Setup */}
      <div className="card space-y-3 p-3">
        <Field label="Name">
          <input
            className="input h-9 w-full py-0"
            value={riff.name}
            onChange={(e) => onChange({ ...riff, name: e.target.value })}
            placeholder="e.g. Intro riff"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Field label="Instrument" className="col-span-2 sm:col-span-1">
            <select
              className={selectClass}
              value={riff.instrument}
              onChange={(e) => changeInstrument(e.target.value as RiffInstrument)}
            >
              {FRETBOARD_INSTRUMENTS.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Key">
            <select
              className={selectClass}
              value={riff.key ?? ''}
              onChange={(e) => onChange({ ...riff, key: e.target.value || undefined })}
              title="The key the riff is in — lets practice change key by name (A → B)"
            >
              <option value="">Not set</option>
              <optgroup label="Major">
                {RIFF_KEYS.filter((k) => !k.endsWith('m')).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Minor">
                {RIFF_KEYS.filter((k) => k.endsWith('m')).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </optgroup>
            </select>
          </Field>
          <Field label="Time">
            <select
              className={selectClass}
              value={`${riff.timeSignature.beats}/${riff.timeSignature.unit}`}
              onChange={(e) => {
                const [beats, unit] = e.target.value.split('/').map(Number);
                onChange(setTimeSignature(riff, { beats, unit }));
              }}
            >
              {[
                ...RIFF_TIME_SIGNATURES,
                ...(RIFF_TIME_SIGNATURES.some(
                  (t) => t.beats === riff.timeSignature.beats && t.unit === riff.timeSignature.unit,
                )
                  ? []
                  : [riff.timeSignature]),
              ].map((ts) => (
                <option key={`${ts.beats}/${ts.unit}`} value={`${ts.beats}/${ts.unit}`}>
                  {ts.beats}/{ts.unit}
                </option>
              ))}
            </select>
          </Field>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">Bars</span>
            <div className="flex h-9 items-center rounded-lg border border-ink-300 px-1 dark:border-ink-700">
              <button
                type="button"
                className="rounded-md p-1.5 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
                onClick={() => changeBars(riff.bars.length - 1)}
                disabled={riff.bars.length <= 1}
                aria-label="One bar fewer"
              >
                <Minus size={14} />
              </button>
              <span className="flex-1 text-center font-semibold tabular-nums">{riff.bars.length}</span>
              <button
                type="button"
                className="rounded-md p-1.5 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
                onClick={() => changeBars(riff.bars.length + 1)}
                disabled={riff.bars.length >= MAX_RIFF_BARS}
                aria-label="One bar more"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">BPM</span>
            <TempoInput
              value={riff.tempo ?? DEFAULT_RIFF_TEMPO}
              onChange={(tempo) => onChange({ ...riff, tempo })}
              step={5}
              className="flex h-9 items-center rounded-lg border border-ink-300 px-1 dark:border-ink-700"
              numberClassName="min-w-[2.5rem] text-center text-sm font-semibold tabular-nums"
            />
          </div>
        </div>

        {/* Rhythm grid per bar */}
        <div>
          <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">
            Rhythm grid
          </span>
          <div className="flex flex-wrap gap-2">
            {riff.bars.map((bar, i) => (
              <label key={i} className="flex items-center gap-1 text-xs text-ink-500">
                Bar {i + 1}
                <select
                  className="input h-8 w-auto py-0 text-sm"
                  value={bar.subdivision}
                  onChange={(e) => onChange(setSubdivision(riff, i, Number(e.target.value)))}
                >
                  {SUBDIVISIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {riff.bars.length > 1 && (
              <select
                className="input h-8 w-auto py-0 text-sm"
                value=""
                onChange={(e) => {
                  const sub = Number(e.target.value);
                  if (!sub) return;
                  let next = riff;
                  riff.bars.forEach((_, i) => (next = setSubdivision(next, i, sub)));
                  onChange(next);
                }}
                aria-label="Set every bar's grid"
              >
                <option value="">All bars…</option>
                {SUBDIVISIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* The tab */}
      <div className="card space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs text-ink-500 dark:text-ink-400">{cursorLabel}</span>
          <button
            type="button"
            className="btn-secondary h-8 shrink-0 gap-1 px-3 text-sm"
            onClick={playing ? player.stop : player.start}
            disabled={!riff.notes.length && !playing}
          >
            {playing ? <Square size={14} /> : <Play size={14} />}
            {playing ? 'Stop' : 'Listen'}
          </button>
        </div>
        <TabView
          riff={riff}
          cursor={playing ? null : cur}
          currentStep={playing ? player.view?.step ?? null : null}
          lit={player.lit}
          onCellClick={(string, s) => setCursor({ string, step: s })}
          follow
          preferFlats={preferFlats}
        />

        {/* Cursor + fret keypad */}
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className="btn-ghost p-2" onClick={() => move(-1)} aria-label="Previous step">
            <ArrowLeft size={16} />
          </button>
          <button type="button" className="btn-ghost p-2" onClick={() => move(1)} aria-label="Next step">
            <ArrowRight size={16} />
          </button>
          <button type="button" className="btn-ghost p-2" onClick={() => move(0, 1)} aria-label="String above (thinner)">
            <ArrowUp size={16} />
          </button>
          <button type="button" className="btn-ghost p-2" onClick={() => move(0, -1)} aria-label="String below (thicker)">
            <ArrowDown size={16} />
          </button>
          <label className="ml-auto flex items-center gap-1.5 text-xs text-ink-500">
            <input
              type="checkbox"
              className="accent-accent"
              checked={advance}
              onChange={(e) => setAdvance(e.target.checked)}
            />
            Move on after each note
          </label>
        </div>
        <div className="grid grid-cols-9 gap-1 sm:grid-cols-[repeat(13,minmax(0,1fr))]">
          {Array.from({ length: MAX_FRET + 1 }, (_, f) => (
            <button
              key={f}
              type="button"
              onClick={() => putFret(f)}
              className={[
                'h-9 rounded-lg text-sm font-semibold tabular-nums transition',
                note && !note.dead && note.fret === f
                  ? 'bg-accent text-accent-fg'
                  : 'bg-ink-100 hover:bg-ink-200 dark:bg-ink-800 dark:hover:bg-ink-700',
              ].join(' ')}
            >
              {f}
            </button>
          ))}
          <button
            type="button"
            onClick={putDead}
            title="Dead (muted) note"
            className={[
              'h-9 rounded-lg text-sm font-semibold',
              note?.dead ? 'bg-accent text-accent-fg' : 'bg-ink-100 hover:bg-ink-200 dark:bg-ink-800 dark:hover:bg-ink-700',
            ].join(' ')}
          >
            x
          </button>
          <button
            type="button"
            onClick={clearCell}
            disabled={!note}
            title="Clear this cell"
            aria-label="Clear this cell"
            className="flex h-9 items-center justify-center rounded-lg bg-ink-100 text-red-600 hover:bg-ink-200 disabled:opacity-30 dark:bg-ink-800 dark:hover:bg-ink-700"
          >
            <Trash2 size={15} />
          </button>
        </div>

        {/* Techniques for the note under the cursor */}
        {note && (
          <NoteTechniques
            note={note}
            hasPrev={!!prev}
            stepBeats={step ? 1 / step.subdivision : 0.5}
            onPatch={patchNote}
          />
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-ink-200 pt-2 text-xs text-ink-500 dark:border-ink-800">
          <span>Move every note</span>
          <button
            type="button"
            className="chip"
            onClick={() => {
              const next = shiftFrets(riff, -1);
              if (next) onChange(next);
            }}
          >
            −1 fret
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => {
              const next = shiftFrets(riff, 1);
              if (next) onChange(next);
            }}
          >
            +1 fret
          </button>
          <span className="hidden sm:inline">· Keys: arrows move, digits type a fret, x mutes, Delete clears</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
          <span>Copy bar{copyCount > 1 ? 's' : ''}</span>
          <select
            className="input h-8 w-auto py-0 text-sm"
            value={copyFrom}
            onChange={(e) => {
              const from = Number(e.target.value);
              setCopy((c) => ({ ...c, from, through: Math.max(from, c.through) }));
            }}
            aria-label="Copy from bar"
          >
            {riff.bars.map((_, i) => (
              <option key={i} value={i}>
                {i + 1}
              </option>
            ))}
          </select>
          <span>through</span>
          <select
            className="input h-8 w-auto py-0 text-sm"
            value={copyThrough}
            onChange={(e) => setCopy((c) => ({ ...c, through: Number(e.target.value) }))}
            aria-label="Copy through bar"
          >
            {riff.bars.map((_, i) =>
              i < copyFrom ? null : (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ),
            )}
          </select>
          <span>to bar</span>
          <select
            className="input h-8 w-auto py-0 text-sm"
            value={copyTo}
            onChange={(e) => setCopy((c) => ({ ...c, to: Number(e.target.value) }))}
            aria-label="Copy to bar"
          >
            {Array.from({ length: Math.min(barCount + 1, MAX_RIFF_BARS) }, (_, i) => (
              <option key={i} value={i}>
                {i + 1}
                {i >= barCount ? ' (new)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="chip gap-1"
            onClick={doCopy}
            disabled={copyTo === copyFrom}
            title={
              copyTo + copyCount > barCount
                ? 'Adds bars at the end as needed'
                : 'Replaces the notes in the target bar(s)'
            }
          >
            <Copy size={12} /> Copy
          </button>
        </div>
      </div>

      {/* Fretboard entry */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-xs text-ink-500 dark:text-ink-400">
            Tap the neck to enter that string and fret at the cursor.
          </span>
          <select
            className="input h-8 w-auto py-0 text-sm"
            value={windowStart}
            onChange={(e) => setWindowStart(Number(e.target.value))}
            aria-label="Frets shown"
          >
            {FRET_WINDOWS.map((w) => (
              <option key={w.start} value={w.start}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
        <RiffFretboard
          instrument={riff.instrument}
          frets={frets}
          activePositions={playing ? player.positions : cursorPositions(riff, steps[cur.step]?.beat)}
          onPick={(string, fret) => {
            if (playing) return;
            putFret(fret, { string, step: cur.step });
          }}
        />
      </div>
    </div>
  );
}

/** The notes at the cursor's step, as fretboard positions. */
function cursorPositions(riff: Riff, beat: Riff['notes'][number]['beat'] | undefined): Set<string> {
  if (!beat) return new Set();
  const b = num(beat);
  return new Set(
    riff.notes
      .filter((n) => !n.dead && Math.abs(num(n.beat) - b) < 1e-6)
      .map((n) => `${n.string}:${n.fret}`),
  );
}

function NoteTechniques({
  note,
  hasPrev,
  stepBeats,
  onPatch,
}: {
  note: RiffNote;
  hasPrev: boolean;
  /** One grid step of this bar, in beats (for the length choices). */
  stepBeats: number;
  onPatch: (patch: Partial<RiffNote>) => void;
}) {
  const toggle = (key: 'vibrato' | 'harmonic' | 'ghost' | 'palmMute' | 'release') =>
    onPatch({ [key]: note[key] ? undefined : true });
  const lenSteps = note.dur ? Math.round(num(note.dur) / stepBeats) : 0;
  const chip = (on: boolean) => (on ? 'chip chip-active' : 'chip');

  return (
    <div className="space-y-2 rounded-xl bg-ink-50 p-2 dark:bg-ink-950">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-16 text-[11px] font-medium text-ink-500">From prev.</span>
        {LINK_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            title={hasPrev ? o.title : 'Needs an earlier note on this string'}
            disabled={!hasPrev || note.dead}
            className={[chip(note.link === o.value), 'min-w-[2.25rem] font-semibold disabled:opacity-30'].join(' ')}
            onClick={() => onPatch({ link: note.link === o.value ? undefined : o.value })}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-16 text-[11px] font-medium text-ink-500">Bend</span>
        {BEND_OPTIONS.map((b) => (
          <button
            key={b}
            type="button"
            disabled={note.dead}
            className={[chip(note.bend === b), 'disabled:opacity-30'].join(' ')}
            onClick={() => onPatch({ bend: note.bend === b ? undefined : b, release: note.bend === b ? undefined : note.release })}
          >
            {bendText(b)}
          </button>
        ))}
        <button
          type="button"
          disabled={!note.bend}
          className={[chip(!!note.release), 'disabled:opacity-30'].join(' ')}
          onClick={() => toggle('release')}
          title="Bend, then release back down"
        >
          release
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-16 text-[11px] font-medium text-ink-500">Slide off</span>
        {SLIDE_OUT_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            title={o.title}
            disabled={note.dead}
            className={[chip(note.slideOut === o.value), 'disabled:opacity-30'].join(' ')}
            onClick={() => onPatch({ slideOut: note.slideOut === o.value ? undefined : o.value })}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-16 text-[11px] font-medium text-ink-500">Effects</span>
        <button type="button" className={chip(!!note.vibrato)} disabled={note.dead} onClick={() => toggle('vibrato')}>
          ~ vibrato
        </button>
        <button type="button" className={chip(!!note.harmonic)} disabled={note.dead} onClick={() => toggle('harmonic')}>
          &lt;&gt; harmonic
        </button>
        <button type="button" className={chip(!!note.ghost)} disabled={note.dead} onClick={() => toggle('ghost')}>
          ( ) ghost
        </button>
        <button type="button" className={chip(!!note.palmMute)} onClick={() => toggle('palmMute')}>
          P.M.
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="w-16 text-[11px] font-medium text-ink-500">Length</span>
        <button type="button" className={chip(!note.dur)} onClick={() => onPatch({ dur: undefined })}>
          Auto
        </button>
        {[1, 2, 3, 4, 6, 8].map((n) => (
          <button
            key={n}
            type="button"
            className={chip(lenSteps === n)}
            onClick={() => onPatch({ dur: beatsOf(n * stepBeats) })}
            title={`${n} grid step${n > 1 ? 's' : ''}`}
          >
            {n}
          </button>
        ))}
        <span className="text-[11px] text-ink-400">steps</span>
      </div>
    </div>
  );
}

/** A step-multiple length as an exact rational (steps are 1/1…1/6 beat). */
function beatsOf(x: number): { n: number; d: number } {
  return { n: Math.round(x * 12), d: 12 };
}
