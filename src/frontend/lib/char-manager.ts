// Pure logic behind the Character Manager (spec Part 4 §4.5, §4.4, §4.1.2; design "Frontend").
import { fieldLabel } from '../../shared/char-changes';
import { estimateTokens } from '../../shared/context';
import { isCharFieldIncluded, type CharField, type EffectiveSettings } from '../../shared/settings';
import type { CharEntity, CharValues, PersonaEntity } from '../../shared/types';

type TextKey = Exclude<keyof CharValues, 'alternate_greetings'>;

/** The persona row's id in the participant list. */
export const PERSONA_ID = '__persona__';

/** Text fields the Current info tab edits, in the original's three groups (spec §4.5.5; the note and creator notes are port additions). */
export interface InfoField {
    key: TextKey | 'user_persona';
    label: string;
    multiline: boolean;
}

export const INFO_GROUPS: ReadonlyArray<{ title: string; fields: InfoField[] }> = [
    {
        title: 'Identity',
        fields: [
            { key: 'name', label: 'Name', multiline: false },
            { key: 'tags', label: 'Tags', multiline: false },
            { key: 'description', label: 'Description', multiline: true },
            { key: 'personality', label: 'Personality', multiline: true },
        ],
    },
    {
        title: 'Scene',
        fields: [
            { key: 'scenario', label: 'Scenario', multiline: true },
            { key: 'first_mes', label: 'First Message', multiline: true },
            { key: 'mes_example', label: 'Example Dialogue', multiline: true },
        ],
    },
    {
        title: 'Advanced',
        fields: [
            { key: 'creator_notes', label: 'Creator Notes', multiline: true },
            { key: 'depth_prompt', label: 'Character Note', multiline: true },
            { key: 'system_prompt', label: 'Main Prompt Override', multiline: true },
            { key: 'post_history_instructions', label: 'Post-History Instructions', multiline: true },
        ],
    },
];

/** The persona has one field. */
export const PERSONA_FIELD: InfoField = { key: 'user_persona', label: 'Persona Description', multiline: true };

/** What the edit boxes start from, by field key. */
export function entityTexts(entity: CharEntity | PersonaEntity | null, isPersona: boolean): Record<string, string> {
    if (!entity) return {};
    if (isPersona) return { user_persona: (entity as PersonaEntity).description };
    const values = (entity as CharEntity).values;
    const out: Record<string, string> = {};
    for (const group of INFO_GROUPS) for (const field of group.fields) out[field.key] = values[field.key as TextKey];
    return out;
}

/** Edits keyed by field. A field is dirty while its edit differs from the baseline. */
export type Edits = Record<string, string>;

/** True when any entity's edits hold at least one changed field. */
export const hasUnsavedEdits = (all: Record<string, Edits | undefined>): boolean => Object.values(all).some((edits) => !!edits && Object.keys(edits).length > 0);

/** Set one edit; an edit equal to the baseline is dropped (the field is clean again). */
export function withEdit(edits: Edits, baseline: Record<string, string>, key: string, value: string): Edits {
    const next = { ...edits };
    if (value === (baseline[key] ?? '')) delete next[key];
    else next[key] = value;
    return next;
}

/** Only the edits that still differ from the baseline (a refresh may have caught up with an edit). */
export function dirtyEdits(edits: Edits, baseline: Record<string, string>): Edits {
    const out: Edits = {};
    for (const [key, value] of Object.entries(edits)) if (value !== (baseline[key] ?? '')) out[key] = value;
    return out;
}

/** Spec §4.5.4: ~tokens over the persona text, or over the main fields joined by newlines. */
export function totalTokens(entity: CharEntity | PersonaEntity | null, isPersona: boolean, edits: Edits = {}): number {
    if (!entity) return 0;
    if (isPersona) return estimateTokens(edits.user_persona ?? (entity as PersonaEntity).description);
    const values = (entity as CharEntity).values;
    const keys: TextKey[] = ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions'];
    return estimateTokens(keys.map((key) => edits[key] ?? values[key]).join('\n'));
}

// ---- participants ------------------------------------------------------------------------------------------------

/** Include (checked) removes the id from the excluded list; unchecked adds it once. Other chats' ids are untouched. */
export function withExcluded(excluded: readonly string[], id: string, included: boolean): string[] {
    const rest = excluded.filter((item) => item !== id);
    return included ? rest : [...rest, id];
}

// ---- overrides tab -----------------------------------------------------------------------------------------------

/** One row per context field (spec §4.5.7; `name` is not a context field, the character note and creator notes are port additions). */
export const OVERRIDE_ROWS: ReadonlyArray<{ field: CharField; label: string }> = (
    [
        'tags',
        'description',
        'personality',
        'scenario',
        'first_mes',
        'mes_example',
        'creator_notes',
        'depth_prompt',
        'system_prompt',
        'post_history_instructions',
        'alternate_greetings',
    ] as CharField[]
).map((field) => ({ field, label: fieldLabel(field) }));

/** What a field is without a per-character override: the session `charField_<field>` switch, else the global one. */
export function fieldDefault(settings: EffectiveSettings, field: CharField): boolean {
    return isCharFieldIncluded({ ...settings, charMgrFieldOverrides: {} }, '', field);
}

type OverrideMap = Record<string, Partial<Record<CharField, boolean>>>;

/**
 * A copy of `map` with `value` set for one character's field. `undefined`, or a value equal to the default, removes it
 * (spec §4.5.7); an emptied per-character map is dropped. Other characters are untouched.
 */
export function withFieldOverride(map: OverrideMap, characterId: string, field: CharField, value: boolean | undefined, defaultValue: boolean): OverrideMap {
    const next: OverrideMap = { ...map };
    const own: Partial<Record<CharField, boolean>> = { ...(map[characterId] ?? {}) };
    if (value === undefined || value === defaultValue) delete own[field];
    else own[field] = value;
    if (Object.keys(own).length) next[characterId] = own;
    else delete next[characterId];
    return next;
}

// ---- alternate greetings picker (spec §4.4) -----------------------------------------------------------------------

/** Which greetings are on. No entry means every greeting is sent (context.ts), so all are checked. */
export function selectedGreetings(count: number, configured: readonly number[] | undefined): boolean[] {
    const all = configured === undefined;
    return Array.from({ length: count }, (_, i) => all || configured!.includes(i));
}

/** The index list after toggling greeting `index`; sorted, from the effective selection when no entry exists yet. */
export function toggleGreeting(count: number, configured: readonly number[] | undefined, index: number, on: boolean): number[] {
    const now = new Set(selectedGreetings(count, configured).flatMap((selected, i) => (selected ? [i] : [])));
    if (on) now.add(index);
    else now.delete(index);
    return [...now].sort((a, b) => a - b);
}

/** "#N: first 80 chars", an ellipsis when cut. */
export function greetingLabel(index: number, text: string): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return `#${index + 1}: ${flat.length > 80 ? `${flat.slice(0, 80)}…` : flat}`;
}
