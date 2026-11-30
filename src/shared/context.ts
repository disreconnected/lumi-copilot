// Pure prompt assembly. Port of ST-Copilot src/api.js:26-280 (buildSystemContent, assembleMessages,
// formatPayloadAsText) and src/utils/util-text.js `_ensureWrapped` (MIT, Copyright (c) 2026 Quaren).
// The backend gathers the inputs (chat, card, persona, regex already applied); this module only formats.
import type { EffectiveSettings } from './settings';
import type { CharacterInfo, CopilotMessage, LlmMessage, RoleplayMessage } from './types';

export interface ContextInputs {
    settings: EffectiveSettings;
    /** Display name of the user's persona ('User' if unknown). */
    userName: string;
    /** Persona description ('' if none or includeUserPersonality is off). */
    personaText: string;
    /** The chat's character(s). One entry for a 1:1 chat; group chats may have several. */
    characters: CharacterInfo[];
    isGroup: boolean;
    /** Roleplay messages to show, oldest first: the last contextDepth, or the picked ones. Regex already applied. */
    roleplayMessages: RoleplayMessage[];
    /** true when roleplayMessages are hand-picked (changes the roleplay_context attribute). */
    picked: boolean;
    /** Lumiverse story summary, '' if none or disabled. */
    storySummary: string;
    /** Roleplay preset's system text from a dry run, '' if none or disabled. */
    roleplaySystemPrompt: string;
    /** Blocks filled by later phases ('' = omitted): persistent memory, lorebook context, module directives. */
    memoryBlock?: string;
    lorebookBlock?: string;
    moduleBlocks?: string[];
    /** Copilot session history (oldest first). Messages with `pending` or `error` without content are skipped. */
    history: CopilotMessage[];
    /** Extra trailing user turn (Continue prompt, or the inspector's draft); null = none. */
    pendingUserText: string | null;
}

/** Trim, strip one leading <tag> and one trailing </tag> (case-insensitive), re-wrap; '' for blank. */
export function ensureWrapped(text: string, tag: string): string {
    throw new Error('TODO(phase1-shared): ensureWrapped');
}

/** The single system message (spec Part 2 §A.2), using only the parts that exist in Lumiverse. */
export function buildSystemContent(input: ContextInputs): string {
    throw new Error('TODO(phase1-shared): buildSystemContent');
}

/** The full message array (spec Part 2 §A.4/§A.7/§A.8). */
export function assembleMessages(input: ContextInputs): LlmMessage[] {
    throw new Error('TODO(phase1-shared): assembleMessages');
}

/** Human-readable payload for the inspector (src/api.js:267-280). */
export function formatPayloadAsText(messages: LlmMessage[]): string {
    throw new Error('TODO(phase1-shared): formatPayloadAsText');
}

/** Remove each newline-separated trim string from a reply, then trim (reasoningTrimStrings). */
export function applyTrimStrings(text: string, trimStrings: string): string {
    throw new Error('TODO(phase1-shared): applyTrimStrings');
}

/** Join a Continue result onto the existing reply (src/api.js:1077 `_joinContinuation`). */
export function joinContinuation(existing: string, continuation: string): string {
    throw new Error('TODO(phase1-shared): joinContinuation');
}

/** Fallback token estimate when no tokenizer is available: ceil(chars / 3.5). */
export function estimateTokens(content: string | LlmMessage['content']): number {
    throw new Error('TODO(phase1-shared): estimateTokens');
}
