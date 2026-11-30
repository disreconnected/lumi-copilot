import { existsSync } from 'node:fs';
import { describe, expect, mock, test } from 'bun:test';
import {
    buildChatEditInstructions,
    chatChangeResult,
    chatTargetLabel,
    formatChatHistoryLine,
    parseChatChangesFromText,
    parseRegex,
    reconstructChatChangesBlock,
    resolveTargets,
    sanitizeChatChanges,
    shiftAfterInsert,
    stripChatChangesBlock,
} from '../../src/shared/chat-changes';
import type { ChatChange } from '../../src/shared/chat-changes';
import { DEFAULT_CHAT_EDIT_DIRECTIVE, CHAT_EDIT_FORMAT_BLOCK } from '../../src/shared/prompts';
import type { EffectiveSettings } from '../../src/shared/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

const fence = (body: string): string => '```chat-changes\n' + body + '\n```';

describe('sanitizeChatChanges', () => {
    test('returns null for a non-array and for an empty result', () => {
        expect(sanitizeChatChanges('nope')).toBeNull();
        expect(sanitizeChatChanges([])).toBeNull();
        expect(sanitizeChatChanges([{ action: 'explode' }, null, 5])).toBeNull();
    });

    test('drops unknown actions but keeps valid ones', () => {
        const out = sanitizeChatChanges([
            { action: 'explode' },
            { action: 'delete', msg_index: 2 },
        ]);
        expect(out).toHaveLength(1);
        expect(out?.[0].action).toBe('delete');
    });

    test('rename_chat needs a non-empty name', () => {
        expect(sanitizeChatChanges([{ action: 'rename_chat', name: '  ' }])).toBeNull();
        expect(sanitizeChatChanges([{ action: 'rename_chat' }])).toBeNull();
        expect(sanitizeChatChanges([{ action: 'rename_chat', name: 'New' }])).toEqual([
            { action: 'rename_chat', name: 'New' },
        ]);
    });

    test('msg_indices: comma string split, NaN dropped, deduped and sorted', () => {
        const out = sanitizeChatChanges([{ action: 'delete', msg_indices: '3, 1, 3, x, 2' }]);
        expect(out?.[0].msg_indices).toEqual([1, 2, 3]);
    });

    test('an empty or non-array msg_indices is removed', () => {
        const out = sanitizeChatChanges([{ action: 'overwrite', msg_index: 4, msg_indices: [], content: 'x' }]);
        expect(out?.[0]).not.toHaveProperty('msg_indices');
        expect(out?.[0].msg_index).toBe(4);
    });

    test('add defaults the role to assistant and keeps no msg_index when absent (D27)', () => {
        const out = sanitizeChatChanges([{ action: 'add', content: 'hi' }]);
        expect(out?.[0]).toEqual({ action: 'add', content: 'hi', role: 'assistant' });
        expect(out?.[0]).not.toHaveProperty('msg_index');
    });

    test('add keeps an explicit msg_index and role', () => {
        const out = sanitizeChatChanges([{ action: 'add', msg_index: 7, role: 'system', content: 'x' }]);
        expect(out?.[0]).toEqual({ action: 'add', msg_index: 7, role: 'system', content: 'x' });
    });

    test('bulk_replace needs replacements and a range or indices; a msg_index alone is rejected', () => {
        expect(
            sanitizeChatChanges([{ action: 'bulk_replace', msg_index: 1, replacements: [{ search: 'a', replace: 'b' }] }]),
        ).toBeNull();
        expect(sanitizeChatChanges([{ action: 'bulk_replace', msg_range: [0, 2] }])).toBeNull();
        const out = sanitizeChatChanges([
            { action: 'bulk_replace', msg_range: [0, 2], replacements: [{ anchor: 'a', replace: 'b' }, { replace: 'x' }] },
        ]);
        expect(out?.[0].replacements).toEqual([{ anchor: 'a', replace: 'b', search: 'a' }]);
    });

    test('hide/unhide need no target at this stage (D28 validates later)', () => {
        expect(sanitizeChatChanges([{ action: 'hide' }])).toEqual([{ action: 'hide' }]);
        expect(sanitizeChatChanges([{ action: 'unhide' }])).toEqual([{ action: 'unhide' }]);
    });

    test('other actions need some target', () => {
        expect(sanitizeChatChanges([{ action: 'overwrite', content: 'x' }])).toBeNull();
        expect(sanitizeChatChanges([{ action: 'overwrite', msg_id: 'abc', content: 'x' }])?.[0].msg_id).toBe('abc');
        expect(sanitizeChatChanges([{ action: 'delete', msg_range: [1, 2] }])?.[0].msg_range).toEqual([1, 2]);
    });

    test('replace patches normalise search from anchor and drop entries with neither', () => {
        const out = sanitizeChatChanges([
            { action: 'replace', msg_index: 1, patches: [{ anchor: 'a', replace: 'b' }, { replace: 'c' }] },
        ]);
        expect(out?.[0].patches).toEqual([{ anchor: 'a', replace: 'b', search: 'a' }]);
    });

    test('does not mutate the input', () => {
        const raw = [{ action: 'add', content: 'hi', msg_indices: '3,1' }];
        const snapshot = JSON.parse(JSON.stringify(raw));
        sanitizeChatChanges(raw);
        expect(raw).toEqual(snapshot);
    });

    test('a msg_indices string on a non-target action is still normalised', () => {
        const out = sanitizeChatChanges([{ action: 'overwrite', msg_indices: '5,2', content: 'x' }]);
        expect(out?.[0].msg_indices).toEqual([2, 5]);
    });
});

