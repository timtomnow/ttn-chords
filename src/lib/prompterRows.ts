// Rows for the Prompter performance view: the song in performance order as a
// list of chord/beat rows (with the lyric under each), each with its absolute
// beat span on the song timeline, so the view can roll from one row to the next
// exactly when the music does.
//
// Two ways to cut the song into rows:
//   - "song lines" (`barsPerRow: null`) — one row per authored lyric line, using
//     the same spans as the Beats view (`lib/beatRow.ts` `lineSpans`), so a
//     pickup starts its own row mid-bar;
//   - fixed N bars per row — ignore the authored line breaks and cut every part
//     into N-bar rows. Each lyric syllable goes with the row its beat lands in;
//     a lyric line crossing a row boundary is split at the word nearest that
//     boundary (never moving a tagged syllable to the wrong row), and the new
//     row's first word is pinned to the beat the Beats view would have drawn it
//     at, so the split row still lines up.
//
// Rows never cross a part boundary (each part restarts its own bar count, can
// change time signature, and gets a label). A part with no beat timing at all
// gets one row per lyric line, one bar each — the same guess `lib/timeline.ts`
// makes for its length. Untimed lyric lines inside a timed part have no place
// on the beat axis and are left out.
//
// Pure + unit-tested (prompterRows.test.ts). No React, no DB.

import type { Beats, ChordEvent, Line, Section, TimeSignature } from '@/types';
import {
  beatStep,
  layoutBeatLine,
  lineSpans,
  makeInterp,
  type BeatLineLayout,
} from '@/lib/beatRow';
import { beatsToNumber, quarterBeatsPerBar, type Timeline } from '@/lib/timeline';
import { occurrenceLabel } from '@/lib/song';

const EPS = 1e-6;

export type PrompterRow = {
  /** Unique per placement (a repeated part yields several rows per line). */
  key: string;
  /** Index into `Timeline.sections` (performance order). */
  slotIndex: number;
  /** Repeat pass within the slot (0-based). */
  repetition: number;
  /** Absolute song beats this row covers: [start, end). */
  start: number;
  end: number;
  /** Absolute beat of the pass's section-relative 0 — add to a segment's `beat`. */
  offset: number;
  layout: BeatLineLayout;
  /** The part's name, on the first row of each pass. */
  label?: string;
  /** Display width in monospace columns (longer of chord row and lyric). */
  width: number;
};

export type PrompterOptions = {
  /** Bars per row, or null for the song's own lines. */
  barsPerRow: number | null;
  /** Chord symbol → displayed text, given the slot's own transpose. */
  display: (chord: string, slotTranspose: number) => string;
};

/** One row of a part, before it's placed on the song timeline. */
export type SectionRow = { start: number; end: number; line: Line };

const toBeats = (x: number): Beats => ({ n: Math.round(x * 96), d: 96 });

/** Build every row of the song, in play order. */
export function buildPrompterRows(timeline: Timeline, opts: PrompterOptions): PrompterRow[] {
  const rows: PrompterRow[] = [];
  timeline.sections.forEach((span, slotIndex) => {
    const ts = span.timeSignature;
    const step = beatStep(ts);
    const barBeats = span.barBeats;
    const display = (c: string) => opts.display(c, span.transpose);
    const parts = sectionRows(span.section, ts, span.passBeats, opts.barsPerRow);
    const layouts = parts.map((p) =>
      layoutBeatLine(p.line, { start: p.start, end: p.end, step, barBeats, display }),
    );
    const reps = span.passBeats > 0 ? Math.max(1, Math.round(span.lengthBeats / span.passBeats)) : 1;
    const base = occurrenceLabel(timeline.sections, slotIndex);
    for (let rep = 0; rep < reps; rep++) {
      const offset = span.startBeat + rep * span.passBeats;
      parts.forEach((p, i) => {
        const layout = layouts[i];
        if (!layout) return;
        const chordCols = layout.row.reduce((n, s) => n + s.text.length, 0);
        rows.push({
          key: `${slotIndex}:${rep}:${i}`,
          slotIndex,
          repetition: rep,
          start: offset + p.start,
          end: offset + p.end,
          offset,
          layout,
          label: i === 0 ? (reps > 1 ? `${base} · ${rep + 1}/${reps}` : base) : undefined,
          width: Math.max(chordCols, layout.lyric.length),
        });
      });
    }
  });
  return rows;
}

