// Deleted-chat cleanup: Spindle has no chat-deleted event, so once per user per backend run (after that user's first
// request) the chats that have Copilot files are looked up one by one, and the session and attachment files of chats
// that no longer exist are removed. Only a `null` from chats.get counts as deleted; a throw keeps the files. A wrong
// userId also makes chats.get return null, so every run first checks one chat the host lists for the user and stops
// when that check fails.
import { listedPath } from './attachments';
import type { Deps } from './gather';
import { checkChatId, type Store, type UserStorage } from './store';

/** Delay after a user's first request before the cleanup runs (it is background work, not part of the page load). */
export const CLEANUP_DELAY_MS = 60_000;

const SESSIONS_DIR = 'sessions/';
const ATTACHMENTS_DIR = 'attachments/';
const SESSION_FILE = /^([^/]+)\.json$/;

function validChatId(id: string): string | null {
    try {
        return checkChatId(id);
    } catch {
        return null;
    }
}

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function createChatCleanup(deps: Deps, store: Store, storage: UserStorage, options: { delayMs?: number | null } = {}) {
    const { spindle, log } = deps;
    const delayMs = options.delayMs === undefined ? CLEANUP_DELAY_MS : options.delayMs;
    const started = new Set<string>();
    const running = new Set<Promise<unknown>>();

    async function listed(prefix: string, userId: string): Promise<string[]> {
        try {
            const entries = await storage.list(prefix, userId);
            return Array.isArray(entries) ? entries.map((entry) => listedPath(entry, prefix)) : [];
        } catch (error) {
            log('warn', `cleanup: could not list ${prefix}: ${errText(error)}`);
            return [];
        }
    }

    /** Chat ids that have a session file (`sessions/<id>.json`) or an attachment folder (`attachments/<id>/...`). */
    async function chatIdsWithFiles(userId: string): Promise<{ ids: Set<string>; attachmentFiles: Map<string, string[]> }> {
        const ids = new Set<string>();
        for (const path of await listed(SESSIONS_DIR, userId)) {
            const id = SESSION_FILE.exec(path)?.[1];
            if (id && validChatId(id)) ids.add(id);
        }
        const attachmentFiles = new Map<string, string[]>();
        for (const path of await listed(ATTACHMENTS_DIR, userId)) {
            const slash = path.indexOf('/');
            if (slash <= 0) continue;
            const id = path.slice(0, slash);
            if (!validChatId(id)) continue;
            ids.add(id);
            attachmentFiles.set(id, [...(attachmentFiles.get(id) ?? []), `${ATTACHMENTS_DIR}${path}`]);
        }
        return { ids, attachmentFiles };
    }

    /** Whether chats.get answers for this user: one chat the host lists must be found. */
    async function lookupWorks(userId: string): Promise<boolean> {
        const page = await spindle.chats.list({ limit: 1, userId });
        const first = page?.data?.[0];
        if (!first?.id) return false;
        return (await spindle.chats.get(first.id, userId)) !== null;
    }

    async function removeChat(userId: string, chatId: string, files: string[]): Promise<void> {
        await store.dropBucket(userId, chatId);
        for (const path of files) await storage.delete(path, userId);
        if (files.length) {
            try {
                await storage.delete(`${ATTACHMENTS_DIR}${chatId}`, userId);
            } catch {
                // an empty folder left behind is harmless
            }
        }
    }

    /** Remove the files of the user's deleted chats now. Returns the removed chat ids. Errors in the check propagate. */
    async function run(userId: string): Promise<string[]> {
        const { ids, attachmentFiles } = await chatIdsWithFiles(userId);
        if (!ids.size) return [];
        if (!(await lookupWorks(userId))) {
            log('warn', 'cleanup skipped: the chat lookup did not find a chat the host lists, so nothing was removed.');
            return [];
        }
        const removed: string[] = [];
        for (const chatId of ids) {
            let chat: unknown;
            try {
                chat = await spindle.chats.get(chatId, userId);
            } catch (error) {
                log('warn', `cleanup: chat ${chatId} could not be looked up (${errText(error)}); its files are kept.`);
                continue;
            }
            if (chat !== null) continue;
            try {
                await removeChat(userId, chatId, attachmentFiles.get(chatId) ?? []);
                removed.push(chatId);
            } catch (error) {
                log('warn', `cleanup: files of deleted chat ${chatId} could not all be removed: ${errText(error)}`);
            }
        }
        if (removed.length) log('info', `cleanup: removed Copilot files of ${removed.length} deleted chat(s).`);
        return removed;
    }

    return {
        run,

        /** Run once for this user in this backend run, after the delay, in the background. Never throws. */
        schedule(userId: string): void {
            if (delayMs === null || !userId || started.has(userId)) return;
            started.add(userId);
            const timer = setTimeout(() => {
                const done = run(userId).catch((error) => log('warn', `cleanup failed, nothing more was removed: ${errText(error)}`));
                running.add(done);
                void done.then(() => running.delete(done));
            }, delayMs);
            (timer as { unref?: () => void }).unref?.();
        },

        /** Resolves when the runs started so far are finished (tests). */
        async settle(): Promise<void> {
            await Promise.all([...running]);
        },
    };
}

export type ChatCleanup = ReturnType<typeof createChatCleanup>;
