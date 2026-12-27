// Sing-along lyric tagging: sing (or speak) the lyric along with the metronome
// and tap once per word. Taps that land on the CAPTURE grid (1/8 by default)
// become lyric anchors (lib/lyricBeats.ts) on that word's first letter; taps
// clearly between grid lines are passed over, and the layout estimates those
// words between their pinned neighbours — the same "not every word needs a
// beat" model as manual tagging. Every word is still tapped, so the app always
// knows which word you're on. The fast way to time a whole song — the
// one-syllable-at-a-time editing in Tag beats & chords is for fixing it after.
// Pure + unit-tested (singAlong.test.ts): no React, no audio.
//
// Words split on whitespace AND hyphens/dashes, so "hey-ey-ey-ey" is four taps.
//
// Turning taps into beats (all quarter-note beats; taps are transport positions
// measured from the end of the count-in, so a pickup sung during the count-in
// is negative):
//   - a tap is CAPTURED when it lies within 30% of a grid step of a grid line
//     (at 1/8 and 100 BPM, ±90 ms); otherwise the word is left unpinned. Two
//     taps captured to the same line: only the closer one keeps it;
//   - PART takes: the part's beat 0 is the start of the bar holding its first
//     word, so a pickup lands late in bar 1. If the part already has timed
//     chords, the whole take is shifted by whole bars to agree with them;
//   - LINE takes (redo one line): the first word keeps the line's existing start
//     beat and the rest follow at the sung spacing.
// Existing lyric anchors are replaced only on lines that received taps.

import { newId } from '@/lib/id';
import { snapBeats } from '@/lib/beatEdit';
import { isSyllableAnchor } from '@/lib/beatRow';
import { beatsToNumber, quarterBeatsPerBar } from '@/lib/timeline';
import type { ChordEvent, Section, TimeSignature } from '@/types';

const EPS = 1e-6;

/** One word to tap: where its first letter is. */
export type SingToken = { sectionIndex: number; lineIndex: number; col: number; text: string };

/** A tapped word: `pos` = transport beats since the end of the count-in. */
export type SingTap = { token: SingToken; pos: number };

/** Split a lyric into tappable words: whitespace and hyphens/dashes separate. */
export function lyricWords(lyric: string): { col: number; text: string }[] {
  const out: { col: number; text: string }[] = [];
  const re = /[^\s\-‐–—]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(lyric)) !== null) {
    const lead = m[0].search(/[\p{L}\p{N}]/u);
    if (lead < 0) continue; // punctuation only, e.g. "(" or "…"
    out.push({ col: m.index + lead, text: m[0] });
  }
  return out;
}

/** The words to tap, in order, for the chosen parts (or one line of one part). */
export function singTokens(
  sections: Section[],
  scope: { sectionIndices: number[] } | { sectionIndex: number; lineIndex: number },
): SingToken[] {
  const out: SingToken[] = [];
  const push = (si: number, li: number) => {
    for (const w of lyricWords(sections[si].lines[li].lyric)) {
      out.push({ sectionIndex: si, lineIndex: li, ...w });
    }
  };
  if ('sectionIndices' in scope) {
    for (const si of [...scope.sectionIndices].sort((a, b) => a - b)) {
      sections[si]?.lines.forEach((_, li) => push(si, li));
    }
  } else if (sections[scope.sectionIndex]?.lines[scope.lineIndex]) {
    push(scope.sectionIndex, scope.lineIndex);
  }
  return out;
}

/** Share of a grid step a tap may miss a grid line by and still be captured. */
export const CAPTURE_TOLERANCE = 0.3;

/**
 * Each tap's nearest grid line (`ref`, always set — used to place the take) and
 * its captured beat (`beat`, undefined when the tap fell between grid lines or
 * lost a same-line tie to a closer tap).
 */
export function captureTaps(xs: number[], grid: number): { ref: number; beat?: number }[] {
  const step = 4 / grid;
  const tol = step * CAPTURE_TOLERANCE;
  const out = xs.map((x) => {
    const ref = Math.round(x / step) * step;
    return { ref, beat: Math.abs(x - ref) <= tol + EPS ? ref : undefined, miss: Math.abs(x - ref) };
  });
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    if (a.beat !== undefined && b.beat !== undefined && Math.abs(a.beat - b.beat) < EPS) {
      if (b.miss < a.miss) a.beat = undefined;
      else b.beat = undefined;
    }
  }
  return out.map(({ ref, beat }) => ({ ref, beat }));
}

