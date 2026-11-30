// Character Manager in a host modal (spec §4.5, design "Frontend"). Left: the persona (locked) and the chat's characters
// with an include checkbox; right: the open one's banner, Current info tab and Overrides tab.
// Host modals have no close guard, so unsaved edits live outside the component and a closed Manager asks afterwards
// (also when the chat changes under it: the old chat's edits are asked about and saved to the old chat).
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import type { SpindleModalHandle } from 'lumiverse-spindle-types';
import type { ApiResult, CharFieldValues } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { Controller } from '../controller';
import { PERSONA_ID, hasUnsavedEdits, withExcluded, type Edits } from '../lib/char-manager';
import { Avatar, CharacterDetail } from './character-detail';
import { useAppState, useController } from './context';
import { openHostModal } from './host-modal';
import { Icon } from './icons';
import { IconButton } from './ui';

type Entities = ApiResult<'character.entities'>;
type Notice = { text: string; error: boolean } | null;

const EVENT_DELAY_MS = 300;

/** What the Manager remembers outside the component: unsaved edits (by entity id), names for the question, the view. */
const memory = {
    chatId: null as string | null,
    edits: {} as Record<string, Edits>,
    names: {} as Record<string, string>,
    selected: null as string | null,
    tab: 'info' as 'info' | 'overrides',
};
let current: SpindleModalHandle | null = null;

function resetMemory(chatId: string | null): void {
    memory.chatId = chatId;
    memory.edits = {};
    memory.names = {};
    memory.selected = null;
}

/** Write one entity's edits. Throws the RPC error. */
async function saveEntity(controller: Controller, chatId: string, entityId: string, values: Edits): Promise<ApiResult<'character.save'>> {
    return controller.env.api.call('character.save', {
        chatId,
        target: entityId === PERSONA_ID ? { kind: 'persona' } : { kind: 'character', id: entityId },
        values: values as CharFieldValues,
    });
}

/** The edits of one chat's entities, captured so they can be settled after the memory moved on to another chat. */
interface Pending {
    chatId: string | null;
    edits: Record<string, Edits>;
    names: Record<string, string>;
}

const pendingOf = (): Pending => ({ chatId: memory.chatId, edits: memory.edits, names: memory.names });
let settling: Promise<void> = Promise.resolve();

/** Ask for each entity that still has edits. Discard drops them; a failed save keeps them while that chat is still the one in memory. */
async function settle(controller: Controller, pending: Pending): Promise<void> {
    const { chatId, edits: all, names } = pending;
    if (!chatId) return;
    for (const entityId of Object.keys(all)) {
        const edits = all[entityId];
        if (!edits || !Object.keys(edits).length) continue;
        const name = names[entityId] || 'this character';
        const save = await controller.env.confirm({ title: 'Unsaved changes', message: `Save changes to ${name}?`, confirmLabel: 'Save', cancelLabel: 'Discard' });
        if (!save) {
            delete all[entityId];
            continue;
        }
        try {
            await saveEntity(controller, chatId, entityId, edits);
            delete all[entityId];
            controller.env.toast(`Saved ${name}.`, 'success');
        } catch (error) {
            const kept = all === memory.edits ? 'The changes are kept for the next time the Character Manager opens.' : 'The changes were discarded.';
            controller.env.toast(`Failed to save ${name}: ${errorMessage(error)} ${kept}`);
        }
    }
}

/** One settle at a time: a second request for the same edits (closed, then reopened elsewhere) finds them already answered. */
function settleUnsaved(controller: Controller, pending: Pending): void {
    settling = settling.then(() => settle(controller, pending)).catch(() => undefined);
}

/** Point the memory at `chatId`. The old chat's unsaved edits are asked about (and saved to the old chat), not dropped. Returns true when it moved. */
function moveMemory(controller: Controller, chatId: string | null): boolean {
    if (memory.chatId === chatId) return false;
    const old = pendingOf();
    resetMemory(chatId);
    if (hasUnsavedEdits(old.edits)) settleUnsaved(controller, old);
    return true;
}

export function openCharacterManager(controller: Controller): void {
    if (current) return; // one Manager at a time; the host's close button or Escape closes it
    const chatId = controller.store.get().chatId;
    moveMemory(controller, chatId);
    current = openHostModal(
        controller,
        { title: 'Character Manager', width: 940, maxHeight: 760 },
        () => <CharacterManager />,
        () => {
            current = null;
            settleUnsaved(controller, pendingOf());
        },
    );
}

