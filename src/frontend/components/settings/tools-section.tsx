import { TOOL_DEFINITIONS } from '../../../shared/prompts';
import { useAppState, useController } from '../context';
import { Field, Section, Toggle } from '../ui';
import { FieldControl, TOOLS_FIELDS, TOOLS_PROMPT_FIELD } from './fields';

export function ToolsSection() {
    const controller = useController();
    const { settings, connections } = useAppState();
    return (
        <Section title="Tools">
            {TOOLS_FIELDS.map((def) => (
                <FieldControl
                    key={def.key}
                    def={def}
                    value={settings[def.key]}
                    onChange={(next) => controller.updateSettings({ [def.key]: def.kind === 'number' ? Math.round(Number(next)) : next })}
                    connections={connections}
                />
            ))}
            <FieldControl def={TOOLS_PROMPT_FIELD} value={settings.toolsSystemPrompt} onChange={(next) => controller.updateSettings({ toolsSystemPrompt: next as string })} connections={connections} />
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" disabled={!settings.toolsSystemPrompt} onClick={() => controller.updateSettings({ toolsSystemPrompt: '' })}>
                    Reset to default
                </button>
            </div>
            {TOOL_DEFINITIONS.map((tool) => (
                <Field key={tool.id} label={tool.label} hint={tool.description}>
                    <Toggle
                        checked={settings.toolsEnabledTools[tool.settingKey] !== false}
                        onChange={(on) => controller.updateSettings({ toolsEnabledTools: { ...settings.toolsEnabledTools, [tool.settingKey]: on } })}
                    />
                </Field>
            ))}
        </Section>
    );
}
