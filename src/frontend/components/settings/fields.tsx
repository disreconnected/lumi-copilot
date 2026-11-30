// Field definitions shared by the Global and "This session" settings tabs.
import { DEFAULT_HIDDEN_BLOCK_TAGS } from '../../../shared/hidden-blocks';
import type { CopilotSettings } from '../../../shared/settings';
import {
    DEFAULT_CHAR_EDIT_DIRECTIVE,
    DEFAULT_CHAT_EDIT_DIRECTIVE,
    DEFAULT_LB_MANAGE_PROMPT,
    DEFAULT_MEMORY_PROMPT,
    DEFAULT_SYSTEM_PROMPT,
    DEFAULT_TOOLS_PROMPT,
} from '../../../shared/prompts';
import type { ConnectionOption } from '../../controller/types';
import { Field, NumberField, SelectField, TextAreaField, Toggle } from '../ui';
import type { ComponentChildren } from 'preact';

export type FieldKind = 'toggle' | 'number' | 'textarea' | 'connection' | 'streaming' | 'systemPrompt' | 'defaultText';

export interface FieldDef {
    key: keyof CopilotSettings;
    kind: FieldKind;
    label: string;
    hint?: string;
    min?: number;
    max?: number;
    rows?: number;
    /** kind 'defaultText': the text used when the setting is empty (shown in the box; typing it back stores ''). */
    defaultText?: string;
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
    {
        key: 'stripHiddenBlocks',
        kind: 'toggle',
        label: 'Hide preset author blocks',
        hint: "Remove the blocks your preset writes for the AI only (hidden truths, scene plans, plotlines, …) so Copilot answers from the story you've seen, without spoilers. Turn off to plan with them.",
    },
    {
        key: 'hiddenBlockTags',
        kind: 'defaultText',
        label: 'Author block tags',
        hint: 'Tags removed when the switch above is on, comma separated. Empty uses the default list.',
        rows: 3,
        defaultText: DEFAULT_HIDDEN_BLOCK_TAGS,
    },
];

export const LOREBOOK_FIELDS: FieldDef[] = [
    { key: 'lorebookAutoKeyword', kind: 'toggle', label: 'Auto-keywords', hint: 'Also send entries whose keys appear in recent messages. Off: only selected books and forced entries.' },
    { key: 'lorebookSTScanDepth', kind: 'number', label: 'Roleplay scan depth', hint: 'Roleplay messages scanned for keywords.', min: 0, max: 200 },
    { key: 'lorebookCopilotScanDepth', kind: 'number', label: 'Copilot scan depth', hint: 'Copilot messages scanned for keywords (0 = all).', min: 0, max: 200 },
    { key: 'lorebookMaxEntries', kind: 'number', label: 'Max entries', hint: 'Most entries in the lorebook block sent to Copilot (0 = no limit).', min: 0, max: 5000 },
    { key: 'lorebookAIManageEnabled', kind: 'toggle', label: 'AI lorebook management', hint: 'Let Copilot propose lorebook changes you can apply from a card.' },
];

export const LOREBOOK_PROMPT_FIELD: FieldDef = {
    key: 'lorebookManagePrompt',
    kind: 'defaultText',
    label: 'Lorebook management prompt',
    hint: 'Empty uses the default. {{active_lorebooks}} and {{lorebook_output}} are placeholders filled in when the prompt is sent.',
    rows: 8,
    defaultText: DEFAULT_LB_MANAGE_PROMPT,
};

/** Characters and chat edits (phase 3). The prompts are shown trimmed, as the backend uses them. */
export const CHAR_EDIT_FIELD: FieldDef = {
    key: 'charEditAIEnabled',
    kind: 'toggle',
    label: 'AI character edits',
    hint: 'Let Copilot propose changes to character cards, and new characters, that you can apply from a card.',
};

export const CHAR_EDIT_PROMPT_FIELD: FieldDef = {
    key: 'charEditPrompt',
    kind: 'defaultText',
    label: 'Character edit prompt',
    hint: 'Empty uses the default. {{char_edit_fields}}, {{char_edit_format}} and {{char_create_format}} are placeholders filled in when the prompt is sent.',
    rows: 8,
    defaultText: DEFAULT_CHAR_EDIT_DIRECTIVE.trim(),
};

