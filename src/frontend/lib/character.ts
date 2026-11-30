// Pure logic behind the character edit card and the character creation card (spec Part 4 §4.2.8, §4.3.3; design D22-D25, D30).
import {
    applyCharChange,
    currentCharValue,
    fieldLabel,
    isKnownCharField,
    sanitizeProposedTags,
    type CharAction,
    type CharChange,
    type CharCreation,
} from '../../shared/char-changes';
import type { CharEntity, PersonaEntity } from '../../shared/types';
import { stableKey } from './proposals';

/** One pending change on a character card. */
export interface CharItem {
    id: number;
    change: CharChange;
    /** Why the last apply failed; cleared by an edit. */
    error?: string;
}

/** A copy that shares nothing mutable with the parsed change (the panel edits patches in place otherwise). */
export function cloneCharChange(change: CharChange): CharChange {
    return { ...change, patches: change.patches?.map((patch) => ({ ...patch })) };
}

/**
 * Identity of a change across a re-parse of the message. Not `char` (the routing name is restamped with the
 * character's current name), and values are compared the way the parser returns them (trimmed, tags sanitized),
 * so a change survives `parse(reconstruct([change]))`.
 */
export function charChangeKey(change: CharChange): string {
    const tags = change.field === 'tags';
    const norm = (text: string) => (tags ? sanitizeProposedTags(text) : text);
    return JSON.stringify([
        change.field,
        change.action,
        change.index ?? null,
        change.value === undefined ? null : norm(change.value.trim()),
        (change.patches ?? []).map((patch) => [norm(patch.search), norm(patch.replace)]),
    ]);
}

/** Display tone of the action badge: reuses the lorebook card's classes (`lcp-act-add`, `lcp-act-edit`). */
export const charActionTone = (action: CharAction): 'add' | 'edit' => (action === 'append' ? 'add' : 'edit');

/** Spec §4.2.8 action labels (D25: `<append>` on a greeting is a new greeting). */
export function charActionLabel(change: Pick<CharChange, 'action' | 'patches'>): string {
    switch (change.action) {
        case 'append':
            return '+ New greeting';
        case 'overwrite':
            return '↺ Overwrite';
        case 'prepend':
            return '⬆ Prepend';
        case 'append_text':
            return '⬇ Append';
        default:
            return (change.patches?.length ?? 0) > 1 ? `✎ Replace (${change.patches!.length})` : '✎ Replace';
    }
}

/** Field label with the greeting number: "Alternate Greetings #2". */
export const charFieldTitle = (change: Pick<CharChange, 'field' | 'index'>): string =>
    `${fieldLabel(change.field)}${change.index ? ` #${change.index}` : ''}`;

/** Newlines as ↵, cut at `max` characters. */
export function oneLine(text: string, max: number): string {
    const flat = text.replace(/\r?\n/g, '↵');
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Spec §4.2.8 preview: one line per patch for a replace, else the value. */
export function charPreview(change: CharChange): string {
    if (change.action === 'replace') {
        return (change.patches ?? []).map((patch, i) => `Patch ${i + 1}: "${oneLine(patch.search, 80)}" → "${oneLine(patch.replace, 80)}"`).join('\n');
    }
    return change.value ?? '';
}

const currentOf = (change: CharChange, entity: CharEntity, persona: PersonaEntity | null): string | string[] =>
    isKnownCharField(change.field) ? currentCharValue(entity.values, persona?.description ?? '', change.field) : '';

/**
 * Why Apply is blocked, or null (D24): unknown field, greeting index, patches chained as apply runs them, empty name,
 * a persona edit without a persona. Checked against the entity values the card was given.
 */
export function validateCharChange(change: CharChange, entity: CharEntity | undefined, persona: PersonaEntity | null): string | null {
    if (!entity) return 'Character not found';
    if (!isKnownCharField(change.field)) return `Unknown field "${change.field}"`;
    if (change.field === 'user_persona' && !persona) return 'No persona is active in this chat';
    const out = applyCharChange(currentOf(change, entity, persona), change);
    if (out.error) return out.error;
    if (change.field === 'name' && typeof out.value === 'string' && !out.value.trim()) return 'Character name cannot be empty';
    return null;
}

/** Current text and what an apply would write, for the Diff button (every action). Null when the change is invalid. */
export function charDiffPair(change: CharChange, entity: CharEntity | undefined, persona: PersonaEntity | null): { original: string; modified: string } | null {
    if (!entity || !isKnownCharField(change.field)) return null;
    const current = currentOf(change, entity, persona);
    const out = applyCharChange(current, change);
    if (out.error) return null;
    if (Array.isArray(current) && Array.isArray(out.value)) {
        // A greeting edit compares that greeting; a new greeting compares nothing with the new text.
        if (change.action === 'append') return { original: '', modified: out.value[out.value.length - 1] ?? '' };
        const at = (change.index ?? 1) - 1;
        return { original: current[at] ?? '', modified: out.value[at] ?? '' };
    }
    return { original: String(current), modified: String(out.value) };
}

export const charDiffTitle = (change: CharChange, name: string): string => `Diff: ${charFieldTitle(change)} (${name})`;

/** Toast after a character resolve: the original's wording (spec §4.2.9). */
export function charAppliedToast(count: number, name: string): string | null {
    return count > 0 ? `[CharEdit] ${count} change(s) applied to ${name}.` : null;
}

// ---- creation card -----------------------------------------------------------------------------------------------

export interface CreationDraft {
    name: string;
    tags: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
}

/** Spec §4.3.3: the name comes from `name_suggestion`; the others default to ''. */
export function creationDraft(data: CharCreation): CreationDraft {
    const text = (value: unknown) => (typeof value === 'string' ? value : value == null ? '' : String(value));
    return {
        name: text(data.name_suggestion),
        tags: text(data.tags),
        description: text(data.description),
        personality: text(data.personality),
        scenario: text(data.scenario),
        first_mes: text(data.first_mes),
        mes_example: text(data.mes_example),
    };
}

export const CREATION_FIELDS: ReadonlyArray<{ key: keyof CreationDraft; label: string; rows: number }> = [
    { key: 'name', label: 'Name *', rows: 0 },
    { key: 'tags', label: 'Tags', rows: 0 },
    { key: 'description', label: 'Description', rows: 4 },
    { key: 'personality', label: 'Personality', rows: 3 },
    { key: 'scenario', label: 'Scenario', rows: 3 },
    { key: 'first_mes', label: 'First message', rows: 3 },
    { key: 'mes_example', label: 'Example dialogue', rows: 3 },
];

/** Identity of a parsed creation block, to reset the form when the message text really changed. */
export const creationKey = (data: CharCreation): string => stableKey(data);

/** The entities with `character` swapped in by id (unchanged, same reference, when it is not among them). */
export function withCharacter<T extends { characters: CharEntity[] }>(data: T, character: CharEntity): T {
    if (!data.characters.some((candidate) => candidate.id === character.id)) return data;
    return { ...data, characters: data.characters.map((candidate) => (candidate.id === character.id ? character : candidate)) };
}
