// Controller behaviour against a scripted backend: chat tracking, streaming, abort, races.
import { expect, test } from 'bun:test';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import type { ChatInfo, GenerationChunk, GenerationResult } from '../../src/shared/api';
import { DEFAULT_SETTINGS, type CopilotSettings } from '../../src/shared/settings';
import type { Bucket, CopilotMessage, Session } from '../../src/shared/types';
import { createController } from '../../src/frontend/controller';
import type { RpcClient } from '../../src/frontend/rpc-client';

type Handler = (params: any, options?: { signal?: AbortSignal; onChunk?: (chunk: GenerationChunk) => void }) => unknown;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function message(id: string, role: 'user' | 'assistant', content: string, extra: Partial<CopilotMessage> = {}): CopilotMessage {
    return { id, role, content, timestamp: 1, ...extra };
}
function bucket(chatId: string, messages: CopilotMessage[] = [], overrides: Record<string, unknown> = {}): Bucket {
    const session: Session = { id: `s_${chatId}`, name: 'Session 1', created: 1, messages, isTemporary: false, overrides };
    return { version: 1, chatId, activeSessionId: session.id, sessions: [session], updatedAt: 1 };
}
const info = (chatId: string, characterId: string | null = `char_of_${chatId}`, messageCount = 10): ChatInfo => ({
    chatId,
    chatName: `Chat ${chatId}`,
    characterId,
    characterName: 'Char',
    isGroup: false,
    messageCount,
});

function setup(handlers: Record<string, Handler>, activeChat: string | null = 'a', settings: CopilotSettings = DEFAULT_SETTINGS) {
    const calls: Array<{ method: string; params: any }> = [];
    const events = new Map<string, Array<(data: unknown) => void>>();
    const hostEvents = new Map<string, (payload: unknown) => void>();
    const rpc = {
        async call(method: string, params: unknown, options?: any) {
            calls.push({ method, params });
            const handler = method === 'settings.get' ? () => settings : handlers[method];
            if (!handler) throw new Error(`no handler for ${method}`);
            return handler(params, options);
        },
        waitForBackend: async () => {},
        onEvent(name: string, handler: (data: unknown) => void) {
            events.set(name, [...(events.get(name) ?? []), handler]);
            return () => {};
        },
        onHello: () => () => {},
        dispose() {},
    } as unknown as RpcClient;
    const state = { chat: activeChat };
    const ctx = {
        getActiveChat: () => ({ chatId: state.chat, characterId: null }),
        events: { on: (name: string, handler: (payload: unknown) => void) => (hostEvents.set(name, handler), () => {}) },
        client: { getInfo: () => ({ isMobile: false }) },
        ui: { showConfirm: async () => ({ confirmed: true }) },
        host: { capabilities: {} },
    } as unknown as SpindleFrontendContext;
    const controller = createController(ctx, rpc);
    return {
        controller,
        calls,
        emit: (name: string, data: unknown) => (events.get(name) ?? []).forEach((h) => h(data)),
        switchChat(chatId: string | null, shape: 'chatId' | 'chat' = 'chatId') {
            state.chat = chatId;
            hostEvents.get('CHAT_SWITCHED')?.(shape === 'chatId' ? { chatId } : { chat: chatId ? { id: chatId } : null });
        },
    };
}

const baseHandlers = (): Record<string, Handler> => ({
    'chat.info': ({ chatId }) => info(chatId),
    'bucket.get': ({ chatId }) => bucket(chatId),
    'settings.set': ({ settings }) => settings,
});

test('init loads settings, chat info and the bucket of the active chat', async () => {
    const { controller } = setup(baseHandlers());
    controller.start();
    await wait(20);
    const state = controller.store.get();
    expect(state.phase).toBe('ready');
    expect(state.chatId).toBe('a');
    expect(state.characterId).toBe('char_of_a');
    expect(state.bucket?.chatId).toBe('a');
    expect(controller.getSnapshot()).toMatchObject({ chatId: 'a', sessionId: 's_a', characterId: 'char_of_a' });
    controller.dispose();
});

test('no chat open leaves the state empty', async () => {
    const { controller, calls } = setup(baseHandlers(), null);
    controller.start();
    await wait(20);
    expect(controller.store.get().chatId).toBeNull();
    expect(calls.some((c) => c.method === 'bucket.get')).toBe(false);
    controller.dispose();
});

test('switching chat handles both payload shapes and drops late replies for the old chat', async () => {
    const handlers = baseHandlers();
    handlers['bucket.get'] = async ({ chatId }) => {
        if (chatId === 'slow') await wait(60);
        return bucket(chatId);
    };
    const { controller, switchChat } = setup(handlers);
    controller.start();
    await wait(20);
    switchChat('slow');
    switchChat('b', 'chat');
    await wait(120);
    const state = controller.store.get();
    expect(state.chatId).toBe('b');
    expect(state.bucket?.chatId).toBe('b');
    switchChat(null);
    await wait(10);
    expect(controller.store.get().chatId).toBeNull();
    expect(controller.store.get().bucket).toBeNull();
    controller.dispose();
});

