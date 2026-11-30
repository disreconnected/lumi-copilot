import { existsSync } from 'node:fs';
import { describe, expect, mock, test } from 'bun:test';
import {
    applyCharChange,
    buildCharEditInstructions,
    currentCharValue,
    fieldLabel,
    formatCharCreationHistoryLine,
    formatCharHistoryLine,
    groupChangesByCharacter,
    isKnownCharField,
    normalizeCharNamesInBlock,
    parseCharChangesFromText,
    parseCharCreationFromText,
    reconstructCharChangesBlock,
    repairCharChangesXML,
    resolveCharacterByName,
    sanitizeProposedTags,
    stripCharChangesBlock,
    stripCharCreationBlock,
} from '../../src/shared/char-changes';
import type { CharChange } from '../../src/shared/char-changes';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { CharValues } from '../../src/shared/types';

const fence = (body: string): string => '```character-changes\n' + body + '\n```';

const patch = (search: string, replace: string): string =>
    `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

describe('sanitizeProposedTags', () => {
    test('a JSON array is joined', () => {
        expect(sanitizeProposedTags('["a"," b ", ""]')).toBe('a, b');
    });

    test('a JSON string is unwrapped', () => {
        expect(sanitizeProposedTags('"Fantasy, Villain"')).toBe('Fantasy, Villain');
    });

    test('surrounding brackets are stripped', () => {
        expect(sanitizeProposedTags('[Fantasy, Villain]')).toBe('Fantasy, Villain');
    });

    test('quoted substrings win', () => {
        expect(sanitizeProposedTags(`ignore "a, b" and 'c'`)).toBe('a, b, c');
    });

    test('otherwise split on commas, strip brackets and quotes, drop empties', () => {
        expect(sanitizeProposedTags(' a, b ,, c ')).toBe('a, b, c');
        expect(sanitizeProposedTags(' [a, b] ')).toBe('a, b');
        // One quoted run is present, so only quoted runs are kept.
        expect(sanitizeProposedTags(' a, "b" ,c ')).toBe('b');
    });

    test('non-strings give an empty string', () => {
        expect(sanitizeProposedTags(null)).toBe('');
        expect(sanitizeProposedTags(42)).toBe('');
        expect(sanitizeProposedTags(['a'])).toBe('');
    });
});

describe('normalizeCharNamesInBlock', () => {
    const block = (inner: string): string => '```character-changes\n' + inner + '\n```';

    test('names become macros inside a changes block', () => {
        expect(normalizeCharNamesInBlock(block('<overwrite field="description">Mira met Sam.</overwrite>'), 'Mira', 'Sam')).toBe(
            block('<overwrite field="description">{{char}} met {{user}}.</overwrite>'),
        );
    });

    test('creation blocks get {{user}} only: {{char}} there would mean the new character', () => {
        const text = '```character-create\n{"description":"Bo, Mira\'s brother, knows Sam"}\n```';
        expect(normalizeCharNamesInBlock(text, 'Mira', 'Sam')).toBe('```character-create\n{"description":"Bo, Mira\'s brother, knows {{user}}"}\n```');
    });

    test('an unterminated block is normalized to the end of the text', () => {
        const text = 'prose\n```character-changes\n<overwrite field="description">Mira</overwrite>';
        expect(normalizeCharNamesInBlock(text, 'Mira', null)).toBe(
            'prose\n```character-changes\n<overwrite field="description">{{char}}</overwrite>',
        );
    });

    test('a field="name" value stays literal', () => {
        const names =
            '<overwrite field="name">Mira Smith</overwrite>\n<replace field="name">\n<<<<<<< SEARCH\nMira\n=======\nMira Sam\n>>>>>>> REPLACE\n</replace>\n';
        expect(normalizeCharNamesInBlock(block(names + '<append_text field="description">Mira</append_text>'), 'Mira', 'Sam')).toBe(
            block(names + '<append_text field="description">{{char}}</append_text>'),
        );
    });

    test('existing macros are kept, so repeated runs do not nest braces', () => {
        const once = normalizeCharNamesInBlock(block('Char meets User'), 'Char', 'User');
        expect(once).toBe(block('{{char}} meets {{user}}'));
        expect(normalizeCharNamesInBlock(once, 'Char', 'User')).toBe(once);
    });

    test('D23: a char="…" attribute value keeps the real name', () => {
        const inner = '<overwrite char="Mira" field="description">Mira smiles.</overwrite>';
        expect(normalizeCharNamesInBlock(block(inner), 'Mira', null)).toBe(
            block('<overwrite char="Mira" field="description">{{char}} smiles.</overwrite>'),
        );
    });

    test('D23: a user name inside a char attribute of another name is untouched', () => {
        const inner = '<append char="Mira and Sam" field="alternate_greetings">Sam waves.</append>';
        expect(normalizeCharNamesInBlock(block(inner), 'Mira', 'Sam')).toBe(
            block('<append char="Mira and Sam" field="alternate_greetings">{{user}} waves.</append>'),
        );
    });

    test('names of 2 characters or fewer are left alone', () => {
        expect(normalizeCharNamesInBlock(block('<overwrite field="x">Jo Al</overwrite>'), 'Jo', 'Al')).toBe(
            block('<overwrite field="x">Jo Al</overwrite>'),
        );
    });

    test('charName may be null (group chats)', () => {
        expect(normalizeCharNamesInBlock(block('Mira sees Sam'), null, 'Sam')).toBe(block('Mira sees {{user}}'));
    });

    test('whole words only, case-insensitive, outside blocks untouched', () => {
        expect(normalizeCharNamesInBlock('Mira outside\n```character-changes\nMira, mirage\n```', 'Mira', null)).toBe(
            'Mira outside\n```character-changes\n{{char}}, mirage\n```',
        );
        expect(normalizeCharNamesInBlock(block('MIRA MIRA'), 'Mira', null)).toBe(block('{{char}} {{char}}'));
    });

    test('regex characters in names are escaped', () => {
        expect(normalizeCharNamesInBlock(block('Dr. Who is here'), 'Dr. Who', null)).toBe(block('{{char}} is here'));
    });
});

