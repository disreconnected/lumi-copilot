import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useAppState } from './context';
import { Icon } from './icons';
import { Message } from './message';

const STICK_THRESHOLD = 80;

export function MessageList() {
    const state = useAppState();
    const box = useRef<HTMLDivElement>(null);
    const stuck = useRef(true);
    const [away, setAway] = useState(false);
    const session = state.bucket?.sessions.find((s) => s.id === state.bucket?.activeSessionId) ?? null;
    const messages = session?.messages ?? [];
    const stream = state.stream;
    const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;

    const scrollToBottom = () => {
        const el = box.current;
        if (el) el.scrollTop = el.scrollHeight;
    };

    // A new session or chat starts at the bottom.
    useEffect(() => {
        stuck.current = true;
        setAway(false);
        scrollToBottom();
    }, [session?.id, state.chatId]);

    // Follow new content while the user has not scrolled up.
    useLayoutEffect(() => {
        if (stuck.current) scrollToBottom();
    }, [messages.length, stream?.content, stream?.reasoning, stream?.toolCalls, stream?.ask?.askId, stream?.round?.round]);

    // Lumiverse takes a hidden float widget out of the page, which resets scrollTop; restore it when the list is laid out again.
    const savedTop = useRef(0);
    useEffect(() => {
        const el = box.current;
        if (!el || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => {
            if (el.clientHeight === 0) return;
            if (stuck.current) scrollToBottom();
            else el.scrollTop = savedTop.current;
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const onScroll = () => {
        const el = box.current;
        if (!el || el.clientHeight === 0) return;
        savedTop.current = el.scrollTop;
        const isNear = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD;
        stuck.current = isNear;
        setAway((previous) => (previous === !isNear ? previous : !isNear));
    };

    return (
        <div class="lcp-messages-wrap">
            <div class="lcp-messages" ref={box} onScroll={onScroll}>
                {messages.length === 0 ? (
                    <div class="lcp-empty">
                        <Icon name="bot" size={28} />
                        <strong>Ask about your story</strong>
                        <span>Brainstorm, check continuity or plan the next scene. Nothing here is added to the roleplay.</span>
                    </div>
                ) : (
                    messages.map((msg) => (
                        <Message
                            key={msg.id}
                            msg={msg}
                            live={stream && stream.messageId === msg.id ? stream : null}
                            isLastAssistant={msg.id === lastAssistantId}
                            busy={!!state.busy}
                        />
                    ))
                )}
                {state.busy && !stream && (
                    <div class="lcp-msg lcp-assistant">
                        <div class="lcp-bubble">
                            <div class="lcp-typing" aria-label="Generating"><span /><span /><span /></div>
                        </div>
                    </div>
                )}
            </div>
            {away && (
                <button
                    type="button"
                    class="lcp-jump"
                    title="Scroll to the latest message"
                    onClick={() => {
                        stuck.current = true;
                        scrollToBottom();
                        setAway(false);
                    }}
                >
                    <Icon name="arrowDown" size={16} />
                </button>
            )}
        </div>
    );
}
