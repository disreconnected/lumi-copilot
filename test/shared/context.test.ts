import { describe, expect, test } from 'bun:test';
import {
    applyTrimStrings,
    assembleMessages,
    buildSystemContent,
    ensureWrapped,
    estimateTokens,
    formatPayloadAsText,
    IMAGE_TOKENS,
    joinContinuation,
    type ContextInputs,
} from '../../src/shared/context';
import { CONTEXT_ACK, DEFAULT_SYSTEM_PROMPT } from '../../src/shared/prompts';
import { DEFAULT_SETTINGS, effectiveSettings, normalizeSettings } from '../../src/shared/settings';
import type { CharacterInfo, CopilotMessage, RoleplayMessage } from '../../src/shared/types';

function character(over: Partial<CharacterInfo> = {}): CharacterInfo {
    return {
        id: 'char1',
        name: 'Alice',
        description: 'A curious girl.',
        personality: 'Curious',
        scenario: 'Wonderland',
        first_mes: 'Hello.',
        mes_example: '<START>\nHi',
        system_prompt: 'Stay in character.',
        post_history_instructions: 'Keep it short.',
        creator_notes: 'Made by Quaren.',
        depth_prompt: 'Alice dislikes tea.',
        tags: ['Fantasy', 'Hero'],
        alternate_greetings: ['Alt one', 'Alt two'],
        ...over,
    };
}

function roleplay(over: Partial<RoleplayMessage> = {}): RoleplayMessage {
    return { index: 0, role: 'user', name: 'User', content: 'Hi there', hidden: false, swipes: ['Hi there'], swipeId: 0, ...over };
}

function history(id: string, role: CopilotMessage['role'], content: string, over: Partial<CopilotMessage> = {}): CopilotMessage {
    return { id, role, content, timestamp: 0, ...over };
}

function inputs(over: Partial<ContextInputs> = {}): ContextInputs {
    return {
        settings: effectiveSettings(normalizeSettings({}), undefined),
        userName: 'Kai',
        personaText: 'A wandering soul.',
        characters: [character()],
        isGroup: false,
        roleplayMessages: [roleplay()],
        picked: false,
        storySummary: '',
        roleplaySystemPrompt: '',
        history: [],
        pendingUserText: null,
        ...over,
    };
}

describe('ensureWrapped', () => {
    test('wraps, trims and strips one existing wrapper', () => {
        expect(ensureWrapped('  hello  ', 'x')).toBe('<x>\nhello\n</x>');
        expect(ensureWrapped('<x>\nhello\n</x>', 'x')).toBe('<x>\nhello\n</x>');
        expect(ensureWrapped('<X> hello </X>', 'x')).toBe('<x>\nhello\n</x>');
        expect(ensureWrapped('   ', 'x')).toBe('');
        expect(ensureWrapped('', 'x')).toBe('');
    });
});

