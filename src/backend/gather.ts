// Reads everything Copilot needs from Lumiverse (chat, character, persona, summary, roleplay messages, regex scripts,
// optional roleplay system prompt) and hands it to the pure prompt assembly in src/shared/context.ts.
import type { CharacterDTO, ChatDTO, DryRunResultDTO, PersonaDTO, RegexScriptDTO, SpindleAPI } from 'lumiverse-spindle-types';
import type { ChatInfo } from '../shared/api';
import { buildChatEditInstructions } from '../shared/chat-changes';
import { buildCharEditInstructions } from '../shared/char-changes';
import { assembleMessages } from '../shared/context';
import { buildLorebookContext, buildLorebookInstructions, buildScanText, expandOutlets } from '../shared/lorebook';
import { DEFAULT_HIDDEN_BLOCK_TAGS, parseBlockTags, stripHiddenBlocks } from '../shared/hidden-blocks';
import { buildMemoryContextBlock, buildMemoryInstructions, visibleMemories } from '../shared/memory';
import type { EffectiveSettings } from '../shared/settings';
import { buildToolsInstructions } from '../shared/tools';
import { pickerPreview } from '../shared/picker';
import type { ActiveEntry, CharacterInfo, CopilotMessage, LbBook, LlmMessage, Memory, PickerMessage, RoleplayMessage, Session } from '../shared/types';
import { loadAttachmentBodies } from './attachments';
import type { Lorebooks } from './lorebooks';
import { createRegexRunner, type RegexRunner } from './regex';
import type { LogFn } from './store';

export interface Deps {
    spindle: SpindleAPI;
    log: LogFn;
    /** World book access (lorebook features). Without it Copilot sends no lorebook context. */
    lorebooks?: Lorebooks;
}

/** The fields of a `spindle.chat.getMessages` row that Copilot reads. */
export interface RawMessage {
    id: string;
    index_in_chat: number;
    is_user: boolean;
    name?: string;
    role?: string;
    content: string;
    hidden?: boolean;
    swipes?: unknown[];
    swipe_id?: number;
    extra?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
}

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function safe<T>(deps: Deps, label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
    try {
        return await fn();
    } catch (error) {
        deps.log('warn', `${label} failed: ${errText(error)}`);
        return fallback;
    }
}

// ---- chat, messages ---------------------------------------------------------------------------------------------

export async function readChat(deps: Deps, userId: string, chatId: string): Promise<ChatDTO> {
    const chat = await deps.spindle.chats.get(chatId, userId);
    if (!chat) throw new Error('Chat not found.');
    return chat;
}

/**
 * The last `tail` messages (or all of them when tail is undefined) in chat order, with full swipe arrays.
 * `getMessages` takes no userId. The tail option needs host capability chat-lean-messages-v1; without it (or when the
 * call fails) the whole chat is read and sliced.
 */
export async function fetchMessages(deps: Deps, chatId: string, tail?: number): Promise<RawMessage[]> {
    const api = deps.spindle;
    if (tail !== undefined) {
        const capabilities = (api as unknown as { host?: { capabilities?: Record<string, number> } }).host?.capabilities;
        const supported = !capabilities || Boolean(capabilities['chat-lean-messages-v1']);
        if (supported) {
            try {
                const rows = await api.chat.getMessages(chatId, { tail: Math.min(1000, Math.max(1, Math.floor(tail))) });
                return rows as unknown as RawMessage[];
            } catch (error) {
                deps.log('warn', `chat.getMessages with tail failed (${errText(error)}); reading the whole chat`);
            }
        }
    }
    const all = (await api.chat.getMessages(chatId)) as unknown as RawMessage[];
    return tail !== undefined ? all.slice(-Math.max(1, Math.floor(tail))) : all;
}

export function isHidden(m: RawMessage): boolean {
    return m.hidden === true || m.extra?.hidden === true;
}

/** Rows have no role column; a system message carries `extra.spindle_role: 'system'` (seen live, phase 3). */
export function isSystemRow(m: RawMessage): boolean {
    return m.extra?.spindle_role === 'system';
}

function messageCharacterId(m: RawMessage): string | undefined {
    const fromExtra = m.extra?.character_id;
    if (typeof fromExtra === 'string' && fromExtra) return fromExtra;
    const fromMeta = m.metadata?.character_id;
    return typeof fromMeta === 'string' && fromMeta ? fromMeta : undefined;
}

