import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS, effectiveSettings } from '../../src/shared/settings';
import type { CharEntity, PersonaEntity } from '../../src/shared/types';
import {
    INFO_GROUPS,
    OVERRIDE_ROWS,
    dirtyEdits,
    entityTexts,
    fieldDefault,
    greetingLabel,
    hasUnsavedEdits,
    selectedGreetings,
    toggleGreeting,
    totalTokens,
    withEdit,
    withExcluded,
    withFieldOverride,
} from '../../src/frontend/lib/char-manager';

const entity: CharEntity = {
    id: 'c1', name: 'Mira', avatarUrl: null,
    values: {
        name: 'Mira', tags: 'elf', description: 'D'.repeat(35), personality: 'P'.repeat(35), scenario: '', first_mes: '', mes_example: '',
        system_prompt: '', post_history_instructions: '', creator_notes: 'secret', depth_prompt: 'note', alternate_greetings: ['a', 'b', 'c'],
    },
};
const persona: PersonaEntity = { id: 'p', name: 'Sam', avatarUrl: null, description: 'Q'.repeat(70) };

test('info fields: three groups, the persona has one field', () => {
    expect(INFO_GROUPS.map((group) => group.title)).toEqual(['Identity', 'Scene', 'Advanced']);
    expect(entityTexts(entity, false).description).toBe('D'.repeat(35));
    expect(entityTexts(entity, false).depth_prompt).toBe('note');
    expect(entityTexts(persona, true)).toEqual({ user_persona: 'Q'.repeat(70) });
    expect(entityTexts(null, false)).toEqual({});
});

test('an edit equal to the baseline is dropped; dirty edits ignore ones a refresh caught up with', () => {
    const base = entityTexts(entity, false);
    let edits = withEdit({}, base, 'name', 'Mirabel');
    expect(edits).toEqual({ name: 'Mirabel' });
    edits = withEdit(edits, base, 'description', 'x');
    expect(Object.keys(edits)).toEqual(['name', 'description']);
    expect(withEdit(edits, base, 'name', 'Mira')).toEqual({ description: 'x' });
    expect(dirtyEdits({ name: 'Mira', description: 'x' }, base)).toEqual({ description: 'x' });
});

test('banner tokens: the main fields joined, or the persona text; edits count', () => {
    // description + personality + 5 empty fields, joined by 6 newlines: 35 + 35 + 6 = 76 chars
    expect(totalTokens(entity, false)).toBe(Math.ceil(76 / 3.5));
    expect(totalTokens(entity, false, { description: '' })).toBe(Math.ceil(41 / 3.5));
    expect(totalTokens(persona, true)).toBe(20);
    expect(totalTokens(null, false)).toBe(0);
});

test('including a character removes it from the excluded list, excluding adds it once', () => {
    expect(withExcluded(['x', 'a'], 'a', true)).toEqual(['x']);
    expect(withExcluded(['x'], 'a', false)).toEqual(['x', 'a']);
    expect(withExcluded(['x', 'a'], 'a', false)).toEqual(['x', 'a']);
});

test('override rows are the context fields without the name', () => {
    const fields = OVERRIDE_ROWS.map((row) => row.field);
    expect(fields).not.toContain('name');
    expect(fields).toContain('alternate_greetings');
    expect(fields).toContain('depth_prompt');
    expect(fields).toHaveLength(11);
});

test('the default follows the session switch, else the global one', () => {
    const globals = { ...DEFAULT_SETTINGS, charEditFields: { ...DEFAULT_SETTINGS.charEditFields, scenario: false, description: true } };
    expect(fieldDefault(effectiveSettings(globals, undefined), 'scenario')).toBe(false);
    expect(fieldDefault(effectiveSettings(globals, { charField_scenario: true }), 'scenario')).toBe(true);
    expect(fieldDefault(effectiveSettings(globals, { charField_description: false }), 'description')).toBe(false);
    // a per-character override never counts as the default
    const withOverride = { ...globals, charMgrFieldOverrides: { c1: { scenario: true } } };
    expect(fieldDefault(effectiveSettings(withOverride, undefined), 'scenario')).toBe(false);
});

test('a per-character override equal to the default is removed, empty maps are dropped', () => {
    let map = withFieldOverride({}, 'c1', 'scenario', true, false);
    expect(map).toEqual({ c1: { scenario: true } });
    map = withFieldOverride(map, 'c1', 'tags', false, true);
    expect(map).toEqual({ c1: { scenario: true, tags: false } });
    map = withFieldOverride(map, 'c1', 'scenario', false, false); // equals the default
    expect(map).toEqual({ c1: { tags: false } });
    map = withFieldOverride(map, 'c1', 'tags', undefined, true); // cleared
    expect(map).toEqual({});
    expect(withFieldOverride({ c2: { tags: false } }, 'c1', 'tags', true, true)).toEqual({ c2: { tags: false } });
});

test('the greeting picker shows everything on when there is no entry', () => {
    expect(selectedGreetings(3, undefined)).toEqual([true, true, true]);
    expect(selectedGreetings(3, [])).toEqual([false, false, false]);
    expect(selectedGreetings(3, [0, 2, 7])).toEqual([true, false, true]);
});

test('toggling a greeting starts from the effective selection and keeps the list sorted', () => {
    expect(toggleGreeting(3, undefined, 1, false)).toEqual([0, 2]);
    expect(toggleGreeting(3, [2], 0, true)).toEqual([0, 2]);
    expect(toggleGreeting(3, [0, 2], 0, false)).toEqual([2]);
    expect(toggleGreeting(3, [], 1, true)).toEqual([1]);
});

test('greeting label: number and the first 80 characters', () => {
    expect(greetingLabel(1, 'Hello\nthere')).toBe('#2: Hello there');
    expect(greetingLabel(0, 'x'.repeat(100))).toBe(`#1: ${'x'.repeat(80)}…`);
});

test('hasUnsavedEdits: only entities with at least one edited field count', () => {
    expect(hasUnsavedEdits({})).toBe(false);
    expect(hasUnsavedEdits({ c1: {}, c2: undefined })).toBe(false);
    expect(hasUnsavedEdits({ c1: {}, c2: { description: 'x' } })).toBe(true);
});
