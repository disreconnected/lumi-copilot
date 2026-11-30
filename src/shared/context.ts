// Pure prompt assembly. Port of ST-Copilot src/api.js:26-280 (buildSystemContent, assembleMessages,
// formatPayloadAsText) and src/utils/util-text.js `_ensureWrapped` (MIT, Copyright (c) 2026 Quaren).
// The backend gathers the inputs (chat, card, persona, regex already applied); this module only formats.
// Differences from the original, on purpose: no author's note, no Summaryception/Evolutia, no ST system prompt
// (a roleplay preset system text takes its place); Lumiverse's story summary goes where the Summaryception summary was.
import type { EffectiveSettings, CharField } from './settings';
import { isCharFieldIncluded } from './settings';
import { CONTEXT_ACK, DEFAULT_SYSTEM_PROMPT } from './prompts';
import type { CharacterInfo, CopilotMessage, LlmMessage, RoleplayMessage } from './types';
import { buildHistoryContext, guessHistoryCategory } from './lb-changes';
import { mergeAttachmentContent } from './attachments';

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
    /** Stored attachment bodies by id (data URL or text); a missing id is sent as "not available" (D46). */
    attachmentBodies?: Map<string, string>;
    /** Extra trailing user turn (Continue prompt, or the inspector's draft); null = none. */
    pendingUserText: string | null;
}

/** The inline reminder appended to <modules> (src/api.js:97). */
const MODULES_REMINDER =
    '\n\n[SYSTEM REMINDER: If you intend to modify anything you MUST write the appropriate structured markdown block containing your instructions. The system strictly relies on these blocks to parse and apply your changes automatically. Simply describing your changes in plain text without outputting the corresponding markdown block will result in failure to apply them.]';

/** Same escaping as ST-Copilot `escHtml` (src/utils/util-dom.js:3-5). */
function escapeAttribute(value: string): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/** Trim, strip one leading <tag> and one trailing </tag> (case-insensitive), re-wrap; '' for blank. */
export function ensureWrapped(text: string, tag: string): string {
    if (!text || !text.trim()) return '';
    let t = text.trim();
    t = t.replace(new RegExp(`^<${tag}>\\s*`, 'i'), '');
    t = t.replace(new RegExp(`\\s*</${tag}>$`, 'i'), '');
    return `<${tag}>\n${t}\n</${tag}>`;
}

/** One character's `<character name="…">` block, fields gated per character (spec A.5). */
function buildCharacterBlock(settings: EffectiveSettings, char: CharacterInfo): string {
    const include = (field: CharField) => isCharFieldIncluded(settings, char.id, field);
    const parts: string[] = [];

    if (include('tags') && char.tags.length) parts.push(`<tags>\n${char.tags.join(', ')}\n</tags>`);
    if (include('system_prompt') && char.system_prompt) {
        parts.push(`<character_system_prompt_override>\n${char.system_prompt}\n</character_system_prompt_override>`);
    }
    if (include('post_history_instructions') && char.post_history_instructions) {
        parts.push(`<post_history_instructions>\n${char.post_history_instructions}\n</post_history_instructions>`);
    }
    if (include('creator_notes') && char.creator_notes) {
        parts.push(`<creator_notes>\n${char.creator_notes}\n</creator_notes>`);
    }
    if (include('depth_prompt') && char.depth_prompt) {
        parts.push(`<character_note>\n${char.depth_prompt}\n</character_note>`);
    }

    const simple: [CharField, string][] = [
        ['description', char.description],
        ['personality', char.personality],
        ['scenario', char.scenario],
        ['first_mes', char.first_mes],
        ['mes_example', char.mes_example],
    ];
    for (const [field, value] of simple) {
        if (include(field) && value) parts.push(`<${field}>\n${value}\n</${field}>`);
    }

    if (include('alternate_greetings') && char.alternate_greetings.length) {
        const configured = settings.altGreetingIndices?.[char.id];
        const indices = Array.isArray(configured) ? configured : char.alternate_greetings.map((_, i) => i);
        const filtered = indices.filter((i) => i >= 0 && i < char.alternate_greetings.length);
        if (filtered.length) {
            const greetings = filtered
                .map((i) => `  <greeting id="${i + 1}">\n${char.alternate_greetings[i]}\n  </greeting>`)
                .join('\n');
            parts.push(`<alternate_greetings>\n${greetings}\n</alternate_greetings>`);
        }
    }

    if (!parts.length) return '';
    return `<character name="${escapeAttribute(char.name)}">\n${parts.join('\n\n')}\n</character>`;
}

