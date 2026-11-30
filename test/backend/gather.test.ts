import { describe, expect, test } from 'bun:test';
import { detectGroup, extractSummary, extractSystemPrompt, toCharacterInfo } from '../../src/backend/gather';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));
const allText = (messages: Array<{ content: unknown }>) => messages.map((m) => textOf(m.content)).join('\n----\n');

function chatMessages(count: number) {
    return Array.from({ length: count }, (_, i) => raw(i, i % 2 === 0 ? 'assistant' : 'user', `MSG-${i} text`));
}

async function preview(options: FakeOptions, settingsPatch: Record<string, unknown> = {}) {
    const h = createHarness(options);
    const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
    if (Object.keys(settingsPatch).length) {
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, ...settingsPatch } });
    }
    const result = await h.call('generate.preview', { chatId: CHAT, sessionId: sessionId!, draft: 'draft' });
    return { h, sessionId: sessionId!, ...result, joined: allText(result.messages) };
}

describe('roleplay messages', () => {
    test('a system row (extra.spindle_role) is sent with role="system"', async () => {
        const messages = [raw(0, 'assistant', 'hello'), raw(1, 'assistant', 'NOTE', { extra: { spindle_role: 'system' } })];
        const { joined } = await preview({ messages });
        expect(joined).toContain('<msg index="1" role="system">');
        expect(joined).toContain('<msg index="0" role="assistant">');
    });

    test('only the last contextDepth messages are read (tail) and sent', async () => {
        const { h, joined } = await preview({ messages: chatMessages(10) }, { contextDepth: 3 });
        expect(h.calls.getMessages).toContainEqual({ tail: 3 });
        expect(joined).toContain('MSG-9');
        expect(joined).toContain('MSG-7');
        expect(joined).not.toContain('MSG-6');
    });

    test('contextDepth 0 reads no roleplay messages', async () => {
        const { h, joined } = await preview({ messages: chatMessages(4) }, { contextDepth: 0 });
        expect(h.calls.getMessages).toEqual([]);
        expect(joined).not.toContain('MSG-3');
    });

    test('without the lean-read capability, or when it fails, the whole chat is read and sliced', async () => {
        for (const options of [{ capabilities: {} }, { failTail: true }] as FakeOptions[]) {
            const { h, joined } = await preview({ messages: chatMessages(6), ...options }, { contextDepth: 2 });
            expect(h.calls.getMessages.at(-1)).toBeUndefined();
            expect(joined).toContain('MSG-5');
            expect(joined).toContain('MSG-4');
            expect(joined).not.toContain('MSG-3');
        }
    });

    test('picked messages are chosen by index_in_chat', async () => {
        const h = createHarness({ messages: chatMessages(8) });
        const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
        await h.call('session.setPicked', { chatId: CHAT, sessionId: sessionId!, indices: [1, 6] });
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId: sessionId!, draft: '' });
        const joined = allText(messages);
        expect(joined).toContain('MSG-1 ');
        expect(joined).toContain('MSG-6 ');
        expect(joined).not.toContain('MSG-2');
        expect(joined).not.toContain('MSG-7');
    });

    test('hidden messages are passed through to the assembly, which applies includeHiddenMessages', async () => {
        const messages = [raw(0, 'assistant', 'VISIBLE-ONE'), raw(1, 'user', 'HIDDEN-ONE', { hidden: true }), raw(2, 'assistant', 'VISIBLE-TWO')];
        const off = await preview({ messages }, { includeHiddenMessages: false });
        expect(off.joined).toContain('VISIBLE-ONE');
        expect(off.joined).not.toContain('HIDDEN-ONE');
        const on = await preview({ messages }, { includeHiddenMessages: true });
        expect(on.joined).toContain('HIDDEN-ONE');
    });
});

