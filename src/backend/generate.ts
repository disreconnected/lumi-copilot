// generate.send / regenerate / continue / preview.
//
// Shape of one generation (see src/shared/api.ts for the contract):
//   1. queued step: add the messages, mark the target pending, commit
//   2. emit {type:'start'}
//   3. gather context, stream the model OUTSIDE the per-chat queue, into local variables only (nothing streamed is
//      written to the bucket before the end, except a periodic progress sync for brand-new replies)
//   4. queued finalize step: re-find the target by id (it may have been deleted meanwhile), store the result, flush
//   5. return the bucket, or throw (error / abort) after the partial text has been stored
//
// Nothing here writes to the roleplay chat, and nothing registers tools or interceptors.
import type { GenerationRequestDTO, LlmMessageDTO, LlmMessagePartDTO } from 'lumiverse-spindle-types';
import type { GenerationChunk, GenerationResult } from '../shared/api';
import { normalizeCharNamesInBlock } from '../shared/char-changes';
import { estimateTokens, formatPayloadAsText, joinContinuation, applyTrimStrings } from '../shared/context';
import { CONTINUE_PROMPT } from '../shared/prompts';
import { addMessage, addSwipe, deleteMessage, replaceSession, truncateAfter, updateMessage } from '../shared/session-ops';
import { effectiveSettings, type EffectiveSettings } from '../shared/settings';
import type { Bucket, CopilotMessage, LlmMessage, Session, Usage } from '../shared/types';
import { buildMessages, resolveMacros, resolveProposalNames, type Deps } from './gather';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';

export interface GenerateOptions {
    /** Minimum time between two emitted chunks of the same type (default 50 ms). */
    coalesceMs?: number;
    /** How often the partial text of a brand-new reply is synced into the bucket (default 1000 ms, 0 = never). */
    syncMs?: number;
}

type Mode = 'new' | 'swipe' | 'continue';

interface Plan {
    messageId: string;
    mode: Mode;
    /** Copilot history for the request (oldest first). */
    history: CopilotMessage[];
    pendingUserText: string | null;
}

interface ModelOutput {
    content: string;
    reasoning: string;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface Outcome {
    content: string;
    reasoning: string;
    usage?: Usage;
    error?: string;
    aborted?: boolean;
    /** Names for D23 normalisation of character blocks (see normalise()). */
    names?: { charName: string | null; userName: string | null };
}

function errText(error: unknown): string {
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : String(error);
}

function makeAbortError(): Error {
    const error = new Error('Stopped');
    error.name = 'AbortError';
    return error;
}

/** Buffer text and emit it at most once per `ms` (first chunk goes out immediately). */
function createCoalescer(send: (text: string) => void, ms: number) {
    let buffer = '';
    let lastSent = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (!buffer) return;
        const text = buffer;
        buffer = '';
        lastSent = Date.now();
        send(text);
    };
    return {
        push(text: string) {
            if (!text) return;
            buffer += text;
            const wait = ms - (Date.now() - lastSent);
            if (wait <= 0) flush();
            else if (!timer) timer = setTimeout(flush, wait);
        },
        flush,
    };
}

/** LlmMessage (string or text/image_url parts) to the host's LlmMessageDTO. */
export function toDtoMessages(messages: LlmMessage[]): LlmMessageDTO[] {
    return messages.map((m) => {
        if (typeof m.content === 'string') return { role: m.role, content: m.content };
        const parts: LlmMessagePartDTO[] = [];
        for (const part of m.content) {
            if (part.type === 'text') parts.push({ type: 'text', text: part.text });
            else {
                const match = /^data:([^;,]+);base64,(.*)$/s.exec(part.image_url.url);
                if (match) parts.push({ type: 'image', mime_type: match[1], data: match[2] });
            }
        }
        return { role: m.role, content: parts };
    });
}

function sumTokens(messages: LlmMessage[]): number {
    return messages.reduce((total, m) => total + estimateTokens(m.content), 0);
}

