// Usage stats (phase 5, D45): day keys, bucketing and totals. Port of ST-Copilot src/features/feature-stats.js
// (MIT, Copyright (c) 2026 Quaren). Design: docs/phase5-design.md.
import type { StatDays, StatMetric } from './types';

/** The original's metric order (SM: msg 0 … edit 7); every StatDays row has one count per metric in this order. */
export const STAT_METRICS: readonly StatMetric[] = ['msg', 'regen', 'sess', 'tokIn', 'tokOut', 'qp', 'lb', 'edit'];

export type StatPeriod = 'day' | 'week' | 'month' | 'year';

const STAT_N = STAT_METRICS.length;
const empty = (): number[] => new Array(STAT_N).fill(0);
const pad2 = (n: number) => String(n).padStart(2, '0');

/** feature-stats.js:32 `_toDateKey`: YYYYMMDD from the runtime's local date parts. */
function localKey(d: Date): string {
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

/** Add a stored row into `agg` (missing or non-numeric counts are 0; extra columns are ignored). */
function addInto(agg: number[], row: unknown): void {
    if (!Array.isArray(row)) return;
    row.forEach((n, i) => {
        if (i < STAT_N) agg[i] += typeof n === 'number' && Number.isFinite(n) ? n : 0;
    });
}

/** YYYYMMDD of `date` in `timeZone` (IANA); the runtime's zone when it is missing or invalid. */
export function dayKey(date: Date, timeZone?: string): string {
    if (timeZone) {
        try {
            const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
            const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
            const key = `${get('year')}${get('month')}${get('day')}`;
            if (/^\d{8}$/.test(key)) return key;
        } catch {
            // an unknown zone (RangeError) falls back to the runtime's zone
        }
    }
    return localKey(date);
}

/** `days` with `value` added to `metric` on day `key` (a new object; `days` is not changed). A zero value changes nothing. */
export function addStat(days: StatDays, key: string, metric: StatMetric, value: number): StatDays {
    const index = STAT_METRICS.indexOf(metric);
    // feature-stats.js:38: unknown metrics and empty values are ignored
    if (index < 0 || !value || !Number.isFinite(value)) return days;
    const row = empty();
    addInto(row, days[key]);
    row[index] += value;
    return { ...days, [key]: row };
}

/** getStatBuckets: 30 days, 12 weeks, 12 months, or every year with data (plus the current one); labels as the original. */
export function statBuckets(days: StatDays, period: StatPeriod, now: Date): { label: string; vals: number[] }[] {
    // feature-stats.js:64-122, with `now` passed in. Day arithmetic uses local dates, as the original.
    const results: { label: string; vals: number[] }[] = [];
    if (period === 'day') {
        for (let i = 29; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const vals = empty();
            addInto(vals, days[localKey(d)]);
            results.push({ label: i === 0 ? 'Today' : `${d.getMonth() + 1}/${d.getDate()}`, vals });
        }
    } else if (period === 'week') {
        for (let w = 11; w >= 0; w--) {
            const wEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - w * 7);
            const wStart = new Date(wEnd.getFullYear(), wEnd.getMonth(), wEnd.getDate() - 6);
            const agg = empty();
            for (let d = 0; d <= 6; d++) {
                addInto(agg, days[localKey(new Date(wStart.getFullYear(), wStart.getMonth(), wStart.getDate() + d))]);
            }
            results.push({ label: w === 0 ? 'This wk' : `${wStart.getMonth() + 1}/${wStart.getDate()}`, vals: agg });
        }
    } else if (period === 'month') {
        for (let m = 11; m >= 0; m--) {
            const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
            const y = d.getFullYear();
            const mo = d.getMonth();
            const agg = empty();
            const count = new Date(y, mo + 1, 0).getDate();
            for (let day = 1; day <= count; day++) addInto(agg, days[`${y}${pad2(mo + 1)}${pad2(day)}`]);
            results.push({ label: d.toLocaleString('default', { month: 'short', year: m > 0 ? '2-digit' : undefined }), vals: agg });
        }
    } else {
        const keys = Object.keys(days);
        const years = new Set(keys.map((k) => k.slice(0, 4)));
        years.add(String(now.getFullYear()));
        for (const y of [...years].sort()) {
            const agg = empty();
            for (const k of keys) if (k.startsWith(y)) addInto(agg, days[k]);
            results.push({ label: y, vals: agg });
        }
    }
    return results;
}

/** getStatTotals: the sum of every day, per metric. */
export function statTotals(days: StatDays): number[] {
    const totals = empty();
    for (const row of Object.values(days)) addInto(totals, row);
    return totals;
}

/** _fmtNum: 1.2K, 3M, 12. */
export function formatStat(n: number): string {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n);
}
