import { useEffect, useRef, useState } from 'preact/hooks';
import type { Session } from '../../shared/types';
import { Icon } from './icons';
import { useAppState, useController } from './context';

/** Keep presses inside the panel away from the host's window-drag handler. */
const stopDrag = (event: Event) => event.stopPropagation();

export function SessionDropdown() {
    const controller = useController();
    const state = useAppState();
    const [open, setOpen] = useState(false);
    const wrap = useRef<HTMLDivElement>(null);
    const sessions = state.bucket?.sessions ?? [];
    const active = sessions.find((s) => s.id === state.bucket?.activeSessionId) ?? null;

    useEffect(() => {
        if (!open) return;
        const onDown = (event: Event) => {
            if (!wrap.current?.contains(event.target as Node)) setOpen(false);
        };
        const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDown, true);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const run = (action: () => unknown) => () => {
        setOpen(false);
        void action();
    };

    const toggle = () => {
        if (!open && state.busy) return controller.env.toast('Please wait for the generation to finish.');
        setOpen(!open);
    };

    return (
        <div class="lcp-sess" ref={wrap}>
            <button type="button" class={`lcp-sess-trigger${open ? ' lcp-open' : ''}`} onClick={toggle} disabled={!state.bucket} title="Sessions">
                <span class="lcp-sess-name">{active ? active.name : state.chatLoading ? 'Loading...' : 'No session'}</span>
                {active?.isTemporary && <span class="lcp-badge">tmp</span>}
                <Icon name="chevronDown" size={14} />
            </button>
            {open && (
                <div class="lcp-sess-panel" onPointerDown={stopDrag} onMouseDown={stopDrag} onTouchStart={stopDrag}>
                    <div class="lcp-sess-list">
                        {sessions.length === 0 && <div class="lcp-sess-empty">No sessions yet</div>}
                        {sessions.map((session) => (
                            <SessionRow
                                key={session.id}
                                session={session}
                                active={session.id === active?.id}
                                onSelect={run(() => controller.selectSession(session.id))}
                                onToggleTemporary={() => void controller.setTemporary(session.id, !session.isTemporary)}
                            />
                        ))}
                    </div>
                    <div class="lcp-sess-actions">
                        <button type="button" class="lcp-linkbtn" onClick={run(() => controller.createSession())}>
                            <Icon name="plus" size={14} /> New
                        </button>
                        <button type="button" class="lcp-linkbtn" disabled={!active} onClick={run(() => active && controller.renameSession(active.id))}>
                            <Icon name="pencil" size={14} /> Rename
                        </button>
                        <button type="button" class="lcp-linkbtn" disabled={!active} onClick={run(() => active && controller.exportSession(active.id))}>
                            <Icon name="download" size={14} /> Export
                        </button>
                        <button type="button" class="lcp-linkbtn" onClick={run(() => controller.importSession())}>
                            <Icon name="upload" size={14} /> Import
                        </button>
                        <button type="button" class="lcp-linkbtn lcp-danger" disabled={!active} onClick={run(() => active && controller.deleteSession(active.id))}>
                            <Icon name="trash" size={14} /> Delete
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

function SessionRow(props: { session: Session; active: boolean; onSelect(): void; onToggleTemporary(): void }) {
    const { session, active } = props;
    return (
        <div class={`lcp-sess-row${active ? ' lcp-active' : ''}`}>
            <button type="button" class="lcp-sess-main" onClick={props.onSelect}>
                <span class="lcp-sess-dot" />
                <span class="lcp-sess-rowname">{session.name}</span>
                {session.isTemporary && <span class="lcp-badge">tmp</span>}
                <span class="lcp-sess-count">{session.messages.length}</span>
            </button>
            {active && (
                <button
                    type="button"
                    class={`lcp-iconbtn lcp-small${session.isTemporary ? ' lcp-active' : ''}`}
                    title={session.isTemporary ? 'Temporary: deleted when you switch away. Click to keep it.' : 'Make temporary (auto-delete when switching)'}
                    onClick={props.onToggleTemporary}
                >
                    <Icon name="clock" size={14} />
                </button>
            )}
        </div>
    );
}
