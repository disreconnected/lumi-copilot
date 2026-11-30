// Persistent memories: the list kept in the store (for the toolbar dot and the Memory Manager) and the five writes.
import type { ApiParams } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { Memory } from '../../shared/types';
import type { Env } from './types';

export function createMemoryActions(env: Env) {
    const { store, api } = env;

    /** Take the backend's full list (also what the 'memory.changed' event carries). */
    function applyMemories(memories: Memory[]): void {
        store.set({ memories });
    }

    /** Fail-soft: without a list the dot stays off and the Manager shows what it has. */
    async function loadMemories(): Promise<void> {
        try {
            applyMemories(await api.call('memory.list'));
        } catch {
            /* the backend may not know memories yet */
        }
    }

    const upsert = (memory: Memory) => {
        const list = store.get().memories;
        applyMemories(list.some((m) => m.id === memory.id) ? list.map((m) => (m.id === memory.id ? memory : m)) : [memory, ...list]);
    };

    async function attempt(action: () => Promise<void>): Promise<boolean> {
        try {
            await action();
            return true;
        } catch (error) {
            env.toast(errorMessage(error));
            return false;
        }
    }

    /** Add (no id, stamped with the current chat and session) or edit (keeps its bindings unless the scope changes). */
    const saveMemory = (fields: Pick<ApiParams<'memory.save'>, 'id' | 'key' | 'value' | 'scope'>) =>
        attempt(async () => {
            const target = env.target();
            upsert(await api.call('memory.save', { ...fields, chatId: target?.chatId, sessionId: target?.sessionId }));
        });

    const setMemoryDisabled = (id: string, disabled: boolean) => attempt(async () => upsert(await api.call('memory.setDisabled', { id, disabled })));

    const deleteMemory = (id: string) =>
        attempt(async () => {
            await api.call('memory.delete', { id });
            applyMemories(store.get().memories.filter((m) => m.id !== id));
        });

    const clearMemories = () =>
        attempt(async () => {
            await api.call('memory.clear');
            applyMemories([]);
        });

    return { applyMemories, loadMemories, saveMemory, setMemoryDisabled, deleteMemory, clearMemories };
}
