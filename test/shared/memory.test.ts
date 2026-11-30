import { describe, expect, test } from 'bun:test';
import {
    applyMemoryUpdates,
    buildMemoryContextBlock,
    buildMemoryInstructions,
    memoryToastLines,
    normalizeScope,
    parseMemoryBlockFromText,
    stripMemoryBlock,
    visibleMemories,
} from '../../src/shared/memory';
import { DEFAULT_MEMORY_PROMPT, MEMORY_FORMAT_BLOCK } from '../../src/shared/prompts';
import type { AppliedMemory, Memory, MemoryContext } from '../../src/shared/types';

const ctx: MemoryContext = {
    characterId: 'char_a',
    characterName: 'Alice',
    chatId: 'chat_1',
    chatName: 'Chat One',
    sessionId: 'sess_1',
    sessionName: 'Session One',
};

function memory(over: Partial<Memory>): Memory {
    return {
        id: 'mem_1',
        key: 'Human: Name',
        value: 'Bob',
        scope: 'character',
        createdAt: 1000,
        characterId: 'char_a',
        characterName: 'Alice',
        chatId: 'chat_1',
        chatName: 'Chat One',
        sessionId: 'sess_1',
        sessionName: 'Session One',
        disabled: false,
        ...over,
    };
}

const fence = (body: string): string => '```memory-update\n' + body + '\n```';

/** Stamps new memories in order, so a created Memory's id is predictable. */
function ids(): () => string {
    let n = 0;
    return () => `mem_new_${++n}`;
}

describe('normalizeScope', () => {
    test('keeps the four scopes', () => {
        for (const scope of ['global', 'character', 'chat', 'session'] as const) {
            expect(normalizeScope(scope)).toBe(scope);
        }
    });

    test('anything else becomes character', () => {
        expect(normalizeScope('GLOBAL')).toBe('character');
        expect(normalizeScope('')).toBe('character');
        expect(normalizeScope(undefined)).toBe('character');
        expect(normalizeScope(3)).toBe('character');
    });
});

describe('visibleMemories', () => {
    test('global is always visible', () => {
        const all = [memory({ id: 'g', scope: 'global', characterId: null, chatId: null, sessionId: null })];
        expect(visibleMemories(all, ctx)).toHaveLength(1);
    });

    test('character scope follows characterId', () => {
        const all = [
            memory({ id: 'a', scope: 'character', characterId: 'char_a' }),
            memory({ id: 'b', scope: 'character', characterId: 'char_b' }),
        ];
        expect(visibleMemories(all, ctx).map((m) => m.id)).toEqual(['a']);
    });

    test('chat scope: same chat in a new session still sees it, another chat does not', () => {
        const all = [
            memory({ id: 'same', scope: 'chat', chatId: 'chat_1', sessionId: 'sess_1' }),
            memory({ id: 'otherChat', scope: 'chat', chatId: 'chat_2' }),
            memory({ id: 'otherChar', scope: 'chat', characterId: 'char_b' }),
        ];
        const newSession: MemoryContext = { ...ctx, sessionId: 'sess_2', sessionName: 'Session Two' };
        expect(visibleMemories(all, newSession).map((m) => m.id)).toEqual(['same']);
    });

    test('session scope only in the same session', () => {
        const all = [memory({ id: 'sess', scope: 'session', sessionId: 'sess_1' })];
        expect(visibleMemories(all, ctx).map((m) => m.id)).toEqual(['sess']);
        expect(visibleMemories(all, { ...ctx, sessionId: 'sess_2' })).toHaveLength(0);
    });

    test('an unknown scope falls back to characterId', () => {
        const all = [memory({ id: 'x', scope: 'weird' as Memory['scope'] })];
        expect(visibleMemories(all, ctx).map((m) => m.id)).toEqual(['x']);
    });

    test('disabled memories are hidden', () => {
        const all = [memory({ id: 'off', disabled: true })];
        expect(visibleMemories(all, ctx)).toHaveLength(0);
    });

    test('keeps the original order', () => {
        const all = [
            memory({ id: '1', scope: 'session', sessionId: 'sess_1' }),
            memory({ id: '2', scope: 'global' }),
            memory({ id: '3', scope: 'character' }),
        ];
        expect(visibleMemories(all, ctx).map((m) => m.id)).toEqual(['1', '2', '3']);
    });
});

