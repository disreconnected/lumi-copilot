// Usage stats (D45): per user in `stats.json` ({ v: 1, timeZone?, g, c, ch }), c keyed by character id and ch by chat
// id. Every operation of one user runs on one queue, so a stats.get sees every record made before it. Writes are
// debounced (2 s) and flushed by flush(). Recording never fails the request it belongs to: errors are logged.
// The counting rules follow ST-Copilot src/features/feature-stats.js (MIT, Copyright (c) 2026 Quaren) `recordStat`.
import { addStat, dayKey } from '../shared/stats';
import type { StatDays, StatMetric, StatsView } from '../shared/types';
import { detectGroup, fetchMessages, readChat, type Deps, type RawMessage } from './gather';
import { readUserJson, type UserStorage } from './store';

export const STATS_PATH = 'stats.json';
/** How long a chat's character (or "group chat") is remembered before it is looked up again. */
const SCOPE_TTL_MS = 60_000;

export interface StatsFile {
    v: 1;
    timeZone?: string;
    g: StatDays;
    c: Record<string, StatDays>;
    ch: Record<string, StatDays>;
}

export interface StatsOptions {
    /** Delay before a change is written (default 2000 ms). */
    debounceMs?: number;
    now?: () => Date;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Maps keyed by ids from the chat (a chat or character id may be '__proto__') have no prototype.
const newMap = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

function normalizeDays(raw: unknown): StatDays {
    const out: StatDays = newMap<number[]>();
    if (!isObject(raw)) return out;
    for (const [key, row] of Object.entries(raw)) {
        if (/^\d{8}$/.test(key) && Array.isArray(row)) out[key] = row.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0));
    }
    return out;
}

function normalizeGroup(raw: unknown): Record<string, StatDays> {
    const out = newMap<StatDays>();
    if (!isObject(raw)) return out;
    for (const [key, days] of Object.entries(raw)) out[key] = normalizeDays(days);
    return out;
}

export function normalizeStatsFile(raw: unknown): StatsFile {
    const r = isObject(raw) ? raw : {};
    const file: StatsFile = { v: 1, g: normalizeDays(r.g), c: normalizeGroup(r.c), ch: normalizeGroup(r.ch) };
    if (typeof r.timeZone === 'string' && isValidTimeZone(r.timeZone)) file.timeZone = r.timeZone;
    return file;
}

export function isValidTimeZone(timeZone: string): boolean {
    if (!timeZone || timeZone.length > 100) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
        return true;
    } catch {
        return false;
    }
}

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export type Stats = ReturnType<typeof createStats>;

