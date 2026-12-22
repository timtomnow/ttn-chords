import { describe, expect, it } from 'vitest';
import { applySingAlong, canResingLine, captureTaps, lyricWords, singTokens, type SingTap } from './singAlong';
import { beatsToNumber } from './timeline';
import type { ChordEvent, Section } from '@/types';

let n = 0;
function ev(chord: string, beat: number, charIndex?: number): ChordEvent {
  return { id: `e${n++}`, chord, beat: { n: beat * 4, d: 4 }, ...(charIndex !== undefined ? { charIndex } : {}) };
}
function sec(lines: [string, ChordEvent[]][], id = 's'): Section {
  return { id, kind: 'verse', lines: lines.map(([lyric, events], i) => ({ id: `${id}l${i}`, lyric, events })) };
}
const TS = { beats: 4, unit: 4 };
const tsOf = () => TS;
/** Lyric anchors of a section as [line, col, beat]. */
const anchors = (s: Section) =>
  s.lines.flatMap((l, li) => l.events.filter((e) => !e.chord).map((e) => [li, e.charIndex, beatsToNumber(e.beat!)]));
/** Tap every token at the given positions. */
const tapAll = (sections: Section[], scope: Parameters<typeof singTokens>[1], pos: number[]): SingTap[] =>
  singTokens(sections, scope).map((token, i) => ({ token, pos: pos[i] }));

describe('lyricWords', () => {
  it('splits on spaces and hyphens, anchoring each word at its first letter', () => {
    expect(lyricWords('hey-ey-ey-ey (oh) yeah')).toEqual([
      { col: 0, text: 'hey' },
      { col: 4, text: 'ey' },
      { col: 7, text: 'ey' },
      { col: 10, text: 'ey' },
      { col: 14, text: '(oh)' },
      { col: 18, text: 'yeah' },
    ]);
    expect(lyricWords('love — you …')).toEqual([
      { col: 0, text: 'love' },
      { col: 7, text: 'you' },
    ]);
  });
});

describe('singTokens', () => {
  it('walks the chosen parts in song order, or a single line', () => {
    const ss = [sec([['a b', []]], 'x'), sec([['c', []], ['d e', []]], 'y')];
    expect(singTokens(ss, { sectionIndices: [1, 0] }).map((t) => t.text)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(singTokens(ss, { sectionIndex: 1, lineIndex: 1 }).map((t) => t.text)).toEqual(['d', 'e']);
  });
});

describe('applySingAlong — parts', () => {
  it('snaps taps to eighths and starts the part on the bar of its first word', () => {
    const ss = [sec([['one two three four', []]])];
    // Taps a little early/late, starting in bar 2 of the take.
    const { sections, tagged } = applySingAlong(ss, tapAll(ss, { sectionIndices: [0] }, [4.1, 4.9, 6.05, 7.4]), tsOf, 'parts');
    expect(tagged).toBe(4);
    expect(anchors(sections[0])).toEqual([[0, 0, 0], [0, 4, 1], [0, 8, 2], [0, 14, 3.5]]);
  });

  it('keeps a pickup sung during the count-in in bar 1', () => {
    const ss = [sec([['And I love', []]])];
    const { sections } = applySingAlong(ss, tapAll(ss, { sectionIndices: [0] }, [-1, -0.5, 0]), tsOf, 'parts');
    expect(anchors(sections[0]).map((a) => a[2])).toEqual([3, 3.5, 4]);
  });

  it('shifts by whole bars to agree with chords already timed', () => {
    // Chord G is on "love" at beat 4 (after a pickup bar); the take puts love at 0.
    const ss = [sec([['love you', [ev('G', 4, 0)]]])];
    const { sections } = applySingAlong(ss, tapAll(ss, { sectionIndices: [0] }, [0, 1]), tsOf, 'parts');
    expect(anchors(sections[0]).map((a) => a[2])).toEqual([4, 5]);
    expect(sections[0].lines[0].events.find((e) => e.chord === 'G')).toBeDefined();
  });

  it('pins only words on the grid; fast words in between are passed over', () => {
    // Four sixteenth-note words from beat 1, then a word on beat 2.
    const ss = [sec([['quick little run of words', []]])];
    const { sections, tagged } = applySingAlong(ss, tapAll(ss, { sectionIndices: [0] }, [0, 0.25, 0.5, 0.75, 1]), tsOf, 'parts');
    expect(tagged).toBe(3);
    expect(anchors(sections[0])).toEqual([[0, 0, 0], [0, 13, 0.5], [0, 20, 1]]);
    // At 1/16 every one of them is pinned.
    expect(applySingAlong(ss, tapAll(ss, { sectionIndices: [0] }, [0, 0.25, 0.5, 0.75, 1]), tsOf, 'parts', 16).tagged).toBe(5);
  });

  it('two taps on one grid line: the closer keeps it; only tapped lines are replaced', () => {
    const ss = [sec([['a b', [ev('', 9, 0)]], ['keep me', [ev('', 12, 0)]]])];
    const taps = singTokens(ss, { sectionIndices: [0] })
      .slice(0, 2)
      .map((token, i) => ({ token, pos: [0.1, 0.02][i] }));
    const { sections } = applySingAlong(ss, taps, tsOf, 'parts');
    expect(anchors(sections[0])).toEqual([[0, 2, 0], [1, 0, 12]]);
  });
});

describe('captureTaps', () => {
  it('captures within 30% of a step, passes over the rest', () => {
    expect(captureTaps([0.1, 0.25, 0.62, 1.2], 8)).toEqual([
      { ref: 0, beat: 0 },
      { ref: 0.5, beat: undefined },
      { ref: 0.5, beat: 0.5 },
      { ref: 1, beat: undefined },
    ]);
  });
});

describe('applySingAlong — line', () => {
  it('keeps the line start and follows the sung spacing', () => {
    const ss = [sec([['first', [ev('', 0, 0)]], ['hey-ey you', [ev('', 8, 0), ev('', 9, 7)]]])];
    expect(canResingLine(ss[0], 1)).toBe(true);
    const { sections } = applySingAlong(ss, tapAll(ss, { sectionIndex: 0, lineIndex: 1 }, [20, 20.5, 22]), tsOf, 'line');
    expect(anchors(sections[0])).toEqual([[0, 0, 0], [1, 0, 8], [1, 4, 8.5], [1, 7, 10]]);
  });
});
