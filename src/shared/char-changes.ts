// Character edit and creation proposals (spec Part 4 §4.2–4.3, docs/phase3-design.md). Pure functions only.
// Port of ST-Copilot src/features/feature-character-engine.js:132-431, src/features/feature-character-ui.js:202-266,
// src/utils/util-text.js:26-69 (MIT, Copyright (c) 2026 Quaren).

import { applySearchReplaceToField } from './anchor';
import { repairJSON } from './lb-changes';
import type { HistoryStatus } from './lb-changes';
import { ensureWrapped } from './context';
import { DEFAULT_CHAR_EDIT_DIRECTIVE, CHAR_EDIT_FORMAT_BLOCK, CHAR_CREATE_FORMAT_BLOCK } from './prompts';
import type { CharField, EffectiveSettings } from './settings';
import type { CharEditField, CharValues } from './types';

export type { HistoryStatus } from './lb-changes';

export type CharAction = 'replace' | 'overwrite' | 'append' | 'prepend' | 'append_text';

export interface CharPatch {
    search: string;
    replace: string;
}

export interface CharChange {
    field: string;
    action: CharAction;
    /** The routing name from the char="…" attribute (null when absent). */
    char: string | null;
    /** Alternate greeting, 1-based. */
    index?: number;
    patches?: CharPatch[];
    value?: string;
}

export interface CharCreation {
    name_suggestion?: string;
    tags?: string;
    description?: string;
    personality?: string;
    scenario?: string;
    first_mes?: string;
    mes_example?: string;
}

/** The D22 field order used by the instruction list (after `name`). */
const EDIT_FIELD_ORDER: readonly CharField[] = [
    'tags',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'alternate_greetings',
    'system_prompt',
    'post_history_instructions',
    'creator_notes',
    'depth_prompt',
];

const FIELD_LABELS: Record<string, string> = {
    name: 'Name',
    tags: 'Tags',
    description: 'Description',
    personality: 'Personality',
    scenario: 'Scenario',
    first_mes: 'First Message',
    mes_example: 'Example Dialogue',
    user_persona: 'User Persona',
    alternate_greetings: 'Alternate Greetings',
    system_prompt: 'Main Prompt Override',
    post_history_instructions: 'Post-History Instructions',
    creator_notes: 'Creator Notes',
    depth_prompt: 'Character Note',
};

