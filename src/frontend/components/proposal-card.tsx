// Proposal card under an assistant reply that carries a lorebook-changes block (spec §3.5.1, §3.5.2; D15, D18, D20, D21).
// The message text is the only persistence: every resolve rewrites the block to the still-pending changes.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { LbChange } from '../../shared/lb-changes';
import { previewChangeContent } from '../../shared/lb-changes';
import {
    ACTION_LABELS,
    appliedToast,
    bookNameOptions,
    changeKey,
    clip,
    cloneChange,
    isInvalid,
    itemName,
    itemWarning,
    keysLine,
    parseKeyList,
    planResolve,
    previewSource,
    reconcileItems,
    settleResolve,
    type CardItem,
    type ResolveMode,
} from '../lib/lorebook';
import { useController } from './context';
import { openDiffModal } from './diff-viewer';
import { Icon } from './icons';
import { IconButton, Toggle } from './ui';

const NEW_BOOK = '__lcp_new_book__';
const OUTLET_NOTE = "Lumiverse's roleplay does not use outlet entries; Copilot still sees them.";
const DIFF_ACTIONS: ReadonlyArray<LbChange['action']> = ['edit', 'patch', 'prepend', 'append'];

export function ProposalCard({ msgId, swipeIndex, changes }: { msgId: string; swipeIndex?: number; changes: LbChange[] }) {
    const controller = useController();
    const nextId = useRef(0);
    const newId = () => (nextId.current += 1);
    const [items, setItems] = useState<CardItem[]>(() => changes.map((change) => ({ id: newId(), change: cloneChange(change) })));
    const [busy, setBusy] = useState(false);
    const [bookNames, setBookNames] = useState<string[]>([]);
    const [created, setCreated] = useState<string[]>([]);
    const itemsRef = useRef(items);
    itemsRef.current = items;
    /** Changes with a validation request in flight (removed when it answers, so a reset item is checked again). */
    const inflight = useRef(new Set<LbChange>());
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    // The message text changed (a resolve rewrote it, or it was edited elsewhere): keep the items that are still in it.
    const parsedKey = changes.map(changeKey).join('|');
    const latestChanges = useRef(changes);
    latestChanges.current = changes;
    const firstRun = useRef(true);
    useEffect(() => {
        if (firstRun.current) {
            firstRun.current = false;
            return;
        }
        setItems((prev) => reconcileItems(prev, latestChanges.current, newId));
    }, [parsedKey]);

    // Active book names for the dropdown.
    useEffect(() => {
        const target = controller.env.target();
        if (!target) return;
        let alive = true;
        controller.env.api.call('lorebook.overview', target).then(
            (overview) => alive && setBookNames(overview.books.map((book) => book.name)),
            () => {
                /* the dropdown still offers the proposal's own book */
            },
        );
        return () => {
            alive = false;
        };
    }, [controller]);

    useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), []);

    /** Check changes against the real books. A result applies only if its item still holds the change that was sent. */
    const validate = async (list: CardItem[]): Promise<void> => {
        const target = controller.env.target();
        if (!target || !list.length) return;
        const sent = list.map((item) => ({ id: item.id, change: item.change }));
        const matches = (item: CardItem) => sent.findIndex((s) => s.id === item.id && s.change === item.change);
        try {
            const results = await controller.env.api.call('lorebook.validate', { chatId: target.chatId, changes: sent.map((s) => s.change) });
            setItems((prev) =>
                prev.map((item) => {
                    const at = matches(item);
                    return at < 0 ? item : { ...item, validation: results[at] ?? null };
                }),
            );
        } catch {
            // Backend unreachable: leave the item applicable; the backend checks again when applying.
            setItems((prev) => prev.map((item) => (matches(item) >= 0 && item.validation === undefined ? { ...item, validation: null } : item)));
        } finally {
            for (const s of sent) inflight.current.delete(s.change);
        }
    };

    // First check of every item that has none yet (mount, new items after a re-sync).
    useEffect(() => {
        const fresh = items.filter((item) => item.validation === undefined && !inflight.current.has(item.change));
        if (!fresh.length) return;
        for (const item of fresh) inflight.current.add(item.change);
        void validate(fresh);
    }, [items]);

    const revalidateLater = (id: number, delay: number) => {
        const old = timers.current.get(id);
        if (old) clearTimeout(old);
        timers.current.set(
            id,
            setTimeout(() => {
                timers.current.delete(id);
                const item = itemsRef.current.find((candidate) => candidate.id === id);
                if (item) void validate([item]);
            }, delay),
        );
    };

    /** Change one item's proposal. An edit clears the old apply error; `check` re-validates (book or anchors changed). */
    const edit = (id: number, patch: Partial<LbChange>, check?: 'now' | 'later') => {
        setItems((prev) => prev.map((item) => (item.id === id ? { ...item, change: { ...item.change, ...patch }, error: undefined } : item)));
        if (check) revalidateLater(id, check === 'now' ? 0 : 500);
    };

    const run = async (mode: ResolveMode) => {
        if (busy) return;
        const plan = planResolve(items, mode);
        if (!plan.apply.length && !plan.reject.length && !plan.dismiss.length) return;
        setBusy(true);
        const results = await controller.resolveProposal(msgId, { swipeIndex, apply: plan.apply, reject: plan.reject, dismiss: plan.dismiss, keep: plan.keep });
        setBusy(false);
        if (!results) return; // the failure toast is shown; every item stays pending
        const ok = results.filter((result) => result.ok).length;
        const failed = results.length - ok;
        const text = appliedToast(ok);
        if (text) controller.env.toast(text, 'success');
        else if (failed) controller.env.toast(`[LB] ${failed === 1 ? 'The change' : `${failed} changes`} could not be applied. See the warnings on the card.`);
        for (const note of results.map((result) => result.note).filter(Boolean)) controller.env.toast(`[LB] ${note}`);
        // An applied change can move another item's target (two patches on one entry): check what is left again.
        setItems((prev) => settleResolve(prev, plan, results).map((item) => (ok ? { ...item, validation: undefined } : item)));
    };

    if (!items.length) return null;
    const validCount = items.filter((item) => !isInvalid(item)).length;
    const allBooks = [...bookNames, ...created];

    return (
        <section class="lcp-lbc" aria-label="Proposed lorebook changes" aria-busy={busy}>
            <header class="lcp-lbc-head">
                <Icon name="book" size={15} />
                <strong>Proposed lorebook changes</strong>
                <span class="lcp-badge lcp-badge-accent">{items.length} pending</span>
                <span class="lcp-spacer" />
                <IconButton icon="x" size={14} class="lcp-small" title="Dismiss all pending changes" disabled={busy} onClick={() => void run({ kind: 'dismiss' })} />
            </header>
            <div class="lcp-lbc-items">
                {items.map((item) => (
                    <CardItemView
                        key={item.id}
                        item={item}
                        busy={busy}
                        bookNames={allBooks}
                        onEdit={(patch, check) => edit(item.id, patch, check)}
                        onApply={() => void run({ kind: 'apply-one', id: item.id })}
                        onReject={() => void run({ kind: 'reject-one', id: item.id })}
                        onNewBook={async () => {
                            const result = await controller.ask({ title: 'New lorebook', label: 'Lorebook name', initial: '', okLabel: 'Use' });
                            const name = result?.value.trim();
                            if (!name) return false;
                            setCreated((prev) => (prev.includes(name) ? prev : [...prev, name]));
                            edit(item.id, { worldName: name }, 'now');
                            return true;
                        }}
                    />
                ))}
            </div>
            {items.length > 1 && (
                <footer class="lcp-lbc-foot">
                    <button type="button" class="lcp-btn lcp-primary" disabled={busy || validCount === 0} title={validCount < items.length ? 'Items with a warning are skipped' : undefined} onClick={() => void run({ kind: 'apply-all' })}>
                        <Icon name="check" size={14} /> Apply all
                    </button>
                    <button type="button" class="lcp-btn" disabled={busy} onClick={() => void run({ kind: 'reject-all' })}>
                        <Icon name="x" size={14} /> Reject all
                    </button>
                </footer>
            )}
        </section>
    );
}

