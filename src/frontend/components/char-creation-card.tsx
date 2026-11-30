// Character creation card under a reply that carries a character-create block (spec §4.3.3; D30).
import { useRef, useState } from 'preact/hooks';
import type { CharCreation } from '../../shared/char-changes';
import { CREATION_FIELDS, creationDraft, type CreationDraft } from '../lib/character';
import { useController } from './context';
import { Icon } from './icons';
import { IconButton } from './ui';

interface Props {
    msgId: string;
    swipeIndex?: number;
    data: CharCreation;
}

export function CharCreationCard({ msgId, swipeIndex, data }: Props) {
    const controller = useController();
    const [draft, setDraft] = useState<CreationDraft>(() => creationDraft(data));
    const [working, setWorking] = useState<'create' | 'reject' | 'dismiss' | null>(null);
    const busy = working !== null;
    const nameInput = useRef<HTMLInputElement>(null);
    const set = (key: keyof CreationDraft, value: string) => setDraft((prev) => ({ ...prev, [key]: value }));

    const send = async (mode: 'create' | 'reject' | 'dismiss') => {
        if (busy) return;
        const name = draft.name.trim();
        if (mode === 'create' && !name) {
            controller.env.toast('Character name is required.');
            nameInput.current?.focus();
            return;
        }
        setWorking(mode);
        const result = await controller.resolveCreationProposal(msgId, {
            swipeIndex,
            mode,
            data: { ...draft, name: name || data.name_suggestion || 'New Character' },
        });
        setWorking(null);
        // On failure the toast says why and the card stays, so the user can try again (D30).
        if (result && mode === 'create') controller.env.toast(`Character "${name}" created.`, 'success');
    };

    return (
        <section class="lcp-lbc" aria-label="New character proposal" aria-busy={busy}>
            <header class="lcp-lbc-head">
                <Icon name="userPlus" size={15} />
                <strong>New Character Proposal</strong>
                <span class="lcp-spacer" />
                <IconButton icon="x" size={14} class="lcp-small" title="Dismiss the proposal" disabled={busy} onClick={() => void send('dismiss')} />
            </header>
            <div class="lcp-lbc-body">
                <p class="lcp-muted lcp-lbc-hint">Review and edit the proposed character. Name is required.</p>
                {CREATION_FIELDS.map((field) => (
                    <label class="lcp-lbc-label" key={field.key}>
                        {field.label}
                        {field.rows ? (
                            <textarea class="lcp-input lcp-textarea" rows={field.rows} value={draft[field.key]} disabled={busy} onInput={(e) => set(field.key, (e.target as HTMLTextAreaElement).value)} />
                        ) : (
                            <input
                                class="lcp-input"
                                type="text"
                                ref={field.key === 'name' ? nameInput : undefined}
                                value={draft[field.key]}
                                disabled={busy}
                                onInput={(e) => set(field.key, (e.target as HTMLInputElement).value)}
                            />
                        )}
                    </label>
                ))}
            </div>
            <footer class="lcp-lbc-foot">
                <button type="button" class="lcp-btn lcp-primary" disabled={busy} onClick={() => void send('create')}>
                    <Icon name="userPlus" size={14} /> {working === 'create' ? 'Creating…' : 'Create character'}
                </button>
                <button type="button" class="lcp-btn" disabled={busy} onClick={() => void send('reject')}>
                    <Icon name="x" size={14} /> Cancel
                </button>
            </footer>
        </section>
    );
}
