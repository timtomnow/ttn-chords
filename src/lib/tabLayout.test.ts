import { describe, expect, it } from 'vitest';
import { newRiff, riffSteps } from './riff';
import { TAB_GUTTER, TAB_LEAD, TAB_PAD_R, naturalStepWidth, tabLayout } from './tabLayout';

const steps = (bars: number[]) =>
  riffSteps({ ...newRiff('r'), bars: bars.map((subdivision) => ({ subdivision })) });
const START = TAB_GUTTER + TAB_LEAD;

describe('tabLayout', () => {
  it('lays steps out at natural widths on one line by default', () => {
    const s = steps([2, 4]); // 8 + 16 steps
    const { cols, rows } = tabLayout(s);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ from: 0, to: 24 });
    expect(cols[0]).toMatchObject({ x: START, w: naturalStepWidth(2), row: 0 });
    expect(cols[8].x).toBe(START + 8 * naturalStepWidth(2));
    expect(rows[0].width).toBe(START + 8 * naturalStepWidth(2) + 16 * naturalStepWidth(4) + TAB_PAD_R);
  });

  it('fits N equal-width bars into the width, whatever their grid', () => {
    const s = steps([2, 4, 2]);
    const width = START + 400 + TAB_PAD_R;
    const { cols, rows } = tabLayout(s, { barsPerLine: 2, width });
    expect(rows).toHaveLength(1);
    expect(cols[0].w).toBe(200 / 8);
    expect(cols[8].x).toBe(START + 200); // bar 2 starts one bar-width in
    expect(cols[8].w).toBe(200 / 16);
    expect(rows[0].width).toBe(START + 600 + TAB_PAD_R); // 3 bars, scrolls
  });

  it('ignores bars-per-line until the width is known', () => {
    const s = steps([2]);
    expect(tabLayout(s, { barsPerLine: 4 }).cols[0].w).toBe(naturalStepWidth(2));
  });

  it('wraps N bars per row, each row starting at the left', () => {
    const s = steps([2, 2, 2, 2, 2]);
    const width = START + 300 + TAB_PAD_R;
    const { cols, rows } = tabLayout(s, { barsPerLine: 2, wrap: true, width });
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      [0, 16],
      [16, 32],
      [32, 40],
    ]);
    expect(cols[16]).toMatchObject({ x: START, row: 1 });
    expect(cols[39].row).toBe(2);
  });

  it('wraps at natural widths as many bars as fit', () => {
    const s = steps([2, 2, 2]); // natural bar = 8 × 30 = 240
    const bar = 8 * naturalStepWidth(2);
    const width = START + bar * 2 + 10 + TAB_PAD_R;
    const { rows } = tabLayout(s, { wrap: true, width });
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      [0, 16],
      [16, 24],
    ]);
  });

  it('keeps a squeezed step from vanishing', () => {
    const s = steps([6]); // 24 steps
    const { cols } = tabLayout(s, { barsPerLine: 8, width: START + 80 + TAB_PAD_R });
    expect(cols[0].w).toBe(6);
  });
});
