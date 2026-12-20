import { describe, expect, it } from 'vitest';
import { TRIAD, voiceChord, voicingPcs, windowFor } from './fretboardVoicing';
import {
  COMMON_PROGRESSIONS,
  DEFAULT_PROGRESSION_QUIZ,
  chordSymbol,
  commonPool,
  gradeAnswer,
  makeProgressionQuiz,
  quizChords,
  quizKeys,
  quizProblem,
  randomProgression,
  toggleNumeral,
} from './progressionQuiz';
import { FRETBOARD_INSTRUMENTS } from './fretboard';
import type { ProgressionQuizSettings } from '@/types';

/** Deterministic pseudo-random sequence. */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const cfg = (patch: Partial<ProgressionQuizSettings> = {}): ProgressionQuizSettings => ({
  ...DEFAULT_PROGRESSION_QUIZ,
  ...patch,
});

describe('voiceChord', () => {
  it('voices every major/minor triad on every instrument, near the nut', () => {
    for (const { id, strings } of FRETBOARD_INSTRUMENTS) {
      for (let pc = 0; pc < 12; pc++) {
        for (const q of ['major', 'minor'] as const) {
          const v = voiceChord(id, pc, q);
          expect(v, `${id} ${pc} ${q}`).not.toBeNull();
          const want = TRIAD[q].map((s) => (s + pc) % 12).sort((a, b) => a - b);
          expect(voicingPcs(v!), `${id} ${pc} ${q}`).toEqual(want);
          expect(v!.frets).toHaveLength(strings.length);
          const fretted = v!.frets.filter((f): f is number => f !== null && f > 0);
          expect(Math.max(0, ...fretted), `${id} ${pc} ${q}`).toBeLessThanOrEqual(9);
          // A hand can reach it: fretted notes within four frets.
          if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it('uses the familiar open shapes, and standard barres otherwise', () => {
    expect(voiceChord('guitar', 7, 'major')!.frets).toEqual([3, 2, 0, 0, 0, 3]); // G
    expect(voiceChord('guitar', 10, 'major')!.frets).toEqual([null, 1, 3, 3, 3, 1]); // Bb
    expect(voiceChord('guitar', 6, 'minor')!.frets).toEqual([2, 4, 4, 2, 2, 2]); // F#m
    expect(voiceChord('ukulele', 0, 'major')!.frets).toEqual([0, 0, 0, 3]); // C
    expect(voiceChord('ukulele', 3, 'major')!.frets).toEqual([3, 3, 3, 1]); // Eb
    expect(voiceChord('ukulele', 6, 'minor')!.frets).toEqual([2, 1, 2, 0]); // F#m
    expect(voiceChord('ukulele-low-g', 7, 'major')!.frets).toEqual([0, 2, 3, 2]); // G
    expect(voiceChord('baritone', 0, 'major')!.frets).toEqual([2, 0, 1, 0]); // C
  });

  it('bass plays a root-position triad', () => {
    const v = voiceChord('bass', 0, 'major')!;
    expect(v.frets).toEqual([null, 3, 2, 0]);
    expect(Math.min(...v.notes) % 12).toBe(0);
  });

  it('low-G ukulele sounds its G string an octave below the standard ukulele', () => {
    const hi = voiceChord('ukulele', 0, 'major')!.notes;
    const lo = voiceChord('ukulele-low-g', 0, 'major')!.notes;
    expect(lo[0]).toBe(hi[0] - 12);
  });
});

describe('windowFor', () => {
  it('stays at the nut when everything fits', () => {
    const vs = [voiceChord('guitar', 0, 'major')!, voiceChord('guitar', 7, 'major')!];
    expect(windowFor(vs, 5)).toBe(0);
  });
  it('moves up for barre chords, or gives up when they cannot share a window', () => {
    expect(windowFor([voiceChord('guitar', 3, 'major')!], 5)).toBe(6); // Eb at 6–8
    expect(windowFor([voiceChord('guitar', 3, 'major')!, voiceChord('guitar', 0, 'major')!], 5)).toBeNull();
  });
});

describe('numerals and keys', () => {
  it('names chords in a key', () => {
    expect(['I', 'ii', 'iii', 'IV', 'V', 'vi'].map((n) => chordSymbol(n as never, 7))).toEqual([
      'G',
      'Am',
      'Bm',
      'C',
      'D',
      'Em',
    ]);
    expect(chordSymbol('IV', 5)).toBe('Bb');
    expect(chordSymbol('iii', 2)).toBe('F#m');
  });

  it('always keeps I in the chord set', () => {
    expect(quizChords({ chords: ['V', 'IV'] })).toEqual(['I', 'IV', 'V']);
    expect(toggleNumeral(['IV'], 'I')).toEqual(['IV']);
    expect(toggleNumeral(['V'], 'ii')).toEqual(['ii', 'V']);
    expect(toggleNumeral(['ii', 'V'], 'ii')).toEqual(['V']);
  });

  it('picks keys by mode', () => {
    expect(quizKeys({ keyMode: 'fixed', fixedKey: 14 }, 'guitar')).toEqual([2]);
    expect(quizKeys({ keyMode: 'all', fixedKey: 0 }, 'guitar')).toHaveLength(12);
    expect(quizKeys({ keyMode: 'easy', fixedKey: 0 }, 'ukulele')).toContain(5);
  });
});

describe('progressions', () => {
  it('common pool respects chords, length and the I start', () => {
    const pool = commonPool({ chords: ['IV', 'V'], startOnTonic: true, commonLength: 0 });
    expect(pool.length).toBeGreaterThan(0);
    for (const p of pool) {
      expect(p[0]).toBe('I');
      expect(p.every((n) => ['I', 'IV', 'V'].includes(n))).toBe(true);
    }
    expect(commonPool({ chords: ['IV', 'V'], startOnTonic: false, commonLength: 3 }).every((p) => p.length === 3)).toBe(true);
    expect(commonPool({ chords: ['V', 'vi', 'IV'], startOnTonic: true, commonLength: 0 })).toContainEqual([
      'I',
      'V',
      'vi',
      'IV',
    ]);
  });

  it('every common progression uses known numerals', () => {
    for (const p of COMMON_PROGRESSIONS) expect(quizChords({ chords: p })).toEqual(expect.arrayContaining(p));
  });

  it('random progressions start on I, never repeat a chord back to back', () => {
    const rng = seeded(3);
    for (let i = 0; i < 50; i++) {
      const p = randomProgression({ chords: ['IV', 'V', 'vi'], length: 5, startOnTonic: true }, rng);
      expect(p).toHaveLength(5);
      expect(p[0]).toBe('I');
      for (let j = 1; j < p.length; j++) expect(p[j]).not.toBe(p[j - 1]);
    }
  });

  it('reports settings that cannot make a quiz', () => {
    expect(quizProblem(cfg())).toBeNull();
    expect(quizProblem(cfg({ source: 'random', chords: [] }))).not.toBeNull();
    expect(quizProblem(cfg({ source: 'common', chords: ['iii'], commonLength: 8 }))).not.toBeNull();
  });

  it('makes a full quiz with voicings, no progression twice in a row', () => {
    const quiz = makeProgressionQuiz(cfg({ questions: 20 }), 'guitar', seeded(7));
    expect(quiz).toHaveLength(20);
    for (let i = 0; i < quiz.length; i++) {
      expect(quiz[i].voicings).toHaveLength(quiz[i].progression.length);
      if (i > 0) expect(quiz[i].progression.join()).not.toBe(quiz[i - 1].progression.join());
    }
  });

  it('grades chord by chord', () => {
    expect(gradeAnswer(['I', 'V', 'vi', 'IV'], ['I', 'V', 'IV', null])).toEqual([true, true, false, false]);
  });
});