/** Normalise tag text to "a, b, c" (util-text.js:26-51). */
export function sanitizeProposedTags(value: unknown): string {
    if (typeof value !== 'string') return '';
    let cleaned = value.trim();

    try {
        const parsed: unknown = JSON.parse(cleaned);
        if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean).join(', ');
        if (typeof parsed === 'string') cleaned = parsed.trim();
    } catch {
        // not JSON, keep the raw text
    }

    cleaned = cleaned.replace(/^\[\s*|\]\s*$/g, '').trim();

    const quoted = [...cleaned.matchAll(/["']([^"']+)["']/g)].map((m) => m[1].trim());
    if (quoted.length > 0) return quoted.filter(Boolean).join(', ');

    return cleaned
        .split(',')
        .map((item) => item.replace(/[\[\]"']/g, '').trim())
        .filter(Boolean)
        .join(', ');
}

const BLOCK_RE = /```(character-changes|character-create)[\s\S]*?(?:```|$)/g;
/**
 * Text that is never rewritten: a char="…" routing attribute (D23), the value of a field="name" tag (a name must stay
 * a literal), and an existing {{macro}} (so a name like "Char" cannot nest braces on every continue).
 */
const KEEP_SOURCE = 'char="[^"]*"|<(?<tag>\\w+)\\b[^>]*\\bfield="name"[^>]*>[\\s\\S]*?</\\k<tag>>|\\{\\{[^{}]*\\}\\}';

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace whole-word `name` with `macro` outside the KEEP_SOURCE spans. */
function normalizeInValues(text: string, name: string, macro: string): string {
    const re = new RegExp(`(${KEEP_SOURCE})|(\\b${escapeRegExp(name)}\\b)`, 'gi');
    return text.replace(re, (match, keep: string | undefined) => (keep ? match : macro));
}

/**
 * util-text.js:53-69, except: char="…" values, field="name" values and existing macros are kept (D23), and a
 * character-create block gets only {{user}}, since {{char}} there would mean the new character itself.
 * `charName` may be null (group chats).
 */
export function normalizeCharNamesInBlock(text: string, charName: string | null, userName: string | null): string {
    BLOCK_RE.lastIndex = 0;
    return text.replace(BLOCK_RE, (block, kind: string) => {
        let result = block;
        if (kind === 'character-changes' && charName && charName.length > 2) result = normalizeInValues(result, charName, '{{char}}');
        if (userName && userName.length > 2) result = normalizeInValues(result, userName, '{{user}}');
        return result;
    });
}

/** Close unclosed proposal tags and diff markers (feature-character-engine.js:342-389, spec §4.2.5). */
export function repairCharChangesXML(raw: string): string {
    let s = raw;
    const TAGS = ['replace', 'overwrite', 'append_text', 'append', 'prepend'];

    for (const tag of TAGS) {
        const openRe = new RegExp(`<${tag}(\\s[^>]*)?>`, 'g');
        const closeRe = new RegExp(`</${tag}>`, 'g');
        const opens: number[] = [];
        let openMatch: RegExpExecArray | null;
        while ((openMatch = openRe.exec(s)) !== null) opens.push(openMatch.index);

        if (opens.length === 0) continue;
        const closes: number[] = [];
        let cm: RegExpExecArray | null;
        while ((cm = closeRe.exec(s)) !== null) closes.push(cm.index);

        if (opens.length <= closes.length) continue;

        for (let i = 0; i < opens.length; i++) {
            const openStart = opens[i];
            const nextOpen = opens[i + 1] ?? Infinity;
            const closeAfterOpen = closes.find((ci) => ci > openStart && ci < nextOpen);
            if (closeAfterOpen === undefined) {
                const insertAt = nextOpen === Infinity ? s.length : nextOpen;
                s = s.slice(0, insertAt) + `</${tag}>` + s.slice(insertAt);
                const shift = tag.length + 3;
                for (let j = i + 1; j < opens.length; j++) opens[j] += shift;
                for (let j = 0; j < closes.length; j++) if (closes[j] >= insertAt) closes[j] += shift;
                closes.push(insertAt);
                closes.sort((a, b) => a - b);
            }
        }
    }

    s = s.replace(/(<<<<<<< (?:SEARCH|ANCHOR)\r?\n[\s\S]*?)(?=<<<<<<< (?:SEARCH|ANCHOR)|$)/g, (m) => {
        if (!/=+\r?\n/.test(m) && !m.includes('=======')) return m + '\n=======\n>>>>>>> REPLACE\n';
        if (!m.includes('>>>>>>> REPLACE')) return m + '\n>>>>>>> REPLACE\n';
        return m;
    });

    return s;
}

function parseTagAttrs(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([\w-]+)="([^"]*)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(attrStr)) !== null) attrs[m[1]] = m[2];
    return attrs;
}

function matchTagsWithAttrs(xml: string, tagName: string): { attrs: Record<string, string>; content: string }[] {
    const re = new RegExp(`<${tagName}((?:\\s+[\\w-]+="[^"]*")*)\\s*>([\\s\\S]*?)<\\/${tagName}>`, 'g');
    const out: { attrs: Record<string, string>; content: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) out.push({ attrs: parseTagAttrs(m[1]), content: m[2] });
    return out;
}