describe('parseChatChangesFromText', () => {
    test('parses a strict closed block', () => {
        const text = `Prose.\n${fence('{"changes":[{"action":"delete","msg_index":3}]}')}\ntail`;
        expect(parseChatChangesFromText(text)).toEqual([{ action: 'delete', msg_index: 3 }]);
    });

    test('parses an unterminated block', () => {
        const text = 'text\n```chat-changes\n{"changes":[{"action":"unhide","msg_index":4}]}';
        expect(parseChatChangesFromText(text)?.at(0)?.action).toBe('unhide');
    });

    test('repairs a trailing comma (the format block example has one)', () => {
        const text = fence('{"changes":[{"action":"delete","msg_index":3},]}');
        expect(parseChatChangesFromText(text)).toEqual([{ action: 'delete', msg_index: 3 }]);
    });

    test('parses the CHAT_EDIT_FORMAT_BLOCK example through the repair path', () => {
        const changes = parseChatChangesFromText(CHAT_EDIT_FORMAT_BLOCK);
        expect(changes).not.toBeNull();
        // The trailing comma after the last element is repaired.
        expect(changes).toHaveLength(11);
    });

    test('returns null without a block, for a top-level array or for no valid changes', () => {
        expect(parseChatChangesFromText('none')).toBeNull();
        expect(parseChatChangesFromText(fence('   '))).toBeNull();
        expect(parseChatChangesFromText(fence('[{"action":"delete","msg_index":1}]'))).toBeNull();
        expect(parseChatChangesFromText(fence('{"changes":[]}'))).toBeNull();
    });
});

describe('stripChatChangesBlock', () => {
    test('removes closed and open blocks and trims', () => {
        expect(stripChatChangesBlock(`a\n${fence('{"changes":[]}')}\nb`)).toBe('a\n\nb');
        expect(stripChatChangesBlock('a\n```chat-changes\n{"changes":[')).toBe('a');
    });
});

describe('reconstructChatChangesBlock', () => {
    test('empty list gives an empty string', () => {
        expect(reconstructChatChangesBlock([])).toBe('');
    });

    test('emits lossless JSON in a fence and round-trips through the parser', () => {
        const changes: ChatChange[] = [
            { action: 'replace', msg_index: 5, patches: [{ search: 'a', replace: 'b', anchor: 'a' }] },
            { action: 'add', role: 'assistant', content: 'new' },
        ];
        const block = reconstructChatChangesBlock(changes);
        expect(block).toBe('```chat-changes\n{"changes": ' + JSON.stringify(changes, null, 2) + '}\n```');
        expect(parseChatChangesFromText(block)).toEqual(changes);
    });
});

