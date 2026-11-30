import { describe, expect, test } from 'bun:test';
import {
    executeTool,
    getCharInfo,
    getChatStats,
    getLorebooks,
    getRecentMessages,
    isErrorResult,
    searchChat,
    searchLorebook,
} from '../../src/shared/tool-exec';
import type { ChatRow, ToolData, ToolNames } from '../../src/shared/tool-exec';
import { TOOL_DEFINITIONS } from '../../src/shared/prompts';
import type { ToolDefinition } from '../../src/shared/prompts';
import type { CharacterInfo, LbBook, LbEntry } from '../../src/shared/types';

const names: ToolNames = { user: 'Kai', char: 'Alice' };

/** Rows with index gaps, as Lumiverse delivers them. */
const rows: ChatRow[] = [
    { index: 0, isUser: true, name: '', content: 'Hello Alice, the DRAGON stirs.' },
    { index: 2, isUser: false, name: 'Alice', content: 'I see the dragon.' },
    { index: 5, isUser: true, name: 'Kai', content: 'What of the moon?' },
    { index: 7, isUser: false, name: '', content: 'The moon is quiet tonight.' },
];

function entry(over: Partial<LbEntry> = {}): LbEntry {
    return {
        id: 'e1',
        world_book_id: 'b1',
        key: [],
        keysecondary: [],
        content: '',
        comment: '',
        position: 0,
        order_value: 0,
        selective: false,
        selective_logic: 0,
        constant: false,
        disabled: false,
        case_sensitive: false,
        match_whole_words: false,
        use_regex: false,
        automation_id: null,
        group_name: '',
        extensions: {},
        ...over,
    };
}

const books: LbBook[] = [
    {
        id: 'b1',
        name: 'World Lore',
        source: 'global',
        entries: [
            entry({ id: 'e1', comment: 'Dragon', key: ['dragon', 'wyrm'], content: 'Dragons sleep under the mountain.' }),
            entry({
                id: 'e2',
                comment: 'Moon',
                key: ['moon'],
                content: 'x'.repeat(250),
                constant: true,
                position: 7,
                group_name: 'greetings',
            }),
            entry({ id: 'e3', comment: '', key: ['silent'], content: 'Unnamed entry.', disabled: true }),
        ],
    },
    {
        id: 'b2',
        name: 'Side Book',
        source: 'character',
        entries: [
            entry({ id: 'e4', comment: 'Outlet', key: ['o'], content: 'Outlet content.', extensions: { outlet_name: 'sig' } }),
        ],
    },
];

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
    } as CharacterInfo;
}

const allEnabled: ToolDefinition[] = TOOL_DEFINITIONS;

