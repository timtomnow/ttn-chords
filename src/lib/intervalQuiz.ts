// Drills & Skills → Interval training: the pure side of the ear-training quiz.
// Interval names/labels, and question generation: a root on the neck plus an
// interval above or below it, with the answer note (the "target") also
// playable. Randomness is injected so it's testable.
//
// Intervals are SIGNED semitones: +4 = a major 3rd above the root, -7 = a
// perfect 5th below. 12 = an octave.

import { DEGREE_LABELS, MAX_FRET, noteAtFret } from './fretboard';
import { noteName } from './music';
import type { IntervalQuizSettings } from '@/types';

export const QUESTION_COUNTS = [5, 10, 15, 20, 30];

/** Interval chip rows: the major-scale intervals + octave, then the in-betweens. */
export const QUIZ_MAIN_INTERVALS = [2, 4, 5, 7, 9, 11, 12];
export const QUIZ_ALTERED_INTERVALS = [1, 3, 6, 8, 10];

export const DEFAULT_INTERVAL_QUIZ: IntervalQuizSettings = {
  questions: 10,
  above: [4, 5, 7, 12],
  below: [],
  showRoot: true,
  answerMode: 'list',
  rootMode: 'random',
  fixedRoot: null,
  fretMin: 0,
  fretMax: 10,
};

const NAMES = [
  'Unison',
  'Minor 2nd',
  'Major 2nd',
  'Minor 3rd',
  'Major 3rd',
  'Perfect 4th',
  'Tritone',
  'Perfect 5th',
  'Minor 6th',
  'Major 6th',
  'Minor 7th',
  'Major 7th',
  'Octave',
];

/** Short chip label for 1–12 semitones: "b3", "5", "8" (octave). */
export function intervalLabel(semitones: number): string {
  const s = Math.abs(semitones);
  return s === 12 ? '8' : DEGREE_LABELS[s % 12];
}

/** "Major 3rd above", "Perfect 5th below", "Unison"; wider than an octave →
 *  "15 semitones above". */
export function intervalName(signed: number): string {
  const s = Math.abs(signed);
  if (s === 0) return 'Unison';
  const base = s <= 12 ? NAMES[s] : `${s} semitones`;
  return `${base} ${signed > 0 ? 'above' : 'below'}`;
}

/** Note name with octave, e.g. 48 → "C3" (MIDI 60 = C4). */
export function noteWithOctave(midi: number, preferFlats: boolean): string {
  return `${noteName(((midi % 12) + 12) % 12, preferFlats)}${Math.floor(midi / 12) - 1}`;
}

/** Add/remove a 1–12 semitone interval (12 = octave, unlike the Fretboard
 *  tool's pitch-class toggle). */
export function toggleQuizInterval(list: number[], semitones: number): number[] {
  if (semitones < 1 || semitones > 12) return list;
  return list.includes(semitones)
    ? list.filter((n) => n !== semitones)
    : [...list, semitones].sort((a, b) => a - b);
}

/** The quiz's signed interval list: above as +n, below as −n. */
export function quizIntervals(cfg: Pick<IntervalQuizSettings, 'above' | 'below'>): number[] {
  const up = [...new Set(cfg.above)].filter((n) => n >= 1 && n <= 12).sort((a, b) => a - b);
  const down = [...new Set(cfg.below)].filter((n) => n >= 1 && n <= 12).sort((a, b) => a - b);
  return [...up, ...down.map((n) => -n)];
}

export type QuizQuestion = {
  root: number;
  interval: number;
  /** root + interval — the note the player has to find. */
  target: number;
  /** First fret of the fretboard window for this question (0 = open strings),
   *  chosen so the root and the answer are both on screen. */
  start: number;
};

/** The instrument and how many frets the board shows at once. */
export type QuizNeck = { strings: number[]; fretCount: number };

/** Every (string, fret) where an exact pitch can be played, frets lo–hi. */
function positions(midi: number, strings: number[], lo = 0, hi = MAX_FRET): number[] {
  const out: number[] = [];
  for (const s of strings) {
    const f = midi - s;
    if (f >= lo && f <= hi) out.push(f);
  }
  return out;
}