describe('resolveTargets', () => {
    test('msg_indices: each resolved or reported missing, gaps intact', () => {
        expect(resolveTargets({ action: 'delete', msg_indices: [1, 4, 9] }, [0, 1, 4, 5])).toEqual({
            found: [1, 4],
            missing: [9],
        });
        // a repeated index targets its message once
        expect(resolveTargets({ action: 'prepend', msg_indices: [4, 1, 4] }, [0, 1, 4])).toEqual({ found: [4, 1], missing: [] });
    });

    test('msg_range: every existing index in [a, b]; out-of-range bounds are not missing', () => {
        expect(resolveTargets({ action: 'hide', msg_range: [1, 5] }, [0, 1, 3, 4, 8])).toEqual({
            found: [1, 3, 4],
            missing: [],
        });
    });

    test('msg_range over an empty interval finds nothing and misses nothing', () => {
        expect(resolveTargets({ action: 'hide', msg_range: [6, 7] }, [0, 1, 2])).toEqual({ found: [], missing: [] });
    });

    test('msg_index: exact match only', () => {
        expect(resolveTargets({ action: 'overwrite', msg_index: 4 }, [0, 1, 4])).toEqual({ found: [4], missing: [] });
        expect(resolveTargets({ action: 'overwrite', msg_index: 2 }, [0, 1, 4])).toEqual({ found: [], missing: [2] });
    });

    test('msg_id is never resolved; no target gives empty lists', () => {
        expect(resolveTargets({ action: 'overwrite', msg_id: 3 }, [0, 1, 2])).toEqual({ found: [], missing: [] });
        expect(resolveTargets({ action: 'hide' }, [0, 1])).toEqual({ found: [], missing: [] });
    });

    test('msg_indices wins over msg_range and msg_index', () => {
        expect(
            resolveTargets({ action: 'delete', msg_indices: [2], msg_range: [0, 5], msg_index: 0 }, [0, 2, 5]),
        ).toEqual({ found: [2], missing: [] });
    });
});

describe('parseRegex', () => {
    test('slash form keeps its flags', () => {
        expect(parseRegex('/(hello)/gi')?.source).toBe('(hello)');
        expect(parseRegex('/(hello)/gi')?.flags).toBe('gi');
    });

    test('a bare pattern becomes global', () => {
        expect(parseRegex('abc')?.flags).toBe('g');
        expect(parseRegex('abc')?.source).toBe('abc');
    });

    test('an invalid pattern gives null', () => {
        expect(parseRegex('/(unclosed/')).toBeNull();
        expect(parseRegex('/a/zz')).toBeNull();
    });
});

