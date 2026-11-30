// The controller owns all state (settings, chat, bucket, generation) outside the Preact tree, so chat tracking,
// hotkeys and the debug handle work even when no window is mounted.
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import type { ApiEvents } from '../../shared/api';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { errorMessage } from '../../shared/rpc';
import type { Bucket, Session } from '../../shared/types';
import { createApi } from '../api';
import type { RpcClient } from '../rpc-client';
import { chatIdFromEvent } from '../lib/chat-events';
import { createAttachmentActions } from './attachment-actions';
import { createCharacterActions } from './character-actions';
import { createGenerationActions } from './generation-actions';
import { createLorebookActions } from './lorebook-actions';
import { createMemoryActions } from './memory-actions';
import { createSessionActions } from './session-actions';
import { createSettingsActions } from './settings-actions';
import { createStatsActions } from './stats-actions';
import { createStore, type Store } from './store';

/** A streaming reply renders at most this often in low performance mode (D50). */
const LOW_PERF_THROTTLE_MS = 250;
import type { AppState, ConnectionOption, DialogRequest, DialogResult, Env } from './types';

const INFO_REFRESH_EVENTS = ['MESSAGE_SENT', 'MESSAGE_DELETED', 'GENERATION_ENDED'];

export function createController(ctx: SpindleFrontendContext, rpc: RpcClient) {
    const isMobile = (() => {
        try {
            return !!ctx.client?.getInfo?.().isMobile;
        } catch {
            return false;
        }
    })();

    const store: Store<AppState> = createStore<AppState>({
        phase: 'loading',
        error: null,
        toast: null,
        settings: DEFAULT_SETTINGS,
        chatId: null,
        characterId: null,
        chat: null,
        chatLoading: false,
        bucket: null,
        busy: null,
        stream: null,
        visible: false,
        ghost: false,
        settingsOpen: false,
        dialog: null,
        connections: [],
        isMobile,
        memories: [],
        pendingAttachments: [],
        uploading: false,
        lightbox: null,
    }, { throttleMs: (): number => (store.get().settings.performanceMode ? LOW_PERF_THROTTLE_MS : 40) });
    const api = createApi(rpc);
    const cleanups: Array<() => void> = [];
    let toastId = 0;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let chatSeq = 0;
    let disposed = false;
    let dialogResolver: ((result: DialogResult | null) => void) | null = null;
    /** Reads the composer's current text (set by the Composer component) for the payload inspector. */
    let draftReader: () => string = () => '';

    const activeSession = (): Session | null => {
        const bucket = store.get().bucket;
        return bucket?.sessions.find((s) => s.id === bucket.activeSessionId) ?? null;
    };

    const env: Env = {
        store,
        api,
        rpc,
        ctx,
        toast(text, tone = 'error', durationMs = 5000) {
            if (toastTimer) clearTimeout(toastTimer);
            toastId += 1;
            store.set({ toast: { id: toastId, text, tone } });
            toastTimer = setTimeout(() => store.set({ toast: null }), durationMs);
        },
        async confirm({ title, message, confirmLabel, cancelLabel, danger }) {
            try {
                const result = await ctx.ui.showConfirm({
                    title,
                    message,
                    confirmLabel,
                    cancelLabel,
                    variant: danger ? 'danger' : 'info',
                });
                return result.confirmed;
            } catch {
                return window.confirm(`${title}\n\n${message}`);
            }
        },
        activeSession,
        target() {
            const { chatId, bucket } = store.get();
            return chatId && bucket?.activeSessionId ? { chatId, sessionId: bucket.activeSessionId } : null;
        },
        applyBucket(chatId, bucket) {
            if (store.get().chatId === chatId) store.set({ bucket });
        },
    };

    /** In-window name dialog; resolves null when cancelled. */
    function ask(request: DialogRequest): Promise<DialogResult | null> {
        dialogResolver?.(null);
        return new Promise((resolve) => {
            dialogResolver = resolve;
            store.set({ dialog: request });
        });
    }
    function answerDialog(result: DialogResult | null): void {
        const resolve = dialogResolver;
        dialogResolver = null;
        store.set({ dialog: null });
        resolve?.(result);
    }

    const settingsActions = createSettingsActions(env, ask);
    const sessionActions = createSessionActions(env, ask);
    const generation = createGenerationActions(env);
    const lorebook = createLorebookActions(env);
    const characters = createCharacterActions(env);
    const memory = createMemoryActions(env);
    const attachments = createAttachmentActions(env);
    const stats = createStatsActions(env);

    // ---- chat tracking ---------------------------------------------------------------------------------------

    function currentChatFromHost(): string | null {
        try {
            return ctx.getActiveChat().chatId ?? null;
        } catch {
            return null;
        }
    }

    /** Fetch chat.info and the bucket for a chat; late replies for a previous chat are dropped. */
    async function setChat(chatId: string | null): Promise<void> {
        const token = ++chatSeq;
        generation.abortGeneration();
        // A viewer from the old chat closes, and a late attachment.get of it is dropped. Pending files stay: they are
        // uploaded into the chat they are sent in.
        attachments.closeLightbox();
        store.set({ chatId, characterId: null, chat: null, bucket: null, busy: null, stream: null, chatLoading: !!chatId });
        if (!chatId) return;
        try {
            const [chat, bucket] = await Promise.all([api.call('chat.info', { chatId }), api.call('bucket.get', { chatId })]);
            if (token !== chatSeq) return;
            store.set({ chat, characterId: chat.characterId, bucket, chatLoading: false });
            autoLoadBoundProfile(chatId, chat.characterId);
        } catch (error) {
            if (token !== chatSeq) return;
            store.set({ chatLoading: false });
            env.toast(`Could not load the chat: ${errorMessage(error)}`);
        }
    }

    /** Apply the profile bound to this chat (first) or its character, unless it is already active. */
    function autoLoadBoundProfile(chatId: string, characterId: string | null): void {
        const name = settingsActions.boundProfileName(chatId, characterId);
        if (!name || name === store.get().settings.activeProfile) return;
        settingsActions.selectProfile(name);
    }

    function onChatEvent(payload: unknown): void {
        if (store.get().phase !== 'ready') return; // init() reads the active chat once settings are loaded
        const fromPayload = chatIdFromEvent(payload);
        const next = fromPayload === undefined ? currentChatFromHost() : fromPayload;
        if (next === store.get().chatId) return;
        void setChat(next);
    }

    let infoTimer: ReturnType<typeof setTimeout> | null = null;
    /** Refresh the roleplay message count (CTX slider maximum), debounced. */
    function refreshChatInfo(delay = 400): void {
        if (infoTimer) clearTimeout(infoTimer);
        infoTimer = setTimeout(async () => {
            const chatId = store.get().chatId;
            if (!chatId || store.get().phase !== 'ready') return;
            try {
                const chat = await api.call('chat.info', { chatId });
                if (store.get().chatId !== chatId) return;
                const previous = store.get().chat?.messageCount ?? chat.messageCount;
                store.set({ chat });
                // "All" stays all: a depth that covered the whole chat follows its growth (as in ST-Copilot).
                const depth = store.get().settings.contextDepth;
                if (chat.messageCount > previous && depth >= previous) settingsActions.updateSettings({ contextDepth: chat.messageCount });
            } catch {
                /* the old count stays */
            }
        }, delay);
    }

    // ---- startup -------------------------------------------------------------------------------------------------

    async function loadConnections(): Promise<void> {
        try {
            const api2 = ctx.connections;
            if (!api2) return;
            const supportsKinds = !!ctx.host?.capabilities?.['connection-kinds-v1'];
            const listed: ReadonlyArray<{ id: string; name: string; model?: string }> = supportsKinds
                ? await api2.list({ kind: 'llm' })
                : await api2.list();
            const connections: ConnectionOption[] = listed.map((c) => ({ id: c.id, name: c.name, model: c.model }));
            store.set({ connections });
        } catch {
            /* the select still offers "Current connection" */
        }
    }

    async function init(): Promise<void> {
        store.set({ phase: 'loading', error: null });
        try {
            await rpc.waitForBackend();
            stats.sendTimezone();
            const settings = await api.call('settings.get');
            if (disposed) return;
            settingsActions.setLoadedSettings(settings);
            store.set({ phase: 'ready' });
            void loadConnections();
            void memory.loadMemories();
            await setChat(currentChatFromHost());
        } catch (error) {
            if (!disposed) store.set({ phase: 'error', error: errorMessage(error) });
        }
    }

    function start(): void {
        const on = (name: string, handler: (payload: unknown) => void) => {
            try {
                cleanups.push(ctx.events.on(name, handler));
            } catch {
                /* event not available on this host */
            }
        };
        on('CHAT_SWITCHED', (payload) => onChatEvent(payload));
        on('CHAT_CHANGED', (payload) => onChatEvent(payload));
        for (const name of INFO_REFRESH_EVENTS) on(name, () => refreshChatInfo());

        cleanups.push(
            rpc.onEvent('bucket.changed', (data) => {
                const event = data as ApiEvents['bucket.changed'];
                const state = store.get();
                // Never overwrite the live stream, and ignore other chats.
                if (event.chatId !== state.chatId || state.busy) return;
                store.set({ bucket: event.bucket });
            }),
            rpc.onEvent('memory.changed', (data) => memory.applyMemories((data as ApiEvents['memory.changed']).memories)),
            rpc.onEvent('settings.changed', (data) => settingsActions.applyRemoteSettings((data as ApiEvents['settings.changed']).settings)),
            rpc.onHello(() => {
                stats.sendTimezone();
                // A restarted backend: reload everything once it is up.
                if (store.get().phase !== 'loading') void init();
            }),
        );
        void init();
    }

    function dispose(): void {
        disposed = true;
        generation.abortGeneration();
        void settingsActions.flushSettings();
        if (toastTimer) clearTimeout(toastTimer);
        if (infoTimer) clearTimeout(infoTimer);
        dialogResolver?.(null);
        for (const cleanup of cleanups.splice(0)) {
            try {
                cleanup();
            } catch {
                /* keep tearing down */
            }
        }
    }

    return {
        store,
        env,
        ...settingsActions,
        ...sessionActions,
        ...generation,
        ...lorebook,
        ...characters,
        ...memory,
        ...attachments,
        ...stats,
        start,
        init,
        dispose,
        setChat,
        refreshChatInfo,
        answerDialog,
        ask,
        setDraftReader(reader: () => string) {
            draftReader = reader;
        },
        getDraft: () => draftReader(),
        setUi(patch: Partial<Pick<AppState, 'visible' | 'ghost' | 'settingsOpen'>>) {
            store.set(patch);
        },
        dismissToast() {
            store.set({ toast: null });
        },
        getSnapshot() {
            const { chatId, characterId, bucket, phase, busy } = store.get();
            return { phase, busy, chatId, characterId, sessionId: bucket?.activeSessionId ?? null, bucket: bucket as Bucket | null };
        },
    };
}

export type Controller = ReturnType<typeof createController>;