describe('buildMemoryContextBlock', () => {
    const visible = [memory({ key: 'Human: Name', value: 'Bob', scope: 'global' }), memory({ key: 'Human: Tone', value: 'brief' })];

    test('verbatim block without the leading blank lines', () => {
        expect(buildMemoryContextBlock(visible, { memoryEnabled: true, memoryInject: true })).toBe(
            '<persistent_memory>\n' +
                'These are facts about the user that you should remember and reference when relevant:\n' +
                '- [GLOBAL][Human: Name]: Bob\n' +
                '- [CHARACTER][Human: Tone]: brief\n' +
                '</persistent_memory>',
        );
    });

    test('empty when disabled, not injected, or nothing visible', () => {
        expect(buildMemoryContextBlock(visible, { memoryEnabled: false, memoryInject: true })).toBe('');
        expect(buildMemoryContextBlock(visible, { memoryEnabled: true, memoryInject: false })).toBe('');
        expect(buildMemoryContextBlock([], { memoryEnabled: true, memoryInject: true })).toBe('');
    });
});

describe('buildMemoryInstructions', () => {
    test('empty when memory is disabled', () => {
        expect(buildMemoryInstructions([], { memoryEnabled: false, memoryManagePrompt: '' })).toBe('');
    });

    test('default prompt with both placeholders filled and the D33 key list', () => {
        const visible = [
            memory({ key: 'A', scope: 'global' }),
            memory({ key: 'B', scope: 'global' }),
            memory({ key: 'C', scope: 'chat' }),
        ];
        const out = buildMemoryInstructions(visible, { memoryEnabled: true, memoryManagePrompt: '' });
        expect(out.startsWith('<memory_system>\n')).toBe(true);
        expect(out.endsWith('\n</memory_system>')).toBe(true);
        expect(out).toContain('- GLOBAL: "A", "B"\n- CHAT: "C"');
        expect(out).not.toContain('""A""');
        expect(out).toContain(MEMORY_FORMAT_BLOCK);
        expect(out).not.toContain('{{current_memories}}');
        expect(out).not.toContain('{{memory_format}}');
        // Everything outside the placeholders is the default prompt verbatim.
        const expected = DEFAULT_MEMORY_PROMPT.trim()
            .replace('{{memory_format}}', MEMORY_FORMAT_BLOCK)
            .replace('{{current_memories}}', '- GLOBAL: "A", "B"\n- CHAT: "C"');
        expect(out).toBe(`<memory_system>\n${expected}\n</memory_system>`);
    });

    test('None when there are no visible memories', () => {
        const out = buildMemoryInstructions([], { memoryEnabled: true, memoryManagePrompt: '' });
        expect(out).toContain('# Active memories:\nNone');
    });

    test('a custom prompt wins over the default', () => {
        const out = buildMemoryInstructions([memory({ key: 'A', scope: 'global' })], {
            memoryEnabled: true,
            memoryManagePrompt: 'memories={{current_memories}} fmt={{memory_format}}',
        });
        expect(out).toBe(`<memory_system>\nmemories=- GLOBAL: "A" fmt=${MEMORY_FORMAT_BLOCK}\n</memory_system>`);
    });

    test('only the first occurrence of each placeholder is replaced', () => {
        const out = buildMemoryInstructions([], {
            memoryEnabled: true,
            memoryManagePrompt: '{{current_memories}} {{current_memories}}',
        });
        expect(out).toBe('<memory_system>\nNone {{current_memories}}\n</memory_system>');
    });
});

