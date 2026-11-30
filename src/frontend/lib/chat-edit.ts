// Pure logic behind the chat edit card (spec Part 4 §4.6.6; design D24, D26-D28).
import type { ChatTarget, ChatValidation } from '../../shared/api';
import { chatChangeResult, chatTargetLabel, type ChatAction, type ChatChange } from '../../shared/chat-changes';
import { stableKey } from './proposals';

/** One pending change on the chat edit card. `validation`: undefined = not checked yet, null = the check itself failed. */
export interface ChatItem {
    id: number;
    change: ChatChange;
    validation?: ChatValidation | null;
    /** Why the last apply failed; cleared by an edit. */
    error?: string;
}

/** A copy that shares nothing mutable with the parsed change. */
export function cloneChatChange(change: ChatChange): ChatChange {
    return {
        ...change,
        msg_indices: change.msg_indices ? [...change.msg_indices] : undefined,
        msg_range: change.msg_range ? [change.msg_range[0], change.msg_range[1]] : undefined,
        patches: change.patches?.map((patch) => ({ ...patch })),
        replacements: change.replacements?.map((patch) => ({ ...patch })),
    };
}

/** The block is lossless JSON, so every field counts. */
export const chatChangeKey = (change: ChatChange): string => stableKey(change);

export const CHAT_ACTION_LABELS: Record<ChatAction, string> = {
    add: 'Add',
    replace: 'Replace',
    overwrite: 'Overwrite',
    prepend: 'Prepend',
    append: 'Append',
    bulk_replace: 'Bulk',
    regex: 'Regex',
    delete: 'Delete',
    hide: 'Hide',
    unhide: 'Unhide',
    rename_chat: 'Rename Chat',
};

/** Badge tone, reusing the lorebook card's classes (`lcp-act-add`, `lcp-act-edit`, `lcp-act-delete`). */
export function chatActionTone(action: ChatAction): 'add' | 'edit' | 'delete' {
    if (action === 'delete') return 'delete';
    return action === 'overwrite' || action === 'bulk_replace' || action === 'regex' ? 'edit' : 'add';
}

/** Actions with a Diff button (design: the chat text actions). */
export const CHAT_DIFF_ACTIONS: ReadonlyArray<ChatAction> = ['replace', 'overwrite', 'prepend', 'append', 'bulk_replace', 'regex'];

/** Why the item is flagged: a failed apply wins over validation. */
export function chatItemWarning(item: Pick<ChatItem, 'validation' | 'error'>): string | null {
    if (item.error) return item.error;
    if (item.validation && !item.validation.ok) return item.validation.error || 'This change cannot be applied.';
    return null;
}

/** An item that failed validation (not one whose check merely failed): Apply is disabled for it. */
export const isChatInvalid = (item: Pick<ChatItem, 'validation' | 'error'>): boolean => !!item.validation && !item.validation.ok;

const flat = (text: string | undefined, max: number): string => {
    const line = (text ?? '').replace(/\r?\n/g, '↵');
    return line.length > max ? `${line.slice(0, max)}…` : line;
};

/** Spec §4.6.6 `buildPreview`. */
export function chatPreview(change: ChatChange): string {
    switch (change.action) {
        case 'rename_chat':
            return `New Name: ${change.name ?? ''}`;
        case 'hide':
            return 'Exclude message(s) from AI prompt context.';
        case 'unhide':
            return 'Include message(s) back into AI context.';
        case 'delete':
            return '';
        case 'replace':
            return (change.patches ?? []).map((patch, i) => `Patch ${i + 1}: "${flat(patch.search, 60)}" → "${flat(patch.replace, 60)}"`).join('\n');
        case 'bulk_replace':
            return (change.replacements ?? []).map((pair) => `"${flat(pair.search, 40)}" → "${flat(pair.replace, 40)}"`).join('\n');
        case 'regex':
            return `Regex: ${change.regex ?? ''}\nReplace: ${change.replace ?? ''}`;
        default:
            return change.content ?? '';
    }
}

/** Spec §4.6.6 target line: the label, plus the role of a single resolved message or of the message to add. */
export function chatTargetLine(change: ChatChange, validation?: ChatValidation | null): string {
    const label = chatTargetLabel(change);
    if (change.action === 'add') return `${label} (${change.role ?? 'assistant'})`;
    const targets = validation?.targets ?? [];
    const single = !change.msg_range && !(change.msg_indices && change.msg_indices.length) && targets.length === 1;
    if (single && ['replace', 'overwrite', 'prepend', 'append', 'delete'].includes(change.action)) return `${label} (${targets[0].role})`;
    return label;
}

export const CHAT_DIFF_SEPARATOR = `\n${'—'.repeat(30)}\n`;

const ROLE_WORDS: Record<ChatTarget['role'], string> = { user: 'User', assistant: 'Assistant', system: 'System' };

/**
 * Spec §4.6.6 Diff: the stored text of each target against `chatChangeResult`. Only changed messages count unless
 * there is a single target; several are written as `[Message #i]` blocks joined by a separator.
 */
export function chatDiff(change: ChatChange, targets: readonly ChatTarget[]): { title: string; original: string; modified: string } | { note: string } {
    if (!targets.length) return { note: 'Message(s) not found. The chat may have changed since this proposal was written.' };
    const rows = targets.map((target) => ({ target, result: chatChangeResult(change, target.content) }));
    const changed = rows.filter((row) => row.result.content !== row.target.content);
    if (!changed.length) return { note: 'No changes would be made to these messages.' };
    const shown = targets.length === 1 ? rows : changed;
    const several = shown.length > 1;
    const block = (index: number, text: string) => (several ? `[Message #${index}]\n${text}` : text);
    return {
        title: several ? `Diff: Messages [${shown.map((row) => row.target.index).join(', ')}]` : `Diff: ${ROLE_WORDS[shown[0].target.role]} message #${shown[0].target.index}`,
        original: shown.map((row) => block(row.target.index, row.target.content)).join(CHAT_DIFF_SEPARATOR),
        modified: shown.map((row) => block(row.target.index, row.result.content)).join(CHAT_DIFF_SEPARATOR),
    };
}

/** "3, 1, x, 3" → [1, 3]: integers only, no duplicates, ascending (the panel re-reads it on every keystroke). */
export function parseIndexList(text: string): number[] {
    const indices = text
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d+$/.test(part))
        .map(Number);
    return [...new Set(indices)].sort((a, b) => a - b);
}

/** The edit that writes a message index: empty or invalid text removes it (D27: an add without one appends). */
export function indexPatch(text: string): Pick<ChatChange, 'msg_index'> {
    const trimmed = text.trim();
    return /^\d+$/.test(trimmed) ? { msg_index: Number(trimmed) } : { msg_index: undefined };
}

/** Toast after a chat edit resolve (original wording, spec §4.6.4). */
export const chatAppliedToast = (count: number): string | null => (count > 0 ? `[ChatEdit] ${count} change(s) applied.` : null);
