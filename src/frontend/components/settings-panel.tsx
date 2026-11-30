// The in-window settings overlay: "Global" and "This session" tabs.
import { useEffect, useState } from 'preact/hooks';
import { overrideCount } from '../lib/overrides';
import { useAppState, useController } from './context';
import { IconButton } from './ui';
import { GlobalTab } from './settings/global-tab';
import { SessionTab } from './settings/session-tab';

export function SettingsPanel() {
    const controller = useController();
    const state = useAppState();
    const [tab, setTab] = useState<'global' | 'session'>('global');
    const session = controller.env.activeSession();
    const count = overrideCount(session?.overrides, state.settings as unknown as Record<string, unknown>);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !state.dialog) controller.setUi({ settingsOpen: false });
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [controller, state.dialog]);

    return (
        <div class="lcp-settings">
            <div class="lcp-settings-bar">
                <div class="lcp-tabs" role="tablist">
                    <button type="button" role="tab" class={`lcp-tab${tab === 'global' ? ' lcp-active' : ''}`} onClick={() => setTab('global')}>
                        Global
                    </button>
                    <button type="button" role="tab" class={`lcp-tab${tab === 'session' ? ' lcp-active' : ''}`} onClick={() => setTab('session')}>
                        This session
                        {count > 0 && <span class="lcp-badge lcp-badge-accent">{count}</span>}
                    </button>
                </div>
                <span class="lcp-spacer" />
                <IconButton icon="x" title="Close settings" onClick={() => controller.setUi({ settingsOpen: false })} />
            </div>
            <div class="lcp-settings-scroll">{tab === 'global' ? <GlobalTab /> : <SessionTab />}</div>
        </div>
    );
}