test('send streams into the live message, then the final bucket replaces it', async () => {
    const handlers = baseHandlers();
    const seen: string[] = [];
    handlers['generate.send'] = async ({ chatId, text }, options) => {
        const user = message('u1', 'user', text);
        const pending = message('m1', 'assistant', '', { pending: true });
        options!.onChunk!({ type: 'start', bucket: bucket(chatId, [user, pending]), messageId: 'm1' });
        options!.onChunk!({ type: 'reasoning', text: 'hmm ' });
        options!.onChunk!({ type: 'token', text: 'Hel' });
        options!.onChunk!({ type: 'token', text: 'lo' });
        await wait(80);
        seen.push(JSON.stringify(controller.store.get().stream));
        return { bucket: bucket(chatId, [user, message('m1', 'assistant', 'Hello')]), messageId: 'm1' } satisfies GenerationResult;
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    const done = controller.send('  hi  ');
    expect(controller.store.get().busy).toBe('send');
    await done;
    expect(JSON.parse(seen[0])).toEqual({ messageId: 'm1', content: 'Hello', reasoning: 'hmm ' });
    const state = controller.store.get();
    expect(state.busy).toBeNull();
    expect(state.stream).toBeNull();
    expect(state.bucket?.sessions[0].messages.map((m) => m.content)).toEqual(['hi', 'Hello']);
    controller.dispose();
});

test('stop aborts the call, then re-reads the bucket until the partial message is no longer pending', async () => {
    const handlers = baseHandlers();
    let reads = 0;
    handlers['bucket.get'] = ({ chatId }) => {
        reads += 1;
        // first read after the abort still shows the message as pending, the next one is final
        return reads === 1 ? bucket(chatId) : reads === 2 ? bucket(chatId, [message('m1', 'assistant', 'par', { pending: true })]) : bucket(chatId, [message('m1', 'assistant', 'par', { error: 'Aborted' })]);
    };
    handlers['generate.send'] = ({ chatId }, options) =>
        new Promise((_, reject) => {
            options!.onChunk!({ type: 'start', bucket: bucket(chatId, [message('m1', 'assistant', '', { pending: true })]), messageId: 'm1' });
            options!.signal!.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { aborted: true })));
        });
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    const done = controller.send('go');
    await wait(10);
    expect(controller.store.get().stream?.messageId).toBe('m1');
    controller.stop();
    await done;
    const state = controller.store.get();
    expect(state.busy).toBeNull();
    expect(state.stream).toBeNull();
    expect(state.toast).toBeNull(); // an abort is not an error
    expect(state.bucket?.sessions[0].messages[0].error).toBe('Aborted');
    expect(state.bucket?.sessions[0].messages[0].pending).toBeUndefined();
    controller.dispose();
});

test('switching chat aborts a running generation', async () => {
    const handlers = baseHandlers();
    let aborted = false;
    handlers['generate.send'] = (_params, options) =>
        new Promise((_, reject) => {
            options!.signal!.addEventListener('abort', () => {
                aborted = true;
                reject(Object.assign(new Error('Aborted'), { aborted: true }));
            });
        });
    const { controller, switchChat } = setup(handlers);
    controller.start();
    await wait(20);
    void controller.send('go');
    await wait(5);
    switchChat('b');
    await wait(40);
    expect(aborted).toBe(true);
    expect(controller.store.get().chatId).toBe('b');
    expect(controller.store.get().busy).toBeNull();
    controller.dispose();
});