describe('searchChat', () => {
    test('matches case-insensitively and reports index, role and name fallbacks', () => {
        const result = searchChat(rows, { queries: ['dragon'] }, names) as {
            found: number;
            results: { index: number; role: string; name: string; content: string }[];
            note: string;
        };
        expect(result.found).toBe(2);
        expect(result.results).toEqual([
            { index: 0, role: 'user', name: 'Kai', content: 'Hello Alice, the DRAGON stirs.' },
            { index: 2, role: 'assistant', name: 'Alice', content: 'I see the dragon.' },
        ]);
        expect(result.note).toBe("Use 'index' values in chat-changes proposals. Total messages searched: 4");
    });

    test('a stored row name wins over the fallback', () => {
        const result = searchChat(rows, { queries: ['moon'] }, names) as { results: { name: string }[] };
        expect(result.results.map((r) => r.name)).toEqual(['Kai', 'Alice']);
    });

    test('role filters split on isUser', () => {
        const users = searchChat(rows, { queries: ['the'], role: 'user' }, names) as { results: { index: number }[] };
        expect(users.results.map((r) => r.index)).toEqual([0, 5]);
        const chars = searchChat(rows, { queries: ['the'], role: 'assistant' }, names) as { results: { index: number }[] };
        expect(chars.results.map((r) => r.index)).toEqual([2, 7]);
    });

    test('from_index and to_index use row indices, gaps included', () => {
        const result = searchChat(rows, { queries: ['the'], from_index: 3, to_index: 6 }, names) as {
            results: { index: number }[];
            note: string;
        };
        expect(result.results.map((r) => r.index)).toEqual([5]);
        expect(result.note).toContain('Total messages searched: 1');
    });

    test('to_index defaults to the last row index', () => {
        const result = searchChat(rows, { queries: ['the'], from_index: 6 }, names) as { results: { index: number }[] };
        expect(result.results.map((r) => r.index)).toEqual([7]);
    });

    test('a regex query, with a silent fallback for an invalid one', () => {
        const result = searchChat(rows, { queries: ['/^I see/'] }, names) as { results: { index: number }[] };
        expect(result.results.map((r) => r.index)).toEqual([2]);
        // "/[/" does not compile as a regex, so it is matched as text and finds nothing.
        const bad = searchChat(rows, { queries: ['/[/'] }, names) as { found: number };
        expect(bad.found).toBe(0);
    });

    test('multi-token text queries match when every token is present', () => {
        const result = searchChat(rows, { queries: ['moon quiet'] }, names) as { results: { index: number }[] };
        expect(result.results.map((r) => r.index)).toEqual([7]);
    });

    test('max_results caps the results; the cap is 50', () => {
        const many: ChatRow[] = Array.from({ length: 60 }, (_, i) => ({
            index: i,
            isUser: i % 2 === 0,
            name: '',
            content: 'hit',
        }));
        expect((searchChat(many, { queries: ['hit'], max_results: 3 }, names) as { found: number }).found).toBe(3);
        expect((searchChat(many, { queries: ['hit'], max_results: 1000 }, names) as { found: number }).found).toBe(50);
        expect((searchChat(many, { queries: ['hit'] }, names) as { found: number }).found).toBe(10);
    });

    test('content is cut at 500 chars with the suffix', () => {
        const long: ChatRow[] = [{ index: 0, isUser: true, name: '', content: 'a'.repeat(600) }];
        const result = searchChat(long, { queries: ['a'] }, names) as { results: { content: string }[] };
        expect(result.results[0].content).toHaveLength(500 + '...[truncated]'.length);
        expect(result.results[0].content.endsWith('...[truncated]')).toBe(true);
    });

    test('include_content false drops content', () => {
        const result = searchChat(rows, { queries: ['dragon'], include_content: false }, names) as {
            results: Record<string, unknown>[];
        };
        expect(result.results[0]).toEqual({ index: 0, role: 'user', name: 'Kai' });
    });

    test('a singular query is an undocumented fallback', () => {
        const result = searchChat(rows, { query: 'moon' }, names) as { found: number };
        expect(result.found).toBe(2);
    });

    test('an empty chat returns found 0 and a 0 note', () => {
        const result = searchChat([], { queries: ['x'] }, names) as { found: number; note: string };
        expect(result.found).toBe(0);
        expect(result.note).toContain('Total messages searched: 0');
    });
});

