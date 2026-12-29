// Drills & Skills → Riffs → Practise. The riff shown two ways at once, both
// following the playback: as TAB (the current step highlighted, notes lit as
// they sound) and on the FRETBOARD (the exact string + fret of each note lit as
// if pressed). A metronome counts in; the riff plays at a chosen speed, once or
// looping, with or without its own notes (play along to just the click).

import { useMemo, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Pencil, Play, Square } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { TabView } from '@/components/riffs/TabView';
import { RiffFretboard, riffFretWindow } from '@/components/riffs/RiffFretboard';
import { useRiffPlayer } from '@/components/riffs/useRiffPlayer';
import { Field, Segmented, selectClass } from '@/components/tools/FretboardSetup';
import { BackToTools } from './DrillsHome';
import { saveSettings, useRiff, useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD, FRET_COUNT_OPTIONS, getFretboardInstrument, visibleFrets } from '@/lib/fretboard';
import { DEFAULT_METRONOME, clampTempo } from '@/lib/metronome';
import { DEFAULT_RIFF_PRACTICE, DEFAULT_RIFF_TEMPO, fretRange } from '@/lib/riff';
import type { Riff, RiffPracticeSettings } from '@/types';

const SPEEDS = [50, 60, 70, 80, 90, 100, 110, 125];

export function RiffPracticePage() {
  const { id } = useParams();
  const riff = useRiff(id);
  if (riff === undefined) return <p className="text-sm text-ink-500">Loading…</p>;
  if (riff === null) {
    return (
      <div className="mx-auto max-w-3xl">
        <BackToTools to=".." label="Riffs" />
        <p className="text-sm text-ink-500">That riff doesn’t exist (it may have been deleted).</p>
      </div>
    );
  }
  return <Practice riff={riff} />;
}

function Practice({ riff }: { riff: Riff }) {
  const navigate = useNavigate();
  const settings = useSettings();
  const prefs: RiffPracticeSettings = { ...DEFAULT_RIFF_PRACTICE, ...settings?.riffPractice };
  const fb = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const metroPrefs = { ...DEFAULT_METRONOME, ...settings?.metronome };
  const save = (patch: Partial<RiffPracticeSettings>) =>
    void saveSettings({ riffPractice: { ...prefs, ...patch } });

  const baseTempo = riff.tempo ?? DEFAULT_RIFF_TEMPO;
  const tempo = clampTempo(Math.round((baseTempo * prefs.speed) / 100));

  const player = useRiffPlayer({
    riff,
    tempo,
    countInBars: prefs.countInBars,
    loop: prefs.loop,
    click: prefs.click,
    sound: prefs.sound,
    clickSound: metroPrefs.sound,
    volume: metroPrefs.volume,
  });

  const range = useMemo(() => fretRange(riff), [riff]);
  const count = Math.max(fb.fretCount, range ? range.max - range.min + 2 : 0);
  const frets = useMemo(
    () => visibleFrets(riffFretWindow(range, count), Math.min(count, 24)),
    [range, count],
  );

  const view = player.view;
  const beat = player.playing ? player.pulse?.beat ?? null : null;
  const beatsPerBar = riff.timeSignature.beats;

  let status: ReactNode;
  if (!riff.notes.length) status = 'This riff has no notes yet — edit it to add some.';
  else if (!player.playing || !view) status = <>Ready at <b>{tempo} BPM</b>. Press Play to begin.</>;
  else if (view.phase === 'countIn')
    status = (
      <>
        <span className="mr-2 inline-block min-w-[1.5ch] text-2xl font-bold tabular-nums text-accent">
          {view.countdown}
        </span>
        Get ready…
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
      disabled={!player.playing && !riff.notes.length}
      onClick={player.playing ? player.stop : player.start}
      aria-label={player.playing ? 'Stop' : 'Play'}
      title={player.playing ? 'Stop' : 'Play'}
    >
      {player.playing ? <Square size={iconOnly ? 16 : 18} /> : <Play size={iconOnly ? 16 : 18} />}
      {!iconOnly && (player.playing ? 'Stop' : 'Play')}
    </button>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <BackToTools to=".." label="Riffs" />
        <PageHeader
          title={riff.name || 'Untitled riff'}
          subtitle={`${getFretboardInstrument(riff.instrument).label} · ${riff.bars.length} bar${riff.bars.length === 1 ? '' : 's'} · ${riff.timeSignature.beats}/${riff.timeSignature.unit}`}
          actions={
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                player.stop();
                navigate('edit', { relative: 'path' });
              }}
            >
              <Pencil size={15} /> Edit
            </button>
          }
        />
      </div>

      {/* Status + beat lights */}
      <div className="flex min-h-[2.5rem] items-center justify-between gap-3 px-1">
        <p className="min-w-0 flex-1 text-sm" role="status">
          {status}
        </p>
        <div className="flex shrink-0 gap-1.5" aria-hidden>
          {Array.from({ length: beatsPerBar }, (_, b) => (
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

      <div className="card p-2">
        <TabView
          riff={riff}
          currentStep={view?.phase === 'play' ? view.step : null}
          lit={player.lit}
          follow
          preferFlats={fb.preferFlats}
        />
      </div>

      <RiffFretboard instrument={riff.instrument} frets={frets} activePositions={player.positions} />

      {/* Controls */}
      <div className="card space-y-3 p-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label={`Speed (${tempo} BPM)`}>
            <select
              className={selectClass}
              value={prefs.speed}
              onChange={(e) => save({ speed: Number(e.target.value) })}
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}%
                </option>
              ))}
            </select>
          </Field>
          <Field label="Count-in">
            <select
              className={selectClass}
              value={prefs.countInBars}
              disabled={player.playing}
              onChange={(e) => save({ countInBars: Number(e.target.value) })}
            >
              {[0, 1, 2].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'None' : n === 1 ? '1 bar' : `${n} bars`}
                </option>
              ))}
            </select>
          </Field>
          <Segmented
            label="Repeat"
            value={prefs.loop}
            onChange={(loop) => save({ loop })}
            options={[
              { value: false, label: 'Once', title: 'Play the riff once' },
              { value: true, label: 'Loop', title: 'Loop until stopped' },
            ]}
          />
          <Field label="Frets shown">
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
        <Toggle label="Play the riff" hint="Off: just the click, so you play the notes." checked={prefs.sound} onChange={(sound) => save({ sound })} />
        <Toggle label="Metronome click" hint="The count-in always clicks." checked={prefs.click} onChange={(click) => save({ click })} />
        <div className="flex justify-end">{playButton('h-11 min-w-[7.5rem] gap-2 text-base')}</div>
      </div>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3">
      <span className="text-sm">
        {label}
        {hint && <span className="block text-xs text-ink-500 dark:text-ink-400">{hint}</span>}
      </span>
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}
