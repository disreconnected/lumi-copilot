import { useAppState, useController } from '../context';
import { Section } from '../ui';
import { FieldControl, MEMORY_FIELDS, MEMORY_PROMPT_FIELD } from './fields';

export function MemorySection() {
    const controller = useController();
    const { settings, connections } = useAppState();
    return (
        <Section title="Memory">
            {MEMORY_FIELDS.map((def) => (
                <FieldControl
                    key={def.key}
                    def={def}
                    value={settings[def.key]}
                    onChange={(next) => controller.updateSettings({ [def.key]: next })}
                    connections={connections}
                />
            ))}
            <FieldControl def={MEMORY_PROMPT_FIELD} value={settings.memoryManagePrompt} onChange={(next) => controller.updateSettings({ memoryManagePrompt: next as string })} connections={connections} />
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" disabled={!settings.memoryManagePrompt} onClick={() => controller.updateSettings({ memoryManagePrompt: '' })}>
                    Reset to default
                </button>
            </div>
        </Section>
    );
}
