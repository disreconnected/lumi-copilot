import { describe, expect, test } from 'bun:test';
import {
    DEFAULT_SETTINGS,
    SOUND_PRESET_KEYS,
    isCompletionSound,
    applyProfile,
    effectiveSettings,
    isCharFieldIncluded,
    normalizeSettings,
    pruneOverrides,
    snapshotProfile,
    type CopilotSettings,
} from '../../src/shared/settings';

describe('normalizeSettings', () => {
    test('garbage input yields the defaults', () => {
        for (const raw of [null, undefined, 42, 'nope', [], true]) {
            expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
        }
    });

    test('fills missing keys and drops unknown keys', () => {
        const result = normalizeSettings({ enabled: false, bogusKey: 1 });
        expect(result.enabled).toBe(false);
        expect(result.opacity).toBe(DEFAULT_SETTINGS.opacity);
        expect('bogusKey' in result).toBe(false);
    });

    test('drops values whose type does not match the default', () => {
        const result = normalizeSettings({
            enabled: 'yes',
            opacity: '90',
            hotkey: 5,
            charMgrExcluded: 'nope',
            promptPresets: [1, 2],
            quickPrompts: {},
        });
        expect(result.enabled).toBe(true);
        expect(result.opacity).toBe(DEFAULT_SETTINGS.opacity);
        expect(result.hotkey).toBe(DEFAULT_SETTINGS.hotkey);
        expect(result.charMgrExcluded).toEqual([]);
        expect(result.promptPresets).toEqual({});
        expect(result.quickPrompts).toEqual(DEFAULT_SETTINGS.quickPrompts);
    });

    test('legacy forceStreaming becomes on, off stays off', () => {
        expect(normalizeSettings({ forceStreaming: true }).forceStreaming).toBe('on');
        expect(normalizeSettings({ forceStreaming: 'auto' }).forceStreaming).toBe('on');
        expect(normalizeSettings({ forceStreaming: false }).forceStreaming).toBe('on');
        expect(normalizeSettings({ forceStreaming: 'on' }).forceStreaming).toBe('on');
        expect(normalizeSettings({ forceStreaming: 'off' }).forceStreaming).toBe('off');
        expect(normalizeSettings({}).forceStreaming).toBe('on');
    });

    test('clamps numbers and rounds integers', () => {
        const low = normalizeSettings({
            opacity: 1,
            fontScale: 0.1,
            ghostModeOpacity: -5,
            maxTokens: 1,
            contextDepth: -3,
            localHistoryLimit: 0,
            lorebookSTScanDepth: 999,
            lorebookCopilotScanDepth: 999,
            toolsMaxRounds: 0,
            completionSoundVolume: 1000,
            pickerPreviewLines: 0,
            pickerPreviewLastLines: 50,
        });
        expect(low.opacity).toBe(20);
        expect(low.fontScale).toBe(0.8);
        expect(low.ghostModeOpacity).toBe(15);
        expect(low.maxTokens).toBe(16);
        expect(low.contextDepth).toBe(0);
        expect(low.localHistoryLimit).toBe(1);
        expect(low.lorebookSTScanDepth).toBe(200);
        expect(low.lorebookCopilotScanDepth).toBe(200);
        expect(low.toolsMaxRounds).toBe(1);
        expect(low.completionSoundVolume).toBe(100);
        expect(low.pickerPreviewLines).toBe(1);
        expect(low.pickerPreviewLastLines).toBe(20);

        const rounded = normalizeSettings({ opacity: 66.7, contextDepth: 12.4, maxTokens: 1000.9, fontScale: 1.25 });
        expect(rounded.opacity).toBe(67);
        expect(rounded.contextDepth).toBe(12);
        expect(rounded.maxTokens).toBe(1001);
        expect(rounded.fontScale).toBe(1.25);

        expect(normalizeSettings({ opacity: Number.NaN }).opacity).toBe(DEFAULT_SETTINGS.opacity);
        expect(normalizeSettings({ opacity: Number.POSITIVE_INFINITY }).opacity).toBe(DEFAULT_SETTINGS.opacity);
    });

    test('charEditFields is merged key by key over the default', () => {
        const result = normalizeSettings({ charEditFields: { tags: false, name: 'yes', bogus: true, description: true } });
        expect(result.charEditFields.tags).toBe(false);
        expect(result.charEditFields.description).toBe(true);
        expect(result.charEditFields.name).toBe(DEFAULT_SETTINGS.charEditFields.name);
        expect('bogus' in result.charEditFields).toBe(false);
        expect(result.charEditFields.scenario).toBe(true);
        // A non-object value keeps the whole default.
        expect(normalizeSettings({ charEditFields: 'x' }).charEditFields).toEqual(DEFAULT_SETTINGS.charEditFields);
    });

    test('records are deep-copied, not shared with the input', () => {
        const overrides = { char1: { description: false } };
        const result = normalizeSettings({ charMgrFieldOverrides: overrides, profiles: { a: { maxTokens: 5 } } });
        expect(result.charMgrFieldOverrides).toEqual(overrides);
        expect(result.charMgrFieldOverrides).not.toBe(overrides);
        expect(result.profiles).toEqual({ a: { maxTokens: 5 } });
    });

    test('never mutates the input', () => {
        const raw = { opacity: 1, charEditFields: { tags: false }, charMgrExcluded: ['a'] };
        const snapshot = structuredClone(raw);
        normalizeSettings(raw);
        expect(raw).toEqual(snapshot);
    });

    test('a repeated call is stable', () => {
        const once = normalizeSettings({ opacity: 50, charEditFields: { tags: false } });
        expect(normalizeSettings(once)).toEqual(once);
    });
});