describe('repairCharChangesXML', () => {
    test('balanced input is unchanged', () => {
        const xml = '<overwrite field="a">x</overwrite>';
        expect(repairCharChangesXML(xml)).toBe(xml);
    });

    test('an unclosed tag is closed at the end', () => {
        expect(repairCharChangesXML('<overwrite field="a">x')).toBe('<overwrite field="a">x</overwrite>');
    });

    test('an unclosed tag is closed before the next open of the same tag', () => {
        expect(repairCharChangesXML('<prepend field="a">x<prepend field="b">y</prepend>')).toBe(
            '<prepend field="a">x</prepend><prepend field="b">y</prepend>',
        );
    });

    test('a patch without a separator gets one and an end marker', () => {
        expect(repairCharChangesXML('<<<<<<< ANCHOR\nold text')).toBe(
            '<<<<<<< ANCHOR\nold text\n=======\n>>>>>>> REPLACE\n',
        );
    });

    test('a patch with a separator only gets the end marker', () => {
        expect(repairCharChangesXML('<<<<<<< SEARCH\nold\n=======\nnew')).toBe(
            '<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n',
        );
    });

    test('a complete patch is untouched', () => {
        const xml = patch('old', 'new');
        expect(repairCharChangesXML(xml)).toBe(xml);
    });

    test('an unclosed append_text is closed at the end, after the nested append', () => {
        expect(repairCharChangesXML('<append_text field="a">x<append field="b">y</append>')).toBe(
            '<append_text field="a">x<append field="b">y</append></append_text>',
        );
    });
});

describe('parseCharChangesFromText', () => {
    test('returns null without a block or for an empty one', () => {
        expect(parseCharChangesFromText('no block')).toBeNull();
        expect(parseCharChangesFromText(fence('  '))).toBeNull();
        expect(parseCharChangesFromText(fence('<overwrite>no field</overwrite>'))).toBeNull();
    });

    test('parses a parseable block, tag by tag', () => {
        const text = fence(
            [
                '<overwrite field="personality" char="Mira">bold</overwrite>',
                '<prepend field="first_mes" index="2">head</prepend>',
                '<append_text field="scenario">end</append_text>',
                '<append field="alternate_greetings">new greeting</append>',
            ].join('\n'),
        );
        expect(parseCharChangesFromText(text)).toEqual([
            { field: 'personality', action: 'overwrite', char: 'Mira', value: 'bold' },
            { field: 'alternate_greetings', action: 'append', char: null, value: 'new greeting' },
            { field: 'first_mes', action: 'prepend', char: null, value: 'head', index: 2 },
            { field: 'scenario', action: 'append_text', char: null, value: 'end' },
        ]);
    });

    test('values are trimmed', () => {
        expect(parseCharChangesFromText(fence('<overwrite field="description">\n  spaced  \n</overwrite>'))?.[0].value).toBe(
            'spaced',
        );
    });

    test('a marker-less replace becomes an overwrite, pushed first', () => {
        const text = fence(
            ['<replace field="description">plain</replace>', '<overwrite field="scenario">s</overwrite>'].join('\n'),
        );
        expect(parseCharChangesFromText(text)).toEqual([
            { field: 'description', action: 'overwrite', char: null, value: 'plain' },
            { field: 'scenario', action: 'overwrite', char: null, value: 's' },
        ]);
    });

    test('a marker-less replace keeps its index', () => {
        const text = fence('<replace field="alternate_greetings" index="3">whole greeting</replace>');
        expect(parseCharChangesFromText(text)).toEqual([
            { field: 'alternate_greetings', action: 'overwrite', char: null, value: 'whole greeting', index: 3 },
        ]);
    });

    test('patches are parsed and multiple replace tags for one key merge', () => {
        const text = fence(
            [
                `<replace char="Mira" field="description">${patch('one', '1')}</replace>`,
                `<replace char="Mira" field="description">${patch('two', '2')}</replace>`,
            ].join('\n'),
        );
        expect(parseCharChangesFromText(text)).toEqual([
            {
                field: 'description',
                action: 'replace',
                char: 'Mira',
                patches: [
                    { search: 'one', replace: '1' },
                    { search: 'two', replace: '2' },
                ],
            },
        ]);
    });

    test('replace tags with different index or char do not merge', () => {
        const text = fence(
            [
                `<replace field="alternate_greetings" index="1">${patch('a', 'b')}</replace>`,
                `<replace field="alternate_greetings" index="2">${patch('c', 'd')}</replace>`,
                `<replace field="description" char="Mira">${patch('e', 'f')}</replace>`,
                `<replace field="description" char="Tess">${patch('g', 'h')}</replace>`,
            ].join('\n'),
        );
        const changes = parseCharChangesFromText(text);
        expect(changes).toHaveLength(4);
        expect(changes?.[0].index).toBe(1);
        expect(changes?.[1].index).toBe(2);
        expect(changes?.[2].char).toBe('Mira');
        expect(changes?.[3].char).toBe('Tess');
    });

    test('patch sides are not trimmed, but tags are sanitized', () => {
        const text = fence(
            '<replace field="tags"><<<<<<< SEARCH\n old, tag \n=======\n["a","b"]\n>>>>>>> REPLACE</replace>',
        );
        expect(parseCharChangesFromText(text)?.[0].patches).toEqual([{ search: 'old, tag', replace: 'a, b' }]);
    });

    test('a search-only patch deletes the anchor', () => {
        const text = fence('<replace field="description"><<<<<<< ANCHOR\ndelete me\n=======</replace>');
        expect(parseCharChangesFromText(text)?.[0]).toEqual({
            field: 'description',
            action: 'replace',
            char: null,
            patches: [{ search: 'delete me', replace: '' }],
        });
    });

    test('the result order is: replace-overwrites, merged replaces, overwrites, appends, prepends, append_texts', () => {
        const text = fence(
            [
                '<replace field="description">plain</replace>',
                `<replace field="scenario">${patch('s', 'S')}</replace>`,
                '<overwrite field="personality">p</overwrite>',
                '<append field="alternate_greetings">g</append>',
                '<prepend field="first_mes">h</prepend>',
                '<append_text field="mes_example">e</append_text>',
            ].join('\n'),
        );
        expect(parseCharChangesFromText(text)?.map((c) => `${c.action}:${c.field}`)).toEqual([
            'overwrite:description',
            'replace:scenario',
            'overwrite:personality',
            'append:alternate_greetings',
            'prepend:first_mes',
            'append_text:mes_example',
        ]);
    });

    test('an unterminated block is parsed', () => {
        const text = 'prose\n```character-changes\n<overwrite field="description">partial';
        expect(parseCharChangesFromText(text)).toEqual([
            { field: 'description', action: 'overwrite', char: null, value: 'partial' },
        ]);
    });

    test('the first block only is parsed', () => {
        const text = `${fence('<overwrite field="description">first</overwrite>')}\n${fence('<overwrite field="description">second</overwrite>')}`;
        expect(parseCharChangesFromText(text)?.[0].value).toBe('first');
    });

    test('a truncated patch with a separator is repaired into a deleting patch', () => {
        const text = '```character-changes\n<replace field="description">\n<<<<<<< SEARCH\nold text\n=======\n</replace>';
        expect(parseCharChangesFromText(text)).toEqual([
            {
                field: 'description',
                action: 'replace',
                char: null,
                patches: [{ search: 'old text', replace: '' }],
            },
        ]);
    });

    test('D25: <append> adds a greeting, and is append_text on every other field', () => {
        const text = fence(
            [
                '<append field="alternate_greetings">greeting</append>',
                '<append field="description" char="Mira">tail</append>',
                '<append field="tags">a, b</append>',
            ].join('\n'),
        );
        expect(parseCharChangesFromText(text)).toEqual([
            { field: 'alternate_greetings', action: 'append', char: null, value: 'greeting' },
            { field: 'description', action: 'append_text', char: 'Mira', value: 'tail' },
            { field: 'tags', action: 'append_text', char: null, value: 'a, b' },
        ]);
    });

    test('a malformed block read as an overwrite becomes the Malformed patch block error', () => {
        // Spec §4.2.5: the repaired markers land after the inserted </replace>, so no complete patch forms and the
        // whole marker text becomes the change's value.
        const parsed = parseCharChangesFromText('```character-changes\n<replace field="description">\n<<<<<<< ANCHOR\nold');
        expect(parsed).toEqual([
            { field: 'description', action: 'overwrite', char: null, value: '<<<<<<< ANCHOR\nold' },
        ]);
        expect(applyCharChange('current', parsed![0])).toEqual({ value: 'current', error: 'Malformed patch block' });
    });
});

