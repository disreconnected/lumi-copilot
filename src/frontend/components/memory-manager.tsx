// Memory Manager in a host modal (spec Part 2 §C.7): every stored memory as a tree (Global; Characters -> Chats ->
// Sessions), with toggle, edit and delete per memory, Add and Clear all. Live: the list is the store's `memories`,
// which the backend's 'memory.changed' event keeps current.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { SpindleModalHandle } from 'lumiverse-spindle-types';
import type { Memory, MemoryScope } from '../../shared/types';
import type { Controller } from '../controller';
import { buildMemoryTree, memoryTimeLabel, previewValue, VALUE_PREVIEW_CHARS, type ChatNode, type CharacterNode } from '../lib/memory-tree';
import { useAppState, useController } from './context';
import { openHostModal } from './host-modal';
import { IconButton, SelectField, Toggle } from './ui';

const SCOPE_OPTIONS: Array<{ value: MemoryScope; label: string }> = [
    { value: 'global', label: 'Global (all chats)' },
    { value: 'character', label: 'Character (all chats with this character)' },
    { value: 'chat', label: 'Chat (only this chat)' },
    { value: 'session', label: 'Session (only this Copilot session)' },
];

interface FormState {
    /** Absent when adding. */
    id?: string;
    key: string;
    value: string;
    scope: MemoryScope;
}

let current: SpindleModalHandle | null = null;

export function openMemoryManager(controller: Controller): void {
    if (current) return; // one Manager at a time; the host's close button or Escape closes it
    current = openHostModal(
        controller,
        { title: 'Memory', width: 680, maxHeight: 760 },
        () => <MemoryManager />,
        () => {
            current = null;
        },
    );
}

function MemoryItem(props: { memory: Memory; onEdit(memory: Memory): void }) {
    const controller = useController();
    const { memory } = props;
    const [expanded, setExpanded] = useState(false);
    const long = memory.value.length > VALUE_PREVIEW_CHARS;

    const remove = async () => {
        const ok = await controller.env.confirm({ title: 'Delete Memory', message: `Delete memory "${memory.key}"?`, confirmLabel: 'Delete', danger: true });
        if (ok) await controller.deleteMemory(memory.id);
    };

    return (
        <div class={`lcp-mem-item${memory.disabled ? ' lcp-disabled' : ''}`} data-id={memory.id}>
            <div class="lcp-mem-body">
                <div class="lcp-mem-key">{memory.key}</div>
                {long ? (
                    <button type="button" class="lcp-mem-val lcp-mem-long" title={expanded ? 'Click to collapse' : 'Click to expand'} onClick={() => setExpanded(!expanded)}>
                        {previewValue(memory.value, expanded)}
                    </button>
                ) : (
                    <div class="lcp-mem-val">{memory.value}</div>
                )}
                <div class="lcp-mem-meta">{memoryTimeLabel(memory)}</div>
            </div>
            <div class="lcp-mem-actions">
                <span title={memory.disabled ? 'Enable memory' : 'Disable memory'}>
                    <Toggle checked={!memory.disabled} onChange={(on) => void controller.setMemoryDisabled(memory.id, !on)} />
                </span>
                <IconButton icon="pencil" size={14} title="Edit" class="lcp-small" onClick={() => props.onEdit(memory)} />
                <IconButton icon="trash" size={14} title="Delete" class="lcp-small" danger onClick={() => void remove()} />
            </div>
        </div>
    );
}

function Group(props: { title: string; open?: boolean; children: ComponentChildren }) {
    return (
        <details class="lcp-mem-group" open={props.open}>
            <summary>{props.title}</summary>
            <div class="lcp-mem-group-body">{props.children}</div>
        </details>
    );
}

