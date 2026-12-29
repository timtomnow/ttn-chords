// A riff drawn as tab: one horizontal line per string (thinnest on top, the tab
// convention), fret numbers on the lines, bar lines, the count above each step
// (1 & 2 & / 1 e & a), and the techniques — hammer-on / pull-off / tap arcs
// with their letter, slide lines, bend arrows with ½ / full, vibrato, palm-mute.
//
// One component for every place a riff shows: the editor (tap a cell, cursor),
// the practice page and song playback (current step highlighted, notes lit as
// they sound). Rendered as SVG so the techniques sit exactly where they belong.

import { useEffect, useMemo, useRef } from 'react';
import { noteName } from '@/lib/music';
import {
  bendText,
  fretText,
  linkSymbol,
  num,
  previousOnString,
  riffSteps,
  riffStrings,
  stepIndexAt,
  type RiffStep,
} from '@/lib/riff';
import type { Riff, RiffNote } from '@/types';

export type TabCursor = { string: number; step: number };

export type TabViewProps = {
  riff: Riff;
  /** Smaller lines/text (song playback strip, previews). */
  compact?: boolean;
  /** Edit cursor: the selected string × step. */
  cursor?: TabCursor | null;
  /** Make every cell tappable (the editor). */
  onCellClick?: (string: number, step: number) => void;
  /** Step being played (column highlight). */
  currentStep?: number | null;
  /** Notes sounding right now. */
  lit?: ReadonlySet<string>;
  /** Keep the current step / cursor scrolled into view. */
  follow?: boolean;
  /** Steps being practised [from, to): everything outside is faded. */
  region?: { from: number; to: number } | null;
  preferFlats?: boolean;
  className?: string;
};

const GUTTER = 22;
const PAD_R = 14;

function stepWidth(sub: number, compact: boolean): number {
  const w = Math.max(compact ? 18 : 24, (compact ? 44 : 60) / sub);
  return Math.round(w);
}