/** Parse the first character-changes block (feature-character-engine.js:250-340, spec §4.2.4). D25 applied inside. */
export function parseCharChangesFromText(text: string): CharChange[] | null {
    let raw: string | null = null;
    const strict = text.match(/```character-changes\s*([\s\S]*?)```/);
    if (strict) raw = strict[1];
    else {
        const open = text.match(/```character-changes\s*([\s\S]*?)(?=```|$)/);
        if (open) raw = open[1];
    }
    if (!raw) return null;
    const xml = repairCharChangesXML(raw);
    const changes: CharChange[] = [];

    const replaceByKey = new Map<string, CharChange>();
    for (const { attrs, content } of matchTagsWithAttrs(xml, 'replace')) {
        const field = attrs.field;
        if (!field) continue;
        const charName = attrs.char || null;
        const index = attrs.index ? parseInt(attrs.index, 10) : undefined;
        const key = `${charName || ''}::${field}${index !== undefined ? `_${index}` : ''}`;

        const diffRe = /<<<<<<< (?:SEARCH|ANCHOR)\r?\n([\s\S]*?)\r?\n=+\r?\n([\s\S]*?)\r?\n>>>>>>> REPLACE/g;
        let diffMatch: RegExpExecArray | null;
        const patches: CharPatch[] = [];
        while ((diffMatch = diffRe.exec(content)) !== null) {
            let searchVal = diffMatch[1];
            let replaceVal = diffMatch[2];
            if (field === 'tags') {
                searchVal = sanitizeProposedTags(searchVal);
                replaceVal = sanitizeProposedTags(replaceVal);
            }
            patches.push({ search: searchVal, replace: replaceVal });
        }
        if (!patches.length) {
            const searchOnly = content.match(/<<<<<<< (?:SEARCH|ANCHOR)\r?\n([\s\S]*?)\r?\n=+/);
            if (searchOnly) {
                let searchVal = searchOnly[1];
                if (field === 'tags') searchVal = sanitizeProposedTags(searchVal);
                patches.push({ search: searchVal, replace: '' });
            }
        }
        if (!patches.length) {
            let val = content.trim();
            if (field === 'tags') val = sanitizeProposedTags(val);
            const item: CharChange = { field, action: 'overwrite', char: charName, value: val };
            if (index !== undefined) item.index = index;
            changes.push(item);
            continue;
        }
        const merged = replaceByKey.get(key);
        if (!merged) {
            const item: CharChange = { field, action: 'replace', char: charName, patches };
            if (index !== undefined) item.index = index;
            replaceByKey.set(key, item);
        } else {
            merged.patches!.push(...patches);
        }
    }
    for (const item of replaceByKey.values()) changes.push(item);

    for (const { attrs, content } of matchTagsWithAttrs(xml, 'overwrite')) {
        if (!attrs.field) continue;
        let val = content.trim();
        if (attrs.field === 'tags') val = sanitizeProposedTags(val);
        const item: CharChange = { field: attrs.field, action: 'overwrite', char: attrs.char || null, value: val };
        if (attrs.index) item.index = parseInt(attrs.index, 10);
        changes.push(item);
    }

    for (const { attrs, content } of matchTagsWithAttrs(xml, 'append')) {
        if (!attrs.field) continue;
        let val = content.trim();
        if (attrs.field === 'tags') val = sanitizeProposedTags(val);
        // D25: <append> adds a greeting; on any other field the original silently ignored it.
        const action: CharAction = attrs.field === 'alternate_greetings' ? 'append' : 'append_text';
        changes.push({ field: attrs.field, action, char: attrs.char || null, value: val });
    }

    for (const { attrs, content } of matchTagsWithAttrs(xml, 'prepend')) {
        if (!attrs.field) continue;
        let val = content.trim();
        if (attrs.field === 'tags') val = sanitizeProposedTags(val);
        const item: CharChange = { field: attrs.field, action: 'prepend', char: attrs.char || null, value: val };
        if (attrs.index) item.index = parseInt(attrs.index, 10);
        changes.push(item);
    }

    for (const { attrs, content } of matchTagsWithAttrs(xml, 'append_text')) {
        if (!attrs.field) continue;
        let val = content.trim();
        if (attrs.field === 'tags') val = sanitizeProposedTags(val);
        const item: CharChange = { field: attrs.field, action: 'append_text', char: attrs.char || null, value: val };
        if (attrs.index) item.index = parseInt(attrs.index, 10);
        changes.push(item);
    }

    return changes.length ? changes : null;
}

