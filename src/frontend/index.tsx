// Frontend entry: wires the controller, the floating window, the input-bar action, hotkeys and the settings tab.
import { render } from 'preact';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { BOT_SVG } from './components/icons';
import { ControllerContext } from './components/context';
import { HostSettingsTab } from './components/host-settings-tab';
import { createController } from './controller';
import { installCompletion } from './lib/completion';
import { installDebugListeners, recordRpc } from './lib/debug-log';
import { parseHotkey, matchesHotkey } from './lib/hotkeys';
import { installSearchHotkey } from './lib/search';
import { createRpcClient } from './rpc-client';
import { STYLES } from './styles';
import { createWindowManager } from './window-manager';

const LOG = '[lumi-copilot]';

export function setup(ctx: SpindleFrontendContext) {
    const cleanups: Array<() => void> = [];
    const track = (cleanup: () => void) => cleanups.push(cleanup);

    const rpc = createRpcClient(ctx, recordRpc);
    track(() => rpc.dispose());
    track(ctx.dom.addStyle(STYLES));

    const controller = createController(ctx, rpc);
    track(() => controller.dispose());
    const manager = createWindowManager(ctx, controller);
    track(() => manager.destroy());
    controller.start();

    const settings = () => controller.store.get().settings;

    // Debug log (own errors, changed setting names), completion sounds and the search hotkey.
    track(
        installDebugListeners({
            readSettings: () => ({ ready: controller.store.get().phase === 'ready', settings: settings() }),
            subscribe: (listener) => controller.store.subscribe(listener),
        }),
    );
    track(
        installCompletion({
            settings,
            loadSound: async (id) => (await rpc.call<{ dataUrl: string }>('sounds.get', { id })).dataUrl,
        }),
    );
    track(
        installSearchHotkey({
            settings,
            isVisible: () => manager.isVisible(),
            widgetRoot: () => manager.getWidget()?.root ?? null,
            hasChat: () => !!controller.store.get().bucket,
            isBlocked: () => controller.store.get().settingsOpen || controller.store.get().dialog !== null || controller.store.get().lightbox !== null,
        }),
    );

    // Input bar action ("Copilot" in the composer's extras menu).
    try {
        const action = ctx.ui.registerInputBarAction({
            id: 'lumi_copilot_open',
            label: 'Copilot',
            subtitle: settings().hotkeyEnabled ? settings().hotkey : undefined,
            iconSvg: BOT_SVG,
            enabled: settings().enabled,
        });
        track(action.onClick(() => manager.toggle()));
        track(() => action.destroy());
        let shown = '';
        track(
            controller.store.subscribe(() => {
                const { enabled, hotkey, hotkeyEnabled } = settings();
                const key = `${enabled}|${hotkey}|${hotkeyEnabled}`;
                if (key === shown) return;
                shown = key;
                action.setEnabled(enabled);
                action.setSubtitle(hotkeyEnabled ? hotkey : undefined);
            }),
        );
    } catch (error) {
        console.warn(`${LOG} could not register the input bar action:`, error);
    }

    // Global hotkeys. Bubble phase, so inputs that handle their own keys (the hotkey recorder) win.
    const onKey = (event: KeyboardEvent) => {
        const current = settings();
        if (!current.enabled) return;
        if (current.hotkeyEnabled && matchesHotkey(event, parseHotkey(current.hotkey))) {
            event.preventDefault();
            manager.toggle();
        } else if (current.ghostModeHotkeyEnabled && manager.isVisible() && matchesHotkey(event, parseHotkey(current.ghostModeHotkey))) {
            event.preventDefault();
            manager.toggleGhost();
        }
    };
    document.addEventListener('keydown', onKey);
    track(() => document.removeEventListener('keydown', onKey));

    // Copilot's tab in Lumiverse's settings (frontend-extensibility-v2): description, enable switch, open button.
    if (typeof ctx.ui.registerSettingsTab === 'function') {
        try {
            const tab = ctx.ui.registerSettingsTab({
                id: 'lumi_copilot',
                title: 'Copilot',
                shortName: 'Copilot',
                iconSvg: BOT_SVG,
                description: 'Out-of-character assistant window for brainstorming and questions about your story.',
                keywords: ['copilot', 'assistant', 'ooc', 'brainstorm'],
            });
            render(
                <ControllerContext.Provider value={controller}>
                    <HostSettingsTab openWindow={() => manager.show()} />
                </ControllerContext.Provider>,
                tab.root,
            );
            track(() => {
                render(null, tab.root);
                tab.destroy();
            });
        } catch (error) {
            console.warn(`${LOG} could not register the settings tab:`, error);
        }
    }

    // Debug handle for browser tests.
    const debug = {
        ctx,
        rpc,
        controller,
        toggle: () => manager.toggle(),
        show: () => manager.show(),
        getWidget: () => manager.getWidget(),
        getState: () => controller.getSnapshot(),
    };
    (window as unknown as { __lumiCopilot?: unknown }).__lumiCopilot = debug;
    track(() => {
        if ((window as unknown as { __lumiCopilot?: unknown }).__lumiCopilot === debug) delete (window as unknown as { __lumiCopilot?: unknown }).__lumiCopilot;
    });

    // Persist unsaved settings if the page goes away.
    const onHide = () => void controller.flushSettings();
    window.addEventListener('pagehide', onHide);
    track(() => window.removeEventListener('pagehide', onHide));

    return () => {
        for (const cleanup of cleanups.reverse()) {
            try {
                cleanup();
            } catch {
                /* keep tearing down */
            }
        }
    };
}
