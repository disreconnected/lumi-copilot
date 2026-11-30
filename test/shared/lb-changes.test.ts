import { describe, expect, test } from 'bun:test';
import {
    buildHistoryContext,
    formatHistoryLine,
    guessHistoryCategory,
    parseLBChangesFromText,
    previewChangeContent,
    reconstructLBChangesBlock,
    repairJSON,
    sanitizeLBChanges,
    stripLBChangesBlock,
} from '../../src/shared/lb-changes';
import type { LbChange } from '../../src/shared/lb-changes';

const fence = (body: string): string => '```lorebook-changes\n' + body + '\n```';

describe('repairJSON', () => {
    test('removes trailing commas', () => {
        expect(repairJSON('{"a": 1,}')).toBe('{"a": 1}');
        expect(repairJSON('[1, 2,]')).toBe('[1, 2]');
    });

    test('the string-literal pass is a no-op, as in the original', () => {
        expect(repairJSON('{"a":"he said "hi" ok"}')).toBe('{"a":"he said "hi" ok"}');
    });

    test('closes unclosed brackets in stack order', () => {
        expect(repairJSON('{"changes":[{"action":"add","name":"A",},{"action":"delete","uid":1}')).toBe(
            '{"changes":[{"action":"add","name":"A"},{"action":"delete","uid":1}]}',
        );
    });

    test('leaves balanced input alone', () => {
        expect(repairJSON('{"a":[1,2]}')).toBe('{"a":[1,2]}');
    });
});

describe('parseLBChangesFromText', () => {
    test('parses a strict closed block', () => {
        const text = `Some prose.\n${fence('{"changes":[{"action":"add","worldName":"Book","name":"A","content":"x"}]}')}\ntail`;
        const changes = parseLBChangesFromText(text);
        expect(changes).toHaveLength(1);
        expect(changes?.[0]).toEqual({ action: 'add', worldName: 'Book', name: 'A', content: 'x', triggers: null });
    });

    test('parses an unterminated block', () => {
        const text = 'text\n```lorebook-changes\n{"changes":[{"action":"delete","worldName":"B","uid":"u1"}]}';
        const changes = parseLBChangesFromText(text);
        expect(changes?.[0].action).toBe('delete');
        expect(changes?.[0].uid).toBe('u1');
    });

    test('repairs a trailing comma before closing', () => {
        const text = fence('{"changes":[{"action":"add","worldName":"B","name":"A",},]}');
        expect(parseLBChangesFromText(text)).toHaveLength(1);
    });

    test('rejects a top-level array', () => {
        expect(parseLBChangesFromText(fence('[{"action":"add","name":"A"}]'))).toBeNull();
    });

    test('rejects a block with no valid changes', () => {
        expect(parseLBChangesFromText(fence('{"changes":[{"action":"explode","name":"A"}]}'))).toBeNull();
        expect(parseLBChangesFromText(fence('{"changes":[]}'))).toBeNull();
        expect(parseLBChangesFromText(fence('{"changes":"nope"}'))).toBeNull();
    });

    test('returns null without a block or with an empty block', () => {
        expect(parseLBChangesFromText('no block here')).toBeNull();
        expect(parseLBChangesFromText(fence('   '))).toBeNull();
    });

    test('drops an invalid action but keeps the rest', () => {
        const text = fence(
            '{"changes":[{"action":"explode","name":"A"},{"action":"edit","worldName":"B","name":"C"}]}',
        );
        const changes = parseLBChangesFromText(text);
        expect(changes).toHaveLength(1);
        expect(changes?.[0].name).toBe('C');
    });

    test('the first block only is parsed', () => {
        const text = `${fence('{"changes":[{"action":"add","name":"A"}]}')} then ${fence('{"changes":[{"action":"add","name":"B"}]}')}`;
        expect(parseLBChangesFromText(text)?.[0].name).toBe('A');
    });
});

describe('triggers coercion', () => {
    const one = (triggers: unknown): LbChange[] | null =>
        sanitizeLBChanges([{ action: 'edit', worldName: 'B', name: 'A', triggers }]);

    test("'keep', 'original', null and undefined mean keep", () => {
        expect(one('keep')?.[0].triggers).toBeNull();
        expect(one('original')?.[0].triggers).toBeNull();
        expect(one(null)?.[0].triggers).toBeNull();
        expect(one(undefined)?.[0].triggers).toBeNull();
    });

    test('a comma string is split and trimmed', () => {
        expect(one(' one , two,, three ')?.[0].triggers).toEqual(['one', 'two', 'three']);
    });

    test('an empty array is kept as an empty array', () => {
        expect(one([])?.[0].triggers).toEqual([]);
    });

    test('a number is stringified before splitting', () => {
        expect(one(42)?.[0].triggers).toEqual(['42']);
    });
});

