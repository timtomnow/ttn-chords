// Experimental "Beats" view: the Scroll view, but each chord row also shows bar
// lines and a dot per beat (quarter notes in x/4, eighths in x/8), so pickups,
// off-beat changes and held chords are visible at a glance. Layout comes from
// `lib/beatRow.ts`; lines with no beat timing fall back to the plain chord line.
// Kept as a separate view while it's being tried out — if it sticks, it can
// replace the plain Scroll rendering.

import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AudioLines, Tags } from 'lucide-react';
import { SCROLL_LINE_SIZE, ScrollFrame } from './ScrollView';
import { BeatChordLine } from '@/components/chords/BeatChordLine';
import { ChordLine, type ChordClick } from '@/components/chords/ChordLine';
import { useSettings } from '@/db/repo';
import { layoutSectionBeats } from '@/lib/beatRow';
import { transposeChordSymbol } from '@/lib/music';
import { registerView } from '@/lib/performance/registry';
import type { PerformanceViewProps } from '@/lib/performance/types';
import { DEFAULT_TS, hasAnyBeats } from '@/lib/timeline';
import type { Section, TimeSignature } from '@/types';

function BeatSection({
  section,
  ts,
  transpose,
  preferFlats,
  onChordClick,
}: {
  section: Section;
  ts: TimeSignature;
  transpose: number;
  preferFlats: boolean;
  onChordClick?: ChordClick;
}) {
  const layouts = useMemo(
    () => layoutSectionBeats(section, ts, (c) => transposeChordSymbol(c, transpose, preferFlats)),
    [section, ts, transpose, preferFlats],
  );
  return (
    <>
      {section.lines.map((line) => {
        const layout = layouts.get(line.id);
        return layout ? (
          <BeatChordLine
            key={line.id}
            layout={layout}
            onChordClick={onChordClick}
            className={SCROLL_LINE_SIZE}
          />
        ) : (
          <ChordLine
            key={line.id}
            line={line}
            transpose={transpose}
            preferFlats={preferFlats}
            onChordClick={onChordClick}
            className={SCROLL_LINE_SIZE}
          />
        );
      })}
    </>
  );
}

function BeatScrollView(props: PerformanceViewProps) {
  const { song, difficultyId, preferFlats, onChordClick } = props;
  const settings = useSettings();
  const navigate = useNavigate();
  const songTs = song.timeSignature ?? settings?.defaultTimeSignature ?? DEFAULT_TS;
  const timed = hasAnyBeats(song, difficultyId);
  const q = difficultyId ? `?d=${encodeURIComponent(difficultyId)}` : '';

  const header = (
    <div className="flex flex-wrap items-center justify-end gap-2 text-[0.7rem] text-ink-500">
      {!timed && <span>No beats yet — bar lines and dots appear once the song is beat-tagged.</span>}
      {!timed && (
        <button
          type="button"
          className="btn-ghost px-2 py-1 text-xs"
          onClick={() => navigate(`/songs/${song.id}/tag${q}`)}
          title="Play along and tap as each chord lands"
        >
          <Tags size={14} /> Play-along tagging
        </button>
      )}
      <button
        type="button"
        className="btn-ghost px-2 py-1 text-xs"
        onClick={() => navigate(`/songs/${song.id}/tag-grid${q}`)}
        title="Tap lyric syllables onto beats, then drop chords on beats"
      >
        <Tags size={14} /> Tag beats &amp; chords
      </button>
    </div>
  );

  return (
    <ScrollFrame
      {...props}
      header={header}
      renderLines={(slot, transpose) => (
        <BeatSection
          section={slot.section}
          ts={slot.section.timeSignature ?? songTs}
          transpose={transpose}
          preferFlats={preferFlats}
          onChordClick={onChordClick}
        />
      )}
    />
  );
}

registerView({
  id: 'beats',
  name: 'Beats',
  description: 'Scroll view with bar lines and a dot on every beat (experimental).',
  icon: AudioLines,
  capabilities: { autoScroll: true, zoom: true, transpose: true },
  component: BeatScrollView,
});