function addUsage(a: Usage | undefined, b: Usage): Usage {
    if (!a) return b;
    return { input: a.input + b.input, output: a.output + b.output, estimated: a.estimated || b.estimated };
}

function numberOrUndefined(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function createGenerator(deps: Deps, store: Store, options: GenerateOptions = {}) {
    const coalesceMs = options.coalesceMs ?? 50;
    const syncMs = options.syncMs ?? 1000;
    const running = new Set<string>();
    const { spindle, log } = deps;

    // ---- model call -----------------------------------------------------------------------------------------

    /** Streams (or, with forceStreaming off, awaits) one reply. `acc` is filled as text arrives, so callers keep partial text on failure. */
    async function callModel(
        settings: EffectiveSettings,
        messages: LlmMessage[],
        userId: string,
        signal: AbortSignal,
        acc: { content: string; reasoning: string },
        onToken: (text: string) => void,
        onReasoning: (text: string) => void,
    ): Promise<ModelOutput> {
        const profileId = typeof settings.connectionProfileId === 'string' ? settings.connectionProfileId : '';
        const request: GenerationRequestDTO = {
            type: profileId ? 'raw' : 'quiet',
            messages: toDtoMessages(messages),
            parameters: { max_tokens: settings.maxTokens },
            signal,
            userId,
            ...(profileId ? { connection_id: profileId } : {}),
        };

        if (settings.forceStreaming === 'off') {
            const result = await (profileId ? spindle.generate.raw(request) : spindle.generate.quiet(request));
            const out = normalizeResponse(result);
            acc.content = out.content;
            acc.reasoning = out.reasoning;
            if (out.reasoning) onReasoning(out.reasoning);
            if (out.content) onToken(out.content);
            return out;
        }

        const stream = profileId ? spindle.generate.rawStream(request) : spindle.generate.quietStream(request);
        let usage: ModelOutput['usage'];
        for await (const chunk of stream) {
            if (signal.aborted) break;
            if (chunk.type === 'token') {
                acc.content += chunk.token;
                onToken(chunk.token);
            } else if (chunk.type === 'reasoning') {
                acc.reasoning += chunk.token;
                onReasoning(chunk.token);
            } else if (chunk.type === 'done') {
                if (typeof chunk.content === 'string' && chunk.content) acc.content = chunk.content;
                if (typeof chunk.reasoning === 'string' && chunk.reasoning) acc.reasoning = chunk.reasoning;
                usage = chunk.usage;
            }
        }
        return { content: acc.content, reasoning: acc.reasoning, usage };
    }

    function normalizeResponse(result: unknown): ModelOutput {
        if (typeof result === 'string') return { content: result, reasoning: '' };
        const r = (result ?? {}) as { content?: unknown; reasoning?: unknown; usage?: ModelOutput['usage'] };
        let content = '';
        if (typeof r.content === 'string') content = r.content;
        else if (Array.isArray(r.content)) {
            content = r.content
                .map((part) => (part && (part as { type?: string }).type === 'text' ? String((part as { text?: unknown }).text ?? '') : ''))
                .join('');
        }
        return { content, reasoning: typeof r.reasoning === 'string' ? r.reasoning : '', usage: r.usage };
    }

    /** Provider usage when present, otherwise the server tokenizer, otherwise our estimate (estimated: true). */
    async function computeUsage(
        provided: ModelOutput['usage'],
        messages: LlmMessage[],
        content: string,
        settings: EffectiveSettings,
        userId: string,
    ): Promise<Usage> {
        const input = numberOrUndefined(provided?.prompt_tokens);
        const output = numberOrUndefined(provided?.completion_tokens);
        if ((input ?? 0) > 0 || (output ?? 0) > 0) {
            return { input: input ?? 0, output: output ?? 0, estimated: false };
        }
        try {
            if (!spindle.tokens?.countMessages) throw new Error('no token API');
            let model: string | undefined;
            const profileId = typeof settings.connectionProfileId === 'string' ? settings.connectionProfileId : '';
            if (profileId) model = (await spindle.connections.get(profileId, userId))?.model || undefined;
            const countOptions = model ? { userId, model } : { userId };
            const [counted, generated] = await Promise.all([
                spindle.tokens.countMessages(toDtoMessages(messages), countOptions),
                spindle.tokens.countText(content, countOptions),
            ]);
            return {
                input: counted.total_tokens,
                output: generated.total_tokens,
                // not provider-reported, so still flagged as estimated
                estimated: true,
            };
        } catch {
            return { input: sumTokens(messages), output: estimateTokens(content), estimated: true };
        }
    }

    // ---- planning (queued step 1) ---------------------------------------------------------------------------

    function findSession(bucket: Bucket, sessionId: string): Session {
        const session = bucket.sessions.find((s) => s.id === sessionId);
        if (!session) throw new Error('Session not found.');
        return session;
    }

    function planSend(session: Session, text: string): { session: Session; plan: Plan } {
        const withUser = addMessage(session, 'user', text);
        const history = withUser.session.messages;
        const withReply = addMessage(withUser.session, 'assistant', '', { pending: true });
        return { session: withReply.session, plan: { messageId: withReply.message.id, mode: 'new', history, pendingUserText: null } };
    }

    function planRegenerate(session: Session, messageId: string | undefined): { session: Session; plan: Plan } {
        const messages = session.messages;
        let target: CopilotMessage | undefined;
        if (messageId) target = messages.find((m) => m.id === messageId);
        else target = [...messages].reverse().find((m) => m.role === 'assistant') ?? [...messages].reverse().find((m) => m.role === 'user');
        if (!target) throw new Error(messageId ? 'Message not found.' : 'Nothing to regenerate.');
        if (target.pending) throw new Error('That message is still generating.');

        if (target.role === 'user') {
            // Everything after the user message is dropped and a new reply is generated.
            const kept = truncateAfter(session, target.id);
            const history = kept.messages;
            const withReply = addMessage(kept, 'assistant', '', { pending: true });
            return { session: withReply.session, plan: { messageId: withReply.message.id, mode: 'new', history, pendingUserText: null } };
        }
        if (target.role !== 'assistant') throw new Error('Only user and assistant messages can be regenerated.');

        const index = messages.findIndex((m) => m.id === target.id);
        const history = messages.slice(0, index);
        // A failed, empty reply is refilled in place instead of getting a blank swipe 0.
        const refill = !target.content && !target.swipes?.length;
        const marked = updateMessage(session, target.id, { pending: true, error: undefined });
        return { session: marked, plan: { messageId: target.id, mode: refill ? 'new' : 'swipe', history, pendingUserText: null } };
    }

    function planContinue(session: Session, messageId: string | undefined): { session: Session; plan: Plan } {
        const messages = session.messages;
        const target = messageId ? messages.find((m) => m.id === messageId) : [...messages].reverse().find((m) => m.role === 'assistant');
        if (!target) throw new Error(messageId ? 'Message not found.' : 'Nothing to continue.');
        if (target.role !== 'assistant') throw new Error('Only assistant messages can be continued.');
        if (target.pending) throw new Error('That message is still generating.');
        if (!target.content.trim()) throw new Error('Nothing to continue.');
        const index = messages.findIndex((m) => m.id === target.id);
        const history = messages.slice(0, index + 1);
        const marked = updateMessage(session, target.id, { pending: true, error: undefined });
        return { session: marked, plan: { messageId: target.id, mode: 'continue', history, pendingUserText: CONTINUE_PROMPT } };
    }

    // ---- finalize (queued step 2) ---------------------------------------------------------------------------

    /** D23: names inside character-changes / character-create blocks become {{char}} and {{user}}; char="..." is left alone. */
    function normalise(text: string, outcome: Outcome): string {
        return outcome.names ? normalizeCharNamesInBlock(text, outcome.names.charName, outcome.names.userName) : text;
    }

    function applyOutcome(session: Session, plan: Plan, outcome: Outcome): Session {
        const message = session.messages.find((m) => m.id === plan.messageId);
        if (!message) return session;
        const failed = outcome.error !== undefined;
        const hasText = outcome.content.length > 0;
        const reasoning = outcome.reasoning || undefined;

        if (plan.mode === 'new') {
            // Stopped before anything arrived: drop the empty reply, as ST-Copilot does.
            if (outcome.aborted && !hasText && !reasoning) return deleteMessage(session, message.id);
            return updateMessage(session, message.id, {
                content: normalise(outcome.content, outcome),
                reasoning,
                pending: false,
                error: outcome.error,
                ...(outcome.usage ? { usage: outcome.usage } : {}),
            });
        }
        if (plan.mode === 'swipe') {
            if (failed && !hasText) return updateMessage(session, message.id, { pending: false });
            const swiped = addSwipe(session, message.id, normalise(outcome.content, outcome), reasoning);
            return updateMessage(swiped, message.id, {
                pending: false,
                error: outcome.error,
                ...(outcome.usage ? { usage: outcome.usage } : {}),
            });
        }
        // continue
        if (failed && !hasText) return updateMessage(session, message.id, { pending: false });
        return updateMessage(session, message.id, {
            content: hasText ? normalise(joinContinuation(message.content, outcome.content), outcome) : message.content,
            pending: false,
            error: outcome.error,
            ...(outcome.usage ? { usage: addUsage(message.usage, outcome.usage) } : {}),
        });
    }

    async function finalize(userId: string, chatId: string, sessionId: string, plan: Plan, outcome: Outcome): Promise<Bucket> {
        const bucket = await store.mutate(userId, chatId, (b) => {
            const session = b.sessions.find((s) => s.id === sessionId);
            if (!session) return b;
            const next = applyOutcome(session, plan, outcome);
            return next === session ? b : replaceSession(b, next);
        });
        try {
            await store.flush(userId, chatId);
        } catch (error) {
            log('error', `could not save chat ${chatId} after generation: ${errText(error)}`);
        }
        return bucket;
    }

    // ---- the generation -------------------------------------------------------------------------------------

    async function generate(
        ctx: HandlerContext,
        chatId: string,
        sessionId: string,
        prepare: (session: Session, effective: EffectiveSettings) => Promise<(session: Session) => { session: Session; plan: Plan }>,
    ): Promise<GenerationResult> {
        const { userId, signal } = ctx;
        const guard = `${userId}\u0000${chatId}`;
        if (running.has(guard)) throw new Error('A generation is already running in this chat.');
        running.add(guard);
        try {
            const globals = await store.getSettings(userId);
            const current = findSession(await store.read(userId, chatId), sessionId);
            const planner = await prepare(current, effectiveSettings(globals, current.overrides));

            const { bucket, value: plan } = await store.mutateWith(userId, chatId, (b) => {
                const session = findSession(b, sessionId);
                const planned = planner(session);
                return { bucket: replaceSession(b, planned.session), value: planned.plan };
            });
            const emit = (chunk: GenerationChunk) => ctx.emit(chunk);
            emit({ type: 'start', bucket, messageId: plan.messageId });

            const tokens = createCoalescer((text) => emit({ type: 'token', text }), coalesceMs);
            const reasoningOut = createCoalescer((text) => emit({ type: 'reasoning', text }), coalesceMs);
            const acc = { content: '', reasoning: '' };
            let outcome: Outcome;
            let thrown: unknown;
            let lastSync = Date.now();
            try {
                const settings = effectiveSettings(globals, findSession(bucket, sessionId).overrides);
                const messages = await buildMessages(deps, {
                    userId,
                    chatId,
                    settings,
                    session: findSession(bucket, sessionId),
                    history: plan.history,
                    pendingUserText: plan.pendingUserText,
                });
                const syncProgress = () => {
                    if (plan.mode !== 'new' || syncMs <= 0 || Date.now() - lastSync < syncMs) return;
                    lastSync = Date.now();
                    const partial = { content: acc.content, reasoning: acc.reasoning };
                    void store
                        .mutate(
                            userId,
                            chatId,
                            (b) => {
                                const session = b.sessions.find((s) => s.id === sessionId);
                                const message = session?.messages.find((m) => m.id === plan.messageId);
                                if (!session || !message?.pending) return b;
                                return replaceSession(b, updateMessage(session, message.id, { content: partial.content, reasoning: partial.reasoning || undefined }));
                            },
                            { silent: true },
                        )
                        .catch(() => {});
                };
                const output = await callModel(
                    settings,
                    messages,
                    userId,
                    signal,
                    acc,
                    (text) => {
                        tokens.push(text);
                        syncProgress();
                    },
                    (text) => reasoningOut.push(text),
                );
                tokens.flush();
                reasoningOut.flush();
                if (signal.aborted) throw makeAbortError();

                const content = applyTrimStrings(output.content, String(settings.reasoningTrimStrings ?? ''));
                if (!content.trim()) throw new Error('The model returned an empty response.');
                const usage = await computeUsage(output.usage, messages, content, settings, userId);
                outcome = { content, reasoning: output.reasoning, usage };
            } catch (error) {
                tokens.flush();
                reasoningOut.flush();
                thrown = signal.aborted ? makeAbortError() : error;
                outcome = {
                    content: acc.content,
                    reasoning: acc.reasoning,
                    error: signal.aborted ? 'Stopped' : errText(error),
                    aborted: signal.aborted,
                };
            }

            // The block may start in the text that was there before (continue), so that case looks at the names too.
            if (outcome.content.includes('```character-') || plan.mode === 'continue') {
                outcome.names = await resolveProposalNames(deps, userId, chatId);
            }

            const finalBucket = await finalize(userId, chatId, sessionId, plan, outcome);
            if (thrown !== undefined) throw thrown;
            return { bucket: finalBucket, messageId: plan.messageId };
        } finally {
            running.delete(guard);
        }
    }

    // ---- public methods -------------------------------------------------------------------------------------

    async function expandIfEnabled(userId: string, chatId: string, settings: EffectiveSettings, text: string): Promise<string> {
        if (!settings.autoExpandMacros || !text) return text;
        try {
            const chat = await spindle.chats.get(chatId, userId);
            return await resolveMacros(deps, userId, chatId, chat?.character_id || undefined, text);
        } catch (error) {
            log('warn', `macro expansion failed: ${errText(error)}`);
            return text;
        }
    }

    return {
        send(ctx: HandlerContext, params: { chatId: string; sessionId: string; text: string }): Promise<GenerationResult> {
            return generate(ctx, params.chatId, params.sessionId, async (_session, effective) => {
                const raw = typeof params.text === 'string' ? params.text : '';
                if (!raw.trim()) throw new Error('Type a message first.');
                const text = await expandIfEnabled(ctx.userId, params.chatId, effective, raw);
                return (session) => planSend(session, text);
            });
        },

        regenerate(ctx: HandlerContext, params: { chatId: string; sessionId: string; messageId?: string }): Promise<GenerationResult> {
            return generate(ctx, params.chatId, params.sessionId, async () => (session) => planRegenerate(session, params.messageId));
        },

        continue(ctx: HandlerContext, params: { chatId: string; sessionId: string; messageId?: string }): Promise<GenerationResult> {
            return generate(ctx, params.chatId, params.sessionId, async () => (session) => planContinue(session, params.messageId));
        },

        /** What would be sent for `draft` right now. Reads only: no bucket change, nothing generated. */
        async preview(ctx: HandlerContext, params: { chatId: string; sessionId: string; draft: string }) {
            const { userId } = ctx;
            const globals = await store.getSettings(userId);
            const session = findSession(await store.read(userId, params.chatId), params.sessionId);
            const settings = effectiveSettings(globals, session.overrides);
            const draft = await expandIfEnabled(userId, params.chatId, settings, typeof params.draft === 'string' ? params.draft : '');
            const messages = await buildMessages(deps, {
                userId,
                chatId: params.chatId,
                settings,
                session,
                history: session.messages,
                pendingUserText: draft.trim() ? draft : null,
            });
            return { messages, text: formatPayloadAsText(messages), tokens: sumTokens(messages) };
        },
    };
}