/** `<characters>…</characters>` for every non-excluded character ('' when none). */
function buildCharacterContextBlock(settings: EffectiveSettings, characters: CharacterInfo[]): string {
    const excluded = new Set(settings.charMgrExcluded ?? []);
    const blocks = characters
        .filter((char) => !excluded.has(char.id))
        .map((char) => buildCharacterBlock(settings, char))
        .filter(Boolean);
    if (!blocks.length) return '';
    return `<characters>\n${blocks.join('\n\n')}\n</characters>`;
}

/** The single system message (spec Part 2 §A.2), using only the parts that exist in Lumiverse. */
export function buildSystemContent(input: ContextInputs): string {
    const settings = input.settings;
    const rawPrompt =
        typeof settings.systemPrompt === 'string' && settings.systemPrompt.trim() ? settings.systemPrompt : DEFAULT_SYSTEM_PROMPT;
    const parts = [ensureWrapped(rawPrompt, 'system_prompt')];

    if (input.roleplaySystemPrompt) {
        parts.push(`\n\n<roleplay_system_prompt>\n${input.roleplaySystemPrompt}\n</roleplay_system_prompt>`);
    }

    if (input.isGroup && input.characters.length > 1) {
        const names = input.characters.map((char) => char.name).filter(Boolean);
        if (names.length) {
            parts.push(
                `\n<chat_group_members>\nThats chat with multiple characters. Current group members: ${names.join(', ')}\n</chat_group_members>`,
            );
        }
    }

    if (input.memoryBlock) parts.push(input.memoryBlock);
    if (input.lorebookBlock) parts.push(input.lorebookBlock);

    const characterXml = buildCharacterContextBlock(settings, input.characters);
    if (input.isGroup) {
        if (characterXml) parts.push('\n\n' + characterXml);
    } else {
        const name = input.characters[0]?.name || 'Character';
        let inner = `Name: ${name}\n`;
        if (characterXml) inner += '\n' + characterXml;
        parts.push(`\n\n<character_information>\n${inner}\n</character_information>`);
    }

    let personaInner = `Name: ${input.userName || 'User'}`;
    if (input.personaText) personaInner += `\n${input.personaText}`;
    parts.push(`\n\n<{{user}}_persona>\n${personaInner}\n</{{user}}_persona>`);

    const modules = (input.moduleBlocks ?? []).map((block) => block.trim()).filter(Boolean);
    if (modules.length > 0) {
        parts.push(`\n\n<modules>\n${modules.join('\n\n')}${MODULES_REMINDER}\n</modules>`);
    }

    return parts.join('\n');
}

/** `<msg>` blocks for the visible roleplay messages, with the alternate swipes of the last assistant one. */
function formatRoleplayBlock(messages: RoleplayMessage[], includeAlternateSwipes: boolean): string {
    const contents = messages.map((message) => message.content);

    if (includeAlternateSwipes) {
        for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].role !== 'assistant') continue;
            const message = messages[i];
            if (message.swipes.length > 1) {
                let swipesXml = '<alternate_swipes>\n';
                message.swipes.forEach((text, index) => {
                    if (index === message.swipeId || !text) return;
                    swipesXml += `<swipe index="${index}">\n${text}\n</swipe>\n`;
                });
                swipesXml += '</alternate_swipes>\n';
                contents[i] = swipesXml + contents[i];
            }
            break;
        }
    }

    return messages
        .map((message, i) => `<msg index="${message.index}" role="${message.role}">\n${contents[i]}\n</msg>`)
        .join('\n\n');
}

