// Fretboard practice tool: a playable guitar / ukulele / baritone / bass neck.
// Tap a fret to hear it; set a root and show a scale, chord or hand-built
// interval set to see where those notes fall, colour-coded by degree. All the
// music logic is in lib/fretboard (tested); the sound is lib/fretboardAudio.
// Preferences persist in AppSettings.fretboard, like the tuner's.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Fretboard } from '@/components/tools/Fretboard';
import { saveSettings, useSettings } from '@/db/repo';
import { mod12, noteName } from '@/lib/music';
import {
  ALTERED_DEGREES,
  CHORDS,
  DEFAULT_FRETBOARD,
  DEGREE_LABELS,
  FRETBOARD_INSTRUMENTS,
  FRET_COUNT_OPTIONS,
  MAJOR_DEGREES,
  MAX_FRET,
  SCALES,
  degreeColor,
  getFretboardInstrument,
  highlightSteps,
  toggleInterval,
  visibleFrets,
} from '@/lib/fretboard';
import { FretboardSynth } from '@/lib/fretboardAudio';
import type {
  FretboardChord,
  FretboardInstrument,
  FretboardScale,
  FretboardSettings,
  FretboardShow,
} from '@/types';

const SHOW_LABELS: Record<FretboardShow, string> = {
  scale: 'Scale',
  chord: 'Chord',
  interval: 'Interval',
};

const START_FRETS = Array.from({ length: MAX_FRET - 4 }, (_, i) => i); // 0–19

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-medium text-ink-500 dark:text-ink-400">
        {label}
      </span>
      {children}
    </label>
  );
}

const selectClass = 'input h-9 w-full py-0 text-sm';

