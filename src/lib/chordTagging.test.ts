import { describe, expect, it } from 'vitest';
import {
  applyPattern,
  beatAnchor,
  chordAt,
  placeChord,
  reanchorBeat,
  removeChordAt,
  sectionSteps,
  usedChords,
} from './chordTagging';
import { beatsToNumber } from './timeline';
import type { ChordEvent, Section } from '@/types';

let n = 0;
function ev(chord: string, beat: number, charIndex?: number): ChordEvent {
  return { id: `e${n++}`, chord, beat: { n: beat * 4, d: 4 }, ...(charIndex !== undefined ? { charIndex } : {}) };
}
function sec(lines: [string, ChordEvent[]][]): Section {
  return { id: 's', kind: 'verse', lines: lines.map(([lyric, events], i) => ({ id: `l${i}`, lyric, events })) };
}
const TS = { beats: 4, unit: 4 };
/** Chords as [line, chord, charIndex, beat]. */
const chords = (s: Section) =>
  s.lines.flatMap((l, li) =>
    l.events.filter((e) => e.chord).map((e) => [li, e.chord, e.charIndex, beatsToNumber(e.beat!)]),
  );

// Two lyric-tagged lines, two bars each: line 0 beats 0–8, line 1 beats 8–16.
// "Amazing grace how sweet": A0 g8 h14 s18 ; "the sound that saved": t0 s4 t10 s15
const tagged = () =>
  sec([
    ['Amazing grace how sweet', [ev('', 0, 0), ev('', 2, 8), ev('', 4, 14), ev('', 6, 18)]],
    ['the sound that saved', [ev('', 8, 0), ev('', 10, 4), ev('', 12, 10), ev('', 15, 15)]],
  ]);

describe('placeChord', () => {
  it('takes the column of a lyric anchor on that beat, on the right line', () => {
    const { section } = placeChord(tagged(), TS, 10, 'D');
    expect(chords(section)).toEqual([[1, 'D', 4, 10]]);
  });

  it('estimates the column between anchors, snapped onto a letter', () => {
    const { section } = placeChord(tagged(), TS, 1, 'G');
    const [[, , col]] = chords(section);
    expect(col).toBeGreaterThan(0);
    expect(col).toBeLessThan(8);
    expect(section.lines[0].lyric[col as number]).not.toBe(' ');
  });

  it('replaces the chord on a beat, and removing it leaves the lyric anchor', () => {
    let s = placeChord(tagged(), TS, 4, 'C').section;
    s = placeChord(s, TS, 4, 'Am').section;
    expect(chordAt(s, 4)).toBe('Am');
    s = removeChordAt(s, 4);
    expect(chordAt(s, 4)).toBeUndefined();
    expect(s.lines[0].events.filter((e) => !e.chord)).toHaveLength(4);
  });

  it('skips beats no line covers', () => {
    expect(placeChord(sec([['untimed', []]]), TS, 0, 'G').placed).toBe(0);
  });
});

describe('applyPattern', () => {
  it('repeats a pattern from a beat to the end of the part', () => {
    const { section } = applyPattern(tagged(), TS, 0, '| G | D |');
    expect(chords(section).map(([li, c, , b]) => [li, c, b])).toEqual([
      [0, 'G', 0],
      [0, 'D', 4],
      [1, 'G', 8],
      [1, 'D', 12],
    ]);
  });

  it('fills from a later beat and replaces only chords in range', () => {
    let s = placeChord(tagged(), TS, 0, 'C').section;
    s = placeChord(s, TS, 12, 'F').section;
    s = applyPattern(s, TS, 8, '| Em D |').section;
    expect(chords(s).map(([, c, , b]) => [c, b])).toEqual([
      ['C', 0],
      ['Em', 8],
      ['D', 10],
      ['Em', 12],
      ['D', 14],
    ]);
  });
});

describe('helpers', () => {
  it('sectionSteps walks the beat grid to the end of the part', () => {
    expect(sectionSteps(tagged(), TS)).toEqual(Array.from({ length: 16 }, (_, i) => i));
  });
  it('usedChords lists chords in reading order, without timing dots', () => {
    const s = sec([['a b c', [ev('D', 2, 4), ev('G', 0, 0), ev('.', 1, 2)]]]);
    expect(usedChords([s])).toEqual(['G', 'D']);
  });
});

describe('re-anchoring a beat', () => {
  it('reports a chord’s letter and the range between its timed neighbours', () => {
    const s = placeChord(tagged(), TS, 2, 'G').section; // on "grace" (col 8)
    // Neighbours on line 0: col 0 (beat 0) and col 14 (beat 4).
    expect(beatAnchor(s, TS, 0, 2)).toEqual({ col: 8, tied: true, lo: 1, hi: 13 });
  });

  it('moves a chord (and the anchor under it) to another letter, keeping its beat', () => {
    const s = reanchorBeat(placeChord(tagged(), TS, 2, 'G').section, TS, 0, 2, 10);
    const onBeat = s.lines[0].events.filter((e) => beatsToNumber(e.beat!) === 2);
    expect(onBeat.map((e) => [e.chord, e.charIndex])).toEqual([
      ['', 10],
      ['G', 10],
    ]);
  });

  it('ties a bare beat dot to a letter as a lyric anchor', () => {
    // Beat 1 on line 0 is untied: estimated between "A"(0) and "g"(8).
    expect(beatAnchor(tagged(), TS, 0, 1)).toMatchObject({ tied: false, lo: 1, hi: 7 });
    const s = reanchorBeat(tagged(), TS, 0, 1, 2);
    expect(s.lines[0].events.find((e) => beatsToNumber(e.beat!) === 1)).toMatchObject({ chord: '', charIndex: 2 });
  });

  it('refuses a column past a neighbour or on a space', () => {
    const s = tagged();
    expect(reanchorBeat(s, TS, 0, 2, 15)).toBe(s); // past "how" (col 14, beat 4)
    expect(reanchorBeat(s, TS, 0, 2, 7)).toBe(s); // the space before "grace"
  });
});