describe('searchLorebook', () => {
    test('finds entries by name, keys or content, in book order', () => {
        const result = searchLorebook(books, { queries: ['dragon'] }) as { found: number; results: Record<string, unknown>[] };
        expect(result.found).toBe(1);
        expect(result.results[0]).toEqual({
            book: 'World Lore',
            uid: 'e1',
            name: 'Dragon',
            keys: ['dragon', 'wyrm'],
            content_preview: 'Dragons sleep under the mountain.',
            is_constant: false,
            is_outlet: false,
            outlet_name: null,
            disabled: false,
        });
    });

    test('disabled entries are included', () => {
        const result = searchLorebook(books, { queries: ['silent'] }) as { results: { uid: string }[] };
        expect(result.results.map((r) => r.uid)).toEqual(['e3']);
    });

    test('search_in limits the field', () => {
        expect((searchLorebook(books, { queries: ['dragon'], search_in: 'content' }) as { found: number }).found).toBe(1);
        expect((searchLorebook(books, { queries: ['dragon'], search_in: 'keys' }) as { found: number }).found).toBe(1);
        expect((searchLorebook(books, { queries: ['dragon'], search_in: 'name' }) as { found: number }).found).toBe(1);
        // "mountain" is only in content.
        expect((searchLorebook(books, { queries: ['mountain'], search_in: 'name' }) as { found: number }).found).toBe(0);
    });

    test('a regex query and the /…/flags form', () => {
        const result = searchLorebook(books, { queries: ['/^Drag/'] }) as { results: { uid: string }[] };
        expect(result.results.map((r) => r.uid)).toEqual(['e1']);
    });

    test('book_name is a case-insensitive substring of the book name', () => {
        expect((searchLorebook(books, { queries: ['o'], book_name: 'side' }) as { found: number }).found).toBe(1);
        expect((searchLorebook(books, { queries: ['a'], book_name: 'zzz' }) as { found: number }).found).toBe(0);
    });

    test('only_constant and only_outlet filter', () => {
        expect((searchLorebook(books, { queries: ['x'], only_constant: true }) as { results: { uid: string }[] }).results.map((r) => r.uid)).toEqual(['e2']);
        const outlets = searchLorebook(books, { queries: ['o'], only_outlet: true }) as { results: Record<string, unknown>[] };
        expect(outlets.results.map((r) => r.uid).sort()).toEqual(['e2', 'e4']);
    });

    test('outlet detection: position 7 (group_name) and extensions.outlet_name', () => {
        const result = searchLorebook(books, { queries: [''] }) as { results: Record<string, unknown>[] };
        const byUid = Object.fromEntries(result.results.map((r) => [r.uid, r]));
        expect(byUid.e2).toMatchObject({ is_outlet: true, outlet_name: 'greetings' });
        expect(byUid.e4).toMatchObject({ is_outlet: true, outlet_name: 'sig' });
        expect(byUid.e1).toMatchObject({ is_outlet: false, outlet_name: null });
    });

    test('content_preview is cut at 200 chars plus ...', () => {
        const result = searchLorebook(books, { queries: ['xxx'] }) as { results: { content_preview: string }[] };
        expect(result.results[0].content_preview).toHaveLength(203);
        expect(result.results[0].content_preview.endsWith('...')).toBe(true);
    });

    test('caps at 20 results across all books', () => {
        const many: LbBook[] = [
            {
                id: 'big',
                name: 'Big',
                source: 'global',
                entries: Array.from({ length: 30 }, (_, i) => entry({ id: `x${i}`, comment: `hit ${i}`, content: 'hit' })),
            },
        ];
        const result = searchLorebook(many, { queries: ['hit'] }) as { found: number };
        expect(result.found).toBe(20);
    });
});

describe('getLorebooks', () => {
    test('names only by default', () => {
        expect(getLorebooks(books, {})).toEqual({
            lorebooks: [
                { name: 'World Lore', internal_name: 'b1' },
                { name: 'Side Book', internal_name: 'b2' },
            ],
            total: 2,
        });
    });

    test('with entries, keyed by book name', () => {
        const result = getLorebooks(books, { include_entries: true }) as { lorebooks: Record<string, Record<string, unknown>[]> };
        expect(Object.keys(result.lorebooks)).toEqual(['World Lore', 'Side Book']);
        expect(result.lorebooks['World Lore']).toHaveLength(3);
        expect(result.lorebooks['World Lore'][0]).toEqual({
            name: 'Dragon',
            uid: 'e1',
            is_constant: false,
            is_outlet: false,
            outlet_name: null,
            disabled: false,
        });
        expect(result.lorebooks['World Lore'][1]).toMatchObject({ uid: 'e2', is_constant: true, is_outlet: true, outlet_name: 'greetings' });
        expect(result.lorebooks['World Lore'][2]).toMatchObject({ name: '#e3', disabled: true });
    });

    test('an unnamed entry is #uid', () => {
        const result = getLorebooks(books, { include_entries: true }) as { lorebooks: Record<string, { name: string }[]> };
        expect(result.lorebooks['World Lore'][2].name).toBe('#e3');
    });

    test('book_name matches the name or the id exactly', () => {
        const byName = getLorebooks(books, { include_entries: true, book_name: 'Side Book' }) as { lorebooks: Record<string, unknown> };
        expect(Object.keys(byName.lorebooks)).toEqual(['Side Book']);
        const byId = getLorebooks(books, { include_entries: true, book_name: 'b1' }) as { lorebooks: Record<string, unknown> };
        expect(Object.keys(byId.lorebooks)).toEqual(['World Lore']);
        const none = getLorebooks(books, { include_entries: true, book_name: 'side' }) as { lorebooks: Record<string, unknown> };
        expect(Object.keys(none.lorebooks)).toEqual([]);
    });
});