describe('buildSystemContent', () => {
    test('default prompt, character information and persona', () => {
        const content = buildSystemContent(inputs());
        expect(content.startsWith(`<system_prompt>\n${DEFAULT_SYSTEM_PROMPT}\n</system_prompt>`)).toBe(true);
        expect(content).toContain('<character_information>\nName: Alice\n\n<characters>');
        expect(content).toContain('<character name="Alice">');
        expect(content).toContain('<description>\nA curious girl.\n</description>');
        expect(content).toContain('<{{user}}_persona>\nName: Kai\nA wandering soul.\n</{{user}}_persona>');
        // The default charEditFields keep creator_notes off.
        expect(content).not.toContain('<creator_notes>');
        expect(content).toContain('<character_note>\nAlice dislikes tea.\n</character_note>');
        expect(content).not.toContain('<alternate_greetings>');
    });

    test('custom system prompt and roleplay system prompt placement', () => {
        const content = buildSystemContent(
            inputs({
                settings: effectiveSettings(normalizeSettings({ systemPrompt: 'Be terse.' }), undefined),
                roleplaySystemPrompt: 'You are a narrator.',
            }),
        );
        const expected = '<system_prompt>\nBe terse.\n</system_prompt>\n\n\n<roleplay_system_prompt>\nYou are a narrator.\n</roleplay_system_prompt>';
        expect(content.startsWith(expected)).toBe(true);
    });

    test('prompt blocks keep the original spacing when the system prompt is blank', () => {
        const content = buildSystemContent(
            inputs({ settings: effectiveSettings(normalizeSettings({ systemPrompt: '  ' }), undefined) }),
        );
        expect(content.startsWith('<system_prompt>\n<system_role>')).toBe(true);
    });

    test('group members block', () => {
        const content = buildSystemContent(
            inputs({ isGroup: true, characters: [character(), character({ id: 'char2', name: 'Bob' })] }),
        );
        expect(content).toContain(
            '\n<chat_group_members>\nThats chat with multiple characters. Current group members: Alice, Bob\n</chat_group_members>',
        );
        // Group chats get <characters> without <character_information>.
        expect(content).not.toContain('<character_information>');
        expect(content).toContain('<character name="Bob">');
    });

    test('no group block for a single-member group', () => {
        expect(buildSystemContent(inputs({ isGroup: true }))).not.toContain('<chat_group_members>');
    });

    test('memory, lorebook and module blocks keep the original wrappers', () => {
        const content = buildSystemContent(
            inputs({
                memoryBlock: '\n\n<persistent_memory>\nfacts\n</persistent_memory>',
                lorebookBlock: '\n\n<lorebook_context>\nbook\n</lorebook_context>',
                moduleBlocks: ['  <one>a</one>  ', '', '<two>b</two>'],
            }),
        );
        expect(content).toContain('<persistent_memory>\nfacts\n</persistent_memory>');
        expect(content).toContain('<lorebook_context>\nbook\n</lorebook_context>');
        expect(content).toContain(
            '\n\n<modules>\n<one>a</one>\n\n<two>b</two>\n\n[SYSTEM REMINDER: If you intend to modify anything you MUST write the appropriate structured markdown block',
        );
    });

    test('omits empty blocks', () => {
        const content = buildSystemContent(inputs({ memoryBlock: '', lorebookBlock: undefined, moduleBlocks: [] }));
        expect(content).not.toContain('<persistent_memory>');
        expect(content).not.toContain('<lorebook_context>');
        expect(content).not.toContain('<modules>');
    });

    test('field gating, per-character overrides and excluded characters', () => {
        const settings = effectiveSettings(
            normalizeSettings({
                charEditFields: { ...DEFAULT_SETTINGS.charEditFields, personality: false, tags: false, depth_prompt: false, creator_notes: true },
                charMgrExcluded: ['char2'],
                altGreetingIndices: {},
            }),
            { charField_scenario: false, charMgrFieldOverrides: { char1: { description: false } } },
        );
        const content = buildSystemContent(
            inputs({ isGroup: true, characters: [character(), character({ id: 'char2', name: 'Bob' })], settings }),
        );
        expect(content).not.toContain('<character name="Bob">');
        expect(content).not.toContain('A curious girl.');
        expect(content).not.toContain('<personality>');
        expect(content).not.toContain('<tags>');
        expect(content).not.toContain('<scenario>');
        expect(content).not.toContain('<character_note>');
        expect(content).toContain('<creator_notes>\nMade by Quaren.\n</creator_notes>');
        expect(content).toContain('<post_history_instructions>');
    });

    test('creator notes and depth prompt sit right after post_history_instructions', () => {
        const settings = effectiveSettings(
            normalizeSettings({ charEditFields: { ...DEFAULT_SETTINGS.charEditFields, creator_notes: true } }),
            undefined,
        );
        const content = buildSystemContent(inputs({ settings }));
        const block = content.slice(content.indexOf('<character_system_prompt_override>'));
        expect(block.indexOf('<post_history_instructions>')).toBeLessThan(block.indexOf('<creator_notes>'));
        expect(block.indexOf('<creator_notes>')).toBeLessThan(block.indexOf('<character_note>'));
        expect(block.indexOf('<character_note>')).toBeLessThan(block.indexOf('<description>'));
    });

    test('alternate greetings respect altGreetingIndices', () => {
        const settings = effectiveSettings(
            normalizeSettings({
                charEditFields: { ...DEFAULT_SETTINGS.charEditFields, alternate_greetings: true },
                altGreetingIndices: { char1: [1, 5] },
            }),
            undefined,
        );
        const content = buildSystemContent(inputs({ settings }));
        expect(content).toContain('<alternate_greetings>\n  <greeting id="2">\nAlt two\n  </greeting>\n</alternate_greetings>');

        const all = buildSystemContent(
            inputs({
                settings: effectiveSettings(
                    normalizeSettings({ charEditFields: { ...DEFAULT_SETTINGS.charEditFields, alternate_greetings: true } }),
                    undefined,
                ),
            }),
        );
        expect(all).toContain('<greeting id="1">\nAlt one\n  </greeting>\n  <greeting id="2">');
    });

    test('persona text is only added when present', () => {
        const content = buildSystemContent(inputs({ personaText: '' }));
        expect(content).toContain('<{{user}}_persona>\nName: Kai\n</{{user}}_persona>');
    });
});