test('a failed generation shows a toast and keeps the app usable', async () => {
    const handlers = baseHandlers();
    handlers['generate.send'] = () => {
        throw new Error('No connection configured');
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    await controller.send('x');
    expect(controller.store.get().toast?.text).toContain('No connection configured');
    expect(controller.store.get().busy).toBeNull();
    controller.dispose();
});

test('bucket.changed is ignored for other chats and while generating', async () => {
    const { controller, emit } = setup(baseHandlers());
    controller.start();
    await wait(20);
    emit('bucket.changed', { chatId: 'zzz', bucket: bucket('zzz') });
    expect(controller.store.get().bucket?.chatId).toBe('a');
    const changed = bucket('a', [message('x', 'user', 'from another tab')]);
    emit('bucket.changed', { chatId: 'a', bucket: changed });
    expect(controller.store.get().bucket?.sessions[0].messages).toHaveLength(1);
    controller.dispose();
});

test('settings echo from our own save does not overwrite edits typed since', async () => {
    const { controller, emit } = setup(baseHandlers());
    controller.start();
    await wait(20);
    controller.updateSettings({ maxTokens: 1234 });
    emit('settings.changed', { settings: { ...DEFAULT_SETTINGS, maxTokens: 1 } }); // arrives while the save is pending
    expect(controller.store.get().settings.maxTokens).toBe(1234);
    await controller.flushSettings();
    controller.dispose();
});

test('a profile bound to the chat is applied when the chat opens; the chat binding wins over the character', async () => {
    const settings: CopilotSettings = {
        ...DEFAULT_SETTINGS,
        profiles: { Wide: { maxTokens: 999 }, Narrow: { maxTokens: 111 } },
        activeProfile: '',
        profileBindings: { chat_a: 'Wide', char_char_of_a: 'Narrow' },
    };
    const { controller } = setup(baseHandlers(), 'a', settings);
    controller.start();
    await wait(30);
    expect(controller.store.get().settings.maxTokens).toBe(999);
    expect(controller.store.get().settings.activeProfile).toBe('Wide');
    controller.dispose();
});

test('swipe arrow past the last swipe generates a new one on that message', async () => {
    const handlers = baseHandlers();
    const regen: unknown[] = [];
    const msg = message('m1', 'assistant', 'one', { swipes: [{ content: 'one' }], swipeIndex: 0 });
    handlers['bucket.get'] = ({ chatId }) => bucket(chatId, [message('u', 'user', 'q'), msg]);
    handlers['generate.regenerate'] = (params) => {
        regen.push(params);
        return { bucket: bucket(params.chatId, [msg]), messageId: 'm1' };
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    await controller.stepSwipe(msg, 1);
    expect(regen).toEqual([{ chatId: 'a', sessionId: 's_a', messageId: 'm1' }]);
    controller.dispose();
});

test('an override equal to the global value is removed instead of stored', async () => {
    const handlers = baseHandlers();
    const sent: any[] = [];
    handlers['session.setOverride'] = (params) => {
        sent.push(params);
        return bucket(params.chatId);
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    await controller.setOverride('contextDepth', 3);
    await controller.setOverride('contextDepth', DEFAULT_SETTINGS.contextDepth);
    expect(sent.map((p) => p.value)).toEqual([3, null]);
    controller.dispose();
});

test('the CTX maximum follows chat growth and keeps "all" sticky', async () => {
    const handlers = baseHandlers();
    let count = 10;
    handlers['chat.info'] = ({ chatId }) => info(chatId, 'c', count);
    const { controller } = setup(handlers, 'a', { ...DEFAULT_SETTINGS, contextDepth: 10 });
    controller.start();
    await wait(20);
    count = 12;
    controller.refreshChatInfo(0);
    await wait(30);
    expect(controller.store.get().chat?.messageCount).toBe(12);
    expect(controller.store.get().settings.contextDepth).toBe(12);
    controller.dispose();
});

test('lorebook.resolve: the returned bucket replaces the store bucket and results are handed back', async () => {
    const handlers = baseHandlers();
    const seen: any[] = [];
    handlers['lorebook.resolve'] = (params) => {
        seen.push(params);
        return {
            bucket: bucket(params.chatId, [message('m1', 'assistant', 'rewritten')]),
            results: [{ ok: true }, { ok: false, error: 'Entry not found' }],
        };
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    const change = { action: 'edit' as const, uid: '1', worldName: 'Book' };
    const results = await controller.resolveProposal('m1', { apply: [change, change], reject: [], dismiss: [], keep: [] });
    expect(results).toEqual([{ ok: true }, { ok: false, error: 'Entry not found' }]);
    expect(seen[0]).toMatchObject({ chatId: 'a', sessionId: 's_a', messageId: 'm1' });
    expect(controller.store.get().bucket?.sessions[0].messages[0].content).toBe('rewritten');
    controller.dispose();
});

test('lorebook.resolve failing leaves the bucket alone, toasts, and returns null', async () => {
    const handlers = baseHandlers();
    handlers['lorebook.resolve'] = () => {
        throw new Error('Backend down');
    };
    const { controller } = setup(handlers);
    controller.start();
    await wait(20);
    const before = controller.store.get().bucket;
    const results = await controller.resolveProposal('m1', { apply: [], reject: [], dismiss: [], keep: [] });
    expect(results).toBeNull();
    expect(controller.store.get().bucket).toBe(before);
    expect(controller.store.get().toast).toMatchObject({ text: 'Backend down', tone: 'error' });
    controller.dispose();
});

test('toast tone defaults to error and can be success', async () => {
    const { controller } = setup(baseHandlers());
    controller.env.toast('plain');
    expect(controller.store.get().toast?.tone).toBe('error');
    controller.env.toast('[LB] Change applied.', 'success');
    expect(controller.store.get().toast?.tone).toBe('success');
    controller.dispose();
});
