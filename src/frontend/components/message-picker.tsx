// Message picker (D44): choose which roleplay messages Copilot sees instead of the last N. Opened from the toolbar
// in a host modal; the picks are stored by message id with session.setPicked.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { SpindleModalHandle } from 'lumiverse-spindle-types';
import { errorMessage } from '../../shared/rpc';
import type { PickerMessage } from '../../shared/types';
import type { Controller } from '../controller';
import { invert, missingPickCount, orderedIds, selectAll, selectLast, toggleOtherAuthors, toggleRange, toggleSameAuthor } from '../lib/picker';
import { useAppState, useController } from './context';
import { openHostModal } from './host-modal';
import { Icon } from './icons';

let current: SpindleModalHandle | null = null;

export function openMessagePicker(controller: Controller): void {
    if (current) return;
    // The picker belongs to the chat and session it was opened for (picks never land on another one).
    const target = controller.env.target();
    if (!target) return;
    current = openHostModal(
        controller,
        { title: 'Pick messages', width: 680, maxHeight: 760 },
        (handle) => <MessagePicker target={target} close={() => handle.dismiss()} />,
        () => {
            current = null;
        },
    );
}

function MessagePicker({ target, close }: { target: { chatId: string; sessionId: string }; close(): void }) {
    const controller = useController();
    const { settings } = useAppState();
    // Read once, when the picker opens: it edits this snapshot of the target session's picks.
    const stored = useRef(controller.store.get().bucket?.sessions.find((s) => s.id === target.sessionId)?.pickedMessageIds).current;
    const [messages, setMessages] = useState<PickerMessage[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(stored ?? []));
    const [lastCount, setLastCount] = useState(Math.max(1, Math.min(settings.contextDepth || 10, 999)));
    const [saving, setSaving] = useState(false);
    const lastClicked = useRef<string | null>(null);
    const list = useRef<HTMLDivElement>(null);

    // Another chat (or none) took over: close, so these picks cannot be saved to it.
    useEffect(
        () =>
            controller.store.subscribe(() => {
                if (controller.store.get().chatId !== target.chatId) close();
            }),
        [controller, target, close],
    );

    useEffect(() => {
        controller.pickerMessages(target).then(
            (result) => {
                setMessages(result.messages);
                // Picks of messages that are gone are not shown (the note counts them); saving drops them.
                const present = new Set(result.messages.map((m) => m.id));
                setSelected((previous) => new Set([...previous].filter((id) => present.has(id))));
            },
            (e) => setError(errorMessage(e)),
        );
    }, [controller, target]);

    // Start at the first picked message.
    useEffect(() => {
        if (messages) list.current?.querySelector('.lcp-selected')?.scrollIntoView({ block: 'center' });
    }, [messages]);

    const missing = useMemo(() => (messages ? missingPickCount(stored, messages) : 0), [messages, stored]);

    if (error) return <div class="lcp-pk"><p class="lcp-error-text">{error}</p></div>;
    if (!messages) return <div class="lcp-pk"><p class="lcp-muted">Loading the chat...</p></div>;

    const onRowClick = (message: PickerMessage, event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }) => {
        const previous = lastClicked.current;
        if (event.ctrlKey || event.metaKey) setSelected(toggleSameAuthor(messages, selected, message.id));
        else if (event.altKey) setSelected(toggleOtherAuthors(messages, selected, message.id));
        else if (event.shiftKey && previous) setSelected(toggleRange(messages, selected, previous, message.id));
        else {
            const next = new Set(selected);
            if (next.has(message.id)) next.delete(message.id);
            else next.add(message.id);
            setSelected(next);
        }
        lastClicked.current = message.id;
    };

    const save = async () => {
        setSaving(true);
        const ok = await controller.setPicked(orderedIds(messages, selected), target);
        setSaving(false);
        if (ok) close();
    };

    return (
        <div class="lcp-pk">
            <div class="lcp-pk-bar">
                <button type="button" class="lcp-btn lcp-small-btn" onClick={() => setSelected(selectAll(messages))}>Select all</button>
                <button type="button" class="lcp-btn lcp-small-btn" onClick={() => setSelected(invert(messages, selected))}>Invert</button>
                <button type="button" class="lcp-btn lcp-small-btn" onClick={() => setSelected(new Set())}>Clear</button>
                <span class="lcp-pk-last">
                    <button type="button" class="lcp-btn lcp-small-btn" title="Select only the last messages of the chat" onClick={() => setSelected(selectLast(messages, lastCount))}>
                        Last
                    </button>
                    <input
                        class="lcp-input lcp-number lcp-pk-n"
                        type="number"
                        min={1}
                        max={Math.max(1, messages.length)}
                        value={lastCount}
                        aria-label="How many of the last messages"
                        onInput={(e) => setLastCount(Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value)) || 1))}
                    />
                </span>
            </div>
            {missing > 0 && (
                <p class="lcp-pk-note">
                    {missing} picked message{missing === 1 ? ' is' : 's are'} no longer in the chat and will be dropped when you save.
                </p>
            )}
            <div class="lcp-pk-list" ref={list}>
                {messages.length === 0 ? (
                    <p class="lcp-muted lcp-pk-empty">No messages in this chat.</p>
                ) : (
                    messages.map((message) => {
                        const on = selected.has(message.id);
                        return (
                            <div
                                key={message.id}
                                class={`lcp-pk-row${on ? ' lcp-selected' : ''}${message.role === 'user' ? ' lcp-user' : ''}`}
                                role="checkbox"
                                aria-checked={on}
                                tabIndex={0}
                                onClick={(e) => onRowClick(message, e)}
                                onKeyDown={(e) => {
                                    if (e.key === ' ' || e.key === 'Enter') {
                                        e.preventDefault();
                                        onRowClick(message, e);
                                    }
                                }}
                            >
                                <span class="lcp-pk-cb">{on && <Icon name="check" size={12} />}</span>
                                <div class="lcp-pk-info">
                                    <div class="lcp-pk-meta">
                                        <span class="lcp-pk-idx">#{message.index}</span>
                                        <span class="lcp-pk-name">{message.name}</span>
                                        {message.hidden && <span class="lcp-badge">hidden</span>}
                                    </div>
                                    <div class="lcp-pk-text">{message.preview || '(empty)'}</div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
            <div class="lcp-pk-foot">
                <span class="lcp-muted">{selected.size} selected</span>
                <span class="lcp-spacer" />
                <button type="button" class="lcp-btn lcp-ghostbtn" onClick={close}>Cancel</button>
                <button type="button" class="lcp-btn lcp-primary" disabled={saving} onClick={() => void save()}>
                    Save
                </button>
            </div>
        </div>
    );
}
