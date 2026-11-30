import { describe, expect, test } from 'bun:test';
import { toolFenceSegments } from '../../src/shared/tools';
import type { Bucket, Memory } from '../../src/shared/types';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';
const rpMessages = [raw(0, 'assistant', 'RP-ZERO hello.'), raw(1, 'user', 'RP-ONE hi.')];

async function setup(options: FakeOptions = { messages: rpMessages }, settingsPatch: Record<string, unknown> = {}) {
    const h = createHarness(options);
    const bucket = await h.call('bucket.get', { chatId: CHAT });
    if (Object.keys(settingsPatch).length) {
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, ...settingsPatch } });
    }
    return { h, sessionId: bucket.activeSessionId! };
}

const block = (updates: unknown[]) => '```memory-update\n' + JSON.stringify(updates) + '\n```';
const ADD_COLOR = { action: 'add', scope: 'chat', key: 'Color', value: 'Blue' };
const lastReply = (bucket: Bucket, sessionId: string) => bucket.sessions.find((s) => s.id === sessionId)!.messages.at(-1)!;
const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));
const memoryEvents = (h: { events: Array<{ name: string; data: unknown; userId: string | undefined }> }) => h.events.filter((e) => e.name === 'memory.changed');

async function systemOf(h: Awaited<ReturnType<typeof setup>>['h'], sessionId: string, chatId = CHAT): Promise<string> {
    const preview = await h.call('generate.preview', { chatId, sessionId, draft: 'x' });
    return textOf(preview.messages[0].content);
}

describe('memory from replies', () => {
    test('new: the block is applied with the chat context, stripped from the stored text, and returned', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Sure, noted.\n' + block([ADD_COLOR])]);
        const { result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'I like blue' });
        expect(error).toBeUndefined();
        expect(result!.memory).toEqual([{ action: 'add', key: 'Color', value: 'Blue' }]);
        expect(lastReply(result!.bucket, sessionId).content).toBe('Sure, noted.');

        const [memory] = await h.call('memory.list', undefined);
        expect(memory).toMatchObject({
            key: 'Color',
            value: 'Blue',
            scope: 'chat',
            characterId: 'char1',
            characterName: 'Alice',
            chatId: CHAT,
            chatName: 'The chat',
            sessionId,
            sessionName: 'Session 1',
            disabled: false,
        });
        expect(memory.id).toMatch(/^mem_\d+_[a-z0-9]{4}$/);
        expect(memoryEvents(h)).toHaveLength(1);
        expect(memoryEvents(h)[0]).toMatchObject({ userId: 'u1', data: { memories: [memory] } });
        // stored in memories.json for the user
        expect(JSON.parse(h.files.get('u1:memories.json')!)).toEqual([memory]);
    });

    test('continue: only the continuation is read', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Base']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        h.setScript([' more.\n' + block([{ action: 'add', scope: 'global', key: 'Name', value: 'Kim' }])]);
        const { result } = await h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: sent.result!.messageId });
        expect(result!.memory).toEqual([{ action: 'add', key: 'Name', value: 'Kim' }]);
        expect(lastReply(result!.bucket, sessionId).content).toBe('Base more.');
        expect((await h.call('memory.list', undefined)).map((m) => m.key)).toEqual(['Name']);
    });

    test('swipe: never applied, still stripped', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['one']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        h.setScript(['two ' + block([ADD_COLOR])]);
        const { result } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: sent.result!.messageId });
        expect(result!.memory).toBeUndefined();
        expect(lastReply(result!.bucket, sessionId).content).toBe('two');
        expect(await h.call('memory.list', undefined)).toEqual([]);
        expect(memoryEvents(h)).toHaveLength(0);
    });

    test('memoryEnabled off: not applied, still stripped, and no memory prompt', async () => {
        const { h, sessionId } = await setup(undefined, { memoryEnabled: false });
        h.setScript(['ok ' + block([ADD_COLOR])]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(result!.memory).toBeUndefined();
        expect(lastReply(result!.bucket, sessionId).content).toBe('ok');
        expect(await h.call('memory.list', undefined)).toEqual([]);
        expect(textOf(h.calls.stream[0].request.messages[0].content)).not.toContain('<memory_system>');
    });

    test('with tool rounds: the first block of the whole reply is applied, every block is stripped, records still line up', async () => {
        const { h, sessionId } = await setup();
        const fence = '```tool_call\n{"name":"get_chat_stats","input":{}}\n```';
        h.queueScripts([block([ADD_COLOR]) + '\nChecking ' + fence], ['Done ' + block([{ action: 'add', scope: 'global', key: 'Late', value: 'x' }])]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(result!.memory).toEqual([{ action: 'add', key: 'Color', value: 'Blue' }]);
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.content).toBe(`Checking ${fence}\n\nDone`);
        expect(reply.toolCalls).toHaveLength(toolFenceSegments(reply.content).filter((s) => s.kind === 'tools').length);
        // the model's own turn is sent without the block
        expect(textOf(h.calls.stream[1].request.messages.at(-2).content)).toBe(`Checking ${fence}`);
    });

    test('a block in a stopped or failed reply is not applied, as the original; the stored text still loses it', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Half ' + block([ADD_COLOR]), { error: 'cut' }]);
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect((error as Error).message).toBe('cut');
        expect(await h.call('memory.list', undefined)).toEqual([]);
        expect(lastReply(await h.call('bucket.get', { chatId: CHAT }), sessionId).content).toBe('Half');
    });
});

