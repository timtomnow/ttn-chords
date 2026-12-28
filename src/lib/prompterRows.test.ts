import { describe, expect, it } from 'vitest';
import { buildPrompterRows, cutColumn, litBeat, rowAt, sectionRows } from './prompterRows';
import { rowText } from './beatRow';
import { buildTimeline } from './timeline';
import type { ChordEvent, Section, Song, TimeSignature } from '@/types';

let n = 0;
function ev(chord: string, beat?: number, charIndex?: number): ChordEvent {
  return {
    id: `e${n++}`,
    chord,
    ...(beat !== undefined ? { beat: { n: beat * 4, d: 4 } } : {}),
    ...(charIndex !== undefined ? { charIndex } : {}),
  };
}
function sec(id: string, lines: [string, ChordEvent[]][]): Section {
  return { id, kind: 'verse', lines: lines.map(([lyric, events], i) => ({ id: `${id}l${i}`, lyric, events })) };
}
const FOUR: TimeSignature = { beats: 4, unit: 4 };
function song(sections: Section[]): Song {
  return {
    id: 'song',
    title: 'T',
    timeSignature: FOUR,
    difficulties: [{ id: 'd', level: 1, sections }],
    defaultDifficultyId: 'd',
  } as unknown as Song;
}
const rows = (s: Section[], barsPerRow: number | null) =>
  buildPrompterRows(buildTimeline(song(s), { tempo: 100, timeSignature: FOUR }, 'd'), {
    barsPerRow,
    display: (c) => c,
  });

const verse = () =>
  sec('v', [
    ['Amazing grace how sweet', [ev('G', 0, 0), ev('C', 4, 15)]],
    ['the sound that saved', [ev('G', 8, 0), ev('D', 12, 10)]],
  ]);

describe('buildPrompterRows — song lines', () => {
  it('gives one row per timed line with absolute spans and a label on the first', () => {
    const r = rows([verse()], null);
    expect(r.map((x) => [x.start, x.end])).toEqual([
      [0, 8],
      [8, 16],
    ]);
    expect(r[0].label).toBe('Verse');
    expect(r[1].label).toBeUndefined();
    expect(r[0].layout.lyric).toContain('Amazing grace');
  });

  it('repeats a part once per pass, labelling each pass', () => {
    const v = verse();
    const s = song([v]);
    s.difficulties[0].sections[0] = { ...v, repeat: 2 } as Section;
    const r = buildPrompterRows(buildTimeline(s, { tempo: 100, timeSignature: FOUR }, 'd'), {
      barsPerRow: null,
      display: (c) => c,
    });
    expect(r.map((x) => x.start)).toEqual([0, 8, 16, 24]);
    expect(r[0].label).toBe('Verse · 1/2');
    expect(r[2].label).toBe('Verse · 2/2');
  });
});

describe('buildPrompterRows — fixed bars per row', () => {
  it('cuts a part into equal rows regardless of line breaks', () => {
    const r = rows([verse()], 4);
    expect(r.map((x) => [x.start, x.end])).toEqual([[0, 16]]);
    expect(r[0].layout.lyric.replace(/\s+/g, ' ').trim()).toBe('Amazing grace how sweet the sound that saved');
    // every bar opens with a bar line: 4 bars + closing
    expect((rowText(r[0].layout).match(/\|/g) ?? []).length).toBe(5);
  });

  it('splits a lyric line at a word boundary without moving tagged syllables', () => {
    const r = rows([verse()], 1);
    expect(r.map((x) => [x.start, x.end])).toEqual([
      [0, 4],
      [4, 8],
      [8, 12],
      [12, 16],
    ]);
    expect(r[0].layout.lyric.trim()).toBe('Amazing grace');
    expect(r[1].layout.lyric.trim()).toBe('how sweet');
    expect(rowText(r[1].layout)).toMatch(/^\|C/);
  });
});

describe('sectionRows', () => {
  it('falls back to a bar per lyric line for an untimed part', () => {
    const s = sec('u', [
      ['one', [ev('G', undefined, 0)]],
      ['two', []],
    ]);
    const r = sectionRows(s, FOUR, 8, null);
    expect(r.map((x) => [x.start, x.end, x.line.lyric])).toEqual([
      [0, 4, 'one'],
      [4, 8, 'two'],
    ]);
  });
});

describe('cutColumn', () => {
  it('prefers the nearest word start inside the allowed range', () => {
    const line = { id: 'l', lyric: 'aaa bbb ccc', events: [ev('G', 0, 0), ev('C', 4, 8)] };
    expect(cutColumn(line, 4, 5)).toBe(4);
    expect(cutColumn(line, 4, 7)).toBe(8);
  });
});

describe('rowAt / litBeat', () => {
  it('finds the row holding a beat and the glyph lit on it', () => {
    const r = rows([verse()], null);
    expect(rowAt(r, 0)).toBe(0);
    expect(rowAt(r, 7.9)).toBe(0);
    expect(rowAt(r, 8)).toBe(1);
    expect(rowAt(r, 99)).toBe(1);
    expect(litBeat(r[0], 0)).toBe(0);
    expect(litBeat(r[0], 1.5)).toBe(1);
    expect(litBeat(r[1], 12.2)).toBe(12);
  });
});
