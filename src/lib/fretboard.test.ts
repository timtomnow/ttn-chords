import { describe, expect, it } from 'vitest';
import {
  degreeOf,
  fretMarker,
  getFretboardInstrument,
  highlightSteps,
  noteAtFret,
  toggleInterval,
  visibleFrets,
} from './fretboard';
import { mod12, noteName } from './music';

describe('instruments', () => {
  it('guitar 1st string runs E, F, F#/Gb, G …', () => {
    const high = getFretboardInstrument('guitar').strings.at(-1)!;
    expect([0, 1, 2, 3].map((f) => noteName(mod12(noteAtFret(high, f))))).toEqual([
      'E',
      'F',
      'F#',
      'G',
    ]);
  });

  it('ukulele is re-entrant GCEA, baritone DGBE, bass EADG', () => {
    const names = (id: Parameters<typeof getFretboardInstrument>[0]) =>
      getFretboardInstrument(id).strings.map((m) => noteName(mod12(m)));
    expect(names('ukulele')).toEqual(['G', 'C', 'E', 'A']);
    expect(getFretboardInstrument('ukulele').strings[0]).toBeGreaterThan(
      getFretboardInstrument('ukulele').strings[1],
    );
    expect(names('ukulele-low-g')).toEqual(['G', 'C', 'E', 'A']);
    expect(getFretboardInstrument('ukulele-low-g').strings[0]).toBe(
      getFretboardInstrument('ukulele').strings[0] - 12,
    );
    expect(names('baritone')).toEqual(['D', 'G', 'B', 'E']);
    expect(names('bass')).toEqual(['E', 'A', 'D', 'G']);
  });
});

describe('visibleFrets', () => {
  it('open position adds the open row', () => {
    expect(visibleFrets(0, 5)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it('higher positions show exactly count frets', () => {
    expect(visibleFrets(5, 5)).toEqual([5, 6, 7, 8, 9]);
  });
  it('never passes fret 24', () => {
    expect(visibleFrets(20, 12)).toEqual([20, 21, 22, 23, 24]);
  });
});

describe('fretMarker', () => {
  it('marks 3/5/7/9 single, 12/24 double, repeating past 12', () => {
    expect([0, 3, 4, 12, 15, 24].map(fretMarker)).toEqual([0, 1, 0, 2, 1, 2]);
  });
});

describe('highlighting', () => {
  const base = { scale: 'major' as const, chord: 'major' as const, intervals: [] as number[] };

  it('A minor chord highlights A, C, E', () => {
    const steps = highlightSteps({ ...base, show: 'chord', chord: 'minor' });
    const A = 9;
    const lit = [...Array(12).keys()].filter((pc) => degreeOf(pc, A, steps) !== null);
    expect(lit.map((pc) => noteName(pc))).toEqual(['C', 'E', 'A']);
    expect(degreeOf(9, A, steps)).toBe(0);
  });

  it('C major scale degrees', () => {
    const steps = highlightSteps({ ...base, show: 'scale' });
    expect(steps).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(degreeOf(1, 0, steps)).toBeNull();
  });

  it('pentatonics', () => {
    expect(highlightSteps({ ...base, show: 'scale', scale: 'minorPent' })).toEqual([0, 3, 5, 7, 10]);
    expect(highlightSteps({ ...base, show: 'scale', scale: 'majorPent' })).toEqual([0, 2, 4, 7, 9]);
  });

  it('interval mode is the root plus the chosen semitones', () => {
    expect(highlightSteps({ ...base, show: 'interval', intervals: [7, 4] })).toEqual([0, 4, 7]);
  });

  it('nothing is highlighted without a root', () => {
    expect(degreeOf(0, null, [0, 4, 7])).toBeNull();
  });

  it('toggleInterval adds/removes and ignores the root', () => {
    expect(toggleInterval([], 4)).toEqual([4]);
    expect(toggleInterval([4, 7], 4)).toEqual([7]);
    expect(toggleInterval([7], 0)).toEqual([7]);
  });
});
