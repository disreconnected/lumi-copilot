// One entry of the Lorebook Manager: edit name, keys and content, toggle it, set its Copilot injection override.
import { useState } from 'preact/hooks';
import type { LbEntryPatch } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { LbEntry } from '../../shared/types';
import { copyText } from '../lib/files';
import { changedEntryPatch, draftFromEntry, entryName, type EntryDraft } from '../lib/lorebook';
import { useController } from './context';
import { Icon } from './icons';
import { Toggle } from './ui';

interface Props {
    bookId: string;
    bookName: string;
    entry: LbEntry;
    /** Copilot injection override of this entry: true = force on, false = force off, undefined = default. */
    override: boolean | undefined;
    onOverride(value: boolean | undefined): void;
    onSaved(entry: LbEntry): void;
    onDeleted(id: string): void;
    onBack(): void;
    notify(text: string, isError?: boolean): void;
}

export function LorebookEntryDetail({ bookId, bookName, entry, override, onOverride, onSaved, onDeleted, onBack, notify }: Props) {
    const controller = useController();
    // What the form started from. Saving compares against this, not against the live list, so a change made elsewhere
    // while the form is open is never written back by an untouched field.
    const [baseline, setBaseline] = useState(entry);
    const [draft, setDraft] = useState<EntryDraft>(() => draftFromEntry(entry));
    const [busy, setBusy] = useState(false);
    const patch = changedEntryPatch(baseline, draft);
    const dirty = Object.keys(patch).length > 0;
    const set = (part: Partial<EntryDraft>) => setDraft((prev) => ({ ...prev, ...part }));

    const store = async (change: LbEntryPatch) => {
        setBusy(true);
        try {
            const saved = await controller.env.api.call('lorebook.saveEntry', { bookId, entryId: entry.id, patch: change });
            return saved;
        } catch (error) {
            notify(`Could not save: ${errorMessage(error)}`, true);
            return null;
        } finally {
            setBusy(false);
        }
    };

    const save = async () => {
        if (!dirty) return;
        const saved = await store(patch);
        if (!saved) return;
        setBaseline(saved);
        setDraft(draftFromEntry(saved));
        onSaved(saved);
        notify('Entry saved');
    };

    // The Enabled switch saves at once (spec §3.7.2); the text fields wait for Save.
    const setEnabled = async (enabled: boolean) => {
        const saved = await store({ disabled: !enabled });
        if (!saved) return;
        setBaseline((prev) => ({ ...prev, disabled: saved.disabled }));
        onSaved(saved);
        notify(enabled ? 'Entry enabled' : 'Entry disabled');
    };

    const remove = async () => {
        const ok = await controller.env.confirm({
            title: 'Delete entry',
            message: `Delete "${entryName(baseline)}" from "${bookName}"? This cannot be undone.`,
            confirmLabel: 'Delete',
            danger: true,
        });
        if (!ok) return;
        setBusy(true);
        try {
            await controller.env.api.call('lorebook.deleteEntry', { entryId: entry.id });
            onDeleted(entry.id);
        } catch (error) {
            notify(`Could not delete: ${errorMessage(error)}`, true);
            setBusy(false);
        }
    };

    const copy = async () => notify((await copyText(draft.content)) ? 'Content copied' : 'Could not copy', false);

    return (
        <div class="lcp-lbd">
            <div class="lcp-lbd-bar">
                <button type="button" class="lcp-linkbtn" onClick={onBack}>
                    <Icon name="chevronLeft" size={14} /> Back
                </button>
                <strong class="lcp-lbd-title" title={entryName(baseline)}>{entryName(baseline)}</strong>
                <span class="lcp-spacer" />
                <button type="button" class="lcp-linkbtn" onClick={() => void copy()}>
                    <Icon name="copy" size={13} /> Copy
                </button>
                <button type="button" class="lcp-btn lcp-primary" disabled={busy || !dirty} onClick={() => void save()}>
                    <Icon name="save" size={13} /> Save
                </button>
                <button type="button" class="lcp-btn lcp-danger" disabled={busy} onClick={() => void remove()}>
                    <Icon name="trash" size={13} /> Delete
                </button>
            </div>
            <div class="lcp-lbd-form">
                <label class="lcp-lbc-label">
                    Name / comment
                    <input class="lcp-input" type="text" value={draft.comment} onInput={(e) => set({ comment: (e.target as HTMLInputElement).value })} />
                </label>
                <label class="lcp-lbc-label">
                    Keys (comma-separated)
                    <input class="lcp-input" type="text" value={draft.key} placeholder="keyword, another, /regex/i" onInput={(e) => set({ key: (e.target as HTMLInputElement).value })} />
                </label>
                <label class="lcp-lbc-label">
                    Secondary keys (comma-separated)
                    <input class="lcp-input" type="text" value={draft.keysecondary} onInput={(e) => set({ keysecondary: (e.target as HTMLInputElement).value })} />
                </label>
                <label class="lcp-lbc-label">
                    Content
                    <textarea class="lcp-input lcp-textarea lcp-lbd-content" rows={10} value={draft.content} onInput={(e) => set({ content: (e.target as HTMLTextAreaElement).value })} />
                </label>
                <div class="lcp-lbd-row">
                    <span class="lcp-lbc-label">Lorebook status</span>
                    <Toggle label={baseline.disabled ? 'Disabled' : 'Enabled'} checked={!baseline.disabled} disabled={busy} onChange={(on) => void setEnabled(on)} />
                </div>
                <div class="lcp-lbd-row">
                    <span class="lcp-lbc-label">Copilot context injection</span>
                    <div class="lcp-lbd-seg" role="group" aria-label="Copilot context injection">
                        <button type="button" class={`lcp-btn lcp-small-btn${override === undefined ? ' lcp-primary' : ''}`} aria-pressed={override === undefined} onClick={() => onOverride(undefined)}>Default</button>
                        <button type="button" class={`lcp-btn lcp-small-btn${override === true ? ' lcp-primary' : ''}`} aria-pressed={override === true} onClick={() => onOverride(true)}>Force on</button>
                        <button type="button" class={`lcp-btn lcp-small-btn${override === false ? ' lcp-primary' : ''}`} aria-pressed={override === false} onClick={() => onOverride(false)}>Force off</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