describe('getCharInfo', () => {
    test('no character gives the original error object', () => {
        expect(getCharInfo(null, {})).toEqual({ error: 'No active character.' });
    });

    test('defaults to description, personality, scenario', () => {
        expect(getCharInfo(character(), {})).toEqual({
            name: 'Alice',
            description: 'A curious girl.',
            personality: 'Curious',
            scenario: 'Wonderland',
        });
    });

    test('tags as an array and alternate_greetings as an array', () => {
        expect(getCharInfo(character(), { fields: ['tags', 'alternate_greetings'] })).toEqual({
            name: 'Alice',
            tags: ['Fantasy', 'Hero'],
            alternate_greetings: ['Alt one', 'Alt two'],
        });
    });

    test('character_note is the card depth prompt; known fields read by name', () => {
        expect(getCharInfo(character(), { fields: ['character_note', 'first_mes', 'mes_example', 'creator_notes'] })).toEqual({
            name: 'Alice',
            character_note: 'Alice dislikes tea.',
            first_mes: 'Hello.',
            mes_example: '<START>\nHi',
            creator_notes: 'Made by Quaren.',
        });
    });

    test('authors_note and unknown fields are empty', () => {
        expect(getCharInfo(character(), { fields: ['authors_note', 'nope'] })).toEqual({
            name: 'Alice',
            authors_note: '',
            nope: '',
        });
    });
});

describe('getChatStats', () => {
    test('counts, tokens and index bounds from the rows', () => {
        const totalChars = rows.reduce((sum, row) => sum + row.content.length, 0);
        expect(getChatStats(rows, names)).toEqual({
            total_messages: 4,
            user_messages: 2,
            assistant_messages: 2,
            approx_tokens: Math.ceil(totalChars / 3.5),
            first_message_index: 0,
            last_message_index: 7,
            char_name: 'Alice',
            user_name: 'Kai',
        });
    });

    test('name defaults', () => {
        expect(getChatStats([], { user: '', char: '' })).toMatchObject({ char_name: 'Character', user_name: 'User' });
    });

    test('an empty chat: 0 total, first 0, last -1 (the original len - 1)', () => {
        expect(getChatStats([], names)).toMatchObject({ total_messages: 0, first_message_index: 0, last_message_index: -1 });
    });
});

