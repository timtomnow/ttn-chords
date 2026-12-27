// Chord tagging on a beat grid: drop chords onto beats of a part whose lines
// already carry timing (lyric beats and/or chords), and fill a part from a beat
// with a repeating pattern written in bar-grid syntax. The edits behind the
// Chords mode of the Tag beats & chords page. Pure + unit-tested
// (chordTagging.test.ts): no React, no DB.
//
// A placed chord is an ordinary ChordEvent with `beat` AND `charIndex`, so it
// reads correctly in every view (plain Scroll, PDF, the editor's ChordPro):
//   - on a beat a lyric anchor already pins, it takes that syllable's column;
//   - otherwise its column is the Beats view's estimate for that beat
//     (`beatRow.makeInterp`), nudged onto the nearest letter, so it lands where
//     its dot was drawn.
// Lyric anchors are never removed — a chord on an anchored beat just sits on
// top of it, and deleting the chord brings the dot back.
//
// Which LINE a beat belongs to comes from `beatRow.lineSpans`: lines need
// timing first (tap lyric beats), which is why this mode follows Lyrics mode.

import { newId } from '@/lib/id';
import { snapBeats } from '@/lib/beatEdit';
import { beatStep, isSyllableAnchor, lineSpans, makeInterp, sectionEnd } from '@/lib/beatRow';
import { gridBarCount, gridToEvents } from '@/lib/chordGrid';
import { beatsToNumber, quarterBeatsPerBar } from '@/lib/timeline';
import type { ChordEvent, Section, TimeSignature } from '@/types';

const EPS = 1e-6;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

const isTimedChordAt = (beat: number) => (e: ChordEvent) =>
  e.chord.trim().length > 0 && e.beat !== undefined && near(beatsToNumber(e.beat), beat);

/** The chord (if any) on a beat of the section. */
export function chordAt(section: Section, beat: number): string | undefined {
  for (const l of section.lines) {
    const e = l.events.find(isTimedChordAt(beat));
    if (e) return e.chord;
  }
  return undefined;
}

/** Remove every chord whose beat falls in [from, to). Lyric anchors stay. */
export function clearChordsInRange(section: Section, from: number, to: number): Section {
  return {
    ...section,
    lines: section.lines.map((l) => ({
      ...l,
      events: l.events.filter((e) => {
        if (!e.chord.trim() || !e.beat) return true;
        const b = beatsToNumber(e.beat);
        return b < from - EPS || b >= to - EPS;
      }),
    })),
  };
}

/** Remove the chord on one beat. */
export function removeChordAt(section: Section, beat: number): Section {
  return {
    ...section,
    lines: section.lines.map((l) => ({
      ...l,
      events: l.events.filter((e) => !isTimedChordAt(beat)(e)),
    })),
  };
}

/** Snap an estimated column onto a letter of the lyric (or undefined: no lyric). */
function snapCol(lyric: string, est: number): number | undefined {
  if (!lyric.trim()) return undefined;
  let c = Math.min(Math.max(Math.round(est), 0), lyric.length - 1);
  if (/\s/.test(lyric[c])) {
    let f = c;
    while (f < lyric.length && /\s/.test(lyric[f])) f++;
    if (f < lyric.length) c = f;
    else while (c > 0 && /\s/.test(lyric[c])) c--;
  }
  return c;
}

export type ChordPlacement = { beat: number; chord: string };

/**
 * Place several chords at once (replacing any chord already on those beats).
 * Columns are estimated against the section as it was BEFORE these chords
 * went in, so a batch (a pattern fill) is consistent with what was on screen.
 * Beats outside every timed line's span are skipped. Returns the new section
 * and how many chords were placed.
 */
