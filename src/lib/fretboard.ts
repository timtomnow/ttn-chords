// Fretboard practice tool — the pure music side (no React, no audio). Which
// notes sit on which string/fret, which frets are on screen, and which pitch
// classes a root + scale / chord / interval set highlights. Pure + tested.

import { mod12, type PitchClass } from '@/lib/music';
import type {
  FretboardChord,
  FretboardInstrument,
  FretboardScale,
  FretboardSettings,
} from '@/types';

/** Highest fret the tool will show. */
export const MAX_FRET = 24;

export type FretboardInstrumentInfo = {
  id: FretboardInstrument;
  label: string;
  /** Open-string MIDI notes in physical order: thickest/top string first
   *  (guitar 6th string … 1st string). Re-entrant ukulele G is first
   *  (low-G ukulele: the same G an octave down). */
  strings: number[];
};

export const FRETBOARD_INSTRUMENTS: FretboardInstrumentInfo[] = [
  { id: 'guitar', label: 'Guitar (EADGBE)', strings: [40, 45, 50, 55, 59, 64] },
  { id: 'ukulele', label: 'Ukulele (GCEA)', strings: [67, 60, 64, 69] },
  { id: 'ukulele-low-g', label: 'Low G Ukulele (GCEA)', strings: [55, 60, 64, 69] },
  { id: 'baritone', label: 'Baritone ukulele (DGBE)', strings: [50, 55, 59, 64] },
  { id: 'bass', label: 'Bass (EADG)', strings: [28, 33, 38, 43] },
];

export function getFretboardInstrument(id: FretboardInstrument): FretboardInstrumentInfo {
  return FRETBOARD_INSTRUMENTS.find((i) => i.id === id) ?? FRETBOARD_INSTRUMENTS[0];
}

export const FRET_COUNT_OPTIONS = [5, 7, 12, 15];

export const DEFAULT_FRETBOARD: FretboardSettings = {
  instrument: 'guitar',
  hand: 'right',
  startFret: 0,
  fretCount: 12,
  preferFlats: true,
  orientation: 'portrait',
  showNames: true,
  root: null,
  show: 'scale',
  scale: 'major',
  chord: 'major',
  intervals: [],
};

/**
 * The frets on screen, nut end first. Starting at 0 shows the open strings
 * plus `count` frets; starting higher shows exactly `count` frets. Never past
 * MAX_FRET.
 */
export function visibleFrets(startFret: number, count: number): number[] {
  const start = Math.max(0, Math.min(MAX_FRET, Math.floor(startFret)));
  const n = start === 0 ? count + 1 : count;
  const frets: number[] = [];
  for (let f = start; f < start + n && f <= MAX_FRET; f++) frets.push(f);
  return frets;
}

/** MIDI note at a fret of an open string. */
export function noteAtFret(openMidi: number, fret: number): number {
  return openMidi + fret;
}

/** Fret markers (inlay dots) on a standard neck; 12 and 24 are doubles. */
export function fretMarker(fret: number): 0 | 1 | 2 {
  if (fret === 0) return 0;
  const f = ((fret - 1) % 12) + 1;
  if (f === 12) return 2;
  return [3, 5, 7, 9].includes(f) ? 1 : 0;
}

export const SCALES: Record<FretboardScale, { label: string; steps: number[] }> = {
  major: { label: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  majorPent: { label: 'Major pentatonic', steps: [0, 2, 4, 7, 9] },
  minorPent: { label: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
};

export const CHORDS: Record<FretboardChord, { label: string; steps: number[] }> = {
  major: { label: 'Major', steps: [0, 4, 7] },
  minor: { label: 'Minor', steps: [0, 3, 7] },
  '7': { label: '7', steps: [0, 4, 7, 10] },
  maj7: { label: 'maj7', steps: [0, 4, 7, 11] },
  sus4: { label: 'sus4', steps: [0, 5, 7] },
  sus2: { label: 'sus2', steps: [0, 2, 7] },
  dim: { label: 'dim', steps: [0, 3, 6] },
};

/** Scale-degree name for a semitone distance above the root, major-scale
 *  biased: "3" is the major third, "b3" the minor third. */
export const DEGREE_LABELS = ['R', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];

/** Interval chips: the major-scale degrees first, the altered ones second. */
export const MAJOR_DEGREES = [2, 4, 5, 7, 9, 11];
export const ALTERED_DEGREES = [1, 3, 6, 8, 10];

/** Semitones above the root that the current mode highlights (always incl. 0). */
export function highlightSteps(
  cfg: Pick<FretboardSettings, 'show' | 'scale' | 'chord' | 'intervals'>,
): number[] {
  let steps: number[];
  if (cfg.show === 'scale') steps = SCALES[cfg.scale]?.steps ?? [0];
  else if (cfg.show === 'chord') steps = CHORDS[cfg.chord]?.steps ?? [0];
  else steps = [0, ...cfg.intervals];
  return [...new Set(steps.map(mod12))].sort((a, b) => a - b);
}

/** Semitone distance of a pitch class above the root if it's highlighted,
 *  else null. */
export function degreeOf(
  pc: PitchClass,
  root: PitchClass | null,
  steps: number[],
): number | null {
  if (root === null) return null;
  const d = mod12(pc - root);
  return steps.includes(d) ? d : null;
}

/** Flip a semitone in/out of an interval selection (0 = root, never stored). */
export function toggleInterval(intervals: number[], semitone: number): number[] {
  const s = mod12(semitone);
  if (s === 0) return intervals;
  return intervals.includes(s)
    ? intervals.filter((i) => i !== s)
    : [...intervals, s].sort((a, b) => a - b);
}

/**
 * Highlight colour per semitone above the root. The root is a bold orange;
 * every other note shares one teal→blue→violet→pink family, so it reads as
 * "not the root", but each degree has its own shade. Neighbouring major-scale
 * degrees alternate darker/lighter so e.g. the 3rd and 4th never blur together.
 * Fixed per degree (not per mode) so "the 3rd" is always the same colour.
 */
const DEGREE_COLORS = [
  'hsl(24 95% 50%)', //  R  root — orange
  'hsl(205 60% 30%)', // b2
  'hsl(190 80% 36%)', //  2
  'hsl(240 55% 60%)', // b3
  'hsl(220 75% 52%)', //  3
  'hsl(255 55% 42%)', //  4
  'hsl(270 45% 30%)', // b5
  'hsl(285 55% 55%)', //  5
  'hsl(300 45% 32%)', // b6
  'hsl(315 60% 40%)', //  6
  'hsl(330 55% 34%)', // b7
  'hsl(340 70% 56%)', //  7
];

export function degreeColor(degree: number): string {
  return DEGREE_COLORS[mod12(degree)];
}