describe('sanitizeLBChanges', () => {
    test('coerces a numeric uid to a string', () => {
        expect(sanitizeLBChanges([{ action: 'delete', uid: 7 }])?.[0].uid).toBe('7');
    });

    test('keeps a string uid', () => {
        expect(sanitizeLBChanges([{ action: 'delete', uid: 'abc' }])?.[0].uid).toBe('abc');
    });

    test('needs an action, a target and a known action', () => {
        expect(sanitizeLBChanges([{ name: 'A' }])).toBeNull();
        expect(sanitizeLBChanges([{ action: 'add' }])).toBeNull();
        expect(sanitizeLBChanges([{ action: 'move', uid: '1' }])).toBeNull();
        expect(sanitizeLBChanges([{ action: 'add', uid: 1 }])).toHaveLength(1);
        expect(sanitizeLBChanges([{ action: 'add', worldName: 'B' }])).toHaveLength(1);
    });

    test('rejects a non-array', () => {
        expect(sanitizeLBChanges({ changes: [] })).toBeNull();
        expect(sanitizeLBChanges(null)).toBeNull();
        expect(sanitizeLBChanges('x')).toBeNull();
    });

    test('coerces constant with !!', () => {
        expect(sanitizeLBChanges([{ action: 'add', name: 'A', constant: 1 }])?.[0].constant).toBe(true);
        expect(sanitizeLBChanges([{ action: 'add', name: 'A', constant: 0 }])?.[0].constant).toBe(false);
        expect(sanitizeLBChanges([{ action: 'add', name: 'A' }])?.[0].constant).toBeUndefined();
    });

    test('patch items: anchor becomes search, replace defaults to empty', () => {
        const patches = sanitizeLBChanges([
            { action: 'patch', name: 'A', patches: [{ anchor: 'x', replace: 'y' }, { search: 'p' }] },
        ])?.[0].patches;
        expect(patches).toEqual([
            { search: 'x', replace: 'y' },
            { search: 'p', replace: '' },
        ]);
    });

    test('patch items: a falsy search with a present anchor is kept', () => {
        const patches = sanitizeLBChanges([{ action: 'patch', name: 'A', patches: [{ search: '', anchor: 'a' }] }])?.[0]
            .patches;
        expect(patches).toEqual([{ search: 'a', replace: '' }]);
        const empty = sanitizeLBChanges([{ action: 'patch', name: 'A', patches: [{ search: '', anchor: '' }] }])?.[0]
            .patches;
        expect(empty).toEqual([{ search: '', replace: '' }]);
    });

    test('patch items: git-conflict strings are parsed, non-conflict strings dropped', () => {
        const text = '<<<<<<< SEARCH\nold text\n=======\nnew text\n>>>>>>> REPLACE';
        const patches = sanitizeLBChanges([
            { action: 'patch', name: 'A', patches: [text, 'not a patch'] },
        ])?.[0].patches;
        expect(patches).toEqual([{ search: 'old text', replace: 'new text' }]);
    });

    test('patch items: a null anchor is kept as an empty search, as in the original', () => {
        const patches = sanitizeLBChanges([{ action: 'patch', name: 'A', patches: [{ anchor: null }] }])?.[0].patches;
        expect(patches).toEqual([{ search: '', replace: '' }]);
    });

    test('patch items are object copies, not the input objects', () => {
        const input = [{ action: 'patch', name: 'A', patches: [{ anchor: 'x', replace: 'y' }] }];
        const out = sanitizeLBChanges(input)?.[0].patches;
        expect(out?.[0]).not.toBe(input[0].patches[0]);
    });

    test('does not mutate the input', () => {
        const input = [
            {
                action: 'patch',
                uid: 3,
                name: 'A',
                triggers: 'a, b',
                constant: 1,
                patches: [{ anchor: 'x', replace: 'y' }],
            },
        ];
        const before = JSON.stringify(input);
        const inputRefs = { change: input[0], patch: input[0].patches[0] };
        sanitizeLBChanges(input);
        expect(JSON.stringify(input)).toBe(before);
        expect(input[0].uid).toBe(3);
        expect(inputRefs.change).toBe(input[0]);
        expect(inputRefs.patch).toBe(input[0].patches[0]);
    });

    test('a change without patches has no patches key', () => {
        expect('patches' in (sanitizeLBChanges([{ action: 'edit', name: 'A' }])?.[0] ?? {})).toBe(false);
    });
});

