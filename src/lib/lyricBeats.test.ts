import { describe, expect, it } from 'vitest';
import { beatLabel, clearLyricBeats, nextCursor, placeLyricBeat, removeLyricBeat } from './lyricBeats';
import { beatsToNumber } from './timeline';
import type { ChordEvent, Section } from '@/types';

let n = 0;
function ev(chord: string, beat: number, charIndex?: number): ChordEvent {
  return { id: `e${n++}`, chord, beat: { n: beat * 4, d: 4 }, ...(charIndex !== undefined ? { charIndex } : {}) };
}
function sec(lines: [string, ChordEvent[]][]): Section {
  return { id: 's', kind: 'verse', lines: lines.map(([lyric, events], i) => ({ id: `l${i}`, lyric, events })) };
}
// "Amazing grace, how sweet": G@0 on A(0), C@4 on h(15).
const base = () => sec([['Amazing grace, how sweet', [ev('G', 0, 0), ev('C', 4, 15)]]]);
const anchors = (s: Section) =>
  s.lines.flatMap((l) => l.events.filter((e) => !e.chord).map((e) => [e.charIndex, beatsToNumber(e.beat!)]));

describe('placeLyricBeat', () => {
  it('first tap takes the step after the previous chord; later taps follow the cursor', () => {
    let s = base();
    const r1 = placeLyricBeat(s, 0, 4, null, 1);
    expect(r1).toMatchObject({ ok: true, beat: 1 });
    s = (r1 as { section: Section }).section;
    const r2 = placeLyricBeat(s, 0, 8, nextCursor(s, 1, 1), 1);
    expect(r2).toMatchObject({ ok: true, beat: 2 });
    expect(anchors((r2 as { section: Section }).section)).toEqual([[4, 1], [8, 2]]);
  });

  it('ignores a cursor that does not fit around the tapped syllable', () => {
    // Cursor is 3, but the tap is after C@4 → first step after C.
    const r = placeLyricBeat(base(), 0, 19, 3, 1);
    expect(r).toMatchObject({ ok: true, beat: 5 });
  });

  it('refuses syllables with chords, spaces, and when no beat is left', () => {
    expect(placeLyricBeat(base(), 0, 0, null, 1).ok).toBe(false);
    expect(placeLyricBeat(base(), 0, 7, null, 1).ok).toBe(false); // the space
    const tight = sec([['abc', [ev('G', 0, 0), ev('C', 1, 2)]]]);
    expect(placeLyricBeat(tight, 0, 1, null, 1).ok).toBe(false);
    expect(placeLyricBeat(tight, 0, 1, null, 0.5)).toMatchObject({ ok: true, beat: 0.5 });
  });

  it('a pickup before the first chord gets the step before it', () => {
    const s = sec([['And I love', [ev('G', 4, 6)]]]);
    expect(placeLyricBeat(s, 0, 0, null, 1)).toMatchObject({ ok: true, beat: 3 });
  });

  it('with nothing timed, starts at the cursor (or beat 0)', () => {
    const s = sec([['plain words here', []]]);
    expect(placeLyricBeat(s, 0, 0, null, 1)).toMatchObject({ ok: true, beat: 0 });
    expect(placeLyricBeat(s, 0, 0, 3, 1)).toMatchObject({ ok: true, beat: 3 });
  });

  it('works across lines (previous timed event can be on an earlier line)', () => {
    const s = sec([['one', [ev('G', 0, 0)]], ['two three', [ev('C', 4, 4)]]]);
    expect(placeLyricBeat(s, 1, 0, null, 1)).toMatchObject({ ok: true, beat: 1 });
  });
});

describe('cursor, removal, labels', () => {
  it('nextCursor skips beats a chord owns', () => {
    expect(nextCursor(base(), 3, 1)).toBe(5);
    expect(nextCursor(base(), 1, 1)).toBe(2);
  });
  it('remove/clear touch only lyric anchors', () => {
    const r = placeLyricBeat(base(), 0, 4, null, 1) as { section: Section; eventId: string };
    expect(anchors(removeLyricBeat(r.section, r.eventId))).toEqual([]);
    expect(clearLyricBeats(r.section).lines[0].events.map((e) => e.chord)).toEqual(['G', 'C']);
  });
  it('labels beats in bar/beat terms', () => {
    expect(beatLabel(0, 4, 1)).toBe('bar 1 · beat 1');
    expect(beatLabel(5.5, 4, 1)).toBe('bar 2 · beat 2½');
    expect(beatLabel(1.5, 3, 0.5)).toBe('bar 1 · beat 4');
  });
});