function MemoryManager() {
    const controller = useController();
    const { memories } = useAppState();
    const [form, setForm] = useState<FormState | null>(null);
    const keyInput = useRef<HTMLInputElement>(null);
    const tree = useMemo(() => buildMemoryTree(memories), [memories]);

    // Open on a fresh list; later changes arrive through 'memory.changed'.
    useEffect(() => {
        void controller.loadMemories();
    }, [controller]);

    useEffect(() => {
        if (form) keyInput.current?.focus();
    }, [form?.id, form === null]);

    const edit = (memory: Memory) => setForm({ id: memory.id, key: memory.key, value: memory.value, scope: memory.scope });
    const canSave = !!form && form.key.trim() !== '' && form.value.trim() !== '';

    const submit = async () => {
        if (!form || !canSave) return;
        if (await controller.saveMemory({ id: form.id, key: form.key.trim(), value: form.value.trim(), scope: form.scope })) setForm(null);
    };

    const clearAll = async () => {
        if (!memories.length) return;
        const ok = await controller.env.confirm({
            title: 'Clear all memories',
            message: `Delete all ${memories.length} ${memories.length === 1 ? 'memory' : 'memories'}? This cannot be undone.`,
            confirmLabel: 'Clear all',
            danger: true,
        });
        if (ok) await controller.clearMemories();
    };

    const renderItems = (list: Memory[]) => list.map((memory) => <MemoryItem key={memory.id} memory={memory} onEdit={edit} />);
    const renderChat = (chat: ChatNode) => (
        <Group key={chat.key} title={chat.name}>
            {renderItems(chat.memories)}
            {chat.sessions.length > 0 && (
                <Group title="Sessions">
                    {chat.sessions.map((session) => (
                        <Group key={session.key} title={session.name}>
                            {renderItems(session.memories)}
                        </Group>
                    ))}
                </Group>
            )}
        </Group>
    );
    const renderCharacter = (character: CharacterNode) => (
        <Group key={character.key} title={character.name} open>
            {renderItems(character.memories)}
            {character.chats.length > 0 && <Group title="Chats">{character.chats.map(renderChat)}</Group>}
        </Group>
    );

    return (
        <div class="lcp-mem">
            <div class="lcp-mem-bar">
                <span class="lcp-muted">
                    {memories.length ? `${memories.length} stored` : 'Nothing stored yet'}
                </span>
                <span class="lcp-spacer" />
                <button type="button" class="lcp-btn lcp-small-btn lcp-primary" disabled={!!form && !form.id} onClick={() => setForm({ key: '', value: '', scope: 'character' })}>
                    Add
                </button>
                <button type="button" class="lcp-btn lcp-small-btn lcp-danger" disabled={!memories.length} onClick={() => void clearAll()}>
                    Clear all
                </button>
            </div>
            {form && (
                <form
                    class="lcp-mem-form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submit();
                    }}
                    onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setForm(null))}
                >
                    <strong>{form.id ? 'Edit Memory' : 'Add Memory'}</strong>
                    <label class="lcp-lbc-label">
                        Category / Key
                        <input
                            ref={keyInput}
                            class="lcp-input"
                            type="text"
                            placeholder="e.g. Preferences, About Me, Profession..."
                            value={form.key}
                            onInput={(e) => setForm({ ...form, key: (e.target as HTMLInputElement).value })}
                        />
                    </label>
                    <label class="lcp-lbc-label">
                        Value
                        <textarea
                            class="lcp-input lcp-textarea"
                            rows={3}
                            placeholder="What to remember..."
                            value={form.value}
                            onInput={(e) => setForm({ ...form, value: (e.target as HTMLTextAreaElement).value })}
                        />
                    </label>
                    <label class="lcp-lbc-label">
                        Scope
                        <SelectField value={form.scope} options={SCOPE_OPTIONS} onChange={(scope) => setForm({ ...form, scope: scope as MemoryScope })} />
                    </label>
                    <p class="lcp-muted lcp-note">
                        {form.id ? 'Changing the scope binds the memory to the chat and session open in Copilot.' : 'Saved for the chat and session open in Copilot.'}
                    </p>
                    <div class="lcp-btn-row">
                        <button type="submit" class="lcp-btn lcp-primary" disabled={!canSave}>{form.id ? 'Save' : 'Add'}</button>
                        <button type="button" class="lcp-btn lcp-ghostbtn" onClick={() => setForm(null)}>Cancel</button>
                    </div>
                </form>
            )}
            <div class="lcp-mem-tree">
                {memories.length === 0 ? (
                    <p class="lcp-muted lcp-mem-empty">
                        No memories yet. Copilot saves facts it should remember when you ask it to, and you can add your own with Add.
                    </p>
                ) : (
                    <>
                        {tree.global.length > 0 && (
                            <Group title="Global" open>
                                {renderItems(tree.global)}
                            </Group>
                        )}
                        {tree.characters.length > 0 && (
                            <Group title="Characters" open>
                                {tree.characters.map(renderCharacter)}
                            </Group>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
