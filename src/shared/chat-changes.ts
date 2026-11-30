// Chat edit proposals (spec Part 4 §4.6, docs/phase3-design.md). Pure functions only.
// Port of ST-Copilot src/features/feature-chatedit-engine.js:6-122,153-179, src/features/feature-chatedit-ui.js:12-33,251-268
// (MIT, Copyright (c) 2026 Quaren).

import { applySearchReplaceToField } from './anchor';
import { repairJSON } from './lb-changes';
import type { HistoryStatus } from './lb-changes';
import { CHAT_EDIT_FORMAT_BLOCK, DEFAULT_CHAT_EDIT_DIRECTIVE } from './prompts';
import type { EffectiveSettings } from './settings';

export type ChatAction =
    | 'replace'
    | 'overwrite'
    | 'prepend'
    | 'append'
    | 'bulk_replace'
    | 'regex'
    | 'delete'
    | 'add'
    | 'hide'
    | 'unhide'
    | 'rename_chat';

export interface ChatPatch {
    search: string;
    replace: string;
    anchor?: string;
}

export interface ChatChange {
    action: ChatAction;
    /** Exact index_in_chat (D26). For add: insert before the message with this index; absent = append (D27). */
    msg_index?: number;
    msg_indices?: number[];
    /** Inclusive; every existing index in [start, end]. */
    msg_range?: [number, number];
    /** Accepted by the sanitizer, never resolved (spec 4.6.3). */
    msg_id?: unknown;
    content?: string;
    role?: 'user' | 'assistant' | 'system';
    patches?: ChatPatch[];
    replacements?: ChatPatch[];
    regex?: string;
    replace?: string;
    name?: string;
}

const CHAT_ACTIONS: readonly string[] = [
    'replace',
    'overwrite',
    'prepend',
    'append',
    'bulk_replace',
    'regex',
    'delete',
    'add',
    'hide',
    'unhide',
    'rename_chat',
];

/** Normalise the search half of a patch (`search || anchor`); null when neither is present (engine.js:79-85,91-97). */
function normalizePatch(raw: unknown): ChatPatch | null {
    if (!raw || typeof raw !== 'object') return null;
    const patch = raw as Record<string, unknown>;
    const search = patch.search || patch.anchor;
    if (search === undefined) return null;
    // Only `search` is normalised; every other field is kept as parsed (the block is lossless).
    return { ...patch, search } as unknown as ChatPatch;
}

/** Validate and normalise parsed changes on copies (engine.js:52-102, spec 4.6.3), with D27 (no 99999 default). */
export function sanitizeChatChanges(raw: unknown): ChatChange[] | null {
    if (!Array.isArray(raw)) return null;
    const valid: ChatChange[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const c = item as Record<string, unknown>;
        if (!CHAT_ACTIONS.includes(c.action as string)) continue;

        if (c.action === 'rename_chat') {
            if (typeof c.name !== 'string' || !c.name.trim()) continue;
            valid.push({ ...c } as unknown as ChatChange);
            continue;
        }

        const change = { ...c } as unknown as ChatChange & Record<string, unknown>;

        if (c.msg_indices !== undefined) {
            let indices: unknown = c.msg_indices;
            if (typeof indices === 'string') {
                indices = indices
                    .split(',')
                    .map((s) => parseInt(s.trim()))
                    .filter((n) => !isNaN(n));
            }
            if (!Array.isArray(indices) || !indices.length) delete change.msg_indices;
            else change.msg_indices = [...new Set(indices as number[])].sort((a, b) => a - b);
        }

        if (c.action === 'add') {
            // D27: no 99999 default — an absent msg_index means "append".
            if (!change.role) change.role = 'assistant';
        } else if (c.action === 'bulk_replace' || c.action === 'hide' || c.action === 'unhide') {
            if (
                c.action === 'bulk_replace' &&
                (!Array.isArray(c.replacements) ||
                    (!Array.isArray(change.msg_range) && !Array.isArray(change.msg_indices)))
            ) {
                continue;
            }
            if (c.action === 'bulk_replace') {
                change.replacements = (c.replacements as unknown[])
                    .map((r: unknown) => normalizePatch(r))
                    .filter((r): r is ChatPatch => r !== null);
            }
        } else {
            if (
                change.msg_index === undefined &&
                change.msg_id === undefined &&
                change.msg_range === undefined &&
                !change.msg_indices
            ) {
                continue;
            }
        }

        if (c.action === 'replace' && Array.isArray(c.patches)) {
            change.patches = c.patches
                .map((p: unknown) => normalizePatch(p))
                .filter((p): p is ChatPatch => p !== null);
        }

        valid.push(change as unknown as ChatChange);
    }
    return valid.length ? valid : null;
}