/** Remove every character-changes block, closed or not (feature-character-engine.js:391-396). */
export function stripCharChangesBlock(text: string): string {
    return text
        .replace(/```character-changes[\s\S]*?```/g, '')
        .replace(/```character-changes[\s\S]*/g, '')
        .trim();
}

/** Rebuild a block for the pending changes, with char="…" per D23 (feature-character-ui.js:244-266). */
export function reconstructCharChangesBlock(changes: CharChange[]): string {
    if (!changes.length) return '';
    let xml = '```character-changes\n';
    for (const c of changes) {
        const charAttr = c.char ? ` char="${c.char}"` : '';
        if (c.action === 'replace') {
            xml += `<replace field="${c.field}"${c.index ? ` index="${c.index}"` : ''}${charAttr}>\n`;
            for (const p of c.patches ?? []) {
                xml += `<<<<<<< SEARCH\n${p.search}\n=======\n${p.replace}\n>>>>>>> REPLACE\n`;
            }
            xml += '</replace>\n';
        } else if (c.action === 'overwrite') {
            xml += `<overwrite field="${c.field}"${c.index ? ` index="${c.index}"` : ''}${charAttr}>${c.value}</overwrite>\n`;
        } else if (c.action === 'append') {
            xml += `<append field="${c.field}"${charAttr}>${c.value}</append>\n`;
        } else if (c.action === 'prepend') {
            xml += `<prepend field="${c.field}"${c.index ? ` index="${c.index}"` : ''}${charAttr}>${c.value}</prepend>\n`;
        } else if (c.action === 'append_text') {
            xml += `<append_text field="${c.field}"${c.index ? ` index="${c.index}"` : ''}${charAttr}>${c.value}</append_text>\n`;
        }
    }
    xml += '```';
    return xml;
}

/** The D22 field set. */
export function isKnownCharField(field: string): field is CharEditField {
    return Object.prototype.hasOwnProperty.call(FIELD_LABELS, field);
}

/** Spec §4.2.8 labels; `creator_notes` and `depth_prompt` are port additions. */
export function fieldLabel(field: string): string {
    return FIELD_LABELS[field] ?? field;
}

function levenshtein(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    if (!m) return n;
    if (!n) return m;
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
        }
    }
    return dp[m][n];
}

/** feature-character-engine.js:181-213 with ids (spec §4.2.6). */
export function resolveCharacterByName(
    aiName: string,
    entities: { id: string; name: string }[],
    userName: string,
): string | null {
    if (!aiName) return null;
    if (!entities.length) return null;

    const exact = entities.find((e) => e.name === aiName);
    if (exact) return exact.id;

    const normAi = aiName.toLowerCase().trim();
    const lower = entities.find((e) => e.name.toLowerCase().trim() === normAi);
    if (lower) return lower.id;

    const substring = entities.find((e) => {
        const n = e.name.toLowerCase().trim();
        return n.includes(normAi) || normAi.includes(n);
    });
    if (substring) return substring.id;

    if (entities.length === 1 && normAi !== (userName || '').toLowerCase().trim()) return entities[0].id;

    let best: string | null = null;
    let bestDist = Infinity;
    for (const e of entities) {
        const dist = levenshtein(normAi, e.name.toLowerCase().trim());
        if (dist < bestDist) {
            bestDist = dist;
            best = e.id;
        }
    }
    if (best !== null && bestDist <= 2) return best;

    return null;
}

