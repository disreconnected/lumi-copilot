import { expect, test } from 'bun:test';
import { CHART, chartModel, slotAt, STAT_META } from '../../src/frontend/lib/stats-chart';
import { STAT_METRICS } from '../../src/shared/stats';

const fmt = (n: number) => `#${n}`;
const bucket = (label: string, value: number) => ({ label, vals: [value, 0, 0, 0, 0, 0, 0, 0] });

test('card metadata lines up with the stat metrics', () => {
    expect(STAT_META.map((m) => m.key)).toEqual([...STAT_METRICS]);
    expect(STAT_META.map((m) => m.label)).toEqual(['Messages', 'Regens', 'Sessions', 'Tokens In', 'Tokens Out', 'QPrompts', 'LB Changes', 'Edits']);
    expect(STAT_META[0].color).toBe('#7c6dfa');
});

test('the tallest bar fills the plot and an empty bucket has no bar', () => {
    const model = chartModel([bucket('a', 5), bucket('b', 10), bucket('c', 0)], 0, fmt);
    const plotHeight = CHART.H - CHART.PT - CHART.PB;
    expect(model.max).toBe(10);
    expect(model.bars[1].height).toBeCloseTo(plotHeight);
    expect(model.bars[1].y).toBeCloseTo(CHART.PT);
    expect(model.bars[0].height).toBeCloseTo(plotHeight / 2);
    expect(model.bars[2].height).toBe(0);
    // Bars sit inside the plot, left to right.
    expect(model.bars[0].x).toBeGreaterThanOrEqual(CHART.PL);
    expect(model.bars[2].x + model.bars[2].width).toBeLessThanOrEqual(CHART.W - CHART.PR);
    expect(model.bars[0].cx).toBeLessThan(model.bars[1].cx);
});

test('all zero data still scales (max 1); a middle tick that rounds onto another label is dropped', () => {
    const model = chartModel([bucket('a', 0), bucket('b', 0)], 0, fmt);
    expect(model.max).toBe(1);
    expect(model.yTicks.map((t) => t.label)).toEqual(['#0', '#1']);
    expect(model.yTicks[0].y).toBeGreaterThan(model.yTicks[1].y);
    expect(chartModel([bucket('a', 10)], 0, fmt).yTicks.map((t) => t.label)).toEqual(['#0', '#5', '#10']);
});

test('the regular label next to the last one is dropped so the two do not overlap', () => {
    const thirty = Array.from({ length: 30 }, (_, i) => bucket(`d${i}`, 0));
    const labels = chartModel(thirty, 0, fmt).xLabels.map((l) => l.label);
    expect(labels.at(-1)).toBe('d29');
    expect(labels).not.toContain('d28');
    expect(labels).toContain('d24');
});

test('a tiny value keeps a visible bar', () => {
    const model = chartModel([bucket('a', 1), bucket('b', 100000)], 0, fmt);
    expect(model.bars[0].height).toBeGreaterThanOrEqual(2);
});

test('x labels are thinned to about nine and always end on the last bar', () => {
    const many = Array.from({ length: 30 }, (_, i) => bucket(String(i), i));
    const model = chartModel(many, 0, fmt);
    expect(model.xLabels.length).toBeLessThanOrEqual(11);
    expect(model.xLabels[model.xLabels.length - 1].label).toBe('29');
    expect(chartModel([bucket('a', 1), bucket('b', 1)], 0, fmt).xLabels.map((l) => l.label)).toEqual(['a', 'b']);
    expect(chartModel([], 0, fmt).bars).toEqual([]);
});

test('the metric picks which value is drawn', () => {
    const model = chartModel([{ label: 'a', vals: [1, 7, 0, 0, 0, 0, 0, 0] }], 1, fmt);
    expect(model.bars[0].value).toBe(7);
});

test('slotAt maps a pointer to a bar and clamps outside the plot', () => {
    expect(slotAt(0, 100)).toBe(-1);
    expect(slotAt(4, 0)).toBe(0);
    expect(slotAt(4, 10000)).toBe(3);
    const slot = (CHART.W - CHART.PL - CHART.PR) / 4;
    expect(slotAt(4, CHART.PL + slot * 2.5)).toBe(2);
});