describe('memory in the prompt', () => {
    test('visible memories go into <persistent_memory> and the key list; the modules are memory, lorebook, character, chat-edit, tools', async () => {
        const { h, sessionId } = await setup();
        await h.call('memory.save', { key: 'Color', value: 'Blue', scope: 'chat', chatId: CHAT, sessionId });
        const system = await systemOf(h, sessionId);
        expect(system).toContain('<persistent_memory>\nThese are facts about the user that you should remember and reference when relevant:\n- [CHAT][Color]: Blue\n</persistent_memory>');
        expect(system).toContain('- CHAT: "Color"');
        const order = ['<memory_system>', '<lorebook_management>', '<tool_calls_system>'].map((tag) => system.indexOf(tag));
        expect(order.every((i) => i > system.indexOf('<modules>'))).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(system.indexOf('<persistent_memory>')).toBeLessThan(system.indexOf('<character_information>'));
    });

    test('a chat memory is visible in a new session of the same chat, not in another chat; a character memory is', async () => {
        const { h, sessionId } = await setup();
        await h.call('memory.save', { key: 'Color', value: 'Blue', scope: 'chat', chatId: CHAT, sessionId });
        await h.call('memory.save', { key: 'Pet', value: 'Cat', scope: 'character', chatId: CHAT, sessionId });
        await h.call('memory.save', { key: 'Mood', value: 'Calm', scope: 'session', chatId: CHAT, sessionId });

        const created = await h.call('session.create', { chatId: CHAT });
        const second = await systemOf(h, created.activeSessionId!);
        expect(second).toContain('[CHAT][Color]: Blue');
        expect(second).toContain('[CHARACTER][Pet]: Cat');
        expect(second).not.toContain('Mood');
        expect(await systemOf(h, sessionId)).toContain('[SESSION][Mood]: Calm');

        // another chat of the same character, same user storage
        const other = createHarness({ messages: rpMessages, chat: { id: 'chat2', name: 'Other chat' }, files: h.files });
        const otherBucket = await other.call('bucket.get', { chatId: 'chat2' });
        const otherSystem = await systemOf(other as never, otherBucket.activeSessionId!, 'chat2');
        expect(otherSystem).not.toContain('Color');
        expect(otherSystem).toContain('[CHARACTER][Pet]: Cat');
    });

    test('disabled memories and memoryInject off keep the block out', async () => {
        const { h, sessionId } = await setup();
        const saved = await h.call('memory.save', { key: 'Color', value: 'Blue', scope: 'global', chatId: CHAT, sessionId });
        await h.call('memory.setDisabled', { id: saved.id, disabled: true });
        let system = await systemOf(h, sessionId);
        expect(system).not.toContain('<persistent_memory>');
        expect(system).toContain('<memory_system>');
        await h.call('memory.setDisabled', { id: saved.id, disabled: false });
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, memoryInject: false } });
        system = await systemOf(h, sessionId);
        expect(system).not.toContain('<persistent_memory>');
        expect(system).toContain('- GLOBAL: "Color"');
    });
});

