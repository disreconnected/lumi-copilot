// Pure helpers for session overrides and profile state. They do not call src/shared/settings.ts, so they stay testable
// on their own; the controller uses pruneOverrides/applyProfile/snapshotProfile from there at runtime.
import { DEFAULT_LB_MANAGE_PROMPT, DEFAULT_SYSTEM_PROMPT } from '../../shared/prompts';

/** Text settings where '' means "use the built-in text": the default text and '' are the same value. */
const DEFAULT_TEXTS: Record<string, string> = { systemPrompt: DEFAULT_SYSTEM_PROMPT, lorebookManagePrompt: DEFAULT_LB_MANAGE_PROMPT };

export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keysA = Object.keys(a as object);
    const keysB = Object.keys(b as object);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => key in (b as object) && deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

export type Overrides = Record<string, unknown> | undefined | null;

export function hasOverride(overrides: Overrides, key: string): boolean {
    return !!overrides && Object.prototype.hasOwnProperty.call(overrides, key) && overrides[key] !== undefined && overrides[key] !== null;
}

/** Number of overrides that actually differ from the globals (stale equal ones are not counted). */
export function overrideCount(overrides: Overrides, globals: Record<string, unknown>): number {
    if (!overrides) return 0;
    return Object.keys(overrides).filter((key) => hasOverride(overrides, key) && !deepEqual(overrides[key], globals[key])).length;
}

/** The value in effect for `key` in a session: the override if there is one, else the global. */
export function effectiveValue<T>(globals: Record<string, unknown>, overrides: Overrides, key: string): T {
    return (hasOverride(overrides, key) ? overrides![key] : globals[key]) as T;
}

/**
 * What to store when the user sets `key` to `value` in a session: `null` (delete the override) when the value equals
 * the global, otherwise the value itself. The prompts with a built-in text treat '' and that text as the same value.
 */
export function overrideToStore(globals: Record<string, unknown>, key: string, value: unknown): unknown {
    let next = value;
    if (key in DEFAULT_TEXTS && next === DEFAULT_TEXTS[key]) next = '';
    return deepEqual(next, globals[key]) ? null : next;
}

/** CTX slider: which setting the slider currently drives and its value. */
export function contextDepthTarget(globals: Record<string, unknown>, overrides: Overrides): { target: 'global' | 'session'; value: number; overridden: boolean } {
    const overridden = hasOverride(overrides, 'contextDepth') && !deepEqual(overrides!.contextDepth, globals.contextDepth);
    const value = Number(overridden ? overrides!.contextDepth : globals.contextDepth) || 0;
    return { target: hasOverride(overrides, 'contextDepth') ? 'session' : 'global', value, overridden };
}

/** Profile keys: does the live globals' snapshot differ from the stored profile? A missing profile is never dirty. */
export function isProfileDirty(stored: Record<string, unknown> | undefined, snapshot: Record<string, unknown>): boolean {
    if (!stored) return false;
    return Object.keys(snapshot).some((key) => stored[key] !== undefined && !deepEqual(stored[key], snapshot[key]));
}