export function FretboardPage() {
  const settings = useSettings();
  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(picking);
  pickingRef.current = picking;

  const synth = useRef<FretboardSynth | null>(null);
  useEffect(() => () => synth.current?.dispose(), []);

  const cfg: FretboardSettings = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const save = (patch: Partial<FretboardSettings>) =>
    void saveSettings({ fretboard: { ...cfg, ...patch } });

  const instrument = getFretboardInstrument(cfg.instrument);
  const frets = useMemo(
    () => visibleFrets(cfg.startFret, cfg.fretCount),
    [cfg.startFret, cfg.fretCount],
  );
  const steps = useMemo(
    () => highlightSteps(cfg),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cfg.show, cfg.scale, cfg.chord, cfg.intervals.join(',')],
  );

  if (!settings) return <p className="text-sm text-ink-500">Loading…</p>;

  function onPress(pointerId: number, midi: number) {
    (synth.current ??= new FretboardSynth()).noteOn(pointerId, midi);
    if (pickingRef.current) {
      setPicking(false);
      save({ root: mod12(midi) });
    }
  }
  function onRelease(pointerId: number) {
    synth.current?.noteOff(pointerId);
  }

  const rootName = cfg.root === null ? null : noteName(cfg.root, cfg.preferFlats);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Fretboard" subtitle="Play notes and see scales, chords and intervals." />

      {/* Setup */}
      <div className="card grid grid-cols-2 gap-3 p-3 sm:grid-cols-3">
        <Field label="Instrument">
          <select
            className={selectClass}
            value={cfg.instrument}
            onChange={(e) => save({ instrument: e.target.value as FretboardInstrument })}
          >
            {FRETBOARD_INSTRUMENTS.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Hand">
          <select
            className={selectClass}
            value={cfg.hand}
            onChange={(e) => save({ hand: e.target.value as FretboardSettings['hand'] })}
          >
            <option value="right">Right-handed</option>
            <option value="left">Left-handed</option>
          </select>
        </Field>
        <Field label="Starting fret">
          <select
            className={selectClass}
            value={cfg.startFret}
            onChange={(e) => save({ startFret: Number(e.target.value) })}
          >
            {START_FRETS.map((f) => (
              <option key={f} value={f}>
                {f === 0 ? '0 (open)' : f}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Frets shown">
          <select
            className={selectClass}
            value={cfg.fretCount}
            onChange={(e) => save({ fretCount: Number(e.target.value) })}
          >
            {FRET_COUNT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Note names">
          <select
            className={selectClass}
            value={cfg.preferFlats ? 'flat' : 'sharp'}
            onChange={(e) => save({ preferFlats: e.target.value === 'flat' })}
          >
            <option value="flat">Flats (B♭)</option>
            <option value="sharp">Sharps (A♯)</option>
          </select>
        </Field>
        <Field label="Display">
          <select
            className={selectClass}
            value={cfg.orientation}
            onChange={(e) =>
              save({ orientation: e.target.value as FretboardSettings['orientation'] })
            }
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </Field>
      </div>

      {picking && (
        <p className="text-center text-sm font-medium text-accent" role="status">
          Tap any fret to make it the root.
        </p>
      )}

      <Fretboard
        strings={instrument.strings}
        frets={frets}
        orientation={cfg.orientation}
        hand={cfg.hand}
        preferFlats={cfg.preferFlats}
        showNames={cfg.showNames}
        root={cfg.root}
        steps={steps}
        picking={picking}
        onPress={onPress}
        onRelease={onRelease}
      />

      {/* Root + what to show */}
      <div className="card space-y-3 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={picking ? 'btn-primary h-9' : 'btn-secondary h-9'}
              aria-pressed={picking}
              onClick={() => setPicking((p) => !p)}
            >
              {picking ? 'Tap a fret…' : rootName ? `Root: ${rootName}` : 'Root'}
            </button>
            {cfg.root !== null && (
              <button
                type="button"
                className="btn-ghost h-9 px-2"
                aria-label="Clear root"
                title="Clear root"
                onClick={() => {
                  setPicking(false);
                  save({ root: null });
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div className="min-w-[7rem] flex-1">
            <Field label="Show">
              <select
                className={selectClass}
                value={cfg.show}
                onChange={(e) => save({ show: e.target.value as FretboardShow })}
              >
                {(Object.keys(SHOW_LABELS) as FretboardShow[]).map((s) => (
                  <option key={s} value={s}>
                    {SHOW_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {cfg.show === 'scale' && (
            <div className="min-w-[9rem] flex-1">
              <Field label="Scale">
                <select
                  className={selectClass}
                  value={cfg.scale}
                  onChange={(e) => save({ scale: e.target.value as FretboardScale })}
                >
                  {(Object.keys(SCALES) as FretboardScale[]).map((s) => (
                    <option key={s} value={s}>
                      {SCALES[s].label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {cfg.show === 'chord' && (
            <div className="min-w-[7rem] flex-1">
              <Field label="Chord">
                <select
                  className={selectClass}
                  value={cfg.chord}
                  onChange={(e) => save({ chord: e.target.value as FretboardChord })}
                >
                  {(Object.keys(CHORDS) as FretboardChord[]).map((c) => (
                    <option key={c} value={c}>
                      {CHORDS[c].label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
        </div>

        {cfg.show === 'interval' && (
          <div className="space-y-2">
            <span className="block text-[11px] font-medium text-ink-500 dark:text-ink-400">
              Intervals above the root
            </span>
            <div className="flex flex-wrap gap-1.5">
              {MAJOR_DEGREES.map((s) => (
                <IntervalChip
                  key={s}
                  semitone={s}
                  active={cfg.intervals.includes(s)}
                  onToggle={() => save({ intervals: toggleInterval(cfg.intervals, s) })}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ALTERED_DEGREES.map((s) => (
                <IntervalChip
                  key={s}
                  semitone={s}
                  small
                  active={cfg.intervals.includes(s)}
                  onToggle={() => save({ intervals: toggleInterval(cfg.intervals, s) })}
                />
              ))}
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
          <span className="text-sm">
            Show note names
            <span className="block text-xs text-ink-500 dark:text-ink-400">
              {cfg.root === null
                ? 'All notes are named until you set a root.'
                : 'Only the highlighted notes are named.'}
            </span>
          </span>
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-accent"
            checked={cfg.showNames}
            onChange={(e) => save({ showNames: e.target.checked })}
          />
        </label>

        {/* Legend: what each colour means */}
        {cfg.root !== null && (
          <div className="flex flex-wrap gap-1.5 border-t border-ink-200 pt-3 dark:border-ink-800">
            {steps.map((d) => (
              <span
                key={d}
                className="inline-flex items-center gap-1.5 rounded-full bg-ink-100 py-0.5 pl-0.5 pr-2 text-xs dark:bg-ink-800"
              >
                <span
                  className={[
                    'h-5 w-5 rounded-full',
                    d === 0 ? 'ring-2 ring-ink-900 dark:ring-white' : '',
                  ].join(' ')}
                  style={{ backgroundColor: degreeColor(d) }}
                />
                <span className="font-semibold">{noteName(mod12(cfg.root! + d), cfg.preferFlats)}</span>
                <span className="text-ink-500 dark:text-ink-400">{DEGREE_LABELS[d]}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function IntervalChip({
  semitone,
  active,
  small,
  onToggle,
}: {
  semitone: number;
  active: boolean;
  small?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={[
        'rounded-full border font-semibold tabular-nums transition',
        small ? 'h-8 min-w-[2.5rem] px-2 text-xs' : 'h-9 min-w-[2.75rem] px-3 text-sm',
        active
          ? 'border-transparent text-white'
          : 'border-ink-300 text-ink-700 hover:border-accent dark:border-ink-700 dark:text-ink-200',
      ].join(' ')}
      style={active ? { backgroundColor: degreeColor(semitone) } : undefined}
    >
      {DEGREE_LABELS[semitone]}
    </button>
  );
}
