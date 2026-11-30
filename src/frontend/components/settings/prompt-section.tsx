import { useState } from 'preact/hooks';
import { DEFAULT_SYSTEM_PROMPT } from '../../../shared/prompts';
import { useAppState, useController } from '../context';
import { FieldControl, SYSTEM_PROMPT_FIELD } from './fields';
import { Section, SelectField } from '../ui';

export function PromptSection() {
    const controller = useController();
    const { settings, connections } = useAppState();
    const [selected, setSelected] = useState('');
    const presets = settings.promptPresets;
    const names = Object.keys(presets);

    const savePreset = async () => {
        const text = settings.systemPrompt || DEFAULT_SYSTEM_PROMPT;
        const result = await controller.ask({ title: 'Save prompt preset', label: 'Preset name', initial: selected || 'My prompt', okLabel: 'Save' });
        const name = result?.value.trim();
        if (!name) return;
        if (presets[name] !== undefined && name !== selected) {
            const ok = await controller.env.confirm({ title: 'Replace preset', message: `A preset named "${name}" exists. Replace it?`, confirmLabel: 'Replace' });
            if (!ok) return;
        }
        controller.updateSettings({ promptPresets: { ...presets, [name]: text } });
        setSelected(name);
    };

    const deletePreset = async () => {
        if (!selected) return;
        const ok = await controller.env.confirm({ title: 'Delete preset', message: `Delete the prompt preset "${selected}"?`, confirmLabel: 'Delete', danger: true });
        if (!ok) return;
        const next = { ...presets };
        delete next[selected];
        controller.updateSettings({ promptPresets: next });
        setSelected('');
    };

    const load = (name: string) => {
        setSelected(name);
        if (name && presets[name] !== undefined) controller.updateSettings({ systemPrompt: presets[name] === DEFAULT_SYSTEM_PROMPT ? '' : presets[name] });
    };

    return (
        <Section title="System prompt">
            <FieldControl def={SYSTEM_PROMPT_FIELD} value={settings.systemPrompt} onChange={(v) => controller.updateSettings({ systemPrompt: v as string })} connections={connections} />
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" disabled={!settings.systemPrompt} onClick={() => controller.updateSettings({ systemPrompt: '' })}>
                    Reset to default
                </button>
                <button type="button" class="lcp-btn" onClick={() => void savePreset()}>Save as preset</button>
            </div>
            <div class="lcp-profile-row">
                <SelectField value={selected} options={[{ value: '', label: names.length ? 'Load a preset...' : 'No saved presets' }, ...names.map((n) => ({ value: n, label: n }))]} onChange={load} />
                <button type="button" class="lcp-btn lcp-danger" disabled={!selected} onClick={() => void deletePreset()}>Delete</button>
            </div>
        </Section>
    );
}