describe('regex scripts', () => {
    const scripts = [
        { id: 's1', find_regex: 'SECRET', replace_string: '[cut]', flags: 'g', placement: ['ai_output'], min_depth: null, max_depth: null, trim_strings: [], substitute_macros: 'none', disabled: false },
        { id: 's2', find_regex: 'USERONLY', replace_string: '[user cut]', flags: 'g', placement: ['user_input'], min_depth: null, max_depth: null, trim_strings: [], substitute_macros: 'none', disabled: false },
        { id: 's3', find_regex: 'OLD', replace_string: '', flags: 'g', placement: ['ai_output', 'user_input'], min_depth: 2, max_depth: null, trim_strings: [], substitute_macros: 'none', disabled: false },
        { id: 's4', find_regex: '(broken', replace_string: 'X', flags: 'g', placement: ['ai_output'], min_depth: null, max_depth: null, trim_strings: [], substitute_macros: 'none', disabled: false },
    ];
    const messages = [
        raw(0, 'assistant', 'a0 SECRET OLDSTUFF'),
        raw(1, 'user', 'u1 USERONLY SECRET OLDSTUFF'),
        raw(2, 'assistant', 'a2 SECRET OLDSTUFF'),
        raw(3, 'user', 'u3 USERONLY OLDSTUFF'),
    ];

    test('applyRegexToContext applies the active prompt scripts by placement and depth from the end of the chat', async () => {
        const { joined, h } = await preview({ messages, scripts }, { applyRegexToContext: true });
        expect(joined).toContain('a0 [cut] STUFF'); // OLD removed at depth 3
        expect(joined).toContain('u1 [user cut] SECRET STUFF'); // user placement only, AI script does not touch it; OLD removed at depth 2
        expect(joined).toContain('a2 [cut] OLDSTUFF'); // depth 1 < min_depth 2
        expect(joined).toContain('u3 [user cut] OLDSTUFF'); // depth 0
        expect(h.calls.logs.filter((l) => l.startsWith('error'))).toEqual([]);
    });

    test('with applyRegexToContext off the raw text is sent', async () => {
        const { joined } = await preview({ messages, scripts }, { applyRegexToContext: false });
        expect(joined).toContain('a0 SECRET OLDSTUFF');
    });
});

describe('character, persona, summary', () => {
    test('card fields, depth prompt and persona reach the context', async () => {
        const { joined } = await preview({
            messages: chatMessages(2),
            character: { name: 'Alice', description: 'A baker with flour on her hands.' },
            persona: { name: 'Samantha', description: 'A wandering cartographer.' },
        });
        expect(joined).toContain('Alice');
        expect(joined).toContain('A baker with flour on her hands.');
        expect(joined).toContain('Samantha');
        expect(joined).toContain('A wandering cartographer.');
    });

    test('the persona text is left out when includeUserPersonality is off; the name stays', async () => {
        const { joined } = await preview({ messages: chatMessages(2), persona: { name: 'Samantha', description: 'A wandering cartographer.' } }, { includeUserPersonality: false });
        expect(joined).not.toContain('A wandering cartographer.');
        expect(joined).toContain('Samantha');
    });

    test("the chat's active_persona_id wins over the globally active persona", async () => {
        const h = createHarness({ messages: chatMessages(2), chat: { metadata: { active_persona_id: 'pc' } } });
        (h.spindle as any).personas.get = async (id: string) => (id === 'pc' ? { id, name: 'ChatPersona', description: 'bound to this chat' } : null);
        const { activeSessionId } = await h.call('bucket.get', { chatId: CHAT });
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId: activeSessionId!, draft: '' });
        expect(allText(messages)).toContain('ChatPersona');
        expect(allText(messages)).toContain('bound to this chat');
    });

    test('a failing persona lookup falls back to User', async () => {
        const h = createHarness({ messages: chatMessages(2) });
        (h.spindle as any).personas.getActive = async () => {
            throw new Error('no permission');
        };
        const { activeSessionId } = await h.call('bucket.get', { chatId: CHAT });
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId: activeSessionId!, draft: '' });
        expect(allText(messages)).toContain('User');
    });

    test('the Lumiverse story summary is included unless disabled', async () => {
        const options = { messages: chatMessages(2), chat: { metadata: { loom_summary: 'SUMMARY-TEXT the war began' } } };
        expect((await preview(options)).joined).toContain('SUMMARY-TEXT the war began');
        expect((await preview(options, { includeStorySummary: false })).joined).not.toContain('SUMMARY-TEXT');
    });

    test('extractSummary handles strings, objects with a text field and junk', () => {
        expect(extractSummary({ loom_summary: '  hello ' })).toBe('hello');
        expect(extractSummary({ loom_summary: { text: 'from object' } })).toBe('from object');
        expect(extractSummary({ loom_summary: { summary: 'other key' } })).toBe('other key');
        expect(extractSummary({ loom_summary: 5 })).toBe('');
        expect(extractSummary(undefined)).toBe('');
    });

    test('toCharacterInfo maps the depth prompt and tolerates missing fields', () => {
        const info = toCharacterInfo({ id: 'c', name: 'N', extensions: { depth_prompt: { prompt: 'dp', depth: 1 } }, tags: ['a', 3 as any] } as any);
        expect(info.depth_prompt).toBe('dp');
        expect(info.tags).toEqual(['a']);
        expect(info.alternate_greetings).toEqual([]);
        expect(toCharacterInfo({ id: 'c', name: 'N', extensions: {} } as any).depth_prompt).toBe('');
    });
});

