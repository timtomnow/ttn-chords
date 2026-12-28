// Fretted chord shapes for every root of the basic chord types — so a song in
// Bb, F# or Ab gets diagrams on guitar and ukulele, not just the open-position
// library. Pure + tested (voicings.test.ts).
//
// For a chord symbol on guitar or ukulele:
//   1. The bundled library shape, matched by pitch, not spelling — "A#" and
//      "Bb" are the same chord, so either finds the library's Bb (or A#) shape.
//   2. Guitar: a standard movable shape moved up the neck — the E-form and
//      A-form barre chords (and the D-form for sus chords), lowest position
//      first. These are the shapes guitar teachers show for barre chords.
//   3. Ukulele: a search over all four strings (always all played) for the
//      lowest playable voicing that sounds every chord tone, fretted notes within
//      a four-fret span — which finds the standard shapes (Bb 3211, Eb 0331,
//      F#m 2120, …).
//
// Covered types: major, minor, 7, maj7, m7, dim, sus2, sus4. Anything else
// (aug, 9ths, slash chords) still resolves only from the library or a user
// chart.

import { mod12, parseChordSymbol, parseNote } from '@/lib/music';
import type { FrettedShape } from '@/types';
import { GUITAR_CHORDS } from './guitar';
import { UKULELE_CHORDS } from './ukulele';

export type ChordType = 'maj' | 'm' | '7' | 'maj7' | 'm7' | 'dim' | 'sus2' | 'sus4';

/** Semitones above the root, per type. */
export const TYPE_INTERVALS: Record<ChordType, number[]> = {
  maj: [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
};

/** The written suffix for each type (what the chord browser lists). */
export const TYPE_SUFFIX: Record<ChordType, string> = {
  maj: '',
  m: 'm',
  '7': '7',
  maj7: 'maj7',
  m7: 'm7',
  dim: 'dim',
  sus2: 'sus2',
  sus4: 'sus4',
};

const QUALITY_TO_TYPE: Record<string, ChordType> = {
  '': 'maj',
  maj: 'maj',
  M: 'maj',
  m: 'm',
  min: 'm',
  '-': 'm',
  '7': '7',
  maj7: 'maj7',
  M7: 'maj7',
  '△7': 'maj7',
  'Δ7': 'maj7',
  Δ: 'maj7',
  m7: 'm7',
  min7: 'm7',
  '-7': 'm7',
  dim: 'dim',
  '°': 'dim',
  sus2: 'sus2',
  sus4: 'sus4',
  sus: 'sus4',
};

/** Root pitch class + basic type of a symbol, or null (slash chords, other types). */
export function basicChord(symbol: string): { rootPc: number; type: ChordType } | null {
  const p = parseChordSymbol(symbol);
  if (!p || p.bassPc !== undefined) return null;
  const type = QUALITY_TO_TYPE[p.quality];
  return type ? { rootPc: p.rootPc, type } : null;
}

const bookKey = (pc: number, type: ChordType) => `${mod12(pc)}:${type}`;

/** A library indexed by pitch + type, so any spelling finds the shape. */
function index(lib: Record<string, FrettedShape>): Map<string, FrettedShape> {
  const out = new Map<string, FrettedShape>();
  for (const [name, shape] of Object.entries(lib)) {
    const c = basicChord(name);
    if (c && !out.has(bookKey(c.rootPc, c.type))) out.set(bookKey(c.rootPc, c.type), shape);
  }
  return out;
}

const GUITAR_INDEX = index(GUITAR_CHORDS);
const UKULELE_INDEX = index(UKULELE_CHORDS);

// ── Guitar: movable shapes (frets low→high, -1 muted) at their open root ──

type Template = { root: string; frets: number[] };
const E = (frets: number[]): Template => ({ root: 'E', frets });
const A = (frets: number[]): Template => ({ root: 'A', frets });
const D = (frets: number[]): Template => ({ root: 'D', frets });

const GUITAR_TEMPLATES: Record<ChordType, Template[]> = {
  maj: [E([0, 2, 2, 1, 0, 0]), A([-1, 0, 2, 2, 2, 0])],
  m: [E([0, 2, 2, 0, 0, 0]), A([-1, 0, 2, 2, 1, 0])],
  '7': [E([0, 2, 0, 1, 0, 0]), A([-1, 0, 2, 0, 2, 0])],
  maj7: [E([0, -1, 1, 1, 0, -1]), A([-1, 0, 2, 1, 2, 0])],
  m7: [E([0, 2, 0, 0, 0, 0]), A([-1, 0, 2, 0, 1, 0])],
  dim: [E([0, 1, 2, 0, -1, -1]), A([-1, 0, 1, 2, 1, -1])],
  sus2: [A([-1, 0, 2, 2, 0, 0]), D([-1, -1, 0, 2, 3, 0])],
  sus4: [E([0, 2, 2, 2, 0, 0]), A([-1, 0, 2, 2, 3, 0]), D([-1, -1, 0, 2, 3, 3])],
};

/** Display window: open position when it fits in four frets, else from the lowest fret. */
function withBase(frets: number[], extra: Partial<FrettedShape> = {}): FrettedShape {
  const fretted = frets.filter((f) => f > 0);
  const max = fretted.length ? Math.max(...fretted) : 0;
  const baseFret = max > 4 ? Math.min(...fretted) : 1;
  return { baseFret, frets, ...extra };
}

function guitarShape(rootPc: number, type: ChordType): FrettedShape | null {
  let best: { t: Template; frets: number[]; up: number; score: number[] } | null = null;
  for (const t of GUITAR_TEMPLATES[type]) {
    const up = mod12(rootPc - (parseNote(t.root) as number));
    const frets = t.frets.map((f) => (f < 0 ? -1 : f + up));
    const played = frets.filter((f) => f >= 0);
    // Lowest position first, then the fuller voicing.
    const score = [Math.max(...played), frets.length - played.length];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
      best = { t, frets, up, score };
    }
  }
  if (!best) return null;
  // The template's open strings become a barre when the shape is moved up.
  const zeros = best.t.frets.flatMap((f, i) => (f === 0 ? [i] : []));
  const barres =
    best.up > 0 && zeros.length >= 2
      ? [{ fret: best.up, fromString: zeros[0], toString: zeros[zeros.length - 1] }]
      : undefined;
  return withBase(best.frets, barres ? { barres } : {});
}

