// Small circle that blinks on each metronome beat — the visual click shared by
// the play-along taggers (Tag beats, sing-along lyric tagging).

import { useEffect, useState } from 'react';
import type { MetronomePulse } from './useMetronome';

/** Small circle that blinks on each beat (count-in + recording). Sits below the
 * chords so it stays out of the way; accent beats use a distinct color. Driven
 * by the metronome `pulse` — works whether or not the click sound is enabled. */
export function BeatFlash({
  pulse,
  accentColor,
  beatColor,
}: {
  pulse: MetronomePulse | null;
  accentColor: string;
  beatColor: string;
}) {
  const [on, setOn] = useState(false);
  // Subdivisions don't flash — only actual beats — to keep it readable.
  const isBeat = pulse?.level !== 'sub';
  const color = pulse?.level === 'accent' ? accentColor : beatColor;

  useEffect(() => {
    if (!pulse || !isBeat) return;
    setOn(true);
    const t = setTimeout(() => setOn(false), 90);
    return () => clearTimeout(t);
    // Re-run on every pulse via its monotonically increasing counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulse?.n]);

  return (
    <div
      aria-hidden
      className="h-7 w-7 rounded-full transition-all duration-100 ease-out"
      style={{
        backgroundColor: color,
        opacity: on ? 0.9 : 0.15,
        transform: on ? 'scale(1)' : 'scale(0.7)',
      }}
    />
  );
}
