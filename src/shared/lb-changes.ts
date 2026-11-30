// Lorebook proposal blocks: parser, repair, strip/rebuild, history lines. Port of ST-Copilot
// src/features/feature-lorebook-engine.js:445-518 and feature-lorebook-ui.js:14-17,146-165, src/api.js:104-127
// (MIT, Copyright (c) 2026 Quaren). Spec: docs/st-copilot-spec.md Part 3 §3.3, §3.5; design: docs/phase2-design.md.

import { applySearchReplaceToField } from './anchor';

export type LbAction = 'add' | 'edit' | 'patch' | 'prepend' | 'append' | 'delete';

const LB_ACTIONS: readonly string[] = ['add', 'edit', 'patch', 'prepend', 'append', 'delete'];

export interface LbPatch {
    search: string;
    replace: string;
}

export interface LbChange {
    action: LbAction;
    worldName?: string;
    /** Entry id (D15). */
    uid?: string;
    name?: string;
    originalName?: string;
    /** null/undefined = keep the current keys. */
    triggers?: string[] | null;
    content?: string;
    constant?: boolean;
    patches?: LbPatch[];
    outlet?: boolean;
    outlet_name?: string;
    position?: number;
    group?: string;
}

/** Remove trailing commas and close unclosed brackets (util-text.js:3-24, spec §3.3.3). */
export function repairJSON(raw: string): string {
    let s = raw;
    s = s.replace(/,\s*([\}\]])/g, '$1');
    // The original's per-string-literal pass cannot capture a bare `"`, so it is a no-op (spec §3.3.3 b); omitted.
    const opens = (s.match(/[\[{]/g) ?? []).length;
    const closes = (s.match(/[\]\}]/g) ?? []).length;
    if (opens > closes) {
        const stack: string[] = [];
        for (const ch of s) {
            if (ch === '{') stack.push('}');
            else if (ch === '[') stack.push(']');
            else if (ch === '}' || ch === ']') stack.pop();
        }
        s += stack.reverse().join('');
    }
    return s;
}

/** Git-conflict patch string → {search, replace}; null when it does not match (feature-lorebook-engine.js:445-448). */
function parseDiffPatch(str: string): LbPatch | null {
    const m = str.match(/<<<<<<< (?:SEARCH|ANCHOR)\r?\n([\s\S]*?)\r?\n=+\r?\n([\s\S]*?)\r?\n>>>>>>> REPLACE/);
    return m ? { search: m[1], replace: m[2] } : null;
}

/** Validate and normalise parsed changes, returning new objects (feature-lorebook-engine.js:450-476, spec §3.3.2). */
export function sanitizeLBChanges(raw: unknown): LbChange[] | null {
    if (!Array.isArray(raw)) return null;
    const valid: LbChange[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const c = item as Record<string, unknown>;
        if (!LB_ACTIONS.includes(c.action as string)) continue;
        if (!c.worldName && !c.name && c.uid == null) continue;

        const change = { ...c } as unknown as LbChange;
        change.action = c.action as LbAction;

        if (change.uid != null) change.uid = String(change.uid);

        if (c.triggers === 'original' || c.triggers === 'keep' || c.triggers === undefined || c.triggers === null) {
            change.triggers = null;
        } else if (!Array.isArray(c.triggers)) {
            change.triggers = String(c.triggers)
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
        }

        if (c.constant !== undefined) change.constant = !!c.constant;

        if (change.action === 'patch' && Array.isArray(c.patches)) {
            change.patches = c.patches
                .map((p: unknown): LbPatch | null => {
                    if (typeof p === 'string') return parseDiffPatch(p);
                    if (p && typeof p === 'object') {
                        const patch = p as Record<string, unknown>;
                        const search = patch.search || patch.anchor;
                        // Dropped only when both are undefined (spec §3.3.2); null is kept as ''.
                        if (search !== undefined) {
                            return { search: String(search ?? ''), replace: String(patch.replace ?? '') };
                        }
                    }
                    return null;
                })
                .filter((p): p is LbPatch => p !== null);
        }

        valid.push(change);
    }
    return valid.length ? valid : null;
}

