// Drills & Skills → Scales: the pure timing model behind the scale drill.
//
// A drill is: an optional count-in, then one or more PASSES of the scale. Each
// pass plays the scale (up, down, or up-and-down) in a chosen note value and is
// padded out to whole 4/4 bars by holding its last note. Between passes there
// can be a bar of rest, and the root can move (up a half step, round the circle
// of 4ths/5ths) so the drill walks through all 12 keys.
//
// Everything is in quarter-note BEATS from the first count-in click (beat 0 =
// the metronome's first tick), so the page can drive it straight off
// MetronomeEngine.getPositionBeats() / timeAtBeat(). All passes have the same
// length, so pass k is found by arithmetic — nothing is precomputed, and a
// "repeat until stopped" drill is just an infinite pass count.

import { SCALES } from './fretboard';
import type {
  FretboardScale,
  ScaleDrillDirection,
  ScaleDrillNoteValue,
  ScaleDrillSettings,
  ScaleDrillThen,
} from '@/types';

export const BEATS_PER_BAR = 4;

export const NOTE_VALUES: Record<ScaleDrillNoteValue, { label: string; beats: number }> = {
  whole: { label: 'Whole notes', beats: 4 },
  half: { label: 'Half notes', beats: 2 },
  quarter: { label: 'Quarter notes', beats: 1 },
  eighth: { label: 'Eighth notes', beats: 1 / 2 },
  triplet: { label: 'Eighth-note triplets', beats: 1 / 3 },
  sixteenth: { label: 'Sixteenth notes', beats: 1 / 4 },
};

export const DIRECTIONS: Record<ScaleDrillDirection, string> = {
  upDown: 'Up and down',
  up: 'Up only',
  down: 'Down only',
};

export const THEN_OPTIONS: Record<ScaleDrillThen, string> = {
  stop: 'Stop',
  repeat: 'Repeat until stopped',
  halfStep: 'Up a half step (12 keys)',
  fourths: 'Circle of 4ths (12 keys)',
  fifths: 'Circle of 5ths (12 keys)',
};

export const COUNT_IN_OPTIONS = [0, 4, 8];

export const DEFAULT_SCALE_DRILL: ScaleDrillSettings = {
  rootMidi: null,
  scale: 'major',
  noteValue: 'quarter',
  direction: 'upDown',
  octaves: 1,
  tempo: 80,
  countIn: 4,
  then: 'stop',
  restBar: true,
  click: true,
};

/** Root shift (semitones) of pass `k` relative to pass 0. */
export function rootShift(then: ScaleDrillThen, k: number): number {
  switch (then) {
    case 'halfStep':
      return k;
    case 'fourths':
      return (5 * k) % 12;
    case 'fifths':
      return (7 * k) % 12;
    default:
      return 0;
  }
}

/** How many passes a drill plays. */
export function passCount(then: ScaleDrillThen): number {
  if (then === 'stop') return 1;
  if (then === 'repeat') return Infinity;
  return 12;
}

/**
 * The notes of one pass, as MIDI numbers, starting from `start`. Up-and-down
 * goes to the top root and back without repeating it (C D E F G A B C B A G F E
 * D C); "down" starts on the top root and ends on `start`.
 */
export function scaleRun(
  start: number,
  scale: FretboardScale,
  octaves: number,
  direction: ScaleDrillDirection,
): number[] {
  const steps = SCALES[scale].steps;
  const up: number[] = [];
  for (let o = 0; o < octaves; o++) for (const s of steps) up.push(start + 12 * o + s);
  up.push(start + 12 * octaves);
  if (direction === 'up') return up;
  const down = [...up].reverse();
  if (direction === 'down') return down;
  return [...up, ...down.slice(1)];
}

/**
 * Place a pass that starts on `midi` and spans `span` semitones so it fits
 * within [min, max] if it can, moving it by octaves. Pass 0 keeps the exact note
 * the user picked when it fits; later passes (moved keys) drop back down an
 * octave once they'd run off the top of the neck.
 */
export function fitStart(midi: number, span: number, min: number, max: number): number {
  let m = midi;
  while (m + span > max && m - 12 >= min) m -= 12;
  while (m < min && m + 12 + span <= max) m += 12;
  return m;
}

export type DrillNote = {
  /** Absolute beat the note starts on. */
  beat: number;
  /** Length in beats (the last note of a pass is held to the bar line). */
  dur: number;
  midi: number;
  pass: number;
  /** Index within its pass. */
  index: number;
};