/** Parse the first chat-changes block (engine.js:32-50, spec 4.6.3). */
export function parseChatChangesFromText(text: string): ChatChange[] | null {
    let raw: string | null = null;
    const strict = text.match(/```chat-changes\s*([\s\S]*?)```/);
    if (strict) {
        raw = strict[1].trim();
    } else {
        const open = text.match(/```chat-changes\s*([\s\S]*?)(?=```|$)/);
        if (open) raw = open[1].trim();
    }
    if (!raw) return null;

    try {
        const data = JSON.parse(raw) as { changes?: unknown };
        if (Array.isArray(data.changes)) return sanitizeChatChanges(data.changes);
    } catch {
        // fall through to the repair attempt
    }
    try {
        const data = JSON.parse(repairJSON(raw)) as { changes?: unknown };
        if (Array.isArray(data.changes)) return sanitizeChatChanges(data.changes);
    } catch {
        // no further attempt
    }
    return null;
}

/** Remove every chat-changes block, closed or not (engine.js:104-106). */
export function stripChatChangesBlock(text: string): string {
    return text
        .replace(/```chat-changes[\s\S]*?```/g, '')
        .replace(/```chat-changes[\s\S]*/g, '')
        .trim();
}

/** Rebuild a block for the pending changes (engine.js:108-111); lossless JSON. */
export function reconstructChatChangesBlock(changes: ChatChange[]): string {
    if (!changes.length) return '';
    return '```chat-changes\n{"changes": ' + JSON.stringify(changes, null, 2) + '}\n```';
}

/**
 * Target indices among `existing` (the chat's index_in_chat values). msg_indices are taken as given, a msg_range
 * expands to every existing index in [a, b], msg_index must exist exactly. msg_id is never resolved (spec 4.6.3).
 */
export function resolveTargets(change: ChatChange, existing: number[]): { found: number[]; missing: number[] } {
    const set = new Set(existing);
    const found: number[] = [];
    const missing: number[] = [];

    if (Array.isArray(change.msg_indices) && change.msg_indices.length) {
        // Each message once, so a repeated index never edits or deletes twice.
        for (const i of new Set(change.msg_indices)) (set.has(i) ? found : missing).push(i);
        return { found, missing };
    }
    if (Array.isArray(change.msg_range)) {
        const [a, b] = change.msg_range;
        return { found: existing.filter((i) => i >= a && i <= b), missing: [] };
    }
    if (typeof change.msg_index === 'number') {
        (set.has(change.msg_index) ? found : missing).push(change.msg_index);
        return { found, missing };
    }
    return { found, missing };
}

/** "/body/flags" → that regex; a bare pattern → global (engine.js:289-290, ui.js:206-207). */
export function parseRegex(source: string): RegExp | null {
    try {
        const m = source.match(/^\/([\s\S]+)\/([a-z]*)$/i);
        return m ? new RegExp(m[1], m[2]) : new RegExp(source, 'g');
    } catch {
        return null;
    }
}

/** New text of one message (spec 4.6.4, ui.js:185-213 `getChatChangeResult`, with D24's matched flag). */
export function chatChangeResult(change: ChatChange, content: string): { content: string; matched: boolean } {
    const text = content;
    if (change.action === 'overwrite') return { content: change.content || '', matched: true };
    if (change.action === 'prepend') return { content: (change.content || '') + text, matched: true };
    if (change.action === 'append') return { content: text + (change.content || ''), matched: true };

    if (change.action === 'replace') {
        let current = text;
        for (const p of change.patches || []) {
            const r = applySearchReplaceToField(current, p.search || p.anchor || '', p.replace || '');
            if (!r.matched) return { content: text, matched: false };
            current = r.result;
        }
        return { content: current, matched: true };
    }

    if (change.action === 'bulk_replace') {
        let current = text;
        let matched = false;
        for (const p of change.replacements || []) {
            const r = applySearchReplaceToField(current, p.search || p.anchor || '', p.replace || '');
            if (r.matched) {
                current = r.result;
                matched = true;
            }
        }
        return { content: current, matched };
    }

    if (change.action === 'regex') {
        const re = parseRegex(change.regex || '');
        if (!re || !re.test(text)) return { content: text, matched: false };
        return { content: text.replace(re, change.replace || ''), matched: true };
    }

    return { content: text, matched: true };
}

/**
 * D26: shift a not-yet-applied change after an add inserted at index `at` (every index ≥ at moves +1). `existing` is
 * the chat's indices before the insert: a range that the insert point falls inside becomes the list of the messages
 * it held, so it does not grow to cover the new message.
 */
export function shiftAfterInsert(change: ChatChange, at: number, existing: number[]): ChatChange {
    const out: ChatChange = { ...change };
    const up = (i: number) => (i >= at ? i + 1 : i);
    if (typeof change.msg_index === 'number') out.msg_index = up(change.msg_index);
    if (Array.isArray(change.msg_indices)) out.msg_indices = change.msg_indices.map(up);
    if (Array.isArray(change.msg_range)) {
        const [a, b] = change.msg_range;
        if (a < at && at <= b && !(Array.isArray(change.msg_indices) && change.msg_indices.length)) {
            delete out.msg_range;
            out.msg_indices = existing.filter((i) => i >= a && i <= b).map(up);
        } else {
            out.msg_range = [up(a), up(b)];
        }
    }
    return out;
}

/** Spec 4.6.6 `updateTargetDesc` without the role part (ui.js:251-268). */
export function chatTargetLabel(change: ChatChange): string {
    if (change.action === 'rename_chat') return 'Current chat';
    if (change.action === 'add') {
        return typeof change.msg_index === 'number' ? `Insert at #${change.msg_index}` : 'Append at end';
    }
    if (Array.isArray(change.msg_indices) && change.msg_indices.length) {
        return `msgs [${change.msg_indices.join(', ')}]`;
    }
    if (['bulk_replace', 'regex', 'hide', 'unhide'].includes(change.action)) {
        return change.msg_range
            ? `msgs [${change.msg_range[0]}–${change.msg_range[1]}]`
            : `msg #${change.msg_index}`;
    }
    return `msg #${change.msg_index ?? '?'}`;
}

