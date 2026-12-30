import { describe, expect, it } from 'vitest';
import {
  addBeats,
  copyBars,
  MAX_RIFF_BARS,
  notesInBars,
  moveRiffToKey,
  nextKeyStep,
  normalizeKeyStep,
  transposeKey,
  fretText,
  linkSymbol,
  newRiff,
  noteEnd,
  noteMidi,
  normalizeRiff,
  practicePlan,
  practiceStateAt,
  regionSounds,
  riffLength,
  riffSounds,
  riffSteps,
  setBarCount,
  setInstrument,
  setNote,
  setSubdivision,
  setTimeSignature,
  shiftFrets,
  slideOutSemitones,
  soundingAt,
  stepIndexAt,
  updateNote,
} from './riff';
import type { Riff } from '@/types';

let counter = 0;
const id = () => `n${++counter}`;
const base = (): Riff => newRiff('r1');

describe('beats + steps', () => {
  it('adds rational beats exactly', () => {
    expect(addBeats({ n: 1, d: 3 }, { n: 1, d: 6 })).toEqual({ n: 1, d: 2 });
  });

  it('lays out a grid per bar with counting syllables', () => {
    const r = { ...base(), bars: [{ subdivision: 2 }, { subdivision: 4 }] };
    const steps = riffSteps(r);
    expect(steps).toHaveLength(8 + 16);
    expect(steps.slice(0, 4).map((s) => s.count)).toEqual(['1', '&', '2', '&']);
    expect(steps[8]).toMatchObject({ bar: 1, barStart: true, count: '1' });
    expect(steps.slice(8, 12).map((s) => s.count)).toEqual(['1', 'e', '&', 'a']);
    expect(steps[9].beat).toEqual({ n: 17, d: 4 });
  });

  it('handles triplets and compound time', () => {
    const tri = riffSteps({ ...base(), bars: [{ subdivision: 3 }] });
    expect(tri).toHaveLength(12);
    expect(tri[1].beat).toEqual({ n: 1, d: 3 });
    const six8 = { ...base(), timeSignature: { beats: 6, unit: 8 }, bars: [{ subdivision: 2 }] };
    expect(riffLength(six8)).toBe(3);
    expect(riffSteps(six8)).toHaveLength(6);
  });
});

