import { describe, expect, it } from 'vitest';
import { buildTimeline, DEFAULT_TEMPO, DEFAULT_TS } from './timeline';
import { buildRiffCues, nextRiff, riffAt, riffHits } from './riffCues';
import { newRiff, setNote } from './riff';
import type { Riff, Section, Song } from '@/types';

const defaults = { tempo: DEFAULT_TEMPO, timeSignature: DEFAULT_TS };
let k = 0;
const id = () => `id-${k++}`;

/** A one-bar riff: notes on beats 0 and 2. */
function oneBarRiff(): Riff {
  let r = newRiff('riff', { bars: [{ subdivision: 1 }] });
  r = setNote(r, 0, { n: 0, d: 1 }, 3, id);
  r = setNote(r, 0, { n: 2, d: 1 }, 5, id);
  return r;
}

function song(sections: Section[], riffs: Riff[]): Song {
  return {
    id: 's',
    title: 'T',
    tags: [],
    riffs,
    difficulties: [{ id: 'd', level: 3, sections }],
    order: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

function part(chordBeats: number[], riffAtBeat?: number, extra: Partial<Section> = {}): Section {
  return {
    id: id(),
    kind: 'verse',
    lines: [
      {
        id: id(),
        lyric: '',
        events: chordBeats.map((b) => ({ id: id(), chord: 'G', beat: { n: b, d: 1 } })),
      },
    ],
    riffs:
      riffAtBeat === undefined
        ? undefined
        : [{ id: id(), riffId: 'riff', beat: { n: riffAtBeat, d: 1 } }],
    ...extra,
  };
}

describe('timeline riffs', () => {
  it('places riffs per pass and stretches a part to fit one', () => {
    const tl = buildTimeline(
      song([part([0], 6, { repeat: 2 }), part([0])], [oneBarRiff()]),
      defaults,
    );
    // Chords only reach bar 1, but the riff (beats 6–10) needs 3 bars.
    expect(tl.sections[0].passBeats).toBe(12);
    expect(tl.riffs.map((r) => r.absBeat)).toEqual([6, 18]);
    expect(tl.sections[1].startBeat).toBe(24);
  });

  it('ignores placements of riffs the song does not have', () => {
    const tl = buildTimeline(song([part([0], 0)], []), defaults);
    expect(tl.riffs).toHaveLength(0);
    expect(tl.sections[0].passBeats).toBe(4);
  });
});

describe('riffHits', () => {
  const tl = buildTimeline(song([part([0], 4), part([0, 4])], [oneBarRiff()]), defaults);
  const cues = buildRiffCues(tl, 2);

  it('maps riff notes onto the transport after the count-in, transposed', () => {
    const map = { countIn: 4, from: 0, totalBeats: tl.totalBeats };
    const hits = riffHits(cues, map, 0, 100);
    expect(hits.map((h) => h.posBeat)).toEqual([8, 10]);
    expect(hits[0].sound.midi).toBe(40 + 3 + 2);
  });

  it('starts mid-riff with the remaining notes, and loops a part', () => {
    expect(riffHits(cues, { countIn: 0, from: 5, totalBeats: tl.totalBeats }, -1, 100).map((h) => h.posBeat)).toEqual([1]);
    const loop = { countIn: 0, from: 0, totalBeats: tl.totalBeats, loop: { startBeat: 0, lengthBeats: 8 } };
    expect(riffHits(cues, loop, -1, 16).map((h) => h.posBeat)).toEqual([4, 6, 12, 14]);
  });

  it('finds the riff playing now and the next one', () => {
    expect(riffAt(tl, 5)?.absBeat).toBe(4);
    expect(riffAt(tl, 8.5)).toBeNull();
    expect(nextRiff(tl, 1, 4)?.absBeat).toBe(4);
    expect(nextRiff(tl, 1, 2)).toBeNull();
  });
});
