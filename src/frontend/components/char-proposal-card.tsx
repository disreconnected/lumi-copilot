// Character edit cards under an assistant reply that carries a character-changes block (spec §4.2.7, §4.2.8; D22-D25).
// One card per character. The message text is the only persistence: every resolve rewrites the block (backend).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { groupChangesByCharacter, type CharChange } from '../../shared/char-changes';
import { errorMessage } from '../../shared/rpc';
import type { ApiResult } from '../../shared/api';
import type { CharEntity, PersonaEntity } from '../../shared/types';
import {
    charActionLabel,
    charActionTone,
    charAppliedToast,
    charChangeKey,
    charDiffPair,
    charDiffTitle,
    charFieldTitle,
    charPreview,
    cloneCharChange,
    validateCharChange,
    withCharacter,
    type CharItem,
} from '../lib/character';
import { clip } from '../lib/lorebook';
import { okCount, planResolve, reconcileList, settleItems, type ResolveMode } from '../lib/proposals';
import { useController } from './context';
import { openDiffModal } from './diff-viewer';
import { useDebounced } from './hooks';
import { Icon } from './icons';
import { IconButton } from './ui';

type Entities = ApiResult<'character.entities'>;

const VALIDATE_DELAY_MS = 300;
const EVENT_DELAY_MS = 300;

interface GroupsProps {
    msgId: string;
    swipeIndex?: number;
    changes: CharChange[];
}

/** Loads the chat's characters once for the message, routes the changes, renders one card per character. */
export function CharacterProposals({ msgId, swipeIndex, changes }: GroupsProps) {
    const controller = useController();
    const [data, setData] = useState<Entities | null>(null);
    const [error, setError] = useState<string | null>(null);
    const seq = useRef(0);

    const load = async (): Promise<void> => {
        const target = controller.env.target();
        if (!target) return;
        const token = ++seq.current;
        try {
            const result = await controller.env.api.call('character.entities', { chatId: target.chatId });
            if (token !== seq.current || controller.store.get().chatId !== target.chatId) return;
            setData(result);
            setError(null);
        } catch (e) {
            if (token === seq.current) setError(errorMessage(e));
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;

    useEffect(() => {
        void loadRef.current();
        let timer: ReturnType<typeof setTimeout> | null = null;
        const off = controller.env.rpc.onEvent('character.changed', () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => void loadRef.current(), EVENT_DELAY_MS);
        });
        return () => {
            off();
            if (timer) clearTimeout(timer);
            seq.current += 1;
        };
    }, [controller]);

    /** The character after an apply: in place before the new bucket renders, so routing never sees its old name. */
    const adopt = (character: CharEntity) => {
        seq.current += 1; // a load started before the apply must not bring the old values back
        setData((prev) => (prev ? withCharacter(prev, character) : prev));
    };

    const groups = useMemo(
        () => (data ? groupChangesByCharacter(changes, data.characters, data.userName, data.mainId) : []),
        [data, changes.map(charChangeKey).join('|'), changes.map((change) => change.char ?? '').join('|')],
    );

    if (!data) {
        return error ? (
            <section class="lcp-lbc" aria-label="Proposed character edits">
                <div class="lcp-lbc-item lcp-invalid">
                    <div class="lcp-lbc-warning">⚠ Could not load the characters: {error}</div>
                    <div><button type="button" class="lcp-btn lcp-lbc-btn" onClick={() => void load()}>Retry</button></div>
                </div>
            </section>
        ) : null;
    }
    if (!groups.length) {
        return (
            <section class="lcp-lbc" aria-label="Proposed character edits">
                <div class="lcp-lbc-item lcp-invalid">
                    <div class="lcp-lbc-warning">⚠ This chat has no character to apply the proposed edits to.</div>
                    <div><button type="button" class="lcp-btn lcp-lbc-btn" onClick={() => void load()}>Retry</button></div>
                </div>
            </section>
        );
    }
    return (
        <>
            {groups.map((group) => {
                const entity = data.characters.find((candidate) => candidate.id === group.characterId);
                return entity ? (
                    <CharEditCard
                        key={group.characterId}
                        msgId={msgId}
                        swipeIndex={swipeIndex}
                        entity={entity}
                        persona={data.persona}
                        changes={group.changes}
                        onCharacter={adopt}
                        reload={() => void load()}
                    />
                ) : null;
            })}
        </>
    );
}

interface CardProps {
    msgId: string;
    swipeIndex?: number;
    entity: CharEntity;
    persona: PersonaEntity | null;
    changes: CharChange[];
    onCharacter(character: CharEntity): void;
    reload(): void;
}

