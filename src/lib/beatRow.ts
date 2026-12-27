// Beat-row layout: the chord row of a chords-over-lyrics line, with bar lines
// and beat dots woven in — e.g.
//
//     |G   •     •   C   •  |
//      Amazing grace, how sweet
//
// Used by the "Beats" performance view (and meant for reports later). Pure +
// unit-tested (beatRow.test.ts): no React, no DB.
//
// Inputs are the stored timing layer, unchanged (no schema additions):
//   - a chord event's `charIndex` says WHERE it sits in the lyric and its `beat`
//     says WHEN it lands (quarter-note beats from the section start);
//   - a "lyric anchor" is an event with an EMPTY chord plus `charIndex` + `beat`
//     — it pins a syllable to a beat without changing the harmony (`[@2]` in
//     ChordPro). `lib/lyricBeats.ts` writes these.
//
// Every timed, anchored event is a (column, beat) fix point. Beat steps (one per
// quarter note in x/4, one per eighth in x/8 — `beatStep`) that have no event of
// their own are placed by linear interpolation between the fix points around
// them: an estimate, which becomes exact as soon as the syllable is anchored.
//
// The lyric is kept as written. The only change ever made to it is inserting
// padding where the chord row physically can't fit (a wide chord name or a run
// of dots over a short word) — spaces between words, '-' inside one — exactly
// what any chord sheet does when a chord is wider than its syllable.

import type { ChordEvent, Line, Section, TimeSignature } from '@/types';
import { beatsToNumber, quarterBeatsPerBar } from '@/lib/timeline';

const EPS = 1e-6;
/** Columns per beat step where there's no lyric to measure against. */
const CELL = 2;

export const BEAT_DOT = '•';
export const BAR_LINE = '|';

/** One run of the chord row, in display order. Concatenated `text` = the row. */
export type BeatRowSegment =
  | { kind: 'gap'; text: string }
  | { kind: 'bar'; text: string }
  | { kind: 'dot'; text: string; /** Section-relative beat this dot stands for. */ beat: number }
  | {
      kind: 'chord';
      text: string;
      /** The stored (untransposed) symbol. */
      chord: string;
      /** Section-relative beat, when the chord is timed. */
      beat?: number;
    };

export type BeatLineLayout = {
  row: BeatRowSegment[];
  /** The lyric as displayed (original text plus any inserted padding). */
  lyric: string;
  /**
   * For each character of `lyric`, its index in the ORIGINAL `Line.lyric`, or
   * null for inserted padding. Lets an editor map a tap back to a `charIndex`.
   */
  lyricCols: (number | null)[];
};

/** The beat-dot spacing in quarter-note beats: a quarter in x/4, an eighth in x/8. */
export function beatStep(ts: TimeSignature): number {
  return 4 / ts.unit;
}

/** Event with an empty chord, pinned to a syllable and a beat. */
export function isLyricAnchor(e: ChordEvent): boolean {
  return !e.chord.trim() && e.charIndex !== undefined && e.beat !== undefined;
}

/**
 * A lyric anchor that actually sits on a letter of `lyric`. Empty-chord timed
 * events that don't — the start of an instrumental (lyric-less) line, or a
 * part's end marker after the last letter (`lib/lineTiming.ts`) — carry timing
 * only: they must never pin a lyric column.
 */
export function isSyllableAnchor(e: ChordEvent, lyric: string): boolean {
  if (!isLyricAnchor(e)) return false;
  const c = e.charIndex as number;
  return c >= 0 && c < lyric.length && /\S/.test(lyric[c]);
}

const near = (a: number, b: number) => Math.abs(a - b) < EPS;
const onGrid = (x: number, size: number) => near(x / size, Math.round(x / size));

/** Plain text of a laid-out row (tests, debugging). */
export function rowText(layout: BeatLineLayout): string {
  return layout.row.map((s) => s.text).join('');
}

type Options = {
  /** Section-relative beat this line's span starts at (inclusive). */
  start: number;
  /** Section-relative beat it ends at (exclusive) — the next line's start. */
  end: number;
  step: number;
  barBeats: number;
  /** Chord symbol → displayed text (transpose / enharmonics). */
  display: (chord: string) => string;
};

type Token = {
  pos: number; // column in ORIGINAL lyric coordinates (may be fractional / negative)
  anchored: boolean; // must sit exactly over lyric column `pos`
  prefixBar: boolean; // a downbeat: draw `|` immediately before the glyph
  beat: number;
  glyph: BeatRowSegment | null; // null = a bare (closing) bar line
};

/**
 * Estimated lyric column for a section-relative beat on one line whose span is
 * [start, end): linear between the line's fix points (timed events anchored to
 * a lyric column), CELL columns per step beyond them. Shared by the layout and
 * by chord placement (`lib/chordTagging.ts`), so a chord dropped on an
 * un-anchored beat lands where its dot was drawn.
 */