describe('assembleMessages', () => {
    test('exact array for a small fixture', () => {
        const messages = assembleMessages(
            inputs({
                roleplayMessages: [
                    roleplay({ index: 0, role: 'user', content: 'Hi' }),
                    roleplay({ index: 1, role: 'assistant', content: 'Hello!', swipes: ['Hello!'] }),
                ],
                history: [
                    history('h1', 'user', 'Q1'),
                    history('h2', 'assistant', 'A1'),
                    history('h3', 'system', 'S1'),
                ],
                pendingUserText: 'Draft',
            }),
        );
        expect(messages).toHaveLength(7);
        expect(messages[0].role).toBe('system');
        expect(messages[1]).toEqual({
            role: 'user',
            content:
                '<roleplay_context last_messages="2">\n<msg index="0" role="user">\nHi\n</msg>\n\n<msg index="1" role="assistant">\nHello!\n</msg>\n\n</roleplay_context>',
        });
        expect(messages[2]).toEqual({ role: 'assistant', content: CONTEXT_ACK });
        expect(messages[3]).toEqual({ role: 'user', content: 'Q1' });
        expect(messages[4]).toEqual({ role: 'assistant', content: 'A1' });
        expect(messages[5]).toEqual({ role: 'user', content: 'S1' });
        expect(messages[6]).toEqual({ role: 'user', content: 'Draft' });
    });

    test('picked_messages attribute', () => {
        const messages = assembleMessages(inputs({ picked: true }));
        expect(messages[1].content).toContain('<roleplay_context picked_messages="1">');
    });

    test('no roleplay context when contextDepth is 0 and nothing is picked', () => {
        const settings = effectiveSettings(normalizeSettings({ contextDepth: 0 }), undefined);
        const messages = assembleMessages(inputs({ settings }));
        expect(messages).toHaveLength(1);
        expect(messages[0].role).toBe('system');
    });

    test('picked messages still appear at contextDepth 0', () => {
        const settings = effectiveSettings(normalizeSettings({ contextDepth: 0 }), undefined);
        const messages = assembleMessages(inputs({ settings, picked: true }));
        expect(messages).toHaveLength(3);
    });

    test('no roleplay context when there are no roleplay messages', () => {
        const messages = assembleMessages(inputs({ roleplayMessages: [] }));
        expect(messages).toHaveLength(1);
    });

    test('hidden messages are dropped unless includeHiddenMessages', () => {
        const roleplayMessages = [roleplay({ index: 0 }), roleplay({ index: 1, hidden: true, content: 'secret' })];
        const visible = assembleMessages(inputs({ roleplayMessages }));
        expect(visible[1].content).toContain('last_messages="1"');
        expect(visible[1].content).not.toContain('secret');

        const settings = effectiveSettings(normalizeSettings({ includeHiddenMessages: true }), undefined);
        const all = assembleMessages(inputs({ roleplayMessages, settings }));
        expect(all[1].content).toContain('last_messages="2"');
        expect(all[1].content).toContain('secret');
    });

    test('all-hidden slice still emits the exchange', () => {
        const messages = assembleMessages(inputs({ roleplayMessages: [roleplay({ hidden: true })] }));
        expect(messages[1]).toEqual({ role: 'user', content: '<roleplay_context last_messages="0">\n\n\n</roleplay_context>' });
        expect(messages[2].role).toBe('assistant');
    });

    test('alternate swipes of the last visible assistant message', () => {
        const roleplayMessages = [
            roleplay({ index: 0, role: 'user', content: 'Hi' }),
            roleplay({ index: 1, role: 'assistant', content: 'B', swipes: ['A', '', 'B', 'C'], swipeId: 2 }),
            roleplay({ index: 2, role: 'assistant', content: 'Second', swipes: ['Second', 'Other'], swipeId: 0 }),
        ];
        const settings = effectiveSettings(normalizeSettings({ includeAlternateSwipes: true }), undefined);
        const messages = assembleMessages(inputs({ roleplayMessages, settings }));
        const content = messages[1].content as string;
        expect(content).toContain(
            '<msg index="2" role="assistant">\n<alternate_swipes>\n<swipe index="1">\nOther\n</swipe>\n</alternate_swipes>\nSecond\n</msg>',
        );
        expect(content).not.toContain('<swipe index="2">');
    });

    test('alternate swipes are off by default', () => {
        const roleplayMessages = [roleplay({ index: 0, role: 'assistant', content: 'B', swipes: ['A', 'B'], swipeId: 1 })];
        expect(assembleMessages(inputs({ roleplayMessages }))[1].content).not.toContain('<alternate_swipes>');
    });

    test('story summary goes inside roleplay_context', () => {
        const messages = assembleMessages(inputs({ storySummary: 'They met.' }));
        expect(messages[1].content).toBe(
            '<roleplay_context last_messages="1">\n\n<summary_context>\nThey met.\n</summary_context>\n\n<msg index="0" role="user">\nHi there\n</msg>\n\n</roleplay_context>',
        );
    });

    test('history skips pending messages and errors without content', () => {
        const messages = assembleMessages(
            inputs({
                roleplayMessages: [],
                history: [
                    history('a', 'user', 'kept'),
                    history('b', 'assistant', '', { pending: true }),
                    history('c', 'assistant', '', { error: 'boom' }),
                    history('d', 'assistant', 'partial', { error: 'boom' }),
                ],
            }),
        );
        expect(messages.map((m) => m.content)).toEqual([messages[0].content, 'kept', 'partial']);
    });

    test('history keeps only the last localHistoryLimit messages', () => {
        const settings = effectiveSettings(normalizeSettings({ localHistoryLimit: 2 }), undefined);
        const messages = assembleMessages(
            inputs({
                settings,
                roleplayMessages: [],
                history: [history('1', 'user', 'one'), history('2', 'user', 'two'), history('3', 'user', 'three')],
            }),
        );
        expect(messages.slice(1).map((m) => m.content)).toEqual(['two', 'three']);
    });

    test('pending user text is omitted when null or empty', () => {
        expect(assembleMessages(inputs({ pendingUserText: null }))).toHaveLength(3);
        expect(assembleMessages(inputs({ pendingUserText: '' }))).toHaveLength(3);
    });

    test('history lines on the active swipe add an extra user message after it', () => {
        const messages = assembleMessages(
            inputs({
                roleplayMessages: [],
                history: [
                    history('a', 'assistant', 'Reply', {
                        swipes: [{ content: 'Reply', historyLines: ['✓ ACCEPTED: Entry "Dragon" added'] }],
                        swipeIndex: 0,
                    }),
                ],
            }),
        );
        expect(messages).toHaveLength(3);
        expect(messages[2].role).toBe('user');
        expect(messages[2].content).toContain('"type":"system_notification"');
        expect(messages[2].content).toContain('Dragon');
    });

    test('history lines on a message without swipes add the extra message', () => {
        const messages = assembleMessages(
            inputs({
                roleplayMessages: [],
                history: [history('a', 'assistant', 'Reply', { historyLines: ['· DISMISSED: Entry "Elf"'] })],
            }),
        );
        expect(messages).toHaveLength(3);
        expect(messages[2].role).toBe('user');
        expect(messages[2].content).toContain('"type":"system_notification"');
    });

    test('history lines of different kinds become one notification per run, in order', () => {
        const lines = [
            '✓ **ACCEPTED**: ✚ ADD "A" in `Book`',
            '✓ **ACCEPTED**: ✎ EDIT "B" in `Book`',
            '✓ **ACCEPTED**: `Description` — replace (1 patch) for Mira',
            '✓ **ACCEPTED**: `delete` on message `#4`',
            '✕ **REJECTED**: ✕ DELETE "C" in `Book`',
        ];
        const messages = assembleMessages(
            inputs({ roleplayMessages: [], history: [history('a', 'assistant', 'Reply', { historyLines: lines })] }),
        );
        const notes = messages.slice(2).map((m) => JSON.parse((m.content as string).split('\n\n')[0]));
        expect(notes.map((n) => n.category)).toEqual([
            'lorebook_changes',
            'character_card_changes',
            'chat_messages_edits',
            'lorebook_changes',
        ]);
        expect(notes.map((n) => n.entries.length)).toEqual([2, 1, 1, 1]);
    });

    test('inactive swipe history lines do not add a message', () => {
        const messages = assembleMessages(
            inputs({
                roleplayMessages: [],
                history: [
                    history('a', 'assistant', 'Reply', {
                        swipes: [{ content: 'Reply', historyLines: ['+ A'] }, { content: 'Other' }],
                        swipeIndex: 1,
                    }),
                ],
            }),
        );
        expect(messages).toHaveLength(2);
    });

    test('content is plain strings (no prose parts)', () => {
        const messages = assembleMessages(inputs());
        for (const message of messages) expect(typeof message.content).toBe('string');
    });
});

