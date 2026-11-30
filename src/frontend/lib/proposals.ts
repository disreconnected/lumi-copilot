// Generic card logic shared by the character edit and chat edit cards (phase 3). Same rules as the lorebook card in
// lib/lorebook.ts (D18, D24): failed changes stay pending with their error, Apply all skips invalid items.
import type { ResolveMode } from './lorebook';

export type { ResolveMode } from './lorebook';

/** What the plan needs to know about one pending item. */
export interface PlanItem<C> {
    id: number;
    change: C;
    /** Apply is blocked for it (validation failed). */
    invalid: boolean;
}

export interface ResolvePlan<C> {
    apply: C[];
    reject: C[];
    dismiss: C[];
    keep: C[];
    /** Item ids of `apply`, in order (results line up with these). */
    applyIds: number[];
    /** Item ids that leave the card whatever the results are (rejected and dismissed). */
    leaveIds: number[];
}

/** What to send to a resolve RPC. Apply all skips invalid items, which stay pending (D24). */
export function planResolve<C>(items: readonly PlanItem<C>[], mode: ResolveMode): ResolvePlan<C> {
    const send = (chosen: readonly PlanItem<C>[]) => chosen.map((item) => item.change);
    const plan: ResolvePlan<C> = { apply: [], reject: [], dismiss: [], keep: [], applyIds: [], leaveIds: [] };
    let chosen: PlanItem<C>[] = [];
    switch (mode.kind) {
        case 'apply-one':
            chosen = items.filter((item) => item.id === mode.id);
            plan.apply = send(chosen);
            plan.applyIds = chosen.map((item) => item.id);
            break;
        case 'apply-all':
            chosen = items.filter((item) => !item.invalid);
            plan.apply = send(chosen);
            plan.applyIds = chosen.map((item) => item.id);
            break;
        case 'reject-one':
            chosen = items.filter((item) => item.id === mode.id);
            plan.reject = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
        case 'reject-all':
            chosen = [...items];
            plan.reject = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
        case 'dismiss':
            chosen = [...items];
            plan.dismiss = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
    }
    const chosenIds = new Set(chosen.map((item) => item.id));
    plan.keep = send(items.filter((item) => !chosenIds.has(item.id)));
    return plan;
}

/**
 * Card state after a resolve answered: rejected and dismissed items are gone, applied items that succeeded are gone,
 * applied items that failed stay pending with the backend's reason. Works by id, so it gives the same answer whether
 * or not the re-parsed message has already replaced the items.
 */
export function settleItems<T extends { id: number; error?: string }>(
    items: readonly T[],
    plan: Pick<ResolvePlan<unknown>, 'applyIds' | 'leaveIds'>,
    results: ReadonlyArray<{ ok: boolean; error?: string }>,
): T[] {
    const leaving = new Set(plan.leaveIds);
    const outcome = new Map<number, { ok: boolean; error?: string }>();
    plan.applyIds.forEach((id, index) => outcome.set(id, results[index] ?? { ok: false, error: 'No result from the backend.' }));
    const next: T[] = [];
    for (const item of items) {
        if (leaving.has(item.id)) continue;
        const result = outcome.get(item.id);
        if (!result) next.push(item);
        else if (!result.ok) next.push({ ...item, error: result.error || 'The change could not be applied.' });
    }
    return next;
}

/**
 * Re-sync a card with the changes parsed from the message after its text changed. An item whose change is still in
 * the message keeps its identity (validation, error, edits); the others are new. Order follows the message.
 */
export function reconcileList<C, T extends { id: number; change: C }>(
    prev: readonly T[],
    parsed: readonly C[],
    key: (change: C) => string,
    make: (change: C, id: number) => T,
    nextId: () => number,
): T[] {
    const free = [...prev];
    return parsed.map((change) => {
        const wanted = key(change);
        const at = free.findIndex((item) => key(item.change) === wanted);
        if (at >= 0) return free.splice(at, 1)[0];
        return make(change, nextId());
    });
}

/** Stable text for a change: key order of the top level and undefined fields do not matter. */
export function stableKey(value: object, skip: readonly string[] = []): string {
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([name, field]) => field !== undefined && !skip.includes(name))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(entries);
}

/** Number of successful results. */
export const okCount = (results: ReadonlyArray<{ ok: boolean }>): number => results.filter((result) => result.ok).length;