export function makeInterp(
  line: Line,
  start: number,
  end: number,
  step: number,
): (beat: number) => number {
  const lyric = line.lyric;
  const L = lyric.length;
  const col = (e: ChordEvent) => Math.min(Math.max(e.charIndex ?? 0, 0), L);

  // ── Fix points: timed events anchored to a real lyric column ──
  const fixes: { col: number; beat: number }[] = [];
  if (lyric.trim()) {
    const raw = line.events
      .filter((e) => e.beat && e.charIndex !== undefined && (e.chord.trim() || isSyllableAnchor(e, lyric)))
      .map((e) => ({ col: col(e), beat: beatsToNumber(e.beat!) }))
      .sort((a, b) => a.beat - b.beat || a.col - b.col);
    for (const p of raw) {
      const last = fixes[fixes.length - 1];
      // Keep only points that move forward in BOTH time and space.
      if (!last || (p.beat > last.beat + EPS && p.col >= last.col)) fixes.push(p);
    }
  }

  const lyricEnd = lyric.trimEnd().length;
  return (b: number): number => {
    if (!fixes.length) return ((b - start) / step) * CELL;
    const first = fixes[0];
    if (b <= first.beat) {
      // Beats before the first fix point. If there are words before it (an
      // untagged pickup), park the dots to the LEFT of the words — we don't know
      // where in them the beats fall, and ". . . And I |G" reads correctly.
      const lead = lyric.slice(0, first.col).trim() ? 0 : first.col;
      return lead - ((first.beat - b) / step) * CELL;
    }
    for (let i = 0; i < fixes.length - 1; i++) {
      const a = fixes[i];
      const z = fixes[i + 1];
      if (b <= z.beat) return a.col + ((b - a.beat) / (z.beat - a.beat)) * (z.col - a.col);
    }
    const last = fixes[fixes.length - 1];
    if (end <= last.beat + EPS) return last.col + ((b - last.beat) / step) * CELL;
    const endCol = Math.max(lyricEnd, last.col + ((end - last.beat) / step) * CELL);
    return last.col + ((b - last.beat) / (end - last.beat)) * (endCol - last.col);
  };
}

/**
 * Lay out one line whose span on the section's beat axis is [start, end).
 * Returns null when the line carries no timing at all (render it plainly).
 */
export function layoutBeatLine(line: Line, opts: Options): BeatLineLayout | null {
  const { start, end, step, barBeats, display } = opts;
  if (!line.events.some((e) => e.beat)) return null;

  const lyric = line.lyric;
  const L = lyric.length;
  const col = (e: ChordEvent) => Math.min(Math.max(e.charIndex ?? 0, 0), L);
  const beatOf = (e: ChordEvent) => (e.beat ? beatsToNumber(e.beat) : undefined);
  const isChord = (e: ChordEvent) => e.chord.trim().length > 0;

  const interp = makeInterp(line, start, end, step);

  const isDownbeat = (b: number) => onGrid(b, barBeats);
  const tokens: Token[] = [];
  const anchoredLyric = lyric.trim().length > 0;

  // ── Chords (with or without a beat) ──
  const chords = line.events.filter(isChord);
  chords.forEach((e, i) => {
    const b = beatOf(e);
    const glyph: BeatRowSegment = { kind: 'chord', text: display(e.chord), chord: e.chord, beat: b };
    const anchored = e.charIndex !== undefined && anchoredLyric;
    let pos: number;
    if (anchored) pos = col(e);
    else if (b !== undefined) pos = interp(b);
    else pos = 1e9 + i; // untimed trailing chord: after everything
    tokens.push({
      pos,
      anchored,
      prefixBar: b !== undefined && isDownbeat(b) && b >= start - EPS && b < end - EPS,
      beat: b ?? Number.POSITIVE_INFINITY,
      glyph,
    });
  });

  // ── Beat steps not already claimed by a chord ──
  const chordBeats = chords.map(beatOf).filter((b): b is number => b !== undefined);
  const anchors = line.events.filter((e) => isSyllableAnchor(e, lyric));
  for (let k = Math.ceil((start - EPS) / step); k * step < end - EPS; k++) {
    const b = k * step;
    if (chordBeats.some((c) => near(c, b))) continue;
    const anchor = anchors.find((e) => near(beatOf(e) as number, b));
    tokens.push({
      pos: anchor ? col(anchor) : interp(b),
      anchored: Boolean(anchor),
      prefixBar: isDownbeat(b),
      beat: b,
      glyph: { kind: 'dot', text: BEAT_DOT, beat: b },
    });
  }

  // ── Closing bar line when the line's span ends on a bar boundary ──
  if (end > start + EPS && isDownbeat(end)) {
    tokens.push({ pos: interp(end), anchored: false, prefixBar: true, beat: end, glyph: null });
  }

  tokens.sort((a, b) => a.pos - b.pos || a.beat - b.beat);

  // ── Emit, left to right ──
  // Leading room for tokens left of column 0 (pickup dots, a bar before col 0).
  let minStart = 0;
  for (const t of tokens) {
    const s = Math.round(t.pos) - (t.prefixBar && t.glyph ? 1 : 0);
    if (s < minStart) minStart = s;
  }
  const lead = -minStart;

  const row: BeatRowSegment[] = [];
  let rowLen = 0;
  let outL = ' '.repeat(lead);
  const cols: (number | null)[] = Array(lead).fill(null);
  let li = 0; // next ORIGINAL lyric index not yet copied into outL

  const copyLyric = (to: number) => {
    for (let i = li; i < to; i++) {
      outL += lyric[i];
      cols.push(i);
    }
    li = Math.max(li, to);
  };
  const pad = (n: number, ch: string) => {
    outL += ch.repeat(n);
    for (let i = 0; i < n; i++) cols.push(null);
  };
  const push = (seg: BeatRowSegment) => {
    row.push(seg);
    rowLen += seg.text.length;
  };

  for (const t of tokens) {
    const barW = t.prefixBar ? 1 : 0;
    const glyphLen = t.glyph ? t.glyph.text.length : 0;
    const earliest = rowLen === 0 ? 0 : rowLen + 1; // one space between tokens
    const offset = t.glyph ? barW : 0; // where the glyph sits within the token

    let startCol: number;
    if (t.anchored && t.pos >= li) {
      const c = t.pos;
      startCol = outL.length + (c - li) - offset;
      if (startCol < earliest) {
        // Make room by padding the lyric — at the start of the word if that's
        // still ahead of us, else right at the column (inside a word: '-').
        let p = c;
        for (let q = c; q > li; q--) {
          if (/\s/.test(lyric[q - 1])) {
            p = q;
            break;
          }
        }
        const inWord = p > 0 && p < L && !/\s/.test(lyric[p - 1]) && !/\s/.test(lyric[p]);
        copyLyric(p);
        pad(earliest - startCol, inWord ? '-' : ' ');
        startCol = earliest;
      }
      copyLyric(c);
    } else {
      const want = outL.length + (Math.round(t.pos) - li) - offset;
      startCol = Math.max(earliest, want);
    }

    if (startCol > rowLen) push({ kind: 'gap', text: ' '.repeat(startCol - rowLen) });
    if (t.prefixBar) push({ kind: 'bar', text: BAR_LINE });
    if (t.glyph && glyphLen) push(t.glyph);
  }
  copyLyric(L);

  return { row, lyric: outL, lyricCols: cols };
}

