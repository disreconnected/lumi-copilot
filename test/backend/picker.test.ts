import { describe, expect, test } from 'bun:test';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';
const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));

async function setup(options: FakeOptions) {
    const h = createHarness(options);
    const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
    return { h, sessionId: sessionId! };
}

describe('chat.messages', () => {
    test('every roleplay message as a picker row, hidden blocks stripped and cut to the preview settings', async () => {
        const long = ['First line', '<hidden_truth>the butler did it</hidden_truth>', 'middle', 'more', 'Last line'].join('\n');
        const { h, sessionId } = await setup({
            messages: [
                raw(0, 'assistant', long),
                raw(1, 'user', 'Short', { hidden: true }),
                raw(2, 'assistant', 'A note', { extra: { spindle_role: 'system' } }),
            ],
        });
        const { messages } = await h.call('chat.messages', { chatId: CHAT, sessionId });
        expect(messages).toEqual([
            { index: 0, id: 'm0', role: 'assistant', name: 'Alice', hidden: false, preview: 'First line …', truncated: true },
            { index: 1, id: 'm1', role: 'user', name: 'Sam', hidden: true, preview: 'Short', truncated: false },
            { index: 2, id: 'm2', role: 'system', name: 'Alice', hidden: false, preview: 'A note', truncated: false },
        ]);
        expect(JSON.stringify(messages)).not.toContain('butler');
    });

    test('pickerPreviewLines and pickerPreviewLastLines decide the cut; session overrides decide the stripping', async () => {
        const text = ['L1', '<thinking>secret plan</thinking>', 'L2', 'L3', 'L4', 'L5'].join('\n');
        const { h, sessionId } = await setup({ messages: [raw(0, 'assistant', text)] });
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, pickerPreviewLines: 2, pickerPreviewLastLines: 1, hiddenBlockTags: 'thinking' } });
        const cut = (await h.call('chat.messages', { chatId: CHAT, sessionId })).messages[0];
        expect(cut.preview).toBe('L1\n\n…\nL5');
        await h.call('session.setOverride', { chatId: CHAT, sessionId, key: 'stripHiddenBlocks', value: false });
        const raw2 = (await h.call('chat.messages', { chatId: CHAT, sessionId })).messages[0];
        // with stripping off the block stays; the original's tag removal still drops the tags themselves
        expect(raw2.preview).toBe('L1\nsecret plan\n…\nL5');
    });
});

describe('picks by message id (D44)', () => {
    const messages = () => [raw(0, 'assistant', 'PICK-ZERO'), raw(1, 'user', 'PICK-ONE'), raw(2, 'assistant', 'PICK-TWO'), raw(3, 'user', 'PICK-THREE')];

    test('picked ids follow their messages after an insert renumbers the chat', async () => {
        const options = { messages: messages() };
        const { h, sessionId } = await setup(options);
        await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: ['m2'] });
        // a message inserted before it shifts every index_in_chat
        for (const m of options.messages) m.index_in_chat += 1;
        options.messages.unshift(raw(0, 'assistant', 'INSERTED'));
        const { messages: sent } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        const context = sent.map((m) => textOf(m.content)).join('\n');
        expect(context).toContain('picked_messages="1"');
        expect(context).toContain('<msg index="3" role="assistant">\nPICK-TWO');
        expect(context).not.toContain('INSERTED');
    });

    test('a picked message that was deleted drops out', async () => {
        const options = { messages: messages() };
        const { h, sessionId } = await setup(options);
        await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: ['m1', 'm3'] });
        options.messages.splice(1, 1);
        const { messages: sent } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        const context = sent.map((m) => textOf(m.content)).join('\n');
        expect(context).toContain('picked_messages="1"');
        expect(context).toContain('PICK-THREE');
        expect(context).not.toContain('PICK-ONE');
    });

    test('when none of the picked messages exist any more, the last contextDepth messages are sent instead', async () => {
        const options = { messages: [raw(0, 'assistant', 'OLD-ZERO'), raw(1, 'user', 'OLD-ONE'), raw(2, 'assistant', 'OLD-TWO'), raw(3, 'user', 'OLD-THREE')] };
        const { h, sessionId } = await setup(options);
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, contextDepth: 2 } });
        await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: ['m0', 'm1'] });
        // both picked messages are deleted
        options.messages.splice(0, 2);
        const { messages: sent } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        const context = sent.map((m) => textOf(m.content)).join('\n');
        expect(context).toContain('last_messages="2"');
        expect(context).not.toContain('picked_messages');
        expect(context).toContain('OLD-TWO');
        expect(context).toContain('OLD-THREE');
    });

    test('the lorebook scan falls back the same way (both with the prompt read and on its own)', async () => {
        const options = {
            books: [{ id: 'bk', name: 'Lore' }],
            entries: { bk: [{ id: 'e1', comment: 'Baker', content: 'BAKER-CONTENT', key: ['baker'] }] },
            character: { extensions: { world_book_ids: ['bk'] } },
            messages: [raw(0, 'assistant', 'picked text'), raw(1, 'user', 'nothing'), raw(2, 'assistant', 'the baker waves')],
        };
        const { h, sessionId } = await setup(options);
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, contextDepth: 2, lorebookSTScanDepth: 2 } });
        await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: ['m0'] });
        options.messages.splice(0, 1);
        const { messages: sent } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(sent.map((m) => textOf(m.content)).join('\n')).toContain('BAKER-CONTENT');
        const overview = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(overview.active.map((e) => e.entryName)).toContain('Baker');
    });

    test('with contextDepth 0 and no picked message left, no roleplay messages are sent', async () => {
        const options = { messages: [raw(0, 'assistant', 'GONE-ZERO'), raw(1, 'user', 'KEEP-ONE')] };
        const { h, sessionId } = await setup(options);
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, contextDepth: 0 } });
        await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: ['m0'] });
        options.messages.splice(0, 1);
        const { messages: sent } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(sent.map((m) => textOf(m.content)).join('\n')).not.toContain('KEEP-ONE');
    });
});