describe('stripLBChangesBlock', () => {
    test('removes closed and unterminated blocks and trims', () => {
        expect(stripLBChangesBlock(`  before\n${fence('{}')}\nafter  `)).toBe('before\n\nafter');
        expect(stripLBChangesBlock('before\n```lorebook-changes\n{"changes":[]}')).toBe('before');
    });

    test('removes every closed block', () => {
        expect(stripLBChangesBlock(`${fence('{}')}\nmid\n${fence('{}')}`)).toBe('mid');
    });

    test('leaves text without a block alone', () => {
        expect(stripLBChangesBlock('  plain  ')).toBe('plain');
    });
});

describe('reconstructLBChangesBlock', () => {
    test('empty input gives an empty string', () => {
        expect(reconstructLBChangesBlock([])).toBe('');
    });

    test('matches the original format exactly', () => {
        const change: LbChange = { action: 'add', worldName: 'B', name: 'A', content: 'x' };
        expect(reconstructLBChangesBlock([change])).toBe(
            '```lorebook-changes\n{"changes": ' + JSON.stringify([change], null, 2) + '}\n```',
        );
    });

    test('round-trips through the parser', () => {
        const changes: LbChange[] = [
            { action: 'add', worldName: 'B', name: 'A', content: 'line1\nline2', triggers: ['k'] },
            { action: 'patch', uid: 'u1', patches: [{ search: 'a', replace: 'b' }], triggers: null },
        ];
        const parsed = parseLBChangesFromText(reconstructLBChangesBlock(changes));
        expect(parsed).toEqual([
            { action: 'add', worldName: 'B', name: 'A', content: 'line1\nline2', triggers: ['k'] },
            { action: 'patch', uid: 'u1', patches: [{ search: 'a', replace: 'b' }], triggers: null },
        ]);
    });
});

describe('formatHistoryLine', () => {
    test('accepted add', () => {
        expect(formatHistoryLine({ action: 'add', name: 'A', worldName: 'Book' }, 'Accepted')).toBe(
            '✓ **ACCEPTED**: ✚ ADD "A" in `Book`',
        );
    });

    test('rejected patch', () => {
        expect(formatHistoryLine({ action: 'patch', name: 'A', worldName: 'Book' }, 'Rejected')).toBe(
            '✕ **REJECTED**: ✂ PATCH "A" in `Book`',
        );
    });

    test('dismissed uses the muted icon and the parenthesised status', () => {
        expect(formatHistoryLine({ action: 'delete', name: 'A', worldName: 'Book' }, 'Dismissed')).toBe(
            '· **DISMISSED (ignored)**: ✕ DELETE "A" in `Book`',
        );
    });

    test('prepend and append have no icon', () => {
        expect(formatHistoryLine({ action: 'prepend', name: 'A', worldName: 'B' }, 'Accepted')).toBe(
            '✓ **ACCEPTED**: · PREPEND "A" in `B`',
        );
        expect(formatHistoryLine({ action: 'append', name: 'A', worldName: 'B' }, 'Accepted')).toBe(
            '✓ **ACCEPTED**: · APPEND "A" in `B`',
        );
    });

    test('name prefers name, then originalName, then the uid', () => {
        expect(formatHistoryLine({ action: 'edit', name: 'N', originalName: 'O', worldName: 'B' }, 'Accepted')).toContain(
            '"N"',
        );
        expect(formatHistoryLine({ action: 'edit', originalName: 'O', worldName: 'B' }, 'Accepted')).toContain('"O"');
        expect(formatHistoryLine({ action: 'edit', uid: 'u9', worldName: 'B' }, 'Accepted')).toContain('"Entry #u9"');
        expect(formatHistoryLine({ action: 'edit', worldName: 'B' }, 'Accepted')).toContain('"Entry #?"');
    });

    test('the book name is bookName, then worldName, then ?', () => {
        expect(formatHistoryLine({ action: 'edit', name: 'A', worldName: 'W' }, 'Accepted', 'Book')).toContain('`Book`');
        expect(formatHistoryLine({ action: 'edit', name: 'A', worldName: 'W' }, 'Accepted')).toContain('`W`');
        expect(formatHistoryLine({ action: 'edit', name: 'A' }, 'Accepted')).toContain('`?`');
    });

    test('no HTML escaping', () => {
        expect(formatHistoryLine({ action: 'add', name: '<b>A&B</b>', worldName: 'C>' }, 'Accepted')).toBe(
            '✓ **ACCEPTED**: ✚ ADD "<b>A&B</b>" in `C>`',
        );
    });
});

