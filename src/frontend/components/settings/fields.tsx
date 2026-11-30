// Field definitions shared by the Global and "This session" settings tabs.
import type { CopilotSettings } from '../../../shared/settings';
import { DEFAULT_SYSTEM_PROMPT } from '../../../shared/prompts';
import type { ConnectionOption } from '../../controller/types';
import { Field, NumberField, SelectField, TextAreaField, Toggle } from '../ui';
import type { ComponentChildren } from 'preact';

export type FieldKind = 'toggle' | 'number' | 'textarea' | 'connection' | 'streaming' | 'systemPrompt';

export interface FieldDef {
    key: keyof CopilotSettings;
    kind: FieldKind;
    label: string;
    hint?: string;
    min?: number;
    max?: number;
    rows?: number;
}

export const GENERATION_FIELDS: FieldDef[] = [
    { key: 'connectionProfileId', kind: 'connection', label: 'Connection', hint: 'Which Lumiverse connection answers Copilot.' },
    { key: 'maxTokens', kind: 'number', label: 'Max tokens', hint: 'Upper limit for one reply.', min: 16, max: 200000 },
    { key: 'forceStreaming', kind: 'streaming', label: 'Stream replies', hint: 'Show the reply as it is written.' },
    { key: 'reasoningTrimStrings', kind: 'textarea', label: 'Reasoning trim strings', hint: 'One per line; removed from replies before display.', rows: 3 },
];

export const CONTEXT_FIELDS: FieldDef[] = [
    { key: 'contextDepth', kind: 'number', label: 'Context depth', hint: 'Last roleplay messages sent to Copilot (0 = none).', min: 0, max: 9999 },
    { key: 'localHistoryLimit', kind: 'number', label: 'History limit', hint: 'Copilot messages sent back as conversation history.', min: 1, max: 500 },
    { key: 'includeSystemPrompt', kind: 'toggle', label: 'Roleplay system prompt', hint: "Include the roleplay preset's system part." },
    { key: 'includeUserPersonality', kind: 'toggle', label: 'User persona', hint: 'Include the active persona description.' },
    { key: 'includeAlternateSwipes', kind: 'toggle', label: 'Alternate swipes', hint: "Include the last roleplay message's other swipes." },
    { key: 'includeHiddenMessages', kind: 'toggle', label: 'Hidden messages', hint: 'Include roleplay messages that are hidden.' },
    { key: 'includeStorySummary', kind: 'toggle', label: 'Story summary', hint: "Include Lumiverse's own story summary." },
    { key: 'applyRegexToContext', kind: 'toggle', label: 'Apply regex scripts', hint: 'Clean roleplay messages with your regex scripts.' },
];

export const SYSTEM_PROMPT_FIELD: FieldDef = { key: 'systemPrompt', kind: 'systemPrompt', label: 'System prompt', hint: 'Instructions for Copilot itself.', rows: 8 };

/** Session overrides the UI offers, in display order. */
export const OVERRIDE_FIELDS: FieldDef[] = [
    CONTEXT_FIELDS[0],
    CONTEXT_FIELDS[1],
    GENERATION_FIELDS[0],
    GENERATION_FIELDS[1],
    GENERATION_FIELDS[2],
    ...CONTEXT_FIELDS.slice(2),
    GENERATION_FIELDS[3],
    SYSTEM_PROMPT_FIELD,
];

export function connectionOptions(connections: ConnectionOption[], current: string): Array<{ value: string; label: string }> {
    const options = [{ value: '', label: 'Current connection' }];
    for (const connection of connections) options.push({ value: connection.id, label: connection.model ? `${connection.name} (${connection.model})` : connection.name });
    if (current && !connections.some((c) => c.id === current)) options.push({ value: current, label: 'Unknown connection' });
    return options;
}

const isInline = (kind: FieldKind) => kind !== 'textarea' && kind !== 'systemPrompt';

/** One labelled control. `value` is the effective value; `onChange` receives the new one. */
export function FieldControl(props: {
    def: FieldDef;
    value: unknown;
    onChange(value: unknown): void;
    connections: ConnectionOption[];
    /** Extra header content (override badge and reset button). */
    right?: ComponentChildren;
}) {
    const { def, value, onChange } = props;
    let control: ComponentChildren;
    switch (def.kind) {
        case 'toggle':
            control = <Toggle checked={value === true} onChange={onChange} />;
            break;
        case 'streaming':
            control = <Toggle checked={value !== 'off'} onChange={(on) => onChange(on ? 'on' : 'off')} />;
            break;
        case 'number':
            control = <NumberField value={Number(value) || 0} min={def.min} max={def.max} onCommit={onChange} />;
            break;
        case 'connection':
            control = <SelectField value={String(value ?? '')} options={connectionOptions(props.connections, String(value ?? ''))} onChange={onChange} />;
            break;
        case 'textarea':
            control = <TextAreaField value={String(value ?? '')} rows={def.rows} onCommit={onChange} />;
            break;
        case 'systemPrompt':
            control = (
                <TextAreaField
                    value={String(value ?? '') || DEFAULT_SYSTEM_PROMPT}
                    rows={def.rows}
                    onCommit={(text) => onChange(text === DEFAULT_SYSTEM_PROMPT ? '' : text)}
                />
            );
            break;
    }
    return (
        <Field label={def.label} hint={def.hint} stacked={!isInline(def.kind)} right={props.right}>
            {control}
        </Field>
    );
}