// ---- characters and group chats ---------------------------------------------------------------------------------

/**
 * Lumiverse has no documented group API. Guesses, checked in this order: metadata keys that hold an id list, and the
 * `extra.character_id` that assistant messages carry (seen on 1:1 chats in the local DB). Two different speakers or a
 * metadata flag/list mean "group".
 */
const GROUP_ID_KEYS = ['group_character_ids', 'groupCharacterIds', 'character_ids', 'characterIds', 'group_members', 'members'];

function stringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
}

export function detectGroup(chat: Pick<ChatDTO, 'character_id' | 'metadata'>, messages: RawMessage[]): { isGroup: boolean; characterIds: string[] } {
    const meta = chat.metadata ?? {};
    const metaIds: string[] = [];
    for (const key of GROUP_ID_KEYS) metaIds.push(...stringArray(meta[key]));
    const speakers = messages.filter((m) => !m.is_user).map(messageCharacterId);
    const ids = Array.from(new Set([...metaIds, ...speakers.filter((id): id is string => !!id)]));
    const flagged = meta.is_group === true || meta.group === true || meta.isGroup === true;
    const isGroup = flagged || ids.length > 1;
    const characterIds = isGroup && ids.length ? ids : chat.character_id ? [chat.character_id] : [];
    return { isGroup, characterIds };
}

export function toCharacterInfo(c: CharacterDTO): CharacterInfo {
    const depth = c.extensions?.depth_prompt as { prompt?: unknown } | undefined;
    return {
        id: c.id,
        name: c.name ?? '',
        description: c.description ?? '',
        personality: c.personality ?? '',
        scenario: c.scenario ?? '',
        first_mes: c.first_mes ?? '',
        mes_example: c.mes_example ?? '',
        system_prompt: c.system_prompt ?? '',
        post_history_instructions: c.post_history_instructions ?? '',
        creator_notes: c.creator_notes ?? '',
        depth_prompt: typeof depth?.prompt === 'string' ? depth.prompt : '',
        tags: stringArray(c.tags),
        alternate_greetings: stringArray(c.alternate_greetings),
    };
}

async function loadCharacters(deps: Deps, userId: string, ids: string[]): Promise<CharacterDTO[]> {
    const rows = await Promise.all(
        ids.slice(0, 12).map((id) => safe(deps, `characters.get(${id})`, () => deps.spindle.characters.get(id, userId), null)),
    );
    return rows.filter((c): c is CharacterDTO => c !== null);
}

/** The chat's characters as buildMessages sees them: group detection from the recent messages, members loaded. */
export async function loadChatCharacters(deps: Deps, userId: string, chat: ChatDTO): Promise<{ isGroup: boolean; characters: CharacterDTO[] }> {
    const recent = await safe(deps, 'chat.getMessages', () => fetchMessages(deps, chat.id, 30), [] as RawMessage[]);
    const { isGroup, characterIds } = detectGroup(chat, recent);
    return { isGroup, characters: await loadCharacters(deps, userId, characterIds) };
}

export async function getChatInfo(deps: Deps, userId: string, chatId: string): Promise<ChatInfo> {
    const chat = await readChat(deps, userId, chatId);
    const recent = await safe(deps, 'chat.getMessages', () => fetchMessages(deps, chatId, 30), [] as RawMessage[]);
    const total = await countMessages(deps, chatId, recent);
    const { isGroup, characterIds } = detectGroup(chat, recent);
    const characters = await loadCharacters(deps, userId, characterIds);
    return {
        chatId,
        chatName: chat.name ?? '',
        characterId: chat.character_id || null,
        characterName: characters.map((c) => c.name).join(', ') || (isGroup ? chat.name ?? '' : ''),
        isGroup,
        messageCount: total,
    };
}

/**
 * The number of rows. index_in_chat keeps gaps after deletes, so the last index is no count. A window shorter than
 * the 30 asked for is the whole chat; otherwise the whole chat is read.
 */
async function countMessages(deps: Deps, chatId: string, recent: RawMessage[]): Promise<number> {
    if (recent.length < 30) return recent.length;
    const all = await safe(deps, 'chat.getMessages', () => fetchMessages(deps, chatId), recent);
    return all.length;
}

export async function getCharacterName(deps: Deps, userId: string, chatId: string): Promise<string> {
    const info = await safe(deps, 'chat.info', () => getChatInfo(deps, userId, chatId), null);
    return info?.characterName || 'unknown';
}