describe('parseMemoryBlockFromText', () => {
    test('parses a valid array', () => {
        expect(parseMemoryBlockFromText(`text\n${fence('[{"action":"add","key":"K","value":"V"}]')}`)).toEqual([
            { action: 'add', key: 'K', value: 'V' },
        ]);
    });

    test('uppercase fence', () => {
        const text = '```MEMORY-UPDATE\n[{"action":"delete","scope":"global","key":"K"}]\n```';
        expect(parseMemoryBlockFromText(text)).toEqual([{ action: 'delete', scope: 'global', key: 'K' }]);
    });

    test('retries with trailing commas removed', () => {
        expect(parseMemoryBlockFromText(fence('[{"action":"add","key":"K","value":"V"},]'))).toEqual([
            { action: 'add', key: 'K', value: 'V' },
        ]);
        expect(parseMemoryBlockFromText(fence('[{"action":"add","key":"K","value":"V",}]'))).toEqual([
            { action: 'add', key: 'K', value: 'V' },
        ]);
    });

    test('only the first block is read', () => {
        const text = fence('[{"action":"add","key":"One","value":"1"}]') + '\n' + fence('[{"action":"add","key":"Two","value":"2"}]');
        expect(parseMemoryBlockFromText(text)).toEqual([{ action: 'add', key: 'One', value: '1' }]);
    });

    test('a non-array result is null', () => {
        expect(parseMemoryBlockFromText(fence('{"action":"add"}'))).toBeNull();
    });

    test('garbage, no block, unclosed block, or an unrunnable retry are null', () => {
        expect(parseMemoryBlockFromText('no block here')).toBeNull();
        expect(parseMemoryBlockFromText(fence('not json'))).toBeNull();
        expect(parseMemoryBlockFromText('```memory-update\n[{"action":"add"}]')).toBeNull();
        expect(parseMemoryBlockFromText(fence('["unclosed"'))).toBeNull();
        // The trailing-comma retry turns a lone comma into an empty array, as the original does.
        expect(parseMemoryBlockFromText(fence('[,]'))).toEqual([]);
    });
});

describe('stripMemoryBlock', () => {
    test('removes every closed block and trims', () => {
        const text = `  Before ${fence('[{"action":"add"}]')} middle \`\`\`MEMORY-UPDATE\n[]\n\`\`\`  `;
        expect(stripMemoryBlock(text)).toBe('Before  middle');
    });

    test('an unterminated block stays', () => {
        expect(stripMemoryBlock('Before ```memory-update\n[{"action":"add"}]')).toBe(
            'Before ```memory-update\n[{"action":"add"}]',
        );
    });
});

