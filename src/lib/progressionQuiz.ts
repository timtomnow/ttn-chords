// Drills & Skills → Chord progressions: the pure side of the ear-training quiz.
// Roman-numeral chords of a major key (I ii iii IV V vi), a list of well-known
// progressions, and question generation: a key plus a progression, each chord
// with a playable voicing for the chosen instrument (lib/fretboardVoicing).
// Randomness is injected so it's testable.

import { KEY_LABELS } from '@/lib/chords';
import { mod12, noteName, preferFlatsForKey } from '@/lib/music';
import { voiceChord, type ChordQuality, type Voicing } from '@/lib/fretboardVoicing';
import type { FretboardInstrument, Numeral, ProgressionQuizSettings } from '@/types';

export const PROGRESSION_QUESTION_COUNTS = [5, 10, 15, 20];
export const PROGRESSION_LENGTHS = [2, 3, 4, 5, 6, 8];
export const BEATS_PER_CHORD = [1, 2, 4];

/** The diatonic major-key triads the quiz uses, in scale order. */
export const NUMERALS: Numeral[] = ['I', 'ii', 'iii', 'IV', 'V', 'vi'];

/** Semitones above the key's tonic and chord quality of each numeral. */
export const NUMERAL_INFO: Record<Numeral, { step: number; quality: ChordQuality; name: string }> = {
  I: { step: 0, quality: 'major', name: 'One (major)' },
  ii: { step: 2, quality: 'minor', name: 'Two (minor)' },
  iii: { step: 4, quality: 'minor', name: 'Three (minor)' },
  IV: { step: 5, quality: 'major', name: 'Four (major)' },
  V: { step: 7, quality: 'major', name: 'Five (major)' },
  vi: { step: 9, quality: 'minor', name: 'Six (minor)' },
};

/** Well-known progressions, used in "Common" mode. */
export const COMMON_PROGRESSIONS: Numeral[][] = [
  ['I', 'V', 'I'],
  ['I', 'IV', 'I'],
  ['I', 'IV', 'V'],
  ['IV', 'V', 'I'],
  ['ii', 'V', 'I'],
  ['I', 'IV', 'V', 'I'],
  ['I', 'V', 'vi', 'IV'],
  ['I', 'vi', 'IV', 'V'],
  ['vi', 'IV', 'I', 'V'],
  ['I', 'IV', 'vi', 'V'],
  ['I', 'V', 'IV', 'V'],
  ['I', 'IV', 'I', 'V'],
  ['I', 'vi', 'ii', 'V'],
  ['I', 'ii', 'V', 'I'],
  ['I', 'IV', 'ii', 'V'],
  ['I', 'iii', 'IV', 'V'],
  ['I', 'V', 'vi', 'iii', 'IV', 'I', 'IV', 'V'],
];

/** Keys that keep every chord in friendly shapes on each instrument family. */
const EASY_KEYS: Record<FretboardInstrument, number[]> = {
  guitar: [0, 7, 2, 9, 4], // C G D A E
  baritone: [0, 7, 2, 9, 4],
  ukulele: [0, 7, 5, 2, 9], // C G F D A
  'ukulele-low-g': [0, 7, 5, 2, 9],
  bass: [0, 7, 2, 9, 4, 5],
};

export const DEFAULT_PROGRESSION_QUIZ: ProgressionQuizSettings = {
  questions: 10,
  source: 'common',
  length: 4,
  commonLength: 0,
  chords: ['I', 'IV', 'V', 'vi'],
  startOnTonic: true,
  beatsPerChord: 2,
  tempo: 90,
  keyMode: 'easy',
  fixedKey: 0,
  showShapes: 'reveal',
};

/** Key name for a tonic pitch class, e.g. 10 → "Bb". */
export function keyLabel(tonic: number): string {
  return KEY_LABELS[mod12(tonic)];
}

/** The chord symbol a numeral stands for in a key: ("vi", G) → "Em". */
export function chordSymbol(numeral: Numeral, tonic: number): string {
  const { step, quality } = NUMERAL_INFO[numeral];
  return noteName(tonic + step, preferFlatsForKey(keyLabel(tonic))) + (quality === 'minor' ? 'm' : '');
}

/** The chord set in use: the chosen numerals in scale order; I is always in. */
export function quizChords(cfg: Pick<ProgressionQuizSettings, 'chords'>): Numeral[] {
  return NUMERALS.filter((n) => n === 'I' || cfg.chords.includes(n));
}

export function toggleNumeral(list: Numeral[], n: Numeral): Numeral[] {
  if (n === 'I') return list;
  return list.includes(n) ? list.filter((x) => x !== n) : NUMERALS.filter((x) => x === n || list.includes(x));
}