export function createStats(storage: UserStorage, deps: Deps, options: StatsOptions = {}) {
    const debounceMs = options.debounceMs ?? 2000;
    const now = options.now ?? (() => new Date());
    const { log } = deps;
    const files = new Map<string, StatsFile>();
    const queues = new Map<string, Promise<unknown>>();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const dirty = new Set<string>();
    /** Users whose stats.json exists but could not be parsed: counted in memory, never written over it. */
    const unreadable = new Set<string>();
    const scopes = new Map<string, { characterId: string | null; at: number }>();

    function enqueue<T>(userId: string, fn: () => Promise<T>): Promise<T> {
        const previous = queues.get(userId) ?? Promise.resolve();
        const run = previous.then(fn);
        const tail = run.then(
            () => undefined,
            () => undefined,
        );
        queues.set(userId, tail);
        void tail.then(() => {
            if (queues.get(userId) === tail) queues.delete(userId);
        });
        return run;
    }

    /**
     * The cached file; a read failure is rethrown and not cached (an empty file would overwrite the real one). A file
     * that exists but does not parse is counted from empty in memory and never written (see `unreadable`).
     */
    async function load(userId: string): Promise<StatsFile> {
        const cached = files.get(userId);
        if (cached) return cached;
        const read = await readUserJson(storage, STATS_PATH, userId);
        if (read.status === 'corrupt') {
            unreadable.add(userId);
            log('warn', 'stats.json could not be read; stats are counted in memory and not saved, so the file is left as it is.');
        }
        const file = normalizeStatsFile(read.status === 'ok' ? read.value : null);
        files.set(userId, file);
        return file;
    }

    /** Write now, inside the user's queue. On failure the file stays dirty. */
    async function write(userId: string): Promise<void> {
        const timer = timers.get(userId);
        if (timer) clearTimeout(timer);
        timers.delete(userId);
        const file = files.get(userId);
        if (!dirty.has(userId) || !file || unreadable.has(userId)) return;
        await storage.setJson(STATS_PATH, file, { userId });
        dirty.delete(userId);
    }

    function markDirty(userId: string): void {
        if (unreadable.has(userId)) return;
        dirty.add(userId);
        const timer = timers.get(userId);
        if (timer) clearTimeout(timer);
        timers.set(
            userId,
            setTimeout(() => {
                timers.delete(userId);
                enqueue(userId, () => write(userId)).catch((error) => log('error', `stats save failed: ${errText(error)}`));
            }, debounceMs),
        );
    }

    /** The chat's single character id, or null for a group chat (D45), a chat without a character or one not found. */
    async function characterOf(userId: string, chatId: string): Promise<string | null> {
        const key = `${userId}\u0000${chatId}`;
        const cached = scopes.get(key);
        if (cached && Date.now() - cached.at < SCOPE_TTL_MS) return cached.characterId;
        let characterId: string | null = null;
        try {
            const chat = await readChat(deps, userId, chatId);
            let recent: RawMessage[] = [];
            try {
                recent = await fetchMessages(deps, chatId, 30);
            } catch (error) {
                log('warn', `stats: chat.getMessages failed: ${errText(error)}`);
            }
            characterId = detectGroup(chat, recent).isGroup ? null : chat.character_id || null;
        } catch (error) {
            log('warn', `stats: chat ${chatId} could not be read: ${errText(error)}`);
        }
        scopes.set(key, { characterId, at: Date.now() });
        return characterId;
    }

    const pending = new Set<Promise<unknown>>();

    return {
        /** Count `value` of `metric` for the chat (global, its character, the chat). Never throws; queued. */
        record(userId: string, chatId: string, metric: StatMetric, value = 1): void {
            if (!value || !Number.isFinite(value) || !chatId) return;
            const done = enqueue(userId, async () => {
                const characterId = await characterOf(userId, chatId);
                const file = await load(userId);
                const key = dayKey(now(), file.timeZone);
                file.g = addStat(file.g, key, metric, value);
                if (characterId) file.c[characterId] = addStat(file.c[characterId] ?? newMap(), key, metric, value);
                file.ch[chatId] = addStat(file.ch[chatId] ?? newMap(), key, metric, value);
                markDirty(userId);
            }).catch((error) => log('warn', `stats: could not record ${metric}: ${errText(error)}`));
            pending.add(done);
            void done.then(() => pending.delete(done));
        },

        get(userId: string, chatId: string): Promise<StatsView> {
            return enqueue(userId, async () => {
                const characterId = await characterOf(userId, chatId);
                const file = await load(userId);
                return { g: file.g, c: characterId ? file.c[characterId] ?? {} : null, ch: file.ch[chatId] ?? {} };
            });
        },

        /** Store the user's timezone (an unknown zone is ignored). */
        setTimezone(userId: string, timeZone: string): Promise<void> {
            return enqueue(userId, async () => {
                if (!isValidTimeZone(timeZone)) {
                    log('warn', `stats: unknown time zone "${String(timeZone).slice(0, 100)}" ignored`);
                    return;
                }
                const file = await load(userId);
                if (file.timeZone === timeZone) return;
                file.timeZone = timeZone;
                markDirty(userId);
            });
        },

        /** Delete every count (the timezone stays) and write at once. Also repairs an unreadable file: the user asked to delete it all. */
        reset(userId: string): Promise<void> {
            return enqueue(userId, async () => {
                const file = await load(userId);
                files.set(userId, { v: 1, ...(file.timeZone ? { timeZone: file.timeZone } : {}), g: newMap(), c: newMap(), ch: newMap() });
                unreadable.delete(userId);
                markDirty(userId);
                await write(userId);
            });
        },

        /** Write every pending change now (best effort). */
        async flushAll(): Promise<void> {
            await Promise.all(
                [...dirty].map((userId) => enqueue(userId, () => write(userId)).catch((error) => log('error', `stats save failed: ${errText(error)}`))),
            );
        },

        /** Resolves when every record() made so far is applied (tests). */
        async settle(): Promise<void> {
            await Promise.all([...pending]);
        },
    };
}
