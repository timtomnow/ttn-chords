// Line timing: give every line of a part a LENGTH in beats — "most lines are two
// bars, this one is one, that one has a pickup" — instead of tapping each
// syllable. The edits behind the Lines mode of Tag beats & chords. Pure +
// unit-tested (lineTiming.test.ts): no React, no DB.
//
// Model (all derived from the stored timing layer, no schema change):
//   - a line's START is its earliest timed event — for a line laid out here, a
//     lyric anchor (`lib/lyricBeats.ts`) on its downbeat syllable. Words before
//     that syllable are a pickup: they show before the bar line and take the end
//     of the previous line's time;
//   - a line's LENGTH runs from its start to the next timed line's start, so
//     changing one line's length shifts every later line (chords included) and
//     never re-times the line itself;
//   - an INSTRUMENTAL line is a line with no lyric whose start is a beat-only
//     event (ChordPro `[@16]`) — bars with no words, between lyric lines;
//   - the last line's length needs a marker, because a part otherwise ends at
//     its last event's bar (`beatRow.sectionEnd`, `timeline.passLength`): an
//     empty-chord event after the last letter (`lyric[@31]`), on the part's
//     final beat step. It's not on a letter, so it never pins a column
//     (`beatRow.isSyllableAnchor`).
//
// Every edit is "compute the lengths, then `retime`": lines are laid end to end
// from the part's first start, each line's events moved by its own delta.

import { snapBeats } from '@/lib/beatEdit';
import { beatStep, sectionEnd } from '@/lib/beatRow';
import { newId } from '@/lib/id';
import { beatsToNumber } from '@/lib/timeline';
import type { ChordEvent, Line, Section, TimeSignature } from '@/types';

const EPS = 1e-6;

export type LineTime = {
  /** Section-relative beat the line starts on (its downbeat). */
  start: number;
  /** Beats until the next line starts (the part's end for the last line). */
  length: number;
  /** Lyric column of the start event — the downbeat syllable. */
  col: number;
  /** No lyric: bars without words. */
  instrumental: boolean;
};

const isOnLetter = (lyric: string, col: number | undefined) =>
  col !== undefined && col >= 0 && col < lyric.length && /\S/.test(lyric[col]);

function lineStart(line: Line): number | undefined {
  const bs = line.events.filter((e) => e.beat).map((e) => beatsToNumber(e.beat!));
  return bs.length ? Math.min(...bs) : undefined;
}

/** The part-end marker: a beat-only, letterless event after the line's start. */
function isEndMarker(line: Line, e: ChordEvent, start: number | undefined): boolean {
  return (
    !e.chord.trim() &&
    e.beat !== undefined &&
    !isOnLetter(line.lyric, e.charIndex) &&
    start !== undefined &&
    beatsToNumber(e.beat) > start + EPS
  );
}

/** First letter of a lyric (0 for an instrumental line). */
export function firstLetter(lyric: string): number {
  const m = /[\p{L}\p{N}]/u.exec(lyric) ?? /\S/.exec(lyric);
  return m ? m.index : 0;
}

/** Can this line take a length? Lyric lines yes; blank spacer lines only once timed. */
const timeable = (line: Line) => line.lyric.trim().length > 0;

/**
 * Each line's timing, or null for an untimed line (not laid out yet, or a
 * blank spacer between verses).
 */
export function lineTimes(section: Section, ts: TimeSignature): (LineTime | null)[] {
  const step = beatStep(ts);
  const starts = section.lines.map(lineStart);
  // Exact end: the marker (if any) says where the last beat step is; otherwise
  // the part's whole-bar length.
  let end = sectionEnd(section, ts);
  section.lines.forEach((l, i) => {
    for (const e of l.events) {
      if (isEndMarker(l, e, starts[i])) end = beatsToNumber(e.beat!) + step;
    }
  });

  return section.lines.map((line, i) => {
    const start = starts[i];
    if (start === undefined) return null;
    const next = starts.slice(i + 1).find((b) => b !== undefined);
    const first = line.events.find((e) => e.beat && Math.abs(beatsToNumber(e.beat) - start) < EPS);
    return {
      start,
      length: Math.max(0, (next ?? end) - start),
      col: first?.charIndex ?? 0,
      instrumental: !line.lyric.trim(),
    };
  });
}

/** Current lengths, one per line (undefined = untimed). */
export function lineLengths(section: Section, ts: TimeSignature): (number | undefined)[] {
  return lineTimes(section, ts).map((t) => t?.length);
}

/**
 * Lay the lines end to end with these lengths (undefined = leave the line
 * untimed). An untimed line given a length gets a start anchor — on `cols[i]`,
 * else its first letter. A timed line keeps all its events, moved by however
 * far its start moves; `cols[i]` moves its start event onto another syllable.
 * The part starts where its first timed line already starts (0 if none), and
 * the end marker is rewritten so the last line keeps its length.
 */
