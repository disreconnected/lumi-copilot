// Pure tool executors over plain data. Port of ST-Copilot src/features/feature-tools-engine.js:21-235
// (MIT, Copyright (c) 2026 Quaren), adapted to Lumiverse per D35/D39/D41 (docs/phase4-design.md).
// Spec: docs/st-copilot-spec.md Part 5 §5.1.3. No I/O: the backend gathers rows, books and the character.

import type { ToolDefinition } from './prompts';
import type { CharacterInfo, LbBook } from './types';
import { outletName } from './lorebook';

/** One chat message as the tools see it. `index` is Lumiverse's index_in_chat and may have gaps. */
export interface ChatRow {
    index: number;
    isUser: boolean;
    name: string;
    content: string;
}

/** Persona and main character names, the fallback for an unnamed row. */
export interface ToolNames {
    user: string;
    char: string;
}

/** The data a tool runs over, loaded once per generation. */
export interface ToolData {
    rows: ChatRow[];
    books: LbBook[];
    character: CharacterInfo | null;
    names: ToolNames;
}

type Query = { type: 'regex'; re: RegExp } | { type: 'text'; lq: string };

/** `queries`, else a singular `query` fallback; each `/pattern/flags` compiles, else it is text (spec 5.1.3). */
function parseQueries(input: Record<string, unknown>): Query[] {
    const raw = Array.isArray(input.queries)
        ? input.queries
        : Array.isArray(input.query)
          ? input.query
          : [input.query || ''];
    return raw.map((q): Query => {
        const s = String(q);
        const regexMatch = s.match(/^\/(.+)\/([gimsuy]*)$/);
        if (regexMatch) {
            try {
                return { type: 'regex', re: new RegExp(regexMatch[1], regexMatch[2]) };
            } catch {
                // invalid regex: silently a text query
            }
        }
        return { type: 'text', lq: s.toLowerCase() };
    });
}

/** One query against one string: regex, or a case-insensitive substring (no multi-token rule here). */
function queryMatches(q: Query, text: string): boolean {
    if (q.type === 'regex') {
        q.re.lastIndex = 0;
        return q.re.test(text);
    }
    return text.toLowerCase().includes(q.lq);
}

/** A row's display name, falling back to the persona / character name as the original does. */
function rowName(row: ChatRow, names: ToolNames): string {
    return row.name || (row.isUser ? names.user || 'User' : names.char || 'Character');
}

/** search_chat (feature-tools-engine.js:24-68), over rows by their `index` value. */
export function searchChat(rows: ChatRow[], input: Record<string, unknown>, names: ToolNames): unknown {
    const queries = parseQueries(input);
    const role = (input.role as string) || 'all';
    const lastIndex = rows.length ? rows[rows.length - 1].index : -1;
    const fromIdx = (input.from_index ?? 0) as number;
    const toIdx = (input.to_index ?? lastIndex) as number;
    const maxResults = Math.min((input.max_results ?? 10) as number, 50);
    const includeContent = input.include_content !== false;

    const inRange = rows.filter((row) => row.index >= Math.max(0, fromIdx) && row.index <= toIdx);

    const results: { index: number; role: string; name: string; content?: string }[] = [];
    for (const row of inRange) {
        if (role === 'user' && !row.isUser) continue;
        if (role === 'assistant' && row.isUser) continue;
        const text = row.content || '';

        let matched = false;
        for (const q of queries) {
            if (queryMatches(q, text)) {
                matched = true;
                break;
            }
            if (q.type === 'text') {
                const tokens = q.lq.split(/\s+/).filter(Boolean);
                if (tokens.length > 1 && tokens.every((t) => text.toLowerCase().includes(t))) {
                    matched = true;
                    break;
                }
            }
        }

        if (matched) {
            const entry: { index: number; role: string; name: string; content?: string } = {
                index: row.index,
                role: row.isUser ? 'user' : 'assistant',
                name: rowName(row, names),
            };
            if (includeContent) entry.content = text.length > 500 ? text.slice(0, 500) + '...[truncated]' : text;
            results.push(entry);
            if (results.length >= maxResults) break;
        }
    }

    return {
        found: results.length,
        results,
        note: `Use 'index' values in chat-changes proposals. Total messages searched: ${inRange.length}`,
    };
}

