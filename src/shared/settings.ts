// Settings schema, defaults and merge rules. Keys follow ST-Copilot (spec Part 1 §2.1) minus the dropped features
// (theme engine, backgrounds, wobble, custom endpoint, Summaryception/Evolutia, captioning, author's note).
import { DEFAULT_SYSTEM_PROMPT, DEFAULT_QUICK_PROMPTS } from './prompts';

export interface QuickPrompt {
    id: string;
    label: string;
    icon: string;
    text: string;
}

export type CharField =
    | 'tags'
    | 'description'
    | 'personality'
    | 'scenario'
    | 'first_mes'
    | 'mes_example'
    | 'alternate_greetings'
    | 'system_prompt'
    | 'post_history_instructions'
    | 'creator_notes'
    | 'depth_prompt'
    | 'name';

export interface ConfigProfile {
    [key: string]: unknown;
}

export interface CopilotSettings {
    enabled: boolean;
    // Window and hotkeys
    opacity: number; // % 20-100
    fontScale: number; // multiplier, 0.8-1.5
    hotkey: string; // 'Alt+Shift+C'
    hotkeyEnabled: boolean;
    searchHotkey: string; // 'Ctrl+F'
    searchHotkeyEnabled: boolean;
    ghostModeOpacity: number; // % 15-50
    ghostModeHotkey: string; // 'Alt+Shift+G'
    ghostModeHotkeyEnabled: boolean;
    performanceMode: boolean;
    // Connection and generation
    /** Lumiverse connection profile id; '' = the current connection. */
    connectionProfileId: string;
    maxTokens: number;
    forceStreaming: 'on' | 'off';
    reasoningTrimStrings: string; // newline-separated
    // Context
    contextDepth: number; // roleplay messages, 0-100
    localHistoryLimit: number; // Copilot messages sent as history, 1-500
    /** Include the roleplay preset's system part (from a dry-run assembly). Off by default (runtime-findings). */
    includeSystemPrompt: boolean;
    includeUserPersonality: boolean;
    includeAlternateSwipes: boolean;
    includeHiddenMessages: boolean;
    /** Include Lumiverse's own story summary (chat metadata loom_summary). Replaces the Summaryception integration. */
    includeStorySummary: boolean;
    applyRegexToContext: boolean;
    /** Remove preset author blocks (hidden truths, scene plans, …) from roleplay messages before Copilot reads them. */
    stripHiddenBlocks: boolean;
    /** The block tags removed when stripHiddenBlocks is on (comma separated); '' = DEFAULT_HIDDEN_BLOCK_TAGS. */
    hiddenBlockTags: string;
    autoExpandMacros: boolean;
    systemPrompt: string; // '' = DEFAULT_SYSTEM_PROMPT
    promptPresets: Record<string, string>;
    // Character fields sent to the model (and, in phase 3, editable by it)
    charEditFields: Record<CharField, boolean>;
    charMgrFieldOverrides: Record<string, Partial<Record<CharField, boolean>>>; // by character id
    charMgrExcluded: string[]; // character ids
    altGreetingIndices: Record<string, number[]>; // by character id
    // Quick prompts
    quickPromptsVisible: boolean;
    quickPrompts: QuickPrompt[];
    quickPromptSets: Record<string, QuickPrompt[]>;
    activeQuickPromptSet: string;
    // Profiles (copied into the globals on load; not a merge layer — spec Part 1 §2.3)
    profiles: Record<string, ConfigProfile>;
    activeProfile: string;
    /** 'char_<characterId>' | 'chat_<chatId>' -> profile name */
    profileBindings: Record<string, string>;
    // Later phases (defaults only for now; filled in by the phase that uses them)
    lorebookAutoKeyword: boolean;
    /** Book ids (D15). */
    lorebookSelectedBooks: string[];
    /** Book ids (D15). */
    lorebookExcludedBooks: string[];
    /** Entry id -> force on (true) / force off (false) (D15). */
    lorebookEntryOverrides: Record<string, boolean>;
    lorebookAIManageEnabled: boolean;
    lorebookManagePrompt: string; // '' = default
    lorebookSTScanDepth: number;
    lorebookCopilotScanDepth: number;
    /** Most entries in the Copilot lorebook block (0 = no limit). Port addition, D17. */
    lorebookMaxEntries: number;
    charEditAIEnabled: boolean;
    charEditPrompt: string; // '' = default
    chatEditAIEnabled: boolean;
    chatEditPrompt: string; // '' = default
    memoryEnabled: boolean;
    memoryInject: boolean;
    memoryNotify: boolean;
    memoryManagePrompt: string; // '' = default
    toolsEnabled: boolean;
    toolsMaxRounds: number;
    toolsSystemPrompt: string; // '' = default
    toolsEnabledTools: Record<string, boolean>;
    completionSound: string; // 'none' | preset key | 'custom_<id>'
    completionSoundVolume: number;
    completionSoundOnlyWhenUnfocused: boolean;
    pickerPreviewLines: number;
    pickerPreviewLastLines: number;
}

