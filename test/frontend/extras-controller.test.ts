// Attachments, picks and stats through the controller, against a scripted backend.
import { expect, test } from 'bun:test';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import type { ChatInfo, GenerationResult } from '../../src/shared/api';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { Attachment, Bucket, CopilotMessage, Session } from '../../src/shared/types';
import { createController } from '../../src/frontend/controller';
import type { RpcClient } from '../../src/frontend/rpc-client';

type Handler = (params: any) => unknown;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function bucket(chatId: string, messages: CopilotMessage[] = [], extra: Partial<Session> = {}): Bucket {
    const session: Session = { id: `s_${chatId}`, name: 'Session 1', created: 1, messages, isTemporary: false, overrides: {}, ...extra };
    return { version: 1, chatId, activeSessionId: session.id, sessions: [session], updatedAt: 1 };
}
const info = (chatId: string): ChatInfo => ({ chatId, chatName: chatId, characterId: 'c1', characterName: 'Char', isGroup: false, messageCount: 5 });

function setup(handlers: Record<string, Handler>) {
    const calls: Array<{ method: string; params: any }> = [];
    const rpc = {
        async call(method: string, params: unknown) {
            calls.push({ method, params });
            const handler = method === 'settings.get' ? () => DEFAULT_SETTINGS : handlers[method];
            if (!handler) throw new Error(`no handler for ${method}`);
            return handler(params);
        },
        waitForBackend: async () => {},
        onEvent: () => () => {},
        onHello: () => () => {},
        dispose() {},
    } as unknown as RpcClient;
    const toasts: string[] = [];
    const ctx = {
        getActiveChat: () => ({ chatId: 'a', characterId: null }),
        events: { on: () => () => {} },
        client: { getInfo: () => ({ isMobile: false }) },
        ui: { showConfirm: async () => ({ confirmed: true }) },
        host: { capabilities: {} },
    } as unknown as SpindleFrontendContext;
    const controller = createController(ctx, rpc);
    const toast = controller.env.toast;
    controller.env.toast = (text, ...rest) => {
        toasts.push(text);
        toast(text, ...rest);
    };
    return { controller, calls, toasts };
}

const base = (): Record<string, Handler> => ({
    'chat.info': ({ chatId }) => info(chatId),
    'bucket.get': ({ chatId }) => bucket(chatId),
    'stats.setTimezone': () => ({ ok: true }),
});
const att = (id: string, name: string, kind: 'image' | 'text' = 'text'): Attachment => ({ id, name, mime: kind === 'text' ? 'text/plain' : 'image/png', size: 3, kind });
const textFile = (name: string, body: string) => new File([body], name, { type: 'text/plain' });
const result = (chatId: string): GenerationResult => ({ bucket: bucket(chatId), messageId: 'm' });

async function ready(handlers: Record<string, Handler>) {
    const ctx = setup(handlers);
    ctx.controller.start();
    await wait(20);
    return ctx;
}

test('the timezone is sent on start, and a missing backend method never breaks startup', async () => {
    const withTz = await ready(base());
    expect(withTz.calls.find((c) => c.method === 'stats.setTimezone')?.params.timeZone).toBeTruthy();
    const { 'stats.setTimezone': _timezone, ...rest } = base();
    void _timezone;
    const without = await ready(rest);
    expect(without.controller.store.get().phase).toBe('ready');
});

test('picked files are read into the pending list; a refused file is named in a toast', async () => {
    const { controller, toasts } = await ready(base());
    await controller.addFiles([textFile('a.txt', 'hello'), textFile('bad.txt', `x${String.fromCharCode(0)}`)]);
    const pending = controller.store.get().pendingAttachments;
    expect(pending.map((p) => [p.name, p.kind, p.data])).toEqual([['a.txt', 'text', 'hello']]);
    expect(toasts.join('\n')).toContain('"bad.txt" is not a text file.');
    controller.removePending(pending[0].id);
    expect(controller.store.get().pendingAttachments).toEqual([]);
});

test('uploading sends each file once, clears the pending list and returns the stored metadata', async () => {
    const uploads: any[] = [];
    const { controller } = await ready({
        ...base(),
        'attachment.upload': (params) => {
            uploads.push(params);
            return att(`att_${uploads.length}`, params.name);
        },
    });
    await controller.addFiles([textFile('a.txt', 'one'), textFile('b.txt', 'two')]);
    const stored = await controller.uploadPending();
    expect(stored?.map((s) => s.id)).toEqual(['att_1', 'att_2']);
    expect(uploads.map((u) => [u.chatId, u.name, u.mime, u.kind, u.data])).toEqual([
        ['a', 'a.txt', 'text/plain', 'text', 'one'],
        ['a', 'b.txt', 'text/plain', 'text', 'two'],
    ]);
    expect(controller.store.get().pendingAttachments).toEqual([]);
    expect(controller.store.get().uploading).toBe(false);
});

