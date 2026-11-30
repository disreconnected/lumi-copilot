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
    lorebookSelectedBooks: string[];
    lorebookExcludedBooks: string[];
    lorebookEntryOverrides: Record<string, boolean>;
    lorebookAIManageEnabled: boolean;
    lorebookManagePrompt: string; // '' = default
    lorebookSTScanDepth: number;
    lorebookCopilotScanDepth: number;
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
    'reasoningTrimStrings',
    'systemPrompt',
    'charEditAIEnabled',
    'charEditPrompt',
    'lorebookAIManageEnabled',
    'lorebookAutoKeyword',
    'lorebookManagePrompt',
    'lorebookSTScanDepth',
    'lorebookCopilotScanDepth',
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

/** Fill missing keys with defaults (deep for charEditFields), clamp numbers, drop unknown types. */
export function normalizeSettings(raw: unknown): CopilotSettings {
    throw new Error('TODO(phase1-shared): normalizeSettings');
}

export function effectiveSettings(globals: CopilotSettings, overrides: Record<string, unknown> | undefined): EffectiveSettings {
    throw new Error('TODO(phase1-shared): effectiveSettings');
}

/** spec Part 4 §4.1.2: charMgrFieldOverrides[charId][field] ?? settings['charField_'+field] ?? charEditFields[field]. */
export function isCharFieldIncluded(settings: EffectiveSettings, characterId: string, field: CharField): boolean {
    throw new Error('TODO(phase1-shared): isCharFieldIncluded');
}

/** Copy a profile's keys into the globals (keys that are undefined in the profile keep the global value). */
export function applyProfile(globals: CopilotSettings, profile: ConfigProfile): CopilotSettings {
    throw new Error('TODO(phase1-shared): applyProfile');
}

/** Snapshot the current globals' PROFILE_KEYS into a profile object (deep copies). */
export function snapshotProfile(globals: CopilotSettings): ConfigProfile {
    throw new Error('TODO(phase1-shared): snapshotProfile');
}

/** Remove overrides whose value equals the global value (spec `_pruneMatchingOverrides`). */
export function pruneOverrides(globals: CopilotSettings, overrides: Record<string, unknown>): Record<string, unknown> {
    throw new Error('TODO(phase1-shared): pruneOverrides');
}
