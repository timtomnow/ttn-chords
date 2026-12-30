// Riffs during song playback, shared by the Highway and Prompter views:
//  * useRiffAudio   — queues riff notes on the transport's own AudioContext (the
//                     metronome clock), with the same lookahead pattern as the
//                     chord sounds, so riff notes land exactly on the beat.
//  * riffNowAt      — which placed riff is playing (or about to) at a song beat,
//                     its current step and the notes sounding.
//  * RiffNowStrip   — that riff as tab, following along.
//  * RiffMarker     — the small "✱ riff" marker the reading views show where a
//                     riff comes in; tap it to see the tab.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play } from 'lucide-react';
import { TabView } from './TabView';
import { FretboardSynth, type NoteTone } from '@/lib/fretboardAudio';
import { riffSteps, soundingAt, stepIndexIn, type RiffSound } from '@/lib/riff';
import { riffHits, type RiffCue } from '@/lib/riffCues';
import type { PlayMap } from '@/lib/chordCues';
import type { Transport } from '@/lib/performance/types';
import type { Riff, RiffPlacement, Song } from '@/types';

/** How far ahead riff notes are queued (seconds of audio clock). */
const LOOKAHEAD_S = 0.25;

/** The synth hints for one riff sound. */
export function soundTone(s: RiffSound): NoteTone {
  return {
    legato: s.legato,
    slideFrom: s.slideFrom,
    bend: s.bend,
    release: s.release,
    vibrato: s.vibrato,
    slideOut: s.slideOut,
    dead: s.dead,
    palmMute: s.palmMute,
    harmonic: s.harmonic,
  };
}

export type RiffAudio = {
  /** Queue the notes due in the lookahead window after playback position `pos`. */
  schedule: (t: Transport, map: PlayMap, pos: number) => void;
  /** Silence what's queued and forget the cursor (paused / stopped). */
  stop: () => void;
};

export function useRiffAudio(cues: RiffCue[], enabled: boolean): RiffAudio {
  const ref = useRef<{ ctx: AudioContext; synth: FretboardSynth } | null>(null);
  const cursor = useRef(-1);

  useEffect(
    () => () => {
      ref.current?.synth.dispose();
      ref.current = null;
    },
    [],
  );

  return useMemo<RiffAudio>(
    () => ({
      stop() {
        ref.current?.synth.stopScheduled();
        cursor.current = -1;
      },
      schedule(t, map, pos) {
        if (!enabled || !cues.length) return;
        const ctx = t.getContext();
        if (!ctx) return;
        if (!ref.current || ref.current.ctx !== ctx) {
          ref.current?.synth.dispose();
          ref.current = { ctx, synth: new FretboardSynth(ctx) };
        }
        const until = pos + (LOOKAHEAD_S * t.tempo) / 60;
        // Never reach further back than half a beat (same rule as chord sounds).
        const from = Math.max(cursor.current, pos - 0.5);
        const spb = 60 / t.tempo;
        for (const h of riffHits(cues, map, from, until)) {
          ref.current.synth.playAt(
            h.sound.midi,
            t.timeAtBeat(h.posBeat),
            h.sound.dur * spb,
            h.sound.level,
            soundTone(h.sound),
          );
        }
        cursor.current = until;
      },
    }),
    [cues, enabled],
  );
}

/** What the "riff now" strip shows. */
export type RiffNow = {
  cue: RiffCue;
  /** Current step in the riff's grid, or -1 while it's still coming up. */
  step: number;
  /** Ids of the notes sounding. */
  lit: string[];
  /** Beats until it starts (0 once playing). */
  inBeats: number;
};

export const sameRiffNow = (a: RiffNow | null, b: RiffNow | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.cue === b.cue &&
    a.step === b.step &&
    Math.ceil(a.inBeats) === Math.ceil(b.inBeats) &&
    a.lit.join() === b.lit.join());

const stepCache = new WeakMap<Riff, ReturnType<typeof riffSteps>>();
const stepsOf = (r: Riff) => {
  let s = stepCache.get(r);
  if (!s) stepCache.set(r, (s = riffSteps(r)));
  return s;
};

/**
 * The riff playing at a song beat (the latest to start, if several overlap) —
 * or, failing that, the next one if it starts within `leadBeats` (so the
 * player sees it coming).
 */