test('a failed upload keeps every pending file, toasts the error and a retry uploads all again', async () => {
    let fail = true;
    const names: string[] = [];
    const { controller, toasts } = await ready({
        ...base(),
        'attachment.upload': (params) => {
            names.push(params.name);
            if (fail && params.name === 'b.txt') throw new Error('File too large.');
            return att(`att_${names.length}`, params.name);
        },
    });
    await controller.addFiles([textFile('a.txt', 'one'), textFile('b.txt', 'two')]);
    expect(await controller.uploadPending()).toBeNull();
    expect(controller.store.get().pendingAttachments).toHaveLength(2);
    expect(controller.store.get().uploading).toBe(false);
    expect(toasts.at(-1)).toBe('Could not upload "b.txt": File too large.');
    fail = false;
    expect((await controller.uploadPending())?.length).toBe(2);
    expect(names).toEqual(['a.txt', 'b.txt', 'a.txt', 'b.txt']);
});

test('a generation that starts during the upload keeps the pending files', async () => {
    const { controller, toasts } = await ready({
        ...base(),
        'attachment.upload': (params) => {
            controller.store.set({ busy: 'send' });
            return att('att_1', params.name);
        },
    });
    await controller.addFiles([textFile('a.txt', 'one')]);
    expect(await controller.uploadPending()).toBeNull();
    expect(controller.store.get().pendingAttachments).toHaveLength(1);
    expect(toasts.at(-1)).toContain('A reply started');
    expect(await controller.uploadPending()).toBeNull();
    expect(toasts.at(-1)).toBe('Please wait for the generation to finish.');
});

test('send carries the attachments, may have no text, and leaves the params alone without them', async () => {
    const sends: any[] = [];
    const { controller } = await ready({
        ...base(),
        'generate.send': (params) => (sends.push(params), result(params.chatId)),
    });
    await controller.send('  hi  ');
    await controller.send('', [att('att_1', 'a.txt')]);
    await controller.send('');
    expect(sends).toHaveLength(2);
    expect(sends[0]).toEqual({ chatId: 'a', sessionId: 's_a', text: 'hi' });
    expect('attachments' in sends[0]).toBe(false);
    expect(sends[1]).toEqual({ chatId: 'a', sessionId: 's_a', text: '', attachments: [att('att_1', 'a.txt')] });
});

test('the payload preview includes pending files: text bodies, and only names for images', async () => {
    const previews: any[] = [];
    const { controller } = await ready({ ...base(), 'generate.preview': (params) => (previews.push(params), { messages: [], text: '', tokens: 0 }) });
    await controller.previewPayload('draft');
    expect('pendingAttachments' in previews[0]).toBe(false);
    await controller.addFiles([textFile('a.txt', 'body')]);
    controller.store.set({ pendingAttachments: [...controller.store.get().pendingAttachments, { id: 'p2', name: 'pic.png', mime: 'image/png', kind: 'image', data: 'data:image/png;base64,AAAA', size: 3 }] });
    await controller.previewPayload('draft');
    expect(previews[1].pendingAttachments).toEqual([{ name: 'a.txt', kind: 'text', text: 'body' }, { name: 'pic.png', kind: 'image' }]);
});

test('the lightbox fetches a sent file once per chat and file, and reports a missing body', async () => {
    let gets = 0;
    const { controller } = await ready({
        ...base(),
        'attachment.get': ({ id }) => {
            gets += 1;
            if (id === 'gone') throw new Error('File not available.');
            return { data: `body of ${id}` };
        },
    });
    await controller.openAttachment(att('att_1', 'a.txt'));
    expect(controller.store.get().lightbox).toEqual({ kind: 'text', name: 'a.txt', data: 'body of att_1' });
    await controller.openAttachment(att('att_1', 'a.txt'));
    expect(gets).toBe(1);
    await controller.openAttachment(att('gone', 'old.txt'));
    expect(controller.store.get().lightbox).toEqual({ kind: 'text', name: 'old.txt', data: null, error: 'File not available.' });
    controller.closeLightbox();
    expect(controller.store.get().lightbox).toBeNull();
});

test('a pending file opens in the lightbox without a call', async () => {
    const { controller, calls } = await ready(base());
    await controller.addFiles([textFile('a.txt', 'local')]);
    controller.openPending(controller.store.get().pendingAttachments[0].id);
    expect(controller.store.get().lightbox).toEqual({ kind: 'text', name: 'a.txt', data: 'local' });
    expect(calls.some((c) => c.method === 'attachment.get')).toBe(false);
});