describe('applyMemoryUpdates', () => {
    test('add creates a new memory bound to the context', () => {
        const { memories, applied } = applyMemoryUpdates(
            [],
            [{ action: 'add', scope: 'chat', key: ' Human: Tone ', value: ' brief ' }],
            ctx,
            5000,
            ids(),
        );
        expect(applied).toEqual([{ action: 'add', key: ' Human: Tone ', value: ' brief ' }]);
        expect(memories).toEqual([
            {
                id: 'mem_new_1',
                key: 'Human: Tone',
                value: 'brief',
                createdAt: 5000,
                scope: 'chat',
                characterId: 'char_a',
                characterName: 'Alice',
                chatId: 'chat_1',
                chatName: 'Chat One',
                sessionId: 'sess_1',
                sessionName: 'Session One',
                disabled: false,
            },
        ]);
    });

    test('an invalid or missing scope becomes character for add', () => {
        const { memories } = applyMemoryUpdates([], [{ action: 'add', key: 'K', value: 'V' }], ctx, 1, ids());
        expect(memories[0].scope).toBe('character');
    });

    test('add appends to a visible memory with the same scope and key', () => {
        const existing = memory({ id: 'm1', scope: 'global', key: 'K', value: 'one', updatedAt: undefined });
        const { memories, applied } = applyMemoryUpdates(
            [existing],
            [{ action: 'add', scope: 'global', key: 'K', value: 'two' }],
            ctx,
            9000,
            ids(),
        );
        expect(applied).toEqual([{ action: 'update', key: 'K', value: 'one\ntwo' }]);
        expect(memories).toHaveLength(1);
        expect(memories[0].value).toBe('one\ntwo');
        expect(memories[0].updatedAt).toBe(9000);
        expect(memories[0].id).toBe('m1');
    });

    test('a disabled or invisible memory is not a match, so add creates a duplicate', () => {
        const all = [
            memory({ id: 'off', key: 'K', value: 'old', disabled: true }),
            memory({ id: 'other', key: 'K', value: 'far', characterId: 'char_b' }),
        ];
        const { memories, applied } = applyMemoryUpdates(all, [{ action: 'add', key: 'K', value: 'new' }], ctx, 1, ids());
        expect(applied).toEqual([{ action: 'add', key: 'K', value: 'new' }]);
        expect(memories).toHaveLength(3);
        expect(memories[2]).toMatchObject({ id: 'mem_new_1', value: 'new', scope: 'character' });
    });

    test('edit replaces the value and stamps updatedAt', () => {
        const existing = memory({ key: 'K', value: 'old' });
        const { memories, applied } = applyMemoryUpdates(
            [existing],
            [{ action: 'edit', scope: 'character', key: 'K', value: 'new' }],
            ctx,
            7000,
            ids(),
        );
        expect(applied).toEqual([{ action: 'update', key: 'K', value: 'new' }]);
        expect(memories[0].value).toBe('new');
        expect(memories[0].updatedAt).toBe(7000);
    });

    test('update behaves like edit', () => {
        const { memories, applied } = applyMemoryUpdates(
            [memory({ key: 'K', value: 'old' })],
            [{ action: 'update', scope: 'character', key: 'K', value: 'new' }],
            ctx,
            1,
            ids(),
        );
        expect(applied).toEqual([{ action: 'update', key: 'K', value: 'new' }]);
        expect(memories[0].value).toBe('new');
    });

    test('edit with no match does nothing', () => {
        const all = [memory({ key: 'K', value: 'old' })];
        const { memories, applied } = applyMemoryUpdates(all, [{ action: 'edit', scope: 'character', key: 'Z', value: 'x' }], ctx, 1, ids());
        expect(applied).toEqual([]);
        expect(memories).toEqual(all);
    });

    test('delete removes the match and reports it as the original does (no value)', () => {
        const all = [memory({ id: 'gone', key: 'K', value: 'old' }), memory({ id: 'keep', key: 'L', value: 'v' })];
        const { memories, applied } = applyMemoryUpdates(all, [{ action: 'delete', scope: 'character', key: 'K' }], ctx, 1, ids());
        expect(applied).toEqual([{ action: 'delete', key: 'K', value: '' }]);
        expect(memories.map((m) => m.id)).toEqual(['keep']);
    });

    test('invalid entries are skipped', () => {
        const { applied } = applyMemoryUpdates(
            [],
            [
                { action: 'add', key: 'K' },
                { action: 'add', value: 'V' },
                { action: 'edit', scope: 'character', key: 'K' },
                { action: 'delete', key: 'K' },
                { action: 'frobnicate', scope: 'global', key: 'K', value: 'V' },
            ],
            ctx,
            1,
            ids(),
        );
        expect(applied).toEqual([]);
    });

    test('the input array and its memories are not mutated', () => {
        const existing = memory({ key: 'K', value: 'old' });
        const all = [existing];
        const snapshot = JSON.parse(JSON.stringify(all));
        const { memories } = applyMemoryUpdates(
            all,
            [
                { action: 'edit', scope: 'character', key: 'K', value: 'new' },
                { action: 'add', key: 'M', value: 'v' },
                { action: 'delete', scope: 'character', key: 'K' },
            ],
            ctx,
            1,
            ids(),
        );
        expect(all).toEqual(snapshot);
        expect(existing.value).toBe('old');
        expect(memories).not.toBe(all);
    });

    test('matching recomputes visibility after each change', () => {
        const { memories, applied } = applyMemoryUpdates(
            [],
            [
                { action: 'add', key: 'K', value: 'one' },
                { action: 'add', key: 'K', value: 'two' },
            ],
            ctx,
            1,
            ids(),
        );
        expect(applied).toEqual([
            { action: 'add', key: 'K', value: 'one' },
            { action: 'update', key: 'K', value: 'one\ntwo' },
        ]);
        expect(memories).toHaveLength(1);
    });
});

describe('memoryToastLines', () => {
    test('icons, format, truncation at 60, and at most 3 lines', () => {
        const applied: AppliedMemory[] = [
            { action: 'add', key: 'A', value: 'x'.repeat(70) },
            { action: 'update', key: 'B', value: 'short' },
            { action: 'delete', key: 'C', value: '' },
            { action: 'add', key: 'D', value: 'dropped' },
        ];
        expect(memoryToastLines(applied)).toEqual([
            `✦ A: ${'x'.repeat(60)}`,
            '✎ B: short',
            '✕ C: (deleted)',
        ]);
    });

    test('empty input gives no lines', () => {
        expect(memoryToastLines([])).toEqual([]);
    });
});
