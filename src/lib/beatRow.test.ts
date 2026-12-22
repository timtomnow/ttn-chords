import { describe, expect, it } from 'vitest';
import { layoutSectionBeats, rowText, type BeatLineLayout } from './beatRow';
import type { ChordEvent, Section, TimeSignature } from '@/types';

let n = 0;
/** An event: chord ('' = lyric anchor), beat in quarter notes, lyric column. */
function ev(chord: string, beat?: number, charIndex?: number): ChordEvent {
  return {
    id: `e${n++}`,
    chord,
    ...(beat !== undefined ? { beat: { n: beat * 4, d: 4 } } : {}),
    ...(charIndex !== undefined ? { charIndex } : {}),
  };
}
function sec(lines: [string, ChordEvent[]][]): Section {
  return { id: 's', kind: 'verse', lines: lines.map(([lyric, events], i) => ({ id: `l${i}`, lyric, events })) };
}
const FOUR: TimeSignature = { beats: 4, unit: 4 };
function layout(s: Section, ts = FOUR, display = (c: string) => c): (BeatLineLayout | null)[] {
  const m = layoutSectionBeats(s, ts, display);
  return s.lines.map((l) => m.get(l.id) ?? null);
}
/** Column of the nth occurrence of `text` in a string. */
const at = (str: string, text: string, nth = 0) => {
  let i = -1;
  for (let k = 0; k <= nth; k++) i = str.indexOf(text, i + 1);
  return i;
};

describe('layoutSectionBeats', () => {
  it('opens each bar with | and dots the quarter notes, chords replacing their dot', () => {
    const [a] = layout(sec([['', [ev('G', 0), ev('C', 4), ev('Am', 8), ev('D', 10)]]]));
    expect(rowText(a!)).toBe('|G • • • |C • • • |Am • D • |');
  });

  it('keeps each chord over its syllable and closes a finished bar', () => {
    const lyric = 'Amazing grace, how sweet the sound';
    const [a] = layout(sec([[lyric, [ev('G', 0, 0), ev('C', 4, 15), ev('G', 6, 25)]]]));
    const row = rowText(a!);
    // Lyric is unchanged apart from a 1-col lead for the opening bar line.
    expect(a!.lyric.trim()).toBe(lyric);
    expect(at(row, 'C')).toBe(at(a!.lyric, 'how'));
    expect(row[at(row, 'C') - 1]).toBe('|');
    expect(at(row, 'G', 1)).toBe(at(a!.lyric, 'the'));
    expect(row.trimEnd().endsWith('|')).toBe(true);
    // 3 interpolated dots in bar 1, 2 in bar 2 (beat 6 is a chord).
    expect(row.split('•').length - 1).toBe(5);
  });

  it('uses one dot per eighth in x/8 time', () => {
    const [a] = layout(sec([['', [ev('D', 0), ev('A', 3)]]]), { beats: 6, unit: 8 });
    expect(rowText(a!)).toBe('|D • • • • • |A • • • • • |');
  });

  it('places off-beat chords between the dots', () => {
    const [a] = layout(sec([['', [ev('D', 0.5), ev('G', 1.5)]]]));
    expect(rowText(a!).replace(/\s+/g, ' ')).toBe('|• D • G • • |');
  });

  it('parks untagged pickup beats to the left of the pickup words', () => {
    const [a] = layout(sec([['And I love you so', [ev('G', 4, 6)]]]));
    const row = rowText(a!);
    expect(row.lastIndexOf('•', at(row, 'G'))).toBeLessThan(at(a!.lyric, 'And'));
    expect(at(row, 'G')).toBe(at(a!.lyric, 'love'));
  });

  it('puts a dot exactly over a lyric anchor', () => {
    const [a] = layout(sec([['And I love you so', [ev('', 3, 0), ev('G', 4, 6), ev('', 5, 11)]]]));
    const row = rowText(a!);
    expect(row[at(a!.lyric, 'And')]).toBe('•');
    expect(row[at(a!.lyric, 'you')]).toBe('•');
    expect(a!.lyricCols[at(a!.lyric, 'you')]).toBe(11);
  });

  it('pads the lyric (hyphen inside a word) when chords cannot fit', () => {
    const [a] = layout(sec([['hi', [ev('Cmaj7', 0, 0), ev('F#m7b5', 1, 1)]]]));
    expect(a!.lyric).toMatch(/^ h-+i$/);
    expect(at(rowText(a!), 'F#m7b5')).toBe(a!.lyric.indexOf('i'));
    expect(a!.lyricCols.filter((c) => c !== null)).toEqual([0, 1]);
  });

  it('shows transposed symbols but reports the stored chord', () => {
    const [a] = layout(sec([['', [ev('G', 0)]]]), FOUR, () => 'A');
    expect(a!.row.find((s) => s.kind === 'chord')).toMatchObject({ text: 'A', chord: 'G' });
  });

  it('splits the section between lines and leaves untimed lines plain', () => {
    const [a, b, c] = layout(
      sec([
        ['one two three', [ev('G', 0, 0), ev('C', 2, 8)]],
        ['no chords here', []],
        ['four five', [ev('D', 4, 0)]],
      ]),
    );
    // Line 1 spans beats 0–4 (to line 3's first chord) and closes the bar.
    expect(rowText(a!).trimEnd().endsWith('|')).toBe(true);
    expect(b).toBeNull();
    expect(rowText(c!).startsWith('|D')).toBe(true);
  });
});
