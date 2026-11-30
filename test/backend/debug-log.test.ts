import { describe, expect, test } from 'bun:test';
import { clipText, createDebugLog } from '../../src/backend/debug-log';
import { createHarness, raw } from './fake-spindle';

const CHAT = 'chat1';

describe('createDebugLog', () => {
    test('a ring buffer per user; no user sees the entries of another', () => {
        let t = 0;
        const log = createDebugLog(3, () => ++t);
        log.add('u1', 'a');
        log.add('u2', 'other');
        log.add('u1', 'b', { n: 1 });
        expect(log.entries('u1')).toEqual([
            { ts: 1, type: 'a' },
            { ts: 3, type: 'b', data: { n: 1 } },
        ]);
        expect(log.entries('u2').map((e) => e.type)).toEqual(['other']);
        expect(log.entries('u3')).toEqual([]);
        for (let i = 0; i < 5; i++) log.add('u1', `x${i}`);
        expect(log.entries('u1').map((e) => e.type)).toEqual(['x2', 'x3', 'x4']);
    });
});

describe('clipText', () => {
    test('blanks quoted spans and shortens long text', () => {
        expect(clipText('lorebook change (edit "Secret Entry") failed: ANCHOR not found: "the hidden text..."')).toBe(
            'lorebook change (edit "…") failed: ANCHOR not found: "…"',
        );
        const long = clipText('x'.repeat(1000));
        expect(clipText("stats: chat 'My Secret Chat' could not be read")).toBe("stats: chat '…' could not be read");
        expect(long).toHaveLength(300);
        expect(long.endsWith('…')).toBe(true);
    });
});

describe('clipText lines', () => {
    test('only the first line is kept', () => {
        expect(clipText('first line\nsecond line with SECRET')).toBe('first line');
        expect(clipText('first\r\nsecond SECRET')).toBe('first');
    });
});

describe('debug.log', () => {
    test('generation start and end with kind, duration and tokens; never the text', async () => {
        const h = createHarness({ messages: [raw(0, 'assistant', 'SECRET-RP')] });
        const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
        h.setScript(['SECRET-REPLY', { done: { usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } } }]);
        await h.stream('generate.send', { chatId: CHAT, sessionId: sessionId!, text: 'SECRET-DRAFT' });
        const { entries } = await h.call('debug.log', undefined);
        const start = entries.find((e) => e.type === 'gen.start');
        const end = entries.find((e) => e.type === 'gen.end');
        expect(start?.data).toEqual({ kind: 'send' });
        expect(end?.data).toMatchObject({ kind: 'send', tokIn: 5, tokOut: 2, error: null });
        expect(typeof end?.data?.ms).toBe('number');
        expect(JSON.stringify(entries)).not.toMatch(/SECRET/);
    });

    test('a failed generation records its error', async () => {
        const h = createHarness();
        const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
        h.setScript([{ error: 'provider down' }]);
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId: sessionId! });
        h.setScript([{ error: 'provider down' }]);
        await h.stream('generate.send', { chatId: CHAT, sessionId: sessionId!, text: 'hi' });
        const { entries } = await h.call('debug.log', undefined);
        expect(entries.find((e) => e.type === 'gen.end')?.data).toMatchObject({ kind: 'send', error: 'provider down', tokIn: 0, tokOut: 0 });
    });

    test('handler errors record the method and message, not the params; aborts are not errors', async () => {
        const h = createHarness();
        await expect(h.call('session.setOverride', { chatId: CHAT, sessionId: 'x', key: 'SECRET-KEY-NAME', value: 'SECRET-VALUE' })).rejects.toThrow();
        await expect(h.call('attachment.get', { chatId: CHAT, id: 'att_1_abcde' })).rejects.toThrow('File not available.');
        const { entries } = await h.call('debug.log', undefined);
        const errors = entries.filter((e) => e.type === 'rpc.error');
        expect(errors.map((e) => e.data?.method)).toEqual(['session.setOverride', 'attachment.get']);
        expect(errors[1].data?.message).toBe('File not available.');
        // quoted parts of a message (here the key) are blanked
        expect(errors[0].data?.message).toBe('Invalid override key "…".');
        expect(JSON.stringify(entries)).not.toMatch(/SECRET/);
        // another user sees none of it
        expect((await h.call('debug.log', undefined, { userId: 'u2' })).entries.filter((e) => e.type === 'rpc.error')).toEqual([]);
    });

    test('warn and error log lines belong to no user: they reach the host log and are stored nowhere', async () => {
        const h = createHarness({ chat: null });
        // a missing chat makes the stats lookup warn
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await h.backend.settle();
        expect(h.calls.logs).toContain(`warn [lumi_copilot] stats: chat ${CHAT} could not be read: Chat not found.`);
        for (const userId of ['u1', 'u2']) {
            const { entries } = await h.call('debug.log', undefined, { userId });
            expect(entries.some((e) => e.type.startsWith('log.'))).toBe(false);
        }
    });
});
