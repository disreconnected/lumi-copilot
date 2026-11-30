// Persistence for settings, memories and per-chat session buckets on spindle.userStorage.
//
// - In-memory cache per user (settings) and per user+chat (bucket).
// - Every operation on one user+chat goes through a promise queue, so quick UI requests cannot lose updates.
// - Writes are debounced; flush() writes immediately (used when a generation finishes).
import type { SpindleAPI } from 'lumiverse-spindle-types';
import { emptyBucket, normalizeBucket } from '../shared/session-ops';
import { normalizeScope } from '../shared/memory';
import { normalizeSettings, type CopilotSettings } from '../shared/settings';
import type { Bucket, Memory } from '../shared/types';

export type UserStorage = SpindleAPI['userStorage'];
export type LogFn = (level: 'info' | 'warn' | 'error', message: string) => void;

export interface StoreOptions {
    /** Delay before a changed bucket is written (default 400 ms). */
    debounceMs?: number;
    log?: LogFn;
    /** Called after every non-silent bucket commit. */
    onBucketChanged?: (userId: string, chatId: string, bucket: Bucket) => void;
    onSettingsChanged?: (userId: string, settings: CopilotSettings) => void;
    /** Called after every memories write (stored order, oldest first). */
    onMemoriesChanged?: (userId: string, memories: Memory[]) => void;
}

export const SETTINGS_PATH = 'settings.json';
export const MEMORIES_PATH = 'memories.json';
const INTERRUPTED = 'Interrupted (the backend restarted).';

/** chatId when it is safe inside a storage path; throws 'Invalid chat id.' otherwise. */
export function checkChatId(chatId: string): string {
    if (typeof chatId !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(chatId) || chatId.includes('..')) throw new Error('Invalid chat id.');
    return chatId;
}

export function bucketPath(chatId: string): string {
    return `sessions/${checkChatId(chatId)}.json`;
}

export type UserJson = { status: 'ok'; value: unknown } | { status: 'missing' } | { status: 'corrupt' };

/**
 * A user's JSON file as it is on disk. 'missing': there is no file (the read throws and the file does not exist, or it
 * is empty). 'corrupt': the file exists but does not parse; callers must not overwrite it. A read that fails while the
 * file exists is rethrown (it says nothing about the content).
 */
export async function readUserJson(storage: UserStorage, path: string, userId: string): Promise<UserJson> {
    let text: unknown;
    try {
        text = await storage.read(path, userId);
    } catch (error) {
        let exists = false;
        try {
            exists = await storage.exists(path, userId);
        } catch {
            throw error;
        }
        if (exists) throw error;
        return { status: 'missing' };
    }
    if (typeof text !== 'string' || !text.trim()) return { status: 'missing' };
    try {
        return { status: 'ok', value: JSON.parse(text) };
    } catch {
        return { status: 'corrupt' };
    }
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value ? value : null;
}

/** Stored memories with a usable id, key and value; anything else in the file is dropped. */
export function normalizeMemories(raw: unknown): Memory[] {
    if (!Array.isArray(raw)) return [];
    const out: Memory[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const m = item as Record<string, unknown>;
        if (typeof m.id !== 'string' || !m.id || typeof m.key !== 'string' || typeof m.value !== 'string') continue;
        const memory: Memory = {
            id: m.id,
            key: m.key,
            value: m.value,
            scope: normalizeScope(m.scope),
            createdAt: typeof m.createdAt === 'number' ? m.createdAt : 0,
            characterId: stringOrNull(m.characterId),
            characterName: typeof m.characterName === 'string' ? m.characterName : '',
            chatId: stringOrNull(m.chatId),
            chatName: typeof m.chatName === 'string' ? m.chatName : '',
            sessionId: stringOrNull(m.sessionId),
            sessionName: typeof m.sessionName === 'string' ? m.sessionName : '',
            disabled: m.disabled === true,
        };
        if (typeof m.updatedAt === 'number') memory.updatedAt = m.updatedAt;
        out.push(memory);
    }
    return out;
}

function key(userId: string, chatId: string): string {
    return `${userId}\u0000${chatId}`;
}

interface Dirty {
    userId: string;
    chatId: string;
    timer: ReturnType<typeof setTimeout> | null;
}

export class Store {
    private readonly storage: UserStorage;
    private readonly debounceMs: number;
    private readonly log: LogFn;
    private readonly opts: StoreOptions;

    private readonly settings = new Map<string, CopilotSettings>();
    private readonly memories = new Map<string, Memory[]>();
    private readonly buckets = new Map<string, Bucket>();
    private readonly dirty = new Map<string, Dirty>();
    private readonly queues = new Map<string, Promise<unknown>>();