describe('chatChangeResult', () => {
    test('overwrite replaces the whole message', () => {
        expect(chatChangeResult({ action: 'overwrite', content: 'new' }, 'old')).toEqual({
            content: 'new',
            matched: true,
        });
    });

    test('prepend and append join with no separator', () => {
        expect(chatChangeResult({ action: 'prepend', content: 'X' }, 'old')).toEqual({ content: 'Xold', matched: true });
        expect(chatChangeResult({ action: 'append', content: 'X' }, 'old')).toEqual({ content: 'oldX', matched: true });
    });

    test('replace chains patches and stops at the first miss, returning the original', () => {
        const change: ChatChange = {
            action: 'replace',
            msg_index: 0,
            patches: [
                { search: 'alpha', replace: 'ALPHA' },
                { search: 'gamma', replace: 'GAMMA' },
            ],
        };
        expect(chatChangeResult(change, 'alpha beta gamma')).toEqual({
            content: 'ALPHA beta GAMMA',
            matched: true,
        });
        const miss: ChatChange = { action: 'replace', msg_index: 0, patches: [{ search: 'zzz', replace: 'x' }] };
        expect(chatChangeResult(miss, 'alpha beta')).toEqual({ content: 'alpha beta', matched: false });
    });

    test('replace on an empty patch list matches and changes nothing', () => {
        expect(chatChangeResult({ action: 'replace', msg_index: 0 }, 'same')).toEqual({ content: 'same', matched: true });
    });

    test('bulk_replace chains only the pairs that match; matched = any', () => {
        const change: ChatChange = {
            action: 'bulk_replace',
            msg_range: [0, 0],
            replacements: [
                { search: 'alpha', replace: 'A' },
                { search: 'zzz', replace: 'Z' },
                { search: 'beta', replace: 'B' },
            ],
        };
        expect(chatChangeResult(change, 'alpha beta')).toEqual({ content: 'A B', matched: true });
        const none: ChatChange = {
            action: 'bulk_replace',
            msg_range: [0, 0],
            replacements: [{ search: 'zzz', replace: 'Z' }],
        };
        expect(chatChangeResult(none, 'alpha')).toEqual({ content: 'alpha', matched: false });
    });

    test('regex applies only when it tests true; invalid or non-matching → matched false', () => {
        expect(
            chatChangeResult({ action: 'regex', regex: '/(hello)/gi', replace: 'hi $1' }, 'Hello hello'),
        ).toEqual({ content: 'hi Hello hi hello', matched: true });
        expect(chatChangeResult({ action: 'regex', regex: '/zzz/', replace: 'x' }, 'abc')).toEqual({
            content: 'abc',
            matched: false,
        });
        expect(chatChangeResult({ action: 'regex', regex: '/(bad/', replace: 'x' }, 'abc')).toEqual({
            content: 'abc',
            matched: false,
        });
    });

    test('other actions are unchanged and matched', () => {
        expect(chatChangeResult({ action: 'delete', msg_index: 1 }, 'x')).toEqual({ content: 'x', matched: true });
        expect(chatChangeResult({ action: 'hide', msg_index: 1 }, 'x')).toEqual({ content: 'x', matched: true });
    });
});

describe('shiftAfterInsert', () => {
    const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

    test('moves every index ≥ at by +1 and leaves lower ones alone', () => {
        const c: ChatChange = { action: 'overwrite', msg_index: 5, content: 'x' };
        expect(shiftAfterInsert(c, 5, rows).msg_index).toBe(6);
        expect(shiftAfterInsert(c, 9, rows).msg_index).toBe(5);
    });

    test('shifts msg_indices entries individually', () => {
        const c: ChatChange = { action: 'delete', msg_indices: [1, 3, 7] };
        expect(shiftAfterInsert(c, 3, rows).msg_indices).toEqual([1, 4, 8]);
    });

    test('a range wholly at or after the insert moves; one before it stays', () => {
        expect(shiftAfterInsert({ action: 'hide', msg_range: [3, 4] }, 3, rows).msg_range).toEqual([4, 5]);
        expect(shiftAfterInsert({ action: 'hide', msg_range: [0, 2] }, 3, rows).msg_range).toEqual([0, 2]);
    });

    test('a range the insert falls inside becomes the messages it held, without the new one', () => {
        const out = shiftAfterInsert({ action: 'delete', msg_range: [3, 7] }, 5, rows);
        expect(out.msg_range).toBeUndefined();
        expect(out.msg_indices).toEqual([3, 4, 6, 7, 8]);
        // gaps in the chat stay gaps
        expect(shiftAfterInsert({ action: 'hide', msg_range: [1, 6] }, 4, [0, 1, 4, 6, 9]).msg_indices).toEqual([1, 5, 7]);
    });

    test('returns a copy and does not mutate the input', () => {
        const c: ChatChange = { action: 'delete', msg_indices: [2], msg_range: [2, 3], msg_index: 2 };
        const out = shiftAfterInsert(c, 2, rows);
        expect(out).not.toBe(c);
        expect(c).toEqual({ action: 'delete', msg_indices: [2], msg_range: [2, 3], msg_index: 2 });
        expect(out).toEqual({ action: 'delete', msg_indices: [3], msg_range: [3, 4], msg_index: 3 });
    });

    test('an add without an index is unchanged', () => {
        expect(shiftAfterInsert({ action: 'add', content: 'x' }, 1, rows)).toEqual({ action: 'add', content: 'x' });
    });
});

