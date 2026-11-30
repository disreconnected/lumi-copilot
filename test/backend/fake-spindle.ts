// An in-memory stand-in for the parts of the `spindle` global the backend uses, plus a harness that calls handlers the
// way the RPC server does (userId, abort signal, emit).
import type { SpindleAPI } from 'lumiverse-spindle-types';
import type { ApiMethod, ApiParams, ApiResult } from '../../src/shared/api';
import type { RawMessage } from '../../src/backend/gather';
import { createBackend } from '../../src/backend/handlers';

export type Step =
    | string
    | { reasoning: string }
    | { done?: { content?: string; reasoning?: string; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } } }
    | { wait: Promise<void> }
    | { error: string }
    | { delay: number };

export interface FakeOptions {
    chat?: Record<string, unknown> | null;
    character?: Record<string, unknown> | null;
    characters?: Record<string, Record<string, unknown>>;
    messages?: RawMessage[];
    persona?: { name: string; description: string; attached_world_book_id?: string | null } | null;
    scripts?: unknown[];
    capabilities?: Record<string, number> | null;
    /** Make getMessages throw whenever it is called with options. */
    failTail?: boolean;
    dryRun?: (input: unknown) => unknown;
    tokens?: boolean;
    files?: Map<string, string>;
    streamDelayMs?: number;
    /** World books and their entries (partial entries get full defaults). */
    books?: Array<{ id: string; name: string }>;
    entries?: Record<string, Array<Record<string, unknown>>>;
    globalBooks?: string[];
    /** Make characters.create throw with this message. */
    failCreate?: string;
    /** userStorage.list's path separator ('\\' as on Windows). */
    listSeparator?: string;
    /** read() returns '' for a missing file instead of throwing. */
    readMissingAsEmpty?: boolean;
    /** Like a host whose mkdir is not recursive: write needs the parent folder, mkdir fails for an existing or parentless folder. */
    strictDirs?: boolean;
    /** Chat ids chats.get and chats.list know besides `chat`. */
    existingChats?: string[];
    /** Chat ids whose chats.get throws. */
    chatLookupErrors?: string[];
    /** chats.list returns no chats ('empty') or throws ('throw'). */
    chatsList?: 'empty' | 'throw';
    /** chats.get returns null for every id (like a lookup made for the wrong user). */
    chatGetAlwaysNull?: boolean;
}

export interface StreamCall {
    kind: 'quietStream' | 'rawStream' | 'quiet' | 'raw';
    request: any;
}

export function raw(index: number, role: 'user' | 'assistant', content: string, extra: Partial<RawMessage> = {}): RawMessage {
    return {
        id: `m${index}`,
        index_in_chat: index,
        is_user: role === 'user',
        name: role === 'user' ? 'Sam' : 'Alice',
        role,
        content,
        hidden: false,
        swipes: [content],
        swipe_id: 0,
        extra: { character_id: role === 'user' ? undefined : 'char1' },
        ...extra,
    };
}

function abortError(): Error {
    const error = new Error('Aborted');
    error.name = 'AbortError';
    return error;
}

function whenAborted(signal: AbortSignal | undefined): Promise<never> {
    return new Promise((_resolve, reject) => {
        if (!signal) return;
        if (signal.aborted) reject(abortError());
        signal.addEventListener('abort', () => reject(abortError()), { once: true });
    });
}

