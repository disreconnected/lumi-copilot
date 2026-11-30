// Content of Copilot's tab in Lumiverse's settings: a short description, the enable switch and a way into the window.
import { useAppState, useController } from './context';
import { Toggle } from './ui';

export function HostSettingsTab({ openWindow }: { openWindow(): void }) {
    const controller = useController();
    const { settings, phase } = useAppState();
    return (
        <div class="lcp-scope lcp-hosttab">
            <p>
                Copilot is an out-of-character assistant that floats beside your roleplay chat. Ask it about the story, brainstorm the next
                scene or check continuity; nothing it writes is added to the roleplay.
            </p>
            <div class="lcp-field">
                <div class="lcp-field-head">
                    <div class="lcp-field-text">
                        <span class="lcp-field-label">Enable Copilot</span>
                        <span class="lcp-field-hint">Turning it off hides the window and its hotkeys.</span>
                    </div>
                </div>
                <div class="lcp-field-control">
                    <Toggle checked={settings.enabled} disabled={phase !== 'ready'} onChange={(enabled) => controller.updateSettings({ enabled })} />
                </div>
            </div>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn lcp-primary" disabled={!settings.enabled} onClick={openWindow}>
                    Open Copilot
                </button>
            </div>
            <p class="lcp-muted">
                Hotkey: {settings.hotkeyEnabled ? settings.hotkey : 'off'}. All other settings are in the window (sliders button in its header).
            </p>
        </div>
    );
}