describe('chatTargetLabel', () => {
    test('rename_chat and add', () => {
        expect(chatTargetLabel({ action: 'rename_chat', name: 'n' })).toBe('Current chat');
        expect(chatTargetLabel({ action: 'add', msg_index: 4, content: 'x' })).toBe('Insert at #4');
        expect(chatTargetLabel({ action: 'add', content: 'x' })).toBe('Append at end');
    });

    test('msg_indices, then range/index actions, then a plain index', () => {
        expect(chatTargetLabel({ action: 'delete', msg_indices: [2, 5] })).toBe('msgs [2, 5]');
        expect(chatTargetLabel({ action: 'bulk_replace', msg_range: [0, 9] })).toBe('msgs [0–9]');
        expect(chatTargetLabel({ action: 'hide', msg_index: 6 })).toBe('msg #6');
        expect(chatTargetLabel({ action: 'overwrite', msg_index: 3, content: 'x' })).toBe('msg #3');
        expect(chatTargetLabel({ action: 'overwrite', msg_id: 'abc', content: 'x' })).toBe('msg #?');
    });
});

describe('formatChatHistoryLine', () => {
    test('status icons and action text', () => {
        expect(formatChatHistoryLine({ action: 'delete', msg_index: 12 }, 'Accepted')).toBe(
            '✓ **ACCEPTED**: `delete` on message `#12`',
        );
        expect(formatChatHistoryLine({ action: 'hide', msg_range: [8, 10] }, 'Rejected')).toBe(
            '✕ **REJECTED**: `hide` on message [8–10]',
        );
        expect(formatChatHistoryLine({ action: 'delete', msg_indices: [1, 2] }, 'Dismissed', 2)).toBe(
            '· **DISMISSED**: `delete` on message [1, 2] (2 affected)',
        );
    });
});

describe('buildChatEditInstructions', () => {
    const settings = (over: Partial<EffectiveSettings> = {}): EffectiveSettings => ({
        ...DEFAULT_SETTINGS,
        ...over,
    });

    test('empty when chat edits are off', () => {
        expect(buildChatEditInstructions(settings({ chatEditAIEnabled: false }), [1], 'Chat')).toBe('');
    });

    test('wraps the default directive, fills the placeholders and appends the chat name', () => {
        const out = buildChatEditInstructions(settings(), [3, 5], 'My Chat');
        expect(out.startsWith('<chat_messages_editing>\n')).toBe(true);
        expect(out.endsWith('\nCurrent chat name: "My Chat"\n</chat_messages_editing>')).toBe(true);
        expect(out).toContain(CHAT_EDIT_FORMAT_BLOCK);
        expect(out).toContain('Currently visible messages: #3, #5');
    });

    test('no visible indices render as none', () => {
        expect(buildChatEditInstructions(settings(), [], 'C')).toContain('Currently visible messages: none');
    });

    test('a missing chat name renders as unknown', () => {
        expect(buildChatEditInstructions(settings(), [], '')).toContain('Current chat name: "unknown"');
    });

    test('a custom prompt replaces the default and only the first placeholder occurrence each', () => {
        const prompt = 'A {{active_chat_ids}} B {{active_chat_ids}} C {{chat_edit_format}} D {{chat_edit_format}}';
        const out = buildChatEditInstructions(settings({ chatEditPrompt: prompt }), [1], 'X');
        expect(out).toContain('A #1 B {{active_chat_ids}} C ' + CHAT_EDIT_FORMAT_BLOCK + ' D {{chat_edit_format}}');
    });

    test('the default directive is trimmed before use', () => {
        expect(DEFAULT_CHAT_EDIT_DIRECTIVE.trim()).toBe(DEFAULT_CHAT_EDIT_DIRECTIVE);
    });
});

