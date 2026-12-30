// Plays a riff in time: the shared MetronomeEngine is the clock (and the click,
// always on for the count-in), the riff's notes are queued slightly ahead on
// the SAME AudioContext via FretboardSynth.playAt() so they land exactly on
// the beat, and the view (current step, lit notes, countdown) is read off the
// engine's position each animation frame — re-rendering only when it changes.
// Used by the riff editor's preview and the Riffs practice page.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMetronome } from '@/components/tools/useMetronome';
import { FretboardSynth } from '@/lib/fretboardAudio';
import { soundTone } from './songPlayback';
import {
  passStart,
  practicePlan,
  practiceStateAt,
  regionSounds,
  riffSounds,
  riffSteps,
  soundingAt,
  stepIndexIn,
  type RiffPracticePlan,
  type RiffSound,
} from '@/lib/riff';
import type { MetronomeSound, Riff } from '@/types';

export type RiffPlayerView = {
  phase: 'countIn' | 'play' | 'rest';
  countdown: number;
  pass: number;
  step: number;
  /** Ids of the notes sounding now. */
  lit: string[];
  /** Exact positions sounding now, `${string}:${fret}`, for the fretboard. */
  positions: string[];
  /** Count-in / rest bar: the step playing (re)starts on, and the notes to
   *  play first — so the tab can scroll back there and show them early. */
  cueStep: number;
  upcoming: string[];
  /** The same first notes as fretboard positions (dead notes left out). */
  upcomingPositions: string[];
};

const same = (a: RiffPlayerView | null, b: RiffPlayerView | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.phase === b.phase &&
    a.countdown === b.countdown &&
    a.pass === b.pass &&
    a.step === b.step &&
    a.cueStep === b.cueStep &&
    a.lit.join() === b.lit.join());

export type RiffPlayerOptions = {
  riff: Riff;
  /** Quarter-note BPM actually played (riff tempo × speed). */
  tempo: number;
  countInBars: number;
  loop: boolean;
  /** Bars to practise (0-based, inclusive); default the whole riff. */
  fromBar?: number;
  toBar?: number;
  /** When looping, a bar of rest between repeats. */
  restBar?: boolean;
  click: boolean;
  sound: boolean;
  clickSound?: MetronomeSound;
  volume?: number;
};

export function useRiffPlayer(opts: RiffPlayerOptions) {
  const { riff, tempo, countInBars, loop, click, sound } = opts;
  const [view, setView] = useState<RiffPlayerView | null>(null);
  const [inCountIn, setInCountIn] = useState(false);

  const metro = useMetronome({
    tempo,
    beatsPerMeasure: riff.timeSignature.beats,
    subdivision: 1,
    soundEnabled: click || inCountIn,
    sound: opts.clickSound ?? 'click',
    accentDownbeat: true,
    volume: opts.volume ?? 0.8,
  });

  // Frozen at start so edits mid-play can't shift notes under the playhead.
  const planRef = useRef<{ plan: RiffPracticePlan; sounds: RiffSound[]; riff: Riff } | null>(null);
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const { playing, getContext, getPosition, timeAtBeat, stop: stopMetro } = metro;

  useEffect(() => {
    const frozen = planRef.current;
    const ctx = getContext();
    if (!playing || !frozen || !ctx) return;
    const { plan, sounds } = frozen;
    const steps = riffSteps(frozen.riff);
    const synth = new FretboardSynth(ctx);
    // What to get ready for before the first beat (and each rest bar).
    const cueStep = stepIndexIn(steps, plan.start);
    const firstAt = sounds.length ? sounds[0].start : null;
    const first = firstAt === null ? [] : sounds.filter((s) => Math.abs(s.start - firstAt) < 1e-6);
    const upcoming = [...new Set(first.map((s) => s.noteId))];
    const upcomingPositions = [...new Set(first.filter((s) => !s.dead).map((s) => `${s.string}:${s.fret}`))];
    let pass = 0;
    let idx = 0;

    const schedule = () => {
      const horizon = ctx.currentTime + 0.2;
      while (sounds.length) {
        if (!plan.loop && pass >= 1) break;
        const s = sounds[idx];
        const t = timeAtBeat(passStart(plan, pass) + s.start - plan.start);
        if (t > horizon) break;
        if (soundRef.current) {
          const spb = 60 / tempoRef.current;
          synth.playAt(s.midi, t, s.dur * spb, s.level, soundTone(s));
        }
        idx += 1;
        if (idx >= sounds.length) {
          idx = 0;
          pass += 1;
        }
      }
    };
    schedule();
    const timer = setInterval(schedule, 25);

    let raf = 0;
    let last: RiffPlayerView | null = null;
    const frame = () => {
      const pos = getPosition();
      const st = practiceStateAt(plan, pos);
      if (st.phase === 'done') {
        stopMetro();
        setView(null);
        setInCountIn(false);
        return;
      }
      let next: RiffPlayerView;
      if (st.phase === 'countIn') {
        next = { phase: 'countIn', countdown: st.countdown, pass: 0, step: -1, lit: [], positions: [], cueStep, upcoming, upcomingPositions };
      } else if (st.phase === 'rest') {
        next = { phase: 'rest', countdown: st.countdown, pass: st.pass, step: -1, lit: [], positions: [], cueStep, upcoming, upcomingPositions };
      } else {
        const on = soundingAt(sounds, st.beat).filter((s) => !s.dead);
        next = {
          phase: 'play',
          countdown: 0,
          pass: st.pass,
          step: stepIndexIn(steps, st.beat),
          lit: on.map((s) => s.noteId),
          positions: on.map((s) => `${s.string}:${s.fret}`),
          cueStep: -1,
          upcoming: [],
          upcomingPositions: [],
        };
      }
      if (!same(last, next)) {
        last = next;
        setView(next);
      }
      // The count-in (and a rest bar) always click, so you can find the beat.
      setInCountIn(pos < plan.countIn - 0.75 || practiceStateAt(plan, pos + 0.75).phase === 'rest');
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

  const start = () => {
    const plan = practicePlan(riff, {
      countInBars,
      loop,
      fromBar: opts.fromBar,
      toBar: opts.toBar,
      restBar: opts.restBar,
    });
    planRef.current = { plan, sounds: regionSounds(riffSounds(riff), plan), riff };
    setInCountIn(plan.countIn > 0);
    setView(null);
    metro.start();
  };
  const stop = () => {
    metro.stop();
    setView(null);
    setInCountIn(false);
  };

  const lit = useMemo(() => new Set(view?.lit ?? []), [view?.lit]);
  const positions = useMemo(() => new Set(view?.positions ?? []), [view?.positions]);
  const upcoming = useMemo(() => new Set(view?.upcoming ?? []), [view?.upcoming]);
  const upcomingPositions = useMemo(() => new Set(view?.upcomingPositions ?? []), [view?.upcomingPositions]);

  return { playing, start, stop, view, lit, positions, upcoming, upcomingPositions, pulse: metro.pulse };
}
