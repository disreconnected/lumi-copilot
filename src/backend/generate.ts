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
// Nothing here writes to the roleplay chat, and nothing registers host tools or interceptors.
//
// Tool loop (modes new and swipe, docs/phase4-design.md "Tool loop"): after each reply the tool_call fences of that
// round are run, the round's text and results are appended to the first call's messages, and the model is called
// again, up to toolsMaxRounds times. The stored content is the closed round texts joined by '\n\n'; its fences line
// up one to one with the stored records.
import type { GenerationRequestDTO, LlmMessageDTO, LlmMessagePartDTO } from 'lumiverse-spindle-types';
import type { ApiParams, GenerationChunk, GenerationResult } from '../shared/api';
import { attachmentPreviewText } from '../shared/attachments';
import { normalizeCharNamesInBlock } from '../shared/char-changes';
import { IMAGE_TOKENS, estimateTokens, formatPayloadAsText, joinContinuation, applyTrimStrings } from '../shared/context';
import { parseMemoryBlockFromText, stripMemoryBlock } from '../shared/memory';
import { CONTINUE_PROMPT } from '../shared/prompts';
import { addMessage, addSwipe, deleteMessage, genId, normalizeAttachments, replaceSession, truncateAfter, updateMessage } from '../shared/session-ops';
import { effectiveSettings, type EffectiveSettings } from '../shared/settings';
import { isErrorResult } from '../shared/tool-exec';
import { closeOpenFence, enabledTools, formatToolResults, outsideToolFences, resultText, toolFenceSegments, type ParsedCall } from '../shared/tools';
import type { AppliedMemory, Attachment, AttachmentKind, Bucket, CopilotMessage, LlmMessage, Memory, Session, StatMetric, ToolCallRecord, Usage } from '../shared/types';
import { NOT_AVAILABLE, attachmentExists } from './attachments';
import { clipText } from './debug-log';
import { buildMessages, hiddenTagsOf, resolveMacros, resolveProposalNames, type Deps } from './gather';
import { applyReplyMemory } from './memory';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';
import { createToolRunner } from './tools';

export interface GenerateOptions {
    /** Minimum time between two emitted chunks of the same type (default 50 ms). */
    coalesceMs?: number;
    /** How often the partial text of a brand-new reply is synced into the bucket (default 1000 ms, 0 = never). */
    syncMs?: number;
    /**
     * How long ask_user waits for an answer (default 10 minutes). Then the call is an error result and the run goes
     * on, so a closed or reloaded window cannot hold the chat's generation forever.
     */
    askTimeoutMs?: number;
}

type Mode = 'new' | 'swipe' | 'continue';
type Kind = 'send' | 'regenerate' | 'continue';

/** What the generator reports to stats and the debug log (D45, D52). Hooks must not throw. */
export interface GeneratorHooks {
    stat?(userId: string, chatId: string, metric: StatMetric, value: number): void;
    debug?(userId: string, type: string, data: Record<string, unknown>): void;
    /** Messages were removed (a regenerate on a user message): unused attachment files may be pruned. */
    messagesDropped?(userId: string, chatId: string): void;
}

interface Plan {
    messageId: string;
    mode: Mode;
    /** Copilot history for the request (oldest first). */
    history: CopilotMessage[];
    pendingUserText: string | null;
    /** The plan removed messages from the session (regenerate on a user message). */
    dropped?: boolean;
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
    /** The tool loop's records (modes new and swipe with tools on), one per fence of `content`. */
    toolCalls?: ToolCallRecord[];
}

/** stripMemoryBlock on one stretch of text, keeping its outer whitespace (the whole text is trimmed at the end). */
function stripMemoryKeepSpacing(part: string): string {
    const stripped = stripMemoryBlock(part);
    if (stripped === part.trim()) return part;
    const lead = /^\s*/.exec(part)?.[0] ?? '';
    const trail = stripped ? /\s*$/.exec(part)?.[0] ?? '' : '';
    return lead + stripped + trail;
}

function callsOf(text: string): ParsedCall[] {
    return toolFenceSegments(text).flatMap((s) => (s.kind === 'tools' ? s.calls : []));
}