export function TabView({
  riff,
  compact = false,
  cursor,
  onCellClick,
  currentStep,
  lit,
  follow,
  region,
  preferFlats = false,
  className,
}: TabViewProps) {
  const steps = useMemo(() => riffSteps(riff), [riff]);
  const strings = riffStrings(riff.instrument);
  const nStr = strings.length;

  const lineGap = compact ? 15 : 20;
  const top = compact ? 30 : 38; // counts + technique labels above the lines
  const bottom = compact ? 8 : 12;
  const height = top + (nStr - 1) * lineGap + bottom;
  const font = compact ? 11 : 13;

  // x of each step's left edge and centre.
  const layout = useMemo(() => {
    const xs: { x: number; w: number; cx: number }[] = [];
    let x = GUTTER + 6;
    for (const s of steps) {
      const w = stepWidth(s.subdivision, compact);
      xs.push({ x, w, cx: x + w / 2 });
      x += w;
    }
    return { xs, width: x + PAD_R };
  }, [steps, compact]);

  // Thinnest string on top.
  const yOf = (string: number) => top + (nStr - 1 - string) * lineGap;

  const stepOf = (n: RiffNote) => stepIndexAt(steps, n.beat);

  // Which steps have an onset (counts drawn bold there).
  const onsetSteps = useMemo(() => {
    const set = new Set<number>();
    for (const n of riff.notes) {
      const i = stepIndexAt(steps, n.beat);
      if (i >= 0) set.add(i);
    }
    return set;
  }, [riff.notes, steps]);

  // Keep the action in view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const focusStep = currentStep ?? cursor?.step ?? null;
  useEffect(() => {
    if (!follow || focusStep === null || focusStep < 0) return;
    const el = scrollRef.current;
    const col = layout.xs[focusStep];
    if (!el || !col) return;
    const left = el.scrollLeft;
    const view = el.clientWidth;
    if (col.x < left + 24 || col.x + col.w > left + view - 24) {
      el.scrollLeft = Math.max(0, col.x - view * 0.3);
    }
  }, [follow, focusStep, layout]);

  const barLines = steps.filter((s) => s.barStart).map((s) => layout.xs[s.index].x);
  barLines.push(layout.width - PAD_R);

  return (
    <div
      ref={scrollRef}
      className={['overflow-x-auto rounded-lg bg-white dark:bg-ink-900', className].filter(Boolean).join(' ')}
    >
      <svg
        width={layout.width}
        height={height}
        viewBox={`0 0 ${layout.width} ${height}`}
        className="block select-none text-ink-800 dark:text-ink-100"
        role="img"
        aria-label={`Tab: ${riff.name}`}
      >
        {/* Current step column */}
        {currentStep !== null && currentStep !== undefined && layout.xs[currentStep] && (
          <rect
            x={layout.xs[currentStep].x}
            y={top - lineGap * 0.6}
            width={layout.xs[currentStep].w}
            height={(nStr - 1) * lineGap + lineGap * 1.2}
            rx={4}
            className="fill-accent/20"
          />
        )}

        {/* Edit cursor cell */}
        {cursor && layout.xs[cursor.step] && (
          <rect
            x={layout.xs[cursor.step].x + 1}
            y={yOf(cursor.string) - lineGap / 2 + 1}
            width={layout.xs[cursor.step].w - 2}
            height={lineGap - 2}
            rx={4}
            className="fill-accent/25 stroke-accent"
            strokeWidth={1.5}
          />
        )}

        {/* Counts */}
        {steps.map((s) => (
          <text
            key={`c${s.index}`}
            x={layout.xs[s.index].cx}
            y={compact ? 9 : 11}
            textAnchor="middle"
            fontSize={compact ? 8 : 9}
            className={
              onsetSteps.has(s.index)
                ? 'fill-ink-700 font-bold dark:fill-ink-200'
                : s.beatStart
                  ? 'fill-ink-400'
                  : 'fill-ink-300 dark:fill-ink-600'
            }
          >
            {s.count}
          </text>
        ))}

        {/* String names + lines */}
        {strings.map((open, si) => (
          <g key={`s${si}`}>
            <text
              x={GUTTER - 4}
              y={yOf(si) + 4}
              textAnchor="end"
              fontSize={compact ? 9 : 10}
              className="fill-ink-400"
            >
              {noteName(open % 12, preferFlats)}
            </text>
            <line
              x1={GUTTER + 2}
              x2={layout.width - PAD_R}
              y1={yOf(si)}
              y2={yOf(si)}
              className="stroke-ink-300 dark:stroke-ink-600"
              strokeWidth={1}
            />
          </g>
        ))}

        {/* Bar lines */}
        {barLines.map((x, i) => (
          <line
            key={`b${i}`}
            x1={x}
            x2={x}
            y1={yOf(nStr - 1)}
            y2={yOf(0)}
            className="stroke-ink-400 dark:stroke-ink-500"
            strokeWidth={i === barLines.length - 1 ? 2 : 1}
          />
        ))}
        {/* Beat ticks under the lines, so the rhythm grid reads at a glance */}
        {steps
          .filter((s) => s.beatStart && !s.barStart)
          .map((s) => (
            <line
              key={`t${s.index}`}
              x1={layout.xs[s.index].x}
              x2={layout.xs[s.index].x}
              y1={yOf(0) + 3}
              y2={yOf(0) + 7}
              className="stroke-ink-300 dark:stroke-ink-600"
            />
          ))}

        {/* Palm mute marks */}
        {[...new Set(riff.notes.filter((n) => n.palmMute).map(stepOf))]
          .filter((i) => i >= 0)
          .map((i) => (
            <text
              key={`pm${i}`}
              x={layout.xs[i].cx}
              y={compact ? 19 : 22}
              textAnchor="middle"
              fontSize={compact ? 7 : 8}
              className="fill-ink-500"
            >
              P.M.
            </text>
          ))}

        {/* Links: arcs (h / p / t) and slide lines, drawn under the numbers */}
        {riff.notes.map((n) => {
          if (!n.link) return null;
          const prev = previousOnString(riff, n);
          if (!prev) return null;
          const i0 = stepOf(prev);
          const i1 = stepOf(n);
          if (i0 < 0 || i1 < 0) return null;
          const x0 = layout.xs[i0].cx;
          const x1 = layout.xs[i1].cx;
          const y = yOf(n.string);
          if (n.link === 'slide') {
            const up = n.fret >= prev.fret;
            return (
              <line
                key={`l${n.id}`}
                x1={x0 + font * 0.55}
                x2={x1 - font * 0.55}
                y1={y + (up ? 4 : -4)}
                y2={y + (up ? -4 : 4)}
                className="stroke-ink-600 dark:stroke-ink-300"
                strokeWidth={1.5}
              />
            );
          }
          const mid = (x0 + x1) / 2;
          const lift = Math.min(lineGap * 0.75, 6 + (x1 - x0) * 0.12);
          return (
            <g key={`l${n.id}`}>
              <path
                d={`M ${x0 + 2} ${y - font * 0.6} Q ${mid} ${y - font * 0.6 - lift} ${x1 - 2} ${y - font * 0.6}`}
                fill="none"
                className="stroke-ink-500 dark:stroke-ink-400"
                strokeWidth={1.2}
              />
              <text
                x={mid}
                y={y - font * 0.6 - lift * 0.55 - 1}
                textAnchor="middle"
                fontSize={compact ? 8 : 9}
                fontStyle="italic"
                className="fill-ink-600 dark:fill-ink-300"
              >
                {linkSymbol(n.link, prev.fret, n.fret)}
              </text>
            </g>
          );
        })}

        {/* Notes */}
        {riff.notes.map((n) => {
          const i = stepOf(n);
          if (i < 0) return null;
          const col = layout.xs[i];
          const y = yOf(n.string);
          const text = fretText(n);
          const w = Math.max(font * 0.75, text.length * font * 0.62) + 4;
          const on = lit?.has(n.id);
          return (
            <g key={n.id}>
              <rect
                x={col.cx - w / 2}
                y={y - font * 0.62}
                width={w}
                height={font * 1.24}
                rx={on ? font * 0.62 : 2}
                className={on ? 'fill-accent' : 'fill-white dark:fill-ink-900'}
              />
              <text
                x={col.cx}
                y={y + font * 0.36}
                textAnchor="middle"
                fontSize={font}
                fontWeight={700}
                className={
                  on ? 'fill-accent-fg' : n.ghost ? 'fill-ink-500' : 'fill-ink-900 dark:fill-ink-50'
                }
              >
                {text}
              </text>
              {n.bend ? (
                <Bend x={col.cx + w / 2} y={y} top={compact ? 20 : 25} amount={n.bend} release={!!n.release} compact={compact} />
              ) : null}
              {n.vibrato && <Vibrato x={col.cx + w / 2 + (n.bend ? (compact ? 10 : 13) : 1)} y={y - font * 0.55} />}
            </g>
          );
        })}

        {/* Fade what's outside the practised bars */}
        {region &&
          [
            [0, region.from],
            [region.to, steps.length],
          ].map(([a, b]) =>
            b > a && layout.xs[a] ? (
              <rect
                key={`r${a}`}
                x={layout.xs[a].x}
                y={0}
                width={(layout.xs[b - 1]?.x ?? layout.xs[a].x) + (layout.xs[b - 1]?.w ?? 0) - layout.xs[a].x}
                height={height}
                className="pointer-events-none fill-white/70 dark:fill-ink-900/70"
              />
            ) : null,
          )}

        {/* Tap targets */}
        {onCellClick &&
          steps.map((s: RiffStep) =>
            strings.map((_, si) => (
              <rect
                key={`h${s.index}:${si}`}
                x={layout.xs[s.index].x}
                y={yOf(si) - lineGap / 2}
                width={layout.xs[s.index].w}
                height={lineGap}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onCellClick(si, s.index)}
              />
            )),
          )}
      </svg>
    </div>
  );
}