/** Parse the first lorebook-changes block (feature-lorebook-engine.js:478-511, spec §3.3.3). */
export function parseLBChangesFromText(text: string): LbChange[] | null {
    let raw: string | null = null;
    const strict = text.match(/```lorebook-changes\s*([\s\S]*?)```/);
    if (strict) {
        raw = strict[1].trim();
    } else {
        const open = text.match(/```lorebook-changes\s*([\s\S]*?)(?=```|$)/);
        if (open) raw = open[1].trim();
    }
    if (!raw) return null;

    try {
        const data = JSON.parse(raw) as { changes?: unknown };
        if (Array.isArray(data.changes)) return sanitizeLBChanges(data.changes);
    } catch {
        // fall through to the repair attempt
    }
    try {
        const data = JSON.parse(repairJSON(raw)) as { changes?: unknown };
        if (Array.isArray(data.changes)) return sanitizeLBChanges(data.changes);
    } catch {
        // attempt C is equivalent to A (spec §3.3.3 step 4) and is omitted
    }
    return null;
}

/** Remove every lorebook-changes block, closed or not (feature-lorebook-engine.js:513-518). */
export function stripLBChangesBlock(text: string): string {
    return text
        .replace(/```lorebook-changes[\s\S]*?```/g, '')
        .replace(/```lorebook-changes[\s\S]*/g, '')
        .trim();
}

/** Rebuild a block for the pending changes (feature-lorebook-ui.js:14-17). */
export function reconstructLBChangesBlock(changes: LbChange[]): string {
    if (!changes.length) return '';
    return '```lorebook-changes\n{"changes": ' + JSON.stringify(changes, null, 2) + '}\n```';
}

export type HistoryStatus = 'Accepted' | 'Rejected' | 'Dismissed';

const ACTION_ICONS: Record<string, string> = { add: '✚', edit: '✎', patch: '✂', delete: '✕' };

/** One history line, no HTML escaping (feature-lorebook-ui.js:150-157, spec §3.5.5). */
export function formatHistoryLine(change: LbChange, status: HistoryStatus, bookName?: string): string {
    const statusIcon = status === 'Accepted' ? '✓' : status === 'Rejected' ? '✕' : '·';
    const actionText = status === 'Accepted' ? 'ACCEPTED' : status === 'Rejected' ? 'REJECTED' : 'DISMISSED (ignored)';
    const act = (change.action || 'edit').toUpperCase();
    const name = change.name || change.originalName || `Entry #${change.uid || '?'}`;
    return `${statusIcon} **${actionText}**: ${ACTION_ICONS[change.action] || '·'} ${act} "${name}" in \`${bookName ?? change.worldName ?? '?'}\``;
}

export type HistoryCategory = 'lorebook_changes' | 'character_card_changes' | 'chat_messages_edits';

/** Category guess from the first history line (src/api.js:231-242, spec A.8). */
export function guessHistoryCategory(firstLine: string): HistoryCategory {
    if (
        firstLine.includes('Character') ||
        firstLine.includes('Tags') ||
        firstLine.includes('Description') ||
        firstLine.includes('Personality')
    ) {
        return 'character_card_changes';
    }
    if (firstLine.includes('message')) return 'chat_messages_edits';
    return 'lorebook_changes';
}

/** The synthetic user turn describing a history notification (src/api.js:104-127, spec A.8). */
export function buildHistoryContext(lines: string[], category: HistoryCategory, charName?: string): string {
    const entries = lines.map((line) => {
        const plain = line.replace(/\*\*/g, '').replace(/`/g, '');
        const statusMatch = plain.match(/^[✓✕·]\s+(ACCEPTED|REJECTED|DISMISSED[^:]*)/);
        const status = statusMatch ? statusMatch[1] : 'UNKNOWN';
        const restMatch = plain.match(/(?:ACCEPTED|REJECTED|DISMISSED[^:]*): (.+)/);
        const detail = restMatch ? restMatch[1].trim() : plain;
        return { status, detail };
    });

    const obj: Record<string, unknown> = { type: 'system_notification', category, entries };
    if (charName) obj.character = charName;

    return `${JSON.stringify(obj)}\n\n[System Note: \`${category}\` block deleted to save tokens. DO NOT regenerate it. Proceed with user's next request.]`;
}

/** Content the diff preview shows (feature-lorebook-ui.js:19-39, spec §3.6). */
export function previewChangeContent(change: LbChange, originalContent: string): string {
    let newContent = change.content || '';

    if (change.action === 'patch') {
        let current = originalContent;
        for (const patch of change.patches || []) {
            current = applySearchReplaceToField(current, patch.search || '', patch.replace || '').result;
        }
        newContent = current;
    } else if (change.action === 'prepend') {
        newContent = (change.content || '') + originalContent;
    } else if (change.action === 'append') {
        newContent = originalContent + (change.content || '');
    } else if (change.action === 'delete') {
        newContent = '';
    }

    return newContent;
}
