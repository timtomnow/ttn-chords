// Renders one line laid out by `lib/beatRow.ts`: the chord row with bar lines
// and beat dots woven in, over the (possibly padded) lyric. Monospace so the
// columns line up. Shared by the Beats performance view and the Tag lyric beats
// page (which makes each lyric character tappable via `renderLyricChar`).

import type { ReactNode } from 'react';
import type { BeatLineLayout } from '@/lib/beatRow';
import { ClickableChord, type ChordClick } from './ChordLine';

export function BeatChordLine({
  layout,
  onChordClick,
  renderLyricChar,
  className = 'text-sm',
  onBeatClick,
  selectedBeat,
}: {
  layout: BeatLineLayout;
  /** Make beats selectable (chord tagging): dots and timed chords call this. */
  onBeatClick?: (beat: number) => void;
  /** Beat to highlight as selected (section-relative). */
  selectedBeat?: number;
  /** Text size (defaults to the plain ChordLine's `text-sm`). */
  className?: string;
  onChordClick?: ChordClick;
  /** Custom per-character lyric rendering (`col` = index into the original lyric, null = padding). */
  renderLyricChar?: (ch: string, col: number | null, i: number) => ReactNode;
}) {
  return (
    <div className={`font-mono leading-tight ${className}`}>
      <div className="whitespace-pre font-semibold text-accent">
        {layout.row.map((seg, i) => {
          switch (seg.kind) {
            case 'gap':
              return <span key={i}>{seg.text}</span>;
            case 'bar':
              return (
                <span key={i} className="font-normal text-ink-500 dark:text-ink-400">
                  {seg.text}
                </span>
              );
            case 'dot':
            case 'chord': {
              const beat = seg.beat;
              if (onBeatClick && beat !== undefined) {
                const selected = selectedBeat !== undefined && Math.abs(selectedBeat - beat) < 1e-6;
                return (
                  <button
                    key={i}
                    type="button"
                    data-beat={beat}
                    onClick={() => onBeatClick(beat)}
                    className={`rounded-sm ${
                      selected
                        ? 'bg-accent text-accent-fg'
                        : seg.kind === 'dot'
                          ? 'font-normal text-ink-400 hover:bg-accent/15 dark:text-ink-500'
                          : 'hover:bg-accent/15'
                    }`}
                  >
                    {seg.text}
                  </button>
                );
              }
              return seg.kind === 'dot' ? (
                <span key={i} className="font-normal text-ink-300 dark:text-ink-600">
                  {seg.text}
                </span>
              ) : (
                <ClickableChord key={i} chord={seg.text} onClick={onChordClick} />
              );
            }
          }
        })}
        {layout.row.length === 0 && ' '}
      </div>
      <div className="whitespace-pre">
        {renderLyricChar
          ? layout.lyric.split('').map((ch, i) => renderLyricChar(ch, layout.lyricCols[i], i))
          : layout.lyric || ' '}
      </div>
    </div>
  );
}