export function riffNowAt(cues: RiffCue[], songBeat: number, leadBeats: number): RiffNow | null {
  let found: RiffCue | null = null;
  for (const c of cues) {
    if (c.riff.absBeat > songBeat + 1e-6) {
      if (!found && c.riff.absBeat - songBeat <= leadBeats) {
        return { cue: c, step: -1, lit: [], inBeats: c.riff.absBeat - songBeat };
      }
      break;
    }
    if (songBeat < c.riff.absBeat + c.riff.lengthBeats - 1e-6) found = c;
  }
  if (!found) return null;
  const rel = songBeat - found.riff.absBeat;
  return {
    cue: found,
    step: stepIndexIn(stepsOf(found.riff.riff), rel),
    lit: soundingAt(found.sounds, rel)
      .filter((s) => !s.dead)
      .map((s) => s.noteId),
    inBeats: 0,
  };
}

/** The live tab strip for the riff playing now (or coming up next). */
/** Where a song riff is practised. */
export const songRiffPractisePath = (songId: string, riffId: string) =>
  `/songs/${songId}/riffs/${riffId}/practise`;

/** Small "Practise" link for a song riff. */
function PractiseLink({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-600 hover:bg-accent/10 hover:text-accent dark:text-ink-300"
      title="Practise this riff: loop it, slow it down, see it on the fretboard"
    >
      <Play size={11} /> Practise
    </Link>
  );
}

export function RiffNowStrip({
  now,
  transpose,
  preferFlats,
  songId,
}: {
  songId?: string;
  now: RiffNow;
  /** Total semitones the song is transposed by (shell + occurrence). */
  transpose: number;
  preferFlats: boolean;
}) {
  const lit = useMemo(() => new Set(now.lit), [now.lit]);
  const riff = now.cue.riff.riff;
  return (
    <div className="border-t border-ink-200 bg-white/95 px-2 pb-1 pt-1.5 dark:border-ink-800 dark:bg-ink-900/95">
      <div className="mb-0.5 flex items-center gap-2 px-1 text-xs">
        <span className="font-semibold text-accent">✱ {riff.name}</span>
        {now.step < 0 && now.inBeats > 0 && (
          <span className="text-ink-500">in {Math.ceil(now.inBeats)}…</span>
        )}
        {transpose !== 0 && (
          <span className="text-ink-400" title="The song is transposed; the tab shows the riff as written">
            sounds {transpose > 0 ? `+${transpose}` : transpose}
          </span>
        )}
        {songId && (
          <span className="ml-auto">
            <PractiseLink to={songRiffPractisePath(songId, riff.id)} />
          </span>
        )}
      </div>
      <TabView
        riff={riff}
        compact
        currentStep={now.step >= 0 ? now.step : null}
        lit={lit}
        follow
        preferFlats={preferFlats}
        className={now.step < 0 ? 'opacity-60' : ''}
      />
    </div>
  );
}

/** The riffs placed in a part, resolved against the song (missing ones skipped). */
export function partRiffs(song: Song, placements: RiffPlacement[] | undefined): { placement: RiffPlacement; riff: Riff }[] {
  if (!placements?.length || !song.riffs?.length) return [];
  const byId = new Map(song.riffs.map((r) => [r.id, r]));
  return placements
    .map((placement) => ({ placement, riff: byId.get(placement.riffId) }))
    .filter((x): x is { placement: RiffPlacement; riff: Riff } => !!x.riff)
    .sort((a, b) => a.placement.beat.n / a.placement.beat.d - b.placement.beat.n / b.placement.beat.d);
}

/** "✱ Intro riff · bar 2" — tap to show / hide the tab. */
export function RiffMarker({
  riff,
  where,
  preferFlats,
  songId,
}: {
  songId?: string;
  riff: Riff;
  /** Where in the part it comes in, e.g. "bar 2, beat 3". */
  where?: string;
  preferFlats: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-baseline gap-1 rounded-md px-1 text-[0.65em] font-semibold text-accent hover:bg-accent/10"
        title={open ? 'Hide the tab' : 'Show the tab'}
      >
        <span className="text-[1.2em] leading-none">✱</span>
        {riff.name}
        {where && <span className="font-normal text-ink-400">· {where}</span>}
      </button>
      {open && (
        <div className="mt-1 max-w-full">
          <TabView riff={riff} compact preferFlats={preferFlats} />
          {songId && (
            <div className="mt-0.5 text-[0.7rem]">
              <PractiseLink to={songRiffPractisePath(songId, riff.id)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Bar/beat of a placement inside its part, for labels: "bar 2, beat 3". */
export function placementLabel(beat: { n: number; d: number }, barBeats: number): string {
  const b = beat.n / beat.d;
  const bar = Math.floor(b / barBeats + 1e-6);
  const inBar = b - bar * barBeats;
  const beatNo = Math.round((inBar + 1) * 100) / 100;
  return beatNo === 1 ? `bar ${bar + 1}` : `bar ${bar + 1}, beat ${beatNo}`;
}