/** Whether an entry is an outlet: the lorebook scanner's test (D41). */
function isOutletEntry(book: LbBook, entryIndex: number): { isOutlet: boolean; outlet: string } {
    const entry = book.entries[entryIndex];
    const outlet = outletName(entry);
    return { isOutlet: outlet !== '' || entry.position === 7, outlet };
}

/** search_lorebook_entry (feature-tools-engine.js:69-148). Books are searched in the order given; cap 20. */
export function searchLorebook(books: LbBook[], input: Record<string, unknown>): unknown {
    const queries = parseQueries(input);
    const targetBook = typeof input.book_name === 'string' ? input.book_name : '';
    const searchIn = (input.search_in as string) || 'all';
    const onlyConstant = !!input.only_constant;
    const onlyOutlet = !!input.only_outlet;

    const results: Record<string, unknown>[] = [];
    for (const book of books) {
        if (targetBook && !book.name.toLowerCase().includes(targetBook.toLowerCase())) continue;
        for (let i = 0; i < book.entries.length; i++) {
            const entry = book.entries[i];
            const { isOutlet, outlet } = isOutletEntry(book, i);
            if (onlyConstant && !entry.constant) continue;
            if (onlyOutlet && !isOutlet) continue;

            const name = entry.comment || '';
            const keys = (entry.key || []).join(' ');
            const text = entry.content || '';

            const matches = (q: Query): boolean => {
                switch (searchIn) {
                    case 'all':
                        return queryMatches(q, name) || queryMatches(q, keys) || queryMatches(q, text);
                    case 'name':
                        return queryMatches(q, name);
                    case 'keys':
                        return queryMatches(q, keys);
                    case 'content':
                        return queryMatches(q, text);
                    default:
                        return false;
                }
            };
            const matched = queries.some(matches);

            if (matched) {
                results.push({
                    book: book.name,
                    uid: entry.id,
                    name: entry.comment || `Entry #${entry.id}`,
                    keys: entry.key || [],
                    content_preview: text.slice(0, 200) + (text.length > 200 ? '...' : ''),
                    is_constant: !!entry.constant,
                    is_outlet: isOutlet,
                    outlet_name: outlet || null,
                    disabled: !!entry.disabled,
                });
                if (results.length >= 20) break;
            }
        }
        if (results.length >= 20) break;
    }

    return { found: results.length, results };
}

/** get_lorebooks (feature-tools-engine.js:149-180). */
export function getLorebooks(books: LbBook[], input: Record<string, unknown>): unknown {
    const includeEntries = !!input.include_entries;
    const specificBook = typeof input.book_name === 'string' ? input.book_name : '';

    if (!includeEntries) {
        return {
            lorebooks: books.map((book) => ({ name: book.name, internal_name: book.id })),
            total: books.length,
        };
    }

    const toProcess = specificBook
        ? books.filter((book) => book.id === specificBook || book.name === specificBook)
        : books;

    const result: Record<string, unknown[]> = {};
    for (const book of toProcess) {
        result[book.name] = book.entries.map((entry, i) => {
            const { isOutlet, outlet } = isOutletEntry(book, i);
            return {
                name: entry.comment || `#${entry.id}`,
                uid: entry.id,
                is_constant: !!entry.constant,
                is_outlet: isOutlet,
                outlet_name: outlet || null,
                disabled: !!entry.disabled,
            };
        });
    }
    return { lorebooks: result };
}

/** CharacterInfo card fields get_char_info may read by name (the original's `data[f]` pass-through). */
const CHAR_FIELDS = new Set([
    'id',
    'name',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'system_prompt',
    'post_history_instructions',
    'creator_notes',
    'depth_prompt',
]);

