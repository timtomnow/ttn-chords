// Practising a riff — shared by Drills & Skills → Riffs (my and shared riffs)
// and a song's own riffs. The riff shows two ways at once, both following the
// playback: as TAB (current step highlighted, notes lit as they sound) and on
// the FRETBOARD (the exact string + fret of each note lit as if pressed).
//
// A metronome counts in; the riff plays at any tempo, once or looping. A loop
// can cover just some of the bars (the rest of the tab fades), with an
// optional bar of rest — click only — between repeats. Turn the riff's own
// sound off to play along to just the click.
//
// The tab can be squeezed / stretched to N bars per line, or EXPANDED so bars
// wrap onto rows read top to bottom (scrolling down as it plays). During the
// count-in and rest bars it scrolls back to the start and rings the first notes
// (on the tab and, blinking, on the fretboard).

import { useMemo, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2, Minus, Play, Plus, Square } from 'lucide-react';
import { TabView } from './TabView';
import { RiffFretboard, riffFretWindow } from './RiffFretboard';
import { useRiffPlayer } from './useRiffPlayer';
import { Field, Segmented, selectClass } from '@/components/tools/FretboardSetup';
import { TempoInput } from '@/components/inputs/TempoInput';
import { saveSettings, useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD, FRET_COUNT_OPTIONS, visibleFrets } from '@/lib/fretboard';
import { DEFAULT_METRONOME, clampTempo } from '@/lib/metronome';
import {
  DEFAULT_RIFF_PRACTICE,
  DEFAULT_RIFF_TEMPO,
  barStart,
  fretRange,
  moveRiffToKey,
  nextKeyStep,
  num,
  riffSteps,
  transposeKey,
} from '@/lib/riff';
import type { Riff, RiffPracticeSettings } from '@/types';

const SPEED_CHIPS = [50, 75, 100];
const TAB_BAR_CHOICES = [1, 2, 3, 4, 6, 8];

