// Tag lyric syllables to beats ("lyric anchors"), the edits behind the Tag
// lyric beats page. Pure + unit-tested (lyricBeats.test.ts).
//
// A lyric anchor is an ordinary ChordEvent with an EMPTY chord plus `charIndex`
// + `beat` (ChordPro `[@beat]`), so no schema change: it round-trips through
// the editor, and playback already treats it as a timing dot that never
// interrupts the sound (`chordCues.isTimingDot`). `lib/beatRow.ts` uses anchors
// as exact fix points for the beat dots.
//
// Workflow: read through the lyric and tap each syllable that lands on a beat —
// before or after the chords are tagged (lyrics-first is how a pasted lyric gets
// timing for chord tagging). Each tap takes the "cursor" beat — the
// step after the previous tap — provided that beat fits between the timed
// events around the tapped syllable; otherwise it takes the first step after
// the timed event just before it. Steps already owned by a chord are skipped.

import { newId } from '@/lib/id';
import { snapBeats } from '@/lib/beatEdit';
import { isLyricAnchor } from '@/lib/beatRow';
import { beatsToNumber } from '@/lib/timeline';
import type { Section } from '@/types';

const EPS = 1e-6;

type Timed = { line: number; col: number; beat: number; chord: boolean };

/** Every timed event of the section in reading order (line, then column). */
function timedInReadingOrder(section: Section): Timed[] {
  const out: Timed[] = [];
  section.lines.forEach((l, line) => {
    for (const e of l.events) {
      if (!e.beat) continue;
      out.push({
        line,
        col: e.charIndex ?? Number.POSITIVE_INFINITY,
        beat: beatsToNumber(e.beat),
        chord: e.chord.trim().length > 0,
      });
    }
  });
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

export type PlaceResult =
  | { ok: true; section: Section; beat: number; eventId: string }
  | { ok: false; error: string };

/**
 * Anchor the syllable at (`lineIndex`, `col`) to a beat. `cursor` is the beat
 * the previous tap pointed to next (null = none yet); `step` is the beat-step
 * size in quarter-note beats.
 */
export function placeLyricBeat(
  section: Section,
  lineIndex: number,
  col: number,
  cursor: number | null,
  step: number,
): PlaceResult {
  const line = section.lines[lineIndex];
  if (!line || col < 0 || col >= line.lyric.length || !line.lyric[col].trim()) {
    return { ok: false, error: 'Tap a letter in the lyric.' };
  }
  if (line.events.some((e) => e.charIndex === col && e.chord.trim())) {
    return { ok: false, error: 'That syllable already has a chord.' };
  }

  const timed = timedInReadingOrder(section);
  const before = (t: Timed) => t.line < lineIndex || (t.line === lineIndex && t.col < col);
  const prev = timed.filter(before).pop();
  const next = timed.find((t) => !before(t) && !(t.line === lineIndex && t.col === col));
  const lo = prev ? prev.beat : Number.NEGATIVE_INFINITY;
  const hi = next ? next.beat : Number.POSITIVE_INFINITY;

  let beat: number;
  if (cursor !== null && cursor > lo + EPS && cursor < hi - EPS) beat = cursor;
  else if (prev) beat = prev.beat + step;
  else if (next) beat = next.beat - step; // a pickup before the first timed beat
  else beat = cursor ?? 0; // nothing timed yet: start at bar 1 (or where Skip moved to)

  if (beat < -EPS || beat > hi - EPS) {
    return {
      ok: false,
      error: 'No beat left between the chords around that syllable — try a smaller step.',
    };
  }

  const eventId = newId();
  const lines = section.lines.map((l, i) =>
    i !== lineIndex
      ? l
      : {
          ...l,
          // A beat-less empty event at this column would be a stale marker — replace it.
          events: [
            ...l.events.filter((e) => !(e.charIndex === col && !e.chord.trim())),
            { id: eventId, chord: '', charIndex: col, beat: snapBeats(beat) },
          ],
        },
  );
  return { ok: true, section: { ...section, lines }, beat, eventId };
}

/** Remove a lyric anchor by event id (chords are never touched). */
export function removeLyricBeat(section: Section, eventId: string): Section {
  return {
    ...section,
    lines: section.lines.map((l) => ({
      ...l,
      events: l.events.filter((e) => !(e.id === eventId && isLyricAnchor(e))),
    })),
  };
}

/** Remove every lyric anchor in the section. */
export function clearLyricBeats(section: Section): Section {
  return {
    ...section,
    lines: section.lines.map((l) => ({ ...l, events: l.events.filter((e) => !isLyricAnchor(e)) })),
  };
}

/** The beat after `beat`, skipping steps a chord already sits on. */
export function nextCursor(section: Section, beat: number, step: number): number {
  const chordBeats = section.lines.flatMap((l) =>
    l.events.filter((e) => e.beat && e.chord.trim()).map((e) => beatsToNumber(e.beat!)),
  );
  let c = beat + step;
  while (chordBeats.some((b) => Math.abs(b - c) < EPS)) c += step;
  return c;
}

/** Human label for a section-relative beat, e.g. "bar 2 · beat 3½". */
export function beatLabel(beat: number, barBeats: number, step: number): string {
  const bar = Math.floor((beat + EPS) / barBeats) + 1;
  const within = (beat - (bar - 1) * barBeats) / step + 1;
  const whole = Math.floor(within + EPS);
  const frac = within - whole;
  const fracLabel = Math.abs(frac) < EPS ? '' : Math.abs(frac - 0.5) < EPS ? '½' : `+${frac.toFixed(2)}`;
  return `bar ${bar} · beat ${whole}${fracLabel}`;
}