interface ItemProps {
    item: CardItem;
    busy: boolean;
    bookNames: string[];
    onEdit(patch: Partial<LbChange>, check?: 'now' | 'later'): void;
    onApply(): void;
    onReject(): void;
    /** Ask for a name and set it as the book; resolves false when cancelled. */
    onNewBook(): Promise<boolean>;
}

function CardItemView({ item, busy, bookNames, onEdit, onApply, onReject, onNewBook }: ItemProps) {
    const controller = useController();
    const [panel, setPanel] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const { change, validation } = item;
    const warning = itemWarning(item);
    const name = itemName(item);
    const book = change.worldName || validation?.bookName || '';
    const options = bookNameOptions(bookNames, book);
    const outlet = !!(change.outlet || change.outlet_name);
    const preview = previewSource(change);
    const keys = keysLine(change);
    const canDiff = DIFF_ACTIONS.includes(change.action);
    const original = validation?.originalContent;

    const showDiff = () => {
        if (original === undefined) return;
        openDiffModal(controller, {
            title: `Diff: "${name}" in ${validation?.bookName || change.worldName || '?'}`,
            original,
            modified: previewChangeContent(change, original),
        });
    };

    const togglePreview = () => {
        if (window.getSelection()?.toString()) return; // selecting text must not collapse it
        setExpanded((value) => !value);
    };

    return (
        <article class={`lcp-lbc-item${warning ? ' lcp-invalid' : ''}`}>
            <div class="lcp-lbc-top">
                <span class={`lcp-lbc-action lcp-act-${change.action}`}>{ACTION_LABELS[change.action]}</span>
                <span class="lcp-lbc-name" title={name}>{name}</span>
                {change.constant === true && <span class="lcp-lbc-star" title="Constant: always injected" aria-label="Constant">★</span>}
                <span class="lcp-spacer" />
                {change.action !== 'delete' && (
                    <IconButton icon="pencil" size={14} class="lcp-small" title={panel ? 'Close the editor' : 'Edit this change'} active={panel} disabled={busy} onClick={() => setPanel((value) => !value)} />
                )}
                {canDiff && (
                    <button type="button" class="lcp-linkbtn lcp-lbc-diffbtn" disabled={original === undefined} title={original === undefined ? 'The original entry is not available' : 'Compare with the current entry'} onClick={showDiff}>
                        Diff
                    </button>
                )}
                <button type="button" class="lcp-btn lcp-lbc-btn lcp-primary" disabled={busy || isInvalid(item)} title={isInvalid(item) ? (warning ?? undefined) : 'Apply this change'} onClick={onApply}>
                    <Icon name="check" size={13} /> Apply
                </button>
                <button type="button" class="lcp-btn lcp-lbc-btn" disabled={busy} title="Reject this change" onClick={onReject}>
                    <Icon name="x" size={13} /> Reject
                </button>
            </div>
            <div class="lcp-lbc-bookrow">
                <select
                    class="lcp-input lcp-select lcp-lbc-book"
                    aria-label="Lorebook"
                    title="Lorebook this change goes to"
                    value={book}
                    disabled={busy}
                    onChange={async (event) => {
                        const select = event.target as HTMLSelectElement;
                        if (select.value === NEW_BOOK) {
                            if (!(await onNewBook())) select.value = book;
                            return;
                        }
                        onEdit({ worldName: select.value }, 'now');
                    }}
                >
                    {!book && <option value="" disabled>Choose a lorebook…</option>}
                    {options.map((optionName) => (
                        <option key={optionName} value={optionName}>{optionName}</option>
                    ))}
                    {change.action === 'add' && <option value={NEW_BOOK}>Create new lorebook…</option>}
                </select>
                {validation?.willCreateBook && <span class="lcp-lbc-note">New lorebook "{book}" will be created.</span>}
            </div>
            {outlet && <div class="lcp-lbc-note">{OUTLET_NOTE}</div>}
            {preview && (
                <div
                    class={`lcp-lbc-preview${expanded ? ' lcp-expanded' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    title={expanded ? 'Click to collapse' : 'Click to show everything'}
                    onClick={togglePreview}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setExpanded((value) => !value);
                        }
                    }}
                >
                    {expanded ? preview : clip(preview)}
                </div>
            )}
            {change.action !== 'delete' && <div class={`lcp-lbc-keys${keys.keep ? ' lcp-dim' : ''}`}>{keys.text}</div>}
            {warning && (
                <button type="button" class="lcp-lbc-warning" onClick={() => change.action !== 'delete' && setPanel(true)} title={change.action === 'delete' ? undefined : 'Open the editor'}>
                    ⚠ {warning}
                </button>
            )}
            {panel && change.action !== 'delete' && <EditPanel change={change} onEdit={onEdit} />}
        </article>
    );
}

function EditPanel({ change, onEdit }: { change: LbChange; onEdit(patch: Partial<LbChange>, check?: 'now' | 'later'): void }) {
    // The keys box keeps what was typed ("a, " must not be trimmed under the cursor). triggers stay null until it is used.
    const [keysText, setKeysText] = useState(change.triggers ? change.triggers.join(', ') : '');
    const isPatch = change.action === 'patch';
    const setPatch = (index: number, part: 'search' | 'replace', value: string) =>
        onEdit({ patches: (change.patches ?? []).map((patch, i) => (i === index ? { ...patch, [part]: value } : patch)) }, part === 'search' ? 'later' : undefined);

    return (
        <div class="lcp-lbc-panel">
            <label class="lcp-lbc-label">
                Name
                <input class="lcp-input" type="text" value={change.name ?? ''} onInput={(e) => onEdit({ name: (e.target as HTMLInputElement).value })} />
            </label>
            <label class="lcp-lbc-label">
                Keys (comma-separated)
                <input
                    class="lcp-input"
                    type="text"
                    value={keysText}
                    placeholder="Empty keeps the original keys"
                    onInput={(e) => {
                        const text = (e.target as HTMLInputElement).value;
                        setKeysText(text);
                        // An emptied box keeps the original keys; "always inject" is the Constant toggle's job.
                        const keys = parseKeyList(text);
                        onEdit({ triggers: keys.length ? keys : null });
                    }}
                />
            </label>
            {isPatch ? (
                (change.patches ?? []).map((patch, index) => (
                    <div class="lcp-lbc-patch" key={index}>
                        <label class="lcp-lbc-label">
                            Anchor (range){(change.patches?.length ?? 0) > 1 ? ` ${index + 1}` : ''}
                            <textarea class="lcp-input lcp-textarea" rows={2} value={patch.search} onInput={(e) => setPatch(index, 'search', (e.target as HTMLTextAreaElement).value)} />
                        </label>
                        <label class="lcp-lbc-label">
                            Replace
                            <textarea class="lcp-input lcp-textarea" rows={2} value={patch.replace} onInput={(e) => setPatch(index, 'replace', (e.target as HTMLTextAreaElement).value)} />
                        </label>
                    </div>
                ))
            ) : (
                <label class="lcp-lbc-label">
                    Content
                    <textarea class="lcp-input lcp-textarea" rows={5} value={change.content ?? ''} onInput={(e) => onEdit({ content: (e.target as HTMLTextAreaElement).value })} />
                </label>
            )}
            <div class="lcp-lbc-toggles">
                <Toggle label="Constant (always inject)" checked={change.constant === true} onChange={(value) => onEdit({ constant: value })} />
                <Toggle label="Outlet entry" checked={!!change.outlet} onChange={(value) => onEdit({ outlet: value })} />
            </div>
            {change.outlet && (
                <label class="lcp-lbc-label">
                    Outlet name
                    <input class="lcp-input" type="text" value={change.outlet_name ?? ''} onInput={(e) => onEdit({ outlet_name: (e.target as HTMLInputElement).value })} />
                </label>
            )}
        </div>
    );
}