/** A timed line's span on its section's beat axis: [start, end). */
export type LineSpan = { start: number; end: number };

/**
 * Where each line sits on the section's beat axis. A timed line runs from its
 * first timed event to the next timed line's first event; the first timed line
 * starts at beat 0 (so a pickup bar shows), the last ends at the section's
 * length (its last event's bar, rounded up). Untimed lines are absent.
 */
export function lineSpans(section: Section, ts: TimeSignature): Map<string, LineSpan> {
  const out = new Map<string, LineSpan>();
  const firsts = section.lines.map((l) => {
    const bs = l.events.filter((e) => e.beat).map((e) => beatsToNumber(e.beat!));
    return bs.length ? Math.min(...bs) : undefined;
  });
  const end = sectionEnd(section, ts);

  let seenTimed = false;
  section.lines.forEach((line, i) => {
    const first = firsts[i];
    if (first === undefined) return;
    const start = seenTimed ? first : 0;
    seenTimed = true;
    const nextFirst = firsts.slice(i + 1).find((b) => b !== undefined);
    out.set(line.id, { start, end: Math.max(start, nextFirst ?? end) });
  });
  return out;
}

/** A section's single-pass length: its last timed event's bar, rounded up. */
export function sectionEnd(section: Section, ts: TimeSignature): number {
  const barBeats = quarterBeatsPerBar(ts);
  const all = section.lines.flatMap((l) =>
    l.events.filter((e) => e.beat).map((e) => beatsToNumber(e.beat!)),
  );
  const maxBeat = all.length ? Math.max(...all) : 0;
  return Math.max(1, Math.ceil((maxBeat + EPS) / barBeats)) * barBeats;
}

/** Lay out every line of one section (see `lineSpans`). Untimed lines map to null. */
export function layoutSectionBeats(
  section: Section,
  ts: TimeSignature,
  display: (chord: string) => string,
): Map<string, BeatLineLayout | null> {
  const out = new Map<string, BeatLineLayout | null>();
  const step = beatStep(ts);
  const barBeats = quarterBeatsPerBar(ts);
  const spans = lineSpans(section, ts);
  for (const line of section.lines) {
    const span = spans.get(line.id);
    out.set(line.id, span ? layoutBeatLine(line, { ...span, step, barBeats, display }) : null);
  }
  return out;
}