// ---- persona, summary, system prompt ----------------------------------------------------------------------------

/** The chat's persona: `metadata.active_persona_id`, else the active persona. */
export async function resolveChatPersona(deps: Deps, userId: string, chat: ChatDTO): Promise<PersonaDTO | null> {
    const id = chat.metadata?.active_persona_id;
    let persona: PersonaDTO | null = null;
    if (typeof id === 'string' && id) persona = await safe(deps, 'personas.get', () => deps.spindle.personas.get(id, userId), null);
    if (!persona) persona = await safe(deps, 'personas.getActive', () => deps.spindle.personas.getActive(userId), null);
    return persona;
}

async function resolvePersona(deps: Deps, userId: string, chat: ChatDTO): Promise<{ name: string; description: string }> {
    const persona = await resolveChatPersona(deps, userId, chat);
    return { name: persona?.name?.trim() || 'User', description: persona?.description ?? '' };
}

/** The names a proposal block is normalised with (D23): the main character of a solo chat (null in groups) and the persona. */
export async function resolveProposalNames(deps: Deps, userId: string, chatId: string): Promise<{ charName: string | null; userName: string | null }> {
    return safe<{ charName: string | null; userName: string | null }>(
        deps,
        'proposal names',
        async () => {
            const chat = await readChat(deps, userId, chatId);
            const [{ isGroup, characters }, persona] = await Promise.all([loadChatCharacters(deps, userId, chat), resolveChatPersona(deps, userId, chat)]);
            // No persona: no user name (the 'User' placeholder would rewrite every "user" in the block).
            return { charName: isGroup ? null : characters[0]?.name?.trim() || null, userName: persona?.name?.trim() || null };
        },
        { charName: null, userName: null },
    );
}

/** Lumiverse's own story summary: chat.metadata.loom_summary is a string on 1.3.0; objects with a text field are tolerated. */
export function extractSummary(metadata: Record<string, unknown> | undefined): string {
    const value = metadata?.loom_summary;
    if (typeof value === 'string') return value.trim();
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        for (const key of ['text', 'summary', 'content']) {
            if (typeof record[key] === 'string') return (record[key] as string).trim();
        }
    }
    return '';
}

function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => (part && typeof part === 'object' && (part as { type?: string }).type === 'text' ? String((part as { text?: unknown }).text ?? '') : ''))
            .filter(Boolean)
            .join('\n');
    }
    return '';
}

const HISTORY_ENTRY = /chat[_ -]?history/i;

/**
 * The roleplay preset's system text from a dry run. Guess: the breakdown entries before the chat-history entry
 * (marker, type or name matching "chat_history"), keeping those with role system and content. Without a boundary or
 * content, the leading run of system messages in `messages` is used instead.
 */
export function extractSystemPrompt(result: Pick<DryRunResultDTO, 'messages' | 'breakdown'>): string {
    const entries = Array.isArray(result.breakdown) ? result.breakdown : [];
    const boundary = entries.findIndex((e) => HISTORY_ENTRY.test(e.marker ?? '') || HISTORY_ENTRY.test(e.type ?? '') || HISTORY_ENTRY.test(e.name ?? ''));
    if (boundary > 0) {
        const parts = entries
            .slice(0, boundary)
            .filter((e) => (e.role ?? 'system') === 'system' && typeof e.content === 'string' && e.content.trim())
            .map((e) => (e.content as string).trim());
        if (parts.length) return parts.join('\n\n');
    }
    const parts: string[] = [];
    for (const message of result.messages ?? []) {
        if (message.role !== 'system') break;
        const text = contentText(message.content).trim();
        if (text) parts.push(text);
    }
    return parts.join('\n\n');
}

async function dryRunSystemPrompt(deps: Deps, userId: string, chatId: string): Promise<string> {
    return safe(
        deps,
        'generate.dryRun',
        async () => extractSystemPrompt(await deps.spindle.generate.dryRun({ chatId }, userId)),
        '',
    );
}

// ---- macros -----------------------------------------------------------------------------------------------------

/** Non-committing macro expansion (commit:false so variable macros don't write to the roleplay chat). */
export async function resolveMacros(deps: Deps, userId: string, chatId: string, characterId: string | undefined, text: string): Promise<string> {
    const result = await deps.spindle.macros.resolve(text, { chatId, characterId, userId, commit: false });
    return typeof result?.text === 'string' ? result.text : text;
}

// ---- assembly ---------------------------------------------------------------------------------------------------