/**
 * Cut one part into rows (section-relative beats). Every returned line carries
 * a timing event at its row start so it always lays out, even a bar that's
 * just held.
 */
export function sectionRows(
  section: Section,
  ts: TimeSignature,
  passBeats: number,
  barsPerRow: number | null,
): SectionRow[] {
  const barBeats = quarterBeatsPerBar(ts);
  const spans = lineSpans(section, ts);

  // Untimed part: one bar per lyric line, untimed chords kept over their syllables.
  if (spans.size === 0) {
    const lines = section.lines.filter((l) => l.lyric.trim());
    if (!lines.length) return [{ start: 0, end: passBeats, line: blankLine(`${section.id}:blank`, 0) }];
    return lines.map((l, i) => ({
      start: i * barBeats,
      end: (i + 1) * barBeats,
      line: {
        id: `${section.id}:${l.id}`,
        lyric: l.lyric,
        events: [timingEvent(`${l.id}:t`, i * barBeats), ...l.events.filter((e) => !e.beat)],
      },
    }));
  }

  if (barsPerRow === null) {
    return section.lines.flatMap((l) => {
      const span = spans.get(l.id);
      return span ? [{ start: span.start, end: span.end, line: l }] : [];
    });
  }

  return chunkRows(section, ts, passBeats, Math.max(1, barsPerRow) * barBeats);
}

function timingEvent(id: string, beat: number): ChordEvent {
  return { id, chord: '', beat: toBeats(beat) };
}
function blankLine(id: string, beat: number): Line {
  return { id, lyric: '', events: [timingEvent(`${id}:t`, beat)] };
}

type Chunk = { lyric: string; events: ChordEvent[] };

function chunkRows(section: Section, ts: TimeSignature, passBeats: number, chunkLen: number): SectionRow[] {
  const step = beatStep(ts);
  const spans = lineSpans(section, ts);
  const count = Math.max(1, Math.ceil((passBeats - EPS) / chunkLen));
  const chunkOf = (b: number) => Math.min(count - 1, Math.max(0, Math.floor((b + EPS) / chunkLen)));
  const chunks: Chunk[] = Array.from({ length: count }, () => ({ lyric: '', events: [] }));

  for (const line of section.lines) {
    const span = spans.get(line.id);
    if (!span) continue;
    const { start: s, end: e } = span;
    const lyric = line.lyric;
    const L = lyric.length;
    const interp = makeInterp(line, s, e, step);

    // Row boundaries strictly inside this line's span → lyric cut columns.
    const firstChunk = chunkOf(s);
    const cuts: number[] = [];
    for (let k = firstChunk + 1; k * chunkLen < e - EPS; k++) {
      const b = k * chunkLen;
      if (b <= s + EPS) continue;
      cuts.push(Math.max(cuts[cuts.length - 1] ?? 0, cutColumn(line, b, interp(b))));
    }
    // Piece j = lyric[bounds[j], bounds[j+1]) goes to chunk firstChunk + j.
    const bounds = [0, ...cuts, L];

    const pieceOf = (col: number) => {
      for (let j = 0; j < bounds.length - 1; j++) {
        if (col < bounds[j + 1] || j === bounds.length - 2) return j;
      }
      return 0;
    };

    // Each piece's text (leading space dropped) and where it lands in its chunk.
    const placed = bounds.slice(0, -1).map((a, j) => {
      const raw = lyric.slice(a, bounds[j + 1]);
      const text = raw.replace(/^\s+/, '').replace(/\s+$/, '');
      const lead = raw.length - raw.replace(/^\s+/, '').length;
      const chunk = chunks[Math.min(count - 1, firstChunk + j)];
      let offset = chunk.lyric.length;
      if (text) {
        if (chunk.lyric) {
          chunk.lyric += ' ';
          offset += 1;
        }
        chunk.lyric += text;
      }
      return { a, lead, offset, text, chunk, k: Math.min(count - 1, firstChunk + j) };
    });

    const localCol = (col: number, j: number): number | undefined => {
      const p = placed[j];
      const c = col - p.a - p.lead;
      return p.text && c >= 0 && c <= p.text.length ? p.offset + c : undefined;
    };

    for (const ev of line.events) {
      const beat = ev.beat ? beatsToNumber(ev.beat) : undefined;
      const k = beat !== undefined ? chunkOf(beat) : ev.charIndex !== undefined ? placed[pieceOf(ev.charIndex)].k : firstChunk;
      const j = placed.findIndex((p) => p.k === k);
      const { charIndex: ci, ...rest } = ev;
      const local = ci !== undefined && j >= 0 && pieceOf(ci) === j ? localCol(ci, j) : undefined;
      chunks[k].events.push(local !== undefined ? { ...rest, charIndex: local } : rest);
    }

    // A continuation piece starts mid-line: pin its first word to the beat the
    // line's interpolation put it at, so the split row's dots stay aligned.
    placed.forEach((p, j) => {
      if (j === 0 || !p.text) return;
      const col = p.offset; // first letter of the piece in its chunk
      const taken = p.chunk.events.some((x) => x.charIndex === col && x.beat);
      if (taken) return;
      const kStart = p.k * chunkLen;
      const kEnd = Math.min(passBeats, (p.k + 1) * chunkLen);
      const b = invert(interp, p.a + p.lead, s, e);
      const clamped = Math.min(Math.max(b, kStart), kEnd - EPS);
      p.chunk.events.push({ id: `${line.id}:cut${j}`, chord: '', charIndex: col, beat: toBeats(clamped) });
    });
  }

  return chunks.map((c, k) => {
    const start = k * chunkLen;
    const end = Math.min(passBeats, (k + 1) * chunkLen);
    const id = `${section.id}:c${k}`;
    return { start, end, line: { id, lyric: c.lyric, events: [timingEvent(`${id}:t`, start), ...c.events] } };
  });
}