describe('effectiveSettings', () => {
    test('overrides win over globals, including charField_ keys', () => {
        const globals = normalizeSettings({});
        const effective = effectiveSettings(globals, { maxTokens: 100, charField_name: true });
        expect(effective.maxTokens).toBe(100);
        expect(effective.contextDepth).toBe(globals.contextDepth);
        expect(effective['charField_name']).toBe(true);
    });

    test('undefined overrides keeps the globals', () => {
        const globals = normalizeSettings({ maxTokens: 100 });
        expect(effectiveSettings(globals, undefined)).toEqual({ ...globals });
        expect(effectiveSettings(globals, {})).toEqual({ ...globals });
    });
});

describe('isCharFieldIncluded', () => {
    const base = (over: Record<string, unknown> = {}) => effectiveSettings(normalizeSettings(over), undefined);

    test('falls back to charEditFields', () => {
        const settings = base({ charEditFields: { ...DEFAULT_SETTINGS.charEditFields, description: false } });
        expect(isCharFieldIncluded(settings, 'char1', 'description')).toBe(false);
        expect(isCharFieldIncluded(settings, 'char1', 'tags')).toBe(true);
    });

    test('charField_ override beats charEditFields', () => {
        const settings = base({ charEditFields: { ...DEFAULT_SETTINGS.charEditFields, description: false } });
        const withOverride = effectiveSettings(settings, { charField_description: true });
        expect(isCharFieldIncluded(withOverride, 'char1', 'description')).toBe(true);
    });

    test('per-character override wins over everything', () => {
        const settings = effectiveSettings(base({}), {
            charField_description: true,
            charMgrFieldOverrides: { char1: { description: false } },
        });
        expect(isCharFieldIncluded(settings, 'char1', 'description')).toBe(false);
        expect(isCharFieldIncluded(settings, 'char2', 'description')).toBe(true);
    });
});