/** Index of the word (by start column) containing `col`, or -1. */
function wordAt(cols: number[], col: number): number {
  let k = -1;
  for (let i = 0; i < cols.length; i++) if (cols[i] <= col) k = i;
  return k;
}

/** Whole-bar shift that best lines a take up with the part's timed chords. */
function chordShift(
  section: Section,
  taps: SingTap[],
  beats: (number | undefined)[],
  bar: number,
): number {
  const diffs: number[] = [];
  section.lines.forEach((line, li) => {
    const idx = taps
      .map((t, i) => (t.token.lineIndex === li && beats[i] !== undefined ? i : -1))
      .filter((i) => i >= 0);
    if (!idx.length) return;
    const cols = idx.map((i) => taps[i].token.col);
    for (const e of line.events) {
      if (!e.chord.trim() || !e.beat || e.charIndex === undefined) continue;
      const k = wordAt(cols, e.charIndex);
      if (k >= 0) diffs.push(beatsToNumber(e.beat) - (beats[idx[k]] as number));
    }
  });
  if (!diffs.length) return 0;
  diffs.sort((a, b) => a - b);
  return Math.round(diffs[Math.floor(diffs.length / 2)] / bar) * bar;
}

/** Earliest timed event on a line (its current start), if any. */
function lineStart(section: Section, lineIndex: number): number | undefined {
  const bs = section.lines[lineIndex].events.filter((e) => e.beat).map((e) => beatsToNumber(e.beat!));
  return bs.length ? Math.min(...bs) : undefined;
}

/** Can this line be re-sung on its own? Only if it already has a start beat. */
export function canResingLine(section: Section, lineIndex: number): boolean {
  return lineStart(section, lineIndex) !== undefined;
}

/**
 * Write a take into the sections. `mode` 'line' keeps the line's start beat
 * (see header); `grid` is the capture grid (8 = eighth notes). Returns new
 * sections plus how many words were pinned.
 */
export function applySingAlong(
  sections: Section[],
  taps: SingTap[],
  tsOf: (s: Section) => TimeSignature,
  mode: 'parts' | 'line',
  grid = 8,
): { sections: Section[]; tagged: number } {
  let tagged = 0;
  const next = sections.map((section, si) => {
    const mine = taps.filter((t) => t.token.sectionIndex === si);
    if (!mine.length) return section;
    const bar = quarterBeatsPerBar(tsOf(section));
    const caps = captureTaps(
      mine.map((t) => t.pos),
      grid,
    );
    const refs = caps.map((c) => c.ref);

    // Placement offset for the take: positions are relative to the first word.
    let offset: number;
    if (mode === 'line') {
      offset = (lineStart(section, mine[0].token.lineIndex) ?? 0) - refs[0];
    } else {
      offset = -Math.floor((refs[0] + EPS) / bar) * bar;
      const placed = caps.map((c) => (c.beat === undefined ? undefined : c.beat + offset));
      offset += chordShift(section, mine, placed, bar);
      const lowest = Math.min(...refs) + offset;
      if (lowest < -EPS) offset += Math.ceil(-lowest / bar) * bar;
    }
    const beats = caps.map((c) => (c.beat === undefined ? undefined : c.beat + offset));

    const touched = new Set(mine.map((t) => t.token.lineIndex));
    const adds = new Map<number, ChordEvent[]>();
    mine.forEach((t, i) => {
      const b = beats[i];
      if (b === undefined || b < -EPS) return;
      const list = adds.get(t.token.lineIndex) ?? [];
      list.push({ id: newId(), chord: '', charIndex: t.token.col, beat: snapBeats(b) });
      adds.set(t.token.lineIndex, list);
      tagged++;
    });

    return {
      ...section,
      lines: section.lines.map((l, li) =>
        touched.has(li)
          ? // Syllable anchors only: a part-end marker (lib/lineTiming) survives a take.
            { ...l, events: [...l.events.filter((e) => !isSyllableAnchor(e, l.lyric)), ...(adds.get(li) ?? [])] }
          : l,
      ),
    };
  });
  return { sections: next, tagged };
}
