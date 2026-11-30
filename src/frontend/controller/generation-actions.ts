// Generation (send, regenerate, continue, stop), streaming into the store, and per-message actions.
import type { GenerationChunk, GenerationResult } from '../../shared/api';
import { errorMessage, isAbortError } from '../../shared/rpc';
import type { Attachment, Bucket, CopilotMessage } from '../../shared/types';
import type { ApiCallOptions } from '../api';
import { memoryToastLines } from '../../shared/memory';
import { previewAttachments } from '../lib/attachments';
import { onGenerationFinished } from '../lib/completion';
import { shownToolCalls, upsertToolCall } from '../lib/tool-cards';
import type { Env, GenerationKind } from './types';

const MEMORY_TOAST_MS = 12000;

const PENDING_RETRY_MS = 250;
const PENDING_RETRIES = 6;

export function createGenerationActions(env: Env) {
    const { store, api } = env;
    let abortController: AbortController | null = null;

    const activeMessages = () => env.activeSession()?.messages ?? [];

    function hasPending(bucket: Bucket): boolean {
        const session = bucket.sessions.find((s) => s.id === bucket.activeSessionId);
        return !!session?.messages.some((m) => m.pending);
    }

    /** Re-read the bucket after an abort or error: the backend keeps the partial text with an error. */
    async function refetchBucket(chatId: string): Promise<void> {
        for (let attempt = 0; attempt < PENDING_RETRIES; attempt += 1) {
            try {
                const bucket = await api.call('bucket.get', { chatId });
                if (store.get().chatId !== chatId) return;
                env.applyBucket(chatId, bucket);
                // The abort may reach the backend after this read; give it a moment to finalize the message.
                if (!hasPending(bucket)) return;
            } catch {
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, PENDING_RETRY_MS));
        }
    }

    function onChunk(chatId: string, kind: GenerationKind, chunk: GenerationChunk): void {
        if (store.get().chatId !== chatId) return;
        if (chunk.type === 'start') {
            const session = chunk.bucket.sessions.find((s) => s.id === chunk.bucket.activeSessionId);
            const pending = session?.messages.find((m) => m.id === chunk.messageId);
            // Continue appends to the existing text; everything else starts from an empty live message.
            const base = kind === 'continue' ? pending?.content ?? '' : '';
            const reasoning = kind === 'continue' ? pending?.reasoning ?? '' : '';
            // A continuation runs no tools: its stored cards stay as they were.
            const stored = kind === 'continue' && pending ? shownToolCalls(pending) : undefined;
            store.set({ bucket: chunk.bucket, stream: { messageId: chunk.messageId, content: base, reasoning, ...(stored?.length ? { toolCalls: stored } : {}) } });
            return;
        }
        const stream = store.get().stream;
        if (!stream) return;
        if (chunk.type === 'token') store.set({ stream: { ...stream, content: stream.content + chunk.text } }, { throttle: true });
        else if (chunk.type === 'reasoning') store.set({ stream: { ...stream, reasoning: stream.reasoning + chunk.text } }, { throttle: true });
        else if (chunk.type === 'tool') store.set({ stream: { ...stream, toolCalls: upsertToolCall(stream.toolCalls, chunk.call) } });
        else if (chunk.type === 'round') store.set({ stream: { ...stream, round: { round: chunk.round, maxRounds: chunk.maxRounds } } });
        else if (chunk.type === 'ask') store.set({ stream: { ...stream, ask: { askId: chunk.askId, question: chunk.question, context: chunk.context } } });
    }

    /** Drop the ask box (after an answer, Stop, or the end of the generation). */
    function clearAsk(askId?: string): void {
        const stream = store.get().stream;
        if (stream?.ask && (!askId || stream.ask.askId === askId)) store.set({ stream: { ...stream, ask: undefined } });
    }

    /** ask_user: send the answer; the box goes away at once, and comes back if the backend could not be reached. */
    async function answerAsk(askId: string, answer: string): Promise<void> {
        const text = answer.trim();
        const ask = store.get().stream?.ask;
        if (!text || !ask || ask.askId !== askId) return;
        clearAsk(askId);
        try {
            await api.call('generate.answer', { askId, answer: text });
        } catch (error) {
            env.toast(errorMessage(error));
            const stream = store.get().stream;
            if (stream && !stream.ask) store.set({ stream: { ...stream, ask } });
        }
    }

    async function run(kind: GenerationKind, call: (target: { chatId: string; sessionId: string }, options: ApiCallOptions) => Promise<GenerationResult>): Promise<void> {
        const target = env.target();
        if (!target || store.get().busy) return;
        const controller = new AbortController();
        abortController = controller;
        store.set({ busy: kind, stream: null });
        try {
            const result = await call(target, {
                signal: controller.signal,
                onChunk: (chunk) => onChunk(target.chatId, kind, chunk),
            });
            if (store.get().chatId === target.chatId) env.applyBucket(target.chatId, result.bucket);
            const finished = result.bucket.sessions.flatMap((s) => s.messages).find((m) => m.id === result.messageId);
            onGenerationFinished(kind, !finished?.error);
            if (result.memory?.length && store.get().settings.memoryNotify) {
                env.toast([`Memory Updated (${result.memory.length})`, ...memoryToastLines(result.memory)].join('\n'), 'success', MEMORY_TOAST_MS);
            }
        } catch (error) {
            if (!(isAbortError(error) || (error as { aborted?: boolean })?.aborted)) env.toast(errorMessage(error));
            onGenerationFinished(kind, false);
            await refetchBucket(target.chatId);
        } finally {
            if (abortController === controller) abortController = null;
            // A chat switch already reset the state for the new chat.
            if (store.get().chatId === target.chatId || !store.get().chatId) store.set({ busy: null, stream: null });
        }
    }

    const abortGeneration = () => {
        clearAsk();
        abortController?.abort();
    };

    // ---- generation entry points ------------------------------------------------------------------------------

    /** `attachments` are already uploaded (metadata); the text may be empty when there are some. */
    function send(text: string, attachments?: Attachment[]): Promise<void> {
        const trimmed = text.trim();
        if (!trimmed && !attachments?.length) return Promise.resolve();
        return run('send', (t, options) => api.call('generate.send', { ...t, text: trimmed, ...(attachments?.length ? { attachments } : {}) }, options));
    }

    function regenerate(messageId?: string): Promise<void> {
        return run('regenerate', (t, options) => api.call('generate.regenerate', { ...t, messageId }, options));
    }

    function continueReply(messageId?: string): Promise<void> {
        return run('continue', (t, options) => api.call('generate.continue', { ...t, messageId }, options));
    }

    /** Regenerate from a user message drops what follows it; ask first when more than its reply would go. */
    async function regenerateFrom(message: CopilotMessage): Promise<void> {
        if (store.get().busy) return;
        if (message.role === 'user') {
            const messages = activeMessages();
            const later = messages.slice(messages.findIndex((m) => m.id === message.id) + 1);
            const risky = later.length > 1 || (later.length === 1 && later[0].role !== 'assistant');
            if (risky) {
                const ok = await env.confirm({
                    title: 'Regenerate reply',
                    message: `This removes the ${later.length} messages after it and generates a new reply.`,
                    confirmLabel: 'Regenerate',
                    danger: true,
                });
                if (!ok) return;
            }
        }
        await regenerate(message.id);
    }

    // ---- message actions ----------------------------------------------------------------------------------------

    async function messageCall(action: (t: { chatId: string; sessionId: string }) => Promise<Bucket>): Promise<boolean> {
        const target = env.target();
        if (!target) return false;
        try {
            env.applyBucket(target.chatId, await action(target));
            return true;
        } catch (error) {
            env.toast(errorMessage(error));
            return false;
        }
    }

    const editMessage = (messageId: string, content: string) =>
        messageCall((t) => api.call('message.update', { ...t, messageId, patch: { content } }));

    const toggleStar = (message: CopilotMessage) =>
        messageCall((t) => api.call('message.update', { ...t, messageId: message.id, patch: { starred: !message.starred } }));

    async function deleteMessage(message: CopilotMessage): Promise<void> {
        if (store.get().busy) return;
        const ok = await env.confirm({ title: 'Delete message', message: 'Delete this message?', confirmLabel: 'Delete', danger: true });
        if (ok) await messageCall((t) => api.call('message.delete', { ...t, messageId: message.id }));
    }

    async function saveAndRegenerate(message: CopilotMessage, content: string): Promise<void> {
        if (store.get().busy) return;
        if (await editMessage(message.id, content)) await regenerate(message.id);
    }

    /** ‹ › on a message: move between swipes; › past the last one generates a new swipe. */
    async function stepSwipe(message: CopilotMessage, direction: -1 | 1): Promise<void> {
        if (store.get().busy) return;
        const total = message.swipes?.length ?? 1;
        const current = message.swipeIndex ?? 0;
        const next = current + direction;
        if (next < 0) return;
        if (next >= total) {
            if (direction === 1) await regenerate(message.id);
            return;
        }
        await messageCall((t) => api.call('message.selectSwipe', { ...t, messageId: message.id, index: next }));
    }

    async function previewPayload(draft: string) {
        const target = env.target();
        if (!target) throw new Error('Open a chat to use Copilot.');
        // Files still waiting in the composer count too (their text goes in, images show as [Image "name"]). The bodies
        // are clipped so the call stays well under the RPC limit; the inspector is a preview, not the upload.
        const pending = previewAttachments(store.get().pendingAttachments);
        return api.call('generate.preview', { ...target, draft, ...(pending.length ? { pendingAttachments: pending } : {}) });
    }

    return { send, regenerate, continueReply, regenerateFrom, answerAsk, stop: abortGeneration, abortGeneration, editMessage, toggleStar, deleteMessage, saveAndRegenerate, stepSwipe, previewPayload };
}