/** Lengths the common list offers, for the "Chords" picker in Common mode. */
export const COMMON_LENGTHS = [...new Set(COMMON_PROGRESSIONS.map((p) => p.length))].sort(
  (a, b) => a - b,
);

/** The common progressions that only use the chosen chords, have the chosen
 *  length (0 = any) and start on I if that's asked for. */
export function commonPool(
  cfg: Pick<ProgressionQuizSettings, 'chords' | 'startOnTonic' | 'commonLength'>,
): Numeral[][] {
  const allowed = new Set(quizChords(cfg));
  return COMMON_PROGRESSIONS.filter(
    (p) =>
      p.every((n) => allowed.has(n)) &&
      (!cfg.startOnTonic || p[0] === 'I') &&
      (!cfg.commonLength || p.length === cfg.commonLength),
  );
}

/** The keys a quiz draws from. */
export function quizKeys(
  cfg: Pick<ProgressionQuizSettings, 'keyMode' | 'fixedKey'>,
  instrument: FretboardInstrument,
): number[] {
  if (cfg.keyMode === 'fixed') return [mod12(cfg.fixedKey)];
  if (cfg.keyMode === 'all') return Array.from({ length: 12 }, (_, i) => i);
  return EASY_KEYS[instrument] ?? EASY_KEYS.guitar;
}

/** Why the current settings can't make a quiz, or null when they can. */
export function quizProblem(cfg: ProgressionQuizSettings): string | null {
  if (cfg.source === 'common') {
    return commonPool(cfg).length
      ? null
      : 'No common progression fits these settings. Add chords, change the length, or switch to Random.';
  }
  return quizChords(cfg).length < 2 ? 'Choose at least one chord besides I.' : null;
}

export type ProgressionQuestion = {
  /** Tonic pitch class of the key. */
  tonic: number;
  progression: Numeral[];
  /** One voicing per chord of the progression. */
  voicings: Voicing[];
};

const pickFrom = <T,>(xs: T[], rng: () => number): T =>
  xs[Math.min(xs.length - 1, Math.floor(rng() * xs.length))];

/** A random progression: chosen chords, no chord twice in a row, starting on
 *  I when asked. */
export function randomProgression(
  cfg: Pick<ProgressionQuizSettings, 'chords' | 'length' | 'startOnTonic'>,
  rng: () => number = Math.random,
): Numeral[] {
  const chords = quizChords(cfg);
  const out: Numeral[] = [];
  for (let i = 0; i < Math.max(1, cfg.length); i++) {
    if (i === 0 && cfg.startOnTonic) {
      out.push('I');
      continue;
    }
    const prev = out[i - 1];
    const options = chords.filter((c) => c !== prev);
    out.push(pickFrom(options.length ? options : chords, rng));
  }
  return out;
}

/** Voice every chord of a progression in a key. */
export function voiceProgression(
  progression: Numeral[],
  tonic: number,
  instrument: FretboardInstrument,
): Voicing[] | null {
  const out: Voicing[] = [];
  for (const n of progression) {
    const { step, quality } = NUMERAL_INFO[n];
    const v = voiceChord(instrument, tonic + step, quality);
    if (!v) return null;
    out.push(v);
  }
  return out;
}

export function makeProgressionQuestion(
  cfg: ProgressionQuizSettings,
  instrument: FretboardInstrument,
  rng: () => number = Math.random,
): ProgressionQuestion | null {
  if (quizProblem(cfg)) return null;
  const progression =
    cfg.source === 'common' ? pickFrom(commonPool(cfg), rng) : randomProgression(cfg, rng);
  const tonic = pickFrom(quizKeys(cfg, instrument), rng);
  const voicings = voiceProgression(progression, tonic, instrument);
  return voicings ? { tonic, progression, voicings } : null;
}

/** A whole quiz; avoids the exact same progression twice in a row. */
export function makeProgressionQuiz(
  cfg: ProgressionQuizSettings,
  instrument: FretboardInstrument,
  rng: () => number = Math.random,
): ProgressionQuestion[] {
  const out: ProgressionQuestion[] = [];
  for (let i = 0; i < cfg.questions; i++) {
    let q = makeProgressionQuestion(cfg, instrument, rng);
    for (let tries = 0; q && i > 0 && tries < 8; tries++) {
      if (q.progression.join() !== out[i - 1].progression.join()) break;
      q = makeProgressionQuestion(cfg, instrument, rng);
    }
    if (!q) return [];
    out.push(q);
  }
  return out;
}

/** Per-chord right/wrong for an answer (null slots count as wrong). */
export function gradeAnswer(progression: Numeral[], answer: (Numeral | null)[]): boolean[] {
  return progression.map((n, i) => answer[i] === n);
}