export function createFakeSpindle(options: FakeOptions = {}) {
    const files = options.files ?? new Map<string, string>();
    const calls = {
        setJson: [] as Array<{ path: string; userId?: string }>,
        getJson: [] as string[],
        stream: [] as StreamCall[],
        getMessages: [] as unknown[],
        dryRun: 0,
        macros: [] as string[],
        writes: [] as string[], // anything that would change the roleplay chat
        logs: [] as string[],
        bookPages: [] as Array<{ offset: number; limit: number }>,
        entryPages: [] as Array<{ bookId: string; offset: number; limit: number }>,
        /** Every world book / character write: { op, ...args } */
        wbWrites: [] as Array<Record<string, any>>,
        getGlobal: 0,
        /** Every chat write: { op, ... } (chat.updateMessage / deleteMessage / setMessagesHidden, runtimeState.write, chats.update). */
        chatOps: [] as Array<Record<string, any>>,
        /** userStorage.write / delete (plain files: attachments, sounds). */
        writesFile: [] as Array<{ path: string; userId?: string }>,
        deletes: [] as Array<{ path: string; userId?: string }>,
        /** userStorage.mkdir calls, in order. */
        mkdirs: [] as string[],
    };
    let entrySeq = 0;
    const wbBooks: Array<{ id: string; name: string; description: string; metadata: Record<string, unknown> }> = (options.books ?? []).map((b) => ({
        description: '',
        metadata: {},
        ...b,
    }));
    const wbEntries = new Map<string, any[]>();
    const makeEntry = (bookId: string, partial: Record<string, unknown>) => {
        const id = (partial.id as string) ?? `e${++entrySeq}`;
        return {
            id, uid: id, world_book_id: bookId, key: [], keysecondary: [], content: '', comment: '', position: 0, depth: 4, role: null, order_value: 100,
            selective: false, constant: false, disabled: false, group_name: '', group_override: false, group_weight: 100, probability: 100,
            scan_depth: null, exclude_greeting: false, case_sensitive: false, match_whole_words: false, automation_id: null, use_regex: false,
            prevent_recursion: false, exclude_recursion: false, delay_until_recursion: false, priority: 10, sticky: 0, cooldown: 0, delay: 0,
            selective_logic: 0, use_probability: true, vectorized: false, extensions: {}, created_at: 0, updated_at: 0,
            ...partial,
        };
    };
    for (const [bookId, list] of Object.entries(options.entries ?? {})) wbEntries.set(bookId, list.map((e) => makeEntry(bookId, e)));
    const findEntry = (id: string) => {
        for (const list of wbEntries.values()) {
            const entry = list.find((e) => e.id === id);
            if (entry) return { list, entry };
        }
        return null;
    };
    const handlers = new Map<string, Array<(payload: unknown, userId?: string) => void>>();
    let characterSeq = 0;
    let persona: any = options.persona === undefined ? { id: 'p1', name: 'Sam', description: 'A traveller.' } : options.persona && { id: 'p1', ...options.persona };
    const characterStore = new Map<string, any>();
    let script: Step[] = ['ok'];
    /** One script per model call, used before `script` (multi-round tool tests). */
    const queued: Step[][] = [];
    let getJsonDelay = 0;
    let failReads = false;

    const fileKey = (path: string, userId?: string) => `${userId ?? ''}:${path}`;
    const mtimes = new Map<string, string>();
    const dirs = new Set<string>();
    const chat = options.chat === null ? null : { id: 'chat1', character_id: 'char1', name: 'The chat', metadata: {}, ...(options.chat ?? {}) };
    const character =
        options.character === null
            ? null
            : { id: 'char1', name: 'Alice', description: 'A baker.', personality: '', scenario: '', first_mes: '', mes_example: '', creator_notes: '', system_prompt: '', post_history_instructions: '', tags: ['cozy'], alternate_greetings: [], extensions: { depth_prompt: { prompt: 'note', depth: 4 } }, ...(options.character ?? {}) };
    const messages = options.messages ?? [];
    if (character) characterStore.set(character.id as string, character);
    for (const [id, c] of Object.entries(options.characters ?? {})) characterStore.set(id, { id, ...c });

    async function* runScript(request: any, kind: StreamCall['kind']): AsyncGenerator<any, void, void> {
        calls.stream.push({ kind, request });
        let content = '';
        let reasoning = '';
        for (const step of queued.shift() ?? script) {
            if (request.signal?.aborted) throw abortError();
            if (options.streamDelayMs) await new Promise((r) => setTimeout(r, options.streamDelayMs));
            if (typeof step === 'string') {
                content += step;
                yield { type: 'token', token: step };
            } else if ('reasoning' in step) {
                reasoning += step.reasoning;
                yield { type: 'reasoning', token: step.reasoning };
            } else if ('wait' in step) {
                await Promise.race([step.wait, whenAborted(request.signal)]);
            } else if ('delay' in step) {
                await new Promise((r) => setTimeout(r, step.delay));
            } else if ('error' in step) {
                throw new Error(step.error);
            } else if ('done' in step) {
                yield { type: 'done', content: step.done?.content ?? content, reasoning: step.done?.reasoning ?? (reasoning || undefined), finish_reason: 'stop', usage: step.done?.usage };
                return;
            }
        }
        yield { type: 'done', content, reasoning: reasoning || undefined, finish_reason: 'stop' };
    }

    async function oneShot(request: any, kind: StreamCall['kind']) {
        let done: any;
        for await (const chunk of runScript(request, kind)) if (chunk.type === 'done') done = chunk;
        return { content: done.content, reasoning: done.reasoning, finish_reason: 'stop', usage: done.usage };
    }

    const api: any = {
        host: options.capabilities === null ? undefined : { capabilities: options.capabilities ?? { 'chat-lean-messages-v1': 1 } },
        log: {
            info: (m: string) => calls.logs.push(`info ${m}`),
            warn: (m: string) => calls.logs.push(`warn ${m}`),
            error: (m: string) => calls.logs.push(`error ${m}`),
        },
        userStorage: {
            // Plain files share `files` with the JSON ones, as on the host; `mtimes` holds each file's ISO modifiedAt.
            async read(path: string, userId?: string) {
                if (failReads) throw new Error('storage unavailable');
                const text = files.get(fileKey(path, userId));
                if (text === undefined) {
                    if (options.readMissingAsEmpty) return '';
                    throw new Error(`ENOENT: ${path}`);
                }
                return text;
            },
            async write(path: string, data: string, userId?: string) {
                calls.writesFile.push({ path, userId });
                if (options.strictDirs) {
                    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
                    if (parent && !dirs.has(fileKey(parent, userId))) throw new Error(`ENOENT: ${path}`);
                }
                files.set(fileKey(path, userId), data);
                mtimes.set(fileKey(path, userId), new Date().toISOString());
            },
            async delete(path: string, userId?: string) {
                calls.deletes.push({ path, userId });
                files.delete(fileKey(path, userId));
                mtimes.delete(fileKey(path, userId));
            },
            async exists(path: string, userId?: string) {
                return files.has(fileKey(path, userId));
            },
            async mkdir(path: string, userId?: string) {
                calls.mkdirs.push(path);
                if (!options.strictDirs) return;
                const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
                if (dirs.has(fileKey(path, userId))) throw new Error(`EEXIST: ${path}`);
                if (parent && !dirs.has(fileKey(parent, userId))) throw new Error(`ENOENT: ${path}`);
                dirs.add(fileKey(path, userId));
            },
            /** Like the host: paths relative to the prefix, recursive, with the platform separator (see listSeparator). */
            async list(prefix = '', userId?: string) {
                const start = fileKey(prefix, userId);
                return [...files.keys()]
                    .filter((k) => k.startsWith(start))
                    .map((k) => k.slice(start.length).replace(/^\//, '').replace(/\//g, options.listSeparator ?? '/'));
            },
            async stat(path: string, userId?: string) {
                const key = fileKey(path, userId);
                const exists = files.has(key);
                return {
                    exists,
                    isFile: exists,
                    isDirectory: false,
                    sizeBytes: exists ? files.get(key)!.length : 0,
                    modifiedAt: mtimes.get(key) ?? new Date(0).toISOString(),
                };
            },
            async getJson(path: string, opts?: { fallback?: unknown; userId?: string }) {
                calls.getJson.push(path);
                if (getJsonDelay) await new Promise((r) => setTimeout(r, getJsonDelay));
                if (failReads) throw new Error('storage unavailable');
                const text = files.get(fileKey(path, opts?.userId));
                return text === undefined ? opts?.fallback : JSON.parse(text);
            },
            async setJson(path: string, value: unknown, opts?: { userId?: string }) {
                calls.setJson.push({ path, userId: opts?.userId });
                files.set(fileKey(path, opts?.userId), JSON.stringify(value));
            },
        },
        chats: {
            async get(id: string) {
                if (options.chatGetAlwaysNull) return null;
                if (options.chatLookupErrors?.includes(id)) throw new Error('lookup failed');
                if (chat && id === chat.id) return chat;
                return options.existingChats?.includes(id) ? { id } : null;
            },
            async list(opts?: { limit?: number }) {
                if (options.chatsList === 'throw') throw new Error('list failed');
                const ids = options.chatsList === 'empty' ? [] : [...(chat ? [chat.id] : []), ...(options.existingChats ?? [])];
                return { data: ids.slice(0, opts?.limit ?? ids.length).map((id) => ({ id })), total: ids.length };
            },
            async update(id: string, input: Record<string, unknown>) {
                calls.chatOps.push({ op: 'chats.update', id, input });
                if (!chat || id !== chat.id) throw new Error('Chat not found');
                // Like the host: only the fields sent change (metadata would be replaced if it were sent).
                Object.assign(chat, input);
                return chat;
            },
        },
        chat: {
            async getMessages(_chatId: string, opts?: { tail?: number }) {
                calls.getMessages.push(opts);
                if (opts && options.failTail) throw new Error('requires chat-lean-messages-v1');
                return opts?.tail ? messages.slice(-opts.tail) : messages.slice();
            },
            async appendMessage() {
                calls.writes.push('appendMessage');
            },
            async updateMessage(_chatId: string, id: string, patch: { content?: string }) {
                calls.writes.push('updateMessage');
                calls.chatOps.push({ op: 'updateMessage', id, patch });
                const row = messages.find((m) => m.id === id);
                if (!row) throw new Error('Message not found');
                if (typeof patch.content === 'string') {
                    row.content = patch.content;
                    if (Array.isArray(row.swipes)) row.swipes[row.swipe_id ?? 0] = patch.content;
                }
            },
            async deleteMessage(_chatId: string, id: string) {
                calls.writes.push('deleteMessage');
                calls.chatOps.push({ op: 'deleteMessage', id });
                const at = messages.findIndex((m) => m.id === id);
                if (at === -1) throw new Error('Message not found');
                messages.splice(at, 1); // index_in_chat is not renumbered
            },
            async setMessagesHidden(_chatId: string, ids: string[], hidden: boolean) {
                calls.chatOps.push({ op: 'setMessagesHidden', ids, hidden });
                if (ids.length > 500) throw new Error('At most 500 message ids per call');
                for (const id of ids) {
                    const row = messages.find((m) => m.id === id);
                    if (row) row.hidden = hidden;
                }
            },
        },
        runtimeState: {
            async write(_chatId: string, command: Record<string, any>) {
                calls.chatOps.push({ op: 'runtimeState.write', command });
                if (command.kind !== 'message.create') throw new Error(`unsupported command ${command.kind}`);
                const before = command.beforeId ? messages.find((m) => m.id === command.beforeId) : undefined;
                if (command.beforeId && !before) throw new Error('beforeId not found');
                // An insert renumbers every row at or after the insert point by +1.
                const index = before ? before.index_in_chat : messages.reduce((max, m) => Math.max(max, m.index_in_chat), -1) + 1;
                for (const m of messages) if (m.index_in_chat >= index) m.index_in_chat += 1;
                const row: RawMessage = {
                    id: command.id,
                    index_in_chat: index,
                    is_user: command.role === 'user',
                    name: '',
                    content: command.content,
                    hidden: false,
                    swipes: [command.content],
                    swipe_id: 0,
                    // as Lumiverse stores it (phase 3 live test): no role column, system rows marked in extra
                    extra: command.role === 'system' ? { spindle_role: 'system' } : {},
                };
                messages.splice(before ? messages.indexOf(before) : messages.length, 0, row);
                return { revision: { epoch: 'e', sequence: 1 }, value: null, patch: { message: { id: row.id, index_in_chat: index, content: row.content } } };
            },
        },
        characters: {
            async get(id: string) {
                const found = characterStore.get(id);
                if (!found) return null;
                const extensions = found.extensions ?? {};
                return { ...found, world_book_ids: (extensions.world_book_ids as string[] | undefined) ?? found.world_book_ids ?? [] };
            },
            async update(id: string, input: Record<string, any>) {
                calls.wbWrites.push({ op: 'characters.update', id, input });
                const found = characterStore.get(id);
                if (!found) throw new Error('Character not found');
                // Like Spindle (not the REST API): only the fields sent change, and extensions is merged shallowly.
                const { extensions, ...fields } = input;
                const next = { ...found, ...fields, ...(extensions ? { extensions: { ...(found.extensions ?? {}), ...extensions } } : {}) };
                characterStore.set(id, next);
                return next;
            },
            async create(input: Record<string, any>) {
                calls.wbWrites.push({ op: 'characters.create', input });
                if (options.failCreate) throw new Error(options.failCreate);
                const created = { id: `char_new${++characterSeq}`, extensions: {}, alternate_greetings: [], ...input };
                characterStore.set(created.id, created);
                return created;
            },
        },
        personas: {
            async get(id: string) {
                return persona && persona.id === id ? persona : null;
            },
            async getActive() {
                return persona;
            },
            async update(id: string, input: Record<string, any>) {
                calls.wbWrites.push({ op: 'personas.update', id, input });
                if (!persona || persona.id !== id) throw new Error('Persona not found');
                persona = { ...persona, ...input };
                return persona;
            },
        },
        world_books: {
            async list(opts?: { limit?: number; offset?: number }) {
                const offset = opts?.offset ?? 0;
                const limit = Math.min(1000, opts?.limit ?? 1000);
                calls.bookPages.push({ offset, limit });
                return { data: wbBooks.slice(offset, offset + limit).map((b) => ({ ...b })), total: wbBooks.length };
            },
            async get(id: string) {
                return wbBooks.find((b) => b.id === id) ?? null;
            },
            async create(input: { name: string; description?: string }) {
                calls.wbWrites.push({ op: 'world_books.create', input });
                const book = { id: `b_new${wbBooks.length + 1}`, name: input.name, description: input.description ?? '', metadata: {} };
                wbBooks.push(book);
                wbEntries.set(book.id, []);
                return book;
            },
            async getGlobal() {
                calls.getGlobal++;
                return options.globalBooks ?? [];
            },
            entries: {
                async list(bookId: string, opts?: { limit?: number; offset?: number }) {
                    const offset = opts?.offset ?? 0;
                    const limit = Math.min(1000, opts?.limit ?? 1000);
                    calls.entryPages.push({ bookId, offset, limit });
                    const list = wbEntries.get(bookId) ?? [];
                    return { data: list.slice(offset, offset + limit).map((e) => ({ ...e })), total: list.length };
                },
                async get(id: string) {
                    return findEntry(id)?.entry ?? null;
                },
                async create(bookId: string, input: Record<string, unknown>) {
                    calls.wbWrites.push({ op: 'entries.create', bookId, input });
                    const entry = makeEntry(bookId, input);
                    wbEntries.set(bookId, [...(wbEntries.get(bookId) ?? []), entry]);
                    return entry;
                },
                async update(id: string, input: Record<string, unknown>) {
                    calls.wbWrites.push({ op: 'entries.update', id, input });
                    const found = findEntry(id);
                    if (!found) throw new Error('Entry not found');
                    Object.assign(found.entry, input); // partial, as verified on a scratch book
                    return found.entry;
                },
                async delete(id: string) {
                    calls.wbWrites.push({ op: 'entries.delete', id });
                    const found = findEntry(id);
                    if (!found) return false;
                    found.list.splice(found.list.indexOf(found.entry), 1);
                    return true;
                },
            },
        },
        on(event: string, handler: (payload: unknown, userId?: string) => void) {
            handlers.set(event, [...(handlers.get(event) ?? []), handler]);
            return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== handler));
        },
        regex_scripts: {
            async getActive() {
                return options.scripts ?? [];
            },
        },
        macros: {
            async resolve(text: string) {
                calls.macros.push(text);
                return { text: text.replace(/\{\{user\}\}/g, 'Sam'), diagnostics: [] };
            },
        },
        connections: {
            async get(id: string) {
                return { id, model: 'test-model' };
            },
        },
        generate: {
            quietStream: (request: any) => runScript(request, 'quietStream'),
            rawStream: (request: any) => runScript(request, 'rawStream'),
            quiet: (request: any) => oneShot(request, 'quiet'),
            raw: (request: any) => oneShot(request, 'raw'),
            async dryRun(input: unknown) {
                calls.dryRun++;
                if (options.dryRun) return options.dryRun(input);
                return { messages: [], breakdown: [] };
            },
        },
    };
    if (options.tokens) {
        api.tokens = {
            async countMessages(msgs: unknown[]) {
                return { total_tokens: 1000 + msgs.length, approximate: false };
            },
            async countText(text: string) {
                return { total_tokens: 7 + text.length, approximate: false };
            },
        };
    }

    return {
        spindle: api as SpindleAPI,
        files,
        calls,
        setScript(steps: Step[]) {
            script = steps;
        },
        /** Scripts for the next model calls, one each in order; then `setScript`'s script again. */
        queueScripts(...scripts: Step[][]) {
            queued.push(...scripts);
        },
        setFailReads(value: boolean) {
            failReads = value;
        },
        setGetJsonDelay(ms: number) {
            getJsonDelay = ms;
        },
        /** Set a stored file's modifiedAt (to age an attachment). */
        setModified(path: string, at: Date, userId = 'u1') {
            mtimes.set(fileKey(path, userId), at.toISOString());
        },
        /** Deliver a host event to the backend's subscribers. */
        emit(event: string, payload: unknown, userId?: string) {
            for (const handler of handlers.get(event) ?? []) handler(payload, userId);
        },
        /** World book data, for changing it behind the backend's back (what another Lumiverse client would do). */
        world: {
            messages,
            persona: () => persona,
            books: wbBooks,
            entries: wbEntries,
            addEntry: (bookId: string, partial: Record<string, unknown>) => {
                const entry = makeEntry(bookId, partial);
                wbEntries.set(bookId, [...(wbEntries.get(bookId) ?? []), entry]);
                return entry;
            },
            character: (id: string) => characterStore.get(id),
        },
    };
}