function CharEditCard({ msgId, swipeIndex, entity, persona, changes, onCharacter, reload }: CardProps) {
    const controller = useController();
    const nextId = useRef(0);
    const newId = () => (nextId.current += 1);
    const makeItem = (change: CharChange, id: number): CharItem => ({ id, change: cloneCharChange(change) });
    const [items, setItems] = useState<CharItem[]>(() => changes.map((change) => makeItem(change, newId())));
    const [busy, setBusy] = useState(false);

    // The message text changed (a resolve rewrote it, or it was edited elsewhere): keep the items that are still in it.
    const parsedKey = changes.map(charChangeKey).join('|');
    const latestChanges = useRef(changes);
    latestChanges.current = changes;
    const firstRun = useRef(true);
    useEffect(() => {
        if (firstRun.current) {
            firstRun.current = false;
            return;
        }
        setItems((prev) => reconcileList(prev, latestChanges.current, charChangeKey, makeItem, newId));
    }, [parsedKey]);

    // Local validation against the entity values: on mount, a pause after every edit, and whenever the values reload.
    const settled = useDebounced(items, VALIDATE_DELAY_MS);
    const checks = useMemo(
        () => new Map(settled.map((item) => [item.id, { change: item.change, warning: validateCharChange(item.change, entity, persona) }])),
        [settled, entity, persona],
    );
    const validationOf = (item: CharItem): string | null => {
        const check = checks.get(item.id);
        return check ? check.warning : null;
    };
    const warningOf = (item: CharItem): string | null => item.error ?? validationOf(item);

    const edit = (id: number, patch: Partial<CharChange>) =>
        setItems((prev) => prev.map((item) => (item.id === id ? { ...item, change: { ...item.change, ...patch }, error: undefined } : item)));

    const run = async (mode: ResolveMode) => {
        if (busy) return;
        const plan = planResolve(items.map((item) => ({ id: item.id, change: item.change, invalid: validationOf(item) !== null })), mode);
        if (!plan.apply.length && !plan.reject.length && !plan.dismiss.length) return;
        setBusy(true);
        const results = await controller.resolveCharacterProposal(msgId, {
            swipeIndex,
            characterId: entity.id,
            apply: plan.apply,
            reject: plan.reject,
            dismiss: plan.dismiss,
            keep: plan.keep,
        }, onCharacter);
        setBusy(false);
        if (!results) return; // the failure toast is shown; every item stays pending
        const ok = okCount(results);
        const failed = results.length - ok;
        const text = charAppliedToast(ok, entity.name);
        if (text) controller.env.toast(text, 'success');
        else if (failed) controller.env.toast(`[CharEdit] ${failed === 1 ? 'The change' : `${failed} changes`} could not be applied. See the warnings on the card.`);
        setItems((prev) => settleItems(prev, plan, results));
        if (ok) reload(); // the values changed: the remaining items are checked against the new ones
    };

    if (!items.length) return null;
    const validCount = items.filter((item) => validationOf(item) === null).length;

    return (
        <section class="lcp-lbc" aria-label={`Proposed edits: ${entity.name}`} aria-busy={busy}>
            <header class="lcp-lbc-head">
                <Icon name="user" size={15} />
                <strong title={`Proposed edits: ${entity.name}`}>Proposed edits: {entity.name}</strong>
                <span class="lcp-badge lcp-badge-accent">{items.length} pending</span>
                <span class="lcp-spacer" />
                <IconButton icon="x" size={14} class="lcp-small" title="Dismiss all pending changes" disabled={busy} onClick={() => void run({ kind: 'dismiss' })} />
            </header>
            <div class="lcp-lbc-items">
                {items.map((item) => (
                    <CharItemView
                        key={item.id}
                        item={item}
                        warning={warningOf(item)}
                        invalid={validationOf(item) !== null}
                        entity={entity}
                        persona={persona}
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
    item: CharItem;
    warning: string | null;
    invalid: boolean;
    entity: CharEntity;
    persona: PersonaEntity | null;
    busy: boolean;
    onEdit(patch: Partial<CharChange>): void;
    onApply(): void;
    onReject(): void;
}

function CharItemView({ item, warning, invalid, entity, persona, busy, onEdit, onApply, onReject }: ItemProps) {
    const controller = useController();
    const [panel, setPanel] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const { change } = item;
    const preview = charPreview(change);
    const pair = charDiffPair(change, entity, persona);

    const showDiff = () => {
        if (!pair) return;
        openDiffModal(controller, { title: charDiffTitle(change, entity.name), original: pair.original, modified: pair.modified });
    };
    const togglePreview = () => {
        if (window.getSelection()?.toString()) return; // selecting text must not collapse it
        setExpanded((value) => !value);
    };

    return (
        <article class={`lcp-lbc-item${warning ? ' lcp-invalid' : ''}`}>
            <div class="lcp-lbc-top">
                <span class={`lcp-lbc-action lcp-act-${charActionTone(change.action)}`}>{charActionLabel(change)}</span>
                <span class="lcp-lbc-name" title={charFieldTitle(change)}>{charFieldTitle(change)}</span>
                <span class="lcp-spacer" />
                <IconButton icon="pencil" size={14} class="lcp-small" title={panel ? 'Close the editor' : 'Edit this change'} active={panel} disabled={busy} onClick={() => setPanel((value) => !value)} />
                <button type="button" class="lcp-linkbtn lcp-lbc-diffbtn" disabled={!pair} title={pair ? 'Compare with the current value' : 'Not available while the change has a warning'} onClick={showDiff}>
                    Diff
                </button>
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
                <button type="button" class="lcp-lbc-warning" onClick={() => setPanel(true)} title="Open the editor">
                    ⚠ {warning}
                </button>
            )}
            {panel && <EditPanel change={change} onEdit={onEdit} />}
        </article>
    );
}

function EditPanel({ change, onEdit }: { change: CharChange; onEdit(patch: Partial<CharChange>): void }) {
    const patches = change.patches ?? [];
    const setPatch = (index: number, part: 'search' | 'replace', value: string) =>
        onEdit({ patches: patches.map((patch, i) => (i === index ? { ...patch, [part]: value } : patch)) });

    if (change.action !== 'replace') {
        return (
            <div class="lcp-lbc-panel">
                <label class="lcp-lbc-label">
                    Value
                    <textarea class="lcp-input lcp-textarea" rows={5} value={change.value ?? ''} onInput={(e) => onEdit({ value: (e.target as HTMLTextAreaElement).value })} />
                </label>
            </div>
        );
    }
    return (
        <div class="lcp-lbc-panel">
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
        </div>
    );
}