describe('edits', () => {
  it('sets, replaces and stacks notes on a beat', () => {
    let r = setNote(base(), 0, { n: 0, d: 1 }, 3, id);
    r = setNote(r, 1, { n: 0, d: 1 }, 2, id); // double-stop
    r = setNote(r, 0, { n: 0, d: 1 }, 5, id); // replace
    expect(r.notes).toHaveLength(2);
    expect(r.notes.map((n) => [n.string, n.fret])).toEqual([
      [0, 5],
      [1, 2],
    ]);
  });

  it('keeps techniques when re-fretting and tidies cleared flags', () => {
    let r = setNote(base(), 2, { n: 1, d: 1 }, 7, id);
    const nid = r.notes[0].id;
    r = updateNote(r, nid, { bend: 2, vibrato: true });
    r = setNote(r, 2, { n: 1, d: 1 }, 9, id);
    expect(r.notes[0]).toMatchObject({ fret: 9, bend: 2, vibrato: true });
    r = updateNote(r, nid, { vibrato: false, bend: undefined });
    expect(Object.keys(r.notes[0]).sort()).toEqual(['beat', 'fret', 'id', 'string']);
  });

  it('snaps notes when a bar gets a coarser grid', () => {
    let r = { ...base(), bars: [{ subdivision: 4 }] };
    r = setNote(r, 0, { n: 1, d: 4 }, 1, id); // "e" of 1 → rounds up to "&"
    r = setNote(r, 0, { n: 0, d: 1 }, 0, id);
    r = setNote(r, 1, { n: 3, d: 4 }, 2, id); // "a" of 1 → rounds up to beat 2
    r = setSubdivision(r, 0, 2);
    expect(r.notes.map((n) => [n.string, n.beat.n / n.beat.d])).toEqual([
      [0, 0],
      [0, 0.5],
      [1, 1],
    ]);
  });

  it('drops the later note when two snap onto one step', () => {
    let r = { ...base(), bars: [{ subdivision: 4 }] };
    r = setNote(r, 0, { n: 0, d: 1 }, 3, id);
    r = setNote(r, 0, { n: 1, d: 4 }, 5, id);
    r = setSubdivision(r, 0, 1);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0].fret).toBe(3);
  });

  it('removes notes past the end when bars shrink or the meter changes', () => {
    let r = setNote(base(), 0, { n: 5, d: 1 }, 3, id); // bar 2
    expect(setBarCount(r, 1).notes).toHaveLength(0);
    r = setBarCount(r, 3);
    expect(r.bars).toHaveLength(3);
    const three4 = setTimeSignature(r, { beats: 3, unit: 4 });
    expect(riffLength(three4)).toBe(9);
    expect(three4.notes).toHaveLength(1);
  });

  it('copies a bar onto another, replacing what was there', () => {
    let r = { ...base(), bars: [{ subdivision: 4 }, { subdivision: 2 }] };
    r = setNote(r, 0, { n: 0, d: 1 }, 3, id);
    r = setNote(r, 1, { n: 1, d: 4 }, 5, id);
    r = updateNote(r, r.notes[1].id, { link: 'hammer' });
    r = setNote(r, 2, { n: 4, d: 1 }, 7, id); // bar 2, will be replaced
    expect(notesInBars(r, 1, 1)).toBe(1);
    const c = copyBars(r, 0, 1, 1, id);
    expect(c.bars).toEqual([{ subdivision: 4 }, { subdivision: 4 }]);
    expect(c.notes.map((n) => [n.string, n.fret, n.beat])).toEqual([
      [0, 3, { n: 0, d: 1 }],
      [1, 5, { n: 1, d: 4 }],
      [0, 3, { n: 4, d: 1 }],
      [1, 5, { n: 17, d: 4 }],
    ]);
    expect(c.notes[3].link).toBe('hammer');
    expect(new Set(c.notes.map((n) => n.id)).size).toBe(4);
  });

  it('copies a phrase past the end, growing the riff (capped)', () => {
    let r = setNote(base(), 0, { n: 0, d: 1 }, 1, id); // bar 1
    r = setNote(r, 0, { n: 4, d: 1 }, 2, id); // bar 2
    const c = copyBars(r, 0, 2, 2, id);
    expect(c.bars).toHaveLength(4);
    expect(c.notes.map((n) => [n.fret, n.beat.n / n.beat.d])).toEqual([
      [1, 0],
      [2, 4],
      [1, 8],
      [2, 12],
    ]);
    const full = setBarCount(r, MAX_RIFF_BARS);
    const capped = copyBars(full, 0, 2, MAX_RIFF_BARS - 1, id);
    expect(capped.bars).toHaveLength(MAX_RIFF_BARS);
    expect(capped.notes.at(-1)!.beat).toEqual({ n: (MAX_RIFF_BARS - 1) * 4, d: 1 });
  });

  it('reads overlapping copies from the original', () => {
    let r = setBarCount(base(), 3);
    r = setNote(r, 0, { n: 0, d: 1 }, 1, id);
    r = setNote(r, 0, { n: 4, d: 1 }, 2, id);
    const c = copyBars(r, 0, 2, 1, id);
    expect(c.notes.map((n) => n.fret)).toEqual([1, 1, 2]);
    expect(copyBars(r, 1, 1, 1, id)).toBe(r);
  });

  it('drops notes on strings the new instrument lacks', () => {
    let r = setNote(base(), 5, { n: 0, d: 1 }, 0, id);
    r = setNote(r, 0, { n: 0, d: 1 }, 0, id);
    expect(setInstrument(r, 'bass').notes.map((n) => n.string)).toEqual([0]);
  });

  it('shifts frets unless a note would leave the neck', () => {
    const r = setNote(base(), 0, { n: 0, d: 1 }, 1, id);
    expect(shiftFrets(r, 2)!.notes[0].fret).toBe(3);
    expect(shiftFrets(r, -2)).toBeNull();
  });

  it('normalizes junk', () => {
    const r = normalizeRiff({ id: 'x', notes: [{ id: 'a', string: 9, fret: 1, beat: { n: 0, d: 1 } }] });
    expect(r.bars).toHaveLength(1);
    expect(r.notes).toHaveLength(0);
  });
});