describe('formatPayloadAsText', () => {
    test('renders labels and separators', () => {
        const text = formatPayloadAsText([
            { role: 'system', content: 'S' },
            { role: 'user', content: 'U' },
            { role: 'assistant', content: 'A' },
        ]);
        const line = '─'.repeat(50);
        expect(text).toBe(`■ SYSTEM\n${line}\nS\n\n▶ USER\n${line}\nU\n\n◀ ASSISTANT\n${line}\nA`);
    });

    test('renders parts', () => {
        const text = formatPayloadAsText([
            {
                role: 'user',
                content: [
                    { type: 'image_url', image_url: { url: 'data:x' } },
                    { type: 'text', text: 'hello' },
                ],
            },
        ]);
        expect(text).toContain('[Image Base64 Attached]\nhello');
    });
});

describe('applyTrimStrings', () => {
    test('removes every occurrence of each non-empty line then trims', () => {
        expect(applyTrimStrings('  a<b>c</b>  ', ' <b>\n\n</b>')).toBe('ac');
    });

    test('simple cases', () => {
        expect(applyTrimStrings('hello world', '')).toBe('hello world');
        expect(applyTrimStrings('  hello  ', '   ')).toBe('hello');
        expect(applyTrimStrings('a<THINK>x</THINK>b', '<THINK>\n</THINK>')).toBe('axb');
        expect(applyTrimStrings('a<THINK>x</THINK>b', '<think>\n</think>')).toBe('a<THINK>x</THINK>b');
    });
});