/** The full message array (spec Part 2 §A.4/§A.7/§A.8). */
export function assembleMessages(input: ContextInputs): LlmMessage[] {
    const settings = input.settings;
    const messages: LlmMessage[] = [{ role: 'system', content: buildSystemContent(input) }];

    const hasRoleplayContext = (settings.contextDepth > 0 || input.picked) && input.roleplayMessages.length > 0;
    if (hasRoleplayContext) {
        const visible = input.roleplayMessages.filter((message) => !message.hidden || settings.includeHiddenMessages);
        const block = formatRoleplayBlock(visible, settings.includeAlternateSwipes);
        const summaryText = input.storySummary
            ? `\n<summary_context>\n${input.storySummary}\n</summary_context>\n\n`
            : '';
        const attribute = input.picked
            ? `picked_messages="${visible.length}"`
            : `last_messages="${visible.length}"`;
        messages.push({
            role: 'user',
            content: `<roleplay_context ${attribute}>\n${summaryText}${block}\n\n</roleplay_context>`,
        });
        messages.push({ role: 'assistant', content: CONTEXT_ACK });
    }

    const limit = Math.max(1, Math.floor(settings.localHistoryLimit) || 50);
    for (const message of input.history.slice(-limit)) {
        if (message.pending === true) continue;
        if (message.error && !message.content) continue;
        // api.js:219-230: a message's files and images are sent again on every turn (D46).
        const content = message.attachments?.length
            ? mergeAttachmentContent(
                  message.content,
                  message.attachments.map((attachment) => ({ attachment, body: input.attachmentBodies?.get(attachment.id) ?? null })),
              )
            : message.content;
        messages.push({ role: message.role === 'system' ? 'user' : message.role, content });

        // Spec A.8: proposal outcomes recorded on the active swipe (or the message, without swipes) are re-sent
        // as an extra user turn, so the model knows the outcome without re-emitting the block.
        const lines = message.swipes?.length
            ? message.swipes[message.swipeIndex ?? 0]?.historyLines
            : message.historyLines;
        // One notification per run of lines of the same category.
        let run: string[] = [];
        (lines ?? []).forEach((line, i, all) => {
            run.push(line);
            const category = guessHistoryCategory(line);
            if (i === all.length - 1 || guessHistoryCategory(all[i + 1]) !== category) {
                messages.push({ role: 'user', content: buildHistoryContext(run, category) });
                run = [];
            }
        });
    }

    if (input.pendingUserText) messages.push({ role: 'user', content: input.pendingUserText });

    return messages;
}

/** Human-readable payload for the inspector (src/api.js:267-280). */
export function formatPayloadAsText(messages: LlmMessage[]): string {
    return messages
        .map((message) => {
            const label = message.role === 'system' ? '■ SYSTEM' : message.role === 'user' ? '▶ USER' : '◀ ASSISTANT';
            let content: string;
            if (Array.isArray(message.content)) {
                content = message.content
                    .map((part) => {
                        if (part.type === 'text') return part.text;
                        if (part.type === 'image_url') return '[Image Base64 Attached]';
                        return '[Unknown Block]';
                    })
                    .join('\n');
            } else {
                content = message.content;
            }
            return `${label}\n${'─'.repeat(50)}\n${content}`;
        })
        .join('\n\n');
}

/** Remove each newline-separated trim string from a reply, then trim (reasoningTrimStrings). */
export function applyTrimStrings(text: string, trimStrings: string): string {
    let result = text;
    const lines = (trimStrings || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    for (const line of lines) result = result.split(line).join('');
    return result.trim();
}

/** Join a Continue result onto the existing reply (src/api.js:1077 `_joinContinuation`). */
export function joinContinuation(existing: string, continuation: string): string {
    if (!continuation) return existing;
    const trimmed = existing.trimEnd();
    const needsSpace = /[\w.,!?;:'")\]}>]$/.test(trimmed);
    return trimmed + (needsSpace ? ' ' : '') + continuation;
}

/** Tokens counted for one image part (a flat guess, D46). */
export const IMAGE_TOKENS = 1000;

/** Fallback token estimate when no tokenizer is available: ceil(chars / 3.5), plus IMAGE_TOKENS per image. */
export function estimateTokens(content: string | LlmMessage['content']): number {
    if (!content) return 0;
    const images = Array.isArray(content) ? content.filter((part) => part.type === 'image_url').length * IMAGE_TOKENS : 0;
    const text = Array.isArray(content)
        ? content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
        : content;
    return images + (text ? Math.ceil(text.length / 3.5) : 0);
}
