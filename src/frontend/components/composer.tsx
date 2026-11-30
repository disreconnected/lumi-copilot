import { useEffect, useRef, useState } from 'preact/hooks';
import { useAppState, useController } from './context';
import { Icon } from './icons';

const MAX_HEIGHT = 180;

export function QuickPromptsBar() {
    const controller = useController();
    const { settings, busy } = useAppState();
    const prompts = settings.quickPrompts;
    if (!settings.quickPromptsVisible || !prompts.length) return null;
    return (
        <div
            class="lcp-qp-bar"
            onWheel={(e) => {
                // A vertical wheel scrolls the chip row sideways.
                const bar = e.currentTarget as HTMLElement;
                if (bar.scrollWidth > bar.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    bar.scrollLeft += e.deltaY;
                    e.preventDefault();
                }
            }}
        >
            {prompts.map((prompt) => (
                <button
                    key={prompt.id}
                    type="button"
                    class="lcp-qp-chip"
                    disabled={!!busy}
                    title={prompt.text.length > 100 ? `${prompt.text.slice(0, 100)}...` : prompt.text}
                    onClick={() => void controller.send(prompt.text)}
                >
                    {prompt.icon && <span class="lcp-qp-icon">{prompt.icon}</span>}
                    <span>{prompt.label}</span>
                </button>
            ))}
        </div>
    );
}

export function Composer() {
    const controller = useController();
    const state = useAppState();
    const [text, setText] = useState('');
    const area = useRef<HTMLTextAreaElement>(null);
    const textRef = useRef(text);
    textRef.current = text;
    const busy = !!state.busy;
    const wasBusy = useRef(false);

    useEffect(() => {
        controller.setDraftReader(() => textRef.current);
        return () => controller.setDraftReader(() => '');
    }, [controller]);

    useEffect(() => {
        const el = area.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    }, [text]);

    // Give the input back to the user when a reply is finished.
    useEffect(() => {
        if (wasBusy.current && !busy) area.current?.focus();
        wasBusy.current = busy;
    }, [busy]);

    const submit = () => {
        const value = text.trim();
        if (!value || busy) return;
        setText('');
        void controller.send(value);
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        if (state.isMobile) return; // Enter is a newline on mobile
        event.preventDefault();
        submit();
    };

    return (
        <div class="lcp-composer">
            <textarea
                ref={area}
                class="lcp-input lcp-composer-input"
                rows={1}
                placeholder={state.isMobile ? 'Ask Copilot...' : 'Ask Copilot... (Enter to send, Shift+Enter for a new line)'}
                value={text}
                disabled={busy}
                onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
                onKeyDown={onKeyDown}
            />
            {busy ? (
                <button type="button" class="lcp-send lcp-stop" title="Stop generating" onClick={() => controller.stop()}>
                    <Icon name="stop" size={16} />
                </button>
            ) : (
                <button type="button" class="lcp-send" title="Send" disabled={!text.trim()} onClick={submit}>
                    <Icon name="send" size={16} />
                </button>
            )}
        </div>
    );
}