export const DEFAULT_SETTINGS: CopilotSettings = {
    enabled: true,
    opacity: 95,
    fontScale: 1,
    hotkey: 'Alt+Shift+C',
    hotkeyEnabled: true,
    searchHotkey: 'Ctrl+F',
    searchHotkeyEnabled: true,
    ghostModeOpacity: 15,
    ghostModeHotkey: 'Alt+Shift+G',
    ghostModeHotkeyEnabled: true,
    performanceMode: false,
    connectionProfileId: '',
    maxTokens: 8048,
    forceStreaming: 'on',
    reasoningTrimStrings: '',
    contextDepth: 15,
    localHistoryLimit: 50,
    includeSystemPrompt: false,
    includeUserPersonality: true,
    includeAlternateSwipes: false,
    includeHiddenMessages: false,
    includeStorySummary: true,
    applyRegexToContext: true,
    stripHiddenBlocks: true,
    hiddenBlockTags: '',
    autoExpandMacros: false,
    systemPrompt: '',
    promptPresets: {},
    charEditFields: {
        tags: true,
        description: true,
        personality: true,
        scenario: true,
        first_mes: true,
        mes_example: true,
        alternate_greetings: false,
        system_prompt: true,
        post_history_instructions: true,
        creator_notes: false,
        depth_prompt: true,
        name: false,
    },
    charMgrFieldOverrides: {},
    charMgrExcluded: [],
    altGreetingIndices: {},
    quickPromptsVisible: false,
    quickPrompts: DEFAULT_QUICK_PROMPTS,
    quickPromptSets: {},
    activeQuickPromptSet: '',
    profiles: {},
    activeProfile: '',
    profileBindings: {},
    lorebookAutoKeyword: true,
    lorebookSelectedBooks: [],
    lorebookExcludedBooks: [],
    lorebookEntryOverrides: {},
    lorebookAIManageEnabled: true,
    lorebookManagePrompt: '',
    lorebookSTScanDepth: 5,
    lorebookCopilotScanDepth: 6,
    lorebookMaxEntries: 150,
    charEditAIEnabled: true,
    charEditPrompt: '',
    chatEditAIEnabled: true,
    chatEditPrompt: '',
    memoryEnabled: true,
    memoryInject: true,
    memoryNotify: true,
    memoryManagePrompt: '',
    toolsEnabled: true,
    toolsMaxRounds: 5,
    toolsSystemPrompt: '',
    toolsEnabledTools: {},
    completionSound: 'none',
    completionSoundVolume: 80,
    completionSoundOnlyWhenUnfocused: false,
    pickerPreviewLines: 1,
    pickerPreviewLastLines: 0,
};

