import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCALE_DRILL,
  drillStateAt,
  fitStart,
  neckRange,
  planScaleDrill,
  rootShift,
  scaleRun,
} from './scaleDrill';

const GUITAR_12 = { min: 40, max: 64 + 12 };
const base = { ...DEFAULT_SCALE_DRILL };

describe('scaleRun', () => {
  it('goes up and back down without repeating the top', () => {
    expect(scaleRun(48, 'major', 1, 'upDown')).toEqual([
      48, 50, 52, 53, 55, 57, 59, 60, 59, 57, 55, 53, 52, 50, 48,
    ]);
  });
  it('supports up only, down only and two octaves', () => {
    expect(scaleRun(57, 'minorPent', 1, 'up')).toEqual([57, 60, 62, 64, 67, 69]);
    expect(scaleRun(57, 'minorPent', 1, 'down')).toEqual([69, 67, 64, 62, 60, 57]);
    const two = scaleRun(48, 'major', 2, 'up');
    expect(two).toHaveLength(15);
    expect(two.at(-1)).toBe(72);
  });
});

describe('rootShift / fitStart', () => {
  it('walks the keys', () => {
    expect([0, 1, 2].map((k) => rootShift('halfStep', k))).toEqual([0, 1, 2]);
    expect([0, 1, 2, 3].map((k) => rootShift('fourths', k))).toEqual([0, 5, 10, 3]);
    expect([0, 1, 2].map((k) => rootShift('fifths', k))).toEqual([0, 7, 2]);
    expect(rootShift('repeat', 5)).toBe(0);
  });
  it('keeps a fitting start and drops one that runs off the neck', () => {
    expect(fitStart(48, 12, 40, 76)).toBe(48);
    expect(fitStart(70, 12, 40, 76)).toBe(58);
    expect(fitStart(30, 12, 40, 76)).toBe(42);
  });
});

describe('planScaleDrill', () => {
  it('pads a pass to whole bars by holding the last note', () => {
    const plan = planScaleDrill(base, 48, GUITAR_12);
    expect(plan.countIn).toBe(4);
    expect(plan.passBeats).toBe(16); // 15 quarter notes → 4 bars
    expect(plan.passes).toBe(1);
    expect(plan.total).toBe(20);
    const notes = plan.notesOf(0);
    expect(notes[0]).toMatchObject({ beat: 4, dur: 1, midi: 48 });
    expect(notes.at(-1)).toMatchObject({ beat: 18, dur: 2, midi: 48 });
  });

  it('handles triplets without spilling into an extra bar', () => {
    const plan = planScaleDrill({ ...base, noteValue: 'triplet', direction: 'up' }, 48, GUITAR_12);
    // 8 notes × 1/3 = 2.67 beats → 1 bar
    expect(plan.passBeats).toBe(4);
    const plan15 = planScaleDrill({ ...base, noteValue: 'triplet' }, 48, GUITAR_12);
    expect(plan15.passBeats).toBe(8); // exactly 5 beats → 2 bars
  });

  it('adds rest bars between moving passes, not after the last', () => {
    const plan = planScaleDrill({ ...base, then: 'halfStep' }, 48, GUITAR_12);
    expect(plan.passes).toBe(12);
    expect(plan.stride).toBe(20);
    expect(plan.total).toBe(4 + 12 * 20 - 4);
    expect(plan.startOf(1)).toBe(49);
    expect(plan.notesOf(1)[0].beat).toBe(24);
  });

  it('repeats forever', () => {
    const plan = planScaleDrill({ ...base, then: 'repeat', restBar: false }, 48, GUITAR_12);
    expect(plan.total).toBe(Infinity);
    expect(plan.stride).toBe(16);
    expect(plan.startOf(7)).toBe(48);
  });
});

describe('drillStateAt', () => {
  const plan = planScaleDrill({ ...base, then: 'halfStep' }, 48, GUITAR_12);

  it('counts in and cues the first note', () => {
    const s = drillStateAt(plan, 0.2);
    expect(s.phase).toBe('countIn');
    expect(s.countdown).toBe(4);
    expect(s.cue?.midi).toBe(48);
    expect(drillStateAt(plan, 3.5).countdown).toBe(1);
  });

  it('finds the sounding note', () => {
    const s = drillStateAt(plan, 6.5);
    expect(s.phase).toBe('note');
    expect(s.note?.midi).toBe(52);
    expect(s.beatInBar).toBe(2);
  });

  it('rests and cues the next key', () => {
    const s = drillStateAt(plan, 21);
    expect(s.phase).toBe('rest');
    expect(s.pass).toBe(1);
    expect(s.cue?.midi).toBe(49);
  });

  it('ends', () => {
    expect(drillStateAt(plan, plan.total).phase).toBe('done');
  });
});

describe('neckRange', () => {
  it('spans the visible frets', () => {
    expect(neckRange([40, 45, 50, 55, 59, 64], [0, 1, 2, 3, 4, 5])).toEqual({ min: 40, max: 69 });
    expect(neckRange([67, 60, 64, 69], [5, 6, 7])).toEqual({ min: 65, max: 76 });
  });
});
