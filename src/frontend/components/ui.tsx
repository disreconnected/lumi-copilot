// Small form primitives shared by the toolbar and the settings panel.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './icons';

export function IconButton(props: {
    icon: IconName;
    title: string;
    onClick?: (event: MouseEvent) => void;
    active?: boolean;
    dot?: boolean;
    disabled?: boolean;
    danger?: boolean;
    size?: number;
    class?: string;
}) {
    return (
        <button
            type="button"
            class={`lcp-iconbtn${props.active ? ' lcp-active' : ''}${props.danger ? ' lcp-danger' : ''}${props.class ? ` ${props.class}` : ''}`}
            title={props.title}
            aria-label={props.title}
            disabled={props.disabled}
            onClick={props.onClick}
        >
            <Icon name={props.icon} size={props.size ?? 16} />
            {props.dot && <span class="lcp-dot" />}
        </button>
    );
}

export function Toggle(props: { checked: boolean; onChange(value: boolean): void; label?: string; disabled?: boolean }) {
    return (
        <label class={`lcp-toggle${props.disabled ? ' lcp-disabled' : ''}`}>
            <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} />
            <span class="lcp-toggle-track" aria-hidden="true" />
            {props.label && <span class="lcp-toggle-label">{props.label}</span>}
        </label>
    );
}

/** A labelled settings row: label (and hint) on the left or above, control below/right. */
export function Field(props: { label: string; hint?: string; children: ComponentChildren; stacked?: boolean; right?: ComponentChildren }) {
    return (
        <div class={`lcp-field${props.stacked ? ' lcp-stacked' : ''}`}>
            <div class="lcp-field-head">
                <div class="lcp-field-text">
                    <span class="lcp-field-label">{props.label}</span>
                    {props.hint && <span class="lcp-field-hint">{props.hint}</span>}
                </div>
                {props.right}
            </div>
            <div class="lcp-field-control">{props.children}</div>
        </div>
    );
}

export function Section(props: { title: string; children: ComponentChildren; actions?: ComponentChildren }) {
    return (
        <section class="lcp-section">
            <header class="lcp-section-head">
                <h3>{props.title}</h3>
                {props.actions}
            </header>
            <div class="lcp-section-body">{props.children}</div>
        </section>
    );
}

/** Local edit buffer: commits after a pause in typing and on blur; follows outside changes when not focused. */
function useBuffered<T>(value: T, commit: (value: T) => void, delay: number) {
    const [local, setLocal] = useState(value);
    const editing = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latest = useRef(local);
    const commitRef = useRef(commit);
    commitRef.current = commit;
    useEffect(() => {
        if (!editing.current) {
            setLocal(value);
            latest.current = value;
        }
    }, [value]);
    useEffect(() => () => timer.current && clearTimeout(timer.current), []);
    const flush = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        commitRef.current(latest.current);
    };
    return {
        local,
        change(next: T) {
            editing.current = true;
            latest.current = next;
            setLocal(next);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(flush, delay);
        },
        blur() {
            if (timer.current) flush();
            editing.current = false;
        },
        reset(next: T) {
            if (timer.current) clearTimeout(timer.current);
            timer.current = null;
            editing.current = false;
            latest.current = next;
            setLocal(next);
        },
    };
}

export function TextField(props: { value: string; onCommit(value: string): void; placeholder?: string; maxLength?: number; class?: string }) {
    const buffer = useBuffered(props.value, props.onCommit, 400);
    return (
        <input
            class={`lcp-input ${props.class ?? ''}`}
            type="text"
            value={buffer.local}
            placeholder={props.placeholder}
            maxLength={props.maxLength}
            onInput={(e) => buffer.change((e.target as HTMLInputElement).value)}
            onBlur={buffer.blur}
        />
    );
}

export function TextAreaField(props: { value: string; onCommit(value: string): void; placeholder?: string; rows?: number }) {
    const buffer = useBuffered(props.value, props.onCommit, 500);
    return (
        <textarea
            class="lcp-input lcp-textarea"
            rows={props.rows ?? 5}
            value={buffer.local}
            placeholder={props.placeholder}
            onInput={(e) => buffer.change((e.target as HTMLTextAreaElement).value)}
            onBlur={buffer.blur}
        />
    );
}

export function NumberField(props: { value: number; onCommit(value: number): void; min?: number; max?: number; step?: number; class?: string }) {
    const clamp = (n: number) => Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, n));
    const buffer = useBuffered<string>(String(props.value), (text) => {
        const n = Number(text);
        if (text.trim() !== '' && Number.isFinite(n)) props.onCommit(clamp(Math.round(n * 100) / 100));
    }, 500);
    return (
        <input
            class={`lcp-input lcp-number ${props.class ?? ''}`}
            type="number"
            inputMode="decimal"
            min={props.min}
            max={props.max}
            step={props.step ?? 1}
            value={buffer.local}
            onInput={(e) => buffer.change((e.target as HTMLInputElement).value)}
            onBlur={() => {
                buffer.blur();
                const n = Number(buffer.local);
                buffer.reset(String(Number.isFinite(n) && buffer.local.trim() !== '' ? clamp(n) : props.value));
            }}
        />
    );
}

export function SelectField(props: { value: string; options: Array<{ value: string; label: string }>; onChange(value: string): void; disabled?: boolean }) {
    return (
        <select class="lcp-input lcp-select" value={props.value} disabled={props.disabled} onChange={(e) => props.onChange((e.target as HTMLSelectElement).value)}>
            {props.options.map((option) => (
                <option key={option.value} value={option.value}>
                    {option.label}
                </option>
            ))}
        </select>
    );
}

/** Range input that shows the live value while dragging and commits on release. */
export function Slider(props: { value: number; min: number; max: number; step?: number; onCommit(value: number): void; class?: string; suffix?: string }) {
    const [live, setLive] = useState<number | null>(null);
    const shown = live ?? props.value;
    return (
        <div class={`lcp-slider ${props.class ?? ''}`}>
            <input
                type="range"
                min={props.min}
                max={Math.max(props.min, props.max)}
                step={props.step ?? 1}
                value={shown}
                onInput={(e) => setLive(Number((e.target as HTMLInputElement).value))}
                onChange={(e) => {
                    setLive(null);
                    props.onCommit(Number((e.target as HTMLInputElement).value));
                }}
            />
            <span class="lcp-slider-value">
                {shown}
                {props.suffix}
            </span>
        </div>
    );
}