export interface GatherInput {
    userId: string;
    chatId: string;
    settings: EffectiveSettings;
    session: Session;
    /** Copilot messages to send as history, oldest first (the caller decides what is in or out). */
    history: CopilotMessage[];
    pendingUserText: string | null;
    /** Every stored memory of the user; the ones visible from this chat and session go into the prompt. */
    memories?: Memory[];
}

function toRoleplayMessage(m: RawMessage, content: string): RoleplayMessage {
    const swipes = Array.isArray(m.swipes) && m.swipes.length ? m.swipes.map((s) => (typeof s === 'string' ? s : '')) : [m.content ?? ''];
    return {
        index: m.index_in_chat,
        role: isSystemRow(m) ? 'system' : m.is_user ? 'user' : 'assistant',
        name: m.name ?? '',
        content,
        hidden: isHidden(m),
        swipes,
        swipeId: typeof m.swipe_id === 'number' ? m.swipe_id : 0,
    };
}

/** The block tags to remove from roleplay text (stripHiddenBlocks), or [] when nothing is removed. */
export function hiddenTagsOf(settings: Pick<EffectiveSettings, 'stripHiddenBlocks' | 'hiddenBlockTags'>): string[] {
    return settings.stripHiddenBlocks ? parseBlockTags(String(settings.hiddenBlockTags || DEFAULT_HIDDEN_BLOCK_TAGS)) : [];
}

/**
 * The roleplay messages Copilot should see: the last `contextDepth`, or the picked ones, regex applied by depth, then
 * the preset's author blocks removed (`hiddenTags`), swipes included.
 */
async function collectRoleplay(
    raw: RawMessage[],
    picks: Set<string> | null,
    regex: RegexRunner | null,
    hiddenTags: string[],
): Promise<RoleplayMessage[]> {
    const lastIndex = raw.reduce((max, m) => Math.max(max, m.index_in_chat), -1);
    // Picks are message ids (D44): a picked message that was deleted simply is not among the rows.
    const chosen = (picks ? raw.filter((m) => picks.has(m.id)) : raw.slice()).sort((a, b) => a.index_in_chat - b.index_in_chat);
    const out: RoleplayMessage[] = [];
    for (const m of chosen) {
        const original = typeof m.content === 'string' ? m.content : '';
        const content = regex ? await regex.apply(original, m.is_user ? 'user_input' : 'ai_output', lastIndex - m.index_in_chat) : original;
        const message = toRoleplayMessage(m, stripHiddenBlocks(content, hiddenTags));
        if (hiddenTags.length) message.swipes = message.swipes.map((swipe) => stripHiddenBlocks(swipe, hiddenTags));
        out.push(message);
    }
    return out;
}

/**
 * The picks that still exist in `raw` (the whole chat), or null when there are none left: a session whose picked
 * messages are all gone reads the last `depth` messages instead of silently sending no roleplay context (D44).
 */
function livePicks(picks: Set<string> | null, raw: RawMessage[]): Set<string> | null {
    return picks && raw.some((m) => picks.has(m.id)) ? picks : null;
}

/** The last `depth` rows by position in the chat, for a session whose picks are gone. */
function lastRows(raw: RawMessage[], depth: number): RawMessage[] {
    return depth > 0 ? raw.slice().sort((a, b) => a.index_in_chat - b.index_in_chat).slice(-depth) : [];
}

/** The session's picked message ids as a set, or null when nothing is picked (D44). */
function pickedIds(session: Session | null): Set<string> | null {
    return session?.pickedMessageIds?.length ? new Set(session.pickedMessageIds) : null;
}

/**
 * Every roleplay message as a picker row (D44): the preset's author blocks removed with the effective settings, then
 * cut to pickerPreviewLines / pickerPreviewLastLines, so full message text never crosses the RPC.
 */
export async function listPickerMessages(deps: Deps, chatId: string, settings: EffectiveSettings): Promise<PickerMessage[]> {
    const rows = await fetchMessages(deps, chatId);
    const tags = hiddenTagsOf(settings);
    return rows
        .slice()
        .sort((a, b) => a.index_in_chat - b.index_in_chat)
        .map((m) => {
            const text = stripHiddenBlocks(typeof m.content === 'string' ? m.content : '', tags);
            const { preview, truncated } = pickerPreview(text, settings.pickerPreviewLines, settings.pickerPreviewLastLines);
            return {
                index: m.index_in_chat,
                id: m.id,
                role: isSystemRow(m) ? 'system' : m.is_user ? 'user' : 'assistant',
                name: m.name ?? '',
                hidden: isHidden(m),
                preview,
                truncated,
            };
        });
}

