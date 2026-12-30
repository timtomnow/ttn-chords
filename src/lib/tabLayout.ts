// Where each step of a riff's tab sits on screen. Pure (no React), tested.
//
// Three ways to lay a tab out:
// - natural: each step gets a width from its bar's grid (finer grid → narrower
//   steps, with a floor), all bars on one line that scrolls sideways;
// - fit N bars: every bar gets the same width, chosen so N bars fill the
//   available width (tighter or looser than natural; still one line);
// - wrapped: bars flow onto rows that read top to bottom, like a page — N bars
//   per row when N is set (each row fills the width), else as many bars at
//   their natural width as fit.

import type { RiffStep } from '@/lib/riff';

/** Room on the left for the string names. */
export const TAB_GUTTER = 22;
/** Space after the gutter before the first step. */
export const TAB_LEAD = 6;
/** Space after the final bar line. */
export const TAB_PAD_R = 14;
/** Narrowest a step gets when bars are squeezed to fit. */
export const MIN_STEP_WIDTH = 6;

export type TabCol = {
  /** Left edge / width / centre, relative to its row. */
  x: number;
  w: number;
  cx: number;
  row: number;
};

export type TabRow = {
  /** Steps [from, to) on this row. */
  from: number;
  to: number;
  /** Width of the row's drawing (gutter + bars + right pad). */
  width: number;
};

export type TabLayout = { cols: TabCol[]; rows: TabRow[] };

export type TabLayoutOptions = {
  compact?: boolean;
  /** Bars per line (fit) / per row (wrapped). 0 or absent = natural widths. */
  barsPerLine?: number;
  /** Flow bars onto rows top to bottom instead of one long line. */
  wrap?: boolean;
  /** Width available, in px. 0 = not measured yet (falls back to natural). */
  width?: number;
};

/** A step's natural width for its bar's grid (steps per beat). */
export function naturalStepWidth(sub: number, compact = false): number {
  return Math.round(Math.max(compact ? 18 : 24, (compact ? 44 : 60) / sub));
}

export function tabLayout(steps: RiffStep[], opts: TabLayoutOptions = {}): TabLayout {
  const compact = !!opts.compact;
  const avail = Math.max(0, opts.width ?? 0);
  const perLine = Math.max(0, Math.round(opts.barsPerLine ?? 0));

  // Steps grouped by bar.
  const bars: number[][] = [];
  for (const s of steps) (bars[s.bar] ??= []).push(s.index);

  // Each bar's step widths.
  const inner = avail - TAB_GUTTER - TAB_LEAD - TAB_PAD_R;
  const fit = perLine > 0 && inner > 0;
  const barW = fit ? inner / perLine : 0;
  const widths = bars.map((idx) =>
    idx.map((i) =>
      fit ? Math.max(MIN_STEP_WIDTH, barW / idx.length) : naturalStepWidth(steps[i].subdivision, compact),
    ),
  );
  const barWidth = (b: number) => widths[b].reduce((a, w) => a + w, 0);

  // Which bars go on which row.
  const rowBars: number[][] = [];
  if (!opts.wrap || avail <= 0) {
    rowBars.push(bars.map((_, b) => b));
  } else if (fit) {
    for (let b = 0; b < bars.length; b += perLine) {
      rowBars.push(bars.map((_, i) => i).slice(b, b + perLine));
    }
  } else {
    let cur: number[] = [];
    let used = 0;
    for (let b = 0; b < bars.length; b++) {
      const w = barWidth(b);
      if (cur.length && used + w > inner) {
        rowBars.push(cur);
        cur = [];
        used = 0;
      }
      cur.push(b);
      used += w;
    }
    if (cur.length) rowBars.push(cur);
  }

  const cols: TabCol[] = new Array(steps.length);
  const rows: TabRow[] = rowBars.map((list, r) => {
    let x = TAB_GUTTER + TAB_LEAD;
    for (const b of list) {
      bars[b].forEach((i, k) => {
        const w = widths[b][k];
        cols[i] = { x, w, cx: x + w / 2, row: r };
        x += w;
      });
    }
    const first = bars[list[0]]?.[0] ?? 0;
    const lastBar = bars[list[list.length - 1]];
    const to = lastBar ? lastBar[lastBar.length - 1] + 1 : first;
    return { from: first, to, width: x + TAB_PAD_R };
  });
  return { cols, rows };
}
