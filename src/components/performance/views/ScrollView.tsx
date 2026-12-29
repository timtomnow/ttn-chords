// Default performance view: the whole song as chords-over-lyrics, large and
// zoomable, with smooth auto-scroll whose base rate follows the song tempo and
// is fine-tuned by the shell's speed control. Registers itself with the
// performance-view registry.

import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { ScrollText } from 'lucide-react';
import { ChordLine } from '@/components/chords/ChordLine';
import { RhythmChart } from '@/components/rhythm/RhythmChart';
import { useRhythmPatternsByIds, useRhythmSymbolMap } from '@/db/repo';
import { occurrenceLabel } from '@/lib/song';
import { RiffMarker, partRiffs, placementLabel } from '@/components/riffs/songPlayback';
import { DEFAULT_TS, beatsToNumber, quarterBeatsPerBar } from '@/lib/timeline';
import { registerView } from '@/lib/performance/registry';
import type { PerformanceViewProps } from '@/lib/performance/types';
import type { ArrangementSlot } from '@/lib/song';

/**
 * Size of a chords-over-lyrics line inside the frame. Relative to the frame's
 * zoomed font size (`fontScale` rem), so the zoom control scales the lines as
 * well as the part headers; at the default 125% it equals the old `text-sm`.
 */
export const SCROLL_LINE_SIZE = 'text-[0.7em]';

/**
 * The Scroll view's frame — auto-scroll, zoom, section headers, rhythm charts —
 * with the section body swappable, so a variant (the Beats view) only supplies
 * how a section's lines are drawn. `renderLines` gets the slot and the total
 * transpose for that occurrence.
 */
export function ScrollFrame({
  song,
  slots,
  transpose,
  preferFlats,
  fontScale,
  playback,
  onReachEnd,
  onChordClick,
  renderLines,
  header,
}: PerformanceViewProps & {
  renderLines?: (slot: ArrangementSlot, transpose: number) => ReactNode;
  header?: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const accRef = useRef(0); // sub-pixel scroll accumulator
  const lastTsRef = useRef<number | null>(null);

  const patternIds = useMemo(
    () => slots.map((s) => s.section.rhythmPatternId).filter((id): id is string => Boolean(id)),
    [slots],
  );
  const patterns = useRhythmPatternsByIds(patternIds);
  const symbolMap = useRhythmSymbolMap();

  // Base auto-scroll rate: derive a gentle px/sec from tempo (faster songs
  // scroll a bit faster), then scale by the shell speed control. Tempo-less
  // songs get a sane default.
  const basePxPerSec = ((song.tempo ?? 100) / 100) * 24;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (!playback.playing) {
      lastTsRef.current = null;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }

    const step = (ts: number) => {
      const last = lastTsRef.current;
      lastTsRef.current = ts;
      if (last != null) {
        const dt = (ts - last) / 1000;
        accRef.current += basePxPerSec * playback.speed * dt;
        const whole = Math.floor(accRef.current);
        if (whole > 0) {
          accRef.current -= whole;
          el.scrollTop += whole;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) {
            onReachEnd?.();
            return; // stop the loop at the end
          }
        }
      }
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playback.playing, playback.speed, basePxPerSec, onReachEnd]);

  return (
    <div
      ref={scrollRef}
      className="h-full overflow-y-auto px-4 py-8 md:px-10"
      style={{ fontSize: `${fontScale}rem` }}
    >
      <div className="mx-auto max-w-3xl space-y-8 pb-[60vh]">
        {header}
        {/* Performance order, so a chorus the arrangement plays four times is
            read four times — each occurrence carrying its own transpose/notes. */}
        {slots.map((slot, i) => {
          const section = slot.section;
          const pattern = section.rhythmPatternId
            ? patterns?.get(section.rhythmPatternId)
            : undefined;
          const riffs = partRiffs(song, section.riffs);
          const barBeats = quarterBeatsPerBar(section.timeSignature ?? song.timeSignature ?? DEFAULT_TS);
          // Each riff is marked above the line it comes in on: the last line
          // whose first timed chord is at or before the riff's beat.
          const lineOf = (beat: number) => {
            let at = 0;
            section.lines.forEach((l, i) => {
              const first = l.events.find((e) => e.beat);
              if (first?.beat && beatsToNumber(first.beat) <= beat + 1e-6) at = i;
            });
            return at;
          };
          const marker = (r: (typeof riffs)[number]) => (
            <RiffMarker
              key={r.placement.id}
              riff={r.riff}
              where={placementLabel(r.placement.beat, barBeats)}
              preferFlats={preferFlats}
              songId={song.id}
            />
          );
          return (
            <section key={slot.key}>
              <h3 className="mb-2 flex flex-wrap items-baseline gap-2 text-[0.7em] font-semibold uppercase tracking-wide text-accent">
                {occurrenceLabel(slots, i)}
                {slot.repeat > 1 && <span className="text-ink-400">×{slot.repeat}</span>}
                {slot.transpose !== 0 && (
                  <span className="text-ink-400">
                    {slot.transpose > 0 ? `+${slot.transpose}` : slot.transpose}
                  </span>
                )}
                {slot.notes && (
                  <span className="normal-case tracking-normal text-ink-400">{slot.notes}</span>
                )}
              </h3>
              {pattern && (
                <div className="mb-3 overflow-x-auto">
                  <RhythmChart pattern={pattern} symbols={symbolMap} size="sm" />
                </div>
              )}
              <div className="space-y-2">
                {renderLines ? (
                  <>
                    {riffs.map(marker)}
                    {renderLines(slot, transpose + slot.transpose)}
                  </>
                ) : (
                  <>
                    {!section.lines.length && riffs.map(marker)}
                    {section.lines.map((line, li) => (
                      <div key={line.id}>
                        {riffs
                          .filter((r) => lineOf(beatsToNumber(r.placement.beat)) === li)
                          .map(marker)}
                        <ChordLine
                          line={line}
                          transpose={transpose + slot.transpose}
                          preferFlats={preferFlats}
                          onChordClick={onChordClick}
                          className={SCROLL_LINE_SIZE}
                        />
                      </div>
                    ))}
                  </>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ScrollView(props: PerformanceViewProps) {
  return <ScrollFrame {...props} />;
}

registerView({
  id: 'scroll',
  name: 'Scroll',
  description: 'Full lyrics & chords with zoom and tempo-based auto-scroll.',
  icon: ScrollText,
  capabilities: { autoScroll: true, zoom: true, transpose: true },
  component: ScrollView,
});
