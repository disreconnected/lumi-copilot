// The backend half of the debug log (D52): Copilot's own events only, in one ring buffer of DEBUG_LOG_MAX entries per
// user. Entries never hold params, message, memory or lorebook text: only names, durations, counts and error text.
import type { DebugEntry } from '../shared/types';

export const DEBUG_LOG_MAX = 500;
/** Longest error or log text kept in one entry. */
const TEXT_MAX = 300;

export type DebugLog = ReturnType<typeof createDebugLog>;

/**
 * Error or log text as kept in an entry: only the first line, every double- or single-quoted span becomes "…" or '…'
 * (messages quote keys, entry names and anchor text, which may be user or lorebook content), then the text is shortened.
 */
export function clipText(text: string): string {
    const scrubbed = String(text)
        .split(/\r?\n/, 1)[0]
        .replace(/"[^"\n]*"/g, '"…"')
        .replace(/'[^'\n]*'/g, "'…'");
    return scrubbed.length > TEXT_MAX ? scrubbed.slice(0, TEXT_MAX - 1) + '…' : scrubbed;
}

/**
 * One buffer per user. There is no shared buffer: an event that cannot be tied to a user (a warn or error log line:
 * the log function is not told who the request was for) is not stored, so one user never sees another's events.
 */
export function createDebugLog(max = DEBUG_LOG_MAX, now: () => number = Date.now) {
    const perUser = new Map<string, DebugEntry[]>();

    return {
        add(userId: string, type: string, data?: Record<string, unknown>): void {
            const entry: DebugEntry = { ts: now(), type, ...(data ? { data } : {}) };
            let list = perUser.get(userId);
            if (!list) perUser.set(userId, (list = []));
            list.push(entry);
            if (list.length > max) list.splice(0, list.length - max);
        },
        /** The user's entries, newest last, at most `max`. */
        entries(userId: string): DebugEntry[] {
            return (perUser.get(userId) ?? []).map((e) => ({ ...e, ...(e.data ? { data: { ...e.data } } : {}) }));
        },
    };
}