/** One history line, no HTML escaping (engine.js:153-179, ui.js:12-33, spec 4.6.5). */
export function formatChatHistoryLine(change: ChatChange, status: HistoryStatus, affected?: number): string {
    const icon = status === 'Accepted' ? '✓' : status === 'Rejected' ? '✕' : '·';
    const statusText = status === 'Accepted' ? 'ACCEPTED' : status === 'Rejected' ? 'REJECTED' : 'DISMISSED';

    let target = `\`#${change.msg_index ?? (change.msg_id as string | number | undefined) ?? '?'}\``;
    if (Array.isArray(change.msg_range)) target = `[${change.msg_range[0]}–${change.msg_range[1]}]`;
    if (Array.isArray(change.msg_indices) && change.msg_indices.length) target = `[${change.msg_indices.join(', ')}]`;
    const extras = affected !== undefined ? ` (${affected} affected)` : '';

    return `${icon} **${statusText}**: \`${change.action}\` on message ${target}${extras}`;
}

/** Spec 4.6.1 (engine.js:6-30). `visibleIndices` is what the model was shown, as index_in_chat values. */
export function buildChatEditInstructions(
    settings: EffectiveSettings,
    visibleIndices: number[],
    chatName: string,
): string {
    if (!settings.chatEditAIEnabled) return '';

    const activeChatIds = visibleIndices.map((i) => `#${i}`).join(', ') || 'none';
    const base = (settings.chatEditPrompt || DEFAULT_CHAT_EDIT_DIRECTIVE.trim())
        .replace('{{chat_edit_format}}', CHAT_EDIT_FORMAT_BLOCK)
        .replace('{{active_chat_ids}}', activeChatIds);
    const chatNameNote = `\nCurrent chat name: "${chatName || 'unknown'}"`;

    return `<chat_messages_editing>\n${base}${chatNameNote}\n</chat_messages_editing>`;
}