/**
 * The fretboard window (its starting fret) that shows both the root and the
 * answer, or null if no window of `fretCount` frets can. A window starting at
 * 0 shows the open strings plus frets 1–fretCount; one starting at s ≥ 1 shows
 * s … s+fretCount−1 (as visibleFrets() lays them out). The root may be limited
 * to a fret range (random-root mode). Prefers the window nearest the nut, then
 * the tightest pair of positions.
 */
export function quizWindow(
  root: number,
  target: number,
  neck: QuizNeck,
  rootFrets: [number, number] = [0, MAX_FRET],
): number | null {
  const n = Math.max(1, neck.fretCount);
  let best: { start: number; span: number } | null = null;
  for (const rf of positions(root, neck.strings, rootFrets[0], rootFrets[1])) {
    for (const tf of positions(target, neck.strings)) {
      const lo = Math.min(rf, tf);
      const hi = Math.max(rf, tf);
      let start: number | null = null;
      if (hi <= n) start = 0;
      else if (lo >= 1 && hi - lo <= n - 1) start = Math.min(hi - n + 1, MAX_FRET - n + 1);
      if (start === null || start < 0 || start > lo) continue;
      const span = hi - lo;
      if (!best || start < best.start || (start === best.start && span < best.span)) {
        best = { start, span };
      }
    }
  }
  return best ? best.start : null;
}

/** Every distinct root pitch available in [fretMin, fretMax] on any string. */
export function rootCandidates(strings: number[], fretMin: number, fretMax: number): number[] {
  const lo = Math.min(fretMin, fretMax);
  const hi = Math.max(fretMin, fretMax);
  const out = new Set<number>();
  for (const s of strings) for (let f = lo; f <= hi; f++) out.add(noteAtFret(s, f));
  return [...out].sort((a, b) => a - b);
}

/**
 * One random question. The interval is picked first (so each one comes up
 * about equally often), then a root for which the root and the answer fit in
 * one fretboard window — the board moves to that window for the question.
 */
export function makeQuestion(
  cfg: Pick<IntervalQuizSettings, 'above' | 'below' | 'rootMode' | 'fixedRoot' | 'fretMin' | 'fretMax'>,
  neck: QuizNeck,
  rng: () => number = Math.random,
): QuizQuestion | null {
  const intervals = quizIntervals(cfg);
  if (!intervals.length) return null;
  const pick = <T,>(xs: T[]): T => xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))];

  const fixed = cfg.rootMode === 'fixed' && cfg.fixedRoot !== null;
  const range: [number, number] = fixed
    ? [0, MAX_FRET]
    : [Math.min(cfg.fretMin, cfg.fretMax), Math.max(cfg.fretMin, cfg.fretMax)];
  const roots = fixed ? [cfg.fixedRoot as number] : rootCandidates(neck.strings, range[0], range[1]);
  const windowOf = (root: number, iv: number) => quizWindow(root, root + iv, neck, range);

  // Only intervals that can be shown somewhere, so a fixed root near the top
  // of the neck doesn't produce unanswerable "above" questions.
  const usable = intervals.filter((iv) => roots.some((r) => windowOf(r, iv) !== null));
  if (!usable.length) return null;
  const interval = pick(usable);
  const root = pick(roots.filter((r) => windowOf(r, interval) !== null));
  return { root, interval, target: root + interval, start: windowOf(root, interval) ?? 0 };
}

/** A whole quiz; avoids asking the exact same question twice in a row. */
export function makeQuiz(
  cfg: IntervalQuizSettings,
  neck: QuizNeck,
  rng: () => number = Math.random,
): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  for (let i = 0; i < cfg.questions; i++) {
    let q = makeQuestion(cfg, neck, rng);
    for (let tries = 0; q && i > 0 && tries < 8; tries++) {
      const prev = out[i - 1];
      if (q.root !== prev.root || q.interval !== prev.interval) break;
      q = makeQuestion(cfg, neck, rng);
    }
    if (!q) return [];
    out.push(q);
  }
  return out;
}

/** "7 / 10" → 70. Empty quiz → null. */
export function percent(correct: number, answered: number): number | null {
  return answered ? Math.round((correct / answered) * 100) : null;
}
