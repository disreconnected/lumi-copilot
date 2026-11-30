// Stats tab: card metadata and the bar chart's geometry (port of renderSVGChart's layout). Pure; the formatter is
// passed in so tests do not depend on shared/stats.
import type { StatMetric } from '../../shared/types';
import type { IconName } from '../components/icons';

/** _STAT_META: label and colour per metric, in STAT_METRICS order (icons are the port's own). */
export const STAT_META: ReadonlyArray<{ key: StatMetric; label: string; color: string; icon: IconName }> = [
    { key: 'msg', label: 'Messages', color: '#7c6dfa', icon: 'message' },
    { key: 'regen', label: 'Regens', color: '#4caf7d', icon: 'regen' },
    { key: 'sess', label: 'Sessions', color: '#ffb432', icon: 'list' },
    { key: 'tokIn', label: 'Tokens In', color: '#5bc0eb', icon: 'arrowDown' },
    { key: 'tokOut', label: 'Tokens Out', color: '#f06292', icon: 'arrowUp' },
    { key: 'qp', label: 'QPrompts', color: '#ff8a65', icon: 'zap' },
    { key: 'lb', label: 'LB Changes', color: '#ab47bc', icon: 'book' },
    { key: 'edit', label: 'Edits', color: '#78909c', icon: 'pencil' },
];

export const CHART = { W: 580, H: 170, PL: 38, PR: 12, PT: 14, PB: 30 } as const;

export interface ChartBar {
    index: number;
    label: string;
    value: number;
    /** Centre of the bar's slot. */
    cx: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface ChartModel {
    max: number;
    bars: ChartBar[];
    yTicks: Array<{ y: number; label: string }>;
    xLabels: Array<{ x: number; label: string }>;
}

/** Bars of one metric: slots share the plot width, the tallest bar fills the plot height. */
export function chartModel(buckets: ReadonlyArray<{ label: string; vals: number[] }>, metricIdx: number, format: (n: number) => string): ChartModel {
    const { W, H, PL, PR, PT, PB } = CHART;
    const cW = W - PL - PR;
    const cH = H - PT - PB;
    const values = buckets.map((b) => b.vals[metricIdx] || 0);
    const max = Math.max(...values, 1);
    const slot = buckets.length ? cW / buckets.length : cW;
    const barWidth = Math.max(2, Math.min(28, slot * 0.64));
    const bars = buckets.map((bucket, index) => {
        const value = values[index];
        const height = value > 0 ? Math.max(2, (value / max) * cH) : 0;
        const cx = PL + slot * (index + 0.5);
        return { index, label: bucket.label, value, cx, x: cx - barWidth / 2, y: PT + cH - height, width: barWidth, height };
    });
    // A small max rounds the middle tick onto another one ("0, 1, 1"): keep each label once.
    const yTicks = [0, 0.5, 1]
        .map((f) => ({ y: PT + cH - f * cH, label: format(Math.round(max * f)) }))
        .filter((tick, i, all) => all.findIndex((t) => t.label === tick.label) === i);
    // At most about nine labels; the last bar is always labelled (as the original did), and a regular label too close
    // to it is dropped so the two do not overlap.
    const step = Math.max(1, Math.ceil(buckets.length / 9));
    const last = bars.length - 1;
    const xLabels = bars
        .filter((bar) => bar.index === last || (bar.index % step === 0 && last - bar.index >= Math.max(1, Math.ceil(step / 2))))
        .map((bar) => ({ x: bar.cx, label: bar.label }));
    return { max, bars, yTicks, xLabels };
}

/** Index of the slot a pointer at `svgX` (viewBox units) is over, clamped to the bars. */
export function slotAt(count: number, svgX: number): number {
    if (count <= 0) return -1;
    const { W, PL, PR } = CHART;
    const slot = (W - PL - PR) / count;
    return Math.max(0, Math.min(count - 1, Math.floor((svgX - PL) / slot)));
}