/** A bend arrow rising from the note to the label row: ½, full, 1½. */
function Bend({
  x,
  y,
  top,
  amount,
  release,
  compact,
}: {
  x: number;
  y: number;
  top: number;
  amount: number;
  release: boolean;
  compact: boolean;
}) {
  const peakX = x + (compact ? 7 : 9);
  const peakY = top + 2;
  return (
    <g className="stroke-ink-600 dark:stroke-ink-300" fill="none" strokeWidth={1.2}>
      <path d={`M ${x} ${y} Q ${peakX} ${y} ${peakX} ${peakY + 4}`} />
      <path d={`M ${peakX - 3} ${peakY + 6} L ${peakX} ${peakY + 2} L ${peakX + 3} ${peakY + 6}`} />
      {release && <path d={`M ${peakX + 1} ${peakY + 4} Q ${peakX + 2} ${y - 2} ${peakX + 8} ${y - 2}`} strokeDasharray="2 2" />}
      <text
        x={peakX}
        y={peakY - 2}
        textAnchor="middle"
        fontSize={compact ? 7 : 8}
        stroke="none"
        className="fill-ink-600 dark:fill-ink-300"
      >
        {bendText(amount)}
        {release ? ' r' : ''}
      </text>
    </g>
  );
}

/** A short wavy line beside the note. */
function Vibrato({ x, y }: { x: number; y: number }) {
  const d = `M ${x} ${y} q 1.5 -2.5 3 0 t 3 0 t 3 0`;
  return <path d={d} fill="none" className="stroke-ink-600 dark:stroke-ink-300" strokeWidth={1.2} />;
}

/** Notes of the riff whose onset lies in the given step (helper for callers). */
export function stepBeat(riff: Riff, stepIndex: number): number | null {
  const s = riffSteps(riff)[stepIndex];
  return s ? num(s.beat) : null;
}