describe('profiles', () => {
    test('applyProfile copies present keys deeply and keeps the rest', () => {
        const globals = normalizeSettings({ maxTokens: 100, contextDepth: 7 });
        const profile = { maxTokens: 500, charEditFields: { tags: false }, systemPrompt: 'hi' };
        const result = applyProfile(globals, profile);
        expect(result.maxTokens).toBe(500);
        expect(result.contextDepth).toBe(7);
        expect(result.systemPrompt).toBe('hi');
        expect(result.charEditFields.tags).toBe(false);
        expect(result.charEditFields.description).toBe(globals.charEditFields.description);

        (profile.charEditFields as { tags: boolean }).tags = true;
        expect(result.charEditFields.tags).toBe(false);
        expect(result).not.toBe(globals);
        expect(globals.maxTokens).toBe(100);
        expect(globals.systemPrompt).toBe('');
    });

    test('applyProfile ignores keys that are not profile keys', () => {
        const globals = normalizeSettings({});
        const result = applyProfile(globals, { opacity: 42, forceStreaming: 'off' });
        expect(result.opacity).toBe(globals.opacity);
        expect(result.forceStreaming).toBe(globals.forceStreaming);
    });

    test('snapshotProfile round-trips through applyProfile', () => {
        const globals = normalizeSettings({ maxTokens: 321, charEditFields: { name: true } });
        const profile = snapshotProfile(globals);
        expect(profile.maxTokens).toBe(321);
        expect((profile.charEditFields as { name: boolean }).name).toBe(true);
        expect('opacity' in profile).toBe(false);

        const applied = applyProfile(normalizeSettings({}), profile);
        expect(applied.maxTokens).toBe(321);
        expect(applied.charEditFields.name).toBe(true);
    });

    test('snapshotProfile deep-copies', () => {
        const globals = normalizeSettings({ charEditFields: { tags: true } });
        const profile = snapshotProfile(globals);
        (profile.charEditFields as { tags: boolean }).tags = false;
        expect(globals.charEditFields.tags).toBe(true);
    });
});

describe('pruneOverrides', () => {
    const globals: CopilotSettings = normalizeSettings({
        maxTokens: 100,
        includeSystemPrompt: false,
        reasoningTrimStrings: '',
        charEditFields: { ...DEFAULT_SETTINGS.charEditFields, description: false },
    });

    test('drops overrides equal to the globals', () => {
        const result = pruneOverrides(globals, {
            maxTokens: 100,
            includeSystemPrompt: false,
            reasoningTrimStrings: '',
            charField_description: false,
        });
        expect(result).toEqual({});
    });

    test('keeps overrides that differ', () => {
        const result = pruneOverrides(globals, {
            maxTokens: 200,
            includeSystemPrompt: true,
            reasoningTrimStrings: 'x',
            charField_description: true,
            unknownKey: 1,
        });
        expect(result).toEqual({
            maxTokens: 200,
            includeSystemPrompt: true,
            reasoningTrimStrings: 'x',
            charField_description: true,
            unknownKey: 1,
        });
    });

    test('booleans compare strictly, others by String()', () => {
        const result = pruneOverrides(globals, { maxTokens: '100', includeSystemPrompt: 0 });
        expect(result).toEqual({ includeSystemPrompt: 0 });
    });

    test('charField_ global is charEditFields[f] !== false', () => {
        expect(pruneOverrides(globals, { charField_description: true })).toEqual({ charField_description: true });
        expect(pruneOverrides(globals, { charField_description: false })).toEqual({});
        expect(pruneOverrides(globals, { charField_tags: true })).toEqual({});
        expect(pruneOverrides(globals, { charField_tags: false })).toEqual({ charField_tags: false });
    });

    test('objects compare via JSON', () => {
        expect(pruneOverrides(globals, { altGreetingIndices: {} })).toEqual({});
        expect(pruneOverrides(globals, { altGreetingIndices: { c: [1] } })).toEqual({ altGreetingIndices: { c: [1] } });
    });

    test('does not mutate the input', () => {
        const overrides = { maxTokens: 100, includeSystemPrompt: true };
        const snapshot = structuredClone(overrides);
        pruneOverrides(globals, overrides);
        expect(overrides).toEqual(snapshot);
    });
});

describe('completionSound (D48)', () => {
    test("keeps 'none', a preset key or custom_<sound id>; anything else becomes 'none'", () => {
        for (const kept of ['none', ...SOUND_PRESET_KEYS, 'custom_snd_1700000000000_ab12c']) {
            expect(normalizeSettings({ completionSound: kept }).completionSound).toBe(kept);
        }
        for (const dropped of ['beep', 'custom_', 'custom_../x', 'snd_1_abc', 'custom_legacy', 3]) {
            expect(normalizeSettings({ completionSound: dropped }).completionSound).toBe('none');
        }
    });

    test('the presets are the original keys without none', () => {
        expect([...SOUND_PRESET_KEYS]).toEqual(['chime', 'bell', 'soft', 'digital', 'pop']);
        expect(isCompletionSound('pop')).toBe(true);
    });
});
