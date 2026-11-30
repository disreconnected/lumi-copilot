import { expect, test } from 'bun:test';
import { parseCharChangesFromText, reconstructCharChangesBlock, type CharChange } from '../../src/shared/char-changes';
import type { CharEntity, PersonaEntity } from '../../src/shared/types';
import {
    charActionLabel,
    charActionTone,
    charAppliedToast,
    charChangeKey,
    charDiffPair,
    charDiffTitle,
    charFieldTitle,
    charPreview,
    cloneCharChange,
    creationDraft,
    oneLine,
    validateCharChange,
    withCharacter,
} from '../../src/frontend/lib/character';

const entity: CharEntity = {
    id: 'c1',
    name: 'Mira',
    avatarUrl: null,
    values: {
        name: 'Mira', tags: 'elf, mage', description: 'A tall elf with silver hair.\nShe studies old books.', personality: 'Calm', scenario: '',
        first_mes: 'Hello there.', mes_example: '', system_prompt: '', post_history_instructions: '', creator_notes: '', depth_prompt: '',
        alternate_greetings: ['First greeting', 'Second greeting'],
    },
};
const persona: PersonaEntity = { id: 'p1', name: 'Sam', avatarUrl: null, description: 'A traveller.' };

const change = (over: Partial<CharChange>): CharChange => ({ field: 'description', action: 'overwrite', char: 'Mira', value: 'x', ...over });

test('the key survives a round trip through the stored block', () => {
    const samples: CharChange[] = [
        change({ value: 'New text  \n' }),
        change({ action: 'replace', value: undefined, patches: [{ search: 'silver hair', replace: 'gold hair' }, { search: 'old books', replace: 'maps' }] }),
        change({ field: 'tags', value: 'a,b ,c' }),
        change({ field: 'tags', action: 'replace', value: undefined, patches: [{ search: 'elf', replace: 'dwarf' }] }),
        change({ field: 'alternate_greetings', action: 'append', value: 'Another one' }),
        change({ field: 'alternate_greetings', action: 'prepend', index: 2, value: 'Start' }),
        change({ field: 'first_mes', action: 'append_text', value: 'More' }),
        change({ field: 'user_persona', char: null, value: 'Persona text' }),
    ];
    for (const sample of samples) {
        const parsed = parseCharChangesFromText(reconstructCharChangesBlock([sample]));
        expect(parsed).not.toBeNull();
        expect(charChangeKey(parsed![0])).toBe(charChangeKey(sample));
    }
});

test('the key ignores the routing name', () => {
    expect(charChangeKey(change({ char: 'Mira' }))).toBe(charChangeKey(change({ char: 'Mira Renamed' })));
    expect(charChangeKey(change({ value: 'a' }))).not.toBe(charChangeKey(change({ value: 'b' })));
});

test('clone shares no patch objects', () => {
    const original = change({ action: 'replace', patches: [{ search: 'a', replace: 'b' }] });
    const copy = cloneCharChange(original);
    copy.patches![0].search = 'z';
    expect(original.patches![0].search).toBe('a');
});

test('labels follow the original with D25 wording for a new greeting', () => {
    expect(charActionLabel(change({ action: 'overwrite' }))).toBe('↺ Overwrite');
    expect(charActionLabel(change({ action: 'prepend' }))).toBe('⬆ Prepend');
    expect(charActionLabel(change({ action: 'append_text' }))).toBe('⬇ Append');
    expect(charActionLabel(change({ action: 'append' }))).toBe('+ New greeting');
    expect(charActionLabel(change({ action: 'replace', patches: [{ search: 'a', replace: 'b' }] }))).toBe('✎ Replace');
    expect(charActionLabel(change({ action: 'replace', patches: [{ search: 'a', replace: 'b' }, { search: 'c', replace: 'd' }] }))).toBe('✎ Replace (2)');
    expect(charActionTone('append')).toBe('add');
    expect(charActionTone('replace')).toBe('edit');
    expect(charFieldTitle({ field: 'alternate_greetings', index: 2 })).toBe('Alternate Greetings #2');
    expect(charFieldTitle({ field: 'first_mes' })).toBe('First Message');
});