function isAskUser(result: unknown): result is { __ask_user: true; question?: unknown; context?: unknown } {
    return !!result && typeof result === 'object' && (result as { __ask_user?: unknown }).__ask_user === true;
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

/** generate.preview's pendingAttachments, cleaned: name and kind, and the text of a text file. */
function pendingItems(raw: unknown): { name: string; kind: AttachmentKind; text?: string }[] {
    if (!Array.isArray(raw)) return [];
    const out: { name: string; kind: AttachmentKind; text?: string }[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const r = item as Record<string, unknown>;
        if (r.kind !== 'image' && r.kind !== 'text') continue;
        const name = typeof r.name === 'string' && r.name ? r.name : 'file';
        out.push(r.kind === 'text' && typeof r.text === 'string' ? { name, kind: r.kind, text: r.text } : { name, kind: r.kind });
    }
    return out;
}

function addUsage(a: Usage | undefined, b: Usage): Usage {
    if (!a) return b;
    return { input: a.input + b.input, output: a.output + b.output, estimated: a.estimated || b.estimated };
}

function numberOrUndefined(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function createGenerator(deps: Deps, store: Store, options: GenerateOptions = {}, hooks: GeneratorHooks = {}) {
    const coalesceMs = options.coalesceMs ?? 50;
    const syncMs = options.syncMs ?? 1000;
    const askTimeoutMs = options.askTimeoutMs ?? 10 * 60 * 1000;
    const running = new Set<string>();
    /** ask_user calls waiting for generate.answer, by askId. */
    const asks = new Map<string, { userId: string; resolve: (answer: string) => void }>();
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

    function planSend(session: Session, text: string, attachments: Attachment[]): { session: Session; plan: Plan } {
        const withUser = addMessage(session, 'user', text, attachments.length ? { attachments } : undefined);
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
            const dropped = kept.messages.length < messages.length;
            return { session: withReply.session, plan: { messageId: withReply.message.id, mode: 'new', history, pendingUserText: null, dropped } };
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

    /** The text as stored: memory blocks removed and names normalised outside tool_call fences only, so the fence count never changes. */
    function cleanStored(text: string, outcome: Outcome): string {
        return outsideToolFences(text, (part) => normalise(stripMemoryKeepSpacing(part), outcome)).trim();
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
                content: outcome.content,
                reasoning,
                pending: false,
                error: outcome.error,
                ...(outcome.usage ? { usage: outcome.usage } : {}),
                ...(outcome.toolCalls?.length ? { toolCalls: outcome.toolCalls } : {}),
            });
        }
        if (plan.mode === 'swipe') {
            if (failed && !hasText) return updateMessage(session, message.id, { pending: false });
            const swiped = addSwipe(session, message.id, outcome.content, reasoning, outcome.toolCalls);
            return updateMessage(swiped, message.id, {
                pending: false,
                error: outcome.error,
                ...(outcome.usage ? { usage: outcome.usage } : {}),
            });
        }
        // continue
        if (failed && !hasText) return updateMessage(session, message.id, { pending: false });
        return updateMessage(session, message.id, {
            content: hasText ? cleanStored(joinContinuation(message.content, outcome.content), outcome) : message.content,
            pending: false,
            error: outcome.error,
            ...(outcome.usage ? { usage: addUsage(message.usage, outcome.usage) } : {}),
        });
    }

    /**
     * The records as stored: a call still running (stopped mid-call) and every fence of `content` without a record yet
     * (the round budget ran out, or the run stopped first) become skipped, so the records cover every fence (D37).
     */
    function settleRecords(records: ToolCallRecord[], content: string, emitNow: (chunk: GenerationChunk) => void): ToolCallRecord[] {
        const calls = callsOf(content);
        for (const record of records) {
            if (record.status !== 'running') continue;
            record.status = 'skipped';
            delete record.result;
            emitNow({ type: 'tool', call: { ...record } });
        }
        for (let i = records.length; i < calls.length; i++) {
            const record: ToolCallRecord = { id: genId('tc'), name: calls[i].name, input: calls[i].input, status: 'skipped' };
            records.push(record);
            emitNow({ type: 'tool', call: { ...record } });
        }
        if (records.length > calls.length) log('warn', `${records.length} tool records for ${calls.length} fences`);
        return records.map((r) => ({ ...r }));
    }

    async function loadMemories(userId: string): Promise<Memory[]> {
        try {
            return await store.getMemories(userId);
        } catch (error) {
            log('warn', `could not read memories: ${errText(error)}`);
            return [];
        }
    }

    /** Apply the first memory-update block of `text` (spec C.6) when memory is on. A failure is logged, never fatal. */
    async function applyMemory(settings: EffectiveSettings, userId: string, chatId: string, sessionId: string, text: string): Promise<AppliedMemory[]> {
        if (!settings.memoryEnabled || !text) return [];
        const updates = parseMemoryBlockFromText(text);
        if (!updates?.length) return [];
        try {
            return await applyReplyMemory(deps, store, userId, chatId, sessionId, updates);
        } catch (error) {
            log('warn', `memory update failed: ${errText(error)}`);
            return [];
        }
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
        kind: Kind,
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
            // Counted once the plan is stored, so a refused call counts nothing (D45: a regenerate counts once).
            if (kind === 'send') hooks.stat?.(userId, chatId, 'msg', 1);
            if (kind === 'regenerate') hooks.stat?.(userId, chatId, 'regen', 1);
            if (plan.dropped) hooks.messagesDropped?.(userId, chatId);
            const started = Date.now();
            hooks.debug?.(userId, 'gen.start', { kind });

            const emit = (chunk: GenerationChunk) => ctx.emit(chunk);
            emit({ type: 'start', bucket, messageId: plan.messageId });

            const tokens = createCoalescer((text) => emit({ type: 'token', text }), coalesceMs);
            const reasoningOut = createCoalescer((text) => emit({ type: 'reasoning', text }), coalesceMs);
            /** Send a chunk after everything buffered, so tool, round and ask chunks keep their place in the text. */
            const emitNow = (chunk: GenerationChunk) => {
                tokens.flush();
                reasoningOut.flush();
                emit(chunk);
            };
            const settings = effectiveSettings(globals, findSession(bucket, sessionId).overrides);
            // Continue runs no tools (D36).
            const tools = plan.mode === 'continue' ? [] : enabledTools(settings);
            const trimStrings = String(settings.reasoningTrimStrings ?? '');
            /** Finished model calls: text with trim strings applied (and, with tools on, an open fence closed), reasoning. */
            const rounds: string[] = [];
            const reasonings: string[] = [];
            const records: ToolCallRecord[] = [];
            /** The model call in flight; its partial text is kept on failure. */
            let acc = { content: '', reasoning: '' };
            let usage: Usage | undefined;
            let outcome: Outcome;
            let thrown: unknown;
            let lastSync = Date.now();
            const joinRounds = (parts: string[]) => parts.filter(Boolean).join('\n\n');
            try {
                const messages = await buildMessages(deps, {
                    userId,
                    chatId,
                    settings,
                    session: findSession(bucket, sessionId),
                    history: plan.history,
                    pendingUserText: plan.pendingUserText,
                    memories: await loadMemories(userId),
                });
                const syncProgress = () => {
                    if (plan.mode !== 'new' || syncMs <= 0 || Date.now() - lastSync < syncMs) return;
                    lastSync = Date.now();
                    const partial = { content: joinRounds([...rounds, acc.content]), reasoning: joinRounds([...reasonings, acc.reasoning]) };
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

                /** One model call: streamed out, trim strings applied, usage added, stored as a round. */
                const runModel = async (request: LlmMessage[], first: boolean): Promise<void> => {
                    acc = { content: '', reasoning: '' };
                    let reasoningStarted = false;
                    const output = await callModel(
                        settings,
                        request,
                        userId,
                        signal,
                        acc,
                        (text) => {
                            tokens.push(text);
                            syncProgress();
                        },
                        (text) => {
                            // A later round's reasoning follows a blank line, as it is stored.
                            if (!reasoningStarted && reasonings.some(Boolean)) reasoningOut.push('\n\n');
                            reasoningStarted = true;
                            reasoningOut.push(text);
                        },
                    );
                    tokens.flush();
                    reasoningOut.flush();
                    if (signal.aborted) throw makeAbortError();

                    const text = applyTrimStrings(output.content, trimStrings);
                    if (first && !text.trim()) throw new Error('The model returned an empty response.');
                    usage = addUsage(usage, await computeUsage(output.usage, request, text, settings, userId));
                    // A cut-off fence is closed, so it cannot swallow the next round; the frontend gets the same text.
                    const closed = tools.length ? closeOpenFence(text) : text;
                    if (closed !== text) tokens.push(closed.slice(text.length));
                    rounds.push(closed);
                    reasonings.push(output.reasoning);
                    acc = { content: '', reasoning: '' };
                };

                /** ask_user: wait for generate.answer with this id (from the same user) or the abort signal. */
                const waitForAnswer = (ask: { question?: unknown; context?: unknown }) =>
                    new Promise<string>((resolve, reject) => {
                        if (signal.aborted) return reject(makeAbortError());
                        const askId = genId('ask');
                        const done = () => {
                            clearTimeout(timer);
                            signal.removeEventListener('abort', onAbort);
                            asks.delete(askId);
                        };
                        const onAbort = () => {
                            done();
                            reject(makeAbortError());
                        };
                        const timer = setTimeout(() => {
                            done();
                            reject(new Error(`No answer from the user within ${Math.round(askTimeoutMs / 60000)} minutes.`));
                        }, askTimeoutMs);
                        signal.addEventListener('abort', onAbort, { once: true });
                        asks.set(askId, {
                            userId,
                            resolve: (answer) => {
                                done();
                                resolve(answer);
                            },
                        });
                        const question = typeof ask.question === 'string' ? ask.question : String(ask.question ?? '');
                        const context = typeof ask.context === 'string' && ask.context ? ask.context : undefined;
                        emitNow({ type: 'ask', askId, question, ...(context ? { context } : {}) });
                    });

                /** Run one call into its record (D35 disabled, D39 error results, executor throws as {error}). */
                const runCall = async (record: ToolCallRecord, runner: ReturnType<typeof createToolRunner>) => {
                    let result: unknown;
                    try {
                        result = await runner.run(record.name, record.input);
                        if (isAskUser(result)) result = await waitForAnswer(result);
                    } catch (error) {
                        // Stopped: the record stays running and is settled as skipped.
                        if (signal.aborted) throw makeAbortError();
                        result = { error: errText(error) };
                    }
                    record.result = resultText(result);
                    record.status = isErrorResult(result) ? 'error' : 'done';
                };

                await runModel(messages, true);

                if (tools.length) {
                    const runner = createToolRunner(deps, userId, chatId, tools, hiddenTagsOf(settings));
                    const maxRounds = Math.max(1, Math.floor(Number(settings.toolsMaxRounds)) || 5);
                    // D40: the first call's messages plus the round turns; nothing temporary goes into the session.
                    const turns: LlmMessage[] = [];
                    for (let round = 1; round <= maxRounds; round++) {
                        const roundText = rounds[rounds.length - 1];
                        const calls = callsOf(roundText);
                        if (!calls.length) break;
                        const roundRecords: ToolCallRecord[] = [];
                        for (const call of calls) {
                            const record: ToolCallRecord = { id: genId('tc'), name: call.name, input: call.input, status: 'running' };
                            records.push(record);
                            roundRecords.push(record);
                            emitNow({ type: 'tool', call: { ...record } });
                            await runCall(record, runner);
                            emitNow({ type: 'tool', call: { ...record } });
                            if (signal.aborted) throw makeAbortError();
                        }
                        turns.push({ role: 'assistant', content: stripMemoryBlock(roundText) }, { role: 'user', content: formatToolResults(roundRecords) });
                        emitNow({ type: 'round', round: round + 1, maxRounds: maxRounds + 1 });
                        tokens.push('\n\n');
                        await runModel([...messages, ...turns], false);
                    }
                }
                outcome = { content: joinRounds(rounds), reasoning: joinRounds(reasonings), usage };
            } catch (error) {
                tokens.flush();
                reasoningOut.flush();
                thrown = signal.aborted ? makeAbortError() : error;
                outcome = {
                    content: joinRounds([...rounds, tools.length ? closeOpenFence(acc.content) : acc.content]),
                    reasoning: joinRounds([...reasonings, acc.reasoning]),
                    error: signal.aborted ? 'Stopped' : errText(error),
                    aborted: signal.aborted,
                };
            }

            // Memory updates come from the whole reply (new) or the continuation only (continue), never a swipe.
            const memoryText = plan.mode === 'swipe' ? '' : outcome.content;
            // The block may start in the text that was there before (continue), so that case looks at the names too.
            if (outcome.content.includes('```character-') || plan.mode === 'continue') {
                outcome.names = await resolveProposalNames(deps, userId, chatId);
            }
            if (plan.mode !== 'continue') {
                outcome.content = cleanStored(outcome.content, outcome);
                if (tools.length) outcome.toolCalls = settleRecords(records, outcome.content, emitNow);
            }
            // As the original, only a finished reply changes memory; a stopped or failed one is still stripped.
            const applied = thrown === undefined ? await applyMemory(settings, userId, chatId, sessionId, memoryText) : [];

            const finalBucket = await finalize(userId, chatId, sessionId, plan, outcome);
            hooks.debug?.(userId, 'gen.end', {
                kind,
                ms: Date.now() - started,
                tokIn: usage?.input ?? 0,
                tokOut: usage?.output ?? 0,
                error: outcome.error ? clipText(outcome.error) : null,
            });
            // Tokens count only for a finished generation: this run's usage, summed over its tool rounds.
            if (thrown === undefined && usage) {
                hooks.stat?.(userId, chatId, 'tokIn', usage.input);
                hooks.stat?.(userId, chatId, 'tokOut', usage.output);
            }
            if (thrown !== undefined) throw thrown;
            return { bucket: finalBucket, messageId: plan.messageId, ...(applied.length ? { memory: applied } : {}) };
        } finally {
            running.delete(guard);
        }
    }

    // ---- public methods -------------------------------------------------------------------------------------

    /** The send's attachments as stored metadata; each must be an uploaded file of this chat (else 'File not available.'). */
    async function checkAttachments(userId: string, chatId: string, raw: unknown): Promise<Attachment[]> {
        if (raw === undefined || raw === null) return [];
        if (!Array.isArray(raw)) throw new Error(NOT_AVAILABLE);
        const attachments = normalizeAttachments(raw) ?? [];
        if (attachments.length !== raw.length) throw new Error(NOT_AVAILABLE);
        const found = await Promise.all(attachments.map((a) => attachmentExists(spindle.userStorage, userId, chatId, a.id)));
        if (found.includes(false)) throw new Error(NOT_AVAILABLE);
        return attachments;
    }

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
        send(ctx: HandlerContext, params: ApiParams<'generate.send'>): Promise<GenerationResult> {
            return generate(ctx, 'send', params.chatId, params.sessionId, async (_session, effective) => {
                const raw = typeof params.text === 'string' ? params.text : '';
                const attachments = await checkAttachments(ctx.userId, params.chatId, params.attachments);
                if (!raw.trim() && !attachments.length) throw new Error('Type a message first.');
                const text = await expandIfEnabled(ctx.userId, params.chatId, effective, raw);
                return (session) => planSend(session, text, attachments);
            });
        },

        regenerate(ctx: HandlerContext, params: { chatId: string; sessionId: string; messageId?: string }): Promise<GenerationResult> {
            return generate(ctx, 'regenerate', params.chatId, params.sessionId, async () => (session) => planRegenerate(session, params.messageId));
        },

        continue(ctx: HandlerContext, params: { chatId: string; sessionId: string; messageId?: string }): Promise<GenerationResult> {
            return generate(ctx, 'continue', params.chatId, params.sessionId, async () => (session) => planContinue(session, params.messageId));
        },

        /** What would be sent for `draft` right now. Reads only: no bucket change, nothing generated. */
        async preview(ctx: HandlerContext, params: ApiParams<'generate.preview'>) {
            const { userId } = ctx;
            const globals = await store.getSettings(userId);
            const session = findSession(await store.read(userId, params.chatId), params.sessionId);
            const settings = effectiveSettings(globals, session.overrides);
            const expanded = await expandIfEnabled(userId, params.chatId, settings, typeof params.draft === 'string' ? params.draft : '');
            // Files not uploaded yet show in the inspector's text form (D46); each image counts IMAGE_TOKENS.
            const pending = pendingItems(params.pendingAttachments);
            const draft = pending.length ? attachmentPreviewText(expanded, pending) : expanded;
            const messages = await buildMessages(deps, {
                userId,
                chatId: params.chatId,
                settings,
                session,
                history: session.messages,
                pendingUserText: draft.trim() ? draft : null,
                memories: await loadMemories(userId),
            });
            const images = pending.filter((item) => item.kind === 'image').length;
            return { messages, text: formatPayloadAsText(messages), tokens: sumTokens(messages) + images * IMAGE_TOKENS };
        },

        /** Answer a waiting ask_user; only the user whose generation asked can answer it. */
        answer(ctx: HandlerContext, params: { askId: string; answer: string }): { ok: boolean } {
            const pending = typeof params?.askId === 'string' ? asks.get(params.askId) : undefined;
            if (!pending || pending.userId !== ctx.userId) return { ok: false };
            pending.resolve(typeof params.answer === 'string' ? params.answer : String(params.answer ?? ''));
            return { ok: true };
        },
    };
}