// ── Ukulele: search ──

/** Open-string pitch classes, standard gCEA. */
const UKULELE_TUNING = [7, 0, 4, 9];

function ukuleleShape(rootPc: number, type: ChordType): FrettedShape | null {
  const tones = TYPE_INTERVALS[type].map((i) => mod12(rootPc + i));
  const fifth = mod12(rootPc + 7);
  // Every chord tone on four strings; a four-note chord may drop its 5th if it
  // has to (the 5th adds the least colour).
  const attempts = [tones, tones.length === 4 && tones.includes(fifth) ? tones.filter((t) => t !== fifth) : null];
  for (const need of attempts) {
    if (!need) continue;
    let best: { frets: number[]; score: number[] } | null = null;
    const options = UKULELE_TUNING.map((open) =>
      Array.from({ length: 13 }, (_, f) => f).filter((f) => tones.includes(mod12(open + f))),
    );
    const walk = (i: number, frets: number[]) => {
      if (i === options.length) {
        const pcs = new Set(frets.map((f, s) => mod12(UKULELE_TUNING[s] + f)));
        if (!need.every((t) => pcs.has(t))) return;
        const fretted = frets.filter((f) => f > 0);
        if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 3) return;
        const score = [Math.max(0, ...frets), frets.reduce((a, b) => a + b, 0)];
        if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
          best = { frets: [...frets], score };
        }
        return;
      }
      for (const f of options[i]) walk(i + 1, [...frets, f]);
    };
    walk(0, []);
    if (best) return withBase((best as { frets: number[] }).frets);
  }
  return null;
}

/** Guitar shape for a basic chord in any key (library first, then a moved barre shape). */
export function guitarChord(symbol: string): FrettedShape | null {
  const c = basicChord(symbol);
  if (!c) return null;
  return GUITAR_INDEX.get(bookKey(c.rootPc, c.type)) ?? guitarShape(c.rootPc, c.type);
}

/** Ukulele shape for a basic chord in any key (library first, then the lowest voicing). */
export function ukuleleChord(symbol: string): FrettedShape | null {
  const c = basicChord(symbol);
  if (!c) return null;
  return UKULELE_INDEX.get(bookKey(c.rootPc, c.type)) ?? ukuleleShape(c.rootPc, c.type);
}
