import { expect, test } from 'bun:test';
import { okCount, planResolve, reconcileList, settleItems, stableKey, type PlanItem } from '../../src/frontend/lib/proposals';

interface Item { id: number; change: string; error?: string }

const plan = (invalid: Record<number, boolean> = {}) =>
    [1, 2, 3].map((id): PlanItem<string> => ({ id, change: `c${id}`, invalid: !!invalid[id] }));

test('apply-one applies one item and keeps the others', () => {
    const p = planResolve(plan(), { kind: 'apply-one', id: 2 });
    expect(p).toEqual({ apply: ['c2'], reject: [], dismiss: [], keep: ['c1', 'c3'], applyIds: [2], leaveIds: [] });
});

test('apply-all skips invalid items, which stay pending', () => {
    const p = planResolve(plan({ 2: true }), { kind: 'apply-all' });
    expect(p.apply).toEqual(['c1', 'c3']);
    expect(p.keep).toEqual(['c2']);
    expect(p.applyIds).toEqual([1, 3]);
});

test('reject and dismiss send their items and leave the card', () => {
    expect(planResolve(plan(), { kind: 'reject-one', id: 1 })).toMatchObject({ reject: ['c1'], keep: ['c2', 'c3'], leaveIds: [1] });
    expect(planResolve(plan(), { kind: 'reject-all' })).toMatchObject({ reject: ['c1', 'c2', 'c3'], keep: [], leaveIds: [1, 2, 3] });
    expect(planResolve(plan(), { kind: 'dismiss' })).toMatchObject({ dismiss: ['c1', 'c2', 'c3'], keep: [] });
});

test('settle drops rejected and applied items and keeps failed ones with their error', () => {
    const items: Item[] = [{ id: 1, change: 'a' }, { id: 2, change: 'b' }, { id: 3, change: 'c' }, { id: 4, change: 'd' }];
    const settled = settleItems<Item>(items, { applyIds: [1, 2], leaveIds: [4] }, [{ ok: true }, { ok: false, error: 'SEARCH not found' }]);
    expect(settled).toEqual([{ id: 2, change: 'b', error: 'SEARCH not found' }, { id: 3, change: 'c' }]);
});

test('settle gives a missing result a generic error', () => {
    expect(settleItems<{ id: number; error?: string }>([{ id: 1 }], { applyIds: [1], leaveIds: [] }, [])[0].error).toBe('No result from the backend.');
});

test('reconcile keeps matching items, takes the message order and makes new ones', () => {
    const prev: Item[] = [{ id: 1, change: 'a', error: 'x' }, { id: 2, change: 'b' }];
    let next = 10;
    const out = reconcileList<string, Item>(prev, ['c', 'b', 'a'], (c) => c, (change, id) => ({ id, change }), () => (next += 1));
    expect(out).toEqual([{ id: 11, change: 'c' }, { id: 2, change: 'b' }, { id: 1, change: 'a', error: 'x' }]);
});

test('reconcile pairs duplicate changes one by one', () => {
    const prev: Item[] = [{ id: 1, change: 'a' }];
    let next = 5;
    const out = reconcileList(prev, ['a', 'a'], (c) => c, (change, id) => ({ id, change }), () => (next += 1));
    expect(out.map((item) => item.id)).toEqual([1, 6]);
});

test('stable key ignores key order, undefined fields and skipped names', () => {
    expect(stableKey({ a: 1, b: 2 })).toBe(stableKey({ b: 2, a: 1, c: undefined }));
    expect(stableKey({ a: 1, char: 'x' }, ['char'])).toBe(stableKey({ a: 1, char: 'y' }, ['char']));
    expect(stableKey({ a: 1 })).not.toBe(stableKey({ a: 2 }));
});

test('ok count', () => {
    expect(okCount([{ ok: true }, { ok: false }, { ok: true }])).toBe(2);
});