describe('stripCharChangesBlock', () => {
    test('removes closed and unterminated blocks and trims', () => {
        expect(stripCharChangesBlock(`  before\n${fence('<overwrite field="a">x</overwrite>')}\nafter  `)).toBe('before\n\nafter');
        expect(stripCharChangesBlock('before\n```character-changes\n<overwrite field="a">x</overwrite>')).toBe('before');
    });

    test('removes every closed block', () => {
        expect(stripCharChangesBlock(`${fence('')}\nmid\n${fence('')}`)).toBe('mid');
    });

    test('leaves other blocks and plain text alone', () => {
        expect(stripCharChangesBlock('  plain  ')).toBe('plain');
        expect(stripCharChangesBlock('```character-create\n{}\n```')).toBe('```character-create\n{}\n```');
    });
});

describe('reconstructCharChangesBlock', () => {
    test('empty input gives an empty string', () => {
        expect(reconstructCharChangesBlock([])).toBe('');
    });

    test('writes every action in the original format', () => {
        const changes: CharChange[] = [
            { field: 'description', action: 'replace', char: null, patches: [{ search: 'a', replace: 'b' }] },
            { field: 'scenario', action: 'overwrite', char: null, value: 'v', index: 2 },
            { field: 'alternate_greetings', action: 'append', char: null, value: 'g' },
            { field: 'first_mes', action: 'prepend', char: null, value: 'p', index: 1 },
            { field: 'mes_example', action: 'append_text', char: null, value: 'e' },
        ];
        expect(reconstructCharChangesBlock(changes)).toBe(
            '```character-changes\n' +
                '<replace field="description">\n' +
                '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n' +
                '</replace>\n' +
                '<overwrite field="scenario" index="2">v</overwrite>\n' +
                '<append field="alternate_greetings">g</append>\n' +
                '<prepend field="first_mes" index="1">p</prepend>\n' +
                '<append_text field="mes_example">e</append_text>\n' +
                '```',
        );
    });

    test('append carries no index, every other action keeps one', () => {
        const out = reconstructCharChangesBlock([
            { field: 'alternate_greetings', action: 'append', char: null, value: 'g', index: 4 },
            { field: 'scenario', action: 'overwrite', char: null, value: 'v', index: 4 },
        ]);
        expect(out).toContain('<append field="alternate_greetings">g</append>');
        expect(out).toContain('<overwrite field="scenario" index="4">v</overwrite>');
    });

    test('D23: char="<name>" is written when change.char is set, and round-trips through the parser', () => {
        const changes: CharChange[] = [
            { field: 'description', action: 'append_text', char: 'Mira', value: 'x' },
            { field: 'scenario', action: 'overwrite', char: 'Tess', value: 'y' },
            { field: 'first_mes', action: 'prepend', char: null, value: 'z' },
        ];
        const block = reconstructCharChangesBlock(changes);
        expect(block).toContain('<append_text field="description" char="Mira">x</append_text>');
        expect(block).toContain('<overwrite field="scenario" char="Tess">y</overwrite>');
        expect(block).toContain('<prepend field="first_mes">z</prepend>');
        const parsed = parseCharChangesFromText(block);
        // The parser groups by action, not by the order the block was written in.
        expect(parsed).toHaveLength(3);
        expect(parsed).toEqual(expect.arrayContaining(changes));
    });
});

describe('isKnownCharField and fieldLabel', () => {
    test('the D22 field set', () => {
        for (const field of [
            'name',
            'tags',
            'description',
            'personality',
            'scenario',
            'first_mes',
            'mes_example',
            'alternate_greetings',
            'system_prompt',
            'post_history_instructions',
            'creator_notes',
            'depth_prompt',
            'user_persona',
        ]) {
            expect(isKnownCharField(field)).toBe(true);
        }
    });

    test('dropped and invented fields are unknown', () => {
        expect(isKnownCharField('authors_note')).toBe(false);
        expect(isKnownCharField('evolutia_char:Mood')).toBe(false);
        expect(isKnownCharField('toString')).toBe(false);
        expect(isKnownCharField('')).toBe(false);
    });

    test('labels', () => {
        expect(fieldLabel('first_mes')).toBe('First Message');
        expect(fieldLabel('mes_example')).toBe('Example Dialogue');
        expect(fieldLabel('system_prompt')).toBe('Main Prompt Override');
        expect(fieldLabel('post_history_instructions')).toBe('Post-History Instructions');
        expect(fieldLabel('creator_notes')).toBe('Creator Notes');
        expect(fieldLabel('depth_prompt')).toBe('Character Note');
        expect(fieldLabel('user_persona')).toBe('User Persona');
        expect(fieldLabel('unknown_field')).toBe('unknown_field');
    });
});

