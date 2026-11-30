import { describe, expect, test } from 'bun:test';
import {
    buildLorebookContext,
    buildLorebookInstructions,
    buildScanText,
    entryMatches,
    expandOutlets,
    keyMatches,
    outletName,
} from '../../src/shared/lorebook';
import { DEFAULT_LB_MANAGE_PROMPT, LB_FORMAT_BLOCK } from '../../src/shared/prompts';
import { DEFAULT_SETTINGS, effectiveSettings } from '../../src/shared/settings';
import type { ActiveEntry, CopilotMessage, LbBook, LbEntry, RoleplayMessage } from '../../src/shared/types';

function entry(over: Partial<LbEntry> = {}): LbEntry {
    return {
        id: 'e1',
        world_book_id: 'b1',
        key: [],
        keysecondary: [],
        content: 'content',
        comment: 'Entry',
        position: 0,
        order_value: 100,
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

function book(over: Partial<LbBook> = {}, entries: LbEntry[] = []): LbBook {
    return { id: 'b1', name: 'Book', source: 'character', entries, ...over };
}

function settings(over: Record<string, unknown> = {}) {
    return effectiveSettings({ ...DEFAULT_SETTINGS, ...over }, undefined);
}

function roleplay(over: Partial<RoleplayMessage> = {}): RoleplayMessage {
    return { index: 0, role: 'user', name: 'User', content: 'text', hidden: false, swipes: ['text'], swipeId: 0, ...over };
}

function copilot(over: Partial<CopilotMessage> = {}): CopilotMessage {
    return { id: 'm', role: 'assistant', content: 'reply', timestamp: 0, ...over };
}

const flags = (over: Partial<Pick<LbEntry, 'case_sensitive' | 'match_whole_words' | 'use_regex'>> = {}) => ({
    case_sensitive: false,
    match_whole_words: false,
    use_regex: false,
    ...over,
});

describe('keyMatches', () => {
    test('literal substring is case-insensitive by default', () => {
        expect(keyMatches('dragon', 'The DRAGON sleeps', flags())).toBe(true);
        expect(keyMatches('dragon', 'The wyrm sleeps', flags())).toBe(false);
    });

    test('case_sensitive honours case', () => {
        expect(keyMatches('Dragon', 'the dragon', flags({ case_sensitive: true }))).toBe(false);
        expect(keyMatches('Dragon', 'the Dragon', flags({ case_sensitive: true }))).toBe(true);
    });

    test('match_whole_words respects word boundaries', () => {
        expect(keyMatches('cat', 'the cat sat', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('cat', 'concatenate', flags({ match_whole_words: true }))).toBe(false);
        expect(keyMatches('cat', 'cat.', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('cat', '(cat)', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('cat', 'cat_1', flags({ match_whole_words: true }))).toBe(false);
        expect(keyMatches('cat', 'ünïcaté', flags({ match_whole_words: true }))).toBe(false);
        // A later occurrence after a non-match still counts.
        expect(keyMatches('cat', 'concatenate a cat', flags({ match_whole_words: true }))).toBe(true);
    });

    test('whole words are Unicode-aware', () => {
        expect(keyMatches('кот', 'мой кот спит', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('кот', 'котлета', flags({ match_whole_words: true }))).toBe(false);
        // Spaceless scripts (CJK, Thai…) have no word gaps, so their letters never block a whole-word match.
        expect(keyMatches('猫', '猫', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('猫', '猫咪', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('猫', '一只猫。', flags({ match_whole_words: true }))).toBe(true);
        expect(keyMatches('東京', '東京タワー', flags({ match_whole_words: true }))).toBe(true);
        // …but a Latin letter or digit next to it still does.
        expect(keyMatches('猫', 'a猫', flags({ match_whole_words: true }))).toBe(false);
    });

    test('use_regex compiles the key, honouring case_sensitive', () => {
        expect(keyMatches('drag(on|ons)', 'a dragon', flags({ use_regex: true }))).toBe(true);
        expect(keyMatches('DRAGON', 'a dragon', flags({ use_regex: true }))).toBe(true);
        expect(keyMatches('DRAGON', 'a dragon', flags({ use_regex: true, case_sensitive: true }))).toBe(false);
    });

    test('invalid use_regex falls back to the literal rule', () => {
        expect(keyMatches('dragon(', 'a dragon( here', flags({ use_regex: true }))).toBe(true);
    });

    test('/pattern/flags keys', () => {
        expect(keyMatches('/drag.n/i', 'A DRAGON', flags())).toBe(true);
        expect(keyMatches('/drag.n/', 'A DRAGON', flags())).toBe(false);
        expect(keyMatches('/(drag)(on)/', 'a dragon', flags())).toBe(true);
    });

    test('invalid /regex/ key falls back to literal (slashes included)', () => {
        expect(keyMatches('/dragon(/', 'text /dragon(/ text', flags())).toBe(true);
        expect(keyMatches('/dragon(/', 'a dragon', flags())).toBe(false);
    });

    test('empty key never matches', () => {
        expect(keyMatches('', 'anything', flags())).toBe(false);
    });
});

describe('entryMatches', () => {
    test('primary keys: any match', () => {
        const e = entry({ key: ['one', 'two'] });
        expect(entryMatches(e, 'a two b')).toBe(true);
        expect(entryMatches(e, 'nothing')).toBe(false);
    });

    test('disabled never matches, even constant', () => {
        expect(entryMatches(entry({ key: ['x'], disabled: true }), 'x')).toBe(false);
    });

    test('no keys or empty text matches nothing', () => {
        expect(entryMatches(entry({ key: [] }), 'x')).toBe(false);
        expect(entryMatches(entry({ key: ['x'] }), '')).toBe(false);
    });

    test('non-selective entries ignore secondary keys', () => {
        const e = entry({ key: ['x'], keysecondary: ['y'], selective: false });
        expect(entryMatches(e, 'x')).toBe(true);
        expect(entryMatches(e, 'x y')).toBe(true);
    });

    test('selective without secondary keys behaves like primary only', () => {
        const e = entry({ key: ['x'], keysecondary: [], selective: true });
        expect(entryMatches(e, 'x')).toBe(true);
    });

    test('selective_logic 0 = AND ANY', () => {
        const e = entry({ key: ['x'], keysecondary: ['a', 'b'], selective: true, selective_logic: 0 });
        expect(entryMatches(e, 'x a')).toBe(true);
        expect(entryMatches(e, 'x b')).toBe(true);
        expect(entryMatches(e, 'x c')).toBe(false);
        expect(entryMatches(e, 'x')).toBe(false);
    });

    test('selective_logic 1 = NOT ALL', () => {
        const e = entry({ key: ['x'], keysecondary: ['a', 'b'], selective: true, selective_logic: 1 });
        expect(entryMatches(e, 'x a')).toBe(true);
        expect(entryMatches(e, 'x a b')).toBe(false);
    });

    test('selective_logic 2 = NOT ANY', () => {
        const e = entry({ key: ['x'], keysecondary: ['a', 'b'], selective: true, selective_logic: 2 });
        expect(entryMatches(e, 'x c')).toBe(true);
        expect(entryMatches(e, 'x a')).toBe(false);
    });

    test('selective_logic 3 = AND ALL', () => {
        const e = entry({ key: ['x'], keysecondary: ['a', 'b'], selective: true, selective_logic: 3 });
        expect(entryMatches(e, 'x a b')).toBe(true);
        expect(entryMatches(e, 'x a')).toBe(false);
    });

    test('unknown selective_logic behaves like AND ANY', () => {
        const e = entry({ key: ['x'], keysecondary: ['a'], selective: true, selective_logic: 9 });
        expect(entryMatches(e, 'x a')).toBe(true);
        expect(entryMatches(e, 'x b')).toBe(false);
    });
});

describe('outletName', () => {
    test('automation_id wins, then extensions.outlet_name, then extensions.outlet', () => {
        expect(outletName(entry({ automation_id: 'a', extensions: { outlet_name: 'b', outlet: 'c' } }))).toBe('a');
        expect(outletName(entry({ automation_id: null, extensions: { outlet_name: 'b', outlet: 'c' } }))).toBe('b');
        expect(outletName(entry({ extensions: { outlet: 'c' } }))).toBe('c');
        expect(outletName(entry({ automation_id: '  a  ' }))).toBe('a');
    });

    test('position 7 falls back to group_name', () => {
        expect(outletName(entry({ position: 7, group_name: ' grp ' }))).toBe('grp');
        expect(outletName(entry({ position: 7 }))).toBe('');
    });

    test('non-strings are ignored', () => {
        expect(outletName(entry({ automation_id: null, extensions: { outlet_name: 5, outlet: null } }))).toBe('');
    });
});

describe('buildScanText', () => {
    test('user texts, then the others, then Copilot texts', () => {
        const roleplayMessages = [
            roleplay({ index: 0, role: 'user', content: 'u1' }),
            roleplay({ index: 1, role: 'assistant', content: 'a1' }),
            roleplay({ index: 2, role: 'user', content: 'u2' }),
            roleplay({ index: 3, role: 'assistant', content: 'a2' }),
        ];
        expect(buildScanText(roleplayMessages, [], 6)).toBe('u1\nu2\na1\na2');
    });

    test('empty side is dropped from the join', () => {
        expect(buildScanText([roleplay({ role: 'user', content: 'u' })], [], 6)).toBe('u\n');
        expect(buildScanText([roleplay({ role: 'assistant', content: 'a' })], [], 6)).toBe('\na');
    });

    test('Copilot texts exclude role system and honour the depth', () => {
        const copilotMessages = [
            copilot({ id: '1', content: 'c1' }),
            copilot({ id: '2', role: 'system', content: 'sys' }),
            copilot({ id: '3', content: 'c2' }),
            copilot({ id: '4', content: 'c3' }),
        ];
        expect(buildScanText([], copilotMessages, 2)).toBe('c2\nc3');
    });

    test('depth 0 means all messages', () => {
        const copilotMessages = [copilot({ id: '1', content: 'c1' }), copilot({ id: '2', content: 'c2' })];
        expect(buildScanText([], copilotMessages, 0)).toBe('c1\nc2');
    });

    test('empty inputs give an empty string', () => {
        expect(buildScanText([], [], 0)).toBe('');
    });
});

describe('buildLorebookContext', () => {
    test('exact block for a small fixture', () => {
        const e = entry({ id: 'e1', comment: 'Dragon', key: ['dragon', 'wyrm'], content: 'A dragon.' });
        const result = buildLorebookContext([book({ name: 'Lore' }, [e])], settings({ lorebookAutoKeyword: true }), 'the dragon');
        expect(result.block).toBe(
            '\n\n<lorebook_context>\n## Lore\n### Dragon (uid: e1) [keys: dragon, wyrm]\nA dragon.\n\n</lorebook_context>',
        );
        expect(result.omitted).toBe(0);
        expect(result.active).toEqual([
            { bookId: 'b1', bookName: 'Lore', entryId: 'e1', entryName: 'Dragon', outlet: false },
        ]);
    });

    test('an entry without comment uses Entry #<id> and no key list when keyless', () => {
        const e = entry({ id: 'e9', comment: '', key: [], constant: true });
        const result = buildLorebookContext([book({}, [e])], settings(), '');
        expect(result.block).toBe('\n\n<lorebook_context>\n## Book\n### Entry #e9 (uid: e9)\ncontent\n\n</lorebook_context>');
        expect(result.active[0].entryName).toBe('#e9');
    });

    test('only the first 5 keys are shown', () => {
        const e = entry({ key: ['a', 'b', 'c', 'd', 'e', 'f'], constant: true });
        expect(buildLorebookContext([book({}, [e])], settings(), '').block).toContain('### Entry (uid: e1) [keys: a, b, c, d, e]\n');
    });

    test('empty content is skipped', () => {
        const e = entry({ constant: true, content: '' });
        const result = buildLorebookContext([book({}, [e])], settings(), '');
        expect(result.block).toBe('');
        expect(result.active).toEqual([]);
    });

    test('nothing included gives an empty block', () => {
        const e = entry({ key: ['nomatch'] });
        expect(buildLorebookContext([book({}, [e])], settings(), 'nothing here')).toEqual({ block: '', active: [], omitted: 0 });
        expect(buildLorebookContext([], settings(), '')).toEqual({ block: '', active: [], omitted: 0 });
    });

    test('constant entries are included unless disabled', () => {
        const on = entry({ id: 'c', constant: true });
        const off = entry({ id: 'd', constant: true, disabled: true });
        const result = buildLorebookContext([book({}, [on, off])], settings(), '');
        expect(result.active.map((a) => a.entryId)).toEqual(['c']);
    });

    test('keyword inclusion needs lorebookAutoKeyword and a non-empty scan text', () => {
        const e = entry({ key: ['dragon'] });
        expect(buildLorebookContext([book({}, [e])], settings(), 'a dragon').active).toHaveLength(1);
        expect(buildLorebookContext([book({}, [e])], settings({ lorebookAutoKeyword: false }), 'a dragon').active).toHaveLength(0);
        expect(buildLorebookContext([book({}, [e])], settings(), '').active).toHaveLength(0);
    });

    test('override true forces in, including disabled entries', () => {
        const e = entry({ id: 'x', disabled: true, key: [] });
        const result = buildLorebookContext([book({}, [e])], settings({ lorebookEntryOverrides: { x: true } }), '');
        expect(result.active.map((a) => a.entryId)).toEqual(['x']);
    });

    test('override false beats constant, selected book and keyword', () => {
        const e = entry({ id: 'x', constant: true, key: ['dragon'] });
        const over = settings({
            lorebookEntryOverrides: { x: false },
            lorebookSelectedBooks: ['b1'],
            lorebookAutoKeyword: true,
        });
        expect(buildLorebookContext([book({}, [e])], over, 'a dragon')).toEqual({ block: '', active: [], omitted: 0 });
    });

    test('a selected book includes disabled entries', () => {
        const e = entry({ id: 'x', disabled: true, key: [] });
        const result = buildLorebookContext([book({}, [e])], settings({ lorebookSelectedBooks: ['b1'] }), '');
        expect(result.active.map((a) => a.entryId)).toEqual(['x']);
    });

    test('selected books are matched by id, not name', () => {
        const e = entry({ key: [] });
        expect(buildLorebookContext([book({ id: 'other' }, [e])], settings({ lorebookSelectedBooks: ['other'] }), '').active).toHaveLength(1);
        expect(buildLorebookContext([book({ id: 'other' }, [e])], settings({ lorebookSelectedBooks: ['b1'] }), '').active).toHaveLength(0);
    });

    test('entry order uses extensions.displayIndex when numeric, else order_value', () => {
        const a = entry({ id: 'a', order_value: 10, extensions: { displayIndex: 3 } });
        const b = entry({ id: 'b', order_value: 1, extensions: {} });
        const c = entry({ id: 'c', order_value: 2, extensions: { displayIndex: 'x' } });
        const result = buildLorebookContext([book({}, [a, b, c])], settings({ lorebookSelectedBooks: ['b1'] }), '');
        // b order_value 1, c order_value 2, a displayIndex 3
        expect(result.active.map((x) => x.entryId)).toEqual(['b', 'c', 'a']);
    });

    test('ties keep the stored order (stable)', () => {
        const a = entry({ id: 'a', order_value: 5 });
        const b = entry({ id: 'b', order_value: 5 });
        const result = buildLorebookContext([book({}, [a, b])], settings({ lorebookSelectedBooks: ['b1'] }), '');
        expect(result.active.map((x) => x.entryId)).toEqual(['a', 'b']);
    });

    test('books are emitted in the given order', () => {
        const one = book({ id: 'b1', name: 'One' }, [entry({ id: 'x', constant: true })]);
        const two = book({ id: 'b2', name: 'Two' }, [entry({ id: 'y', constant: true })]);
        const result = buildLorebookContext([two, one], settings(), '');
        expect(result.block.indexOf('## Two')).toBeLessThan(result.block.indexOf('## One'));
        expect(result.active.map((a) => a.bookName)).toEqual(['Two', 'One']);
    });

    test('cap: priority forced on, constant, keyword, selected; omitted line and count', () => {
        const forced = entry({ id: 'forced' });
        const constant = entry({ id: 'constant', constant: true });
        const keyword = entry({ id: 'keyword', key: ['dragon'] });
        const selected = entry({ id: 'selected', key: ['notthere'] });
        const entries = [selected, keyword, constant, forced];
        const over = settings({
            lorebookMaxEntries: 3,
            lorebookEntryOverrides: { forced: true },
            lorebookSelectedBooks: ['b1'],
            lorebookAutoKeyword: true,
        });
        const result = buildLorebookContext([book({}, entries)], over, 'a dragon');
        expect(result.omitted).toBe(1);
        expect(result.active.map((a) => a.entryId)).toEqual(['keyword', 'constant', 'forced']);
        expect(result.block.endsWith("(1 more lorebook entries left out: Copilot's entry limit is 3)\n</lorebook_context>")).toBe(true);
    });

    test('cap ties go by book order then entry order; kept entries keep normal order', () => {
        const a = entry({ id: 'a', constant: true, order_value: 10 });
        const b = entry({ id: 'b', constant: true, order_value: 20 });
        const c = entry({ id: 'c', constant: true, order_value: 5 });
        const other = book({ id: 'b2', name: 'Other' }, [entry({ id: 'd', constant: true })]);
        const result = buildLorebookContext([book({}, [b, a, c]), other], settings({ lorebookMaxEntries: 2 }), '');
        expect(result.omitted).toBe(2);
        // c (order 5) and a (order 10) are kept; emitted in entry order: c, a
        expect(result.active.map((x) => x.entryId)).toEqual(['c', 'a']);
    });

    test('cap 0 means no limit', () => {
        const entries = Array.from({ length: 5 }, (_, i) => entry({ id: `e${i}`, constant: true }));
        const result = buildLorebookContext([book({}, entries)], settings({ lorebookMaxEntries: 0 }), '');
        expect(result.omitted).toBe(0);
        expect(result.active).toHaveLength(5);
        expect(result.block).not.toContain('left out');
    });

    test('a selected book including a disabled outlet entry emits nothing for it', () => {
        const e = entry({ id: 'o', position: 7, group_name: 'grp', disabled: true });
        const result = buildLorebookContext([book({}, [e])], settings({ lorebookSelectedBooks: ['b1'] }), '');
        expect(result).toEqual({ block: '', active: [], omitted: 0 });
    });

    test('outlet section format and active flags', () => {
        const outlet = entry({ id: 'o1', comment: 'Out', position: 7, group_name: 'grp', content: 'Outlet body.', constant: true });
        const normal = entry({ id: 'n1', comment: 'Norm', constant: true });
        const result = buildLorebookContext([book({ name: 'Lore' }, [normal, outlet])], settings(), '');
        expect(result.block).toBe(
            '\n\n<lorebook_context>\n## Lore\n### Norm (uid: n1)\ncontent\n\n' +
                '## Outlet Entries (injected only where an outlet::<name> macro is manually placed elsewhere, not directly)\n' +
                '### Out (uid: o1, book: "Lore") [outlet name: grp]\nOutlet body.\n\n' +
                '</lorebook_context>',
        );
        expect(result.active).toEqual([
            { bookId: 'b1', bookName: 'Lore', entryId: 'n1', entryName: 'Norm', outlet: false },
            { bookId: 'b1', bookName: 'Lore', entryId: 'o1', entryName: 'Out', outlet: true },
        ]);
    });

    test('an outlet via automation_id is detected even without position 7', () => {
        const e = entry({ id: 'o', automation_id: 'outlet_x', content: 'x', constant: true });
        const result = buildLorebookContext([book({}, [e])], settings({ lorebookEntryOverrides: { o: true } }), '');
        expect(result.block).toContain('[outlet name: outlet_x]');
        expect(result.active[0].outlet).toBe(true);
    });

    test('outlet entries count towards the limit', () => {
        const normal = entry({ id: 'n', constant: true });
        const outlet = entry({ id: 'o', comment: 'Out', position: 7, group_name: 'g' });
        const result = buildLorebookContext([book({}, [normal, outlet])], settings({ lorebookMaxEntries: 1, lorebookSelectedBooks: ['b1'] }), '');
        expect(result.omitted).toBe(1);
        expect(result.active.map((a) => a.entryId)).toEqual(['n']);
    });

    test('an empty book id in selected does not include disabled entries', () => {
        const e = entry({ id: 'x', disabled: true, key: [] });
        expect(buildLorebookContext([book({}, [e])], settings({ lorebookSelectedBooks: [] }), '').active).toEqual([]);
    });
});

describe('buildLorebookInstructions', () => {
    const active: ActiveEntry[] = [
        { bookId: 'b1', bookName: 'Lore', entryId: 'e1', entryName: 'E1', outlet: false },
        { bookId: 'b1', bookName: 'Lore', entryId: 'e2', entryName: 'E2', outlet: false },
        { bookId: 'b2', bookName: 'World', entryId: 'e3', entryName: 'E3', outlet: true },
    ];

    test('empty when the feature is off', () => {
        expect(buildLorebookInstructions(settings({ lorebookAIManageEnabled: false }), active)).toBe('');
    });

    test('unique book names, wrapped', () => {
        const out = buildLorebookInstructions(settings(), active);
        expect(out.startsWith('<lorebook_management>\n')).toBe(true);
        expect(out.endsWith('\n</lorebook_management>')).toBe(true);
        expect(out).toContain('"Lore", "World"');
    });

    test('None when there are no active entries', () => {
        expect(buildLorebookInstructions(settings(), [])).toContain('Active lorebooks (use sctrict-strict match): None');
        expect(buildLorebookInstructions(settings({ lorebookManagePrompt: 'Books: {{active_lorebooks}}' }), [])).toContain('Books: None');
    });

    test('the default prompt already has the placeholder', () => {
        const out = buildLorebookInstructions(settings(), active);
        expect(out).not.toContain('Active lorebooks: "Lore", "World"\n\n');
        expect(out).toContain('{{lorebook_output}}'.length ? LB_FORMAT_BLOCK : '');
        expect(out).toContain(DEFAULT_LB_MANAGE_PROMPT.split('{{active_lorebooks}}')[0].slice(0, 40));
    });

    test('placeholder is inserted before the "Format requirment:" anchor', () => {
        const out = buildLorebookInstructions(
            settings({ lorebookManagePrompt: 'Intro.\nFormat requirment:\nDo it.' }),
            active,
        );
        expect(out).toContain('Intro.\nActive lorebooks: "Lore", "World"\n\nFormat requirment:\nDo it.');
    });

    test('placeholder is prepended when there is no anchor', () => {
        const out = buildLorebookInstructions(settings({ lorebookManagePrompt: 'Just rules.' }), active);
        expect(out).toContain('Active lorebooks: "Lore", "World"\n\nJust rules.');
    });

    test('only the first placeholder occurrence is replaced', () => {
        const out = buildLorebookInstructions(
            settings({ lorebookManagePrompt: 'A {{active_lorebooks}} B {{active_lorebooks}} C' }),
            active,
        );
        expect(out).toContain('A "Lore", "World" B {{active_lorebooks}} C');
    });

    test('{{lorebook_output}} becomes the format block', () => {
        const out = buildLorebookInstructions(settings({ lorebookManagePrompt: 'Here: {{lorebook_output}}' }), active);
        expect(out).toContain(`Here: ${LB_FORMAT_BLOCK}`);
    });
});

describe('expandOutlets', () => {
    const outletEntry = (over: Partial<LbEntry> = {}) =>
        entry({ id: 'o', comment: 'Out', position: 7, group_name: 'greeting', content: 'Hello there', ...over });

    test('text without the macro is returned unchanged', () => {
        expect(expandOutlets('plain text', [])).toBe('plain text');
    });

    test('replaces the macro with the outlet content', () => {
        expect(expandOutlets('A {{outlet::greeting}} B', [book({}, [outletEntry()])])).toBe('A Hello there B');
    });

    test('names are trimmed for matching but the literal macro is replaced', () => {
        expect(expandOutlets('{{outlet:: greeting }}', [book({}, [outletEntry()])])).toBe('Hello there');
    });

    test('matching is case-sensitive', () => {
        expect(expandOutlets('{{outlet::Greeting}}', [book({}, [outletEntry({ group_name: 'greeting' })])])).toBe('');
    });

    test('disabled entries are skipped', () => {
        expect(expandOutlets('{{outlet::greeting}}', [book({}, [outletEntry({ disabled: true })])])).toBe('');
    });

    test('multiple matching entries are joined with a newline', () => {
        const second = outletEntry({ id: 'o2', content: 'Second' });
        expect(expandOutlets('{{outlet::greeting}}', [book({}, [outletEntry(), second])])).toBe('Hello there\nSecond');
    });

    test('content is not macro-expanded', () => {
        const e = outletEntry({ content: '{{user}} waves' });
        expect(expandOutlets('{{outlet::greeting}}', [book({}, [e])])).toBe('{{user}} waves');
    });

    test('recursive expansion up to depth 3', () => {
        const inner = outletEntry({ id: 'i', group_name: 'inner', content: 'INNER' });
        const middle = outletEntry({ id: 'm', group_name: 'middle', content: 'M {{outlet::inner}}' });
        const outer = outletEntry({ id: 'x', group_name: 'outer', content: 'O {{outlet::middle}}' });
        const books = [book({}, [inner, middle, outer])];
        expect(expandOutlets('{{outlet::outer}}', books)).toBe('O M INNER');
    });

    test('the depth limit stops after four passes', () => {
        // Each level expands one more macro; level 5 stays literal.
        const entries: LbEntry[] = [];
        for (let i = 1; i <= 6; i++) {
            entries.push(entry({ id: `l${i}`, position: 7, group_name: `l${i}`, content: i === 6 ? 'END' : `{{outlet::l${i + 1}}}` }));
        }
        const result = expandOutlets('{{outlet::l1}}', [book({}, entries)]);
        expect(result).toBe('{{outlet::l5}}');
    });

    test('no matching outlet replaces the macro with nothing', () => {
        expect(expandOutlets('[{{outlet::missing}}]', [book({}, [])])).toBe('[]');
    });
});
