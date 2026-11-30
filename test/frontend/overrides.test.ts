import { expect, test } from 'bun:test';
import { contextDepthTarget, deepEqual, effectiveValue, hasOverride, isProfileDirty, overrideCount, overrideToStore } from '../../src/frontend/lib/overrides';

const globals = { contextDepth: 15, maxTokens: 8048, systemPrompt: '', includeHiddenMessages: false, charEditFields: { a: true } };

test('deepEqual compares nested values', () => {
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
});

test('hasOverride treats null and undefined as absent', () => {
    expect(hasOverride({ a: 0 }, 'a')).toBe(true);
    expect(hasOverride({ a: false }, 'a')).toBe(true);
    expect(hasOverride({ a: null }, 'a')).toBe(false);
    expect(hasOverride({}, 'a')).toBe(false);
    expect(hasOverride(undefined, 'a')).toBe(false);
});

test('overrideCount counts only overrides that differ from the global', () => {
    expect(overrideCount(undefined, globals)).toBe(0);
    expect(overrideCount({}, globals)).toBe(0);
    expect(overrideCount({ contextDepth: 5, maxTokens: 8048 }, globals)).toBe(1);
    expect(overrideCount({ contextDepth: 5, includeHiddenMessages: true }, globals)).toBe(2);
    expect(overrideCount({ contextDepth: null }, globals)).toBe(0);
});

test('effectiveValue prefers the override', () => {
    expect(effectiveValue(globals, { contextDepth: 3 }, 'contextDepth')).toBe(3);
    expect(effectiveValue(globals, {}, 'contextDepth')).toBe(15);
    expect(effectiveValue(globals, { includeHiddenMessages: false }, 'includeHiddenMessages')).toBe(false);
});

test('overrideToStore deletes (null) a value equal to the global and keeps a different one', () => {
    expect(overrideToStore(globals, 'contextDepth', 15)).toBeNull();
    expect(overrideToStore(globals, 'contextDepth', 4)).toBe(4);
    expect(overrideToStore(globals, 'includeHiddenMessages', true)).toBe(true);
    expect(overrideToStore(globals, 'includeHiddenMessages', false)).toBeNull();
});

test('contextDepthTarget reports which setting the slider drives', () => {
    expect(contextDepthTarget(globals, undefined)).toEqual({ target: 'global', value: 15, overridden: false });
    expect(contextDepthTarget(globals, { contextDepth: 4 })).toEqual({ target: 'session', value: 4, overridden: true });
    expect(contextDepthTarget(globals, { contextDepth: 15 })).toEqual({ target: 'session', value: 15, overridden: false });
});

test('isProfileDirty compares the live snapshot with the stored profile', () => {
    const stored = { maxTokens: 100, charEditFields: { a: true } };
    expect(isProfileDirty(stored, { maxTokens: 100, charEditFields: { a: true }, contextDepth: 7 })).toBe(false);
    expect(isProfileDirty(stored, { maxTokens: 101, charEditFields: { a: true } })).toBe(true);
    expect(isProfileDirty(stored, { maxTokens: 100, charEditFields: { a: false } })).toBe(true);
    expect(isProfileDirty(undefined, { maxTokens: 1 })).toBe(false);
});

test('overrideToStore treats an empty lorebook management prompt and its default text as the same value', async () => {
    const { DEFAULT_LB_MANAGE_PROMPT } = await import('../../src/shared/prompts');
    const g = { lorebookManagePrompt: '' };
    expect(overrideToStore(g, 'lorebookManagePrompt', DEFAULT_LB_MANAGE_PROMPT)).toBeNull();
    expect(overrideToStore(g, 'lorebookManagePrompt', 'My own')).toBe('My own');
});