    constructor(storage: UserStorage, opts: StoreOptions = {}) {
        this.storage = storage;
        this.opts = opts;
        this.debounceMs = opts.debounceMs ?? 400;
        this.log = opts.log ?? (() => {});
    }

    /** Run fn after everything queued before it on the same key; a rejected fn does not break the chain. */
    private enqueue<T>(queueKey: string, fn: () => Promise<T>): Promise<T> {
        const previous = this.queues.get(queueKey) ?? Promise.resolve();
        const run = previous.then(fn);
        const tail = run.then(
            () => undefined,
            () => undefined,
        );
        this.queues.set(queueKey, tail);
        void tail.then(() => {
            if (this.queues.get(queueKey) === tail) this.queues.delete(queueKey);
        });
        return run;
    }

    // ---- settings ---------------------------------------------------------------------------------------------

    getSettings(userId: string): Promise<CopilotSettings> {
        return this.enqueue(`settings\u0000${userId}`, async () => {
            const cached = this.settings.get(userId);
            if (cached) return cached;
            // A read failure is rethrown and not cached: falling back to defaults would overwrite the real file on the next save.
            const raw = await this.storage.getJson<unknown>(SETTINGS_PATH, { fallback: null, userId });
            const settings = normalizeSettings(raw ?? {});
            this.settings.set(userId, settings);
            return settings;
        });
    }

    setSettings(userId: string, value: unknown): Promise<CopilotSettings> {
        return this.enqueue(`settings\u0000${userId}`, async () => {
            const settings = normalizeSettings(value);
            await this.storage.setJson(SETTINGS_PATH, settings, { userId });
            this.settings.set(userId, settings);
            this.opts.onSettingsChanged?.(userId, settings);
            return settings;
        });
    }

    /** Change the stored settings under the settings queue (no lost update against settings.set); null: no change. */
    updateSettings(userId: string, fn: (settings: CopilotSettings) => CopilotSettings | null): Promise<CopilotSettings> {
        return this.enqueue(`settings\u0000${userId}`, async () => {
            let current = this.settings.get(userId);
            if (!current) {
                const raw = await this.storage.getJson<unknown>(SETTINGS_PATH, { fallback: null, userId });
                current = normalizeSettings(raw ?? {});
                this.settings.set(userId, current);
            }
            const next = fn(current);
            if (!next) return current;
            const settings = normalizeSettings(next);
            await this.storage.setJson(SETTINGS_PATH, settings, { userId });
            this.settings.set(userId, settings);
            this.opts.onSettingsChanged?.(userId, settings);
            return settings;
        });
    }

    // ---- memories ---------------------------------------------------------------------------------------------

    private async loadMemories(userId: string): Promise<Memory[]> {
        const cached = this.memories.get(userId);
        if (cached) return cached;
        // As with settings, a read failure is rethrown and not cached.
        const raw = await this.storage.getJson<unknown>(MEMORIES_PATH, { fallback: null, userId });
        const memories = normalizeMemories(raw);
        this.memories.set(userId, memories);
        return memories;
    }

    /** Every memory of the user, in stored order (oldest first, the order the prompt lists them). */
    getMemories(userId: string): Promise<Memory[]> {
        return this.enqueue(`memories\u0000${userId}`, () => this.loadMemories(userId));
    }

    /** Apply fn to the user's memories and write them at once; returning the same array means no change. */
    mutateMemories<T>(userId: string, fn: (memories: Memory[]) => { memories: Memory[]; value: T }): Promise<{ memories: Memory[]; value: T }> {
        return this.enqueue(`memories\u0000${userId}`, async () => {
            const current = await this.loadMemories(userId);
            const result = fn(current);
            if (result.memories === current) return result;
            await this.storage.setJson(MEMORIES_PATH, result.memories, { userId });
            this.memories.set(userId, result.memories);
            try {
                this.opts.onMemoriesChanged?.(userId, result.memories);
            } catch (error) {
                this.log('warn', `onMemoriesChanged failed: ${String(error)}`);
            }
            return result;
        });
    }

    // ---- buckets ----------------------------------------------------------------------------------------------