export type DrillPlan = {
  countIn: number;
  /** Beats of one pass (whole bars). */
  passBeats: number;
  /** Beats of rest after each pass but the last. */
  restBeats: number;
  passes: number;
  /** Start beat of pass k is countIn + k * stride. */
  stride: number;
  /** End of the drill (Infinity when it repeats until stopped). */
  total: number;
  /** Starting MIDI note of pass k. */
  startOf: (pass: number) => number;
  /** The notes of pass k (absolute beats). */
  notesOf: (pass: number) => DrillNote[];
};

export type DrillRange = { min: number; max: number };

export function planScaleDrill(
  cfg: Pick<
    ScaleDrillSettings,
    'scale' | 'noteValue' | 'direction' | 'octaves' | 'countIn' | 'then' | 'restBar'
  >,
  rootMidi: number,
  range: DrillRange,
): DrillPlan {
  const d = NOTE_VALUES[cfg.noteValue].beats;
  const span = 12 * cfg.octaves;
  const count = scaleRun(0, cfg.scale, cfg.octaves, cfg.direction).length;
  // Round to the nearest 1e-9 so triplets (15 × 1/3) don't spill into a bar.
  const raw = Math.round(count * d * 1e9) / 1e9;
  const passBeats = Math.max(1, Math.ceil(raw / BEATS_PER_BAR)) * BEATS_PER_BAR;
  const passes = passCount(cfg.then);
  const restBeats = passes > 1 && cfg.restBar ? BEATS_PER_BAR : 0;
  const stride = passBeats + restBeats;
  const countIn = Math.max(0, cfg.countIn);
  const total = passes === Infinity ? Infinity : countIn + passes * stride - restBeats;

  const startOf = (pass: number) =>
    fitStart(rootMidi + rootShift(cfg.then, pass), span, range.min, range.max);

  const cache = new Map<number, DrillNote[]>();
  const notesOf = (pass: number): DrillNote[] => {
    const hit = cache.get(pass);
    if (hit) return hit;
    const base = countIn + pass * stride;
    const run = scaleRun(startOf(pass), cfg.scale, cfg.octaves, cfg.direction);
    const notes = run.map((midi, index) => ({
      beat: base + index * d,
      dur: index === run.length - 1 ? passBeats - index * d : d,
      midi,
      pass,
      index,
    }));
    if (cache.size > 4) cache.clear();
    cache.set(pass, notes);
    return notes;
  };

  return { countIn, passBeats, restBeats, passes, stride, total, startOf, notesOf };
}

export type DrillPhase = 'countIn' | 'note' | 'rest' | 'done';

export type DrillState = {
  phase: DrillPhase;
  /** The pass being played — or, in count-in/rest, the pass about to start. */
  pass: number;
  /** The note sounding now (phase 'note'). */
  note: DrillNote | null;
  /** The note to get ready for (count-in and rest phases). */
  cue: DrillNote | null;
  /** 0-based beat within the current 4/4 bar. */
  beatInBar: number;
  /** Count-in beats left, counting down (4, 3, 2, 1), or 0. */
  countdown: number;
};

/** What's happening at a playback position (in beats). */
export function drillStateAt(plan: DrillPlan, pos: number): DrillState {
  const beatInBar = ((Math.floor(pos) % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
  const empty = { note: null, cue: null, beatInBar, countdown: 0 };
  if (pos >= plan.total) return { ...empty, phase: 'done', pass: plan.passes - 1 };
  if (pos < plan.countIn) {
    return {
      ...empty,
      phase: 'countIn',
      pass: 0,
      cue: plan.notesOf(0)[0],
      countdown: Math.ceil(plan.countIn - pos - 1e-9),
    };
  }
  const rel = pos - plan.countIn;
  const pass = Math.floor(rel / plan.stride);
  const within = rel - pass * plan.stride;
  if (within >= plan.passBeats) {
    return { ...empty, phase: 'rest', pass: pass + 1, cue: plan.notesOf(pass + 1)[0] };
  }
  const notes = plan.notesOf(pass);
  let note = notes[0];
  for (const n of notes) {
    if (n.beat <= pos + 1e-9) note = n;
    else break;
  }
  return { ...empty, phase: 'note', pass, note };
}

/** The lowest and highest notes on a neck section (open strings + frets). */
export function neckRange(strings: number[], frets: number[]): DrillRange {
  const lo = frets[0] ?? 0;
  const hi = frets[frets.length - 1] ?? 0;
  return { min: Math.min(...strings) + lo, max: Math.max(...strings) + hi };
}
