// Riffs — short tabs for guitar / ukulele / bass. The pure side: the step grid
// a riff is edited on, exact (rational) beat arithmetic, note edits, how the tab
// is written (h / p / slide / bend …), and what it sounds like (a list of
// timed, pitched sounds the synth can schedule). No React, no audio. Tested.
//
// A riff is bars × a per-bar subdivision (8ths, 16ths, triplets …). Notes keep
// an exact onset in quarter-note beats (`Beats`, like chord events), so changing
// a bar's grid never loses timing that still fits, and a riff dropped into a
// song lands on the song's own beat axis without rounding.

import { getFretboardInstrument, MAX_FRET } from '@/lib/fretboard';
import { mod12, parseNote } from '@/lib/music';
import type {
  Beats,
  Riff,
  RiffInstrument,
  RiffLink,
  RiffNote,
  RiffPracticeSettings,
  RiffSlideOut,
  TimeSignature,
} from '@/types';

const EPS = 1e-6;

// ───────── Rational beats ─────────

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

export function reduceBeats(b: Beats): Beats {
  const g = gcd(b.n, b.d);
  const s = b.d < 0 ? -1 : 1;
  return { n: (s * b.n) / g, d: (s * b.d) / g };
}

export function addBeats(a: Beats, b: Beats): Beats {
  return reduceBeats({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
}

export function num(b: Beats): number {
  return b.n / b.d;
}

export function sameBeat(a: Beats, b: Beats): boolean {
  return Math.abs(num(a) - num(b)) < EPS;
}

// ───────── Bars, steps, length ─────────

/** Grid choices for a bar (steps per quarter-note beat). */
export const SUBDIVISIONS: { value: number; label: string; short: string }[] = [
  { value: 1, label: 'Quarter notes', short: '♩' },
  { value: 2, label: 'Eighth notes', short: '♪' },
  { value: 3, label: 'Triplets', short: '3' },
  { value: 4, label: 'Sixteenth notes', short: '♬' },
  { value: 6, label: 'Sixteenth triplets', short: '6' },
];

export const RIFF_TIME_SIGNATURES: TimeSignature[] = [
  { beats: 4, unit: 4 },
  { beats: 3, unit: 4 },
  { beats: 2, unit: 4 },
  { beats: 6, unit: 8 },
  { beats: 12, unit: 8 },
];

export const MAX_RIFF_BARS = 64;

/** A bar's length in quarter-note beats, exactly. */
export function barLength(ts: TimeSignature): Beats {
  return reduceBeats({ n: ts.beats * 4, d: ts.unit });
}

/** Where bar `i` starts, in quarter-note beats from the riff start. */
export function barStart(riff: Pick<Riff, 'timeSignature'>, i: number): Beats {
  const len = barLength(riff.timeSignature);
  return reduceBeats({ n: len.n * i, d: len.d });
}

/** The riff's total length in quarter-note beats. */
export function riffLength(riff: Pick<Riff, 'timeSignature' | 'bars'>): number {
  return num(barStart(riff, riff.bars.length));
}

export type RiffStep = {
  /** Index in the whole riff's step list. */
  index: number;
  bar: number;
  /** Step number within its bar. */
  inBar: number;
  beat: Beats;
  /** First step of a bar / of a quarter-note beat. */
  barStart: boolean;
  beatStart: boolean;
  /** Counting syllable: 1 e & a, 1 trip let, 1 &. Beat number on a beat. */
  count: string;
  /** Steps per beat in this bar. */
  subdivision: number;
};

function countSyllable(sub: number, k: number, beatNo: number): string {
  if (k === 0) return String(beatNo);
  if (sub === 2) return '&';
  if (sub === 4) return ['', 'e', '&', 'a'][k];
  if (sub === 3) return ['', 'trip', 'let'][k];
  return '·';
}

/** Every step of the riff's grid, in order. */
export function riffSteps(riff: Pick<Riff, 'timeSignature' | 'bars'>): RiffStep[] {
  const out: RiffStep[] = [];
  const len = num(barLength(riff.timeSignature));
  riff.bars.forEach((bar, bi) => {
    const sub = Math.max(1, Math.round(bar.subdivision));
    const start = barStart(riff, bi);
    const n = Math.max(1, Math.round(len * sub));
    for (let k = 0; k < n; k++) {
      const beat = addBeats(start, { n: k, d: sub });
      const inBeat = k % sub;
      out.push({
        index: out.length,
        bar: bi,
        inBar: k,
        beat,
        barStart: k === 0,
        beatStart: inBeat === 0,
        count: countSyllable(sub, inBeat, Math.floor(k / sub) + 1),
        subdivision: sub,
      });
    }
  });
  return out;
}

/** The step a beat falls on (exactly), or -1. */
export function stepIndexAt(steps: RiffStep[], beat: Beats | number): number {
  const b = typeof beat === 'number' ? beat : num(beat);
  return steps.findIndex((s) => Math.abs(num(s.beat) - b) < EPS);
}

/** The step a beat is in (the last step starting at or before it), or -1. */
export function stepIndexIn(steps: RiffStep[], beat: number): number {
  let idx = -1;
  for (const s of steps) {
    if (num(s.beat) <= beat + EPS) idx = s.index;
    else break;
  }
  return idx;
}

// ───────── Instruments ─────────

/** Open-string MIDI notes, thickest first (the Fretboard tool's order). */
export function riffStrings(instrument: RiffInstrument): number[] {
  return getFretboardInstrument(instrument).strings;
}

/** "Guitar (EADGBE) · 2 bars · 4/4" */
export function riffSubtitle(riff: Riff): string {
  return `${getFretboardInstrument(riff.instrument).label} · ${riff.bars.length} bar${
    riff.bars.length === 1 ? '' : 's'
  } · ${riff.timeSignature.beats}/${riff.timeSignature.unit}`;
}

// ───────── Creating / normalizing ─────────

export const DEFAULT_RIFF_TEMPO = 80;

export function newRiff(id: string, patch: Partial<Riff> = {}): Riff {
  const now = Date.now();
  return {
    id,
    name: 'New riff',
    instrument: 'guitar',
    timeSignature: { beats: 4, unit: 4 },
    bars: [{ subdivision: 2 }, { subdivision: 2 }],
    notes: [],
    tempo: DEFAULT_RIFF_TEMPO,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

/** Bring a stored riff up to shape (old / hand-edited / partial rows). */
export function normalizeRiff(raw: unknown): Riff {
  const r = (raw ?? {}) as Partial<Riff>;
  const ts =
    r.timeSignature && r.timeSignature.beats > 0 && r.timeSignature.unit > 0
      ? r.timeSignature
      : { beats: 4, unit: 4 };
  const bars =
    Array.isArray(r.bars) && r.bars.length
      ? r.bars.map((b) => ({ subdivision: Math.max(1, Math.round(b?.subdivision ?? 2)) }))
      : [{ subdivision: 2 }];
  const strings = riffStrings(r.instrument ?? 'guitar').length;
  const notes = (Array.isArray(r.notes) ? r.notes : []).filter(
    (n): n is RiffNote =>
      !!n &&
      typeof n.id === 'string' &&
      Number.isInteger(n.string) &&
      n.string >= 0 &&
      n.string < strings &&
      typeof n.fret === 'number' &&
      !!n.beat &&
      n.beat.d > 0,
  );
  return {
    id: r.id ?? '',
    name: r.name ?? 'Riff',
    instrument: r.instrument ?? 'guitar',
    timeSignature: ts,
    bars,
    notes: sortNotes(notes),
    tempo: r.tempo,
    description: r.description,
    ...(r.key ? { key: r.key } : {}),
    ...(r.shared ? { shared: true } : {}),
    createdAt: r.createdAt ?? Date.now(),
    updatedAt: r.updatedAt ?? Date.now(),
  };
}

export function sortNotes(notes: RiffNote[]): RiffNote[] {
  return [...notes].sort((a, b) => num(a.beat) - num(b.beat) || a.string - b.string);
}

// ───────── Edits (all return a new riff) ─────────

export function notesAtBeat(riff: Riff, beat: Beats): RiffNote[] {
  return riff.notes.filter((n) => sameBeat(n.beat, beat));
}

export function noteAt(riff: Riff, string: number, beat: Beats): RiffNote | undefined {
  return riff.notes.find((n) => n.string === string && sameBeat(n.beat, beat));
}

/**
 * Put a fret on a string at a beat. An existing note there keeps its
 * techniques and just changes fret (a dead note stops being dead).
 */
export function setNote(
  riff: Riff,
  string: number,
  beat: Beats,
  fret: number,
  makeId: () => string,
): Riff {
  const f = Math.max(0, Math.min(MAX_FRET, Math.round(fret)));
  const existing = noteAt(riff, string, beat);
  const notes = existing
    ? riff.notes.map((n) => (n === existing ? { ...n, fret: f, dead: undefined } : n))
    : [...riff.notes, { id: makeId(), string, fret: f, beat: reduceBeats(beat) }];
  return { ...riff, notes: sortNotes(notes) };
}

export function updateNote(riff: Riff, id: string, patch: Partial<RiffNote>): Riff {
  return {
    ...riff,
    notes: sortNotes(
      riff.notes.map((n) => {
        if (n.id !== id) return n;
        const next: RiffNote = { ...n, ...patch };
        // Drop cleared flags so stored JSON stays tidy.
        for (const k of Object.keys(next) as (keyof RiffNote)[]) {
          if (next[k] === undefined || next[k] === false) delete next[k];
        }
        return next;
      }),
    ),
  };
}

export function removeNote(riff: Riff, id: string): Riff {
  return { ...riff, notes: riff.notes.filter((n) => n.id !== id) };
}

/** Drop notes that no longer fit (past the end, or on a missing string). */
function prune(riff: Riff): Riff {
  const end = riffLength(riff);
  const strings = riffStrings(riff.instrument).length;
  return {
    ...riff,
    notes: riff.notes.filter((n) => num(n.beat) < end - EPS && n.string < strings),
  };
}

/** Grow (repeating the last bar's grid) or shrink the riff to `count` bars. */
export function setBarCount(riff: Riff, count: number): Riff {
  const n = Math.max(1, Math.min(MAX_RIFF_BARS, Math.round(count)));
  const bars = riff.bars.slice(0, n);
  const last = riff.bars[riff.bars.length - 1] ?? { subdivision: 2 };
  while (bars.length < n) bars.push({ ...last });
  return prune({ ...riff, bars });
}

/**
 * Copy bars `from`…`from + count − 1` onto bars `to`… (a phrase of one or more
 * bars). The target bars take the source bars' grids and notes; whatever was in
 * them is replaced. The riff grows if the copy runs past the last bar (up to
 * `MAX_RIFF_BARS`; a copy that would go further is cut short). Overlapping
 * ranges read from the riff as it was before the copy. Copied notes get fresh
 * ids and keep their techniques.
 */
export function copyBars(
  riff: Riff,
  from: number,
  count: number,
  to: number,
  makeId: () => string,
): Riff {
  const total = riff.bars.length;
  const src = Math.max(0, Math.min(total - 1, Math.round(from)));
  const dst = Math.max(0, Math.min(MAX_RIFF_BARS - 1, Math.round(to)));
  const n = Math.min(Math.max(1, Math.round(count)), total - src, MAX_RIFF_BARS - dst);
  if (n <= 0 || src === dst) return riff;

  const bars = riff.bars.map((b) => ({ ...b }));
  while (bars.length < dst + n) bars.push({ ...riff.bars[total - 1] });
  for (let i = 0; i < n; i++) bars[dst + i] = { ...riff.bars[src + i] };

  const srcStart = num(barStart(riff, src));
  const srcEnd = num(barStart(riff, src + n));
  const dstStart = num(barStart(riff, dst));
  const dstEnd = num(barStart(riff, dst + n));
  // Whole bars apart (one meter per riff), so the offset is exact.
  const len = barLength(riff.timeSignature);
  const shift = reduceBeats({ n: len.n * (dst - src), d: len.d });
  const inRange = (b: number, a: number, z: number) => b >= a - EPS && b < z - EPS;

  const kept = riff.notes.filter((note) => !inRange(num(note.beat), dstStart, dstEnd));
  const copied = riff.notes
    .filter((note) => inRange(num(note.beat), srcStart, srcEnd))
    .map((note) => ({
      ...(JSON.parse(JSON.stringify(note)) as RiffNote),
      id: makeId(),
      beat: addBeats(note.beat, shift),
    }));
  return { ...riff, bars, notes: sortNotes([...kept, ...copied]) };
}

/** How many notes `copyBars` would overwrite in the target bars. */
export function notesInBars(riff: Riff, from: number, count: number): number {
  const a = num(barStart(riff, from));
  const z = num(barStart(riff, from + count));
  return riff.notes.filter((n) => num(n.beat) >= a - EPS && num(n.beat) < z - EPS).length;
}

/**
 * Change one bar's grid. Notes in that bar snap to the nearest new step; if
 * two land on the same string and step, the earlier one wins.
 */
export function setSubdivision(riff: Riff, barIndex: number, subdivision: number): Riff {
  const sub = Math.max(1, Math.round(subdivision));
  const bars = riff.bars.map((b, i) => (i === barIndex ? { subdivision: sub } : b));
  const start = num(barStart(riff, barIndex));
  const end = num(barStart(riff, barIndex + 1));
  const stepsInBar = Math.round((end - start) * sub);
  const taken = new Set<string>();
  const notes: RiffNote[] = [];
  for (const note of sortNotes(riff.notes)) {
    const b = num(note.beat);
    if (b < start - EPS || b >= end - EPS) {
      notes.push(note);
      continue;
    }
    const k = Math.min(stepsInBar - 1, Math.round((b - start) * sub));
    const key = `${note.string}:${k}`;
    if (taken.has(key)) continue;
    taken.add(key);
    notes.push({ ...note, beat: addBeats(barStart(riff, barIndex), { n: k, d: sub }) });
  }
  return { ...riff, bars, notes: sortNotes(notes) };
}

/**
 * Change the time signature. Notes keep their absolute beats; each bar's grid
 * is kept; notes past the new end, or off the new grid, are dropped or snapped
 * by re-applying each bar's subdivision.
 */
export function setTimeSignature(riff: Riff, ts: TimeSignature): Riff {
  let next = prune({ ...riff, timeSignature: ts });
  next.bars.forEach((b, i) => {
    next = setSubdivision(next, i, b.subdivision);
  });
  return next;
}

/** Switch instrument. Strings keep their index (thickest first); notes on a
 *  string the new instrument doesn't have are removed. */
export function setInstrument(riff: Riff, instrument: RiffInstrument): Riff {
  return prune({ ...riff, instrument });
}

/** How many notes `setInstrument` would remove. */
export function notesLostByInstrument(riff: Riff, instrument: RiffInstrument): number {
  const strings = riffStrings(instrument).length;
  return riff.notes.filter((n) => n.string >= strings).length;
}

/** Shift every note by whole frets (clamped notes that would go below 0 are left). */
export function shiftFrets(riff: Riff, delta: number): Riff | null {
  if (riff.notes.some((n) => !n.dead && (n.fret + delta < 0 || n.fret + delta > MAX_FRET))) {
    return null;
  }
  return { ...riff, notes: riff.notes.map((n) => (n.dead ? n : { ...n, fret: n.fret + delta })) };
}

/** A copy with a fresh id (and fresh timestamps) — e.g. dropping a library riff
 *  into a song, or saving a song's riff to the library. */
export function copyRiff(riff: Riff, id: string, patch: Partial<Riff> = {}): Riff {
  const now = Date.now();
  const copy: Riff = { ...structuredCloneRiff(riff), id, createdAt: now, updatedAt: now, ...patch };
  // A copy is the copier's own: never born shared.
  if (!patch.shared) delete copy.shared;
  return copy;
}

function structuredCloneRiff(riff: Riff): Riff {
  return JSON.parse(JSON.stringify(riff)) as Riff;
}

// ───────── Keys + moving the shape to another key ─────────

/** Keys spelled the conventional way (Db not C#, F# not Gb, …), by root pitch class. */
const MAJOR_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEYS = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

/** Every key a riff can be marked as being in: majors, then minors. */
export const RIFF_KEYS = [...MAJOR_KEYS, ...MINOR_KEYS];

/** Parse "A", "F#m", "Bb minor" → root pitch class + minor flag, or null. */
function parseKey(key: string): { pc: number; minor: boolean } | null {
  const m = /^\s*([A-G][#b♯♭]?)\s*(m|min|minor)?\s*$/i.exec(key);
  if (!m) return null;
  const pc = parseNote(m[1].charAt(0).toUpperCase() + m[1].slice(1));
  return pc === null ? null : { pc, minor: !!m[2] };
}

/** The key `semitones` away, conventionally spelled ("A", +2 → "B"; "Am", +1 → "Bbm"). */
export function transposeKey(key: string, semitones: number): string {
  const k = parseKey(key);
  if (!k) return key;
  const pc = mod12(k.pc + semitones);
  return k.minor ? MINOR_KEYS[pc] : MAJOR_KEYS[pc];
}

/** A key step as the nearest way round the circle: −5 … +6 semitones. */
export function normalizeKeyStep(semitones: number): number {
  const s = mod12(semitones);
  return s > 6 ? s - 12 : s;
}

/**
 * The riff moved to the key `semitones` away by sliding the whole shape along
 * the neck (same strings, same fingering). If the direct move runs off the
 * neck (below the open strings or past the last fret), the same key an octave
 * the other way is used instead. `shift` is the pitch change actually applied
 * (so it can differ from `semitones` by ±12). Null when no octave fits.
 */
export function moveRiffToKey(riff: Riff, semitones: number): { riff: Riff; shift: number } | null {
  const s = normalizeKeyStep(semitones);
  if (s === 0) return { riff, shift: 0 };
  const candidates = [s, s - 12, s + 12].sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const c of candidates) {
    const moved = shiftFrets(riff, c);
    if (moved) return { riff: moved, shift: c };
  }
  return null;
}

/** The next key step (from `current`, going `dir`) the riff can be moved to,
 *  skipping keys it can't fit into; null if none within a full circle. */
export function nextKeyStep(riff: Riff, current: number, dir: 1 | -1): number | null {
  for (let i = 1; i <= 12; i++) {
    const step = normalizeKeyStep(current + dir * i);
    if (moveRiffToKey(riff, step)) return step;
  }
  return null;
}

// ───────── How the tab is written ─────────

/** The previous note on the same string, if any. */
export function previousOnString(riff: Riff, note: RiffNote): RiffNote | undefined {
  let prev: RiffNote | undefined;
  for (const n of riff.notes) {
    if (n.string !== note.string) continue;
    if (num(n.beat) < num(note.beat) - EPS) prev = n;
  }
  return prev;
}

/** The text in the tab cell: 5, x, (5), <12>. */
export function fretText(note: RiffNote): string {
  if (note.dead) return 'x';
  if (note.harmonic) return `<${note.fret}>`;
  if (note.ghost) return `(${note.fret})`;
  return String(note.fret);
}

/** The letter drawn between two connected notes: h, p, /, \, t. */
export function linkSymbol(link: RiffLink, fromFret: number | null, toFret: number): string {
  if (link === 'hammer') return 'h';
  if (link === 'pull') return 'p';
  if (link === 'tap') return 't';
  if (fromFret !== null && toFret < fromFret) return '\\';
  return '/';
}

export function bendText(semitones: number): string {
  if (semitones === 1) return '½';
  if (semitones === 2) return 'full';
  if (semitones === 3) return '1½';
  return `${semitones / 2}`;
}

export const BEND_OPTIONS = [1, 2, 3];

/** How far a slide-off travels, in semitones (− down): down several frets
 *  toward the nut (at least a few, even from low on the neck), or up a few. */
export function slideOutSemitones(note: Pick<RiffNote, 'fret' | 'slideOut'>): number {
  if (note.slideOut === 'up') return 5;
  if (note.slideOut === 'down') return -Math.max(3, Math.min(7, note.fret));
  return 0;
}

export const SLIDE_OUT_OPTIONS: { value: RiffSlideOut; label: string; title: string }[] = [
  { value: 'down', label: '\\ down', title: 'Slide off down the neck into nothing, fading out' },
  { value: 'up', label: '/ up', title: 'Slide off up the neck into nothing, fading out' },
];

export const LINK_OPTIONS: { value: RiffLink; label: string; title: string }[] = [
  { value: 'hammer', label: 'h', title: 'Hammer-on (from the previous note on this string)' },
  { value: 'pull', label: 'p', title: 'Pull-off (from the previous note on this string)' },
  { value: 'slide', label: '/', title: 'Slide (from the previous note on this string)' },
  { value: 'tap', label: 't', title: 'Tap (fretting-hand tap from the previous note)' },
];

/** Lowest / highest fretted note, for choosing which part of the neck to show. */
export function fretRange(riff: Riff): { min: number; max: number } | null {
  const frets = riff.notes.filter((n) => !n.dead).map((n) => n.fret);
  if (!frets.length) return null;
  return { min: Math.min(...frets), max: Math.max(...frets) };
}

// ───────── What it sounds like ─────────

/** Extra semitones a natural harmonic sounds above the open string. */
function harmonicOffset(fret: number): number {
  if (fret === 12 || fret === 24) return 12;
  if (fret === 7 || fret === 19) return 19;
  if (fret === 5) return 24;
  if (fret === 4 || fret === 9 || fret === 16) return 28;
  return fret;
}

/** The pitch a note sounds at (before bends). */
export function noteMidi(riff: Riff, note: RiffNote): number {
  const open = riffStrings(riff.instrument)[note.string] ?? 40;
  return open + (note.harmonic ? harmonicOffset(note.fret) : note.fret);
}

/** A note never rings longer than this by default (beats). */
const MAX_AUTO_RING = 2;

/** When a note stops, in beats from the riff start. */
export function noteEnd(riff: Riff, note: RiffNote): number {
  const start = num(note.beat);
  const end = riffLength(riff);
  if (note.dur) return Math.min(end, start + num(note.dur));
  if (note.dead) return Math.min(end, start + 0.12);
  let nextSame = end;
  let nextAny = end;
  for (const n of riff.notes) {
    const b = num(n.beat);
    if (b <= start + EPS) continue;
    if (n.string === note.string) nextSame = Math.min(nextSame, b);
    nextAny = Math.min(nextAny, b);
  }
  // A string rings until it's played again, but a lone note in a busy riff
  // shouldn't smear over everything after it.
  const ring = Math.min(nextSame, Math.max(nextAny, start + MAX_AUTO_RING), start + MAX_AUTO_RING * 2);
  return Math.min(end, note.palmMute ? Math.min(ring, start + 0.35) : ring);
}

/** One sounding note of a riff, ready to schedule. Times are beats from the
 *  riff's start. */
export type RiffSound = {
  noteId: string;
  string: number;
  fret: number;
  midi: number;
  start: number;
  dur: number;
  /** 0–1 loudness. */
  level: number;
  /** Start at this pitch and glide to `midi` (a slide into the note). */
  slideFrom?: number;
  /** Connected to the previous note: soft attack, no fresh pluck. */
  legato?: boolean;
  /** Bend up by semitones over the note; with `release`, back down again. */
  bend?: number;
  release?: boolean;
  vibrato?: boolean;
  /** Slide off into nothing: semitones to glide while fading (− down). */
  slideOut?: number;
  dead?: boolean;
  palmMute?: boolean;
  harmonic?: boolean;
};

/** Every sound in the riff, in time order. `transpose` shifts pitch only. */
export function riffSounds(riff: Riff, transpose = 0): RiffSound[] {
  return sortNotes(riff.notes).map((note) => {
    const midi = noteMidi(riff, note) + transpose;
    const start = num(note.beat);
    const prev = note.link ? previousOnString(riff, note) : undefined;
    const s: RiffSound = {
      noteId: note.id,
      string: note.string,
      fret: note.fret,
      midi,
      start,
      dur: Math.max(0.05, noteEnd(riff, note) - start),
      level: note.ghost ? 0.4 : note.link ? 0.8 : 1,
    };
    if (note.link && note.link !== 'tap') s.legato = true;
    if (note.link === 'slide' && prev && !prev.dead) s.slideFrom = noteMidi(riff, prev) + transpose;
    if (note.bend) s.bend = note.bend;
    if (note.release) s.release = true;
    if (note.vibrato) s.vibrato = true;
    if (note.slideOut && !note.dead) s.slideOut = slideOutSemitones(note);
    if (note.dead) s.dead = true;
    if (note.palmMute) s.palmMute = true;
    if (note.harmonic) s.harmonic = true;
    return s;
  });
}

/** Notes sounding at beat `b` (for lighting the fretboard / tab). A sound is
 *  "lit" from its onset until shortly before it ends, so repeats blink. */
export function soundingAt(sounds: RiffSound[], b: number): RiffSound[] {
  return sounds.filter((s) => b >= s.start - EPS && b < s.start + Math.max(0.1, s.dur - 0.08));
}

// ───────── Practice timing ─────────

export const DEFAULT_RIFF_PRACTICE: RiffPracticeSettings = {
  countInBars: 1,
  loop: true,
  click: true,
  sound: true,
  speed: 100,
};

export type RiffPracticePlan = {
  /** Count-in, in beats. */
  countIn: number;
  /** Where the practised stretch starts / its length, in riff beats. */
  start: number;
  length: number;
  /** Rest between repeats (beats; only when looping). */
  gap: number;
  loop: boolean;
};

export type RiffPracticeOptions = {
  countInBars: number;
  loop: boolean;
  /** First / last bar to practise (0-based, inclusive). Default: the whole riff. */
  fromBar?: number;
  toBar?: number;
  /** When looping, one bar of rest between repeats. */
  restBar?: boolean;
};

export function practicePlan(riff: Riff, opts: RiffPracticeOptions): RiffPracticePlan {
  const last = riff.bars.length - 1;
  const from = Math.max(0, Math.min(last, Math.round(opts.fromBar ?? 0)));
  const to = Math.max(from, Math.min(last, Math.round(opts.toBar ?? last)));
  const bar = num(barLength(riff.timeSignature));
  const start = num(barStart(riff, from));
  return {
    countIn: Math.max(0, Math.round(opts.countInBars)) * bar,
    start,
    length: num(barStart(riff, to + 1)) - start,
    gap: opts.loop && opts.restBar ? bar : 0,
    loop: opts.loop,
  };
}

/** Transport position of the `pass`-th repeat's start. */
export function passStart(plan: RiffPracticePlan, pass: number): number {
  return plan.countIn + pass * (plan.length + plan.gap);
}

export type PracticeState =
  | { phase: 'countIn'; countdown: number }
  /** `beat` is in riff beats (so it can index the riff's own steps). */
  | { phase: 'play'; beat: number; pass: number }
  | { phase: 'rest'; countdown: number; pass: number }
  | { phase: 'done' };

/** Where a transport position falls: count-in, playing (riff beat + pass),
 *  resting between repeats, or done. */
export function practiceStateAt(plan: RiffPracticePlan, pos: number): PracticeState {
  if (pos < plan.countIn) {
    return { phase: 'countIn', countdown: Math.ceil(plan.countIn - pos - EPS) };
  }
  if (plan.length <= 0) return { phase: 'done' };
  const cycle = plan.length + plan.gap;
  const t = pos - plan.countIn;
  const pass = Math.floor(t / cycle);
  if (!plan.loop && pass >= 1) return { phase: 'done' };
  const within = t - pass * cycle;
  if (within >= plan.length) {
    return { phase: 'rest', countdown: Math.ceil(cycle - within - EPS), pass };
  }
  return { phase: 'play', beat: plan.start + within, pass };
}

/** The sounds inside the practised stretch, cut off at its end. */
export function regionSounds(sounds: RiffSound[], plan: RiffPracticePlan): RiffSound[] {
  const end = plan.start + plan.length;
  return sounds
    .filter((s) => s.start >= plan.start - EPS && s.start < end - EPS)
    .map((s) => (s.start + s.dur > end ? { ...s, dur: Math.max(0.05, end - s.start) } : s));
}
