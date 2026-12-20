// Playable major/minor triad shapes for the fretboard tools' instruments: the
// shapes a player would actually use, kept near the nut. Pure + tested.
//
//   1. The bundled chord library's familiar open shapes (lib/chords) when there
//      is one for the chord. Baritone ukulele uses the guitar shape's top four
//      strings (the same fingering on DGBE); low-G ukulele uses the ukulele
//      shapes (same fingering, the G string just sounds an octave lower).
//   2. Otherwise a library shape moved up the neck as a barre (guitar: only the
//      E/Em/A/Am shapes, the standard barre chords), lowest position first.
//   3. Bass: a root-position triad shape (root lowest, then the 3rd and 5th on
//      their own strings, close or an octave up), kept near the nut.

import { GUITAR_CHORDS, UKULELE_CHORDS } from '@/lib/chords';
import { mod12, parseNote } from '@/lib/music';
import { getFretboardInstrument } from '@/lib/fretboard';
import type { FretboardInstrument } from '@/types';

export type ChordQuality = 'major' | 'minor';

export type Voicing = {
  /** Fret per string in the instrument's string order; null = not played. */
  frets: (number | null)[];
  /** The sounding notes (MIDI), in string order — for strumming. */
  notes: number[];
  rootPc: number;
  quality: ChordQuality;
};

/** Semitones above the root of each chord tone. */
export const TRIAD: Record<ChordQuality, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
};

type Shape = (number | null)[];

/** Library shapes for one instrument, keyed `${rootPc}:${quality}`. */
type ShapeBook = Map<string, Shape>;

const key = (pc: number, q: ChordQuality) => `${mod12(pc)}:${q}`;