describe('writing + sound', () => {
  it('writes cells and links', () => {
    expect(fretText({ id: 'a', string: 0, fret: 5, beat: { n: 0, d: 1 } })).toBe('5');
    expect(fretText({ id: 'a', string: 0, fret: 5, beat: { n: 0, d: 1 }, dead: true })).toBe('x');
    expect(fretText({ id: 'a', string: 0, fret: 12, beat: { n: 0, d: 1 }, harmonic: true })).toBe('<12>');
    expect(fretText({ id: 'a', string: 0, fret: 3, beat: { n: 0, d: 1 }, ghost: true })).toBe('(3)');
    expect(linkSymbol('slide', 7, 5)).toBe('\\');
    expect(linkSymbol('slide', 5, 7)).toBe('/');
    expect(linkSymbol('hammer', 5, 7)).toBe('h');
  });

  it('pitches notes from the instrument tuning, harmonics included', () => {
    const r = base();
    expect(noteMidi(r, { id: 'a', string: 0, fret: 3, beat: { n: 0, d: 1 } })).toBe(43);
    expect(noteMidi(r, { id: 'a', string: 0, fret: 7, beat: { n: 0, d: 1 }, harmonic: true })).toBe(59);
    const uke = { ...r, instrument: 'ukulele' as const };
    expect(noteMidi(uke, { id: 'a', string: 0, fret: 0, beat: { n: 0, d: 1 } })).toBe(67);
  });

  it('rings a note until its string is played again', () => {
    let r = setNote(base(), 0, { n: 0, d: 1 }, 5, id);
    r = setNote(r, 1, { n: 1, d: 2 }, 7, id);
    r = setNote(r, 0, { n: 1, d: 1 }, 7, id);
    expect(noteEnd(r, r.notes[0])).toBe(1);
    // nothing follows the last note, so it rings up to the 4-beat cap
    expect(noteEnd(r, r.notes[2])).toBe(5);
  });

  it('turns techniques into sound hints', () => {
    let r = setNote(base(), 0, { n: 0, d: 1 }, 5, id);
    r = setNote(r, 0, { n: 1, d: 2 }, 7, id);
    r = updateNote(r, r.notes[1].id, { link: 'slide' });
    r = setNote(r, 1, { n: 1, d: 1 }, 2, id);
    r = updateNote(r, r.notes[2].id, { ghost: true });
    const s = riffSounds(r, 2);
    expect(s[1]).toMatchObject({ legato: true, slideFrom: 47, midi: 49 });
    expect(s[2].level).toBeLessThan(0.5);
    expect(soundingAt(s, 0.1).map((x) => x.fret)).toEqual([5]);
  });
});

describe('slide off', () => {
  it('slides down several frets (at least 3) or up a few, and sounds it', () => {
    expect(slideOutSemitones({ fret: 10, slideOut: 'down' })).toBe(-7);
    expect(slideOutSemitones({ fret: 1, slideOut: 'down' })).toBe(-3);
    expect(slideOutSemitones({ fret: 5, slideOut: 'up' })).toBe(5);
    expect(slideOutSemitones({ fret: 5 })).toBe(0);
    let r = setNote(base(), 0, { n: 0, d: 1 }, 10, id);
    r = updateNote(r, r.notes[0].id, { slideOut: 'down' });
    expect(riffSounds(r)[0].slideOut).toBe(-7);
    r = updateNote(r, r.notes[0].id, { dead: true });
    expect(riffSounds(r)[0].slideOut).toBeUndefined();
  });
});

