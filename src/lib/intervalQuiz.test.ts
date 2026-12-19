import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INTERVAL_QUIZ,
  intervalLabel,
  intervalName,
  makeQuestion,
  makeQuiz,
  noteWithOctave,
  quizWindow,
  percent,
  quizIntervals,
  toggleQuizInterval,
  rootCandidates,
} from './intervalQuiz';

const GUITAR = [40, 45, 50, 55, 59, 64];
import { visibleFrets } from './fretboard';

/** Is this exact pitch on the frets of a window? */
const inWindow = (midi: number, start: number, count: number) =>
  GUITAR.some((s) => visibleFrets(start, count).some((f) => s + f === midi));

/** Deterministic pseudo-random sequence. */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

describe('labels', () => {
  it('names intervals in both directions', () => {
    expect(intervalLabel(3)).toBe('b3');
    expect(intervalLabel(-7)).toBe('5');
    expect(intervalLabel(12)).toBe('8');
    expect(intervalName(4)).toBe('Major 3rd above');
    expect(intervalName(-7)).toBe('Perfect 5th below');
    expect(intervalName(12)).toBe('Octave above');
    expect(intervalName(0)).toBe('Unison');
    expect(intervalName(15)).toBe('15 semitones above');
  });
  it('writes notes with octaves', () => {
    expect(noteWithOctave(60, true)).toBe('C4');
    expect(noteWithOctave(46, true)).toBe('Bb2');
    expect(noteWithOctave(46, false)).toBe('A#2');
  });
});

describe('quizIntervals', () => {
  it('signs, sorts and de-duplicates', () => {
    expect(quizIntervals({ above: [7, 4, 4], below: [5, 12] })).toEqual([4, 7, -5, -12]);
    expect(quizIntervals({ above: [0, 13], below: [] })).toEqual([]);
  });
});

describe('toggleQuizInterval', () => {
  it('handles the octave', () => {
    expect(toggleQuizInterval([4], 12)).toEqual([4, 12]);
    expect(toggleQuizInterval([4, 12], 12)).toEqual([4]);
    expect(toggleQuizInterval([4], 0)).toEqual([4]);
  });
});

describe('roots', () => {
  it('collects distinct pitches in a fret range', () => {
    const r = rootCandidates([40, 45], 0, 2);
    expect(r).toEqual([40, 41, 42, 45, 46, 47]);
    expect(rootCandidates([40], 3, 1)).toEqual([41, 42, 43]);
  });
});

describe('quizWindow', () => {
  const neck = { strings: GUITAR, fretCount: 5 };
  it('stays at the nut when both notes fit there', () => {
    expect(quizWindow(40, 47, neck)).toBe(0); // E2 → B2 (A string fret 2)
  });
  it('moves up the neck when it must', () => {
    // D3 (50) → D5 (74): D5 is at least fret 10, so the window can't be at the nut.
    const start = quizWindow(50, 74, neck)!;
    expect(start).toBeGreaterThan(0);
    expect(inWindow(50, start, 5) && inWindow(74, start, 5)).toBe(true);
  });
  it('respects the root fret range', () => {
    const start = quizWindow(52, 59, neck, [12, 12])!; // E3 only at low-E fret 12
    expect(start).toBeGreaterThanOrEqual(8);
    expect(inWindow(52, start, 5) && inWindow(59, start, 5)).toBe(true);
  });
  it('returns null when nothing fits', () => {
    expect(quizWindow(40, 88, neck)).toBeNull(); // E2 → E6: off the neck
  });
});

describe('makeQuestion', () => {
  const neck = { strings: GUITAR, fretCount: 5 };

  it('keeps root and answer in the question\'s window, root within the range', () => {
    const rng = seeded(7);
    const cfg = { ...DEFAULT_INTERVAL_QUIZ, above: [7, 12], below: [5], fretMin: 3, fretMax: 7 };
    const allowed = new Set(rootCandidates(GUITAR, 3, 7));
    for (let i = 0; i < 200; i++) {
      const q = makeQuestion(cfg, neck, rng)!;
      expect([7, 12, -5]).toContain(q.interval);
      expect(q.target).toBe(q.root + q.interval);
      expect(allowed.has(q.root)).toBe(true);
      expect(inWindow(q.root, q.start, 5)).toBe(true);
      expect(inWindow(q.target, q.start, 5)).toBe(true);
    }
  });

  it('uses a fixed root', () => {
    const cfg = { ...DEFAULT_INTERVAL_QUIZ, rootMode: 'fixed' as const, fixedRoot: 48 };
    const q = makeQuestion(cfg, neck, seeded(3))!;
    expect(q.root).toBe(48);
  });

  it('skips intervals that cannot fit above a high fixed root', () => {
    const cfg = {
      ...DEFAULT_INTERVAL_QUIZ,
      rootMode: 'fixed' as const,
      fixedRoot: 80, // Ab5: an octave above (92) is past fret 24
      above: [12, 2],
      below: [],
    };
    const rng = seeded(11);
    for (let i = 0; i < 30; i++) expect(makeQuestion(cfg, neck, rng)!.interval).toBe(2);
  });

  it('returns null with no intervals', () => {
    expect(makeQuestion({ ...DEFAULT_INTERVAL_QUIZ, above: [], below: [] }, neck)).toBeNull();
  });
});

describe('makeQuiz', () => {
  it('makes the requested number of questions without back-to-back repeats', () => {
    const neck = { strings: GUITAR, fretCount: 12 };
    const quiz = makeQuiz({ ...DEFAULT_INTERVAL_QUIZ, questions: 20 }, neck, seeded(5));
    expect(quiz).toHaveLength(20);
    for (let i = 1; i < quiz.length; i++) {
      const same = quiz[i].root === quiz[i - 1].root && quiz[i].interval === quiz[i - 1].interval;
      expect(same).toBe(false);
    }
  });
});

describe('percent', () => {
  it('rounds and handles an empty quiz', () => {
    expect(percent(7, 10)).toBe(70);
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBeNull();
  });
});