function book(lib: Record<string, { frets: number[] }>, slice?: number): ShapeBook {
  const out: ShapeBook = new Map();
  for (const [name, shape] of Object.entries(lib)) {
    const m = /^([A-G][#b]?)(m?)$/.exec(name);
    if (!m) continue;
    const pc = parseNote(m[1]);
    if (pc === null) continue;
    const frets = slice ? shape.frets.slice(-slice) : shape.frets;
    out.set(key(pc, m[2] ? 'minor' : 'major'), frets.map((f) => (f < 0 ? null : f)));
  }
  return out;
}

/** Standard ukulele shapes the chord library lacks, which beat a moved shape
 *  (moving Fm / Cm up gives the awkward [2,1,2,4] / [1,4,4,4]). */
const UKULELE_EXTRA: Record<string, { frets: number[] }> = {
  'F#m': { frets: [2, 1, 2, 0] },
  'C#m': { frets: [1, 1, 0, 4] },
};

const GUITAR_BOOK = book(GUITAR_CHORDS);
const BARITONE_BOOK = book(GUITAR_CHORDS, 4);
const UKULELE_BOOK = book({ ...UKULELE_CHORDS, ...UKULELE_EXTRA });

/** Shapes that may be moved up the neck as a barre. Guitar: the four standard
 *  barre shapes. The four-string instruments: any of their library shapes
 *  (e.g. ukulele A → Bb [3,2,1,1], D → Eb [3,3,3,1]). */
const GUITAR_MOVABLE = new Set(['E', 'Em', 'A', 'Am'].map((n) => {
  const pc = parseNote(n[0])!;
  return key(pc, n.endsWith('m') ? 'minor' : 'major');
}));

function bookFor(id: FretboardInstrument): { lib: ShapeBook; movable: (k: string) => boolean } | null {
  switch (id) {
    case 'guitar':
      return { lib: GUITAR_BOOK, movable: (k) => GUITAR_MOVABLE.has(k) };
    case 'baritone':
      return { lib: BARITONE_BOOK, movable: () => true };
    case 'ukulele':
    case 'ukulele-low-g':
      return { lib: UKULELE_BOOK, movable: () => true };
    default:
      return null;
  }
}

const played = (s: Shape) => s.filter((f): f is number => f !== null);

/** A library shape for the chord, else the lowest barre-moved library shape. */
function fromBook(
  b: NonNullable<ReturnType<typeof bookFor>>,
  rootPc: number,
  quality: ChordQuality,
): Shape | null {
  const direct = b.lib.get(key(rootPc, quality));
  if (direct) return direct;
  let best: { shape: Shape; score: number[] } | null = null;
  for (const [k, shape] of b.lib) {
    const [pcStr, q] = k.split(':');
    if (q !== quality || !b.movable(k)) continue;
    const up = mod12(rootPc - Number(pcStr));
    if (up === 0) continue;
    const moved = shape.map((f) => (f === null ? null : f + up));
    const frets = played(moved);
    // Lowest position first, then fewer muted strings.
    const score = [Math.max(...frets), moved.length - frets.length, Math.min(...frets)];
    if (!best || lexLess(score, best.score)) best = { shape: moved, score };
  }
  return best?.shape ?? null;
}

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * Root-position triad for a bass-like instrument: root on a low string, then
 * the 3rd and 5th on higher strings, fretted notes within a four-fret span
 * (open strings allowed). Nearest the nut wins.
 */
export function triadShape(strings: number[], rootPc: number, quality: ChordQuality): Shape | null {
  const [, third, fifth] = TRIAD[quality];
  let best: { shape: Shape; score: number[] } | null = null;
  for (let rs = 0; rs < strings.length - 2; rs++) {
    for (let rf = 0; rf <= 12; rf++) {
      const root = strings[rs] + rf;
      if (mod12(root) !== mod12(rootPc)) continue;
      // The 3rd and 5th each on their own higher string (so all three ring),
      // in close position or an octave up (the bass player's R–5–10 shape).
      for (const o3 of [0, 12]) {
        for (const o5 of [0, 12]) {
          for (let s3 = rs + 1; s3 < strings.length; s3++) {
            for (let s5 = rs + 1; s5 < strings.length; s5++) {
              if (s5 === s3) continue;
              const f3 = root + third + o3 - strings[s3];
              const f5 = root + fifth + o5 - strings[s5];
              if (f3 < 0 || f5 < 0) continue;
              const shape: Shape = strings.map(() => null);
              shape[rs] = rf;
              shape[s3] = f3;
              shape[s5] = f5;
              const frets = played(shape);
              // One finger per fret: fretted notes within four frets (open
              // strings are free).
              const fretted = frets.filter((f) => f > 0);
              if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 3) continue;
              // Nearest the nut, then close position, then the lower root string.
              const score = [Math.max(...frets), o3 + o5, rs];
              if (!best || lexLess(score, best.score)) best = { shape, score };
            }
          }
        }
      }
    }
  }
  return best?.shape ?? null;
}

/** A playable voicing of a major/minor triad on one of the fretboard instruments. */
export function voiceChord(
  instrument: FretboardInstrument,
  rootPc: number,
  quality: ChordQuality,
): Voicing | null {
  const strings = getFretboardInstrument(instrument).strings;
  const b = bookFor(instrument);
  const frets = b ? fromBook(b, rootPc, quality) : triadShape(strings, rootPc, quality);
  if (!frets) return null;
  const notes = frets.flatMap((f, i) => (f === null ? [] : [strings[i] + f]));
  return { frets, notes, rootPc: mod12(rootPc), quality };
}

/** Pitch classes a voicing sounds. */
export function voicingPcs(v: Voicing): number[] {
  return [...new Set(v.notes.map(mod12))].sort((a, b) => a - b);
}

/**
 * First fret of a board window of `count` frets (as visibleFrets() lays them
 * out) that shows every voicing, or null if no single window can.
 */
export function windowFor(voicings: Voicing[], count: number): number | null {
  const frets = voicings.flatMap((v) => played(v.frets));
  if (!frets.length) return 0;
  const hi = Math.max(...frets);
  if (hi <= count) return 0;
  if (frets.includes(0)) return null;
  const lo = Math.min(...frets);
  return hi - lo <= count - 1 ? lo : null;
}
