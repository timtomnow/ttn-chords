import { describe, expect, it } from 'vitest';
import { BUILTIN_BASS, BUILTIN_GUITAR, BUILTIN_PIANO, BUILTIN_UKULELE, resolveChord } from './index';
import {
  COMMON_CHORD_NAMES,
  ROOT_NAMES,
  arrangeChords,
  chordFilterOf,
  enharmonicName,
  standardChordNames,
} from './catalog';
import { TYPE_INTERVALS, basicChord, guitarChord, ukuleleChord } from './voicings';
import { mod12 } from '@/lib/music';

const GUITAR = [4, 9, 2, 7, 11, 4]; // E A D G B E
const UKE = [7, 0, 4, 9]; // g C E A

/** Pitch classes a shape sounds on a tuning. */
const sounds = (frets: number[], tuning: number[]) =>
  new Set(frets.flatMap((f, i) => (f < 0 ? [] : [mod12(tuning[i] + f)])));

function check(name: string, frets: number[], tuning: number[], mayDropFifth: boolean) {
  const c = basicChord(name)!;
  const tones = TYPE_INTERVALS[c.type].map((i) => mod12(c.rootPc + i));
  const heard = sounds(frets, tuning);
  // Never a wrong note…
  for (const pc of heard) expect(tones, `${name} ${frets}`).toContain(pc);
  // …and every chord tone (a four-note chord on ukulele may lose its 5th).
  const need = mayDropFifth && tones.length === 4 ? tones.filter((t) => t !== mod12(c.rootPc + 7)) : tones;
  for (const t of need) expect(heard.has(t), `${name} ${frets} missing ${t}`).toBe(true);
  // Playable: fretted notes within four frets.
  const fretted = frets.filter((f) => f > 0);
  if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted), `${name} ${frets}`).toBeLessThanOrEqual(3);
}

describe('basic chords in every key', () => {
  it('lists 84 chords for guitar, ukulele and piano, and 12 roots for bass', () => {
    expect(COMMON_CHORD_NAMES).toHaveLength(84);
    for (const id of [BUILTIN_GUITAR, BUILTIN_UKULELE, BUILTIN_PIANO]) {
      expect(standardChordNames(id)).toHaveLength(84);
      for (const n of standardChordNames(id)) expect(resolveChord(id, n), `${id} ${n}`).not.toBeNull();
    }
    expect(standardChordNames(BUILTIN_BASS)).toEqual(ROOT_NAMES);
  });

  it('every guitar shape sounds exactly the chord', () => {
    for (const n of [...COMMON_CHORD_NAMES, ...ROOT_NAMES.map((r) => r + 'm7')]) {
      check(n, guitarChord(n)!.frets, GUITAR, true); // e.g. the bundled C7 (x32310) has no 5th
    }
  });

  it('every ukulele shape sounds the chord on all four strings', () => {
    for (const n of [...COMMON_CHORD_NAMES, ...ROOT_NAMES.map((r) => r + 'm7')]) {
      const frets = ukuleleChord(n)!.frets;
      expect(frets.every((f) => f >= 0)).toBe(true);
      check(n, frets, UKE, true);
    }
  });

  it('finds the standard shapes', () => {
    expect(guitarChord('Bb')).toMatchObject({ frets: [-1, 1, 3, 3, 3, 1], barres: [{ fret: 1, fromString: 1, toString: 5 }] });
    expect(guitarChord('F#m')?.frets).toEqual([2, 4, 4, 2, 2, 2]);
    expect(guitarChord('Eb')).toMatchObject({ frets: [-1, 6, 8, 8, 8, 6], baseFret: 6 });
    expect(ukuleleChord('Bb')?.frets).toEqual([3, 2, 1, 1]);
    expect(ukuleleChord('Eb')?.frets).toEqual([0, 3, 3, 1]);
    expect(ukuleleChord('F#m')?.frets).toEqual([2, 1, 2, 0]);
  });

  it('treats sharps and flats as the same chord', () => {
    expect(resolveChord(BUILTIN_GUITAR, 'A#')).toMatchObject({ name: 'A#' });
    expect(guitarChord('A#')?.frets).toEqual(guitarChord('Bb')?.frets);
    expect(ukuleleChord('C#m7')?.frets).toEqual(ukuleleChord('Dbm7')?.frets);
    expect(enharmonicName('Bb')).toBe('A#');
    expect(enharmonicName('F#m')).toBe('Gbm');
    expect(enharmonicName('G')).toBeNull();
  });

  it('keeps the bundled open shapes and leaves other chord types alone', () => {
    expect(resolveChord(BUILTIN_GUITAR, 'C')).toMatchObject({ source: 'bundled' });
    expect(guitarChord('Caug')).toBeNull();
    expect(guitarChord('G/B')).toBeNull();
  });
});

describe('chord-type filter', () => {
  it('sorts names under the seven boxes, everything else under Other', () => {
    expect(['Bb', 'F#m', 'A7', 'Cmaj7', 'Bdim', 'Dsus4', 'Asus2', 'Am7', 'Caug', 'G/B'].map(chordFilterOf)).toEqual([
      'maj', 'm', '7', 'maj7', 'dim', 'sus4', 'sus2', 'other', 'other', 'other',
    ]);
    expect(arrangeChords(COMMON_CHORD_NAMES, (n) => n, { types: ['dim', 'sus2'] })).toHaveLength(24);
    expect(arrangeChords(COMMON_CHORD_NAMES, (n) => n, { types: [] })).toEqual([]);
  });
});