describe('resolveCharacterByName', () => {
    const entities = [
        { id: 'a', name: 'Aragorn' },
        { id: 'b', name: 'Legolas' },
    ];

    test('an empty name resolves to nothing', () => {
        expect(resolveCharacterByName('', entities, 'Sam')).toBeNull();
        expect(resolveCharacterByName('Aragorn', [], 'Sam')).toBeNull();
    });

    test('exact match wins', () => {
        expect(resolveCharacterByName('Legolas', entities, 'Sam')).toBe('b');
    });

    test('case-insensitive trimmed equality', () => {
        expect(resolveCharacterByName('  aragorn ', entities, 'Sam')).toBe('a');
    });

    test('substring in either direction', () => {
        expect(resolveCharacterByName('Aragorn the Ranger', entities, 'Sam')).toBe('a');
        expect(resolveCharacterByName('Ara', entities, 'Sam')).toBe('a');
    });

    test('a close spelling is accepted at distance 2 or less', () => {
        expect(resolveCharacterByName('Aragxrn', entities, 'Sam')).toBe('a');
    });

    test('a distant name resolves to nothing', () => {
        expect(resolveCharacterByName('Xylophone', entities, 'Sam')).toBeNull();
    });

    test('a single entity is returned unless the name is the user name', () => {
        const solo = [{ id: 'a', name: 'Mira' }];
        expect(resolveCharacterByName('Whoever', solo, 'Sam')).toBe('a');
        expect(resolveCharacterByName('Sam', solo, 'Sam')).toBeNull();
    });
});

describe('groupChangesByCharacter', () => {
    const entities = [
        { id: 'a', name: 'Mira' },
        { id: 'b', name: 'Tess' },
    ];
    const change = (char: string | null, field = 'description'): CharChange => ({
        field,
        action: 'overwrite',
        char,
        value: 'v',
    });

    test('routes by name and sets char to the entity name', () => {
        const groups = groupChangesByCharacter([change('mira'), change('Tess')], entities, 'Sam', 'a');
        expect(groups.map((g) => g.characterId)).toEqual(['a', 'b']);
        expect(groups[0].changes[0].char).toBe('Mira');
        expect(groups[1].changes[0].char).toBe('Tess');
    });

    test('groups keep first-seen order', () => {
        const groups = groupChangesByCharacter([change('Tess'), change('Mira')], entities, 'Sam', 'a');
        expect(groups.map((g) => g.characterId)).toEqual(['b', 'a']);
    });

    test('an unresolved name falls back to mainId, else the first entity', () => {
        expect(groupChangesByCharacter([change('Nobody')], entities, 'Sam', 'b')[0].characterId).toBe('b');
        expect(groupChangesByCharacter([change('Nobody')], entities, 'Sam', null)[0].characterId).toBe('a');
    });

    test('a single entity wins over mainId', () => {
        const solo = [{ id: 'a', name: 'Mira' }];
        expect(groupChangesByCharacter([change('Nobody')], solo, 'Sam', 'a')[0].characterId).toBe('a');
    });

    test('no char attribute also falls back', () => {
        expect(groupChangesByCharacter([change(null)], entities, 'Sam', 'b')[0].characterId).toBe('b');
    });

    test('changes are dropped when there is no entity (an unknown id falls back)', () => {
        expect(groupChangesByCharacter([change('Mira')], [], 'Sam', null)).toEqual([]);
        // As in the original: a mainId the entity list does not hold falls back to the first entity.
        expect(groupChangesByCharacter([change('Mira')], entities, 'Sam', 'ghost')[0].characterId).toBe('a');
    });

    test('does not mutate the input changes', () => {
        const input = [change('mira')];
        groupChangesByCharacter(input, entities, 'Sam', 'a');
        expect(input[0].char).toBe('mira');
    });
});

describe('currentCharValue', () => {
    const values: CharValues = {
        name: 'Mira',
        tags: 'a, b',
        description: 'd',
        personality: 'p',
        scenario: 's',
        first_mes: 'f',
        mes_example: 'e',
        system_prompt: 'sp',
        post_history_instructions: 'phi',
        creator_notes: 'cn',
        depth_prompt: 'dp',
        alternate_greetings: ['g1', 'g2'],
    };

    test('greetings return the array', () => {
        expect(currentCharValue(values, 'persona', 'alternate_greetings')).toEqual(['g1', 'g2']);
    });

    test('user_persona returns the persona description', () => {
        expect(currentCharValue(values, 'persona', 'user_persona')).toBe('persona');
    });

    test('other fields come from the values', () => {
        expect(currentCharValue(values, 'persona', 'depth_prompt')).toBe('dp');
        expect(currentCharValue(values, 'persona', 'name')).toBe('Mira');
    });
});

describe('applyCharChange on text fields', () => {
    const change = (over: Partial<CharChange>): CharChange => ({ field: 'description', action: 'overwrite', char: null, ...over });

    test('overwrite replaces the whole value', () => {
        expect(applyCharChange('old', change({ value: 'new' }))).toEqual({ value: 'new' });
        expect(applyCharChange('old', change({ value: undefined }))).toEqual({ value: '' });
    });

    test('prepend and append_text use a blank-line separator, none when the field is empty', () => {
        expect(applyCharChange('old', change({ action: 'prepend', value: 'head' }))).toEqual({ value: 'head\n\nold' });
        expect(applyCharChange('', change({ action: 'prepend', value: 'head' }))).toEqual({ value: 'head' });
        expect(applyCharChange('old', change({ action: 'append_text', value: 'tail' }))).toEqual({ value: 'old\n\ntail' });
        expect(applyCharChange('', change({ action: 'append_text', value: 'tail' }))).toEqual({ value: 'tail' });
    });

    test('D25: append on a non-greeting field behaves as append_text', () => {
        expect(applyCharChange('old', change({ action: 'append', value: 'tail' }))).toEqual({ value: 'old\n\ntail' });
    });

    test('replace chains the patches', () => {
        const c = change({
            action: 'replace',
            patches: [
                { search: 'quick', replace: 'slow' },
                { search: 'slow brown', replace: 'fast red' },
            ],
        });
        expect(applyCharChange('The quick brown fox.', c)).toEqual({ value: 'The fast red fox.' });
    });

    test('the first failing patch stops the chain and reports the truncated search', () => {
        const long = 'x'.repeat(80);
        const c = change({
            action: 'replace',
            patches: [
                { search: 'quick', replace: 'slow' },
                { search: long, replace: 'nope' },
            ],
        });
        expect(applyCharChange('The quick brown fox.', c)).toEqual({
            value: 'The quick brown fox.',
            error: `SEARCH not found: "${long.slice(0, 50)}"`,
        });
    });

    test('a replace with no patches changes nothing', () => {
        expect(applyCharChange('old', change({ action: 'replace' }))).toEqual({ value: 'old' });
    });

    test('an overwrite holding an unparsed marker is malformed', () => {
        expect(applyCharChange('old', change({ value: '<<<<<<< ANCHOR\nx' }))).toEqual({
            value: 'old',
            error: 'Malformed patch block',
        });
        // the check is for overwrite only
        expect(applyCharChange('old', change({ action: 'prepend', value: '<<<<<<< x' }))).toEqual({ value: '<<<<<<< x\n\nold' });
    });

    test('D22: an unknown field is an error, not a write', () => {
        expect(applyCharChange('old', change({ field: 'authors_note', value: 'x' }))).toEqual({
            value: 'old',
            error: 'Unknown field "authors_note"',
        });
    });
});

