// The window content: header, toolbar, messages, composer, with the settings overlay and dialogs on top.
import { Composer, QuickPromptsBar } from './composer';
import { useAppState, useController } from './context';
import { LightboxHost } from './attachments';
import { DialogHost, Toast } from './dialog';
import { Header } from './header';
import { MessageList } from './message-list';
import { SearchBar } from './search-bar';
import { SettingsPanel } from './settings-panel';
import { Toolbar } from './toolbar';

export interface AppProps {
    resizable: boolean;
    onClose(): void;
    onToggleGhost(): void;
    onResizeStart(event: PointerEvent): void;
}

function Placeholder({ title, text, action }: { title: string; text?: string; action?: { label: string; run(): void } }) {
    return (
        <div class="lcp-placeholder">
            <strong>{title}</strong>
            {text && <span class="lcp-muted">{text}</span>}
            {action && (
                <button type="button" class="lcp-btn" onClick={action.run}>
                    {action.label}
                </button>
            )}
        </div>
    );
}

export function App(props: AppProps) {
    const controller = useController();
    const state = useAppState();
    const { settings } = state;
    // A fullscreen window over the chat is unreadable when translucent, so mobile ignores the normal opacity.
    const opacity = (state.ghost ? settings.ghostModeOpacity : state.isMobile ? 100 : settings.opacity) / 100;

    let body;
    if (state.phase === 'error') {
        body = <Placeholder title="Copilot could not start" text={state.error ?? undefined} action={{ label: 'Retry', run: () => void controller.init() }} />;
    } else if (state.phase === 'loading') {
        body = <Placeholder title="Starting Copilot..." />;
    } else if (!state.chatId) {
        body = <Placeholder title="Open a chat to use Copilot" text="Copilot works next to a roleplay chat and keeps its own conversation for each one." />;
    } else if (!state.bucket) {
        body = <Placeholder title={state.chatLoading ? 'Loading the chat...' : 'Could not load this chat'} action={state.chatLoading ? undefined : { label: 'Retry', run: () => void controller.setChat(state.chatId) }} />;
    } else {
        body = (
            <>
                <Toolbar />
                <SearchBar />
                <MessageList />
                <QuickPromptsBar />
                <Composer />
            </>
        );
    }

    return (
        <div
            class={`lcp-window lcp-scope${state.ghost ? ' lcp-ghost' : ''}${state.isMobile ? ' lcp-mobile' : ''}${settings.performanceMode ? ' lcp-lowperf' : ''}`}
            style={{ opacity, ['--lcp-font-scale' as string]: String(settings.fontScale) }}
        >
            <Header onClose={props.onClose} onToggleGhost={props.onToggleGhost} />
            <div class="lcp-content">{body}</div>
            {state.settingsOpen && <SettingsPanel />}
            <DialogHost />
            <LightboxHost />
            <Toast />
            {props.resizable && <div class="lcp-resize" onPointerDown={props.onResizeStart as never} title="Resize" />}
        </div>
    );
}
