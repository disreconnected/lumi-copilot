import { describe, expect, test } from 'bun:test';
import { STAT_METRICS, dayKey } from '../../src/shared/stats';
import type { StatMetric } from '../../src/shared/types';
import { createHarness, raw, sleep, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';
const USAGE = { done: { usage: { prompt_tokens: 111, completion_tokens: 22, total_tokens: 133 } } };

async function setup(options: FakeOptions = { messages: [raw(0, 'assistant', 'Hello.')] }) {
    const h = createHarness(options);
    const bucket = await h.call('bucket.get', { chatId: CHAT });
    return { h, sessionId: bucket.activeSessionId! };
}

type H = Awaited<ReturnType<typeof setup>>['h'];

/** Today's counts per metric in each scope (g, c, ch), as stats.get returns them. */
async function today(h: H, userId = 'u1') {
    const view = await h.call('stats.get', { chatId: CHAT }, { userId });
    const pick = (days: Record<string, number[]> | null) => {
        if (!days) return null;
        const values = Object.values(days);
        expect(values.length).toBeLessThanOrEqual(1);
        const row = values[0] ?? [];
        return Object.fromEntries(STAT_METRICS.map((m, i) => [m, row[i] ?? 0])) as Record<StatMetric, number>;
    };
    return { g: pick(view.g)!, c: pick(view.c), ch: pick(view.ch)!, view };
}

describe('recording hooks', () => {
    test('a send counts one message and the run\'s tokens in every scope', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Hi!', USAGE]);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hello' });
        const { g, c, ch, view } = await today(h);
        for (const scope of [g, c!, ch]) expect(scope).toMatchObject({ msg: 1, regen: 0, sess: 0, tokIn: 111, tokOut: 22 });
        expect(Object.keys(view.g)).toEqual([dayKey(new Date())]);
    });

    test('a failed or stopped generation counts the message but no tokens', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['partial', { error: 'boom' }]);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one' });
        const controller = new AbortController();
        h.setScript(['x', { wait: new Promise<void>(() => {}) }]);
        const stopped = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'two' }, { signal: controller.signal });
        await sleep(20);
        controller.abort();
        await stopped;
        const { g } = await today(h);
        expect(g).toMatchObject({ msg: 2, tokIn: 0, tokOut: 0 });
    });

    test('a refused send counts nothing', async () => {
        const { h, sessionId } = await setup();
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: '   ' });
        expect((await today(h)).g.msg).toBe(0);
    });

    test('a regenerate counts once (D45) and its tokens; continue counts tokens only', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Reply', USAGE]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hello' });
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: result!.messageId });
        await h.stream('generate.continue', { chatId: CHAT, sessionId });
        const { g } = await today(h);
        expect(g).toMatchObject({ msg: 1, regen: 1, tokIn: 333, tokOut: 66 });
    });

    test('tokens are summed over the tool rounds of one run', async () => {
        const { h, sessionId } = await setup();
        const call = '```tool_call\n{"name": "get_chat_info", "input": {}}\n```';
        h.queueScripts([`Looking.\n\n${call}`, USAGE], ['Done.', USAGE]);
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'look it up' });
        expect(error).toBeUndefined();
        expect(h.calls.stream).toHaveLength(2);
        expect((await today(h)).g).toMatchObject({ msg: 1, tokIn: 222, tokOut: 44 });
    });

    test('sessions count on session.create only, not on bucket.get or import', async () => {
        const { h, sessionId } = await setup();
        await h.call('session.create', { chatId: CHAT, name: 'Two' });
        const exported = await h.call('session.export', { chatId: CHAT, sessionId });
        await h.call('session.import', { chatId: CHAT, data: exported });
        await h.call('bucket.get', { chatId: 'chat2' });
        expect((await today(h)).g.sess).toBe(1);
    });

    test('an edit counts when the text changes, not when only the star does', async () => {
        const { h, sessionId } = await setup();
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hello' });
        await h.call('message.update', { chatId: CHAT, sessionId, messageId: result!.messageId, patch: { content: 'edited' } });
        await h.call('message.update', { chatId: CHAT, sessionId, messageId: result!.messageId, patch: { starred: true } });
        expect((await today(h)).g.edit).toBe(1);
    });

    test('stats.record counts quick prompts only', async () => {
        const { h } = await setup();
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await expect(h.call('stats.record', { chatId: CHAT, metric: 'msg' as 'qp' })).rejects.toThrow('Invalid metric.');
        expect((await today(h)).g).toMatchObject({ qp: 1, msg: 0 });
    });

    test('lorebook.resolve counts the changes that were applied', async () => {
        const { h, sessionId } = await setup({
            books: [{ id: 'bk_char', name: 'Char Lore' }],
            entries: { bk_char: [{ id: 'c_kw', comment: 'Baker', content: 'BAKER', key: ['baker'] }] },
            character: { extensions: { world_book_ids: ['bk_char'] } },
            messages: [raw(0, 'assistant', 'The baker waves.')],
        });
        const good = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker', content: 'NEW' };
        const bad = { action: 'edit', worldName: 'Char Lore', uid: 'missing', name: 'Nobody', content: 'X' };
        const good2 = { action: 'add', worldName: 'Char Lore', name: 'Smith', content: 'SMITH', triggers: ['smith'] };
        h.setScript([`Proposal.\n\n\`\`\`lorebook-changes\n${JSON.stringify({ changes: [good, bad, good2] })}\n\`\`\``]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        const { results } = await h.call('lorebook.resolve', {
            chatId: CHAT,
            sessionId,
            messageId: result!.messageId,
            apply: [good, bad, good2] as any,
            reject: [],
            dismiss: [],
            keep: [],
        });
        expect(results.map((r) => r.ok)).toEqual([true, false, true]);
        expect((await today(h)).g.lb).toBe(2);
    });
});