// ---- lorebooks --------------------------------------------------------------------------------------------------

export interface LorebookState {
    /** Every active book of the chat, excluded ones too (outlets and the manager use all of them). */
    books: LbBook[];
    /** The context block (excluded books left out) and what went into it. */
    block: string;
    active: ActiveEntry[];
    omitted: number;
}

export interface LorebookStateInput {
    userId: string;
    chatId: string;
    chat: ChatDTO;
    characters: CharacterDTO[];
    settings: EffectiveSettings;
    session: Session | null;
    /** Copilot history for the scan (the session's messages for generation or for the manager). */
    history: CopilotMessage[];
    pendingUserText: string | null;
    /** Roleplay messages already collected for the prompt; reused for the scan when they reach far enough. */
    collected?: { messages: RoleplayMessage[]; depth: number; picked: boolean };
    /** undefined: build one from the chat's scripts (when applyRegexToContext is on). */
    regex?: RegexRunner | null;
}

async function makeRegex(deps: Deps, userId: string, chatId: string, chat: ChatDTO, settings: EffectiveSettings): Promise<RegexRunner | null> {
    if (!settings.applyRegexToContext) return null;
    const scripts = await safe(
        deps,
        'regex_scripts.getActive',
        () => deps.spindle.regex_scripts.getActive({ target: 'prompt', chatId, characterId: chat.character_id || undefined, userId }),
        [] as RegexScriptDTO[],
    );
    return scripts.length ? createRegexRunner(scripts, (text) => resolveMacros(deps, userId, chatId, chat.character_id || undefined, text)) : null;
}

/** The roleplay messages the keyword scan reads: the picked ones, else the last `depth` messages, regex-cleaned. */
async function collectScanMessages(deps: Deps, input: LorebookStateInput, depth: number): Promise<RoleplayMessage[]> {
    const { userId, chatId, chat, settings, session, collected } = input;
    const requested = pickedIds(session);
    // `collected` was read with the same picks, so its `picked` already says whether they still exist.
    if (collected?.picked) return collected.messages;
    if (collected && collected.depth >= depth) return collected.messages.slice(-depth);
    const regex = input.regex !== undefined ? input.regex : await makeRegex(deps, userId, chatId, chat, settings);
    const raw = await fetchMessages(deps, chatId, requested ? undefined : depth);
    const picks = livePicks(requested, raw);
    return collectRoleplay(requested && !picks ? lastRows(raw, depth) : raw, picks, regex, hiddenTagsOf(settings));
}

/**
 * Active books and the lorebook context block, computed one way for generation, the payload inspector, the Lorebook
 * Manager and proposal validation (so "what is in context" is the same everywhere).
 */
export async function buildLorebookState(deps: Deps, input: LorebookStateInput): Promise<LorebookState> {
    const { settings } = input;
    const books = deps.lorebooks ? await deps.lorebooks.activeBooksFor(input.userId, input.chat, input.characters) : [];
    const excluded = new Set(Array.isArray(settings.lorebookExcludedBooks) ? settings.lorebookExcludedBooks : []);
    const used = books.filter((book) => !excluded.has(book.id));
    if (!used.length) return { books, block: '', active: [], omitted: 0 };

    let scanText = '';
    if (settings.lorebookAutoKeyword) {
        const configured = Math.floor(Number(settings.lorebookSTScanDepth));
        const depth = Math.max(1, Number.isFinite(configured) ? configured : 5);
        const roleplay = (await safe(deps, 'lorebook scan messages', () => collectScanMessages(deps, input, depth), [] as RoleplayMessage[])).filter(
            (m) => !m.hidden || settings.includeHiddenMessages,
        );
        const copilot: CopilotMessage[] = input.history.filter((m) => !m.pending);
        if (input.pendingUserText) copilot.push({ id: 'pending', role: 'user', content: input.pendingUserText, timestamp: 0 });
        scanText = buildScanText(roleplay, copilot, Number(settings.lorebookCopilotScanDepth));
    }

    const { block, active, omitted } = buildLorebookContext(used, settings, scanText);
    return { books, block, active, omitted };
}

