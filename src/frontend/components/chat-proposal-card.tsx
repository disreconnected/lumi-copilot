// Chat edit card under an assistant reply that carries a chat-changes block (spec §4.6.6; D24, D26-D28).
// The message text is the only persistence: every resolve rewrites the block to the still-pending changes (backend).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ChatChange } from '../../shared/chat-changes';
import {
    CHAT_ACTION_LABELS,
    CHAT_DIFF_ACTIONS,
    chatActionTone,
    chatAppliedToast,
    chatChangeKey,
    chatDiff,
    chatItemWarning,
    chatPreview,
    chatTargetLine,
    cloneChatChange,
    indexPatch,
    isChatInvalid,
    parseIndexList,
    type ChatItem,
} from '../lib/chat-edit';
import { clip } from '../lib/lorebook';
import { okCount, planResolve, reconcileList, settleItems, type ResolveMode } from '../lib/proposals';
import { useController } from './context';
import { openDiffModal } from './diff-viewer';
import { Icon } from './icons';
import { IconButton } from './ui';

const VALIDATE_DELAY_MS = 500;

export function ChatEditCard({ msgId, swipeIndex, changes }: { msgId: string; swipeIndex?: number; changes: ChatChange[] }) {
    const controller = useController();
    const nextId = useRef(0);
    const newId = () => (nextId.current += 1);
    const makeItem = (change: ChatChange, id: number): ChatItem => ({ id, change: cloneChatChange(change) });
    const [items, setItems] = useState<ChatItem[]>(() => changes.map((change) => makeItem(change, newId())));
    const [busy, setBusy] = useState(false);
    const itemsRef = useRef(items);
    itemsRef.current = items;
    /** Changes with a validation request in flight (removed when it answers, so a reset item is checked again). */
    const inflight = useRef(new Set<ChatChange>());
    /** Bumped when a resolve finishes: an answer to a validation started before it describes the pre-apply chat and is dropped. */
    const generation = useRef(0);
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    // The message text changed (a resolve rewrote it, or it was edited elsewhere): keep the items that are still in it.
    const parsedKey = changes.map(chatChangeKey).join('|');
    const latestChanges = useRef(changes);
    latestChanges.current = changes;
    const firstRun = useRef(true);
    useEffect(() => {
        if (firstRun.current) {
            firstRun.current = false;
            return;
        }
        setItems((prev) => reconcileList(prev, latestChanges.current, chatChangeKey, makeItem, newId));
    }, [parsedKey]);

    useEffect(() => () => timers.current.forEach((timer) => clearTimeout(timer)), []);

    /** Check changes against the real chat. A result applies only if its item still holds the change that was sent. */
    const validate = async (list: ChatItem[]): Promise<void> => {
        const target = controller.env.target();
        if (!target || !list.length) return;
        const sent = list.map((item) => ({ id: item.id, change: item.change }));
        const matches = (item: ChatItem) => sent.findIndex((s) => s.id === item.id && s.change === item.change);
        const started = generation.current;
        try {
            const results = await controller.env.api.call('chatEdit.validate', { chatId: target.chatId, changes: sent.map((s) => s.change) });
            if (started !== generation.current) return;
            setItems((prev) =>
                prev.map((item) => {
                    const at = matches(item);
                    return at < 0 ? item : { ...item, validation: results[at] ?? null };
                }),
            );
        } catch {
            if (started !== generation.current) return;
            // Backend unreachable: leave the item applicable; the backend checks again when applying.
            setItems((prev) => prev.map((item) => (matches(item) >= 0 && item.validation === undefined ? { ...item, validation: null } : item)));
        } finally {
            for (const s of sent) inflight.current.delete(s.change);
            if (started !== generation.current) {
                // Dropped: check the items that were reset by the apply against the chat as it is now.
                const again = itemsRef.current.filter((item) => item.validation === undefined && matches(item) >= 0 && !inflight.current.has(item.change));
                for (const item of again) inflight.current.add(item.change);
                void validate(again);
            }
        }
    };

    // First check of every item that has none yet (mount, new items after a re-sync, items reset after an apply).
    useEffect(() => {
        const fresh = items.filter((item) => item.validation === undefined && !inflight.current.has(item.change));
        if (!fresh.length) return;
        for (const item of fresh) inflight.current.add(item.change);
        void validate(fresh);
    }, [items]);

    const revalidateLater = (id: number) => {
        const old = timers.current.get(id);
        if (old) clearTimeout(old);
        timers.current.set(
            id,
            setTimeout(() => {
                timers.current.delete(id);
                const item = itemsRef.current.find((candidate) => candidate.id === id);
                if (!item || inflight.current.has(item.change)) return;
                inflight.current.add(item.change);
                void validate([item]);
            }, VALIDATE_DELAY_MS),
        );
    };

    /** Change one item's proposal. An edit clears the old apply error and schedules the check. */
    const edit = (id: number, patch: Partial<ChatChange>) => {
        setItems((prev) => prev.map((item) => (item.id === id ? { ...item, change: { ...item.change, ...patch }, error: undefined } : item)));
        revalidateLater(id);
    };

    const run = async (mode: ResolveMode) => {
        if (busy) return;
        const plan = planResolve(items.map((item) => ({ id: item.id, change: item.change, invalid: isChatInvalid(item) })), mode);
        if (!plan.apply.length && !plan.reject.length && !plan.dismiss.length) return;
        setBusy(true);
        const results = await controller.resolveChatProposal(msgId, { swipeIndex, apply: plan.apply, reject: plan.reject, dismiss: plan.dismiss, keep: plan.keep });
        setBusy(false);
        if (!results) return; // the failure toast is shown; every item stays pending
        generation.current += 1;
        const ok = okCount(results);
        const failed = results.length - ok;
        const text = chatAppliedToast(ok);
        if (text) controller.env.toast(text, 'success');
        else if (failed) controller.env.toast(`[ChatEdit] ${failed === 1 ? 'The change' : `${failed} changes`} could not be applied. See the warnings on the card.`);
        // Indices move after an add or a delete: what is left is checked again (the message text brings the shifted items).
        setItems((prev) => settleItems(prev, plan, results).map((item) => (ok ? { ...item, validation: undefined } : item)));
    };

    if (!items.length) return null;
    const validCount = items.filter((item) => !isChatInvalid(item)).length;

    return (
        <section class="lcp-lbc" aria-label="Proposed chat edits" aria-busy={busy}>
            <header class="lcp-lbc-head">
                <Icon name="message" size={15} />
                <strong>Proposed chat edits</strong>
                <span class="lcp-badge lcp-badge-accent">{items.length} pending</span>
                <span class="lcp-spacer" />
                <IconButton icon="x" size={14} class="lcp-small" title="Dismiss all pending changes" disabled={busy} onClick={() => void run({ kind: 'dismiss' })} />
            </header>
            <div class="lcp-lbc-items">
                {items.map((item) => (
                    <ChatItemView
                        key={item.id}
                        item={item}
                        busy={busy}
                        onEdit={(patch) => edit(item.id, patch)}
                        onApply={() => void run({ kind: 'apply-one', id: item.id })}
                        onReject={() => void run({ kind: 'reject-one', id: item.id })}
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
    item: ChatItem;
    busy: boolean;
    onEdit(patch: Partial<ChatChange>): void;
    onApply(): void;
    onReject(): void;
}

function ChatItemView({ item, busy, onEdit, onApply, onReject }: ItemProps) {
    const controller = useController();
    const [panel, setPanel] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const { change, validation } = item;
    const warning = chatItemWarning(item);
    const invalid = isChatInvalid(item);
    const preview = chatPreview(change);
    const targets = validation?.targets ?? [];
    const canDiff = CHAT_DIFF_ACTIONS.includes(change.action);

    const showDiff = () => {
        const diff = chatDiff(change, targets);
        if ('note' in diff) controller.env.toast(diff.note, 'success');
        else openDiffModal(controller, diff);
    };
    const togglePreview = () => {
        if (window.getSelection()?.toString()) return; // selecting text must not collapse it
        setExpanded((value) => !value);
    };

    return (
        <article class={`lcp-lbc-item${warning ? ' lcp-invalid' : ''}`}>
            <div class="lcp-lbc-top">
                <span class={`lcp-lbc-action lcp-act-${chatActionTone(change.action)}`}>{CHAT_ACTION_LABELS[change.action]}</span>
                <span class="lcp-lbc-name" title={chatTargetLine(change, validation)}>{chatTargetLine(change, validation)}</span>
                <span class="lcp-spacer" />
                {change.action !== 'delete' && (
                    <IconButton icon="pencil" size={14} class="lcp-small" title={panel ? 'Close the editor' : 'Edit this change'} active={panel} disabled={busy} onClick={() => setPanel((value) => !value)} />
                )}
                {canDiff && (
                    <button type="button" class="lcp-linkbtn lcp-lbc-diffbtn" disabled={!targets.length} title={targets.length ? 'Compare with the current message text' : 'The messages are not available'} onClick={showDiff}>
                        Diff
                    </button>
                )}
                <button type="button" class="lcp-btn lcp-lbc-btn lcp-primary" disabled={busy || invalid} title={invalid ? (warning ?? undefined) : 'Apply this change'} onClick={onApply}>
                    <Icon name="check" size={13} /> Apply
                </button>
                <button type="button" class="lcp-btn lcp-lbc-btn" disabled={busy} title="Reject this change" onClick={onReject}>
                    <Icon name="x" size={13} /> Reject
                </button>
            </div>
            {!panel && preview && (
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
                    {expanded ? preview : clip(preview, 140)}
                </div>
            )}
            {warning && (
                <button type="button" class="lcp-lbc-warning" onClick={() => change.action !== 'delete' && setPanel(true)} title={change.action === 'delete' ? undefined : 'Open the editor'}>
                    ⚠ {warning}
                </button>
            )}
            {panel && <EditPanel change={change} onEdit={onEdit} />}
        </article>
    );
}

function EditPanel({ change, onEdit }: { change: ChatChange; onEdit(patch: Partial<ChatChange>): void }) {
    // The index list box keeps what was typed ("1, " must not be trimmed under the cursor).
    const [indicesText, setIndicesText] = useState((change.msg_indices ?? []).join(', '));
    const action = change.action;
    const patches = change.patches ?? [];
    const pairs = change.replacements ?? [];
    // Editing a search text drops `anchor`: the result falls back to it when search is empty.
    const setPatch = (index: number, part: 'search' | 'replace', value: string) =>
        onEdit({ patches: patches.map((patch, i) => (i === index ? (part === 'search' ? { ...patch, search: value, anchor: undefined } : { ...patch, replace: value }) : patch)) });
    const setPair = (index: number, part: 'search' | 'replace', value: string) =>
        onEdit({ replacements: pairs.map((pair, i) => (i === index ? (part === 'search' ? { ...pair, search: value, anchor: undefined } : { ...pair, replace: value }) : pair)) });

    const range = change.msg_range;
    const setRange = (at: 0 | 1, text: string) => {
        if (!range || !/^\d+$/.test(text.trim())) return;
        const next: [number, number] = [range[0], range[1]];
        next[at] = Number(text.trim());
        onEdit({ msg_range: next });
    };

    return (
        <div class="lcp-lbc-panel">
            {action === 'rename_chat' && (
                <label class="lcp-lbc-label">
                    New name
                    <input class="lcp-input" type="text" value={change.name ?? ''} onInput={(e) => onEdit({ name: (e.target as HTMLInputElement).value })} />
                </label>
            )}
            {action !== 'rename_chat' && change.msg_indices ? (
                <label class="lcp-lbc-label">
                    Message indices (comma-separated)
                    <input
                        class="lcp-input"
                        type="text"
                        value={indicesText}
                        onInput={(e) => {
                            const text = (e.target as HTMLInputElement).value;
                            setIndicesText(text);
                            onEdit({ msg_indices: parseIndexList(text) });
                        }}
                    />
                </label>
            ) : action !== 'rename_chat' && range ? (
                <div class="lcp-lbc-label">
                    Message range (start - end)
                    <div class="lcp-lbc-rangerow">
                        <input class="lcp-input lcp-number" type="number" min={0} aria-label="Range start" value={range[0]} onInput={(e) => setRange(0, (e.target as HTMLInputElement).value)} />
                        <span>-</span>
                        <input class="lcp-input lcp-number" type="number" min={0} aria-label="Range end" value={range[1]} onInput={(e) => setRange(1, (e.target as HTMLInputElement).value)} />
                    </div>
                </div>
            ) : action !== 'rename_chat' ? (
                <label class="lcp-lbc-label">
                    {action === 'add' ? 'Insert before message (empty = append at the end)' : 'Message index'}
                    <input class="lcp-input lcp-number" type="number" min={0} value={change.msg_index ?? ''} onInput={(e) => onEdit(indexPatch((e.target as HTMLInputElement).value))} />
                </label>
            ) : null}
            {action === 'add' && (
                <label class="lcp-lbc-label">
                    Role
                    <select class="lcp-input lcp-select" value={change.role ?? 'assistant'} onChange={(e) => onEdit({ role: (e.target as HTMLSelectElement).value as ChatChange['role'] })}>
                        <option value="user">user</option>
                        <option value="assistant">assistant</option>
                        <option value="system">system</option>
                    </select>
                </label>
            )}
            {(action === 'add' || action === 'overwrite' || action === 'prepend' || action === 'append') && (
                <label class="lcp-lbc-label">
                    Content
                    <textarea class="lcp-input lcp-textarea" rows={5} value={change.content ?? ''} onInput={(e) => onEdit({ content: (e.target as HTMLTextAreaElement).value })} />
                </label>
            )}
            {action === 'replace' && (
                <>
                    {patches.map((patch, index) => (
                        <div class="lcp-lbc-patch" key={index}>
                            <div class="lcp-lbc-patchhead">
                                <span class="lcp-lbc-label">Patch {index + 1}</span>
                                {patches.length > 1 && (
                                    <button type="button" class="lcp-linkbtn lcp-danger" onClick={() => onEdit({ patches: patches.filter((_, i) => i !== index) })}>
                                        <Icon name="x" size={12} /> Remove
                                    </button>
                                )}
                            </div>
                            <label class="lcp-lbc-label">
                                Anchor
                                <textarea class="lcp-input lcp-textarea" rows={2} placeholder="first unique words || last unique words" value={patch.search} onInput={(e) => setPatch(index, 'search', (e.target as HTMLTextAreaElement).value)} />
                            </label>
                            <label class="lcp-lbc-label">
                                Replace
                                <textarea class="lcp-input lcp-textarea" rows={2} value={patch.replace} onInput={(e) => setPatch(index, 'replace', (e.target as HTMLTextAreaElement).value)} />
                            </label>
                        </div>
                    ))}
                    <div>
                        <button type="button" class="lcp-btn lcp-small-btn" onClick={() => onEdit({ patches: [...patches, { search: '', replace: '' }] })}>
                            <Icon name="plus" size={12} /> Add patch
                        </button>
                    </div>
                </>
            )}
            {action === 'bulk_replace' &&
                pairs.map((pair, index) => (
                    <div class="lcp-lbc-patch" key={index}>
                        <label class="lcp-lbc-label">
                            Replace pair {index + 1}: anchor
                            <textarea class="lcp-input lcp-textarea" rows={2} value={pair.search} onInput={(e) => setPair(index, 'search', (e.target as HTMLTextAreaElement).value)} />
                        </label>
                        <label class="lcp-lbc-label">
                            Replace
                            <textarea class="lcp-input lcp-textarea" rows={2} value={pair.replace} onInput={(e) => setPair(index, 'replace', (e.target as HTMLTextAreaElement).value)} />
                        </label>
                    </div>
                ))}
            {action === 'regex' && (
                <>
                    <label class="lcp-lbc-label">
                        Regex pattern
                        <input class="lcp-input" type="text" value={change.regex ?? ''} onInput={(e) => onEdit({ regex: (e.target as HTMLInputElement).value })} />
                    </label>
                    <label class="lcp-lbc-label">
                        Replace
                        <input class="lcp-input" type="text" value={change.replace ?? ''} onInput={(e) => onEdit({ replace: (e.target as HTMLInputElement).value })} />
                    </label>
                </>
            )}
        </div>
    );
}
