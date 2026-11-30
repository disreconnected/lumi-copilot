import { describe, expect, test } from 'bun:test';
import { STAT_METRICS, addStat, dayKey, formatStat, statBuckets, statTotals } from '../../src/shared/stats';
import type { StatDays } from '../../src/shared/types';

// Local dates at noon, so the tests do not depend on the machine's zone.
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);
const row = (metric: number, value: number) => STAT_METRICS.map((_, i) => (i === metric ? value : 0));

describe('dayKey', () => {
    test('YYYYMMDD in the given zone', () => {
        const instant = new Date(Date.UTC(2026, 10, 30, 23, 30)); // 23:30 UTC on Nov 30
        expect(dayKey(instant, 'UTC')).toBe('20261130');
        expect(dayKey(instant, 'Asia/Jakarta')).toBe('20261201'); // UTC+7
        expect(dayKey(instant, 'America/New_York')).toBe('20261130');
    });

    test('a missing or unknown zone uses the runtime zone', () => {
        const date = at(2026, 3, 9);
        expect(dayKey(date)).toBe('20260309');
        expect(dayKey(date, 'Not/AZone')).toBe('20260309');
        expect(dayKey(date, '')).toBe('20260309');
    });
});

describe('addStat', () => {
    test('adds to the metric of the day, without changing the input', () => {
        const days: StatDays = { '20260101': row(0, 2) };
        const next = addStat(days, '20260101', 'msg', 3);
        expect(next['20260101']).toEqual(row(0, 5));
        expect(days['20260101']).toEqual(row(0, 2));
        const tokens = addStat(next, '20260102', 'tokOut', 120);
        expect(tokens['20260102']).toEqual(row(4, 120));
        expect(Object.keys(tokens)).toEqual(['20260101', '20260102']);
    });

    test('a short stored row is padded; zero values change nothing', () => {
        const days: StatDays = { '20260101': [1] };
        expect(addStat(days, '20260101', 'edit', 1)['20260101']).toEqual([1, 0, 0, 0, 0, 0, 0, 1]);
        expect(addStat(days, '20260101', 'edit', 0)).toBe(days);
    });
});

describe('statBuckets', () => {
    const days: StatDays = {
        '20260301': row(0, 1),
        '20260228': row(0, 2),
        '20260115': row(1, 4),
        '20251231': row(0, 8),
        '20240505': row(0, 16),
    };

    test('day: 30 buckets ending Today, labelled M/D, across a month boundary', () => {
        const buckets = statBuckets(days, 'day', at(2026, 3, 1));
        expect(buckets).toHaveLength(30);
        expect(buckets.at(-1)).toEqual({ label: 'Today', vals: row(0, 1) });
        expect(buckets.at(-2)).toEqual({ label: '2/28', vals: row(0, 2) });
        expect(buckets[0].label).toBe('1/31');
        expect(buckets.slice(0, -2).every((b) => b.vals.every((v) => v === 0))).toBe(true);
    });

    test('week: 12 buckets of 7 days, the last one "This wk", labelled by their first day', () => {
        const buckets = statBuckets(days, 'week', at(2026, 3, 1));
        expect(buckets).toHaveLength(12);
        expect(buckets.at(-1)!.label).toBe('This wk');
        expect(buckets.at(-1)!.vals[0]).toBe(3); // Feb 23 .. Mar 1
        expect(buckets.at(-2)!.label).toBe('2/16');
        const january = buckets.find((b) => b.vals[1] === 4);
        expect(january?.label).toBe('1/12'); // Jan 12 .. 18 holds the 15th
    });

    test('month: 12 calendar months, each summed over its days', () => {
        const buckets = statBuckets(days, 'month', at(2026, 3, 1));
        expect(buckets).toHaveLength(12);
        expect(buckets.map((b) => b.vals[0]).slice(-4)).toEqual([8, 0, 2, 1]); // Dec, Jan, Feb, Mar
        expect(buckets.at(-3)!.vals[1]).toBe(4);
        // Labels as the original: short month, with a 2-digit year except the current month.
        expect(buckets.at(-1)!.label).toBe(at(2026, 3, 1).toLocaleString('default', { month: 'short' }));
        expect(buckets.at(-2)!.label).toBe(new Date(2026, 1, 1).toLocaleString('default', { month: 'short', year: '2-digit' }));
    });

    test('year: every year with data plus the current one, sorted', () => {
        const buckets = statBuckets(days, 'year', at(2027, 6, 1));
        expect(buckets.map((b) => b.label)).toEqual(['2024', '2025', '2026', '2027']);
        expect(buckets.map((b) => b.vals[0])).toEqual([16, 8, 3, 0]);
        expect(statBuckets({}, 'year', at(2026, 1, 1))).toEqual([{ label: '2026', vals: row(0, 0) }]);
    });
});

describe('statTotals and formatStat', () => {
    test('totals sum every day per metric; bad values count as 0', () => {
        const totals = statTotals({ a: row(0, 2), b: row(3, 100), c: [1, 'x' as unknown as number] });
        expect(totals).toEqual([3, 0, 0, 100, 0, 0, 0, 0]);
    });

    test('formatStat as _fmtNum', () => {
        expect(formatStat(12)).toBe('12');
        expect(formatStat(1000)).toBe('1K');
        expect(formatStat(1234)).toBe('1.2K');
        expect(formatStat(3_000_000)).toBe('3M');
        expect(formatStat(2_500_000)).toBe('2.5M');
    });
});
