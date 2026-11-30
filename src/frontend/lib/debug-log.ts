// Debug log (D52): Copilot records only its own events (RPC calls, its own errors, names of changed settings) in a ring
// buffer, and exports them with the settings. Prompt texts and connection ids are redacted; params and results of calls,
// and anything from messages, memories or lorebooks, are never recorded.
import type { DebugEntry } from '../../shared/types';

export const DEBUG_MAX = 500;
const ERROR_TEXT_MAX = 300;
const STACK_MAX = 1500;

export interface DebugLog {
    add(type: string, data?: Record<string, unknown>): void;
    entries(): DebugEntry[];
    clear(): void;
}

export function createDebugLog(max = DEBUG_MAX): DebugLog {
    let buffer: DebugEntry[] = [];
    return {
        add(type, data) {
            buffer.push(data ? { ts: Date.now(), type, data } : { ts: Date.now(), type });
            if (buffer.length > max) buffer = buffer.slice(buffer.length - max);
        },
        entries: () => [...buffer],
        clear() {
            buffer = [];
        },
    };
}

export const debugLog = createDebugLog();

export const truncate = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}...` : text);

// ---- recording --------------------------------------------------------------------------------------------------

/** One finished RPC call: method, duration, and the error text when it failed. Params and results are never kept. */
export function recordRpc(call: { method: string; ms: number; error?: string }, log: DebugLog = debugLog): void {
    // waitForBackend pings every 300 ms while the backend starts; that would flood the buffer.
    if (call.method === 'ping') return;
    const ms = Math.round(call.ms);
    log.add('rpc', call.error === undefined ? { method: call.method, ms, ok: true } : { method: call.method, ms, ok: false, error: truncate(call.error, ERROR_TEXT_MAX) });
}

/** Top-level keys whose value differs between two settings objects. */
export function changedKeys(previous: object, next: object): string[] {
    const before = previous as Record<string, unknown>;
    const after = next as Record<string, unknown>;
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].filter((key) => before[key] !== after[key] && JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

/** Whether an error comes from Copilot's own bundle: its URL (when known) or the extension identifier in the file or stack. */
export function isOwnError(error: { filename?: string; stack?: string }, ownUrl?: string): boolean {
    const text = `${error.filename ?? ''}\n${error.stack ?? ''}`;
    const base = ownUrl?.split(/[?#]/)[0];
    if (base && text.includes(base)) return true;
    return /lumi[_-]copilot/i.test(text);
}

export interface DebugListenerHost {
    /** `ready`: false while settings are loading, so the initial load is not logged as a change. */
    readSettings(): { ready: boolean; settings: object };
    subscribe(listener: () => void): () => void;
}

/** Window errors from our own bundle and the names of changed settings. Returns the teardown. */
export function installDebugListeners(host: DebugListenerHost, log: DebugLog = debugLog): () => void {
    const ownUrl = typeof import.meta !== 'undefined' ? import.meta.url : undefined;

    const onError = (event: ErrorEvent) => {
        const stack = event.error instanceof Error ? (event.error.stack ?? '') : '';
        if (!isOwnError({ filename: event.filename, stack }, ownUrl)) return;
        log.add('error', { message: truncate(event.message ?? '', ERROR_TEXT_MAX), source: truncate(event.filename ?? '', ERROR_TEXT_MAX), stack: truncate(stack, STACK_MAX) });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
        const reason = event.reason as unknown;
        const stack = reason instanceof Error ? (reason.stack ?? '') : '';
        if (!isOwnError({ stack }, ownUrl)) return;
        log.add('rejection', { message: truncate(reason instanceof Error ? reason.message : String(reason), ERROR_TEXT_MAX), stack: truncate(stack, STACK_MAX) });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    // One subscription sees local edits, profile switches and remote changes. The store also fires on every stream tick,
    // so bail out unless the settings object itself changed.
    let last = host.readSettings().settings;
    const unsubscribe = host.subscribe(() => {
        const { ready, settings } = host.readSettings();
        if (settings === last) return;
        const previous = last;
        last = settings;
        if (!ready) return;
        const keys = changedKeys(previous, settings);
        if (keys.length) log.add('settings', { keys });
    });

    return () => {
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
        unsubscribe();
    };
}

// ---- export -----------------------------------------------------------------------------------------------------

const lengthOf = (value: unknown) => ({ length: typeof value === 'string' ? value.length : 0 });

/** Top-level keys that hold text the user wrote for the model, beyond the `*Prompt` names. */
const TEXT_KEYS = new Set(['reasoningTrimStrings']);

function redactPromptList(value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    return value.map((item) => (item && typeof item === 'object' ? { ...(item as Record<string, unknown>), text: lengthOf((item as Record<string, unknown>).text) } : item));
}

function redactMap(value: unknown, each: (item: unknown) => unknown): unknown {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, each(item)]));
}

function redactRecord(record: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
        if (typeof value === 'string' && (/Prompt$/.test(key) || TEXT_KEYS.has(key))) out[key] = lengthOf(value);
        else if (key === 'connectionProfileId') out[key] = value ? '[set]' : '';
        else if (key === 'promptPresets') out[key] = redactMap(value, lengthOf);
        else if (key === 'quickPrompts') out[key] = redactPromptList(value);
        else if (key === 'quickPromptSets') out[key] = redactMap(value, redactPromptList);
        else if (key === 'profiles') out[key] = redactMap(value, (profile) => (profile && typeof profile === 'object' ? redactRecord(profile as Record<string, unknown>) : profile));
        else out[key] = value;
    }
    return out;
}

/** A copy of the settings with every prompt text replaced by `{ length }` and the connection id hidden. */
export function redactSettings(settings: object): Record<string, unknown> {
    return redactRecord(structuredClone(settings) as Record<string, unknown>);
}

export interface DebugExportInput {
    version: string;
    userAgent: string;
    viewport: { width: number; height: number };
    settings: object;
    frontend: DebugEntry[];
    backend: { entries: DebugEntry[] } | { error: string };
    now: Date;
}

export function buildDebugExport(input: DebugExportInput): Record<string, unknown> {
    return {
        app: 'lumi-copilot',
        version: input.version,
        exportedAt: input.now.toISOString(),
        userAgent: input.userAgent,
        viewport: input.viewport,
        settings: redactSettings(input.settings),
        frontend: input.frontend,
        backend: input.backend,
    };
}

/** `lumi-copilot-debug-<yyyymmdd-hhmm>.json` in the user's local time. */
export function debugFileName(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `lumi-copilot-debug-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}