/** get_char_info (feature-tools-engine.js:184-196), adapted to the phase-3 card fields (D41). */
export function getCharInfo(character: CharacterInfo | null, input: Record<string, unknown>): unknown {
    if (!character) return { error: 'No active character.' };

    const requested = Array.isArray(input.fields) ? (input.fields as unknown[]) : ['description', 'personality', 'scenario'];
    const result: Record<string, unknown> = { name: character.name };
    for (const raw of requested) {
        const f = String(raw);
        if (f === 'tags') result.tags = character.tags;
        else if (f === 'alternate_greetings') result.alternate_greetings = character.alternate_greetings;
        else if (f === 'character_note') result.character_note = character.depth_prompt;
        else if (CHAR_FIELDS.has(f)) result[f] = (character as unknown as Record<string, unknown>)[f] ?? '';
        else result[f] = '';
    }
    return result;
}

/** Shortest chat without rows, for the index bounds below. */
function bounds(rows: ChatRow[]): { first: number; last: number } {
    return rows.length ? { first: rows[0].index, last: rows[rows.length - 1].index } : { first: 0, last: -1 };
}

/** get_chat_stats (feature-tools-engine.js:197-212). Empty chat: 0 / 0 / -1, as the original's len-1. */
export function getChatStats(rows: ChatRow[], names: ToolNames): unknown {
    const totalChars = rows.reduce((sum, row) => sum + (row.content || '').length, 0);
    const { first, last } = bounds(rows);
    return {
        total_messages: rows.length,
        user_messages: rows.filter((row) => row.isUser).length,
        assistant_messages: rows.filter((row) => !row.isUser).length,
        approx_tokens: Math.ceil(totalChars / 3.5),
        first_message_index: first,
        last_message_index: last,
        char_name: names.char || 'Character',
        user_name: names.user || 'User',
    };
}

/** get_recent_messages (feature-tools-engine.js:213-232). */
export function getRecentMessages(rows: ChatRow[], input: Record<string, unknown>, names: ToolNames): unknown {
    const count = Math.min((input.count ?? 10) as number, 50);
    const fromEnd = input.from_end !== false;
    const role = (input.role as string) || 'all';

    let filtered = rows;
    if (role === 'user') filtered = filtered.filter((row) => row.isUser);
    if (role === 'assistant') filtered = filtered.filter((row) => !row.isUser);
    filtered = fromEnd ? filtered.slice(-count) : filtered.slice(0, count);

    return {
        messages: filtered.map((row) => {
            const text = row.content || '';
            return {
                index: row.index,
                role: row.isUser ? 'user' : 'assistant',
                name: rowName(row, names),
                content: text.length > 600 ? text.slice(0, 600) + '...[truncated]' : text,
            };
        }),
        note: 'Use "index" values in chat-changes proposals for precise targeting.',
    };
}

/** Execute one parsed call (feature-tools-engine.js:21-235) with D35: a disabled tool is refused. */
export function executeTool(
    name: string,
    input: Record<string, unknown>,
    data: ToolData,
    enabled: ToolDefinition[],
): unknown {
    switch (name) {
        case 'search_chat':
        case 'search_lorebook_entry':
        case 'get_lorebooks':
        case 'ask_user':
        case 'get_char_info':
        case 'get_chat_stats':
        case 'get_recent_messages':
            break;
        default:
            return { error: `Unknown tool: ${name}` };
    }

    if (!enabled.some((def) => def.name === name)) {
        return { error: `Tool "${name}" is disabled.` };
    }

    switch (name) {
        case 'search_chat':
            return searchChat(data.rows, input, data.names);
        case 'search_lorebook_entry':
            return searchLorebook(data.books, input);
        case 'get_lorebooks':
            return getLorebooks(data.books, input);
        case 'ask_user':
            return { __ask_user: true, question: input.question, context: input.context };
        case 'get_char_info':
            return getCharInfo(data.character, input);
        case 'get_chat_stats':
            return getChatStats(data.rows, data.names);
        default:
            return getRecentMessages(data.rows, input, data.names);
    }
}

/** An `{error}` object, which is sent and shown as an error (D39). */
export function isErrorResult(result: unknown): boolean {
    return !!result && typeof result === 'object' && !Array.isArray(result) && 'error' in result;
}