function CharacterManager() {
    const controller = useController();
    const { settings, chatId } = useAppState();
    const { api } = controller.env;
    const [data, setData] = useState<Entities | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(memory.selected);
    const [notice, setNotice] = useState<Notice>(null);
    const [, bump] = useReducer((n: number) => n + 1, 0);
    const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const seq = useRef(0);

    const notify = (text: string, isError = false) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        setNotice({ text, error: isError });
        noticeTimer.current = setTimeout(() => setNotice(null), isError ? 8000 : 3500);
    };
    useEffect(() => () => noticeTimer.current && clearTimeout(noticeTimer.current), []);

    const load = async (): Promise<void> => {
        const target = controller.env.target();
        if (!target) {
            setData(null);
            return;
        }
        const token = ++seq.current;
        try {
            const result = await api.call('character.entities', { chatId: target.chatId });
            if (token !== seq.current || controller.store.get().chatId !== target.chatId) return;
            setData(result);
            setError(null);
        } catch (e) {
            if (token === seq.current) setError(errorMessage(e));
        }
    };
    const loadRef = useRef(load);
    loadRef.current = load;

    // Opening, and switching chat while the Manager is open (the old chat's unsaved edits are asked about first).
    useEffect(() => {
        if (moveMemory(controller, chatId)) {
            setSelectedId(null);
            bump(0);
        }
        setData(null);
        void loadRef.current();
    }, [chatId]);

    // Lumiverse reported a character or persona change (also our own saves): refetch quietly, keep what is on screen.
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const off = controller.env.rpc.onEvent('character.changed', () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => void loadRef.current(), EVENT_DELAY_MS);
        });
        return () => {
            off();
            if (timer) clearTimeout(timer);
        };
    }, [controller]);

    const characters = data?.characters ?? [];
    const persona = data?.persona ?? null;
    const firstId = persona ? PERSONA_ID : characters[0]?.id ?? null;
    const openId = selectedId && (selectedId === PERSONA_ID ? persona : characters.some((c) => c.id === selectedId)) ? selectedId : firstId;
    const openEntity = openId === PERSONA_ID ? persona : characters.find((c) => c.id === openId) ?? null;
    const excluded = settings.charMgrExcluded;

    const select = (id: string) => {
        memory.selected = id;
        setSelectedId(id);
    };

    /** Replace one entity with the fresh copy the backend returned. */
    const adopt = (result: ApiResult<'character.save'>) =>
        setData((prev) =>
            prev && {
                ...prev,
                characters: result.character ? prev.characters.map((c) => (c.id === result.character!.id ? result.character! : c)) : prev.characters,
                persona: result.persona ?? prev.persona,
            },
        );

    const row = (id: string, name: string, avatarUrl: string | null, isPersona: boolean) => {
        const dirty = Object.keys(memory.edits[id] ?? {}).length > 0;
        return (
            <div class={`lcp-cm-row${id === openId ? ' lcp-open' : ''}${!isPersona && excluded.includes(id) ? ' lcp-excluded' : ''}`} key={id}>
                <button type="button" class="lcp-cm-rowmain" aria-pressed={id === openId} onClick={() => select(id)}>
                    <Avatar url={avatarUrl} name={name} />
                    <span class="lcp-cm-name">{name}</span>
                    {dirty && <span class="lcp-cm-dirty" title="Unsaved changes" aria-label="Unsaved changes" />}
                </button>
                {isPersona ? (
                    <span class="lcp-cm-lock" title="Adding the persona to context is managed in the global settings.">
                        <Icon name="lock" size={13} />
                    </span>
                ) : (
                    <input
                        type="checkbox"
                        class="lcp-cm-check"
                        title="Include this character in the AI context"
                        aria-label={`Include ${name} in the AI context`}
                        checked={!excluded.includes(id)}
                        onChange={(e) => controller.updateSettings({ charMgrExcluded: withExcluded(excluded, id, (e.target as HTMLInputElement).checked) })}
                    />
                )}
            </div>
        );
    };

    return (
        <div class="lcp-cm">
            <div class="lcp-cm-body">
                <aside class="lcp-cm-list" aria-label="Participants">
                    <div class="lcp-lbm-sidehead">
                        <strong>Participants</strong>
                        <IconButton icon="regen" size={14} class="lcp-small" title="Refresh" onClick={() => void load()} />
                    </div>
                    <div class="lcp-lbm-booklist">
                        {!chatId ? (
                            <p class="lcp-muted lcp-lbm-empty">Open a chat to see its characters.</p>
                        ) : error && !data ? (
                            <p class="lcp-error-text lcp-lbm-empty">{error}</p>
                        ) : !data ? (
                            <p class="lcp-muted lcp-lbm-empty">Loading…</p>
                        ) : (
                            <>
                                {persona && row(PERSONA_ID, persona.name, persona.avatarUrl, true)}
                                {characters.map((entity) => row(entity.id, entity.name, entity.avatarUrl, false))}
                                {!characters.length && <p class="lcp-muted lcp-lbm-empty">No characters found in this chat.</p>}
                            </>
                        )}
                    </div>
                </aside>
                <section class="lcp-cm-main">
                    {openEntity && openId ? (
                        <CharacterDetail
                            key={openId}
                            chatId={chatId!}
                            entity={openEntity}
                            isPersona={openId === PERSONA_ID}
                            edits={memory.edits[openId] ?? {}}
                            tab={memory.tab}
                            onTab={(tab) => {
                                memory.tab = tab;
                                bump(0);
                            }}
                            onEdits={(next) => {
                                if (Object.keys(next).length) memory.edits[openId] = next;
                                else delete memory.edits[openId];
                                memory.names[openId] = openEntity.name;
                                bump(0);
                            }}
                            onSave={async (values) => {
                                try {
                                    const result = await saveEntity(controller, chatId!, openId, values);
                                    adopt(result);
                                    notify('Saved.');
                                    return true;
                                } catch (e) {
                                    notify(`Failed: ${errorMessage(e)}`, true);
                                    return false;
                                }
                            }}
                        />
                    ) : (
                        <div class="lcp-lbm-placeholder">
                            <Icon name="user" size={26} />
                            <span class="lcp-muted">Select a character to view details</span>
                        </div>
                    )}
                </section>
            </div>
            <footer class="lcp-lbm-foot">
                <span>
                    {characters.filter((c) => !excluded.includes(c.id)).length} of {characters.length} characters in context
                </span>
                {notice && <span class={`lcp-lbm-notice${notice.error ? ' lcp-error-text' : ''}`} role="status">{notice.text}</span>}
            </footer>
        </div>
    );
}