test('picks are saved by id for the active session and the bucket is applied', async () => {
    const saved: any[] = [];
    const { controller } = await ready({
        ...base(),
        'session.setPicked': (params) => (saved.push(params), bucket(params.chatId, [], { pickedMessageIds: params.ids })),
    });
    expect(await controller.setPicked(['m1', 'm3'])).toBe(true);
    expect(saved[0]).toEqual({ chatId: 'a', sessionId: 's_a', ids: ['m1', 'm3'] });
    expect(controller.env.activeSession()?.pickedMessageIds).toEqual(['m1', 'm3']);
});

test('picks go to the chat and session the picker was opened for, even after the chat changed', async () => {
    const saved: any[] = [];
    const listed: any[] = [];
    const { controller } = await ready({
        ...base(),
        'chat.messages': (params) => (listed.push(params), { messages: [] }),
        'session.setPicked': (params) => (saved.push(params), bucket(params.chatId, [], { pickedMessageIds: params.ids })),
    });
    const target = controller.env.target()!;
    expect(target).toEqual({ chatId: 'a', sessionId: 's_a' });
    await controller.setChat('b');
    expect(controller.env.target()).toEqual({ chatId: 'b', sessionId: 's_b' });
    await controller.pickerMessages(target);
    expect(listed[0]).toEqual({ chatId: 'a', sessionId: 's_a' });
    expect(await controller.setPicked(['m1'], target)).toBe(true);
    expect(saved).toEqual([{ chatId: 'a', sessionId: 's_a', ids: ['m1'] }]);
    // Chat b's bucket is untouched by chat a's answer.
    expect(controller.store.get().bucket?.chatId).toBe('b');
    expect(controller.env.activeSession()?.pickedMessageIds).toBeUndefined();
});

test('the payload preview clips big pending text so the call stays under the RPC limit', async () => {
    const previews: any[] = [];
    const { controller } = await ready({ ...base(), 'generate.preview': (params) => (previews.push(params), { messages: [], text: '', tokens: 0 }) });
    const big = 'x'.repeat(400_000);
    await controller.addFiles([textFile('a.txt', big), textFile('b.txt', big), textFile('c.txt', big)]);
    await controller.previewPayload('draft');
    const texts: string[] = previews[0].pendingAttachments.map((p: any) => p.text);
    expect(texts.every((t) => t.endsWith('more characters not shown]'))).toBe(true);
    expect(JSON.stringify(previews[0]).length).toBeLessThan(1_000_000);
});

test('changing chat closes the lightbox and drops a late file body, but keeps the pending files', async () => {
    let release: (value: { data: string }) => void = () => {};
    const { controller } = await ready({
        ...base(),
        'attachment.get': () => new Promise((resolve) => (release = resolve)),
    });
    await controller.addFiles([textFile('keep.txt', 'stay')]);
    const opening = controller.openAttachment(att('att_9', 'old.txt'));
    expect(controller.store.get().lightbox).toEqual({ kind: 'text', name: 'old.txt', data: null });
    await controller.setChat('b');
    expect(controller.store.get().lightbox).toBeNull();
    release({ data: 'late' });
    await opening;
    expect(controller.store.get().lightbox).toBeNull();
    expect(controller.store.get().pendingAttachments.map((p) => p.name)).toEqual(['keep.txt']);
});

test('the lightbox cache is capped by total size, oldest first', async () => {
    let gets = 0;
    const { controller } = await ready({
        ...base(),
        'attachment.get': () => (gets += 1, { data: 'x'.repeat(3_000_000) }),
    });
    for (const id of ['att_1', 'att_2', 'att_3']) await controller.openAttachment(att(id, `${id}.txt`));
    expect(gets).toBe(3); // 9 MB asked, 8 MB kept: att_1 is gone
    await controller.openAttachment(att('att_3', 'att_3.txt'));
    await controller.openAttachment(att('att_2', 'att_2.txt'));
    expect(gets).toBe(3);
    await controller.openAttachment(att('att_1', 'att_1.txt'));
    expect(gets).toBe(4);
});

test('the quick-prompt count is fire and forget: a failing call is swallowed', async () => {
    const records: any[] = [];
    const { controller } = await ready({ ...base(), 'stats.record': (params) => (records.push(params), { ok: true }) });
    controller.recordQuickPrompt();
    await wait(5);
    expect(records).toEqual([{ chatId: 'a', metric: 'qp' }]);
    const failing = await ready({ ...base(), 'stats.record': () => { throw new Error('boom'); } });
    failing.controller.recordQuickPrompt();
    await wait(5);
    expect(failing.controller.store.get().phase).toBe('ready');
    expect(failing.toasts).toEqual([]);
});

test('reset reports failure with a toast and success without one', async () => {
    let ok = false;
    const { controller, toasts } = await ready({
        ...base(),
        'stats.reset': () => {
            if (!ok) throw new Error('nope');
            return { ok: true };
        },
    });
    expect(await controller.resetStats()).toBe(false);
    expect(toasts).toEqual(['nope']);
    ok = true;
    expect(await controller.resetStats()).toBe(true);
});