describe('memory.* methods', () => {
    test('save validates key, value, scope and id', async () => {
        const { h } = await setup();
        await expect(h.call('memory.save', { key: '  ', value: 'v', scope: 'global' })).rejects.toThrow('Key is required');
        await expect(h.call('memory.save', { key: 'k', value: '', scope: 'global' })).rejects.toThrow('Value is required');
        await expect(h.call('memory.save', { key: 'k', value: 'v', scope: 'planet' as never })).rejects.toThrow('Invalid scope');
        await expect(h.call('memory.save', { id: 'mem_nope', key: 'k', value: 'v', scope: 'global' })).rejects.toThrow('Memory not found');
        expect(h.files.has('u1:memories.json')).toBe(false);
    });

    test('a new memory without a chat has no bindings; key and value are trimmed', async () => {
        const { h } = await setup();
        const saved = await h.call('memory.save', { key: ' Name ', value: ' Kim ', scope: 'global' });
        expect(saved).toMatchObject({ key: 'Name', value: 'Kim', characterId: null, chatId: null, sessionId: null, characterName: '', chatName: '', sessionName: '' });
    });

    test('an edit keeps its bindings; a change of scope re-binds it to where the dialog was opened (D32)', async () => {
        const { h, sessionId } = await setup();
        const created = await h.call('memory.save', { key: 'Color', value: 'Blue', scope: 'chat', chatId: CHAT, sessionId });
        const other = (await h.call('session.create', { chatId: CHAT, name: 'Second' })).activeSessionId!;

        const edited = await h.call('memory.save', { id: created.id, key: 'Colour', value: 'Green', scope: 'chat', chatId: CHAT, sessionId: other });
        expect(edited).toMatchObject({ id: created.id, key: 'Colour', value: 'Green', scope: 'chat', sessionId, sessionName: 'Session 1', createdAt: created.createdAt });
        expect(edited.updatedAt).toBeGreaterThanOrEqual(created.createdAt);

        const rescoped = await h.call('memory.save', { id: created.id, key: 'Colour', value: 'Green', scope: 'session', chatId: CHAT, sessionId: other });
        expect(rescoped).toMatchObject({ scope: 'session', sessionId: other, sessionName: 'Second', chatId: CHAT, characterId: 'char1' });
        expect(await h.call('memory.list', undefined)).toHaveLength(1);
    });

    test('list is newest first; setDisabled, delete and clear write and broadcast each time', async () => {
        const { h } = await setup();
        const a = await h.call('memory.save', { key: 'A', value: '1', scope: 'global' });
        await Bun.sleep(2);
        const b = await h.call('memory.save', { key: 'B', value: '2', scope: 'global' });
        expect((await h.call('memory.list', undefined)).map((m) => m.key)).toEqual(['B', 'A']);
        // stored oldest first (prompt order)
        expect((JSON.parse(h.files.get('u1:memories.json')!) as Memory[]).map((m) => m.key)).toEqual(['A', 'B']);

        expect((await h.call('memory.setDisabled', { id: a.id, disabled: true })).disabled).toBe(true);
        expect(await h.call('memory.delete', { id: b.id })).toEqual({ ok: true });
        expect((await h.call('memory.list', undefined)).map((m) => [m.key, m.disabled])).toEqual([['A', true]]);
        expect(await h.call('memory.clear', undefined)).toEqual({ ok: true });
        expect(await h.call('memory.list', undefined)).toEqual([]);

        const events = memoryEvents(h);
        expect(events).toHaveLength(5);
        expect(events.every((e) => e.userId === 'u1')).toBe(true);
        expect((events[1].data as { memories: Memory[] }).memories.map((m) => m.key)).toEqual(['B', 'A']);
        expect(events.at(-1)!.data).toEqual({ memories: [] });
        await expect(h.call('memory.setDisabled', { id: 'gone', disabled: true })).rejects.toThrow('Memory not found');
    });

    test('memories are per user and survive a restart', async () => {
        const { h } = await setup();
        await h.call('memory.save', { key: 'A', value: '1', scope: 'global' });
        expect(await h.call('memory.list', undefined, { userId: 'u2' })).toEqual([]);
        const again = createHarness({ messages: rpMessages, files: h.files });
        expect((await again.call('memory.list', undefined)).map((m) => m.key)).toEqual(['A']);
    });
});