describe('scopes and storage', () => {
    test('a group chat counts toward Global and Chat only; Character is null (D45)', async () => {
        const { h, sessionId } = await setup({ chat: { metadata: { group_character_ids: ['char1', 'char2'] } }, messages: [] });
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hello' });
        const { g, c, ch } = await today(h);
        expect(c).toBeNull();
        expect(g.msg).toBe(1);
        expect(ch.msg).toBe(1);
        await h.backend.flushAll();
        expect(JSON.parse(h.files.get('u1:stats.json')!).c).toEqual({});
    });

    test('stats.json is { v: 1, timeZone, g, c, ch } keyed by character id and chat id, written after the debounce', async () => {
        const { h } = await setup();
        await h.call('stats.setTimezone', { timeZone: 'Pacific/Kiritimati' });
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await h.call('stats.get', { chatId: CHAT });
        await sleep(60);
        const stored = JSON.parse(h.files.get('u1:stats.json')!);
        const key = dayKey(new Date(), 'Pacific/Kiritimati');
        expect(stored).toEqual({
            v: 1,
            timeZone: 'Pacific/Kiritimati',
            g: { [key]: [0, 0, 0, 0, 0, 1, 0, 0] },
            c: { char1: { [key]: [0, 0, 0, 0, 0, 1, 0, 0] } },
            ch: { [CHAT]: { [key]: [0, 0, 0, 0, 0, 1, 0, 0] } },
        });

        // a restart reads it back
        const again = createHarness({ files: h.files });
        expect((await today(again)).g.qp).toBe(1);
        // other users have their own file
        expect((await today(h, 'u2')).g.qp).toBe(0);
    });

    test('an unknown time zone is ignored', async () => {
        const { h } = await setup();
        await h.call('stats.setTimezone', { timeZone: 'Asia/Jakarta' });
        await expect(h.call('stats.setTimezone', { timeZone: 'Mars/Olympus' })).resolves.toEqual({ ok: true });
        await h.backend.flushAll();
        expect(JSON.parse(h.files.get('u1:stats.json')!).timeZone).toBe('Asia/Jakarta');
    });

    test('reset clears every count, keeps the time zone and writes at once', async () => {
        const { h } = await setup();
        await h.call('stats.setTimezone', { timeZone: 'Asia/Jakarta' });
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await h.call('stats.reset', undefined);
        expect(JSON.parse(h.files.get('u1:stats.json')!)).toEqual({ v: 1, timeZone: 'Asia/Jakarta', g: {}, c: {}, ch: {} });
        expect(await h.call('stats.get', { chatId: CHAT })).toEqual({ g: {}, c: {}, ch: {} });
    });

    test('a recording failure never fails the request, and the failed read is not cached', async () => {
        // an existing stats.json whose read fails says nothing about its content: it is not replaced by an empty file
        const files = new Map<string, string>();
        const first = createHarness({ files, messages: [raw(0, 'assistant', 'Hello.')] });
        await first.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await first.backend.settle();
        await first.backend.flushAll();
        const saved = files.get('u1:stats.json')!;

        const { h } = await setup({ files, messages: [raw(0, 'assistant', 'Hello.')] });
        h.setFailReads(true);
        await expect(h.call('session.create', { chatId: CHAT })).resolves.toMatchObject({ chatId: CHAT });
        await h.backend.settle();
        expect(h.calls.logs.some((line) => line.startsWith('warn') && line.includes('could not record sess'))).toBe(true);
        h.setFailReads(false);
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        expect((await today(h)).g).toMatchObject({ sess: 0, qp: 2 });
        expect(files.get('u1:stats.json')).toBe(saved);
    });

    test('a host that returns "" for a missing stats.json starts from empty', async () => {
        const { h } = await setup({ readMissingAsEmpty: true, messages: [raw(0, 'assistant', 'Hello.')] });
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        expect((await today(h)).g.qp).toBe(1);
        await h.backend.flushAll();
        expect(JSON.parse(h.files.get('u1:stats.json')!).g).not.toEqual({});
    });

    test('a stats.json that does not parse is counted over in memory and not overwritten until a reset', async () => {
        const files = new Map<string, string>([['u1:stats.json', '{ "v": 1, "g": {']]);
        const { h } = await setup({ files, messages: [raw(0, 'assistant', 'Hello.')] });
        await h.call('stats.setTimezone', { timeZone: 'Asia/Jakarta' });
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' });
        expect((await today(h)).g.qp).toBe(2);
        await sleep(60);
        await h.backend.flushAll();
        expect(files.get('u1:stats.json')).toBe('{ "v": 1, "g": {');
        expect(h.calls.logs.filter((line) => line.startsWith('warn') && line.includes('stats.json could not be read'))).toHaveLength(1);
        // Reset is the user deleting everything, so it repairs the file.
        await h.call('stats.reset', undefined);
        expect(JSON.parse(files.get('u1:stats.json')!)).toMatchObject({ v: 1, timeZone: 'Asia/Jakarta', g: {}, c: {}, ch: {} });
        // another user is not affected
        await h.call('stats.record', { chatId: CHAT, metric: 'qp' }, { userId: 'u2' });
        await h.backend.settle();
        await h.backend.flushAll();
        expect(JSON.parse(files.get('u2:stats.json')!).g).not.toEqual({});
    });

    test('a chat or character id of __proto__ is just a key', async () => {
        const chat = '__proto__';
        const { h } = await setup({ chat: { id: chat, character_id: '__proto__' }, messages: [raw(0, 'assistant', 'Hello.')] });
        await h.call('stats.record', { chatId: chat, metric: 'qp' });
        const view = await h.call('stats.get', { chatId: chat });
        expect(Object.keys(view.ch)).toHaveLength(1);
        expect(Object.keys(view.c!)).toHaveLength(1);
        expect(({} as Record<string, unknown>).qp).toBeUndefined();
        expect(Object.getPrototypeOf({})).toBe(Object.prototype);
        expect((Object.prototype as Record<string, unknown>)['20260101']).toBeUndefined();
        await h.backend.flushAll();
        const stored = JSON.parse(h.files.get('u1:stats.json')!);
        expect(Object.keys(stored.c)).toEqual(['__proto__']);
        expect(Object.keys(stored.ch)).toEqual(['__proto__']);
        // a restart reads the same keys back as own entries
        const again = createHarness({ files: h.files, chat: { id: chat, character_id: '__proto__' } });
        const back = await again.call('stats.get', { chatId: chat });
        expect(Object.keys(back.ch)).toEqual(Object.keys(view.ch));
        expect(Object.keys(back.c!)).toEqual(Object.keys(view.c!));
        // a file that was written with the key by an older run
        const other = createHarness({ files: new Map([['u1:stats.json', '{"v":1,"g":{},"c":{},"ch":{"__proto__":{"20260101":[1,0,0,0,0,0,0,0]}}}']]) });
        const loaded = await other.call('stats.get', { chatId: 'plain' });
        expect(Object.keys(loaded.ch)).toEqual([]);
        expect(({} as Record<string, unknown>)['20260101']).toBeUndefined();
    });
});
