// Renders one line laid out by `lib/beatRow.ts`: the chord row with bar lines
// and beat dots woven in, over the (possibly padded) lyric. Monospace so the
// columns line up. Shared by the Beats performance view and the Tag lyric beats
// page (which makes each lyric character tappable via `renderLyricChar`).
//
// With `reanchor` (Chords mode of Tag beats & chords), pressing and holding a
// chord or beat dot lights up the letter it's tied to; sliding moves that tie
// along the lyric (within the range `info` allows) and releasing commits it.
// A quick click still just selects the beat; moving before the hold registers
// (a scroll) cancels.

import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { BeatLineLayout } from '@/lib/beatRow';
import { ClickableChord, type ChordClick } from './ChordLine';

export function BeatChordLine({
  layout,
  onChordClick,
  renderLyricChar,
  className = 'text-sm',
  onBeatClick,
  selectedBeat,
  reanchor,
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
  /** Press-and-hold a beat, slide along the lyric, release: tie it to that letter. */
  reanchor?: {
    info: (beat: number) => { col: number; lo: number; hi: number } | null;
    commit: (beat: number, col: number) => void;
  };
}) {
  const [drag, setDrag] = useState<{ beat: number; col: number; from: number; lo: number; hi: number } | null>(
    null,
  );
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const lyricRef = useRef<HTMLSpanElement>(null);

  // Display positions of the letters, for mapping the pointer onto a column.
  const letters = useMemo(
    () =>
      layout.lyricCols.flatMap((col, i) =>
        col !== null && /\S/.test(layout.lyric[i] ?? '') ? [{ i, col }] : [],
      ),
    [layout],
  );

  const colAt = (clientX: number, lo: number, hi: number): number | null => {
    const el = lyricRef.current;
    if (!el || !layout.lyric.length) return null;
    const rect = el.getBoundingClientRect();
    const idx = (clientX - rect.left) / (rect.width / layout.lyric.length) - 0.5;
    let best: { col: number; d: number } | null = null;
    for (const l of letters) {
      if (l.col < lo || l.col > hi) continue;
      const d = Math.abs(l.i - idx);
      if (!best || d < best.d) best = { col: l.col, d };
    }
    return best?.col ?? null;
  };

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const pointerHandlers = (beat: number) =>
    reanchor
      ? {
          onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
            const info = reanchor.info(beat);
            if (!info) return;
            const target = e.currentTarget;
            const pointerId = e.pointerId;
            cancelPress();
            press.current = {
              x: e.clientX,
              y: e.clientY,
              timer: window.setTimeout(() => {
                press.current = null;
                try {
                  target.setPointerCapture(pointerId);
                } catch {
                  /* pointer already gone */
                }
                setDrag({ beat, col: info.col, from: info.col, lo: info.lo, hi: info.hi });
              }, 350),
            };
          },
          onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
            if (drag) {
              const col = colAt(e.clientX, drag.lo, drag.hi);
              if (col !== null && col !== drag.col) setDrag({ ...drag, col });
            } else if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 6) {
              cancelPress();
            }
          },
          onPointerUp: () => {
            cancelPress();
            if (drag) {
              if (drag.col !== drag.from) reanchor.commit(drag.beat, drag.col);
              setDrag(null);
            }
          },
          onPointerCancel: () => {
            cancelPress();
            setDrag(null);
          },
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        }
      : {};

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
                const selected =
                  (selectedBeat !== undefined && Math.abs(selectedBeat - beat) < 1e-6) ||
                  (drag !== null && Math.abs(drag.beat - beat) < 1e-6);
                return (
                  <button
                    key={i}
                    type="button"
                    data-beat={beat}
                    onClick={() => onBeatClick(beat)}
                    {...pointerHandlers(beat)}
                    className={`rounded-sm ${reanchor ? 'touch-pan-y select-none [-webkit-touch-callout:none] ' : ''}${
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
        <span ref={lyricRef}>
          {drag
            ? layout.lyric.split('').map((ch, i) => {
                const col = layout.lyricCols[i];
                const cls =
                  col === drag.col
                    ? 'rounded-sm bg-accent text-accent-fg'
                    : col !== null && col >= drag.lo && col <= drag.hi
                      ? 'bg-accent/10'
                      : 'text-ink-400';
                return (
                  <span key={i} className={cls}>
                    {ch}
                  </span>
                );
              })
            : renderLyricChar
              ? layout.lyric.split('').map((ch, i) => renderLyricChar(ch, layout.lyricCols[i], i))
              : layout.lyric || ' '}
        </span>
      </div>
    </div>
  );
}
