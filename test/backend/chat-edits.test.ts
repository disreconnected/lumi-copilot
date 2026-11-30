import { describe, expect, test } from 'bun:test';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

function rows(indices: number[]) {
    return indices.map((i) => raw(i, i % 2 ? 'user' : 'assistant', `text ${i}`, { id: `m${i}` }));
}

async function setup(extra: FakeOptions = {}) {
    const h = createHarness({ persona: { name: 'Sam', description: '' }, messages: rows([0, 1, 2, 3, 4, 5]), ...extra });
    const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
    return { h, sessionId: sessionId! };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const block = (changes: any[]) => '```chat-changes\n{"changes": ' + JSON.stringify(changes) + '}\n```';

async function reply(s: Setup, content: string) {
    s.h.setScript(['x']);
    const { result } = await s.h.stream('generate.send', { chatId: CHAT, sessionId: s.sessionId, text: 'go' });
    await s.h.call('message.update', { chatId: CHAT, sessionId: s.sessionId, messageId: result!.messageId, patch: { content } });
    return result!.messageId;
}

async function resolve(s: Setup, messageId: string, parts: Partial<Record<'apply' | 'reject' | 'dismiss' | 'keep', any[]>>, swipeIndex?: number) {
    return s.h.call('chatEdit.resolve', { chatId: CHAT, sessionId: s.sessionId, messageId, swipeIndex, apply: [], reject: [], dismiss: [], keep: [], ...parts });
}

const messageOf = (bucket: any, sessionId: string, id: string) => bucket.sessions.find((x: any) => x.id === sessionId).messages.find((m: any) => m.id === id);
const ops = (h: Setup['h'], op?: string) => h.calls.chatOps.filter((o) => !op || o.op === op);
const pendingOf = (m: any) => JSON.parse(/```chat-changes\n([\s\S]*?)\n```/.exec(m.content)![1]).changes as any[];

describe('chatEdit.validate', () => {
    const validate = (s: Setup, changes: any[]) => s.h.call('chatEdit.validate', { chatId: CHAT, changes });

    test('targets are exact index_in_chat values, gaps included, and carry the stored text', async () => {
        const s = await setup({ messages: rows([0, 1, 4, 7]) });
        const [ok, atPosition, range] = await validate(s, [
            { action: 'overwrite', msg_index: 7, content: 'x' },
            { action: 'overwrite', msg_index: 3, content: 'x' }, // array position 3 is index 7, but no message has index 3
            { action: 'delete', msg_range: [1, 5] },
        ]);
        expect(ok.ok).toBe(true);
        expect(ok.targets).toEqual([{ index: 7, id: 'm7', role: 'user', name: 'Sam', hidden: false, content: 'text 7' }]);
        expect(atPosition).toEqual({ ok: false, error: 'Message not found (Index: 3)', targets: [] });
        expect(range.targets.map((t) => t.index)).toEqual([1, 4]);
    });

    test('rename_chat, add, and the target-less actions', async () => {
        const s = await setup();
        const result = await validate(s, [
            { action: 'rename_chat', name: '  ' },
            { action: 'rename_chat', name: 'New' },
            { action: 'add', role: 'narrator', content: 'x' },
            { action: 'add', role: 'system', msg_index: -1 },
            { action: 'add', role: 'system' },
            { action: 'hide' },
            { action: 'unhide' },
            { action: 'regex', regex: 'x' },
        ]);
        expect(result.map((r) => r.error ?? 'ok')).toEqual([
            'Chat name cannot be empty',
            'ok',
            'Invalid role',
            'Index out of bounds',
            'ok',
            'Target index or range not specified',
            'Target index or range not specified',
            'Target index or range not specified',
        ]);
    });

    test('indices, ranges and anchors', async () => {
        const s = await setup({ messages: rows([0, 1, 2, 6]) });
        const result = await validate(s, [
            { action: 'hide', msg_indices: [1, 9, 10] },
            { action: 'hide', msg_range: [3, 5] },
            { action: 'hide', msg_range: [5, 3] },
            { action: 'delete', msg_indices: [1, 8] },
            { action: 'replace', msg_index: 1, patches: [{ search: 'text', replace: 'a' }, { search: 'zzzz qqqq', replace: 'b' }] },
            { action: 'replace', msg_index: 1, patches: [{ search: 'text 1', replace: 'text one' }, { search: 'one', replace: 'uno' }] },
            { action: 'bulk_replace', msg_range: [0, 2], replacements: [{ search: 'zzzz qqqq', replace: 'b' }] },
            { action: 'bulk_replace', msg_range: [0, 2], replacements: [{ search: 'text 2', replace: 'b' }] },
            { action: 'regex', msg_range: [0, 2], regex: '/(/' },
            { action: 'regex', msg_range: [0, 2], regex: '/nothing here/' },
            { action: 'regex', msg_range: [0, 2], regex: '/TEXT/i', replace: 'T' },
        ]);
        expect(result.map((r) => r.error ?? 'ok')).toEqual([
            'Indices not found: 9, 10',
            'Range [3-5] holds no messages',
            'Range [5-3] starts after it ends',
            'Message not found (Index: 8)',
            'ANCHOR not found in #1: "zzzz qqqq..."',
            'ok',
            'Anchors not found in the specified messages/range',
            'ok',
            'Invalid regex syntax',
            'Regex matched nothing in the specified messages/range',
            'ok',
        ]);
    });

    test('a system row (extra.spindle_role) is reported with the system role', async () => {
        const s = await setup({ messages: [raw(0, 'assistant', 'note', { extra: { spindle_role: 'system' } })] });
        const [r] = await validate(s, [{ action: 'overwrite', msg_index: 0, content: 'x' }]);
        expect(r.targets[0].role).toBe('system');
    });

    test('hidden messages are reported as hidden and validation writes nothing', async () => {
        const s = await setup({ messages: [raw(0, 'assistant', 'a', { hidden: true })] });
        const [r] = await validate(s, [{ action: 'unhide', msg_index: 0 }]);
        expect(r.targets[0].hidden).toBe(true);
        expect(s.h.calls.chatOps).toEqual([]);
    });
});

describe('chatEdit.resolve', () => {
    test('index drift: [delete #2, overwrite #4] overwrites the message whose index_in_chat is 4, not array position 4', async () => {
        const s = await setup();
        const del = { action: 'delete', msg_index: 2 };
        const over = { action: 'overwrite', msg_index: 4, content: 'NEW' };
        const id = await reply(s, 'Plan.\n\n' + block([del, over]));
        const { results } = await resolve(s, id, { apply: [del, over] });
        expect(results).toEqual([{ ok: true, affected: 1 }, { ok: true, affected: 1 }]);
        expect(ops(s.h).map((o) => [o.op, o.id])).toEqual([['deleteMessage', 'm2'], ['updateMessage', 'm4']]);
        expect(ops(s.h, 'updateMessage')[0].patch).toEqual({ content: 'NEW' });
        expect(s.h.world.messages.map((m) => [m.index_in_chat, m.content])).toEqual([[0, 'text 0'], [1, 'text 1'], [3, 'text 3'], [4, 'NEW'], [5, 'text 5']]);
    });

    test('an add in the middle shifts the rest of the batch and the items left on the card', async () => {
        const s = await setup();
        const add = { action: 'add', msg_index: 2, role: 'system', content: 'Inserted.' };
        const over = { action: 'overwrite', msg_index: 4, content: 'NEW' };
        const later = { action: 'append', msg_indices: [1, 3], content: '!' };
        const left = { action: 'prepend', msg_index: 3, content: '>' };
        const id = await reply(s, 'Plan.\n\n' + block([add, over, later, left]));
        const { results, bucket } = await resolve(s, id, { apply: [add, over, later], keep: [left] });
        expect(results.every((r) => r.ok)).toBe(true);

        const create = ops(s.h, 'runtimeState.write')[0].command;
        expect(create).toMatchObject({ kind: 'message.create', content: 'Inserted.', role: 'system', beforeId: 'm2' });
        expect(create.id).toMatch(/^[0-9a-f-]{36}$/);
        // overwrite #4 meant the old message 4 (now index 5); the append hit old 1 and old 3 (now 4)
        expect(ops(s.h, 'updateMessage').map((o) => [o.id, o.patch.content])).toEqual([['m4', 'NEW'], ['m1', 'text 1!'], ['m3', 'text 3!']]);
        expect(s.h.world.messages.map((m) => [m.index_in_chat, m.id])).toEqual([[0, 'm0'], [1, 'm1'], [2, create.id], [3, 'm2'], [4, 'm3'], [5, 'm4'], [6, 'm5']]);
        // the item that stays on the card still points at old message 3, which is #4 now
        expect(pendingOf(messageOf(bucket, s.sessionId, id))).toEqual([{ action: 'prepend', msg_index: 4, content: '>' }]);
    });

    test('a range the add falls inside keeps its old messages and never takes in the new one', async () => {
        const s = await setup();
        const add = { action: 'add', msg_index: 3, role: 'system', content: 'Inserted.' };
        const del = { action: 'delete', msg_range: [2, 4] };
        const id = await reply(s, 'x');
        const { results } = await resolve(s, id, { apply: [add, del] });
        expect(results).toEqual([{ ok: true, affected: 1 }, { ok: true, affected: 3 }]);
        expect(ops(s.h, 'deleteMessage').map((o) => o.id).sort()).toEqual(['m2', 'm3', 'm4']);
        expect(s.h.world.messages.map((m) => m.content)).toEqual(['text 0', 'text 1', 'Inserted.', 'text 5']);
    });

    test('a repeated index edits its message once', async () => {
        const s = await setup();
        const id = await reply(s, 'x');
        const { results } = await resolve(s, id, { apply: [{ action: 'prepend', msg_indices: [3, 3], content: 'P:' }] });
        expect(results).toEqual([{ ok: true, affected: 1 }]);
        expect(s.h.world.messages.find((m) => m.id === 'm3')!.content).toBe('P:text 3');
    });

    test('an add without msg_index appends; past the end appends; a gap inserts before the next message', async () => {
        const s = await setup({ messages: rows([0, 1, 4, 5]) });
        const id = await reply(s, 'x');
        await resolve(s, id, { apply: [{ action: 'add', role: 'user', content: 'tail' }, { action: 'add', msg_index: 99, role: 'assistant', content: 'far' }, { action: 'add', msg_index: 3, role: 'assistant', content: 'gap' }] });
        const creates = ops(s.h, 'runtimeState.write').map((o) => o.command);
        expect(creates[0].beforeId).toBeUndefined();
        expect(creates[1].beforeId).toBeUndefined();
        expect(creates[2].beforeId).toBe('m4');
        expect(s.h.world.messages.map((m) => m.content)).toEqual(['text 0', 'text 1', 'gap', 'text 4', 'text 5', 'tail', 'far']);
    });

    test('delete removes exactly one message per target', async () => {
        const s = await setup();
        const id = await reply(s, 'x');
        const one = await resolve(s, id, { apply: [{ action: 'delete', msg_index: 1 }] });
        expect(one.results).toEqual([{ ok: true, affected: 1 }]);
        expect(ops(s.h, 'deleteMessage').map((o) => o.id)).toEqual(['m1']);
        expect(s.h.world.messages.map((m) => m.id)).toEqual(['m0', 'm2', 'm3', 'm4', 'm5']);

        const many = await resolve(s, id, { apply: [{ action: 'delete', msg_indices: [2, 3] }, { action: 'delete', msg_range: [4, 5] }] });
        expect(many.results.map((r) => r.affected)).toEqual([2, 2]);
        expect(s.h.world.messages.map((m) => m.id)).toEqual(['m0']);
    });

    test('hide and unhide go in chunks of 500', async () => {
        const many = Array.from({ length: 1201 }, (_, i) => i);
        const s = await setup({ messages: rows(many) });
        const id = await reply(s, 'x');
        const { results } = await resolve(s, id, { apply: [{ action: 'hide', msg_range: [0, 1200] }] });
        expect(results).toEqual([{ ok: true, affected: 1201 }]);
        expect(ops(s.h, 'setMessagesHidden').map((o) => [o.ids.length, o.hidden])).toEqual([[500, true], [500, true], [201, true]]);
        expect(s.h.world.messages.every((m) => m.hidden)).toBe(true);

        const back = await resolve(s, id, { apply: [{ action: 'unhide', msg_indices: [3, 4] }] });
        expect(back.results).toEqual([{ ok: true, affected: 2 }]);
        expect(ops(s.h, 'setMessagesHidden').at(-1)).toEqual({ op: 'setMessagesHidden', ids: ['m3', 'm4'], hidden: false });
    });

    test('rename_chat sends only the name and leaves the metadata alone', async () => {
        const s = await setup({ chat: { name: 'Old', metadata: { keep: true } } });
        const id = await reply(s, 'x');
        const { results } = await resolve(s, id, { apply: [{ action: 'rename_chat', name: ' Fresh name ' }] });
        expect(results).toEqual([{ ok: true }]);
        expect(ops(s.h, 'chats.update')).toEqual([{ op: 'chats.update', id: CHAT, input: { name: 'Fresh name' } }]);
        const info = await s.h.call('chat.info', { chatId: CHAT });
        expect(info.chatName).toBe('Fresh name');
    });

    test('edits: replace, prepend, bulk_replace and regex, with affected counts and no write for an unchanged message', async () => {
        const s = await setup();
        const id = await reply(s, 'x');
        const { results } = await resolve(s, id, {
            apply: [
                { action: 'replace', msg_index: 1, patches: [{ search: 'text 1', replace: 'one' }] },
                { action: 'prepend', msg_indices: [2, 3], content: '> ' },
                { action: 'bulk_replace', msg_range: [0, 5], replacements: [{ search: 'text 4', replace: 'four' }] },
                { action: 'regex', msg_range: [0, 5], regex: '/^text (\\d)$/', replace: 'T$1' },
                { action: 'overwrite', msg_index: 0, content: 'T0' },
            ],
        });
        expect(results.map((r) => r.affected)).toEqual([1, 2, 1, 2, 0]);
        expect(s.h.world.messages.map((m) => m.content)).toEqual(['T0', 'one', '> text 2', '> text 3', 'four', 'T5']);
        expect(ops(s.h, 'updateMessage')).toHaveLength(6); // the unchanged overwrite wrote nothing
    });

    test('a failed change stays pending with its error; the others still run', async () => {
        const s = await setup();
        const bad = { action: 'overwrite', msg_index: 99, content: 'x' };
        const good = { action: 'overwrite', msg_index: 1, content: 'y' };
        const kept = { action: 'hide', msg_index: 0 };
        const id = await reply(s, 'Plan.\n\n' + block([bad, good, kept]));
        const { results, bucket } = await resolve(s, id, { apply: [bad, good], keep: [kept] });
        expect(results).toEqual([{ ok: false, error: 'Message not found (Index: 99)' }, { ok: true, affected: 1 }]);
        expect(pendingOf(messageOf(bucket, s.sessionId, id))).toEqual([kept, bad]);
        expect(messageOf(bucket, s.sessionId, id).content.startsWith('Plan.')).toBe(true);
    });

    test('a failed change before an add is shifted by it, as the chat is', async () => {
        const s = await setup();
        const bad = { action: 'replace', msg_index: 3, patches: [{ search: 'zzzz qqqq', replace: 'y' }] };
        const add = { action: 'add', msg_index: 0, role: 'user', content: 'first' };
        const id = await reply(s, block([bad, add]));
        const { bucket } = await resolve(s, id, { apply: [bad, add] });
        expect(pendingOf(messageOf(bucket, s.sessionId, id))).toEqual([{ ...bad, msg_index: 4 }]);
    });

    test('history lines: accepted with the affected count, rejected and dismissed without; the block goes when nothing is left', async () => {
        const s = await setup();
        const id = await reply(s, 'Plan.\n\n' + block([{ action: 'delete', msg_index: 1 }]));
        const { bucket } = await resolve(s, id, {
            apply: [{ action: 'delete', msg_indices: [1, 2] }, { action: 'hide', msg_range: [3, 4] }],
            reject: [{ action: 'overwrite', msg_index: 0, content: 'x' }],
            dismiss: [{ action: 'rename_chat', name: 'n' }],
        });
        const m = messageOf(bucket, s.sessionId, id);
        expect(m.historyLines).toEqual([
            '✓ **ACCEPTED**: `delete` on message [1, 2] (2 affected)',
            '✓ **ACCEPTED**: `hide` on message [3–4] (2 affected)',
            '✕ **REJECTED**: `overwrite` on message `#0`',
            '· **DISMISSED**: `rename_chat` on message `#?`',
        ]);
        expect(m.content).toBe('Plan.');
        expect(s.h.world.messages.filter((x) => x.hidden).map((x) => x.id)).toEqual(['m3', 'm4']);
    });

    test('an unknown message is refused before any write', async () => {
        const s = await setup();
        await expect(resolve(s, 'missing', { apply: [{ action: 'delete', msg_index: 1 }] })).rejects.toThrow('Message not found.');
        expect(s.h.calls.chatOps).toEqual([]);
    });
});