describe('applyCharChange on alternate greetings', () => {
    const change = (over: Partial<CharChange>): CharChange => ({
        field: 'alternate_greetings',
        action: 'overwrite',
        char: null,
        ...over,
    });

    test('append pushes a new greeting at the end', () => {
        expect(applyCharChange(['a', 'b'], change({ action: 'append', value: 'c' }))).toEqual({ value: ['a', 'b', 'c'] });
        expect(applyCharChange([], change({ action: 'append', value: undefined }))).toEqual({ value: [''] });
    });

    test('a missing index targets greeting #1', () => {
        expect(applyCharChange(['a', 'b'], change({ value: 'x' }))).toEqual({ value: ['x', 'b'] });
    });

    test('an index is 1-based', () => {
        expect(applyCharChange(['a', 'b'], change({ value: 'x', index: 2 }))).toEqual({ value: ['a', 'x'] });
    });

    test('prepend and append_text use the blank-line separator on a greeting', () => {
        expect(applyCharChange(['a'], change({ action: 'prepend', value: 'head', index: 1 }))).toEqual({ value: ['head\n\na'] });
        expect(applyCharChange(['a'], change({ action: 'append_text', value: 'tail', index: 1 }))).toEqual({ value: ['a\n\ntail'] });
        expect(applyCharChange([''], change({ action: 'append_text', value: 'tail', index: 1 }))).toEqual({ value: ['tail'] });
    });

    test('replace patches one greeting and skips the change on a miss', () => {
        expect(applyCharChange(['hello there'], change({ action: 'replace', index: 1, patches: [{ search: 'there', replace: 'you' }] }))).toEqual({
            value: ['hello you'],
        });
        expect(applyCharChange(['hello there'], change({ action: 'replace', index: 1, patches: [{ search: 'zzz', replace: 'you' }] }))).toEqual({
            value: ['hello there'],
            error: 'SEARCH not found: "zzz"',
        });
    });

    test('an out-of-range index is an error, and so is a negative one; 0 means #1 as in the original', () => {
        expect(applyCharChange(['a'], change({ value: 'x', index: 2 }))).toEqual({
            value: ['a'],
            error: 'Greeting index 2 out of range',
        });
        expect(applyCharChange([], change({ action: 'append_text', value: 'x' }))).toEqual({
            value: [],
            error: 'Greeting index 1 out of range',
        });
        expect(applyCharChange(['a'], change({ value: 'x', index: 0 }))).toEqual({ value: ['x'] });
        expect(applyCharChange(['a'], change({ value: 'x', index: -1 }))).toEqual({
            value: ['a'],
            error: 'Greeting index -1 out of range',
        });
    });

    test('the input array is not mutated', () => {
        const greetings = ['a'];
        applyCharChange(greetings, change({ value: 'x' }));
        expect(greetings).toEqual(['a']);
    });

    test('a non-array current value is treated as no greetings', () => {
        expect(applyCharChange('not an array', change({ action: 'append', value: 'x' }))).toEqual({ value: ['x'] });
    });
});

describe('history lines', () => {
    test('formatCharHistoryLine: accepted replace with patches', () => {
        const change: CharChange = {
            field: 'description',
            action: 'replace',
            char: 'Mira',
            patches: [
                { search: 'a', replace: 'b' },
                { search: 'c', replace: 'd' },
            ],
        };
        expect(formatCharHistoryLine(change, 'Accepted', 'Mira')).toBe(
            '✓ **ACCEPTED**: `Description` — replace (2 patches) for Mira',
        );
    });

    test('formatCharHistoryLine: one patch is singular', () => {
        const change: CharChange = { field: 'tags', action: 'replace', char: null, patches: [{ search: 'a', replace: 'b' }] };
        expect(formatCharHistoryLine(change, 'Rejected', 'Mira')).toBe('✕ **REJECTED**: `Tags` — replace (1 patch) for Mira');
    });

    test('formatCharHistoryLine: index and dismiss', () => {
        const change: CharChange = { field: 'alternate_greetings', action: 'append', char: null, value: 'g', index: 3 };
        expect(formatCharHistoryLine(change, 'Dismissed', 'Mira')).toBe(
            '· **DISMISSED (ignored)**: `Alternate Greetings` — append #3 for Mira',
        );
    });

    test('formatCharHistoryLine: no escaping, labels for the port-only fields', () => {
        const change: CharChange = { field: 'depth_prompt', action: 'overwrite', char: null, value: 'v' };
        expect(formatCharHistoryLine(change, 'Accepted', 'A & B')).toBe('✓ **ACCEPTED**: `Character Note` — overwrite for A & B');
    });

    test('formatCharCreationHistoryLine uses the edited name', () => {
        expect(formatCharCreationHistoryLine('Bo', 'Accepted')).toBe('✓ **ACCEPTED**: Character Creation Proposal for "Bo"');
        expect(formatCharCreationHistoryLine('', 'Rejected')).toBe('✕ **REJECTED**: Character Creation Proposal for ""');
        expect(formatCharCreationHistoryLine('Bo', 'Dismissed')).toBe(
            '· **DISMISSED (ignored)**: Character Creation Proposal for "Bo"',
        );
    });
});

