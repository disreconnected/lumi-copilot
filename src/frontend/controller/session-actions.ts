// Sessions of the current chat: create, switch, rename, delete, temporary flag, export/import, overrides.
import { errorMessage } from '../../shared/rpc';
import { overrideToStore } from '../lib/overrides';
import { downloadJson, pickJsonFile, safeFileName } from '../lib/files';
import type { DialogRequest, DialogResult, Env } from './types';

export function createSessionActions(env: Env, ask: (request: DialogRequest) => Promise<DialogResult | null>) {
    const { store, api } = env;

    // Override writes are serialised so a slow earlier response cannot overwrite a newer bucket.
    let chain: Promise<unknown> = Promise.resolve();
    const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
        const run = chain.then(task, task);
        chain = run.catch(() => undefined);
        return run;
    };

    /** Run a call that returns a bucket for the current chat; failures show a toast. */
    async function bucketCall(action: (target: { chatId: string }) => Promise<import('../../shared/types').Bucket>, forChatId?: string): Promise<boolean> {
        const chatId = forChatId ?? store.get().chatId;
        if (!chatId) return false;
        try {
            env.applyBucket(chatId, await action({ chatId }));
            return true;
        } catch (error) {
            env.toast(errorMessage(error));
            return false;
        }
    }

    const busyToast = () => {
        if (!store.get().busy) return false;
        env.toast('Please wait for the generation to finish.');
        return true;
    };

    async function confirmLeavingTemporary(): Promise<boolean> {
        const session = env.activeSession();
        if (!session?.isTemporary) return true;
        return env.confirm({
            title: 'Delete temporary session?',
            message: `"${session.name}" is temporary and will be deleted when you leave it.`,
            confirmLabel: 'Continue',
            danger: true,
        });
    }

    async function createSession(): Promise<void> {
        if (busyToast()) return;
        const count = store.get().bucket?.sessions.length ?? 0;
        if (!(await confirmLeavingTemporary())) return;
        const result = await ask({
            title: 'New session',
            label: 'Name',
            initial: `Session ${count + 1}`,
            okLabel: 'Create',
            checkbox: { label: 'Temporary: auto-delete when switching', initial: false },
        });
        if (!result) return;
        const name = result.value.trim() || `Session ${count + 1}`;
        await bucketCall(({ chatId }) => api.call('session.create', { chatId, name, isTemporary: result.checked }));
    }

    async function selectSession(sessionId: string): Promise<void> {
        const bucket = store.get().bucket;
        if (!bucket || bucket.activeSessionId === sessionId) return;
        if (busyToast()) return;
        if (!(await confirmLeavingTemporary())) return;
        await bucketCall(({ chatId }) => api.call('session.select', { chatId, sessionId }));
    }

    async function renameSession(sessionId: string): Promise<void> {
        const session = store.get().bucket?.sessions.find((s) => s.id === sessionId);
        if (!session) return;
        const result = await ask({ title: 'Rename session', label: 'Name', initial: session.name, okLabel: 'Rename' });
        const name = result?.value.trim();
        if (!name || name === session.name) return;
        await bucketCall(({ chatId }) => api.call('session.rename', { chatId, sessionId, name }));
    }

    async function deleteSession(sessionId: string): Promise<void> {
        const session = store.get().bucket?.sessions.find((s) => s.id === sessionId);
        if (!session || busyToast()) return;
        const ok = await env.confirm({
            title: 'Delete session',
            message: `Delete "${session.name}" and its ${session.messages.length} messages? This cannot be undone.`,
            confirmLabel: 'Delete',
            danger: true,
        });
        if (!ok) return;
        await bucketCall(({ chatId }) => api.call('session.delete', { chatId, sessionId }));
    }

    async function setTemporary(sessionId: string, isTemporary: boolean): Promise<void> {
        await bucketCall(({ chatId }) => api.call('session.setTemporary', { chatId, sessionId, isTemporary }));
    }

    async function exportSession(sessionId: string): Promise<void> {
        const chatId = store.get().chatId;
        if (!chatId) return;
        try {
            const data = await api.call('session.export', { chatId, sessionId });
            const stamp = new Date().toISOString().slice(0, 10);
            downloadJson(`copilot-${safeFileName(data.session.name)}-${stamp}.json`, data);
        } catch (error) {
            env.toast(errorMessage(error));
        }
    }

    async function importSession(): Promise<void> {
        if (busyToast()) return;
        let data: unknown;
        try {
            data = await pickJsonFile();
        } catch (error) {
            env.toast(errorMessage(error));
            return;
        }
        if (data === null) return;
        await bucketCall(({ chatId }) => api.call('session.import', { chatId, data }));
    }

    /** Set (or, when it equals the global value, remove) one override of the active session. */
    function setOverride(key: string, value: unknown): Promise<void> {
        return enqueue(async () => {
            const target = env.target();
            if (!target) return;
            const stored = overrideToStore(store.get().settings as unknown as Record<string, unknown>, key, value);
            await bucketCall(() => api.call('session.setOverride', { ...target, key, value: stored }));
        });
    }

    function clearOverride(key: string): Promise<void> {
        return enqueue(async () => {
            const target = env.target();
            if (!target) return;
            await bucketCall(() => api.call('session.setOverride', { ...target, key, value: null }));
        });
    }

    function clearOverrides(): Promise<void> {
        return enqueue(async () => {
            const target = env.target();
            if (!target) return;
            await bucketCall(() => api.call('session.clearOverrides', target));
        });
    }

    /**
     * The chat's roleplay messages with previews, for the picker (D44). The picker passes the target it was opened
     * for, so a chat switch while it is open cannot mix chats.
     */
    function pickerMessages(forTarget = env.target()) {
        if (!forTarget) return Promise.reject(new Error('Open a chat to use Copilot.'));
        return api.call('chat.messages', forTarget);
    }

    /**
     * Hand-pick the roleplay messages used as context (D44); an empty list goes back to the depth slider. Saved to
     * `forTarget` (the chat and session the picker was opened for), never to whatever is active at Save time.
     */
    async function setPicked(ids: string[], forTarget = env.target()): Promise<boolean> {
        if (!forTarget) return false;
        return bucketCall(({ chatId }) => api.call('session.setPicked', { chatId, sessionId: forTarget.sessionId, ids }), forTarget.chatId);
    }

    return { pickerMessages, setPicked, createSession, selectSession, renameSession, deleteSession, setTemporary, exportSession, importSession, setOverride, clearOverride, clearOverrides };
}
