// A riff drawn as tab: one horizontal line per string (thinnest on top, the tab
// convention), fret numbers on the lines, bar lines, the count above each step
// (1 & 2 & / 1 e & a), and the techniques — hammer-on / pull-off / tap arcs
// with their letter, slide lines, slide-offs (10\\), bend arrows with ½ / full,
// vibrato, palm-mute.
//
// One component for every place a riff shows: the editor (tap a cell, cursor),
// the practice page and song playback (current step highlighted, notes lit as
// they sound). Rendered as SVG so the techniques sit exactly where they belong.
//
// Layout (lib/tabLayout): one line that scrolls sideways, at natural widths or
// squeezed/stretched so N bars fill the width; or WRAPPED — bars flow onto rows
// read top to bottom, the view scrolling down to keep the playing row on top.
// Before playback starts (count-in, rest bar) a CUE step + the first notes to
// play show in a lighter shade, so you can get your hand there.

import { useEffect, useMemo, useRef, useState } from 'react';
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
import { TAB_GUTTER, TAB_PAD_R, tabLayout, type TabCol, type TabRow } from '@/lib/tabLayout';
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
  /** Where playing will start (count-in / rest bar): a faint column, followed. */
  cueStep?: number | null;
  /** The notes to play first (count-in / rest bar), in a lighter shade. */
  upcoming?: ReadonlySet<string>;
  /** Keep the current step / cursor scrolled into view. */
  follow?: boolean;
  /** Steps being practised [from, to): everything outside is faded. */
  region?: { from: number; to: number } | null;
  /** Bars per line (one line) or per row (wrapped). 0 / absent = natural spacing. */
  barsPerLine?: number;
  /** Flow bars onto rows read top to bottom (scrolls down as it plays). */
  wrap?: boolean;
  preferFlats?: boolean;
  className?: string;
};