/** Expand `{{outlet::name}}` in every text of the outgoing messages (spec 3.2.5). */
function expandOutletsInMessages(messages: LlmMessage[], books: LbBook[]): LlmMessage[] {
    return messages.map((message) => {
        if (typeof message.content === 'string') return { ...message, content: expandOutlets(message.content, books) };
        return {
            ...message,
            content: message.content.map((part) => (part.type === 'text' ? { ...part, text: expandOutlets(part.text, books) } : part)),
        };
    });
}

export async function buildMessages(deps: Deps, input: GatherInput): Promise<LlmMessage[]> {
    const { userId, chatId, settings, session } = input;
    const chat = await readChat(deps, userId, chatId);

    const requested = pickedIds(session);
    const depth = Math.min(1000, Math.max(0, Math.floor(Number(settings.contextDepth) || 0)));
    const wantsMessages = requested !== null || depth > 0;

    const historyLimit = Math.max(1, Math.floor(settings.localHistoryLimit) || 50);
    const [raw, persona, scripts, systemPrompt, attachmentBodies] = await Promise.all([
        wantsMessages ? fetchMessages(deps, chatId, requested ? undefined : depth) : Promise.resolve([] as RawMessage[]),
        resolvePersona(deps, userId, chat),
        settings.applyRegexToContext && wantsMessages
            ? safe(
                  deps,
                  'regex_scripts.getActive',
                  () => deps.spindle.regex_scripts.getActive({ target: 'prompt', chatId, characterId: chat.character_id || undefined, userId }),
                  [] as RegexScriptDTO[],
              )
            : Promise.resolve([] as RegexScriptDTO[]),
        settings.includeSystemPrompt ? dryRunSystemPrompt(deps, userId, chatId) : Promise.resolve(''),
        // Only the messages that will be sent need their bodies (assembleMessages sends the last localHistoryLimit).
        loadAttachmentBodies(deps.spindle.userStorage, userId, chatId, input.history.slice(-historyLimit).filter((m) => !m.pending)),
    ]);

    const { isGroup, characterIds } = detectGroup(chat, raw);
    const characters = await loadCharacters(deps, userId, characterIds);

    const regex = scripts.length
        ? createRegexRunner(scripts, (text) => resolveMacros(deps, userId, chatId, chat.character_id || undefined, text))
        : null;
    const picks = livePicks(requested, raw);
    const roleplayMessages = await collectRoleplay(requested && !picks ? lastRows(raw, depth) : raw, picks, regex, hiddenTagsOf(settings));

    const lorebook = await safe(
        deps,
        'lorebook context',
        () =>
            buildLorebookState(deps, {
                userId,
                chatId,
                chat,
                characters,
                settings,
                session,
                history: input.history,
                pendingUserText: input.pendingUserText,
                collected: { messages: roleplayMessages, depth, picked: picks !== null },
                regex,
            }),
        null,
    );

    // What the model was shown (hidden rows are left out unless they are included): the chat-edit block lists these indices.
    const visibleIndices =
        settings.contextDepth > 0 || picks !== null
            ? roleplayMessages.filter((m) => !m.hidden || settings.includeHiddenMessages).map((m) => m.index)
            : [];

    // Visibility compares the chat's character_id exactly as memory.save and the reply apply bind it (D31).
    const memories = visibleMemories(input.memories ?? [], {
        characterId: chat.character_id || null,
        characterName: '',
        chatId,
        chatName: '',
        sessionId: session.id,
        sessionName: '',
    });

    const messages = assembleMessages({
        settings,
        userName: persona.name,
        personaText: settings.includeUserPersonality ? persona.description : '',
        characters: characters.map(toCharacterInfo),
        isGroup,
        roleplayMessages,
        picked: picks !== null,
        storySummary: settings.includeStorySummary ? extractSummary(chat.metadata) : '',
        roleplaySystemPrompt: settings.includeSystemPrompt ? systemPrompt : '',
        memoryBlock: buildMemoryContextBlock(memories, settings),
        lorebookBlock: lorebook?.block ?? '',
        moduleBlocks: [
            buildMemoryInstructions(memories, settings),
            buildLorebookInstructions(settings, lorebook?.active ?? []),
            buildCharEditInstructions(settings),
            buildChatEditInstructions(settings, visibleIndices, chat.name ?? ''),
            buildToolsInstructions(settings),
        ],
        history: input.history,
        attachmentBodies,
        pendingUserText: input.pendingUserText,
    });
    return lorebook?.books.length ? expandOutletsInMessages(messages, lorebook.books) : messages;
}