/**
 * Where to split a lyric line at a row boundary: the start of the word nearest
 * the interpolated column `est`, but never so a tagged syllable lands in the
 * wrong row (everything timed before the boundary stays left of the cut,
 * everything at/after it right of it).
 */
export function cutColumn(line: Line, boundary: number, est: number): number {
  const lyric = line.lyric;
  const L = lyric.length;
  let lo = 0;
  let hi = L;
  for (const e of line.events) {
    if (!e.beat || e.charIndex === undefined || e.charIndex >= L) continue;
    const b = beatsToNumber(e.beat);
    if (b < boundary - EPS) lo = Math.max(lo, e.charIndex + 1);
    else hi = Math.min(hi, e.charIndex);
  }
  if (lo > hi) return Math.min(Math.max(Math.round(est), 0), L);
  let best: number | null = null;
  for (let p = lo; p <= hi; p++) {
    const wordStart = p === L || ((p === 0 || /\s/.test(lyric[p - 1])) && /\S/.test(lyric[p]));
    if (!wordStart) continue;
    if (best === null || Math.abs(p - est) < Math.abs(best - est)) best = p;
  }
  return best ?? Math.min(Math.max(Math.round(est), lo), hi);
}

/** Smallest beat in [lo, hi] whose interpolated column reaches `col`. */
function invert(f: (b: number) => number, col: number, lo: number, hi: number): number {
  if (f(lo) >= col) return lo;
  let a = lo;
  let z = hi;
  for (let i = 0; i < 40; i++) {
    const m = (a + z) / 2;
    if (f(m) >= col) z = m;
    else a = m;
  }
  return z;
}

/** Index of the row that holds absolute beat `beat` (clamped to the song). */
export function rowAt(rows: PrompterRow[], beat: number): number {
  if (!rows.length) return -1;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (rows[m].start <= beat + EPS) lo = m;
    else hi = m - 1;
  }
  return lo;
}

/**
 * The beat glyph lit at absolute beat `beat` on `row`: the latest timed chord or
 * dot at or before it (section-relative beat on the segment), or undefined
 * before the row's first beat.
 */
export function litBeat(row: PrompterRow, beat: number): number | undefined {
  const rel = beat - row.offset;
  let best: number | undefined;
  for (const seg of row.layout.row) {
    if ((seg.kind !== 'dot' && seg.kind !== 'chord') || seg.beat === undefined) continue;
    if (seg.beat <= rel + EPS && (best === undefined || seg.beat > best)) best = seg.beat;
  }
  return best;
}