export function RiffPractice({ riff: original, header }: { riff: Riff; header: ReactNode }) {
  // Key: move the whole shape along the neck to another key (this session
  // only). Everything below works on the moved riff.
  const [keyStep, setKeyStep] = useState(0);
  // Which way the last key press went, to explain a move the other way.
  const [lastDir, setLastDir] = useState<1 | -1 | 0>(0);
  const moved = useMemo(
    () => moveRiffToKey(original, keyStep) ?? { riff: original, shift: 0 },
    [original, keyStep],
  );
  const riff = moved.riff;

  const settings = useSettings();
  const prefs: RiffPracticeSettings = { ...DEFAULT_RIFF_PRACTICE, ...settings?.riffPractice };
  const fb = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const metroPrefs = { ...DEFAULT_METRONOME, ...settings?.metronome };
  const save = (patch: Partial<RiffPracticeSettings>) =>
    void saveSettings({ riffPractice: { ...prefs, ...patch } });

  // Tempo: remembered as a % of the riff's own tempo, so a slowed-down
  // practice speed carries over from riff to riff.
  const baseTempo = riff.tempo ?? DEFAULT_RIFF_TEMPO;
  const tempo = clampTempo(Math.round((baseTempo * prefs.speed) / 100));
  const setTempo = (bpm: number) =>
    save({ speed: Math.max(10, Math.round((clampTempo(bpm) / baseTempo) * 100)) });

  // Which bars to practise (this session only; the riff decides how many).
  const lastBar = riff.bars.length - 1;
  const [range, setRange] = useState<{ from: number; to: number }>({ from: 0, to: lastBar });
  const from = Math.min(range.from, lastBar);
  const to = Math.max(from, Math.min(range.to, lastBar));
  const partial = from > 0 || to < lastBar;

  const player = useRiffPlayer({
    riff,
    tempo,
    countInBars: prefs.countInBars,
    loop: prefs.loop,
    fromBar: from,
    toBar: to,
    restBar: !!prefs.restBar,
    click: prefs.click,
    sound: prefs.sound,
    clickSound: metroPrefs.sound,
    volume: metroPrefs.volume,
  });
  const playing = player.playing;

  // Steps covered by the practised bars, for fading the rest of the tab.
  const steps = useMemo(() => riffSteps(riff), [riff]);
  const region = partial
    ? {
        from: steps.findIndex((s) => s.bar === from),
        to: steps.findIndex((s) => s.bar === to + 1) === -1 ? steps.length : steps.findIndex((s) => s.bar === to + 1),
      }
    : null;

  // Positions the practised bars use, shaded on the neck.
  const used = useMemo(() => {
    const startBeat = num(barStart(riff, from));
    const endBeat = num(barStart(riff, to + 1));
    return new Set(
      riff.notes
        .filter((n) => !n.dead && num(n.beat) >= startBeat - 1e-6 && num(n.beat) < endBeat - 1e-6)
        .map((n) => `${n.string}:${n.fret}`),
    );
  }, [riff, from, to]);

  // The neck: wide enough for every note in the riff, starting near the lowest.
  const fr = useMemo(() => fretRange(riff), [riff]);
  const count = Math.max(fb.fretCount, fr ? fr.max - fr.min + 2 : 0);
  const frets = useMemo(() => visibleFrets(riffFretWindow(fr, count), Math.min(count, 24)), [fr, count]);

  // How the key reads: by name when the riff has one ("A → B"), else in semitones.
  const keyName = original.key ? transposeKey(original.key, keyStep) : null;
  const keyLabel = original.key
    ? keyStep === 0
      ? original.key
      : `${original.key} → ${keyName}`
    : keyStep === 0
      ? 'As written'
      : `${keyStep > 0 ? '+' : '−'}${Math.abs(keyStep)} semitone${Math.abs(keyStep) === 1 ? '' : 's'}`;
  const downStep = nextKeyStep(original, keyStep, -1);
  const upStep = nextKeyStep(original, keyStep, 1);
  // Pressed down but the shape had to go up (or vice versa): say why.
  const octaveNote =
    lastDir !== 0 && moved.shift !== 0 && Math.sign(moved.shift) !== lastDir
      ? `Going ${lastDir < 0 ? 'down' : 'up'} doesn't fit on the neck here, so the shape moved ${
          moved.shift > 0 ? 'up' : 'down'
        } instead — same key, an octave ${moved.shift > 0 ? 'higher' : 'lower'}.`
      : null;

  const view = player.view;
  const expanded = !!prefs.tabExpanded;
  const beat = playing ? player.pulse?.beat ?? null : null;
  const barLabel = (b: number) => `Bar ${b + 1}`;
  const rangeText = from === to ? `bar ${from + 1}` : `bars ${from + 1}–${to + 1}`;

  let status: ReactNode;
  if (!riff.notes.length) status = 'This riff has no notes yet.';
  else if (!playing || !view)
    status = (
      <>
        Ready at <b>{tempo} BPM</b>
        {keyName && keyStep !== 0 && <> in <b>{keyName}</b></>}
        {partial && <> · {rangeText}</>}. Press Play to begin.
      </>
    );
  else if (view.phase === 'countIn' || view.phase === 'rest')
    status = (
      <>
        <span className="mr-2 inline-block min-w-[1.5ch] text-2xl font-bold tabular-nums text-accent">
          {view.countdown}
        </span>
        {view.phase === 'rest' ? 'Rest — again in…' : 'Get ready…'}
      </>
    );
  else
    status = (
      <>
        Playing at <b>{tempo} BPM</b>
        {prefs.loop && view.pass > 0 && <span className="text-ink-500"> · pass {view.pass + 1}</span>}
      </>
    );

  const playButton = (className: string, iconOnly = false) => (
    <button
      type="button"
      className={['btn-primary', className].join(' ')}
      disabled={!playing && !riff.notes.length}
      onClick={playing ? player.stop : player.start}
      aria-label={playing ? 'Stop' : 'Play'}
      title={playing ? 'Stop' : 'Play'}
    >
      {playing ? <Square size={iconOnly ? 16 : 18} /> : <Play size={iconOnly ? 16 : 18} />}
      {!iconOnly && (playing ? 'Stop' : 'Play')}
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {header}

      {/* Status + beat lights */}
      <div className="flex min-h-[2.5rem] items-center justify-between gap-3 px-1">
        <p className="min-w-0 flex-1 text-sm" role="status">
          {status}
        </p>
        <div className="flex shrink-0 gap-1.5" aria-hidden>
          {Array.from({ length: riff.timeSignature.beats }, (_, b) => (
            <span
              key={b}
              className={[
                'h-3 w-3 rounded-full transition-colors duration-75',
                beat === b
                  ? b === 0
                    ? 'bg-accent'
                    : 'bg-ink-500 dark:bg-ink-300'
                  : 'bg-ink-200 dark:bg-ink-800',
              ].join(' ')}
            />
          ))}
        </div>
        {playButton('h-9 w-9 shrink-0 p-0', true)}
      </div>

      <div className="card space-y-1 p-2">
        <div className="flex items-center justify-end gap-2 text-xs text-ink-500 dark:text-ink-400">
          <label className="flex items-center gap-1.5">
            {expanded ? 'Bars per row' : 'Bars in view'}
            <select
              className="input h-7 w-auto py-0 text-xs"
              value={prefs.tabBars ?? 0}
              onChange={(e) => save({ tabBars: Number(e.target.value) || undefined })}
            >
              <option value={0}>Auto</option>
              {TAB_BAR_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={['btn-ghost h-7 gap-1 px-2 text-xs', expanded ? 'text-accent' : ''].join(' ')}
            onClick={() => save({ tabExpanded: !expanded || undefined })}
            aria-pressed={expanded}
            title={expanded ? 'Back to one line that scrolls sideways' : 'Show the tab as rows, read top to bottom'}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {expanded ? 'Collapse' : 'Expand'}
          </button>
        </div>
        <TabView
          riff={riff}
          currentStep={view?.phase === 'play' ? view.step : null}
          lit={player.lit}
          cueStep={view && view.phase !== 'play' ? view.cueStep : null}
          upcoming={player.upcoming}
          region={region}
          barsPerLine={prefs.tabBars ?? 0}
          wrap={expanded}
          follow
          preferFlats={fb.preferFlats}
        />
      </div>

      <RiffFretboard
        instrument={riff.instrument}
        frets={frets}
        activePositions={player.positions}
        usedPositions={used}
        cuePositions={player.upcomingPositions}
        showNames={prefs.showNames !== false}
      />

      {/* Key + tempo + play */}
      <div className="card space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-ink-500 dark:text-ink-400">Key</span>
          <div className="flex items-center rounded-lg border border-ink-300 px-1 dark:border-ink-700">
            <button
              type="button"
              className="rounded-md p-1.5 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
              disabled={playing || downStep === null}
              onClick={() => {
                if (downStep === null) return;
                setKeyStep(downStep);
                setLastDir(-1);
              }}
              aria-label={keyName && downStep !== null ? `Key down to ${transposeKey(original.key!, downStep)}` : 'Key down'}
              title="Down a half step"
            >
              <Minus size={16} />
            </button>
            <span className="h-9 min-w-[5.5rem] px-1 text-center text-base font-semibold leading-9 tabular-nums" aria-live="polite">
              {keyLabel}
            </span>
            <button
              type="button"
              className="rounded-md p-1.5 hover:bg-ink-200 disabled:opacity-30 dark:hover:bg-ink-700"
              disabled={playing || upStep === null}
              onClick={() => {
                if (upStep === null) return;
                setKeyStep(upStep);
                setLastDir(1);
              }}
              aria-label={keyName && upStep !== null ? `Key up to ${transposeKey(original.key!, upStep)}` : 'Key up'}
              title="Up a half step"
            >
              <Plus size={16} />
            </button>
          </div>
          {keyStep !== 0 && (
            <button
              type="button"
              className="chip"
              disabled={playing}
              onClick={() => {
                setKeyStep(0);
                setLastDir(0);
              }}
            >
              {original.key ? `Back to ${original.key}` : 'As written'}
            </button>
          )}
          {moved.shift !== 0 && (
            <span className="text-xs text-ink-500 dark:text-ink-400">
              Shape moved {moved.shift > 0 ? 'up' : 'down'} {Math.abs(moved.shift)} fret
              {Math.abs(moved.shift) === 1 ? '' : 's'}
            </span>
          )}
        </div>
        {octaveNote && <p className="-mt-1 text-xs text-ink-500 dark:text-ink-400">{octaveNote}</p>}
        {!original.key && (
          <p className="-mt-1 text-xs text-ink-400">Set the riff’s key in the editor to change key by name.</p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-ink-500 dark:text-ink-400">BPM</span>
          <TempoInput
            value={tempo}
            onChange={setTempo}
            step={5}
            className="rounded-lg border border-ink-300 px-1 dark:border-ink-700"
            numberClassName="h-9 min-w-[3rem] text-center text-base font-semibold tabular-nums"
            buttonClassName="rounded-md p-1.5 hover:bg-ink-200 dark:hover:bg-ink-700"
          />
          <div className="flex gap-1">
            {SPEED_CHIPS.map((p) => (
              <button
                key={p}
                type="button"
                className={prefs.speed === p ? 'chip chip-active' : 'chip'}
                onClick={() => save({ speed: p })}
                title={`${p}% of the riff's ${baseTempo} BPM`}
              >
                {p}%
              </button>
            ))}
          </div>
          {playButton('ml-auto h-11 min-w-[7.5rem] gap-2 text-base')}
        </div>
      </div>

      {/* Loop + options */}
      <div className="card space-y-3 p-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Segmented
            label="Repeat"
            value={prefs.loop}
            onChange={(loop) => save({ loop })}
            options={[
              { value: false, label: 'Once', title: 'Play it once' },
              { value: true, label: 'Loop', title: 'Loop until stopped' },
            ]}
          />
          <Field label="Count-in">
            <select
              className={selectClass}
              value={prefs.countInBars}
              disabled={playing}
              onChange={(e) => save({ countInBars: Number(e.target.value) })}
            >
              {[0, 1, 2].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'None' : n === 1 ? '1 bar' : `${n} bars`}
                </option>
              ))}
            </select>
          </Field>
          {riff.bars.length > 1 && (
            <>
              <Field label="From">
                <select
                  className={selectClass}
                  value={from}
                  disabled={playing}
                  onChange={(e) => {
                    const f = Number(e.target.value);
                    setRange({ from: f, to: Math.max(f, to) });
                  }}
                >
                  {riff.bars.map((_, i) => (
                    <option key={i} value={i}>
                      {barLabel(i)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="To">
                <select
                  className={selectClass}
                  value={to}
                  disabled={playing}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    setRange({ from: Math.min(from, t), to: t });
                  }}
                >
                  {riff.bars.map((_, i) => (
                    <option key={i} value={i}>
                      {barLabel(i)}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
        </div>
        {partial && (
          <div className="flex items-center justify-between gap-2 text-xs text-ink-500">
            <span>
              Practising {rangeText} of {riff.bars.length}.
            </span>
            <button
              type="button"
              className="chip"
              disabled={playing}
              onClick={() => setRange({ from: 0, to: lastBar })}
            >
              Whole riff
            </button>
          </div>
        )}
        {prefs.loop && (
          <Toggle
            label="Rest bar between repeats"
            hint="One bar of just the click before each repeat."
            checked={!!prefs.restBar}
            disabled={playing}
            onChange={(restBar) => save({ restBar })}
          />
        )}
        <Toggle
          label="Play the riff"
          hint="Off: just the click, so you play the notes."
          checked={prefs.sound}
          onChange={(sound) => save({ sound })}
        />
        <Toggle
          label="Show note names"
          hint="Names on the shaded frets the riff uses."
          checked={prefs.showNames !== false}
          onChange={(showNames) => save({ showNames })}
        />
        <Toggle
          label="Metronome click"
          hint="The count-in and rest bars always click."
          checked={prefs.click}
          onChange={(click) => save({ click })}
        />
        <Field label="Frets shown" className="max-w-[10rem]">
          <select
            className={selectClass}
            value={fb.fretCount}
            onChange={(e) => void saveSettings({ fretboard: { ...fb, fretCount: Number(e.target.value) } })}
          >
            {FRET_COUNT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={['flex items-center justify-between gap-3', disabled ? 'opacity-50' : 'cursor-pointer'].join(' ')}
    >
      <span className="text-sm">
        {label}
        {hint && <span className="block text-xs text-ink-500 dark:text-ink-400">{hint}</span>}
      </span>
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-accent"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}
