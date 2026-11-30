// One participant of the Character Manager: banner, Current info tab (edit and save fields) and Overrides tab
// (which fields are sent to the AI, and which alternate greetings) (spec §4.5.4-§4.5.7, §4.4).
import { useRef, useState } from 'preact/hooks';
import { estimateTokens } from '../../shared/context';
import { effectiveSettings } from '../../shared/settings';
import type { CharEntity, PersonaEntity } from '../../shared/types';
import {
    INFO_GROUPS,
    OVERRIDE_ROWS,
    PERSONA_FIELD,
    dirtyEdits,
    entityTexts,
    fieldDefault,
    greetingLabel,
    selectedGreetings,
    toggleGreeting,
    totalTokens,
    withEdit,
    withFieldOverride,
    type Edits,
    type InfoField,
} from '../lib/char-manager';
import { useAppState, useController } from './context';
import { Icon } from './icons';
import { IconButton } from './ui';

export function Avatar({ url, name }: { url: string | null; name: string }) {
    const [failed, setFailed] = useState(false);
    return url && !failed ? (
        <img class="lcp-cm-avatar" src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
    ) : (
        <span class="lcp-cm-avatar lcp-cm-avatar-blank" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
    );
}

interface Props {
    chatId: string;
    entity: CharEntity | PersonaEntity;
    isPersona: boolean;
    edits: Edits;
    tab: 'info' | 'overrides';
    onTab(tab: 'info' | 'overrides'): void;
    onEdits(next: Edits): void;
    /** Write the dirty fields; resolves false when it failed (the Manager shows why). */
    onSave(values: Edits): Promise<boolean>;
}

export function CharacterDetail({ entity, isPersona, edits, tab, onTab, onEdits, onSave }: Props) {
    const [busy, setBusy] = useState(false);
    const texts = entityTexts(entity, isPersona);
    const dirty = dirtyEdits(edits, texts);
    const isDirty = Object.keys(dirty).length > 0;
    const editsRef = useRef(edits);
    editsRef.current = edits;
    const shownTab = isPersona ? 'info' : tab;

    const save = async () => {
        if (!isDirty || busy) return;
        const sent = dirty;
        setBusy(true);
        const ok = await onSave(sent);
        setBusy(false);
        if (!ok) return;
        // What was typed while saving stays; what was sent is clean now.
        const rest: Edits = {};
        for (const [key, value] of Object.entries(editsRef.current)) if (sent[key] !== value) rest[key] = value;
        onEdits(rest);
    };

    return (
        <div class="lcp-cd">
            <div class="lcp-cd-banner">
                <Avatar url={entity.avatarUrl} name={entity.name} />
                <div class="lcp-cd-title">
                    <strong title={entity.name}>{entity.name}</strong>
                    <span class="lcp-muted">~{totalTokens(entity, isPersona, dirty)} tokens</span>
                </div>
                {shownTab === 'info' && (
                    <div class="lcp-cd-actions">
                        <button type="button" class="lcp-btn lcp-primary" disabled={!isDirty || busy} onClick={() => void save()}>
                            <Icon name="save" size={13} /> Save
                        </button>
                        <button type="button" class="lcp-btn" disabled={!isDirty || busy} onClick={() => onEdits({})}>
                            <Icon name="rotateCcw" size={13} /> Revert
                        </button>
                    </div>
                )}
            </div>
            <div class="lcp-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={shownTab === 'info'} class={`lcp-tab${shownTab === 'info' ? ' lcp-active' : ''}`} onClick={() => onTab('info')}>
                    Current info
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={shownTab === 'overrides'}
                    class={`lcp-tab${shownTab === 'overrides' ? ' lcp-active' : ''}`}
                    disabled={isPersona}
                    title={isPersona ? 'Adding the persona to context is managed in the global settings.' : undefined}
                    onClick={() => onTab('overrides')}
                >
                    Overrides
                </button>
            </div>
            <div class="lcp-cd-scroll">
                {shownTab === 'info' ? (
                    <InfoTab
                        isPersona={isPersona}
                        texts={texts}
                        edits={edits}
                        busy={busy}
                        onEdit={(key, value) => {
                            // Build on the latest edits, not this render's: two edits before a re-render must both stay.
                            editsRef.current = withEdit(editsRef.current, texts, key, value);
                            onEdits(editsRef.current);
                        }}
                    />
                ) : (
                    <OverridesTab entity={entity as CharEntity} />
                )}
            </div>
        </div>
    );
}