describe('guessHistoryCategory', () => {
    test('character edit and creation lines', () => {
        expect(guessHistoryCategory('✓ **ACCEPTED**: `Description` — replace (1 patch) for Mira')).toBe('character_card_changes');
        expect(guessHistoryCategory('· **DISMISSED (ignored)**: `Alternate Greetings` — append #2 for Mira')).toBe('character_card_changes');
        expect(guessHistoryCategory('✕ **REJECTED**: Character Creation Proposal for "Bo"')).toBe('character_card_changes');
    });

    test('chat edit lines', () => {
        expect(guessHistoryCategory('✓ **ACCEPTED**: `delete` on message `#4`')).toBe('chat_messages_edits');
        expect(guessHistoryCategory('✓ **ACCEPTED**: `hide` on message [2–5] (3 affected)')).toBe('chat_messages_edits');
    });

    test('anything else is a lorebook change, even with character words in it', () => {
        expect(guessHistoryCategory('✓ **ACCEPTED**: ✚ ADD "A" in `B`')).toBe('lorebook_changes');
        expect(guessHistoryCategory('✓ **ACCEPTED**: ✎ EDIT "Character Description" in `Book`')).toBe('lorebook_changes');
        expect(guessHistoryCategory('✓ **ACCEPTED**: ✎ EDIT "a message" in `Book`')).toBe('lorebook_changes');
        expect(guessHistoryCategory('')).toBe('lorebook_changes');
    });
});

describe('buildHistoryContext', () => {
    test('matches the original output exactly', () => {
        const line = formatHistoryLine({ action: 'add', name: 'A', worldName: 'Book' }, 'Accepted');
        const expected =
            '{"type":"system_notification","category":"lorebook_changes","entries":[{"status":"ACCEPTED","detail":"✚ ADD \\"A\\" in Book"}]}' +
            '\n\n[System Note: `lorebook_changes` block deleted to save tokens. DO NOT regenerate it. Proceed with user\'s next request.]';
        expect(buildHistoryContext([line], 'lorebook_changes')).toBe(expected);
    });

    test('parses every status, and unknown lines fall back to the whole line', () => {
        const lines = [
            '✓ **ACCEPTED**: ✚ ADD "A" in `B`',
            '✕ **REJECTED**: ✂ PATCH "C" in `D`',
            '· **DISMISSED (ignored)**: ✕ DELETE "E" in `F`',
            'no marker here',
        ];
        const parsed = JSON.parse(buildHistoryContext(lines, 'lorebook_changes').split('\n\n')[0]) as {
            entries: { status: string; detail: string }[];
        };
        expect(parsed.entries).toEqual([
            { status: 'ACCEPTED', detail: '✚ ADD "A" in B' },
            { status: 'REJECTED', detail: '✂ PATCH "C" in D' },
            { status: 'DISMISSED (ignored)', detail: '✕ DELETE "E" in F' },
            { status: 'UNKNOWN', detail: 'no marker here' },
        ]);
    });

    test('the character name is included when given', () => {
        const out = buildHistoryContext(['✓ **ACCEPTED**: x'], 'character_card_changes', 'Mira');
        const obj = JSON.parse(out.split('\n\n')[0]) as Record<string, unknown>;
        expect(obj.character).toBe('Mira');
        expect(obj.category).toBe('character_card_changes');
    });

    test('without a character name the key is absent', () => {
        const obj = JSON.parse(buildHistoryContext([], 'lorebook_changes').split('\n\n')[0]) as Record<string, unknown>;
        expect('character' in obj).toBe(false);
        expect(obj.entries).toEqual([]);
    });
});

describe('previewChangeContent', () => {
    const original = 'The quick brown fox.';

    test('edit uses the content, or an empty string', () => {
        expect(previewChangeContent({ action: 'edit', content: 'New.' }, original)).toBe('New.');
        expect(previewChangeContent({ action: 'edit' }, original)).toBe('');
    });

    test('add uses the content, or an empty string', () => {
        expect(previewChangeContent({ action: 'add', content: 'New.' }, original)).toBe('New.');
        expect(previewChangeContent({ action: 'add' }, original)).toBe('');
    });

    test('delete is empty', () => {
        expect(previewChangeContent({ action: 'delete', content: 'ignored' }, original)).toBe('');
    });

    test('prepend and append concatenate with no separator', () => {
        expect(previewChangeContent({ action: 'prepend', content: 'Head. ' }, original)).toBe('Head. The quick brown fox.');
        expect(previewChangeContent({ action: 'append', content: ' Tail.' }, original)).toBe('The quick brown fox. Tail.');
    });

    test('patch applies patches in order and ignores unmatched ones', () => {
        const change: LbChange = {
            action: 'patch',
            patches: [
                { search: 'quick', replace: 'slow' },
                { search: 'zzz not here', replace: 'x' },
                { search: 'slow brown', replace: 'fast red' },
            ],
        };
        expect(previewChangeContent(change, original)).toBe('The fast red fox.');
    });

    test('patch without patches keeps the original', () => {
        expect(previewChangeContent({ action: 'patch' }, original)).toBe(original);
    });
});