describe('joinContinuation', () => {
    test('joins with a space only after a word character', () => {
        expect(joinContinuation('Hello', 'world')).toBe('Hello world');
        expect(joinContinuation('Hello.', 'world')).toBe('Hello. world');
        expect(joinContinuation('Hello ', 'world')).toBe('Hello world');
        expect(joinContinuation('Hello *', 'world')).toBe('Hello *world');
        expect(joinContinuation('Hello', '')).toBe('Hello');
        expect(joinContinuation('Hello  ', ' world')).toBe('Hello  world');
    });
});

describe('estimateTokens', () => {
    test('ceil(chars / 3.5)', () => {
        expect(estimateTokens('')).toBe(0);
        expect(estimateTokens('abc')).toBe(1);
        expect(estimateTokens('a'.repeat(35))).toBe(10);
        expect(estimateTokens('a'.repeat(36))).toBe(11);
    });

    test('parts: the text parts by length, each image a flat IMAGE_TOKENS (D46)', () => {
        // Text parts are joined with '\n' (8 chars / 3.5 rounds to 3); image parts add no text.
        expect(estimateTokens([{ type: 'text', text: 'a'.repeat(4) }, { type: 'text', text: 'b'.repeat(3) }])).toBe(3);
        expect(estimateTokens([{ type: 'text', text: 'a'.repeat(7) }, { type: 'image_url', image_url: { url: 'x' } }])).toBe(2 + IMAGE_TOKENS);
        expect(estimateTokens([{ type: 'image_url', image_url: { url: 'x' } }, { type: 'image_url', image_url: { url: 'y' } }])).toBe(2 * IMAGE_TOKENS);
        expect(IMAGE_TOKENS).toBe(1000);
        expect(estimateTokens([])).toBe(0);
    });
});