describe('parseCharCreationFromText', () => {
    test('returns null without a block, with bad JSON, or for a non-object', () => {
        expect(parseCharCreationFromText('none')).toBeNull();
        expect(parseCharCreationFromText('```character-create\nnot json\n```')).toBeNull();
        expect(parseCharCreationFromText('```character-create\n[1,2]\n```')).toBeNull();
        expect(parseCharCreationFromText('```character-create\nnull\n```')).toBeNull();
    });

    test('parses fields and normalizes a tags array', () => {
        const text = '```character-create\n{"name_suggestion":"Bo","tags":["a","b"],"description":"d"}\n```';
        expect(parseCharCreationFromText(text)).toEqual({ name_suggestion: 'Bo', tags: 'a, b', description: 'd' });
    });

    test('tags given as a string are normalized too', () => {
        expect(parseCharCreationFromText('```character-create\n{"tags":" [ a , b ] "}\n```')?.tags).toBe('a, b');
    });

    test('an empty tags value is left alone', () => {
        expect(parseCharCreationFromText('```character-create\n{"tags":""}\n```')).toEqual({ tags: '' });
    });

    test('the repaired parse handles a trailing comma', () => {
        expect(parseCharCreationFromText('```character-create\n{"name_suggestion":"Bo",}\n```')?.name_suggestion).toBe('Bo');
    });

    test('an unterminated block is parsed', () => {
        expect(parseCharCreationFromText('```character-create\n{"name_suggestion":"Bo"')?.name_suggestion).toBe('Bo');
    });
});

describe('stripCharCreationBlock', () => {
    test('removes closed and unterminated blocks and trims', () => {
        expect(stripCharCreationBlock('  a\n```character-create\n{}\n```\nb  ')).toBe('a\n\nb');
        expect(stripCharCreationBlock('a\n```character-create\n{}')).toBe('a');
    });

    test('leaves edit blocks alone', () => {
        expect(stripCharCreationBlock(fence(''))).toBe(fence(''));
    });
});

describe('buildCharEditInstructions', () => {
    const settings = (over: Record<string, unknown> = {}) =>
        ({ ...structuredClone(DEFAULT_SETTINGS), ...over }) as Parameters<typeof buildCharEditInstructions>[0];

    const fieldLine = (prompt: string): string =>
        buildCharEditInstructions(settings({ charEditPrompt: prompt })).trim().split('\n')[1];

    test('is empty when the feature is off', () => {
        expect(buildCharEditInstructions(settings({ charEditAIEnabled: false }))).toBe('');
    });

    test('the default field list: name first, D22 order, then user_persona', () => {
        const out = buildCharEditInstructions(settings());
        expect(out.startsWith('<character_management>\n')).toBe(true);
        expect(out.endsWith('\n</character_management>')).toBe(true);
        expect(out).toContain(
            'Fields: name, tags, description, personality, scenario, first_mes, mes_example, system_prompt, post_history_instructions, depth_prompt, user_persona.',
        );
    });

    test('the session switch wins and per-character overrides are ignored', () => {
        const out = buildCharEditInstructions(
            settings({
                charField_description: false,
                charField_creator_notes: true,
                charMgrFieldOverrides: { a: { description: true, creator_notes: false } },
            }),
        );
        expect(out).toContain('Fields: name, tags, personality,');
        expect(out).toContain('post_history_instructions, creator_notes, depth_prompt');
    });

    test('includeUserPersonality off leaves user_persona out', () => {
        const out = buildCharEditInstructions(settings({ includeUserPersonality: false }));
        expect(out).toContain('depth_prompt.');
        expect(out).not.toContain('user_persona,');
    });

    test("name is always listed, and 'all fields' never appears because name is", () => {
        const fields = Object.fromEntries(Object.keys(DEFAULT_SETTINGS.charEditFields).map((k) => [k, false]));
        const out = buildCharEditInstructions(settings({ charEditFields: fields, includeUserPersonality: false }));
        expect(out).toContain('Fields: name.');
    });

    test('placeholders are replaced once each, in order, and the result is wrapped', () => {
        const out = buildCharEditInstructions(
            settings({ charEditPrompt: 'B={{char_edit_fields}}|F={{char_edit_format}}|C={{char_create_format}}|{{char_edit_fields}}' }),
        );
        expect(out.startsWith('<character_management>\nB=')).toBe(true);
        expect(out).toContain('```character-changes');
        expect(out).toContain('```character-create');
        // Only the first occurrence is replaced (String.replace, as in the original).
        expect(out).toContain('|{{char_edit_fields}}\n</character_management>');
        expect(out).not.toContain('{{char_edit_format}}');
        expect(out).not.toContain('{{char_create_format}}');
    });

    test('an existing character_management wrapper is not doubled', () => {
        const out = buildCharEditInstructions(settings({ charEditPrompt: '<character_management>\nX\n</character_management>' }));
        expect(out).toBe('<character_management>\nX\n</character_management>');
    });

    test('field lines use the list only', () => {
        expect(fieldLine('Fields: {{char_edit_fields}}.')).toBe('Fields: name, tags, description, personality, scenario, first_mes, mes_example, system_prompt, post_history_instructions, depth_prompt, user_persona.');
    });
});

// ─── Differential test against the original implementation ─────────────────────────────────────────────
// feature-character-engine.js and util-text.js import session.js, util-debug.js, util-st.js, integ-evolutia.js and
// the browser-global-using util-st; stubbing those modules is enough to load them under bun.
const ORIGINAL_DIR = process.env.ST_COPILOT_SRC ?? 'G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src';
const ORIGINAL_TEXT = `${ORIGINAL_DIR}/utils/util-text.js`;
const ORIGINAL_ENGINE = `${ORIGINAL_DIR}/features/feature-character-engine.js`;
const available = existsSync(ORIGINAL_TEXT) && existsSync(ORIGINAL_ENGINE);