export type Fake = ReturnType<typeof createFakeSpindle>;

export interface CallOptions {
    userId?: string;
    signal?: AbortSignal;
    /** stream(): called with each chunk as it is emitted. */
    onChunk?: (chunk: any) => void;
}

/** A backend on top of a fake spindle. Several harnesses may share one `files` map to simulate a restart. */
export function createHarness(
    options: FakeOptions = {},
    backendOptions: { debounceMs?: number; coalesceMs?: number; syncMs?: number; askTimeoutMs?: number; statsDebounceMs?: number; cleanupDelayMs?: number | null } = {},
) {
    const fake = createFakeSpindle(options);
    const backend = createBackend(fake.spindle, { version: 'test', debounceMs: 20, statsDebounceMs: 20, coalesceMs: 0, syncMs: 0, cleanupDelayMs: null, ...backendOptions });
    const events: Array<{ name: string; data: unknown; userId: string | undefined }> = [];
    backend.setBroadcast((name, data, userId) => events.push({ name, data, userId }));

    async function call<M extends ApiMethod>(
        method: M,
        params: ApiParams<M>,
        callOptions: CallOptions = {},
    ): Promise<ApiResult<M> & {}> {
        const handler = backend.handlers[method];
        const controller = new AbortController();
        callOptions.signal?.addEventListener('abort', () => controller.abort());
        return (await handler(params, { userId: callOptions.userId ?? 'u1', signal: callOptions.signal ?? controller.signal, emit: () => {} })) as ApiResult<M> & {};
    }

    /** Like call, but collects the emitted chunks. Resolves with the outcome instead of throwing. */
    async function stream<M extends ApiMethod>(method: M, params: ApiParams<M>, callOptions: CallOptions = {}) {
        const chunks: any[] = [];
        const handler = backend.handlers[method];
        const signal = callOptions.signal ?? new AbortController().signal;
        try {
            const emit = (c: unknown) => {
                chunks.push(c);
                callOptions.onChunk?.(c);
            };
            const result = await handler(params, { userId: callOptions.userId ?? 'u1', signal, emit });
            return { chunks, result: result as ApiResult<M>, error: undefined as unknown };
        } catch (error) {
            return { chunks, result: undefined, error };
        }
    }

    return { ...fake, backend, call, stream, events };
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
}
