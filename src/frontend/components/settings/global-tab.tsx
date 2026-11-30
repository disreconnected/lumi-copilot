import type { CharField, CopilotSettings } from '../../../shared/settings';
import { useAppState, useController } from '../context';
import { Section, Toggle } from '../ui';
import { CHAR_EDIT_FIELD, CHAR_EDIT_PROMPT_FIELD, CHAT_EDIT_FIELD, CHAT_EDIT_PROMPT_FIELD, CONTEXT_FIELDS, FieldControl, GENERATION_FIELDS, LOREBOOK_FIELDS, LOREBOOK_PROMPT_FIELD } from './fields';
import { DebugSection } from './debug-section';
import { MemorySection } from './memory-section';
import { ProfilesSection } from './profiles-section';
import { PromptSection } from './prompt-section';
import { QuickPromptsSection } from './quick-prompts-section';
import { SoundsSection } from './sounds-section';
import { ToolsSection } from './tools-section';
import { WindowSection } from './window-section';

const CHAR_FIELD_LABELS: Array<[CharField, string]> = [
    ['name', 'Name'],
    ['description', 'Description'],
    ['personality', 'Personality'],
    ['scenario', 'Scenario'],
    ['first_mes', 'First message'],
    ['mes_example', 'Example messages'],
    ['alternate_greetings', 'Alternate greetings'],
    ['system_prompt', 'Card system prompt'],
    ['post_history_instructions', 'Post-history instructions'],
    ['depth_prompt', 'Depth prompt'],
    ['creator_notes', 'Creator notes'],
    ['tags', 'Tags'],
];

export function GlobalTab() {
    const controller = useController();
    const { settings, connections } = useAppState();
    const value = (key: keyof CopilotSettings) => settings[key];
    const change = (key: keyof CopilotSettings) => (next: unknown) => controller.updateSettings({ [key]: next } as Partial<CopilotSettings>);

    return (
        <div class="lcp-settings-body">
            <ProfilesSection />
            <Section title="Connection and generation">
                {GENERATION_FIELDS.map((def) => (
                    <FieldControl key={def.key} def={def} value={value(def.key)} onChange={change(def.key)} connections={connections} />
                ))}
            </Section>
            <Section title="Context">
                {CONTEXT_FIELDS.map((def) => (
                    <FieldControl key={def.key} def={def} value={value(def.key)} onChange={change(def.key)} connections={connections} />
                ))}
                <FieldControl
                    def={{ key: 'autoExpandMacros', kind: 'toggle', label: 'Expand macros', hint: 'Expand {{char}}, {{user}} and other macros in what you type.' }}
                    value={settings.autoExpandMacros}
                    onChange={change('autoExpandMacros')}
                    connections={connections}
                />
            </Section>
            <Section title="Character fields">
                <p class="lcp-muted lcp-note">Which parts of the character card Copilot can see.</p>
                <div class="lcp-check-grid">
                    {CHAR_FIELD_LABELS.map(([field, label]) => (
                        <Toggle
                            key={field}
                            label={label}
                            checked={settings.charEditFields[field] === true}
                            onChange={(checked) => controller.updateSettings({ charEditFields: { ...settings.charEditFields, [field]: checked } })}
                        />
                    ))}
                </div>
            </Section>
            <Section title="Lorebooks">
                {LOREBOOK_FIELDS.map((def) => (
                    <FieldControl key={def.key} def={def} value={value(def.key)} onChange={change(def.key)} connections={connections} />
                ))}
                <FieldControl def={LOREBOOK_PROMPT_FIELD} value={settings.lorebookManagePrompt} onChange={change('lorebookManagePrompt')} connections={connections} />
                <div class="lcp-btn-row">
                    <button type="button" class="lcp-btn" disabled={!settings.lorebookManagePrompt} onClick={() => controller.updateSettings({ lorebookManagePrompt: '' })}>
                        Reset to default
                    </button>
                </div>
            </Section>
            <Section title="Characters and chat edits">
                <FieldControl def={CHAR_EDIT_FIELD} value={settings.charEditAIEnabled} onChange={change('charEditAIEnabled')} connections={connections} />
                <FieldControl def={CHAR_EDIT_PROMPT_FIELD} value={settings.charEditPrompt} onChange={change('charEditPrompt')} connections={connections} />
                <div class="lcp-btn-row">
                    <button type="button" class="lcp-btn" disabled={!settings.charEditPrompt} onClick={() => controller.updateSettings({ charEditPrompt: '' })}>
                        Reset to default
                    </button>
                </div>
                <FieldControl def={CHAT_EDIT_FIELD} value={settings.chatEditAIEnabled} onChange={change('chatEditAIEnabled')} connections={connections} />
                <FieldControl def={CHAT_EDIT_PROMPT_FIELD} value={settings.chatEditPrompt} onChange={change('chatEditPrompt')} connections={connections} />
                <div class="lcp-btn-row">
                    <button type="button" class="lcp-btn" disabled={!settings.chatEditPrompt} onClick={() => controller.updateSettings({ chatEditPrompt: '' })}>
                        Reset to default
                    </button>
                </div>
            </Section>
            <MemorySection />
            <ToolsSection />
            <PromptSection />
            <QuickPromptsSection />
            <WindowSection />
            <SoundsSection />
            <DebugSection />
        </div>
    );
}