    private async load(userId: string, chatId: string): Promise<Bucket> {
        const k = key(userId, chatId);
        const cached = this.buckets.get(k);
        if (cached) return cached;
        const path = bucketPath(chatId); // throws for an invalid id before anything is read
        // A read failure is rethrown and not cached: an empty bucket would overwrite the real file on the next save.
        const raw = await this.storage.getJson<unknown>(path, { fallback: null, userId });
        let bucket = raw ? normalizeBucket(raw, chatId) : emptyBucket(chatId);
        // A generation cannot survive a worker restart: whatever was streaming when the file was written is stale.
        if (bucket.sessions.some((s) => s.messages.some((m) => m.pending))) {
            bucket = {
                ...bucket,
                sessions: bucket.sessions.map((s) => ({
                    ...s,
                    messages: s.messages.map((m) => (m.pending ? { ...m, pending: false, error: m.error ?? INTERRUPTED } : m)),
                })),
            };
        }
        this.buckets.set(k, bucket);
        return bucket;
    }

    /** The current bucket (queued, so it sees every earlier mutation). */
    read(userId: string, chatId: string): Promise<Bucket> {
        return this.enqueue(key(userId, chatId), () => this.load(userId, chatId));
    }

    /**
     * Apply fn to the current bucket; fn returns the new bucket and a value. Returning the same object means no change.
     * `silent` skips the onBucketChanged notification (used for streaming progress syncs).
     */
    mutateWith<T>(
        userId: string,
        chatId: string,
        fn: (bucket: Bucket) => { bucket: Bucket; value: T },
        options: { silent?: boolean } = {},
    ): Promise<{ bucket: Bucket; value: T }> {
        return this.enqueue(key(userId, chatId), async () => {
            const current = await this.load(userId, chatId);
            const result = fn(current);
            if (result.bucket === current) return result;
            const committed = this.commit(userId, chatId, result.bucket, options.silent === true);
            return { bucket: committed, value: result.value };
        });
    }

    async mutate(
        userId: string,
        chatId: string,
        fn: (bucket: Bucket) => Bucket,
        options: { silent?: boolean } = {},
    ): Promise<Bucket> {
        const { bucket } = await this.mutateWith(userId, chatId, (b) => ({ bucket: fn(b), value: undefined }), options);
        return bucket;
    }

    private commit(userId: string, chatId: string, bucket: Bucket, silent: boolean): Bucket {
        const k = key(userId, chatId);
        const stamped: Bucket = { ...bucket, chatId, updatedAt: Date.now() };
        this.buckets.set(k, stamped);
        this.scheduleSave(userId, chatId);
        if (!silent) {
            try {
                this.opts.onBucketChanged?.(userId, chatId, stamped);
            } catch (error) {
                this.log('warn', `onBucketChanged failed: ${String(error)}`);
            }
        }
        return stamped;
    }

    private scheduleSave(userId: string, chatId: string): void {
        const k = key(userId, chatId);
        const entry: Dirty = this.dirty.get(k) ?? { userId, chatId, timer: null };
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
            entry.timer = null;
            this.flush(userId, chatId).catch((error) => this.log('error', `save of chat ${chatId} failed: ${String(error)}`));
        }, this.debounceMs);
        this.dirty.set(k, entry);
    }

    /** Write the chat's bucket now if it has unsaved changes. Rejects when the write fails (the bucket stays dirty). */
    flush(userId: string, chatId: string): Promise<void> {
        const k = key(userId, chatId);
        return this.enqueue(k, async () => {
            const entry = this.dirty.get(k);
            if (!entry) return;
            if (entry.timer) {
                clearTimeout(entry.timer);
                entry.timer = null;
            }
            const bucket = this.buckets.get(k);
            if (!bucket) {
                this.dirty.delete(k);
                return;
            }
            // On failure the bucket stays dirty: the next change or flush writes it again.
            await this.storage.setJson(bucketPath(chatId), bucket, { userId });
            this.dirty.delete(k);
        });
    }

    /**
     * Forget the chat's bucket (cache and pending save) and delete its file, after everything queued before it on the
     * chat. Returns whether a file was deleted. Used for chats that no longer exist.
     */
    dropBucket(userId: string, chatId: string): Promise<boolean> {
        const k = key(userId, chatId);
        return this.enqueue(k, async () => {
            const entry = this.dirty.get(k);
            if (entry?.timer) clearTimeout(entry.timer);
            this.dirty.delete(k);
            this.buckets.delete(k);
            const path = bucketPath(chatId);
            if (!(await this.storage.exists(path, userId))) return false;
            await this.storage.delete(path, userId);
            return true;
        });
    }

    /** Flush every pending write (best effort). */
    async flushAll(): Promise<void> {
        await Promise.all(
            [...this.dirty.values()].map((d) => this.flush(d.userId, d.chatId).catch((e) => this.log('error', String(e)))),
        );
    }
}