describe.skipIf(!available)('differential test against the original', () => {
    let text: Record<string, any> = {};
    let engine: Record<string, any> = {};
    let ready = false;

    const load = async (): Promise<void> => {
        if (ready) return;
        mock.module(`${ORIGINAL_DIR}/utils/util-debug.js`, () => ({
            _dbgAdd: () => {},
            _dbgDiffSettings: () => {},
            _dbgSnapshotSettings: () => {},
            _dbgSetupGlobalErrorHandlers: () => {},
            _dbgStrip: (s: string) => s,
            dbgDownload: () => {},
        }));
        mock.module(`${ORIGINAL_DIR}/session.js`, () => ({
            getSettings: () => ({}),
            getCurrentSession: () => null,
            expandMacros: (s: string) => s,
            saveSettings: () => {},
            addMessage: () => {},
            saveSessionsToMetadata: () => {},
            hasSessionOverrides: () => false,
        }));
        mock.module(`${ORIGINAL_DIR}/state.js`, () => ({ DBG_STATE: {}, DBG_SKIP: new Set() }));
        mock.module(`${ORIGINAL_DIR}/index.js`, () => ({ extVersion: '0' }));
        mock.module(`${ORIGINAL_DIR}/integrations/integ-evolutia.js`, () => ({
            _getAspectEvolutiaCharFields: () => null,
            _getAspectEvolutiaPersonaFields: () => null,
        }));
        mock.module(`${ORIGINAL_DIR}/utils/util-st.js`, () => ({
            getTagsForCharacter: () => [],
            getUserPersona: () => '',
            getAuthorsNote: () => '',
        }));
        text = await import(ORIGINAL_TEXT);
        engine = await import(ORIGINAL_ENGINE);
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

    /**
     * D25: the only intended difference in parsed changes. The original parses `<append>` on a non-greeting field
     * as `append` and then ignores it at apply time; the port parses it as `append_text`.
     */
    const normalizeOriginal = (changes: CharChange[] | null): CharChange[] | null => {
        if (!changes) return changes;
        return changes.map((c) => (c.action === 'append' && c.field !== 'alternate_greetings' ? { ...c, action: 'append_text' } : c));
    };

    test('parseCharChangesFromText agrees with the original on fixed inputs', async () => {
        await load();
        const inputs = [
            fence('<overwrite field="description" char="Mira">x</overwrite>'),
            fence(`<replace field="description">${patch('a || b', 'c')}</replace>`),
            fence(`<replace field="description">${patch('a', 'b')}</replace><replace field="description">${patch('c', 'd')}</replace>`),
            fence('<replace field="description"><<<<<<< ANCHOR\nold\n=======</replace>'),
            fence('<replace field="description">plain</replace><overwrite field="scenario" index="2">s</overwrite>'),
            fence('<append field="alternate_greetings">g</append><append field="description">t</append>'),
            fence('<append_text field="tags">a, b</append_text><prepend field="first_mes" index="1">h</prepend>'),
            '```character-changes\n<overwrite field="description">unterminated',
            'no block at all',
            fence('   '),
            fence('<overwrite>no field</overwrite>'),
            '```character-changes\n<replace field="description">\n<<<<<<< SEARCH\nold\n=======\n</replace>',
        ];
        for (const input of inputs) {
            expect(normalizeOriginal(engine.parseCharChangesFromText(input))).toEqual(parseCharChangesFromText(input));
        }
    });

    test('parseCharChangesFromText agrees on 200 generated blocks', async () => {
        await load();
        const rand = prng(0xc0ffee);
        const FIELDS = ['description', 'personality', 'tags', 'alternate_greetings', 'scenario', 'first_mes', 'weird_field'];
        const CHARS = [null, 'Mira', 'Tess'];
        const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

        let compared = 0;
        let d25Cases = 0;
        for (let i = 0; i < 200; i++) {
            const parts: string[] = [];
            const tagCount = 1 + Math.floor(rand() * 5);
            for (let t = 0; t < tagCount; t++) {
                const field = pick(FIELDS);
                const char = pick(CHARS);
                const charAttr = char ? ` char="${char}"` : '';
                const action = pick(['replace', 'overwrite', 'append', 'prepend', 'append_text']);
                const index = rand() < 0.3 ? ` index="${1 + Math.floor(rand() * 3)}"` : '';
                const body =
                    rand() < 0.1
                        ? `<<<<<<< SEARCH\n${pick(['alpha', 'beta || gamma', 'a, b'])}\n=======`
                        : rand() < 0.3
                          ? `${patch(pick(['alpha', 'beta || gamma', 'a, b']), pick(['one', 'two, three', '']))}${rand() < 0.3 ? patch('tail', 'more') : ''}`
                          : pick(['plain text', ' spaced ', 'a, b', '']);
                const unclosed = rand() < 0.15 ? 'NotARealClose' : action;
                if (unclosed === 'NotARealClose') {
                    parts.push(`<${action}${charAttr} field="${field}"${index}>${body}`);
                } else {
                    parts.push(`<${action}${charAttr} field="${field}"${index}>${body}</${action}>`);
                }
            }
            const body = parts.join('\n');
            const input = rand() < 0.85 ? fence(body) : `prose\n\`\`\`character-changes\n${body}`;

            const expected = normalizeOriginal(engine.parseCharChangesFromText(input));
            const actual = parseCharChangesFromText(input);
            compared++;
            for (const c of expected ?? []) if (c.action === 'append_text' && c.field !== 'alternate_greetings') d25Cases++;
            expect(actual).toEqual(expected);
        }
        expect(compared).toBe(200);
        // The generator must actually exercise the D25 difference, otherwise the normalization proves nothing.
        expect(d25Cases).toBeGreaterThan(0);
    });

    test('repairCharChangesXML agrees on 200 generated snippets', async () => {
        await load();
        const rand = prng(0xbadf00d);
        const TAGS = ['replace', 'overwrite', 'append_text', 'append', 'prepend'];
        const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
        for (let i = 0; i < 200; i++) {
            const chunks: string[] = [];
            const n = 1 + Math.floor(rand() * 4);
            for (let j = 0; j < n; j++) {
                const tag = pick(TAGS);
                const open = `<${tag}${rand() < 0.5 ? ` field="f${j}"` : ''}>`;
                const close = rand() < 0.6 ? `</${tag}>` : '';
                const body = rand() < 0.4 ? `<<<<<<< ${pick(['SEARCH', 'ANCHOR'])}\n${pick(['old', 'old\n=======\nnew'])}${rand() < 0.5 ? '\n>>>>>>> REPLACE' : ''}` : 'text';
                chunks.push(open + body + close);
            }
            const xml = chunks.join(rand() < 0.5 ? '\n' : '');
            const actual = repairCharChangesXML(xml);
            expect(actual).toBe(engine._repairCharChangesXML(xml));
            // The repaired XML must also parse the same way.
            const original = engine._repairCharChangesXML(xml);
            expect(actual).toBe(original);
        }
    });

    test('stripCharChangesBlock agrees', async () => {
        await load();
        const inputs = [
            `prose ${fence('<overwrite field="a">x</overwrite>')} tail`,
            `${fence('')}\nmid\n${fence('')}`,
            '  plain  ',
            'a\n```character-changes\n<overwrite field="a">x</overwrite>',
            '```character-create\n{}\n```',
        ];
        for (const input of inputs) expect(stripCharChangesBlock(input)).toBe(engine.stripCharChangesBlock(input));
    });

    test('sanitizeProposedTags agrees on 200 generated values', async () => {
        await load();
        const rand = prng(0x1234abcd);
        const pieces = ['a', 'b', ' ', ',', '"', "'", '[', ']', '{"x":1}', '["a","b"]', '""', 'x,y', '”'];
        for (let i = 0; i < 200; i++) {
            const len = Math.floor(rand() * 8);
            let value = '';
            for (let j = 0; j < len; j++) value += pieces[Math.floor(rand() * pieces.length)];
            expect(sanitizeProposedTags(value)).toBe(text._sanitizeProposedTags(value));
        }
        // Non-strings are never passed to the original (it returns '' for them too).
        expect(sanitizeProposedTags(null)).toBe(text._sanitizeProposedTags(null));
    });

    test('parseCharCreationFromText agrees on deferential inputs', async () => {
        await load();
        const inputs = [
            '```character-create\n{"name_suggestion":"Bo","tags":["a","b"]}\n```',
            '```character-create\n{"name_suggestion":"Bo",}\n```',
            '```character-create\n{"tags":" [ a , b ] "}\n```',
            '```character-create\n[1,2]\n```',
            '```character-create\nnull\n```',
            '```character-create\nnot json\n```',
            '```character-create\n{"name_suggestion":"Bo"',
            'none',
        ];
        for (const input of inputs) expect(parseCharCreationFromText(input)).toEqual(engine.parseCharCreationFromText(input));
    });

    test('stripCharCreationBlock agrees', async () => {
        await load();
        for (const input of ['  a\n```character-create\n{}\n```\nb  ', 'a\n```character-create\n{}', 'plain']) {
            expect(stripCharCreationBlock(input)).toBe(engine.stripCharCreationBlock(input));
        }
    });

    test('normalizeCharNamesInBlock agrees when no char attribute is present (D23 is the only difference)', async () => {
        await load();
        const globals = globalThis as unknown as { SillyTavern?: unknown };
        const rand = prng(0xfeedbeef);
        const NAMES = [null, 'Mira', 'Tess', 'Dr. Who'];
        const WORDS = ['Mira', 'TESS', 'mira', 'Sam', 'Sammy', 'mirage', 'tess', 'Dr. Who', 'prose', '{{char}}'];
        const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
        for (let i = 0; i < 200; i++) {
            const charName = pick(NAMES);
            const userName = pick(NAMES);
            globals.SillyTavern = {
                getContext: () => ({ characters: [{ name: charName ?? 'Unrelated' }], characterId: 0, name1: userName }),
            };
            const n = 1 + Math.floor(rand() * 8);
            const body = Array.from({ length: n }, () => pick(WORDS)).join(' ');
            const create = rand() >= 0.5;
            const input = !create ? `prose ${body}\n\`\`\`character-changes\n${body}\n\`\`\`` : `\`\`\`character-create\n${body}`;
            // Deviation: a creation block gets no {{char}}, so the original is run there as if no character resolved.
            if (create) {
                globals.SillyTavern = { getContext: () => ({ characters: [{ name: 'Unrelated' }], characterId: 0, name1: userName }) };
            }
            const original = text.normalizeCharNamesInBlock(input);
            const actual = normalizeCharNamesInBlock(input, charName && charName.length > 2 ? charName : null, userName);
            // The original only substitutes {{char}} when a solo character resolves; the port is told the name.
            expect(actual).toBe(original);
        }
        delete globals.SillyTavern;
    });

    test('D23: the port keeps char="…" values where the original rewrites them', async () => {
        await load();
        const globals = globalThis as unknown as { SillyTavern?: unknown };
        globals.SillyTavern = { getContext: () => ({ characters: [{ name: 'Mira' }], characterId: 0, name1: 'Sam' }) };
        const input = fence('<overwrite char="Mira" field="description">Mira and Sam</overwrite>');
        expect(text.normalizeCharNamesInBlock(input)).toBe(fence('<overwrite char="{{char}}" field="description">{{char}} and {{user}}</overwrite>'));
        expect(normalizeCharNamesInBlock(input, 'Mira', 'Sam')).toBe(
            fence('<overwrite char="Mira" field="description">{{char}} and {{user}}</overwrite>'),
        );
        delete globals.SillyTavern;
    });

    test('buildCharEditAIInstructions agrees once the dropped fields are switched off', async () => {
        await load();
        // Deviation D22: authors_note is gone and creator_notes/depth_prompt are added. With the three new/old
        // switches off the list matches the original's exactly.
        const rand = prng(0x5eed5eed);
        const KEYS = [
            'tags',
            'description',
            'personality',
            'scenario',
            'first_mes',
            'mes_example',
            'alternate_greetings',
            'system_prompt',
            'post_history_instructions',
        ] as const;
        for (let i = 0; i < 50; i++) {
            const charEditFields: Record<string, boolean> = { name: false, authors_note: false, creator_notes: false, depth_prompt: false };
            for (const key of KEYS) charEditFields[key] = rand() < 0.5;
            const settings = {
                charEditAIEnabled: rand() < 0.85,
                charEditFields,
                includeUserPersonality: rand() < 0.5,
                charEditPrompt: rand() < 0.3 ? 'Fields: {{char_edit_fields}}' : '',
                useAspectEvolutia: false,
            };
            expect(buildCharEditInstructions(settings as never)).toBe(engine.buildCharEditAIInstructions(settings));
        }
    });

    test('resolveCharacterByName agrees on 200 generated names', async () => {
        await load();
        const globals = globalThis as unknown as { SillyTavern?: unknown };
        const rand = prng(0x0ddba11);
        const NAMES = ['Aragorn', 'Legolas', 'Mira', 'Tess', 'Bo', 'Dr. Who'];
        const MUTATORS: ((s: string) => string)[] = [
            (s) => s,
            (s) => s.toUpperCase(),
            (s) => ` ${s} `,
            (s) => s.slice(0, -1),
            (s) => s + 'x',
            (s) => s.replace(/./, 'z'),
            () => 'Xylophone',
        ];
        for (let i = 0; i < 200; i++) {
            const count = 1 + Math.floor(rand() * 3);
            const names = [...new Set(Array.from({ length: count }, () => NAMES[Math.floor(rand() * NAMES.length)]))];
            const entities = names.map((name, idx) => ({ id: `id${idx}`, name, char: { name, avatar: `id${idx}` } }));
            const aiName = MUTATORS[Math.floor(rand() * MUTATORS.length)](names[Math.floor(rand() * names.length)]);
            const userName = rand() < 0.2 ? aiName : 'Sam';
            globals.SillyTavern = { getContext: () => ({ name1: userName }) };
            const expected = engine.resolveCharacterByName(aiName, entities);
            const actual = resolveCharacterByName(aiName, entities, userName);
            expect(actual).toBe(expected ? expected.avatar : null);
        }
        delete globals.SillyTavern;
    });
});