// ─── Differential test against the original implementation ─────────────────────────────────────────────
// feature-chatedit-engine.js imports constants.js (a browser global is not touched at load time), session.js
// (window.addEventListener at load time) and util-dom.js. Stubbing session.js and util-debug.js is enough.
const ORIGINAL_DIR = process.env.ST_COPILOT_SRC ?? 'G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src';
const ORIGINAL_FILE = `${ORIGINAL_DIR}/features/feature-chatedit-engine.js`;
const available = existsSync(ORIGINAL_FILE);

describe.skipIf(!available)('differential test against the original feature-chatedit-engine', () => {
    let original: Record<string, unknown> = {};
    let ready = false;

    const load = async (): Promise<void> => {
        if (ready) return;
        mock.module(`${ORIGINAL_DIR}/session.js`, () => ({
            getSettings: () => ({}),
            getCurrentSession: () => ({}),
            addMessage: () => ({}),
        }));
        mock.module(`${ORIGINAL_DIR}/utils/util-debug.js`, () => ({ _dbgAdd: () => {} }));
        original = await import(ORIGINAL_FILE);
        ready = true;
    };

    // Deterministic PRNG (mulberry32) so the generated cases are reproducible.
    const prng = (seed: number): (() => number) => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const ACTIONS = [
        'replace', 'overwrite', 'prepend', 'append', 'bulk_replace', 'regex', 'delete', 'add', 'hide', 'unhide',
        'rename_chat', 'explode',
    ];

    const makeChange = (rand: () => number): unknown => {
        if (rand() < 0.04) return rand() < 0.5 ? null : 'nope';
        const action = ACTIONS[Math.floor(rand() * ACTIONS.length)];
        const change: Record<string, unknown> = { action };
        const target = rand();
        if (target < 0.25) change.msg_index = Math.floor(rand() * 15);
        else if (target < 0.45) change.msg_indices = rand() < 0.5
            ? `${Math.floor(rand() * 9)}, ${Math.floor(rand() * 9)}`
            : [Math.floor(rand() * 9), Math.floor(rand() * 9)];
        else if (target < 0.6) change.msg_range = [Math.floor(rand() * 8), 4 + Math.floor(rand() * 8)];
        else if (target < 0.7) change.msg_id = 'abc';

        if (rand() < 0.5) change.content = 'text';
        if (rand() < 0.3) change.role = ['user', 'assistant', 'system', ''][Math.floor(rand() * 4)];
        if (rand() < 0.4) change.name = rand() < 0.3 ? '  ' : 'New name';
        if (rand() < 0.5) {
            change.patches = [{ anchor: 'a', replace: 'b' }, { replace: 'x' }, { search: 's', replace: 'r' }].slice(
                0,
                1 + Math.floor(rand() * 3),
            );
        }
        if (rand() < 0.4) {
            change.replacements = [{ anchor: 'old', replace: 'new' }, { replace: 'x' }].slice(
                0,
                1 + Math.floor(rand() * 2),
            );
        }
        return change;
    };

    /** D27 is the only documented difference: the original defaults an absent add msg_index to 99999. */
    const normalizeD27 = (changes: unknown): unknown => {
        if (!Array.isArray(changes)) return changes;
        return changes.map((c) => {
            if (!c || typeof c !== 'object') return c;
            const copy = { ...(c as Record<string, unknown>) };
            if (copy.action === 'add' && copy.msg_index === 99999) delete copy.msg_index;
            return copy;
        });
    };

    test('sanitizeChatChanges agrees with the original (excluding D27)', async () => {
        await load();
        const fn = original._sanitizeChatChanges as (raw: unknown) => unknown;
        expect(typeof fn).toBe('function');

        const rand = prng(0x1a2b);
        let compared = 0;
        for (let i = 0; i < 200; i++) {
            const input = Array.from({ length: Math.floor(rand() * 4) }, () => makeChange(rand));
            const expected = normalizeD27(fn(JSON.parse(JSON.stringify(input))));
            const actual = normalizeD27(sanitizeChatChanges(JSON.parse(JSON.stringify(input))));
            compared++;
            expect(actual).toEqual(expected);
        }
        expect(compared).toBe(200);
    });

    test('parseChatChangesFromText agrees on fixed inputs and generated blocks', async () => {
        await load();
        const fn = original.parseChatChangesFromText as (text: string) => unknown;
        expect(typeof fn).toBe('function');

        const fixed = [
            'no block',
            fence('{"changes":[{"action":"delete","msg_index":3}]}'),
            fence('{"changes":[{"action":"delete","msg_index":3},]}'),
            fence('{"changes":[]}'),
            fence('[{"action":"delete","msg_index":3}]'),
            '```chat-changes\n{"changes":[{"action":"unhide","msg_index":4}]}',
            CHAT_EDIT_FORMAT_BLOCK,
        ];
        for (const text of fixed) {
            expect(normalizeD27(parseChatChangesFromText(text))).toEqual(normalizeD27(fn(text)));
        }

        const rand = prng(0xbeef);
        let compared = 0;
        for (let i = 0; i < 200; i++) {
            const changes = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => makeChange(rand));
            const trailing = rand() < 0.3 ? ',' : '';
            const body = `{"changes":[${changes.map((c) => JSON.stringify(c)).join(',')}${trailing}]}`;
            const text = rand() < 0.5 ? fence(body) : `prose\n\`\`\`chat-changes\n${body}`;
            const expected = normalizeD27(fn(text));
            const actual = normalizeD27(parseChatChangesFromText(text));
            compared++;
            expect(actual).toEqual(expected);
        }
        expect(compared).toBe(200);
    });

    test('stripChatChangesBlock and reconstructChatChangesBlock agree', async () => {
        await load();
        const strip = original.stripChatChangesBlock as (text: string) => string;
        const rebuild = original.reconstructChatChangesBlock as (changes: unknown[]) => string;
        const texts = [
            'none',
            `a\n${fence('{"changes":[]}')}\nb`,
            'a\n```chat-changes\n{"changes":[',
            `${fence('{}')}${fence('{}')}`,
        ];
        for (const text of texts) expect(stripChatChangesBlock(text)).toBe(strip(text));

        const rand = prng(0xcafe);
        for (let i = 0; i < 50; i++) {
            const changes = Array.from({ length: Math.floor(rand() * 3) }, () => makeChange(rand));
            const cleaned = sanitizeChatChanges(JSON.parse(JSON.stringify(changes))) ?? [];
            expect(reconstructChatChangesBlock(cleaned)).toBe(rebuild(cleaned));
        }
    });

    test('buildChatEditAIInstructions agrees with buildChatEditInstructions', async () => {
        await load();
        const fn = original.buildChatEditAIInstructions as (settings: Record<string, unknown>) => string;
        expect(typeof fn).toBe('function');

        // The original derives its visible ids from the live ST context, which we cannot supply here, so both
        // sides are checked for 'none' (an empty context) and the name note, with an explicit depth of 0.
        for (const prompt of ['', 'Custom {{active_chat_ids}} {{chat_edit_format}}']) {
            (globalThis as unknown as Record<string, unknown>).SillyTavern = {
                getContext: () => ({ chat: [], chatMetadata: { name: 'Test Chat' } }),
            };
            (globalThis as unknown as Record<string, unknown>).window = {
                addEventListener: () => {},
                chat_file_name: 'Test Chat',
            };
            try {
                const expected = fn({ chatEditAIEnabled: true, chatEditPrompt: prompt, contextDepth: 0 });
                const actual = buildChatEditInstructions(
                    { ...DEFAULT_SETTINGS, chatEditPrompt: prompt } as EffectiveSettings,
                    [],
                    'Test Chat',
                );
                expect(actual).toBe(expected);
            } finally {
                delete (globalThis as unknown as Record<string, unknown>).SillyTavern;
                delete (globalThis as unknown as Record<string, unknown>).window;
            }
        }
    });
});
