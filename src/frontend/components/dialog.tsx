import { useEffect, useRef, useState } from 'preact/hooks';
import type { DialogRequest } from '../controller/types';
import { useAppState, useController } from './context';
import { Icon } from './icons';
import { Toggle } from './ui';

/** In-window name dialog (new session, rename, new profile...). */
export function DialogHost() {
    const state = useAppState();
    return state.dialog ? <NameDialog key={`${state.dialog.title}|${state.dialog.initial}`} request={state.dialog} /> : null;
}

function NameDialog({ request }: { request: DialogRequest }) {
    const controller = useController();
    const [value, setValue] = useState(request.initial);
    const [checked, setChecked] = useState(request.checkbox?.initial ?? false);
    const input = useRef<HTMLInputElement>(null);

    useEffect(() => {
        input.current?.focus();
        input.current?.select();
    }, []);

    const ok = () => controller.answerDialog({ value, checked });
    const cancel = () => controller.answerDialog(null);

    return (
        <div class="lcp-overlay lcp-dialog-overlay" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
            <form
                class="lcp-dialog"
                onSubmit={(e) => {
                    e.preventDefault();
                    ok();
                }}
                onKeyDown={(e) => e.key === 'Escape' && cancel()}
            >
                <h3>{request.title}</h3>
                <label class="lcp-field-label" for="lcp-dialog-input">{request.label}</label>
                <input id="lcp-dialog-input" ref={input} class="lcp-input" type="text" value={value} onInput={(e) => setValue((e.target as HTMLInputElement).value)} />
                {request.checkbox && <Toggle checked={checked} onChange={setChecked} label={request.checkbox.label} />}
                <div class="lcp-dialog-actions">
                    <button type="button" class="lcp-btn lcp-ghostbtn" onClick={cancel}>Cancel</button>
                    <button type="submit" class="lcp-btn lcp-primary">{request.okLabel}</button>
                </div>
            </form>
        </div>
    );
}

export function Toast() {
    const controller = useController();
    const { toast } = useAppState();
    if (!toast) return null;
    return (
        <div class={`lcp-toast${toast.tone === 'success' ? ' lcp-success' : ''}`} role="status" key={toast.id}>
            <span>{toast.text}</span>
            <button type="button" class="lcp-iconbtn lcp-small" title="Dismiss" onClick={() => controller.dismissToast()}>
                <Icon name="x" size={12} />
            </button>
        </div>
    );
}
