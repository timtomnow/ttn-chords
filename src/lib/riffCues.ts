// Song playback of riffs: turns the timeline's placed riffs into individual
// note hits on the transport clock, using the same song-beat → playback-position
// map as the chord sounds (`lib/chordCues.ts` `PlayMap`: count-in, play origin,
// looped part). Pure + unit-tested (riffCues.test.ts).

import type { PlayMap } from '@/lib/chordCues';
import type { Timeline, TimelineRiff } from '@/lib/timeline';
import { riffSounds, type RiffSound } from '@/lib/riff';

const EPS = 1e-6;

/** One riff note to schedule. */
export type RiffHit = {
  sound: RiffSound;
  /** Playback position (transport beats) the note starts on. */
  posBeat: number;
  /** Which placed riff it belongs to. */
  riff: TimelineRiff;
};

/** Precomputed sounds per placed riff (with the shell + occurrence transpose). */
export type RiffCue = { riff: TimelineRiff; sounds: RiffSound[] };

export function buildRiffCues(timeline: Timeline, transpose = 0): RiffCue[] {
  return timeline.riffs.map((r) => ({ riff: r, sounds: riffSounds(r.riff, transpose + r.transpose) }));
}

/**
 * Riff notes whose onset falls in the playback window `(fromPos, toPos]`.
 * Like `chordHits`: called every frame with a short lookahead. Notes before the
 * play origin are skipped (starting mid-riff plays the rest of it), and a note
 * is cut at the end of the run / loop rather than ringing past it.
 */
export function riffHits(cues: RiffCue[], map: PlayMap, fromPos: number, toPos: number): RiffHit[] {
  const out: RiffHit[] = [];
  if (toPos <= fromPos || !cues.length) return out;

  const collect = (spanStart: number, spanEnd: number, posOffset: number) => {
    const posAt = (b: number) => posOffset + (b - spanStart);
    for (const cue of cues) {
      const r = cue.riff;
      if (r.absBeat + r.lengthBeats <= spanStart + EPS || r.absBeat >= spanEnd - EPS) continue;
      for (const s of cue.sounds) {
        const at = r.absBeat + s.start;
        if (at < spanStart - EPS || at >= spanEnd - EPS) continue;
        const pos = posAt(at);
        if (pos <= fromPos + EPS || pos > toPos + EPS) continue;
        const dur = Math.min(s.dur, spanEnd - at);
        out.push({ sound: dur < s.dur ? { ...s, dur } : s, posBeat: pos, riff: r });
      }
    }
  };

  if (map.loop && map.loop.lengthBeats > EPS) {
    const { startBeat, lengthBeats } = map.loop;
    const first = Math.max(0, Math.floor((fromPos - map.countIn) / lengthBeats));
    const last = Math.max(first, Math.floor((toPos - map.countIn) / lengthBeats));
    for (let pass = first; pass <= last; pass++) {
      collect(startBeat, startBeat + lengthBeats, map.countIn + pass * lengthBeats);
    }
  } else {
    collect(map.from, map.totalBeats, map.countIn);
  }

  out.sort((a, b) => a.posBeat - b.posBeat);
  return out;
}

/** The placed riff sounding at a song beat (the latest to start, if several
 *  overlap), or null — drives the "riff now" tab strip. */
export function riffAt(timeline: Timeline, songBeat: number): TimelineRiff | null {
  let found: TimelineRiff | null = null;
  for (const r of timeline.riffs) {
    if (r.absBeat > songBeat + EPS) break;
    if (songBeat < r.absBeat + r.lengthBeats - EPS) found = r;
  }
  return found;
}

/** The next placed riff starting after a song beat, within `withinBeats`. */
export function nextRiff(timeline: Timeline, songBeat: number, withinBeats: number): TimelineRiff | null {
  for (const r of timeline.riffs) {
    if (r.absBeat > songBeat + EPS) return r.absBeat - songBeat <= withinBeats + EPS ? r : null;
  }
  return null;
}
