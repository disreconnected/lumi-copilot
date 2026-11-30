// One handler per method of the Api contract (src/shared/api.ts). index.ts is the only file that touches the
// `spindle` global; everything here receives it, so tests can pass a fake.
import type { SpindleAPI } from 'lumiverse-spindle-types';
import type { ApiEvents, ApiMethod, ApiParams, ApiResult } from '../shared/api';
import {
    clearOverrides,
    createSession,
    deleteActiveSession,
    deleteMessage,
    exportSession,
    getActiveSession,
    importSession,
    renameSession,
    replaceSession,
    selectSwipe,
    setActiveSession,
    setOverride,
    setTemporary,
    updateMessage,
} from '../shared/session-ops';
import { errorMessage, isAbortError } from '../shared/rpc';
import { OVERRIDE_KEYS, effectiveSettings } from '../shared/settings';
import { keepMatchingRecords } from '../shared/tools';
import type { Bucket, CopilotMessage, Session } from '../shared/types';
import { createAttachments } from './attachments';
import { createChatEditHandlers } from './chat-edits';
import { createChatCleanup } from './cleanup';
import { createCharacterHandlers } from './characters';
import { clipText, createDebugLog } from './debug-log';
import { createGenerator, type GenerateOptions } from './generate';
import { getCharacterName, getChatInfo, listPickerMessages, type Deps } from './gather';
import { createLorebookHandlers } from './lorebook-handlers';
import { createLorebooks } from './lorebooks';
import { createMemoryHandlers, newestFirst } from './memory';
import type { Handler, HandlerContext } from './rpc-server';
import { createSounds } from './sounds';
import { createStats } from './stats';
import { Store, type LogFn } from './store';

export interface BackendOptions extends GenerateOptions {
    version: string;
    /** Debounce before a changed bucket is written (default 400 ms). */
    debounceMs?: number;
    /** Debounce before changed stats are written (default 2000 ms). */
    statsDebounceMs?: number;
    /** Delay before a user's deleted-chat cleanup runs (default 60 s); null turns it off. */
    cleanupDelayMs?: number | null;
    /** Override the logger (default: spindle.log with the "[lumi_copilot]" prefix). */
    log?: LogFn;
}

export type TypedHandlers = { [M in ApiMethod]: (params: ApiParams<M>, ctx: HandlerContext) => Promise<ApiResult<M>> | ApiResult<M> };

const LOG_PREFIX = '[lumi_copilot]';

function makeLog(spindle: SpindleAPI): LogFn {
    return (level, message) => {
        try {
            spindle.log[level](`${LOG_PREFIX} ${message}`);
        } catch {
            // logging must never break a request
        }
    };
}

function requireString(value: unknown, name: string): string {
    if (typeof value !== 'string' || !value) throw new Error(`Invalid request: ${name} is required.`);
    return value;
}

function deleteSessionById(bucket: Bucket, sessionId: string): Bucket {
    if (!bucket.sessions.some((s) => s.id === sessionId)) return bucket;
    if (bucket.activeSessionId === sessionId) return deleteActiveSession(bucket);
    return { ...bucket, sessions: bucket.sessions.filter((s) => s.id !== sessionId) };
}

function findSession(bucket: Bucket, sessionId: string): Session {
    const session = bucket.sessions.find((s) => s.id === sessionId);
    if (!session) throw new Error('Session not found.');
    return session;
}

function isOverrideKey(key: string): boolean {
    return (OVERRIDE_KEYS as readonly string[]).includes(key) || /^charField_[A-Za-z_]+$/.test(key);
}

/** Picked roleplay message ids as stored: strings, without repeats, in the order given (D44). */
function cleanIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const ids = value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200);
    return Array.from(new Set(ids)).slice(0, 5000);
}