function InfoTab({ isPersona, texts, edits, busy, onEdit }: { isPersona: boolean; texts: Record<string, string>; edits: Edits; busy: boolean; onEdit(key: string, value: string): void }) {
    const groups = isPersona ? [{ title: 'Identity', fields: [PERSONA_FIELD] }] : INFO_GROUPS;
    return (
        <>
            {groups.map((group) => (
                <section class="lcp-cd-group" key={group.title}>
                    <h4>{group.title}</h4>
                    {group.fields.map((field) => (
                        <FieldRow key={field.key} field={field} value={edits[field.key] ?? texts[field.key] ?? ''} dirty={edits[field.key] !== undefined} busy={busy} onChange={(value) => onEdit(field.key, value)} />
                    ))}
                </section>
            ))}
        </>
    );
}

function FieldRow({ field, value, dirty, busy, onChange }: { field: InfoField; value: string; dirty: boolean; busy: boolean; onChange(value: string): void }) {
    return (
        <label class={`lcp-lbc-label lcp-cd-field${dirty ? ' lcp-dirty-field' : ''}`}>
            <span class="lcp-cd-fieldhead">
                <span>{field.label}</span>
                <span class="lcp-cd-tokens">~{estimateTokens(value)} tkns</span>
            </span>
            {field.multiline ? (
                <textarea class="lcp-input lcp-textarea" rows={5} value={value} disabled={busy} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)} />
            ) : (
                <input class="lcp-input" type="text" value={value} disabled={busy} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />
            )}
        </label>
    );
}

function OverridesTab({ entity }: { entity: CharEntity }) {
    const controller = useController();
    const { settings } = useAppState();
    const eff = effectiveSettings(settings, controller.env.activeSession()?.overrides);
    const perChar = settings.charMgrFieldOverrides[entity.id] ?? {};

    const write = (field: (typeof OVERRIDE_ROWS)[number]['field'], value: boolean | undefined) =>
        controller.updateSettings({ charMgrFieldOverrides: withFieldOverride(settings.charMgrFieldOverrides, entity.id, field, value, fieldDefault(eff, field)) });

    return (
        <>
            <p class="lcp-muted lcp-note">Override which fields of {entity.name} are sent to the AI context. A field without an override follows the settings.</p>
            <div class="lcp-cd-ovlist">
                {OVERRIDE_ROWS.map(({ field, label }) => {
                    const def = fieldDefault(eff, field);
                    const override = perChar[field];
                    const checked = override ?? def;
                    return (
                        <div class={`lcp-cd-ov${override !== undefined ? ' lcp-overridden' : ''}`} key={field}>
                            <div class="lcp-cd-ovrow">
                                <label class="lcp-cd-ovlabel">
                                    <input type="checkbox" checked={checked} onChange={(e) => write(field, (e.target as HTMLInputElement).checked)} />
                                    <span>{label}</span>
                                </label>
                                <span class="lcp-muted lcp-cd-ovdefault" title="The value without an override: this session's switch, else the global one.">Default: {def ? 'sent' : 'not sent'}</span>
                                <IconButton icon="rotateCcw" size={13} class="lcp-small" title="Clear the override" disabled={override === undefined} onClick={() => write(field, undefined)} />
                            </div>
                            {field === 'alternate_greetings' && (checked ? <GreetingPicker entity={entity} /> : <p class="lcp-muted lcp-cd-pickernote">Turn this field on to choose which greetings are sent.</p>)}
                        </div>
                    );
                })}
            </div>
        </>
    );
}

function GreetingPicker({ entity }: { entity: CharEntity }) {
    const controller = useController();
    const { settings } = useAppState();
    const greetings = entity.values.alternate_greetings;
    const configured = settings.altGreetingIndices[entity.id];
    if (!greetings.length) return <p class="lcp-muted lcp-cd-pickernote"><em>No alternate greetings found for this character.</em></p>;
    const on = selectedGreetings(greetings.length, configured);
    const all = on.every(Boolean);

    const write = (indices: number[] | undefined) => {
        const next = { ...settings.altGreetingIndices };
        if (indices === undefined) delete next[entity.id];
        else next[entity.id] = indices;
        controller.updateSettings({ altGreetingIndices: next });
    };

    return (
        <div class="lcp-cd-picker">
            <div class="lcp-cd-pickerhead">
                <span class="lcp-muted">Which greetings to include:</span>
                {/* Select all removes the entry: every greeting is sent, including ones added later. */}
                <button type="button" class="lcp-btn lcp-small-btn" onClick={() => write(all ? [] : undefined)}>
                    {all ? 'Deselect all' : 'Select all'}
                </button>
            </div>
            <div class="lcp-cd-pickerlist">
                {greetings.map((text, index) => (
                    <label class="lcp-cd-greeting" key={index}>
                        <input type="checkbox" checked={on[index]} onChange={(e) => write(toggleGreeting(greetings.length, configured, index, (e.target as HTMLInputElement).checked))} />
                        <span>{greetingLabel(index, text)}</span>
                    </label>
                ))}
            </div>
        </div>
    );
}
