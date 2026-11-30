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
import { OVERRIDE_KEYS } from '../shared/settings';
import { keepMatchingRecords } from '../shared/tools';
import type { Bucket, CopilotMessage, Session } from '../shared/types';
import { createChatEditHandlers } from './chat-edits';
import { createCharacterHandlers } from './characters';
import { createGenerator, type GenerateOptions } from './generate';
import { getCharacterName, getChatInfo, type Deps } from './gather';
import { createLorebookHandlers } from './lorebook-handlers';
import { createLorebooks } from './lorebooks';
import { createMemoryHandlers, newestFirst } from './memory';
import type { Handler, HandlerContext } from './rpc-server';
import { Store, type LogFn } from './store';

export interface BackendOptions extends GenerateOptions {
    version: string;
    /** Debounce before a changed bucket is written (default 400 ms). */
    debounceMs?: number;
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

export function createBackend(spindle: SpindleAPI, options: BackendOptions) {
    const log = options.log ?? makeLog(spindle);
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
    const generator = createGenerator(deps, store, { coalesceMs: options.coalesceMs, syncMs: options.syncMs, askTimeoutMs: options.askTimeoutMs });

    /** Run a pure bucket edit under the chat's queue and return the new bucket. */
    const edit = (ctx: HandlerContext, chatId: unknown, fn: (bucket: Bucket) => Bucket): Promise<Bucket> =>
        store.mutate(ctx.userId, requireString(chatId, 'chatId'), fn);

    const handlers: TypedHandlers = {
        ping: () => ({ version: options.version }),

        'settings.get': (_params, ctx) => store.getSettings(ctx.userId),
        'settings.set': (params, ctx) => store.setSettings(ctx.userId, params?.settings),

        'chat.info': (params, ctx) => getChatInfo(deps, ctx.userId, requireString(params?.chatId, 'chatId')),

        'bucket.get': (params, ctx) => edit(ctx, params?.chatId, (b) => getActiveSession(b, true).bucket),

        'session.create': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const name = typeof params.name === 'string' ? params.name.trim() : '';
                return createSession(b, { name: name || undefined, isTemporary: params.isTemporary === true, dropActiveTemporary: true }).bucket;
            }),
        'session.select': (params, ctx) => edit(ctx, params.chatId, (b) => setActiveSession(b, requireString(params.sessionId, 'sessionId'))),
        'session.rename': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const name = typeof params.name === 'string' ? params.name.trim() : '';
                return name ? renameSession(b, params.sessionId, name) : b;
            }),
        'session.delete': (params, ctx) =>
            edit(ctx, params.chatId, (b) => getActiveSession(deleteSessionById(b, params.sessionId), true).bucket),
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
                const indices = Array.from(
                    new Set((Array.isArray(params.indices) ? params.indices : []).filter((i): i is number => Number.isInteger(i) && i >= 0)),
                ).sort((a, c) => a - c);
                return replaceSession(b, { ...session, pickedChatIndices: indices });
            }),

        'session.export': async (params, ctx) => {
            const chatId = requireString(params.chatId, 'chatId');
            const session = findSession(await store.read(ctx.userId, chatId), params.sessionId);
            return exportSession(session, await getCharacterName(deps, ctx.userId, chatId));
        },
        'session.import': (params, ctx) => {
            const imported = importSession(params.data);
            const clean: Session = {
                ...imported,
                messages: imported.messages.map((m): CopilotMessage => (m.pending ? { ...m, pending: false } : m)),
            };
            return edit(ctx, params.chatId, (b) => setActiveSession({ ...b, sessions: [...b.sessions, clean] }, clean.id));
        },

        'message.update': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const session = findSession(b, params.sessionId);
                const patch: Pick<Partial<CopilotMessage>, 'content' | 'starred' | 'toolCalls'> = {};
                if (typeof params.patch?.content === 'string') {
                    patch.content = params.patch.content;
                    // Tool records follow fences by position (D37): an edit keeps only those its fences still match.
                    const message = session.messages.find((m) => m.id === params.messageId);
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
            }),
        'message.delete': (params, ctx) =>
            edit(ctx, params.chatId, (b) => {
                const session = findSession(b, params.sessionId);
                const next = deleteMessage(session, params.messageId);
                return next === session ? b : replaceSession(b, next);
            }),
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

        ...createLorebookHandlers(deps, store, lorebooks),
        ...createCharacterHandlers(deps, store, { onChanged: (userId, characterId) => broadcast('character.changed', { characterId }, userId) }),
        ...createChatEditHandlers(deps, store),
        ...createMemoryHandlers(deps, store),
    };

    return {
        handlers: handlers as unknown as Record<string, Handler>,
        store,
        /** Wire the RPC server's broadcast in once it exists (events go to every frontend of that user). */
        setBroadcast(fn: (name: keyof ApiEvents, data: unknown, userId: string | undefined) => void) {
            broadcast = fn;
        },
        flushAll: () => store.flushAll(),
    };
}

