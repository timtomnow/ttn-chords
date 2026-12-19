// Drills & Skills → Scales. Pick a starting fret and a scale, then press Play:
// a metronome counts in and the app plays the scale up and down in time,
// lighting each note on the fretboard as if pressed (on every position of that
// pitch — any of them is a right place to play it) so the player can follow
// along on their own instrument. Before the first note (count-in) and between
// keys (rest bar) the next note blinks.
//
// Timing: the shared MetronomeEngine (useMetronome) is the clock and plays the
// click. Notes are queued slightly ahead on the SAME AudioContext via
// FretboardSynth.playAt(), so they land exactly on the beat; visuals read the
// engine's position each animation frame. The drill structure itself is pure
// (lib/scaleDrill, tested).

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Play, Square } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Fretboard } from '@/components/tools/Fretboard';
import {
  Field,
  FretboardSetup,
  Segmented,
  selectClass,
} from '@/components/tools/FretboardSetup';
import { useMetronome } from '@/components/tools/useMetronome';
import { TempoInput } from '@/components/inputs/TempoInput';
import { BackToTools } from './DrillsHome';
import { saveSettings, useSettings } from '@/db/repo';
import { mod12, noteName } from '@/lib/music';
import { DEFAULT_METRONOME } from '@/lib/metronome';
import {
  DEFAULT_FRETBOARD,
  SCALES,
  getFretboardInstrument,
  visibleFrets,
} from '@/lib/fretboard';
import { FretboardSynth } from '@/lib/fretboardAudio';
import {
  COUNT_IN_OPTIONS,
  DEFAULT_SCALE_DRILL,
  DIRECTIONS,
  NOTE_VALUES,
  THEN_OPTIONS,
  drillStateAt,
  neckRange,
  planScaleDrill,
  type DrillPhase,
  type DrillPlan,
} from '@/lib/scaleDrill';
import type {
  FretboardScale,
  FretboardSettings,
  ScaleDrillDirection,
  ScaleDrillNoteValue,
  ScaleDrillSettings,
  ScaleDrillThen,
} from '@/types';

/** What the board shows during playback; only changes re-render. */
type View = {
  phase: DrillPhase;
  pass: number;
  lit: number | null;
  cue: number | null;
  countdown: number;
};

const sameView = (a: View | null, b: View | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.phase === b.phase &&
    a.pass === b.pass &&
    a.lit === b.lit &&
    a.cue === b.cue &&
    a.countdown === b.countdown);

/** Beats of silence left before a repeated note, so repeats read as two presses. */
const LIGHT_GAP = 0.12;

