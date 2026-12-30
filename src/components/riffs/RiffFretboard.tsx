// The Fretboard tool's neck, set up for a riff: the riff's own instrument
// (whatever the Fretboard tool is set to), the user's hand / orientation /
// names preferences, lighting the EXACT string+fret each riff note is played
// on. Tapping it plays the note (and lets the editor enter it).

import { useEffect, useRef } from 'react';
import { Fretboard } from '@/components/tools/Fretboard';
import { useSettings } from '@/db/repo';
import { DEFAULT_FRETBOARD } from '@/lib/fretboard';
import { FretboardSynth } from '@/lib/fretboardAudio';
import { riffStrings } from '@/lib/riff';
import type { RiffInstrument } from '@/types';

export function RiffFretboard({
  instrument,
  frets,
  activePositions,
  usedPositions,
  cuePositions,
  showNames,
  onPick,
}: {
  /** Override the Fretboard tool's note-names preference. */
  showNames?: boolean;
  instrument: RiffInstrument;
  frets: number[];
  activePositions?: ReadonlySet<string>;
  /** Every position the riff plays, shaded (the rest of the neck fades). */
  usedPositions?: ReadonlySet<string>;
  /** Positions to get ready for (count-in / rest bar): they blink. */
  cuePositions?: ReadonlySet<string>;
  /** A tap on a position (the editor enters it as a note). */
  onPick?: (string: number, fret: number) => void;
}) {
  const settings = useSettings();
  const fb = { ...DEFAULT_FRETBOARD, ...settings?.fretboard };
  const synth = useRef<FretboardSynth | null>(null);
  useEffect(() => () => synth.current?.dispose(), []);

  return (
    <Fretboard
      strings={riffStrings(instrument)}
      frets={frets}
      orientation={fb.orientation}
      hand={fb.hand}
      preferFlats={fb.preferFlats}
      showNames={showNames ?? fb.showNames}
      root={null}
      steps={[]}
      picking={false}
      activePositions={activePositions}
      usedPositions={usedPositions}
      cuePositions={cuePositions}
      onPress={(pointerId, midi, string, fret) => {
        (synth.current ??= new FretboardSynth()).noteOn(pointerId, midi);
        onPick?.(string, fret);
      }}
      onRelease={(pointerId) => synth.current?.noteOff(pointerId)}
    />
  );
}

/** A fret window that shows every note of a riff: from the open strings when
 *  it fits in `count` frets, else starting just below the lowest note. */
export function riffFretWindow(range: { min: number; max: number } | null, count: number): number {
  if (!range || range.max <= count) return 0;
  return Math.max(0, Math.min(range.min - 1, 24 - count));
}
