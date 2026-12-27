import { describe, expect, it } from 'vitest';
import {
  firstLetter,
  insertInstrumental,
  layoutPart,
  lineTimes,
  partStart,
  removeInstrumental,
  setLineLength,
  setLineStart,
} from './lineTiming';
import { applyPattern } from './chordTagging';
import { layoutSectionBeats, rowText, sectionEnd } from './beatRow';
import { beatsToNumber } from './timeline';
import type { ChordEvent, Section } from '@/types';

const TS = { beats: 4, unit: 4 };

function sec(lyrics: string[]): Section {
  return { id: 's', kind: 'verse', lines: lyrics.map((lyric, i) => ({ id: `l${i}`, lyric, events: [] })) };
}
const starts = (s: Section) => lineTimes(s, TS).map((t) => t?.start ?? null);
const lengths = (s: Section) => lineTimes(s, TS).map((t) => t?.length ?? null);
const timed = (s: Section) =>
  s.lines.map((l) =>
    l.events
      .filter((e) => e.beat)
      .map((e: ChordEvent) => [e.chord, e.charIndex, beatsToNumber(e.beat!)] as const),
  );

const song = () => sec(['Amazing grace how sweet', 'the sound that saved', '', 'a wretch like me']);

describe('layoutPart', () => {
  it('lays every lyric line end to end on its first letter, skipping blank lines', () => {
    const s = layoutPart(song(), TS, 8);
    expect(starts(s)).toEqual([0, 8, null, 16]);
    expect(lengths(s)).toEqual([8, 8, null, 8]);
    expect(lineTimes(s, TS)[0]?.col).toBe(0);
  });

  it('writes an end marker so the last line keeps its full length', () => {
    const s = layoutPart(song(), TS, 8);
    // Without the marker the part would end at bar 5 (beat 20).
    expect(sectionEnd(s, TS)).toBe(24);
    expect(timed(s)[3]).toEqual([
      ['', 0, 16],
      ['', 'a wretch like me'.length, 23],
    ]);
  });

  it('needs no marker when the last line is one bar', () => {
    const s = layoutPart(song(), TS, 4);
    expect(timed(s)[3]).toEqual([['', 0, 8]]);
    expect(lengths(s)).toEqual([4, 4, null, 4]);
  });
});

describe('setLineLength', () => {
  it('moves every later line (and its chords) by the difference', () => {
    let s = layoutPart(song(), TS, 8);
    s = applyPattern(s, TS, 0, '| G | C |').section;
    s = setLineLength(s, TS, 0, 4);
    expect(starts(s)).toEqual([0, 4, null, 12]);
    // Line 1's chords moved back with it: G at its start (4), C a bar later.
    expect(timed(s)[1].filter(([c]) => c).map(([c, , b]) => [c, b])).toEqual([
      ['G', 4],
      ['C', 8],
    ]);
    expect(lengths(s)[3]).toBe(8);
  });

  it('lengthens the last line by moving the end marker', () => {
    let s = layoutPart(song(), TS, 8);
    s = setLineLength(s, TS, 3, 16);
    expect(lengths(s)[3]).toBe(16);
    expect(sectionEnd(s, TS)).toBe(32);
  });

  it('keeps a part that starts late (a lead-in) where it starts', () => {
    let s = layoutPart(song(), TS, 8);
    s = { ...s, lines: s.lines.map((l) => ({ ...l, events: l.events.map((e) => ({ ...e, beat: { n: beatsToNumber(e.beat!) + 4, d: 1 } })) })) };
    s = setLineLength(s, TS, 0, 4);
    expect(starts(s)).toEqual([4, 8, null, 16]);
  });
});

describe('setLineStart', () => {
  it('moves the downbeat onto another syllable without changing the beat', () => {
    let s = layoutPart(sec(['And I love you so', 'I always will']), TS, 8);
    s = setLineStart(s, TS, 0, 6, 8); // "love"
    expect(lineTimes(s, TS)[0]).toMatchObject({ start: 0, col: 6, length: 8 });
  });

  it('shows the words before the downbeat as a pickup, before the bar line', () => {
    let s = layoutPart(sec(['Hello there', 'and I love you']), TS, 4);
    s = setLineStart(s, TS, 1, 6, 4); // "love"
    const row = layoutSectionBeats(s, TS, (c) => c).get('l1')!;
    expect(rowText(row).indexOf('|')).toBeGreaterThanOrEqual(row.lyric.indexOf('love') - 1);
  });

  it('slots an untimed line in, pushing the lines after it along', () => {
    let s = layoutPart(sec(['one two', 'three four']), TS, 8);
    s = { ...s, lines: [s.lines[0], { id: 'new', lyric: 'inserted line', events: [] }, s.lines[1]] };
    s = setLineStart(s, TS, 1, 0, 4);
    expect(starts(s)).toEqual([0, 8, 12]);
  });

  it('ignores taps that are not on a letter', () => {
    const s = layoutPart(sec(['one two']), TS, 8);
    expect(setLineStart(s, TS, 0, 3, 8)).toBe(s);
  });
});

describe('instrumental lines', () => {
  it('inserts bars with no words and moves the rest of the part along', () => {
    let s = layoutPart(song(), TS, 8);
    s = insertInstrumental(s, TS, 1, 8);
    expect(s.lines[2].lyric).toBe('');
    expect(starts(s)).toEqual([0, 8, 16, null, 24]);
    expect(lineTimes(s, TS)[2]).toMatchObject({ instrumental: true, length: 8 });
    // A layout keeps an instrumental line's own length.
    s = layoutPart(s, TS, 4);
    expect(starts(s)).toEqual([0, 4, 8, null, 16]);
  });

  it('draws an instrumental line as bars of beat dots that a pattern can fill', () => {
    let s = insertInstrumental(layoutPart(sec(['one two']), TS, 4), TS, 0, 8);
    expect(rowText(layoutSectionBeats(s, TS, (c) => c).get(s.lines[1].id)!)).toMatch(/^\|•.*\|•.*\|$/);
    s = applyPattern(s, TS, 4, '| G | D |').section;
    expect(timed(s)[1].filter(([c]) => c).map(([c, , b]) => [c, b])).toEqual([
      ['G', 4],
      ['D', 8],
    ]);
  });

  it('removes one, closing the gap', () => {
    let s = insertInstrumental(layoutPart(song(), TS, 8), TS, 0, 4);
    s = removeInstrumental(s, TS, 1);
    expect(starts(s)).toEqual([0, 8, null, 16]);
    expect(removeInstrumental(s, TS, 0)).toBe(s); // a lyric line is never removed
  });
});

describe('helpers', () => {
  it('firstLetter skips leading punctuation', () => {
    expect(firstLetter('  (oh) yeah')).toBe(3);
    expect(firstLetter('')).toBe(0);
  });
  it('partStart is the first timed line', () => {
    expect(partStart(song(), TS)).toBeNull();
    expect(partStart(layoutPart(song(), TS, 8), TS)).toBe(0);
  });
});