/**
 * Routing with ids (feature-character-engine.js:215-232): fallback = the single entity, else mainId, else the first
 * entity; groups keep first-seen order. Each change's `char` is set to the entity's name.
 */
export function groupChangesByCharacter(
    changes: CharChange[],
    entities: { id: string; name: string }[],
    userName: string,
    mainId: string | null,
): { characterId: string; changes: CharChange[] }[] {
    const groups = new Map<string, { characterId: string; changes: CharChange[] }>();

    for (const change of changes) {
        let id = change.char ? resolveCharacterByName(change.char, entities, userName) : null;
        if (id === null) {
            if (entities.length === 1) id = entities[0].id;
            else if (mainId !== null) id = mainId;
            else id = entities[0]?.id ?? null;
        }
        if (id === null) continue;
        const entity = entities.find((e) => e.id === id);
        if (!entity) continue;
        const routed: CharChange = { ...change, char: entity.name };
        let group = groups.get(id);
        if (!group) {
            group = { characterId: id, changes: [] };
            groups.set(id, group);
        }
        group.changes.push(routed);
    }

    return Array.from(groups.values());
}

function applyGreetingChange(current: string | string[], change: CharChange): { value: string | string[]; error?: string } {
    const greetings = Array.isArray(current) ? [...current] : [];
    if (change.action === 'append') {
        greetings.push(change.value ?? '');
        return { value: greetings };
    }

    // 0 or absent is #1, as in the original (`change.index || 1`); the rebuilt block drops a 0 index anyway.
    const index = change.index || 1;
    const at = index - 1;
    if (!Number.isInteger(at) || at < 0 || at >= greetings.length) {
        return { value: current, error: `Greeting index ${index} out of range` };
    }

    const text = greetings[at] ?? '';
    const value = change.value ?? '';
    switch (change.action) {
        case 'overwrite':
            greetings[at] = value;
            break;
        case 'prepend':
            greetings[at] = text ? value + '\n\n' + text : value;
            break;
        case 'append_text':
            greetings[at] = text ? text + '\n\n' + value : value;
            break;
        case 'replace': {
            let result = text;
            for (const patch of change.patches ?? []) {
                const out = applySearchReplaceToField(result, patch.search ?? '', patch.replace ?? '');
                if (!out.matched) {
                    return { value: current, error: `SEARCH not found: "${(patch.search ?? '').slice(0, 50)}"` };
                }
                result = out.result;
            }
            greetings[at] = result;
            break;
        }
    }
    return { value: greetings };
}

/** The value an apply would write (spec §4.2.9 with D24/D25). Errors are returned, never thrown. */
export function applyCharChange(current: string | string[], change: CharChange): { value: string | string[]; error?: string } {
    if (!isKnownCharField(change.field)) return { value: current, error: `Unknown field "${change.field}"` };
    if (change.action === 'overwrite' && (change.value ?? '').startsWith('<<<<<<< ')) {
        return { value: current, error: 'Malformed patch block' };
    }
    if (change.field === 'alternate_greetings') return applyGreetingChange(current, change);

    const text = typeof current === 'string' ? current : '';
    const value = change.value ?? '';
    switch (change.action) {
        case 'overwrite':
            return { value };
        case 'prepend':
            return { value: text ? value + '\n\n' + text : value };
        case 'append':
        case 'append_text':
            return { value: text ? text + '\n\n' + value : value };
        case 'replace': {
            let result = text;
            for (const patch of change.patches ?? []) {
                const out = applySearchReplaceToField(result, patch.search ?? '', patch.replace ?? '');
                if (!out.matched) {
                    return { value: current, error: `SEARCH not found: "${(patch.search ?? '').slice(0, 50)}"` };
                }
                result = out.result;
            }
            return { value: result };
        }
    }
}

/** The current value in the shape the parsers use (spec §4.2.11). */
export function currentCharValue(values: CharValues, personaDescription: string, field: CharEditField): string | string[] {
    if (field === 'alternate_greetings') return values.alternate_greetings;
    if (field === 'user_persona') return personaDescription;
    return values[field];
}