/** Keys a configuration profile stores (spec Part 1 §2.3 `_PROFILE_KEYS`, minus dropped ones, plus charEditFields). */
export const PROFILE_KEYS = [
    'connectionProfileId',
    'maxTokens',
    'contextDepth',
    'localHistoryLimit',
    'includeSystemPrompt',
    'includeUserPersonality',
    'includeAlternateSwipes',
    'includeStorySummary',
    'applyRegexToContext',
    'stripHiddenBlocks',
    'hiddenBlockTags',
    'reasoningTrimStrings',
    'systemPrompt',
    'charEditAIEnabled',
    'charEditPrompt',
    'lorebookAIManageEnabled',
    'lorebookAutoKeyword',
    'lorebookManagePrompt',
    'lorebookSTScanDepth',
    'lorebookCopilotScanDepth',
    'lorebookMaxEntries',
    'chatEditAIEnabled',
    'chatEditPrompt',
    'charEditFields',
] as const satisfies readonly (keyof CopilotSettings)[];

/** Keys a session may override (spec Part 1 §2.3 `_OV_EL_MAP`), plus `charField_<field>` keys. */
export const OVERRIDE_KEYS = [
    'contextDepth',
    'maxTokens',
    'localHistoryLimit',
    'reasoningTrimStrings',
    'systemPrompt',
    'connectionProfileId',
    'includeSystemPrompt',
    'includeUserPersonality',
    'includeAlternateSwipes',
    'includeHiddenMessages',
    'includeStorySummary',
    'applyRegexToContext',
    'stripHiddenBlocks',
    'hiddenBlockTags',
    'charEditAIEnabled',
    'charEditPrompt',
    'lorebookAIManageEnabled',
    'lorebookManagePrompt',
    'lorebookAutoKeyword',
    'chatEditAIEnabled',
    'chatEditPrompt',
    'forceStreaming',
    'altGreetingIndices',
] as const satisfies readonly (keyof CopilotSettings)[];

/** Effective settings = globals, then the active session's overrides (shallow, as in the original). */
export type EffectiveSettings = CopilotSettings & Record<string, unknown>;

/** The synthesized completion sounds: the keys of ST-Copilot ui/ui-widgets.js:452 `_SOUND_PRESETS`, without 'none'. */
export const SOUND_PRESET_KEYS = ['chime', 'bell', 'soft', 'digital', 'pop'] as const;
/** An uploaded sound's id (`snd_<ts>_<rand5>`); the setting holds it as `custom_<id>` (D48). */
export const SOUND_ID_RE = /^snd_\d+_[a-z0-9]{1,10}$/;

/** 'none', a preset key, or 'custom_<sound id>'. */
export function isCompletionSound(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    if (value === 'none' || (SOUND_PRESET_KEYS as readonly string[]).includes(value)) return true;
    return value.startsWith('custom_') && SOUND_ID_RE.test(value.slice('custom_'.length));
}