describe('practice timing', () => {
  it('counts in, plays, loops or ends', () => {
    const plan = practicePlan(base(), { countInBars: 1, loop: false });
    expect(plan).toEqual({ countIn: 4, start: 0, length: 8, gap: 0, loop: false });
    expect(practiceStateAt(plan, 1.5)).toEqual({ phase: 'countIn', countdown: 3 });
    expect(practiceStateAt(plan, 6)).toEqual({ phase: 'play', beat: 2, pass: 0 });
    expect(practiceStateAt(plan, 12)).toEqual({ phase: 'done' });
    expect(practiceStateAt({ ...plan, loop: true }, 13)).toEqual({ phase: 'play', beat: 1, pass: 1 });
  });

  it('loops a range of bars with a rest bar between repeats', () => {
    const r = setBarCount(base(), 4);
    const plan = practicePlan(r, { countInBars: 0, loop: true, fromBar: 1, toBar: 2, restBar: true });
    expect(plan).toMatchObject({ start: 4, length: 8, gap: 4 });
    expect(practiceStateAt(plan, 0)).toEqual({ phase: 'play', beat: 4, pass: 0 });
    expect(practiceStateAt(plan, 9)).toEqual({ phase: 'rest', countdown: 3, pass: 0 });
    expect(practiceStateAt(plan, 13)).toEqual({ phase: 'play', beat: 5, pass: 1 });
    // no rest bar when playing once
    expect(practicePlan(r, { countInBars: 0, loop: false, restBar: true }).gap).toBe(0);
  });

  it('keeps only the sounds in the looped bars, cut at the end', () => {
    let r = setBarCount(base(), 3);
    r = setNote(r, 0, { n: 0, d: 1 }, 1, id);
    r = setNote(r, 0, { n: 7, d: 1 }, 2, id); // last beat of bar 2, rings on
    r = setNote(r, 0, { n: 9, d: 1 }, 3, id);
    const plan = practicePlan(r, { countInBars: 0, loop: true, fromBar: 1, toBar: 1 });
    const s = regionSounds(riffSounds(r), plan);
    expect(s.map((x) => x.fret)).toEqual([2]);
    expect(s[0].dur).toBe(1);
  });

  it('finds steps by beat', () => {
    const steps = riffSteps(base());
    expect(stepIndexAt(steps, 1.5)).toBe(3);
    expect(stepIndexAt(steps, 1.25)).toBe(-1);
  });
});

describe('keys', () => {
  it('names keys the conventional way', () => {
    expect(transposeKey('A', 2)).toBe('B');
    expect(transposeKey('A', -2)).toBe('G');
    expect(transposeKey('Am', 1)).toBe('Bbm');
    expect(transposeKey('E', -3)).toBe('Db');
    expect(transposeKey('F#m', 2)).toBe('G#m');
    expect(transposeKey('Bb minor', 2)).toBe('Cm');
    expect(transposeKey('weird', 2)).toBe('weird');
  });

  it('takes the short way round the circle', () => {
    expect([1, 6, 7, 11, -7, 12].map(normalizeKeyStep)).toEqual([1, 6, -5, -1, 5, 0]);
  });

  it('slides the shape, or goes an octave the other way at the nut', () => {
    let r = setNote(base(), 0, { n: 0, d: 1 }, 1, id);
    r = setNote(r, 0, { n: 1, d: 1 }, 3, id);
    expect(moveRiffToKey(r, 2)).toMatchObject({ shift: 2 });
    expect(moveRiffToKey(r, 2)!.riff.notes.map((n) => n.fret)).toEqual([3, 5]);
    // down 2 would need fret -1: same key, an octave up instead (+10)
    const down = moveRiffToKey(r, -2)!;
    expect(down.shift).toBe(10);
    expect(down.riff.notes.map((n) => n.fret)).toEqual([11, 13]);
  });

  it('skips keys the riff cannot fit into', () => {
    // spans frets 0–23: only up 1 or staying put fits
    let r = setNote(base(), 0, { n: 0, d: 1 }, 0, id);
    r = setNote(r, 1, { n: 0, d: 1 }, 23, id);
    expect(moveRiffToKey(r, -1)).toBeNull();
    expect(nextKeyStep(r, 0, 1)).toBe(1);
    expect(nextKeyStep(r, 1, 1)).toBe(0);
    expect(nextKeyStep(r, 0, -1)).toBe(1);
  });
});