export function ScaleDrillPage() {
  const settings = useSettings();
  const fb: FretboardSettings = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const drill: ScaleDrillSettings = { ...DEFAULT_SCALE_DRILL, ...settings?.scaleDrill };
  const metroPrefs = { ...DEFAULT_METRONOME, ...settings?.metronome };

  const saveFb = (patch: Partial<FretboardSettings>) =>
    void saveSettings({ fretboard: { ...fb, ...patch } });
  const saveDrill = (patch: Partial<ScaleDrillSettings>) =>
    void saveSettings({ scaleDrill: { ...drill, ...patch } });

  const [picking, setPicking] = useState(false);
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const [view, setView] = useState<View | null>(null);
  const [inCountIn, setInCountIn] = useState(false);

  const instrument = getFretboardInstrument(fb.instrument);
  const frets = useMemo(() => visibleFrets(fb.startFret, fb.fretCount), [fb.startFret, fb.fretCount]);
  const range = useMemo(() => neckRange(instrument.strings, frets), [instrument, frets]);

  const metro = useMetronome({
    tempo: drill.tempo,
    beatsPerMeasure: 4,
    subdivision: 1,
    soundEnabled: drill.click || inCountIn,
    sound: metroPrefs.sound,
    accentDownbeat: true,
    volume: metroPrefs.volume,
  });

  // Frozen at Play so edits mid-drill can't shift notes under the playhead.
  const planRef = useRef<DrillPlan | null>(null);
  const tempoRef = useRef(drill.tempo);
  tempoRef.current = drill.tempo;

  // Manual taps on the board get their own synth (works while stopped too).
  const handSynth = useRef<FretboardSynth | null>(null);
  useEffect(() => () => handSynth.current?.dispose(), []);

  const { playing, getContext, getPosition, timeAtBeat, stop: stopMetro } = metro;

  // The playback loop: queue notes ahead on the metronome's clock, and drive the
  // board from the playback position.
  useEffect(() => {
    const plan = planRef.current;
    const ctx = getContext();
    if (!playing || !plan || !ctx) return;
    const synth = new FretboardSynth(ctx);
    let nextPass = 0;
    let nextIdx = 0;

    const schedule = () => {
      const horizon = ctx.currentTime + 0.2;
      while (nextPass < plan.passes) {
        const notes = plan.notesOf(nextPass);
        const n = notes[nextIdx];
        const t = timeAtBeat(n.beat);
        if (t > horizon) break;
        const secPerBeat = 60 / tempoRef.current;
        synth.playAt(n.midi, t, Math.max(0.08, (n.dur - LIGHT_GAP) * secPerBeat));
        nextIdx += 1;
        if (nextIdx >= notes.length) {
          nextIdx = 0;
          nextPass += 1;
        }
      }
    };
    schedule();
    const timer = setInterval(schedule, 25);

    let raf = 0;
    let last: View | null = null;
    const frame = () => {
      const pos = getPosition();
      const st = drillStateAt(plan, pos);
      if (st.phase === 'done') {
        stopMetro();
        setView(null);
        setInCountIn(false);
        return;
      }
      const n = st.note;
      const lit = n && pos < n.beat + n.dur - Math.min(LIGHT_GAP, n.dur * 0.25) ? n.midi : null;
      const next: View = {
        phase: st.phase,
        pass: st.pass,
        lit,
        cue: st.cue?.midi ?? null,
        countdown: st.countdown,
      };
      if (!sameView(last, next)) {
        last = next;
        setView(next);
      }
      // The count-in always clicks; switch the click off just before the first
      // note if the player turned it off (the engine queues clicks ~0.1 s ahead).
      setInCountIn(pos < plan.countIn - 0.75);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      clearInterval(timer);
      cancelAnimationFrame(raf);
      synth.stopScheduled();
      synth.dispose();
    };
  }, [playing, getContext, getPosition, timeAtBeat, stopMetro]);

  const active = useMemoSet(view?.lit ?? null);

  if (!settings) return <p className="text-sm text-ink-500">Loading…</p>;

  const start = () => {
    if (drill.rootMidi === null) return;
    setPicking(false);
    planRef.current = planScaleDrill(drill, drill.rootMidi, range);
    // Click on for the count-in even when the player has it off.
    setInCountIn(planRef.current.countIn > 0);
    setView(null);
    metro.start();
  };
  const stop = () => {
    metro.stop();
    setView(null);
    setInCountIn(false);
  };

  function onPress(pointerId: number, midi: number) {
    (handSynth.current ??= new FretboardSynth()).noteOn(pointerId, midi);
    if (pickingRef.current) {
      setPicking(false);
      saveDrill({ rootMidi: midi });
    }
  }
  function onRelease(pointerId: number) {
    handSynth.current?.noteOff(pointerId);
  }

  const plan = planRef.current;
  const passStart =
    playing && plan && view ? plan.startOf(Math.min(view.pass, plan.passes - 1)) : drill.rootMidi;
  const rootPc = passStart === null ? null : mod12(passStart);
  const name = (pc: number) => noteName(pc, fb.preferFlats);
  const scaleLabel = SCALES[drill.scale].label.toLowerCase();
  const keyLabel = (pc: number) => `${name(pc)} ${scaleLabel}`;
  const multiKey = drill.then !== 'stop' && drill.then !== 'repeat';

  let status: ReactNode;
  if (picking) {
    status = <span className="text-accent">Tap the fret to start the scale from.</span>;
  } else if (!playing || !view) {
    status =
      rootPc === null ? (
        'Tap Root, then the fret to start from.'
      ) : (
        <>
          Ready: <b>{keyLabel(rootPc)}</b> from the root you picked. Press Play to begin.
        </>
      );
  } else if (view.phase === 'countIn') {
    status = (
      <>
        <span className="mr-2 inline-block min-w-[1.5ch] text-2xl font-bold tabular-nums text-accent">
          {view.countdown}
        </span>
        Get ready: <b>{keyLabel(rootPc!)}</b>
      </>
    );
  } else if (view.phase === 'rest') {
    status = (
      <>
        Rest — next up: <b>{keyLabel(rootPc!)}</b>
      </>
    );
  } else {
    status = (
      <>
        <b>{keyLabel(rootPc!)}</b>
        {multiKey && (
          <span className="text-ink-500 dark:text-ink-400"> · key {view.pass + 1} of 12</span>
        )}
        {drill.then === 'repeat' && view.pass > 0 && (
          <span className="text-ink-500 dark:text-ink-400"> · pass {view.pass + 1}</span>
        )}
      </>
    );
  }

  const beat = playing ? metro.pulse?.beat ?? null : null;

  // Play/Stop appears twice — beside the status (so it's reachable with the
  // board in view on a phone) and with the tempo.
  const playButton = (className: string, iconOnly = false) => (
    <button
      type="button"
      className={['btn-primary', className].join(' ')}
      disabled={!playing && drill.rootMidi === null}
      onClick={playing ? stop : start}
      aria-label={playing ? 'Stop' : 'Play'}
      title={playing ? 'Stop' : 'Play'}
    >
      {playing ? <Square size={iconOnly ? 16 : 18} /> : <Play size={iconOnly ? 16 : 18} />}
      {!iconOnly && (playing ? 'Stop' : 'Play')}
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <BackToTools label="Drills & Skills" />
        <PageHeader title="Scales" subtitle="Play along as the scale runs up and down in time." />
      </div>

      <FretboardSetup cfg={fb} onChange={saveFb} />

      {/* Status + beat lights */}
      <div className="flex min-h-[2.5rem] items-center justify-between gap-3 px-1">
        <p className="min-w-0 flex-1 text-sm" role="status">
          {status}
        </p>
        <div className="flex shrink-0 gap-1.5" aria-hidden>
          {[0, 1, 2, 3].map((b) => (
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

      <Fretboard
        strings={instrument.strings}
        frets={frets}
        orientation={fb.orientation}
        hand={fb.hand}
        preferFlats={fb.preferFlats}
        showNames={fb.showNames}
        root={rootPc}
        steps={SCALES[drill.scale].steps}
        picking={picking}
        active={active}
        cue={view?.cue ?? null}
        onPress={onPress}
        onRelease={onRelease}
      />

      {/* Root, scale, tempo, play */}
      <div className="card space-y-3 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <button
            type="button"
            className={picking ? 'btn-primary h-9' : 'btn-secondary h-9'}
            aria-pressed={picking}
            disabled={playing}
            onClick={() => setPicking((p) => !p)}
          >
            {picking
              ? 'Tap a fret…'
              : drill.rootMidi !== null
                ? `Root: ${name(mod12(drill.rootMidi))}`
                : 'Root'}
          </button>
          <Field label="Scale" className="min-w-[9rem] flex-1">
            <select
              className={selectClass}
              value={drill.scale}
              disabled={playing}
              onChange={(e) => saveDrill({ scale: e.target.value as FretboardScale })}
            >
              {(Object.keys(SCALES) as FretboardScale[]).map((s) => (
                <option key={s} value={s}>
                  {SCALES[s].label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-ink-500 dark:text-ink-400">BPM</span>
            <TempoInput
              value={drill.tempo}
              onChange={(tempo) => saveDrill({ tempo })}
              step={5}
              className="rounded-lg border border-ink-300 px-1 dark:border-ink-700"
              numberClassName="h-9 min-w-[3rem] text-center text-base font-semibold tabular-nums"
              buttonClassName="rounded-md p-1.5 hover:bg-ink-200 dark:hover:bg-ink-700"
            />
          </div>
          {playButton('ml-auto h-11 min-w-[7.5rem] gap-2 text-base')}
        </div>
      </div>

      {/* The exercise */}
      <div className="card space-y-3 p-3">
        <h2 className="text-sm font-semibold">Exercise</h2>
        <fieldset disabled={playing} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Notes">
            <select
              className={selectClass}
              value={drill.noteValue}
              onChange={(e) => saveDrill({ noteValue: e.target.value as ScaleDrillNoteValue })}
            >
              {(Object.keys(NOTE_VALUES) as ScaleDrillNoteValue[]).map((v) => (
                <option key={v} value={v}>
                  {NOTE_VALUES[v].label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Direction">
            <select
              className={selectClass}
              value={drill.direction}
              onChange={(e) => saveDrill({ direction: e.target.value as ScaleDrillDirection })}
            >
              {(Object.keys(DIRECTIONS) as ScaleDrillDirection[]).map((d) => (
                <option key={d} value={d}>
                  {DIRECTIONS[d]}
                </option>
              ))}
            </select>
          </Field>
          <Segmented
            label="Octaves"
            value={drill.octaves}
            onChange={(octaves) => saveDrill({ octaves })}
            options={[
              { value: 1, label: '1', title: 'One octave' },
              { value: 2, label: '2', title: 'Two octaves' },
            ]}
          />
          <Field label="Count-in">
            <select
              className={selectClass}
              value={drill.countIn}
              onChange={(e) => saveDrill({ countIn: Number(e.target.value) })}
            >
              {COUNT_IN_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'None' : `${n} beats`}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Then" className="col-span-2">
            <select
              className={selectClass}
              value={drill.then}
              onChange={(e) => saveDrill({ then: e.target.value as ScaleDrillThen })}
            >
              {(Object.keys(THEN_OPTIONS) as ScaleDrillThen[]).map((t) => (
                <option key={t} value={t}>
                  {THEN_OPTIONS[t]}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>

        {drill.then !== 'stop' && (
          <ToggleRow
            label="Rest bar between passes"
            hint="One bar of rest before each new pass; the next start note blinks."
            checked={drill.restBar}
            disabled={playing}
            onChange={(restBar) => saveDrill({ restBar })}
          />
        )}
        <ToggleRow
          label="Metronome click"
          hint="The count-in always clicks."
          checked={drill.click}
          onChange={(click) => saveDrill({ click })}
        />
        <ToggleRow
          label="Show note names"
          hint="Names the notes of the scale."
          checked={fb.showNames}
          onChange={(showNames) => saveFb({ showNames })}
        />
      </div>
    </div>
  );
}

/** A stable one-item Set for the board's `active` prop. */
function useMemoSet(midi: number | null): ReadonlySet<number> | undefined {
  return useMemo(() => (midi === null ? undefined : new Set([midi])), [midi]);
}

function ToggleRow({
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
      className={[
        'flex items-center justify-between gap-3',
        disabled ? 'opacity-50' : 'cursor-pointer',
      ].join(' ')}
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