describe('getRecentMessages', () => {
    test('the last 10 by default, newest last, with row indices', () => {
        const result = getRecentMessages(rows, {}, names) as { messages: Record<string, unknown>[]; note: string };
        expect(result.messages).toEqual([
            { index: 0, role: 'user', name: 'Kai', content: 'Hello Alice, the DRAGON stirs.' },
            { index: 2, role: 'assistant', name: 'Alice', content: 'I see the dragon.' },
            { index: 5, role: 'user', name: 'Kai', content: 'What of the moon?' },
            { index: 7, role: 'assistant', name: 'Alice', content: 'The moon is quiet tonight.' },
        ]);
        expect(result.note).toBe('Use "index" values in chat-changes proposals for precise targeting.');
    });

    test('count caps at 50 and slices from the end', () => {
        const many: ChatRow[] = Array.from({ length: 60 }, (_, i) => ({ index: i, isUser: false, name: '', content: `m${i}` }));
        const capped = getRecentMessages(many, { count: 1000 }, names) as { messages: { index: number }[] };
        expect(capped.messages).toHaveLength(50);
        expect(capped.messages[0].index).toBe(10);
        expect(capped.messages[49].index).toBe(59);
    });

    test('from_end false takes the first count', () => {
        const result = getRecentMessages(rows, { count: 2, from_end: false }, names) as { messages: { index: number }[] };
        expect(result.messages.map((m) => m.index)).toEqual([0, 2]);
    });

    test('role filter', () => {
        const users = getRecentMessages(rows, { role: 'user' }, names) as { messages: { index: number }[] };
        expect(users.messages.map((m) => m.index)).toEqual([0, 5]);
    });

    test('content is cut at 600 chars with the suffix', () => {
        const long: ChatRow[] = [{ index: 3, isUser: true, name: '', content: 'b'.repeat(700) }];
        const result = getRecentMessages(long, {}, names) as { messages: { content: string }[] };
        expect(result.messages[0].content).toHaveLength(600 + '...[truncated]'.length);
        expect(result.messages[0].content.endsWith('...[truncated]')).toBe(true);
    });
});

describe('executeTool', () => {
    const data: ToolData = { rows, books, character: character(), names };

    test('dispatches every tool by name', () => {
        expect(executeTool('search_chat', { queries: ['moon'] }, data, allEnabled)).toMatchObject({ found: 2 });
        expect(executeTool('search_lorebook_entry', { queries: ['Dragon'] }, data, allEnabled)).toMatchObject({ found: 1 });
        expect(executeTool('get_lorebooks', {}, data, allEnabled)).toMatchObject({ total: 2 });
        expect(executeTool('get_char_info', {}, data, allEnabled)).toMatchObject({ name: 'Alice' });
        expect(executeTool('get_chat_stats', {}, data, allEnabled)).toMatchObject({ total_messages: 4 });
        expect(executeTool('get_recent_messages', {}, data, allEnabled)).toMatchObject({ note: expect.any(String) });
    });

    test('ask_user returns the sentinel the backend handles', () => {
        expect(executeTool('ask_user', { question: 'Which?', context: 'To pick.' }, data, allEnabled)).toEqual({
            __ask_user: true,
            question: 'Which?',
            context: 'To pick.',
        });
    });

    test('a known but disabled tool is refused (D35)', () => {
        const enabled = allEnabled.filter((def) => def.name !== 'search_chat' && def.name !== 'ask_user');
        expect(executeTool('search_chat', { queries: ['x'] }, data, enabled)).toEqual({ error: 'Tool "search_chat" is disabled.' });
        expect(executeTool('ask_user', { question: 'q' }, data, enabled)).toEqual({ error: 'Tool "ask_user" is disabled.' });
        expect(isErrorResult(executeTool('ask_user', {}, data, enabled))).toBe(true);
    });

    test('an unknown tool gives the original unknown-tool error, even without toggles', () => {
        expect(executeTool('parsing...', {}, data, allEnabled)).toEqual({ error: 'Unknown tool: parsing...' });
        expect(executeTool('nope', {}, data, [])).toEqual({ error: 'Unknown tool: nope' });
    });

    test('get_char_info with no character gives the error object', () => {
        const none: ToolData = { ...data, character: null };
        expect(executeTool('get_char_info', {}, none, allEnabled)).toEqual({ error: 'No active character.' });
    });
});

describe('isErrorResult', () => {
    test('only a non-array object with an error key', () => {
        expect(isErrorResult({ error: 'x' })).toBe(true);
        expect(isErrorResult({ __ask_user: true })).toBe(false);
        expect(isErrorResult({ found: 0, results: [] })).toBe(false);
        expect(isErrorResult('error')).toBe(false);
        expect(isErrorResult(null)).toBe(false);
        expect(isErrorResult([])).toBe(false);
        expect(isErrorResult([{ error: 'x' }])).toBe(false);
        expect(isErrorResult(undefined)).toBe(false);
    });
});