export const CHAT_EDIT_FIELD: FieldDef = {
    key: 'chatEditAIEnabled',
    kind: 'toggle',
    label: 'AI chat edits',
    hint: 'Let Copilot propose changes to the roleplay chat itself that you can apply from a card.',
};

export const CHAT_EDIT_PROMPT_FIELD: FieldDef = {
    key: 'chatEditPrompt',
    kind: 'defaultText',
    label: 'Chat edit prompt',
    hint: 'Empty uses the default. {{chat_edit_format}} and {{active_chat_ids}} are placeholders filled in when the prompt is sent.',
    rows: 8,
    defaultText: DEFAULT_CHAT_EDIT_DIRECTIVE.trim(),
};

/** Persistent memory (phase 4). The default is shown trimmed, as the backend uses it. */
export const MEMORY_FIELDS: FieldDef[] = [
    { key: 'memoryEnabled', kind: 'toggle', label: 'Persistent memory', hint: 'Let Copilot save facts it should remember, and recall them in later replies.' },
    { key: 'memoryInject', kind: 'toggle', label: 'Inject memories into context', hint: 'Send the stored memories that apply to this chat with every request.' },
    { key: 'memoryNotify', kind: 'toggle', label: 'Notify on update', hint: 'Show what changed after a reply updates the memory.' },
];

export const MEMORY_PROMPT_FIELD: FieldDef = {
    key: 'memoryManagePrompt',
    kind: 'defaultText',
    label: 'Memory prompt',
    hint: 'Empty uses the default. {{memory_format}} and {{current_memories}} are placeholders filled in when the prompt is sent.',
    rows: 8,
    defaultText: DEFAULT_MEMORY_PROMPT.trim(),
};

/** Agentic tools (phase 4). The default is used as stored, untrimmed. */
export const TOOLS_FIELDS: FieldDef[] = [
    { key: 'toolsEnabled', kind: 'toggle', label: 'Tools', hint: 'Let Copilot look things up in the chat, lorebooks and character card, and ask you questions, before it answers.' },
    { key: 'toolsMaxRounds', kind: 'number', label: 'Max rounds', hint: 'Most follow-up model calls after tool results (1-10).', min: 1, max: 10 },
];

export const TOOLS_PROMPT_FIELD: FieldDef = {
    key: 'toolsSystemPrompt',
    kind: 'defaultText',
    label: 'Tools prompt',
    hint: 'Empty uses the default.',
    rows: 8,
    defaultText: DEFAULT_TOOLS_PROMPT,
};

export const SYSTEM_PROMPT_FIELD: FieldDef = { key: 'systemPrompt', kind: 'systemPrompt', label: 'System prompt', hint: 'Instructions for Copilot itself.', rows: 8 };

/** Session overrides the UI offers, in display order. */
export const OVERRIDE_FIELDS: FieldDef[] = [
    CONTEXT_FIELDS[0],
    CONTEXT_FIELDS[1],
    GENERATION_FIELDS[0],
    GENERATION_FIELDS[1],
    GENERATION_FIELDS[2],
    ...CONTEXT_FIELDS.slice(2),
    LOREBOOK_FIELDS[0],
    LOREBOOK_FIELDS[4],
    LOREBOOK_PROMPT_FIELD,
    GENERATION_FIELDS[3],
    SYSTEM_PROMPT_FIELD,
];

export function connectionOptions(connections: ConnectionOption[], current: string): Array<{ value: string; label: string }> {
    const options = [{ value: '', label: 'Current connection' }];
    for (const connection of connections) options.push({ value: connection.id, label: connection.model ? `${connection.name} (${connection.model})` : connection.name });
    if (current && !connections.some((c) => c.id === current)) options.push({ value: current, label: 'Unknown connection' });
    return options;
}

const isInline = (kind: FieldKind) => kind !== 'textarea' && kind !== 'systemPrompt' && kind !== 'defaultText';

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
        case 'defaultText':
            control = (
                <TextAreaField
                    value={String(value ?? '') || def.defaultText || ''}
                    rows={def.rows}
                    onCommit={(text) => onChange(text === def.defaultText ? '' : text)}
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
