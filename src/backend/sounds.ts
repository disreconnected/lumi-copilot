// Uploaded completion sounds (D48): `sounds/index.json` lists them, `sounds/<id>.txt` holds each data URL, per user.
// The setting chooses one as `custom_<id>`.
import { SOUND_MAX_BYTES } from '../shared/attachments';
import { SOUND_ID_RE } from '../shared/settings';
import type { CustomSound } from '../shared/types';
import { NOT_AVAILABLE, TOO_LARGE, UNSUPPORTED, base64Bytes, writeFile } from './attachments';
import { readUserJson, type LogFn, type Store, type UserStorage } from './store';

export const SOUNDS_INDEX = 'sounds/index.json';
export const INDEX_UNREADABLE = 'Sound list could not be read.';
const AUDIO_DATA_URL = /^data:audio\/[A-Za-z0-9.+-]+(?:;[A-Za-z0-9.+=_-]+)*;base64,/;
const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;

export function soundPath(id: string): string {
    if (typeof id !== 'string' || !SOUND_ID_RE.test(id)) throw new Error(NOT_AVAILABLE);
    return `sounds/${id}.txt`;
}

function normalizeIndex(raw: unknown): CustomSound[] {
    if (!Array.isArray(raw)) return [];
    const out: CustomSound[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const s = item as Record<string, unknown>;
        if (typeof s.id !== 'string' || !SOUND_ID_RE.test(s.id)) continue;
        out.push({ id: s.id, name: typeof s.name === 'string' && s.name ? s.name : 'Sound', size: typeof s.size === 'number' ? s.size : 0 });
    }
    return out;
}

/** Check an upload: an audio/* base64 data URL of at most SOUND_MAX_BYTES decoded. Returns the decoded size. */
export function validateSound(dataUrl: unknown): number {
    if (typeof dataUrl !== 'string') throw new Error(UNSUPPORTED);
    // Cheap bound before anything else: base64 is 4 characters per 3 bytes, plus the header.
    if (dataUrl.length > Math.ceil((SOUND_MAX_BYTES * 4) / 3) + 200) throw new Error(TOO_LARGE);
    const header = AUDIO_DATA_URL.exec(dataUrl);
    const base64 = header ? dataUrl.slice(header[0].length) : '';
    if (!header || !base64 || !BASE64_BODY.test(base64)) throw new Error(UNSUPPORTED);
    const size = base64Bytes(base64);
    if (size > SOUND_MAX_BYTES) throw new Error(TOO_LARGE);
    return size;
}

export function createSounds(storage: UserStorage, store: Store, log: LogFn, now: () => number = Date.now) {
    const queues = new Map<string, Promise<unknown>>();

    /** Index changes of one user run one after another. */
    function enqueue<T>(userId: string, fn: () => Promise<T>): Promise<T> {
        const run = (queues.get(userId) ?? Promise.resolve()).then(fn);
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

    /** The user's list; a missing file is an empty list. A file that exists but does not parse is never written over. */
    async function readIndex(userId: string): Promise<{ sounds: CustomSound[]; unreadable: boolean }> {
        const read = await readUserJson(storage, SOUNDS_INDEX, userId);
        if (read.status === 'corrupt') log('warn', 'sounds/index.json could not be read; sounds are left as they are.');
        return { sounds: normalizeIndex(read.status === 'ok' ? read.value : null), unreadable: read.status === 'corrupt' };
    }

    /** The list for a change: throws INDEX_UNREADABLE instead of returning an empty list for an unparsable file. */
    async function readIndexForWrite(userId: string): Promise<CustomSound[]> {
        const { sounds, unreadable } = await readIndex(userId);
        if (unreadable) throw new Error(INDEX_UNREADABLE);
        return sounds;
    }

    return {
        list(userId: string): Promise<CustomSound[]> {
            return enqueue(userId, async () => (await readIndex(userId)).sounds);
        },

        async get(userId: string, id: string): Promise<string> {
            const path = soundPath(id);
            try {
                const data = await storage.read(path, userId);
                if (typeof data === 'string' && data) return data;
            } catch {
                // reported below
            }
            throw new Error(NOT_AVAILABLE);
        },

        upload(userId: string, params: { name?: unknown; dataUrl?: unknown }): Promise<CustomSound> {
            const size = validateSound(params?.dataUrl);
            const name = (typeof params?.name === 'string' ? params.name.trim().slice(0, 100) : '') || 'Sound';
            const sound: CustomSound = { id: `snd_${now()}_${Math.random().toString(36).slice(2, 7)}`, name, size };
            return enqueue(userId, async () => {
                const index = await readIndexForWrite(userId);
                await writeFile(storage, soundPath(sound.id), params.dataUrl as string, userId);
                await storage.setJson(SOUNDS_INDEX, [...index, sound], { userId });
                return sound;
            });
        },

        /** Remove it from the index and storage; a completionSound pointing at it becomes 'none' (settings.changed). */
        async delete(userId: string, id: string): Promise<void> {
            const path = soundPath(id);
            await enqueue(userId, async () => {
                const index = await readIndexForWrite(userId);
                if (index.some((s) => s.id === id)) {
                    await storage.setJson(
                        SOUNDS_INDEX,
                        index.filter((s) => s.id !== id),
                        { userId },
                    );
                }
                try {
                    await storage.delete(path, userId);
                } catch (error) {
                    log('warn', `could not remove sound ${id}: ${error instanceof Error ? error.message : String(error)}`);
                }
            });
            await store.updateSettings(userId, (s) => (s.completionSound === `custom_${id}` ? { ...s, completionSound: 'none' } : null));
        },
    };
}

export type Sounds = ReturnType<typeof createSounds>;