export function retime(
  section: Section,
  ts: TimeSignature,
  lengths: (number | undefined)[],
  cols: (number | undefined)[] = [],
): Section {
  const step = beatStep(ts);
  const starts = section.lines.map(lineStart);
  let cursor = starts.find((b) => b !== undefined) ?? 0;
  let lastTimed = -1;

  const lines = section.lines.map((line, i): Line => {
    const len = lengths[i];
    const old = starts[i];
    if (len === undefined) {
      // Not part of the layout. A timed line can't drop out (its events would
      // overlap the shifted lines), so callers always pass its length.
      return line;
    }
    const start = cursor;
    cursor += Math.max(step, len);
    lastTimed = i;
    const col = cols[i];

    if (old === undefined) {
      const at = col ?? firstLetter(line.lyric);
      return {
        ...line,
        events: [
          // A beat-less empty event here would be a stale marker — replace it.
          ...line.events.filter((e) => !(e.charIndex === at && !e.chord.trim() && !e.beat)),
          { id: newId(), chord: '', charIndex: at, beat: snapBeats(start) },
        ],
      };
    }

    const delta = start - old;
    let moved = false;
    const events = line.events
      .filter((e) => !isEndMarker(line, e, old))
      .map((e) => {
        if (!e.beat) return e;
        const b = beatsToNumber(e.beat);
        const shifted = Math.abs(delta) < EPS ? e : { ...e, beat: snapBeats(b + delta) };
        // Move the start event (the first one found) onto the chosen syllable.
        if (col !== undefined && !moved && Math.abs(b - old) < EPS) {
          moved = true;
          return { ...shifted, charIndex: col };
        }
        return shifted;
      });
    return { ...line, events };
  });

  if (lastTimed < 0) return { ...section, lines };

  // End marker: only when the part's natural end (last event's bar) differs
  // from the laid-out end and there's room for it after the last event.
  const end = cursor;
  const out: Section = { ...section, lines };
  const natural = sectionEnd(out, ts);
  const maxBeat = Math.max(
    ...lines.flatMap((l) => l.events.filter((e) => e.beat).map((e) => beatsToNumber(e.beat!))),
  );
  if (Math.abs(natural - end) > EPS && end - step > maxBeat + EPS) {
    const last = lines[lastTimed];
    lines[lastTimed] = {
      ...last,
      events: [...last.events, { id: newId(), chord: '', charIndex: last.lyric.length, beat: snapBeats(end - step) }],
    };
  }
  return { ...section, lines };
}

/** Set one line's length; every later line moves to follow it. */
export function setLineLength(section: Section, ts: TimeSignature, lineIndex: number, length: number): Section {
  const lengths = lineLengths(section, ts);
  if (lengths[lineIndex] === undefined) return section;
  lengths[lineIndex] = Math.max(beatStep(ts), length);
  return retime(section, ts, lengths);
}

/**
 * Lay out a whole part: every lyric line gets `length` beats (instrumental lines
 * keep theirs; blank spacer lines stay untimed). Each line keeps its downbeat
 * syllable, and its chords move with it.
 */
export function layoutPart(section: Section, ts: TimeSignature, length: number): Section {
  const current = lineTimes(section, ts);
  const lengths = section.lines.map((line, i) => {
    const t = current[i];
    if (t?.instrumental) return t.length;
    return timeable(line) ? length : t?.length;
  });
  return retime(section, ts, lengths);
}

/**
 * Make the syllable at `col` the line's downbeat (the words before it become a
 * pickup). An untimed line is laid out from here with `length` beats, slotted
 * in after the timed line before it — later lines move along.
 */
export function setLineStart(
  section: Section,
  ts: TimeSignature,
  lineIndex: number,
  col: number,
  length: number,
): Section {
  const line = section.lines[lineIndex];
  if (!line || !isOnLetter(line.lyric, col)) return section;
  const lengths = lineLengths(section, ts);
  if (lengths[lineIndex] === undefined) lengths[lineIndex] = length;
  const cols: (number | undefined)[] = [];
  cols[lineIndex] = col;
  return retime(section, ts, lengths, cols);
}

/** Insert an instrumental line (bars with no words) after `afterIndex`. */
export function insertInstrumental(
  section: Section,
  ts: TimeSignature,
  afterIndex: number,
  length: number,
): Section {
  const lengths = lineLengths(section, ts);
  const lines = [...section.lines];
  lines.splice(afterIndex + 1, 0, { id: newId(), lyric: '', events: [] });
  lengths.splice(afterIndex + 1, 0, length);
  return retime({ ...section, lines }, ts, lengths, []);
}

/** Remove an instrumental line; the lines after it move back. */
export function removeInstrumental(section: Section, ts: TimeSignature, lineIndex: number): Section {
  const line = section.lines[lineIndex];
  if (!line || line.lyric.trim()) return section;
  const lengths = lineLengths(section, ts);
  lengths.splice(lineIndex, 1);
  const lines = section.lines.filter((_, i) => i !== lineIndex);
  return retime({ ...section, lines }, ts, lengths);
}

/** Where a part's first line starts (where a progression fills from), or null. */
export function partStart(section: Section, ts: TimeSignature): number | null {
  const t = lineTimes(section, ts).find((x) => x !== null);
  return t ? t.start : null;
}
