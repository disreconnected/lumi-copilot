import { expect, test } from 'bun:test';
import type { Memory } from '../../src/shared/types';
import { buildMemoryTree, memoryTimeLabel, previewValue } from '../../src/frontend/lib/memory-tree';

let n = 0;
function mem(partial: Partial<Memory>): Memory {
    n += 1;
    return {
        id: `mem_${n}`,
        key: `k${n}`,
        value: `v${n}`,
        scope: 'global',
        createdAt: n,
        characterId: null,
        characterName: '',
        chatId: null,
        chatName: '',
        sessionId: null,
        sessionName: '',
        disabled: false,
        ...partial,
    };
}

test('global memories group first, newest first', () => {
    const a = mem({ createdAt: 10 });
    const b = mem({ createdAt: 30 });
    const c = mem({ createdAt: 20 });
    expect(buildMemoryTree([a, b, c]).global.map((m) => m.id)).toEqual([b.id, c.id, a.id]);
});

test('characters nest chats, chats nest sessions, grouped by id and named by the stored names', () => {
    const base = { characterId: 'c1', characterName: 'Mira' };
    const charMem = mem({ ...base, scope: 'character' });
    const chatMem = mem({ ...base, scope: 'chat', chatId: 'ch1', chatName: 'Chat One' });
    const sessA = mem({ ...base, scope: 'session', chatId: 'ch1', chatName: 'Chat One', sessionId: 's1', sessionName: 'Session 1' });
    const sessB = mem({ ...base, scope: 'session', chatId: 'ch1', chatName: 'Chat One', sessionId: 's1', sessionName: 'Session 1' });
    const other = mem({ characterId: 'c2', characterName: 'Tom', scope: 'chat', chatId: 'ch2', chatName: 'Chat Two' });
    const tree = buildMemoryTree([charMem, chatMem, sessA, sessB, other]);
    expect(tree.global).toEqual([]);
    expect(tree.characters.map((c) => c.name)).toEqual(['Tom', 'Mira']); // newest member first
    const mira = tree.characters.find((c) => c.key === 'c1')!;
    expect(mira.memories).toEqual([charMem]);
    expect(mira.chats).toHaveLength(1);
    expect(mira.chats[0].name).toBe('Chat One');
    expect(mira.chats[0].memories).toEqual([chatMem]);
    expect(mira.chats[0].sessions).toHaveLength(1);
    expect(mira.chats[0].sessions[0].name).toBe('Session 1');
    expect(mira.chats[0].sessions[0].memories.map((m) => m.id)).toEqual([sessB.id, sessA.id]);
});

test('a memory without a scope goes under Global; missing ids fall under "unknown"', () => {
    const noScope = mem({ scope: undefined as never });
    const orphan = mem({ scope: 'chat', characterName: '', chatName: '' });
    const tree = buildMemoryTree([noScope, orphan]);
    expect(tree.global).toEqual([noScope]);
    expect(tree.characters[0].key).toBe('unknown');
    expect(tree.characters[0].name).toBe('unknown');
    expect(tree.characters[0].chats[0].memories).toEqual([orphan]);
});

test('previewValue cuts at 120 characters unless expanded', () => {
    const long = 'x'.repeat(130);
    expect(previewValue(long, false)).toBe('x'.repeat(120) + '…');
    expect(previewValue(long, true)).toBe(long);
    expect(previewValue('short', false)).toBe('short');
    expect(previewValue('y'.repeat(120), false)).toBe('y'.repeat(120));
});

test('memoryTimeLabel says Updated once edited, Added otherwise', () => {
    const fmt = (t: number) => `@${t}`;
    expect(memoryTimeLabel(mem({ createdAt: 5 }), fmt)).toBe('Added @5');
    expect(memoryTimeLabel(mem({ createdAt: 5, updatedAt: 9 }), fmt)).toBe('Updated @9');
});