export function createBackend(spindle: SpindleAPI, options: BackendOptions) {
    const debug = createDebugLog();
    // The log function is not told the user, so its lines never go to the per-user debug log (D52).
    const log: LogFn = options.log ?? makeLog(spindle);
    const deps: Deps = { spindle, log };
    let broadcast: (name: keyof ApiEvents, data: unknown, userId: string | undefined) => void = () => {};
    // World book events are not always tied to a user; then every frontend is told (broadcast without a userId).
    const lorebooks = createLorebooks(deps, { onChanged: (userId, bookId) => broadcast('lorebook.changed', { bookId }, userId) });
    deps.lorebooks = lorebooks;

    const store = new Store(spindle.userStorage, {
        debounceMs: options.debounceMs,
        log,
        onBucketChanged: (userId, chatId, bucket) => broadcast('bucket.changed', { chatId, bucket }, userId),
        onSettingsChanged: (userId, settings) => broadcast('settings.changed', { settings }, userId),
        onMemoriesChanged: (userId, memories) => broadcast('memory.changed', { memories: newestFirst(memories) }, userId),
    });
    const stats = createStats(spindle.userStorage, deps, { debounceMs: options.statsDebounceMs });
    const attachments = createAttachments(spindle.userStorage, log);
    const sounds = createSounds(spindle.userStorage, store, log);
    const cleanup = createChatCleanup(deps, store, spindle.userStorage, { delayMs: options.cleanupDelayMs });

    /** Background work (attachment cleanup) still running; settle() waits for it. */
    const background = new Set<Promise<unknown>>();
    /** Chats whose attachments were already cleaned up in this backend run (after their first bucket.get). */
    const prunedChats = new Set<string>();

    /** Remove the chat's attachment files no message points to any more (D46). Runs in the background, never throws. */
    function schedulePrune(userId: string, chatId: string): void {
        const run = (async () => {
            const bucket = await store.read(userId, chatId);
            await attachments.prune(userId, chatId, bucket);
        })().catch((error) => log('warn', `attachment cleanup failed: ${errorMessage(error)}`));
        background.add(run);
        void run.then(() => background.delete(run));
    }

    const generator = createGenerator(
        deps,
        store,
        { coalesceMs: options.coalesceMs, syncMs: options.syncMs, askTimeoutMs: options.askTimeoutMs },
        {
            stat: (userId, chatId, metric, value) => stats.record(userId, chatId, metric, value),
            debug: (userId, type, data) => debug.add(userId, type, data),
            messagesDropped: schedulePrune,
        },
    );

    /** Run a pure bucket edit under the chat's queue and return the new bucket. */
    const edit = (ctx: HandlerContext, chatId: unknown, fn: (bucket: Bucket) => Bucket): Promise<Bucket> =>
        store.mutate(ctx.userId, requireString(chatId, 'chatId'), fn);

    const lorebookHandlers = createLorebookHandlers(deps, store, lorebooks);

    const handlers: TypedHandlers = {
        ping: () => ({ version: options.version }),

        'settings.get': (_params, ctx) => {
            // The first request of each page load: start this user's deleted-chat cleanup (once per backend run).
            cleanup.schedule(ctx.userId);
            return store.getSettings(ctx.userId);
        },
        'settings.set': (params, ctx) => store.setSettings(ctx.userId, params?.settings),

        'chat.info': (params, ctx) => getChatInfo(deps, ctx.userId, requireString(params?.chatId, 'chatId')),

        'bucket.get': async (params, ctx) => {
            const bucket = await edit(ctx, params?.chatId, (b) => getActiveSession(b, true).bucket);
            const key = `${ctx.userId}\u0000${params.chatId}`;
            if (!prunedChats.has(key)) {
                prunedChats.add(key);
                schedulePrune(ctx.userId, params.chatId);
            }
            return bucket;
        },

        'session.create': async (params, ctx) => {
            const bucket = await edit(ctx, params.chatId, (b) => {
                const name = typeof params.name === 'string' ? params.name.trim() : '';
                return createSession(b, { name: name || undefined, isTemporary: params.isTemporary === true, dropActiveTemporary: true }).bucket;
            });
            // The new session may have dropped the active temporary one (and its attachments).
            schedulePrune(ctx.userId, params.chatId);
            // Only an explicit new session counts (session.js:416-432), not the automatic one of bucket.get.
            stats.record(ctx.userId, params.chatId, 'sess', 1);
            return bucket;
        },
        'session.select': async (params, ctx) => {
            const bucket = await edit(ctx, params.chatId, (b) => setActiveSession(b, requireString(params.sessionId, 'sessionId')));
            // Leaving a temporary session drops it (and its attachments).
            schedulePrune(ctx.userId, params.chatId);
            return bucket;
        },
        'session.rename': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const name = typeof params.name === 'string' ? params.name.trim() : '';
                return name ? renameSession(b, params.sessionId, name) : b;
            }),
        'session.delete': async (params, ctx) => {
            const bucket = await edit(ctx, params.chatId, (b) => getActiveSession(deleteSessionById(b, params.sessionId), true).bucket);
            schedulePrune(ctx.userId, params.chatId);
            return bucket;
        },
        'session.setTemporary': (params, ctx) =>
            edit(ctx, params.chatId, (b) => setTemporary(b, params.sessionId, params.isTemporary === true)),
        'session.setOverride': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                if (typeof params.key !== 'string' || !isOverrideKey(params.key)) throw new Error(`Invalid override key "${String(params.key)}".`);
                return setOverride(b, params.sessionId, params.key, params.value);
            }),
        'session.clearOverrides': (params, ctx) => edit(ctx, params.chatId, (b) => clearOverrides(b, params.sessionId)),
        'session.setPicked': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const session = b.sessions.find((s) => s.id === params.sessionId);
                if (!session) return b;
                return replaceSession(b, { ...session, pickedMessageIds: cleanIds(params.ids) });
            }),

        'session.export': async (params, ctx) => {
            const chatId = requireString(params.chatId, 'chatId');
            const session = findSession(await store.read(ctx.userId, chatId), params.sessionId);
            return exportSession(session, await getCharacterName(deps, ctx.userId, chatId));
        },
        'session.import': async (params, ctx) => {
            const imported = importSession(params.data);
            const clean: Session = {
                ...imported,
                messages: imported.messages.map((m): CopilotMessage => (m.pending ? { ...m, pending: false } : m)),
            };
            const bucket = await edit(ctx, params.chatId, (b) => setActiveSession({ ...b, sessions: [...b.sessions, clean] }, clean.id));
            // Making the import active drops the previously active temporary session (and its attachments).
            schedulePrune(ctx.userId, params.chatId);
            return bucket;
        },

        'message.update': async (params, ctx) => {
            let edited = false;
            const bucket = await edit(ctx, params.chatId, (b) => {
                const session = findSession(b, params.sessionId);
                const patch: Pick<Partial<CopilotMessage>, 'content' | 'starred' | 'toolCalls'> = {};
                if (typeof params.patch?.content === 'string') {
                    patch.content = params.patch.content;
                    // Tool records follow fences by position (D37): an edit keeps only those its fences still match.
                    const message = session.messages.find((m) => m.id === params.messageId);
                    edited = message !== undefined;
                    const records = message && (message.swipes?.length ? message.swipes[message.swipeIndex ?? 0]?.toolCalls : message.toolCalls);
                    if (records) {
                        const kept = keepMatchingRecords(records, patch.content);
                        if (kept !== records) patch.toolCalls = kept;
                    }
                }
                if (typeof params.patch?.starred === 'boolean') patch.starred = params.patch.starred;
                if (!Object.keys(patch).length) return b;
                const next = updateMessage(session, params.messageId, patch);
                return next === session ? b : replaceSession(b, next);
            });
            // An edit of the text counts (ui-chat.js:1100, :1119); starring does not.
            if (edited) stats.record(ctx.userId, params.chatId, 'edit', 1);
            return bucket;
        },
        'message.delete': async (params, ctx) => {
            const bucket = await edit(ctx, params.chatId, (b) => {
                const session = findSession(b, params.sessionId);
                const next = deleteMessage(session, params.messageId);
                return next === session ? b : replaceSession(b, next);
            });
            schedulePrune(ctx.userId, params.chatId);
            return bucket;
        },
        'message.selectSwipe': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const session = findSession(b, params.sessionId);
                const index = Number(params.index);
                if (!Number.isFinite(index)) return b;
                const next = selectSwipe(session, params.messageId, index);
                return next === session ? b : replaceSession(b, next);
            }),

        'generate.send': (params, ctx) => generator.send(ctx, params),
        'generate.regenerate': (params, ctx) => generator.regenerate(ctx, params),
        'generate.continue': (params, ctx) => generator.continue(ctx, params),
        'generate.preview': (params, ctx) => generator.preview(ctx, params),
        'generate.answer': (params, ctx) => generator.answer(ctx, params),

        ...lorebookHandlers,
        'lorebook.resolve': async (params, ctx) => {
            const result = await lorebookHandlers['lorebook.resolve'](params, ctx);
            // feature-lorebook-ui.js:334 counts the changes that were applied.
            const applied = result.results.filter((r) => r.ok).length;
            if (applied) stats.record(ctx.userId, params.chatId, 'lb', applied);
            return result;
        },
        ...createCharacterHandlers(deps, store, { onChanged: (userId, characterId) => broadcast('character.changed', { characterId }, userId) }),
        ...createChatEditHandlers(deps, store),
        ...createMemoryHandlers(deps, store),

        'chat.messages': async (params, ctx) => {
            const chatId = requireString(params?.chatId, 'chatId');
            const globals = await store.getSettings(ctx.userId);
            const session = (await store.read(ctx.userId, chatId)).sessions.find((s) => s.id === params.sessionId);
            return { messages: await listPickerMessages(deps, chatId, effectiveSettings(globals, session?.overrides)) };
        },

        'attachment.upload': (params, ctx) => attachments.upload(ctx.userId, params),
        'attachment.get': async (params, ctx) => ({ data: await attachments.get(ctx.userId, requireString(params?.chatId, 'chatId'), params.id) }),

        'stats.setTimezone': async (params, ctx) => {
            await stats.setTimezone(ctx.userId, typeof params?.timeZone === 'string' ? params.timeZone : '');
            return { ok: true };
        },
        'stats.get': (params, ctx) => stats.get(ctx.userId, requireString(params?.chatId, 'chatId')),
        'stats.record': (params, ctx) => {
            // Only the quick-prompt count comes from the frontend (ui-widgets.js:33); the rest is counted here.
            if (params?.metric !== 'qp') throw new Error('Invalid metric.');
            stats.record(ctx.userId, requireString(params.chatId, 'chatId'), 'qp', 1);
            return { ok: true };
        },
        'stats.reset': async (_params, ctx) => {
            await stats.reset(ctx.userId);
            return { ok: true };
        },

        'sounds.list': (_params, ctx) => sounds.list(ctx.userId),
        'sounds.get': async (params, ctx) => ({ dataUrl: await sounds.get(ctx.userId, params?.id) }),
        'sounds.upload': (params, ctx) => sounds.upload(ctx.userId, params),
        'sounds.delete': async (params, ctx) => {
            await sounds.delete(ctx.userId, params?.id);
            return { ok: true };
        },

        'debug.log': (_params, ctx) => ({ entries: debug.entries(ctx.userId) }),
    };

    // Every handler error goes to the caller's debug log: the method and the message, never the params (D52).
    const wrapped: Record<string, Handler> = {};
    for (const [method, handler] of Object.entries(handlers as unknown as Record<string, Handler>)) {
        wrapped[method] = async (params, ctx) => {
            try {
                return await handler(params, ctx);
            } catch (error) {
                if (!ctx.signal?.aborted && !isAbortError(error)) {
                    debug.add(ctx.userId, 'rpc.error', { method, message: clipText(errorMessage(error)) });
                }
                throw error;
            }
        };
    }

    return {
        handlers: wrapped,
        store,
        cleanup,
        /** Wire the RPC server's broadcast in once it exists (events go to every frontend of that user). */
        setBroadcast(fn: (name: keyof ApiEvents, data: unknown, userId: string | undefined) => void) {
            broadcast = fn;
        },
        flushAll: async () => {
            await Promise.all([store.flushAll(), stats.flushAll()]);
        },
        /** Resolves when background work started so far is done: attachment cleanup and stats records (tests). */
        async settle(): Promise<void> {
            await Promise.all([...background]);
            await stats.settle();
            await cleanup.settle();
        },
    };
}

