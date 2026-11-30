import { useState } from 'preact/hooks';
import type { CopilotSettings } from '../../../shared/settings';
import { hotkeyFromEvent } from '../../lib/hotkeys';
import { useAppState, useController } from '../context';
import { Field, Section, Slider, Toggle } from '../ui';

function HotkeyInput({ value, onChange }: { value: string; onChange(value: string): void }) {
    const [recording, setRecording] = useState(false);
    return (
        <input
            class="lcp-input lcp-hotkey"
            type="text"
            readOnly
            value={recording ? 'Press the keys...' : value}
            title="Click, then press the new shortcut"
            onFocus={() => setRecording(true)}
            onBlur={() => setRecording(false)}
            onKeyDown={(event) => {
                if (event.key === 'Tab') return;
                event.preventDefault();
                event.stopPropagation();
                const next = hotkeyFromEvent(event);
                if (next) {
                    onChange(next);
                    (event.target as HTMLInputElement).blur();
                }
            }}
        />
    );
}

export function WindowSection() {
    const controller = useController();
    const { settings } = useAppState();
    const set = (patch: Partial<CopilotSettings>) => controller.updateSettings(patch);
    return (
        <Section title="Window">
            <Field stacked label="Opacity" hint="Normal window opacity.">
                <Slider value={settings.opacity} min={20} max={100} suffix="%" onCommit={(opacity) => set({ opacity })} />
            </Field>
            <Field stacked label="Font size" hint="Scale of the text in the window.">
                <Slider value={settings.fontScale} min={0.8} max={1.5} step={0.05} suffix="x" onCommit={(fontScale) => set({ fontScale })} />
            </Field>
            <Field stacked label="Ghost opacity" hint="Opacity while ghost mode is on.">
                <Slider value={settings.ghostModeOpacity} min={15} max={50} suffix="%" onCommit={(ghostModeOpacity) => set({ ghostModeOpacity })} />
            </Field>
            <Field stacked label="Open / close hotkey" right={<Toggle checked={settings.hotkeyEnabled} onChange={(hotkeyEnabled) => set({ hotkeyEnabled })} />}>
                <HotkeyInput value={settings.hotkey} onChange={(hotkey) => set({ hotkey })} />
            </Field>
            <Field
                stacked
                label="Search hotkey"
                hint="Opens search in the window after you click inside it. Elsewhere the browser's own search runs."
                right={<Toggle checked={settings.searchHotkeyEnabled} onChange={(searchHotkeyEnabled) => set({ searchHotkeyEnabled })} />}
            >
                <HotkeyInput value={settings.searchHotkey} onChange={(searchHotkey) => set({ searchHotkey })} />
            </Field>
            <Field stacked label="Ghost mode hotkey" right={<Toggle checked={settings.ghostModeHotkeyEnabled} onChange={(ghostModeHotkeyEnabled) => set({ ghostModeHotkeyEnabled })} />}>
                <HotkeyInput value={settings.ghostModeHotkey} onChange={(ghostModeHotkey) => set({ ghostModeHotkey })} />
            </Field>
            <Field label="Low performance mode" hint="Turns off blur, shadows and animations, and updates a streaming reply less often.">
                <Toggle checked={settings.performanceMode} onChange={(performanceMode) => set({ performanceMode })} />
            </Field>
        </Section>
    );
}