describe('roleplay system prompt (dry run)', () => {
    const dry = {
        messages: [
            { role: 'system', content: 'You are the narrator. Stay in character.' },
            { role: 'user', content: 'ignored' },
        ],
        breakdown: [
            { type: 'block', name: 'Main', role: 'system', content: 'You are the narrator. Stay in character.' },
            { type: 'block', name: 'Style', role: 'system', content: 'Write in second person.' },
            { type: 'marker', name: 'Chat History', marker: 'chat_history', messageCount: 5 },
            { type: 'block', name: 'After', role: 'system', content: 'POST-HISTORY' },
        ],
    };

    test('is not called unless includeSystemPrompt is on', async () => {
        const { h, joined } = await preview({ messages: chatMessages(2), dryRun: () => dry });
        expect(h.calls.dryRun).toBe(0);
        expect(joined).not.toContain('Write in second person.');
    });

    test('takes the system entries before the chat history', async () => {
        const { h, joined } = await preview({ messages: chatMessages(2), dryRun: () => dry }, { includeSystemPrompt: true });
        expect(h.calls.dryRun).toBe(1);
        expect(joined).toContain('Write in second person.');
        expect(joined).not.toContain('POST-HISTORY');
    });

    test('a failing dry run gives no system prompt and no error', async () => {
        const { h, joined } = await preview(
            {
                messages: chatMessages(2),
                dryRun: () => {
                    throw new Error('no preset');
                },
            },
            { includeSystemPrompt: true },
        );
        expect(h.calls.dryRun).toBe(1);
        expect(joined).toContain('MSG-1');
    });

    test('extractSystemPrompt: boundary in the breakdown, else the leading system messages', () => {
        expect(extractSystemPrompt(dry as any)).toBe('You are the narrator. Stay in character.\n\nWrite in second person.');
        expect(
            extractSystemPrompt({
                breakdown: [],
                messages: [
                    { role: 'system', content: 'A' },
                    { role: 'system', content: [{ type: 'text', text: 'B' }] },
                    { role: 'user', content: 'history' },
                    { role: 'system', content: 'late' },
                ],
            } as any),
        ).toBe('A\n\nB');
        expect(extractSystemPrompt({ breakdown: [], messages: [] } as any)).toBe('');
    });
});

describe('chat.info and groups', () => {
    test('a 1:1 chat', async () => {
        const h = createHarness({ messages: chatMessages(5) });
        const info = await h.call('chat.info', { chatId: CHAT });
        expect(info).toEqual({ chatId: CHAT, chatName: 'The chat', characterId: 'char1', characterName: 'Alice', isGroup: false, messageCount: 5 });
    });

    test('without the lean-read capability the count comes from the whole chat', async () => {
        const h = createHarness({ messages: chatMessages(40), capabilities: {} });
        expect((await h.call('chat.info', { chatId: CHAT })).messageCount).toBe(40);
    });

    test('the count is the number of rows, not the last index + 1 (indices keep gaps after deletes)', async () => {
        const gappy = (n: number) => chatMessages(n).map((m: any, i: number) => ({ ...m, index_in_chat: i * 2 }));
        expect((await createHarness({ messages: gappy(5) }).call('chat.info', { chatId: CHAT })).messageCount).toBe(5);
        expect((await createHarness({ messages: gappy(40) }).call('chat.info', { chatId: CHAT })).messageCount).toBe(40);
    });

    test('an unknown chat is an error; an empty chat has no messages', async () => {
        await expect(createHarness({ chat: null }).call('chat.info', { chatId: CHAT })).rejects.toThrow('Chat not found');
        expect((await createHarness({ messages: [] }).call('chat.info', { chatId: CHAT })).messageCount).toBe(0);
    });

    test('speakers seen in the messages make it a group', async () => {
        const messages = [
            raw(0, 'assistant', 'hi', { extra: { character_id: 'char1' } }),
            raw(1, 'user', 'hello'),
            raw(2, 'assistant', 'hey', { extra: { character_id: 'char2' } }),
        ];
        const h = createHarness({ messages, characters: { char2: { name: 'Bob', description: '' } } });
        const info = await h.call('chat.info', { chatId: CHAT });
        expect(info.isGroup).toBe(true);
        expect(info.characterName).toBe('Alice, Bob');
    });

    test('detectGroup: metadata lists and flags, one speaker is not a group', () => {
        const chat = { character_id: 'c1', metadata: {} };
        expect(detectGroup(chat, [raw(0, 'assistant', 'x', { extra: { character_id: 'c1' } })])).toEqual({ isGroup: false, characterIds: ['c1'] });
        expect(detectGroup({ ...chat, metadata: { group_character_ids: ['a', 'b'] } }, [])).toEqual({ isGroup: true, characterIds: ['a', 'b'] });
        expect(detectGroup({ ...chat, metadata: { is_group: true } }, [])).toEqual({ isGroup: true, characterIds: ['c1'] });
    });
});