export function placeChords(
  section: Section,
  ts: TimeSignature,
  placements: ChordPlacement[],
): { section: Section; placed: number } {
  const step = beatStep(ts);
  let base = section;
  for (const p of placements) base = removeChordAt(base, p.beat);

  const spans = lineSpans(base, ts);
  const lineFor = (beat: number) =>
    base.lines.findIndex((l) => {
      const s = spans.get(l.id);
      return s && beat >= s.start - EPS && beat < s.end - EPS;
    });
  const interps = new Map<string, (b: number) => number>();
  const interpFor = (lineIndex: number) => {
    const line = base.lines[lineIndex];
    let f = interps.get(line.id);
    if (!f) {
      const s = spans.get(line.id)!;
      f = makeInterp(line, s.start, s.end, step);
      interps.set(line.id, f);
    }
    return f;
  };

  const adds = new Map<number, ChordEvent[]>();
  let placed = 0;
  for (const p of placements) {
    const li = lineFor(p.beat);
    if (li < 0 || !p.chord.trim()) continue;
    const line = base.lines[li];
    const anchor = line.events.find(
      (e) => isSyllableAnchor(e, line.lyric) && near(beatsToNumber(e.beat!), p.beat),
    );
    const charIndex = anchor ? anchor.charIndex : snapCol(line.lyric, interpFor(li)(p.beat));
    const list = adds.get(li) ?? [];
    list.push({
      id: newId(),
      chord: p.chord.trim(),
      ...(charIndex !== undefined ? { charIndex } : {}),
      beat: snapBeats(p.beat),
    });
    adds.set(li, list);
    placed++;
  }

  return {
    placed,
    section: {
      ...base,
      lines: base.lines.map((l, i) => (adds.has(i) ? { ...l, events: [...l.events, ...adds.get(i)!] } : l)),
    },
  };
}

/** Put one chord on one beat (replacing what's there). */
export function placeChord(section: Section, ts: TimeSignature, beat: number, chord: string) {
  return placeChords(section, ts, [{ beat, chord }]);
}

/** Length of one pass of a pattern, in quarter-note beats (0 if it has no bars). */
export function patternLength(grid: string, ts: TimeSignature): number {
  return gridBarCount(grid) * quarterBeatsPerBar(ts);
}

/**
 * Fill a part with a repeating pattern from `fromBeat` to the end of the part:
 * every chord already in that range is replaced; lyric anchors stay. The part's
 * end is where its timing ends (`beatRow.sectionEnd`), so lyric-tag the whole
 * part first.
 */
export function applyPattern(
  section: Section,
  ts: TimeSignature,
  fromBeat: number,
  grid: string,
): { section: Section; placed: number } {
  const len = patternLength(grid, ts);
  const events = gridToEvents(grid, ts);
  if (len <= 0 || !events.length) return { section, placed: 0 };
  const end = sectionEnd(section, ts);
  const cleared = clearChordsInRange(section, fromBeat, end);

  const placements: ChordPlacement[] = [];
  for (let k = 0; fromBeat + k * len < end - EPS; k++) {
    for (const e of events) {
      const b = fromBeat + k * len + beatsToNumber(e.beat!);
      if (b < end - EPS) placements.push({ beat: b, chord: e.chord });
    }
  }
  return placeChords(cleared, ts, placements);
}

/** Every beat step of the section in order, for keyboard/arrow navigation. */
export function sectionSteps(section: Section, ts: TimeSignature): number[] {
  const step = beatStep(ts);
  const end = sectionEnd(section, ts);
  const out: number[] = [];
  for (let k = 0; k * step < end - EPS; k++) out.push(k * step);
  return out;
}

/** Distinct chords used in the sections, in first-appearance (reading) order. */
export function usedChords(sections: Section[]): string[] {
  const seen = new Set<string>();
  for (const s of sections)
    for (const l of s.lines) {
      const evs = [...l.events].sort((a, b) => (a.charIndex ?? 1e9) - (b.charIndex ?? 1e9));
      for (const e of evs) {
        const c = e.chord.trim();
        if (c && c !== '.' && !seen.has(c)) seen.add(c);
      }
    }
  return [...seen];
}