test('preview lists patches on one line each, otherwise the value', () => {
    expect(charPreview(change({ action: 'replace', patches: [{ search: 'a\nb', replace: 'c' }, { search: 'd', replace: '' }] }))).toBe('Patch 1: "a↵b" → "c"\nPatch 2: "d" → ""');
    expect(charPreview(change({ value: 'Whole new text' }))).toBe('Whole new text');
    expect(oneLine('x'.repeat(100), 80)).toBe(`${'x'.repeat(80)}…`);
});

test('validation uses the stored values and chains patches', () => {
    expect(validateCharChange(change({ action: 'replace', value: undefined, patches: [{ search: 'silver hair', replace: 'gold hair' }] }), entity, persona)).toBeNull();
    expect(validateCharChange(change({ action: 'replace', value: undefined, patches: [{ search: 'silver hair', replace: 'gold hair' }, { search: 'silver hair', replace: 'x' }] }), entity, persona)).toBe('SEARCH not found: "silver hair"');
    expect(validateCharChange(change({ field: 'alternate_greetings', action: 'overwrite', index: 3, value: 'x' }), entity, persona)).toBe('Greeting index 3 out of range');
    expect(validateCharChange(change({ field: 'alternate_greetings', action: 'overwrite', index: 2, value: 'x' }), entity, persona)).toBeNull();
    expect(validateCharChange(change({ field: 'alternate_greetings', action: 'append', value: 'new' }), entity, persona)).toBeNull();
    expect(validateCharChange(change({ field: 'authors_note' }), entity, persona)).toBe('Unknown field "authors_note"');
    expect(validateCharChange(change({ field: 'name', value: '   ' }), entity, persona)).toBe('Character name cannot be empty');
    expect(validateCharChange(change({ field: 'user_persona', value: 'x' }), entity, null)).toBe('No persona is active in this chat');
    expect(validateCharChange(change({ field: 'user_persona', action: 'append_text', value: 'x' }), entity, persona)).toBeNull();
    expect(validateCharChange(change({ value: 'x' }), undefined, persona)).toBe('Character not found');
});

test('diff compares the current value with what apply writes, for every action', () => {
    expect(charDiffPair(change({ action: 'prepend', value: 'Intro' }), entity, persona)).toEqual({ original: entity.values.description, modified: `Intro\n\n${entity.values.description}` });
    expect(charDiffPair(change({ action: 'append_text', field: 'scenario', value: 'Rain.' }), entity, persona)).toEqual({ original: '', modified: 'Rain.' });
    expect(charDiffPair(change({ field: 'user_persona', value: 'New' }), entity, persona)).toEqual({ original: 'A traveller.', modified: 'New' });
    expect(charDiffPair(change({ field: 'alternate_greetings', action: 'overwrite', index: 2, value: 'Hi' }), entity, persona)).toEqual({ original: 'Second greeting', modified: 'Hi' });
    expect(charDiffPair(change({ field: 'alternate_greetings', action: 'append', value: 'Third' }), entity, persona)).toEqual({ original: '', modified: 'Third' });
    expect(charDiffPair(change({ action: 'replace', value: undefined, patches: [{ search: 'Nowhere', replace: 'x' }] }), entity, persona)).toBeNull();
    expect(charDiffTitle(change({ field: 'alternate_greetings', index: 2 }), 'Mira')).toBe('Diff: Alternate Greetings #2 (Mira)');
});

test('toast wording', () => {
    expect(charAppliedToast(2, 'Mira')).toBe('[CharEdit] 2 change(s) applied to Mira.');
    expect(charAppliedToast(0, 'Mira')).toBeNull();
});

test('creation draft takes the name from name_suggestion and defaults the rest', () => {
    expect(creationDraft({ name_suggestion: 'Kai', tags: 'a, b', description: 'D' })).toEqual({
        name: 'Kai', tags: 'a, b', description: 'D', personality: '', scenario: '', first_mes: '', mes_example: '',
    });
    expect(creationDraft({}).name).toBe('');
});

test('withCharacter swaps the entity by id and leaves the rest alone', () => {
    const other: CharEntity = { ...entity, id: 'c2', name: 'Kai' };
    const data = { characters: [entity, other], persona: null };
    const renamed: CharEntity = { ...entity, name: 'Mirabel' };
    const next = withCharacter(data, renamed);
    expect(next.characters.map((c) => c.name)).toEqual(['Mirabel', 'Kai']);
    expect(next.characters[1]).toBe(other);
    expect(data.characters[0]).toBe(entity);
    expect(withCharacter(data, { ...entity, id: 'zz' })).toBe(data);
});