function historyIcon(status: HistoryStatus): string {
    return status === 'Accepted' ? '✓' : status === 'Rejected' ? '✕' : '·';
}

function historyText(status: HistoryStatus): string {
    return status === 'Accepted' ? 'ACCEPTED' : status === 'Rejected' ? 'REJECTED' : 'DISMISSED (ignored)';
}

/** Spec §4.2.12 line plus ` for <charName>` (feature-character-ui.js:202-227). */
export function formatCharHistoryLine(change: CharChange, status: HistoryStatus, charName: string): string {
    const patches = change.patches ? ` (${change.patches.length} patch${change.patches.length !== 1 ? 'es' : ''})` : '';
    return `${historyIcon(status)} **${historyText(status)}**: \`${fieldLabel(change.field)}\` — ${change.action || '?'}${change.index ? ` #${change.index}` : ''}${patches} for ${charName}`;
}

/** Parse the first character-create block (feature-character-engine.js:398-424, spec §4.3.2). */
export function parseCharCreationFromText(text: string): CharCreation | null {
    let raw: string | null = null;
    const strict = text.match(/```character-create\s*([\s\S]*?)```/);
    if (strict) {
        raw = strict[1].trim();
    } else {
        const open = text.match(/```character-create\s*([\s\S]*?)(?=```|$)/);
        if (open) raw = open[1].trim();
    }
    if (!raw) return null;

    const normalizeTags = (data: Record<string, unknown>): void => {
        if (!data.tags) return;
        data.tags = sanitizeProposedTags(Array.isArray(data.tags) ? JSON.stringify(data.tags) : String(data.tags));
    };

    try {
        const data = JSON.parse(raw) as unknown;
        if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
        const record = data as Record<string, unknown>;
        normalizeTags(record);
        return record as CharCreation;
    } catch {
        // retry with the repaired JSON
    }
    try {
        const data = JSON.parse(repairJSON(raw)) as unknown;
        if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
        const record = data as Record<string, unknown>;
        normalizeTags(record);
        return record as CharCreation;
    } catch {
        return null;
    }
}

/** Remove every character-create block, closed or not (feature-character-engine.js:426-431). */
export function stripCharCreationBlock(text: string): string {
    return text
        .replace(/```character-create[\s\S]*?```/g, '')
        .replace(/```character-create[\s\S]*/g, '')
        .trim();
}

/** Spec §4.3.3 line, using the edited name (the original always printed "New Character"). */
export function formatCharCreationHistoryLine(name: string, status: HistoryStatus): string {
    return `${historyIcon(status)} **${historyText(status)}**: Character Creation Proposal for "${name}"`;
}

/** Session/global switch, per-character overrides ignored as in the original (spec §4.2.1). */
function fieldSwitchOn(settings: EffectiveSettings, field: CharField): boolean {
    const override = settings['charField_' + field];
    if (typeof override === 'boolean') return override;
    return !!settings.charEditFields?.[field];
}

/** Spec §4.2.1 without Evolutia: the character-edit directive wrapped as `<character_management>`. */
export function buildCharEditInstructions(settings: EffectiveSettings): string {
    if (!settings.charEditAIEnabled) return '';

    const fields = ['name', ...EDIT_FIELD_ORDER.filter((field) => fieldSwitchOn(settings, field))];
    if (settings.includeUserPersonality) fields.push('user_persona');
    const fieldList = fields.join(', ') || 'all fields';

    const base = (settings.charEditPrompt || DEFAULT_CHAR_EDIT_DIRECTIVE.trim())
        .replace('{{char_edit_fields}}', fieldList)
        .replace('{{char_edit_format}}', CHAR_EDIT_FORMAT_BLOCK)
        .replace('{{char_create_format}}', CHAR_CREATE_FORMAT_BLOCK);

    return ensureWrapped(base, 'character_management');
}
