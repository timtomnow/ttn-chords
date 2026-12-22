// Sing-along lyric tagging: sing (or speak) the lyric along with the metronome
// and tap once per word; every tap becomes a lyric anchor (lib/lyricBeats.ts)
// on that word's first letter. The fast way to time a whole song — the
// one-syllable-at-a-time editing in Tag beats & chords is for fixing it after.
// Pure + unit-tested (singAlong.test.ts): no React, no audio.
//
// Words split on whitespace AND hyphens/dashes, so "hey-ey-ey-ey" is four taps.
//
// Turning taps into beats (all quarter-note beats; taps are transport positions
// measured from the end of the count-in, so a pickup sung during the count-in
// is negative):
//   - snap each tap to the grid (1/8 by default), forcing strictly increasing;
//   - PART takes: the part's beat 0 is the start of the bar holding its first
//     word, so a pickup lands late in bar 1. If the part already has timed
//     chords, the whole take is shifted by whole bars to agree with them;
//   - LINE takes (redo one line): the first word keeps the line's existing start
//     beat and the rest follow at the sung spacing.
// Existing lyric anchors are replaced only on lines that received taps.

import { newId } from '@/lib/id';
import { snapBeats } from '@/lib/beatEdit';
import { isLyricAnchor } from '@/lib/beatRow';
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

/** Snap to 1/grid notes, forcing each value strictly after the previous one. */
function snapIncreasing(xs: number[], grid: number): number[] {
  const step = 4 / grid;
  const out: number[] = [];
  for (const x of xs) {
    let v = Math.round(x / step) * step;
    const prev = out[out.length - 1];
    if (prev !== undefined && v <= prev + EPS) v = prev + step / 2;
    out.push(v);
  }
  return out;
}

/** Index of the word (by start column) containing `col`, or -1. */
function wordAt(cols: number[], col: number): number {
  let k = -1;
  for (let i = 0; i < cols.length; i++) if (cols[i] <= col) k = i;
  return k;
}

/** Whole-bar shift that best lines a take up with the part's timed chords. */
function chordShift(section: Section, taps: SingTap[], beats: number[], bar: number): number {
  const diffs: number[] = [];
  section.lines.forEach((line, li) => {
    const idx = taps.map((t, i) => (t.token.lineIndex === li ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    const cols = idx.map((i) => taps[i].token.col);
    for (const e of line.events) {
      if (!e.chord.trim() || !e.beat || e.charIndex === undefined) continue;
      const k = wordAt(cols, e.charIndex);
      if (k >= 0) diffs.push(beatsToNumber(e.beat) - beats[idx[k]]);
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
 * (see header). Returns new sections plus how many words were tagged.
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
    const snapped = snapIncreasing(
      mine.map((t) => t.pos),
      grid,
    );

    let beats: number[];
    if (mode === 'line') {
      const start = lineStart(section, mine[0].token.lineIndex) ?? 0;
      beats = snapped.map((b) => start + (b - snapped[0]));
    } else {
      const origin = Math.floor((snapped[0] + EPS) / bar) * bar;
      beats = snapped.map((b) => b - origin);
      const shift = chordShift(section, mine, beats, bar);
      const lowest = Math.min(...beats) + shift;
      beats = beats.map((b) => b + shift + (lowest < -EPS ? Math.ceil(-lowest / bar) * bar : 0));
    }

    const touched = new Set(mine.map((t) => t.token.lineIndex));
    const adds = new Map<number, ChordEvent[]>();
    mine.forEach((t, i) => {
      if (beats[i] < -EPS) return;
      const list = adds.get(t.token.lineIndex) ?? [];
      list.push({ id: newId(), chord: '', charIndex: t.token.col, beat: snapBeats(beats[i]) });
      adds.set(t.token.lineIndex, list);
      tagged++;
    });

    return {
      ...section,
      lines: section.lines.map((l, li) =>
        touched.has(li)
          ? { ...l, events: [...l.events.filter((e) => !isLyricAnchor(e)), ...(adds.get(li) ?? [])] }
          : l,
      ),
    };
  });
  return { sections: next, tagged };
}
