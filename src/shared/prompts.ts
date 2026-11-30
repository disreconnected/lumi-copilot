// Prompt constants carried over from ST-Copilot src/constants.js (MIT, Copyright (c) 2026 Quaren).
// TODO(phase1-shared): port every prompt constant verbatim (see the brief); these are placeholders.
import type { QuickPrompt } from './settings';

export const DEFAULT_SYSTEM_PROMPT = '';
export const DEFAULT_QUICK_PROMPTS: QuickPrompt[] = [];
/** Assistant acknowledgement after the roleplay context (src/api.js:211). */
export const CONTEXT_ACK = '';
/** Instruction used by Continue (src/api.js:1096). */
export const CONTINUE_PROMPT = '';