export function TabView({
  riff,
  compact = false,
  cursor,
  onCellClick,
  currentStep,
  lit,
  cueStep,
  upcoming,
  follow,
  region,
  barsPerLine = 0,
  wrap = false,
  preferFlats = false,
  className,
}: TabViewProps) {
  const steps = useMemo(() => riffSteps(riff), [riff]);

  // The width to fit bars into — only measured when a layout needs it.
  const scrollRef = useRef<HTMLDivElement>(null);
  const measure = wrap || barsPerLine > 0;
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!measure || !el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const layout = useMemo(
    () => tabLayout(steps, { compact, barsPerLine, wrap, width: measure ? width : 0 }),
    [steps, compact, barsPerLine, wrap, width, measure],
  );

  // Which steps have an onset (counts drawn bold there).
  const onsetSteps = useMemo(() => {
    const set = new Set<number>();
    for (const n of riff.notes) {
      const i = stepIndexAt(steps, n.beat);
      if (i >= 0) set.add(i);
    }
    return set;
  }, [riff.notes, steps]);

  // Keep the action in view: sideways on one line, down a row when wrapped.
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const focusStep = currentStep ?? cueStep ?? cursor?.step ?? null;
  const focusRow = focusStep !== null && focusStep >= 0 ? layout.cols[focusStep]?.row ?? null : null;
  useEffect(() => {
    if (!follow || focusStep === null || focusStep < 0) return;
    const col = layout.cols[focusStep];
    if (!col) return;
    const rowsMode = layout.rows.length > 1;
    const lineEl = rowsMode ? rowRefs.current[col.row] : scrollRef.current;
    if (lineEl) {
      const left = lineEl.scrollLeft;
      const view = lineEl.clientWidth;
      if (col.x < left + 24 || col.x + col.w > left + view - 24) {
        lineEl.scrollLeft = Math.max(0, col.x - view * 0.3);
      }
    }
  }, [follow, focusStep, layout]);
  useEffect(() => {
    if (!follow || focusRow === null || layout.rows.length < 2) return;
    const el = scrollRef.current;
    const rowEl = rowRefs.current[focusRow];
    if (!el || !rowEl) return;
    // The playing row on top, with a sliver of the one before for context.
    el.scrollTo({ top: Math.max(0, rowEl.offsetTop - 12), behavior: 'smooth' });
  }, [follow, focusRow, layout.rows.length]);

  const strip = (row: TabRow, r: number) => (
    <TabStrip
      key={r}
      riff={riff}
      steps={steps}
      cols={layout.cols}
      row={row}
      last={r === layout.rows.length - 1}
      compact={compact}
      cursor={cursor}
      onCellClick={onCellClick}
      currentStep={currentStep}
      lit={lit}
      cueStep={cueStep}
      upcoming={upcoming}
      region={region}
      onsetSteps={onsetSteps}
      preferFlats={preferFlats}
    />
  );

  const base = ['rounded-lg bg-white dark:bg-ink-900', className].filter(Boolean).join(' ');
  if (wrap) {
    return (
      <div ref={scrollRef} className={['relative max-h-[70vh] space-y-1 overflow-y-auto', base].join(' ')}>
        {layout.rows.map((row, r) => (
          <div
            key={r}
            ref={(el) => {
              rowRefs.current[r] = el;
            }}
            className="overflow-x-auto"
          >
            {strip(row, r)}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div ref={scrollRef} className={['overflow-x-auto', base].join(' ')}>
      {layout.rows[0] && strip(layout.rows[0], 0)}
    </div>
  );
}

/** One line of tab: the steps [row.from, row.to) laid out by `cols`. */
function TabStrip({
  riff,
  steps,
  cols,
  row,
  last,
  compact,
  cursor,
  onCellClick,
  currentStep,
  lit,
  cueStep,
  upcoming,
  region,
  onsetSteps,
  preferFlats,
}: {
  riff: Riff;
  steps: RiffStep[];
  cols: TabCol[];
  row: TabRow;
  /** The riff's final row (thick closing bar line). */
  last: boolean;
  compact: boolean;
  cursor?: TabCursor | null;
  onCellClick?: (string: number, step: number) => void;
  currentStep?: number | null;
  lit?: ReadonlySet<string>;
  cueStep?: number | null;
  upcoming?: ReadonlySet<string>;
  region?: { from: number; to: number } | null;
  onsetSteps: Set<number>;
  preferFlats: boolean;
}) {
  const strings = riffStrings(riff.instrument);
  const nStr = strings.length;

  const lineGap = compact ? 15 : 20;
  const top = compact ? 30 : 38; // counts + technique labels above the lines
  const bottom = compact ? 8 : 12;
  const height = top + (nStr - 1) * lineGap + bottom;
  const font = compact ? 11 : 13;
  const width = row.width;
  const inRow = (i: number | null | undefined): i is number =>
    i !== null && i !== undefined && i >= row.from && i < row.to;

  // Thinnest string on top.
  const yOf = (string: number) => top + (nStr - 1 - string) * lineGap;
  const stepOf = (n: RiffNote) => stepIndexAt(steps, n.beat);
  const rowSteps = steps.slice(row.from, row.to);

  const barLines = rowSteps.filter((s) => s.barStart).map((s) => cols[s.index].x);
  barLines.push(width - TAB_PAD_R);

  const column = (i: number, cls: string, dashed = false) => (
    <rect
      x={cols[i].x}
      y={top - lineGap * 0.6}
      width={cols[i].w}
      height={(nStr - 1) * lineGap + lineGap * 1.2}
      rx={4}
      className={cls}
      strokeWidth={dashed ? 1 : undefined}
      strokeDasharray={dashed ? '3 3' : undefined}
    />
  );

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="block select-none text-ink-800 dark:text-ink-100"
      role="img"
      aria-label={`Tab: ${riff.name}`}
    >
      {/* Current step column; before playing, a fainter cue column */}
      {inRow(currentStep) && column(currentStep, 'fill-accent/20')}
      {!inRow(currentStep) && inRow(cueStep) && column(cueStep, 'fill-accent/5 stroke-accent/50', true)}

      {/* Edit cursor cell */}
      {cursor && inRow(cursor.step) && (
        <rect
          x={cols[cursor.step].x + 1}
          y={yOf(cursor.string) - lineGap / 2 + 1}
          width={cols[cursor.step].w - 2}
          height={lineGap - 2}
          rx={4}
          className="fill-accent/25 stroke-accent"
          strokeWidth={1.5}
        />
      )}

      {/* Counts */}
      {rowSteps.map((s) => (
        <text
          key={`c${s.index}`}
          x={cols[s.index].cx}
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
            x={TAB_GUTTER - 4}
            y={yOf(si) + 4}
            textAnchor="end"
            fontSize={compact ? 9 : 10}
            className="fill-ink-400"
          >
            {noteName(open % 12, preferFlats)}
          </text>
          <line
            x1={TAB_GUTTER + 2}
            x2={width - TAB_PAD_R}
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
          strokeWidth={last && i === barLines.length - 1 ? 2 : 1}
        />
      ))}
      {/* Beat ticks under the lines, so the rhythm grid reads at a glance */}
      {rowSteps
        .filter((s) => s.beatStart && !s.barStart)
        .map((s) => (
          <line
            key={`t${s.index}`}
            x1={cols[s.index].x}
            x2={cols[s.index].x}
            y1={yOf(0) + 3}
            y2={yOf(0) + 7}
            className="stroke-ink-300 dark:stroke-ink-600"
          />
        ))}

      {/* Palm mute marks */}
      {[...new Set(riff.notes.filter((n) => n.palmMute).map(stepOf))]
        .filter(inRow)
        .map((i) => (
          <text
            key={`pm${i}`}
            x={cols[i].cx}
            y={compact ? 19 : 22}
            textAnchor="middle"
            fontSize={compact ? 7 : 8}
            className="fill-ink-500"
          >
            P.M.
          </text>
        ))}

      {/* Links: arcs (h / p / t) and slide lines, drawn under the numbers. A
          link from a note on an earlier row starts at this row's left edge. */}
      {riff.notes.map((n) => {
        if (!n.link) return null;
        const prev = previousOnString(riff, n);
        if (!prev) return null;
        const i0 = stepOf(prev);
        const i1 = stepOf(n);
        if (i0 < 0 || !inRow(i1)) return null;
        const x0 = inRow(i0) ? cols[i0].cx : TAB_GUTTER + 2;
        const x1 = cols[i1].cx;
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

      {/* Notes: solid accent while sounding, a light accent ring when next up */}
      {riff.notes.map((n) => {
        const i = stepOf(n);
        if (!inRow(i)) return null;
        const col = cols[i];
        const y = yOf(n.string);
        const text = fretText(n);
        const w = Math.max(font * 0.75, text.length * font * 0.62) + 4;
        const on = lit?.has(n.id);
        const next = !on && upcoming?.has(n.id);
        return (
          <g key={n.id}>
            <rect
              x={col.cx - w / 2}
              y={y - font * 0.62}
              width={w}
              height={font * 1.24}
              rx={on || next ? font * 0.62 : 2}
              className={
                on
                  ? 'fill-accent'
                  : next
                    ? 'fill-accent/25 stroke-accent'
                    : 'fill-white dark:fill-ink-900'
              }
              strokeWidth={next ? 1.5 : undefined}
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
            {n.slideOut && !n.dead && (
              <SlideOut
                x={col.cx + w / 2 + (n.bend ? (compact ? 10 : 13) : 0) + (n.vibrato ? 10 : 0)}
                y={y}
                down={n.slideOut === 'down'}
                len={Math.max(8, Math.min(compact ? 12 : 16, col.w * 0.8))}
              />
            )}
          </g>
        );
      })}

      {/* Fade what's outside the practised bars */}
      {region &&
        [
          [Math.max(row.from, 0), Math.min(row.to, region.from)],
          [Math.max(row.from, region.to), row.to],
        ].map(([a, b]) =>
          b > a && cols[a] ? (
            <rect
              key={`r${a}`}
              x={cols[a].x}
              y={0}
              width={cols[b - 1].x + cols[b - 1].w - cols[a].x}
              height={height}
              className="pointer-events-none fill-white/70 dark:fill-ink-900/70"
            />
          ) : null,
        )}

      {/* Tap targets */}
      {onCellClick &&
        rowSteps.map((s: RiffStep) =>
          strings.map((_, si) => (
            <rect
              key={`h${s.index}:${si}`}
              x={cols[s.index].x}
              y={yOf(si) - lineGap / 2}
              width={cols[s.index].w}
              height={lineGap}
              fill="transparent"
              className="cursor-pointer"
              onClick={() => onCellClick(si, s.index)}
            />
          )),
        )}
    </svg>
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

/** A slide off into nothing: a short slanted line after the note that thins
 *  out — down-right for a slide down the neck, up-right for up. */
function SlideOut({ x, y, down, len }: { x: number; y: number; down: boolean; len: number }) {
  const dy = down ? 5 : -5;
  return (
    <g className="stroke-ink-600 dark:stroke-ink-300" strokeLinecap="round">
      <line x1={x + 1} y1={y - dy} x2={x + 1 + len * 0.6} y2={y + dy * 0.2} strokeWidth={1.6} />
      <line x1={x + 1 + len * 0.6} y1={y + dy * 0.2} x2={x + 1 + len} y2={y + dy * 0.7} strokeWidth={1} opacity={0.45} />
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