/** Inclusive [min, max] ranges for every numeric setting; integers unless noted. */
const NUMBER_RANGES: Record<string, [number, number]> = {
    opacity: [20, 100],
    fontScale: [0.8, 1.5], // not rounded
    ghostModeOpacity: [15, 50],
    maxTokens: [16, 200000],
    contextDepth: [0, 1000],
    localHistoryLimit: [1, 500],
    lorebookSTScanDepth: [0, 200],
    lorebookCopilotScanDepth: [0, 200],
    lorebookMaxEntries: [0, 5000],
    toolsMaxRounds: [1, 10],
    completionSoundVolume: [0, 100],
    pickerPreviewLines: [1, 20],
    pickerPreviewLastLines: [0, 20],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/** Fill missing keys with defaults (deep for charEditFields), clamp numbers, drop unknown types. */
export function normalizeSettings(raw: unknown): CopilotSettings {
    if (!isPlainObject(raw)) return structuredClone(DEFAULT_SETTINGS);

    const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
    const out = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;

    for (const key of Object.keys(defaults)) {
        if (!(key in raw)) continue;
        const value = raw[key];
        const def = defaults[key];

        if (key === 'charEditFields') {
            if (!isPlainObject(value)) continue;
            const fields = out.charEditFields as Record<string, boolean>;
            for (const field of Object.keys(DEFAULT_SETTINGS.charEditFields)) {
                if (typeof value[field] === 'boolean') fields[field] = value[field] as boolean;
            }
            continue;
        }
        if (key === 'forceStreaming') continue; // handled below

        if (Array.isArray(def)) {
            if (Array.isArray(value)) out[key] = structuredClone(value);
            continue;
        }
        if (isPlainObject(def)) {
            if (isPlainObject(value)) out[key] = structuredClone(value);
            continue;
        }
        if (typeof value !== typeof def) continue;

        if (typeof def === 'number') {
            if (typeof value !== 'number' || !Number.isFinite(value)) continue;
            const range = NUMBER_RANGES[key];
            let n = range ? Math.min(range[1], Math.max(range[0], value)) : value;
            if (key !== 'fontScale') n = Math.round(n);
            out[key] = n;
            continue;
        }
        out[key] = value;
    }

    // Legacy `true`/`'auto'` mean 'on'; 'off' is the only way to force non-streaming.
    out.forceStreaming = raw.forceStreaming === 'off' ? 'off' : 'on';
    if (!isCompletionSound(out.completionSound)) out.completionSound = 'none';

    return out as unknown as CopilotSettings;
}

export function effectiveSettings(globals: CopilotSettings, overrides: Record<string, unknown> | undefined): EffectiveSettings {
    return { ...globals, ...(overrides ?? {}) };
}

/** spec Part 4 §4.1.2: charMgrFieldOverrides[charId][field] ?? settings['charField_'+field] ?? charEditFields[field]. */
export function isCharFieldIncluded(settings: EffectiveSettings, characterId: string, field: CharField): boolean {
    const perChar = settings.charMgrFieldOverrides?.[characterId]?.[field];
    if (typeof perChar === 'boolean') return perChar;
    const override = settings['charField_' + field];
    if (typeof override === 'boolean') return override;
    return !!settings.charEditFields?.[field];
}

/** Copy a profile's keys into the globals (keys that are undefined in the profile keep the global value). */
export function applyProfile(globals: CopilotSettings, profile: ConfigProfile): CopilotSettings {
    const out = { ...globals } as unknown as Record<string, unknown>;
    for (const key of PROFILE_KEYS) {
        const value = profile[key];
        if (value === undefined) continue;
        if (key === 'charEditFields') {
            if (!isPlainObject(value)) continue;
            const merged = structuredClone(globals.charEditFields) as Record<string, unknown>;
            for (const field of Object.keys(value)) {
                const v = value[field];
                if (typeof v === 'boolean') merged[field] = v;
            }
            out.charEditFields = merged;
            continue;
        }
        out[key] = structuredClone(value);
    }
    return out as unknown as CopilotSettings;
}

/** Snapshot the current globals' PROFILE_KEYS into a profile object (deep copies). */
export function snapshotProfile(globals: CopilotSettings): ConfigProfile {
    const source = globals as unknown as Record<string, unknown>;
    const profile: ConfigProfile = {};
    for (const key of PROFILE_KEYS) profile[key] = structuredClone(source[key]);
    return profile;
}

/** Remove overrides whose value equals the global value (spec `_pruneMatchingOverrides`). */
export function pruneOverrides(globals: CopilotSettings, overrides: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const source = globals as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(overrides)) {
        const globalValue = key.startsWith('charField_')
            ? globals.charEditFields?.[key.slice('charField_'.length) as CharField] !== false
            : source[key];
        const same = typeof globalValue === 'boolean'
            ? value === globalValue
            : isPlainObject(value) || isPlainObject(globalValue)
              ? JSON.stringify(value) === JSON.stringify(globalValue)
              : String(value) === String(globalValue);
        if (!same) result[key] = value;
    }
    return result;
}
