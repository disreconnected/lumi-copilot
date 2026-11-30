// RPC contract between frontend and backend. Every method is called with rpc.call(method, params) and answered by a
// backend handler of the same name. Generation methods stream GenerationChunk values through the chunk channel
// (handler ctx.emit / call option onChunk) before resolving; aborting the call (AbortSignal) stops generation.
import type { CopilotSettings } from './settings';
import type { SessionExport } from './session-ops';
import type { LbChange } from './lb-changes';
import type { CharChange, CharCreation } from './char-changes';
import type { ChatChange } from './chat-changes';
import type { ActiveEntry, AppliedMemory, Attachment, AttachmentKind, BookSource, Bucket, CharEditField, CharEntity, CopilotMessage, CustomSound, DebugEntry, LbEntry, LlmMessage, Memory, MemoryScope, PersonaEntity, PickerMessage, StatsView, ToolCallRecord } from './types';

export interface ChatInfo {
    chatId: string;
    chatName: string;
    characterId: string | null;
    characterName: string;
    isGroup: boolean;
    /** Number of roleplay messages (max for the context-depth slider). */
    messageCount: number;
}

export interface LbBookInfo {
    id: string;
    name: string;
    source: BookSource;
    entryCount: number;
}

/** Result of checking one proposed lorebook change against the real books (proposal card). */
export interface LbValidation {
    /** false: the card shows `error` and disables Apply for this change. */
    ok: boolean;
    /** 'Lorebook not found', 'Entry not found', 'ANCHOR not found: "<first 40>..."' */
    error?: string;
    bookId?: string;
    bookName?: string;
    entryId?: string;
    originalName?: string;
    originalKeys?: string[];
    originalContent?: string;
    /** add into a book name that no active book matches: the book will be created and bound (D20). */
    willCreateBook?: boolean;
}

export type LbEntryPatch = Partial<Pick<LbEntry, 'key' | 'keysecondary' | 'content' | 'comment' | 'constant' | 'disabled'>>;

/** One message a chat change targets, with its stored (raw) text (phase 3). */
export interface ChatTarget {
    index: number;
    id: string;
    role: 'user' | 'assistant' | 'system';
    name: string;
    hidden: boolean;
    content: string;
}

export interface ChatValidation {
    ok: boolean;
    error?: string;
    targets: ChatTarget[];
}

export type CharFieldValues = Partial<Record<CharEditField, string | string[]>>;

export type GenerationChunk =
    /** Sent once before any token: the bucket with the user message (if any) and the pending assistant message. */
    | { type: 'start'; bucket: Bucket; messageId: string }
    | { type: 'token'; text: string }
    | { type: 'reasoning'; text: string }
    /** A tool call started (status running) or ended; the frontend upserts it by id. Sent with streaming on or off. */
    | { type: 'tool'; call: ToolCallRecord }
    /** Before each follow-up model call (round 2..maxRounds + 1); a '

' token follows before that round's text. */
    | { type: 'round'; round: number; maxRounds: number }
    /** ask_user: the generation waits for generate.answer with this askId (or Stop). */
    | { type: 'ask'; askId: string; question: string; context?: string };

export interface GenerationResult {
    /** Final bucket (assistant message no longer pending; error set on failure/abort with partial content kept). */
    bucket: Bucket;
    messageId: string;
    /** Memory changes this reply applied (for the toast). */
    memory?: AppliedMemory[];
}

export interface Api {
    ping: { params: void; result: { version: string } };

    'settings.get': { params: void; result: CopilotSettings };
    /** Replace the global settings (normalized and saved); returns what was stored. */
    'settings.set': { params: { settings: CopilotSettings }; result: CopilotSettings };

    /** Info about a roleplay chat (character, group, message count). */
    'chat.info': { params: { chatId: string }; result: ChatInfo };

    /** Load (or create empty) the Copilot bucket of a chat. Ensures an active session exists. */
    'bucket.get': { params: { chatId: string }; result: Bucket };

    'session.create': { params: { chatId: string; name?: string; isTemporary?: boolean }; result: Bucket };
    'session.select': { params: { chatId: string; sessionId: string }; result: Bucket };
    'session.rename': { params: { chatId: string; sessionId: string; name: string }; result: Bucket };
    'session.delete': { params: { chatId: string; sessionId: string }; result: Bucket };
    'session.setTemporary': { params: { chatId: string; sessionId: string; isTemporary: boolean }; result: Bucket };
    /** value undefined/null deletes the override. */
    'session.setOverride': { params: { chatId: string; sessionId: string; key: string; value: unknown }; result: Bucket };
    'session.clearOverrides': { params: { chatId: string; sessionId: string }; result: Bucket };
    /** Roleplay message ids to use as context instead of contextDepth (empty: none). D44. */
    'session.setPicked': { params: { chatId: string; sessionId: string; ids: string[] }; result: Bucket };
    'session.export': { params: { chatId: string; sessionId: string }; result: SessionExport };
    /** Adds the imported session to the chat's bucket and makes it active. Rejects 'Invalid session file.' */
    'session.import': { params: { chatId: string; data: unknown }; result: Bucket };

    /** patch may set content (edit) or starred. */
    'message.update': {
        params: { chatId: string; sessionId: string; messageId: string; patch: Pick<Partial<CopilotMessage>, 'content' | 'starred'> };
        result: Bucket;
    };
    'message.delete': { params: { chatId: string; sessionId: string; messageId: string }; result: Bucket };
    'message.selectSwipe': { params: { chatId: string; sessionId: string; messageId: string; index: number }; result: Bucket };

    /** Add a user message with `text` (may be '' when `attachments` is non-empty) and generate the reply. */
    'generate.send': { params: { chatId: string; sessionId: string; text: string; attachments?: Attachment[] }; result: GenerationResult };
    /**
     * Regenerate. On an assistant message: generate a new swipe for it (history = messages before it).
     * On a user message: drop everything after it and generate a new reply. With no messageId: the last assistant
     * message (toolbar "Msg Regen").
     */
    'generate.regenerate': { params: { chatId: string; sessionId: string; messageId?: string }; result: GenerationResult };
    /** Continue an assistant message (default: the last one) with CONTINUE_PROMPT, appending to it. */
    'generate.continue': { params: { chatId: string; sessionId: string; messageId?: string }; result: GenerationResult };
    /** Answer a pending ask_user of the caller's own generation; ok false when nothing waits under that id. */
    'generate.answer': { params: { askId: string; answer: string }; result: { ok: boolean } };
    /** What would be sent for `draft` right now (payload inspector). */
    'generate.preview': {
        params: { chatId: string; sessionId: string; draft: string; pendingAttachments?: { name: string; kind: AttachmentKind; text?: string }[] };
        result: { messages: LlmMessage[]; text: string; tokens: number };
    };

    /** Active books for the chat, and the entries Copilot's own scan puts in context right now. */
    'lorebook.overview': {
        params: { chatId: string; sessionId: string };
        result: { books: LbBookInfo[]; active: ActiveEntry[]; omitted: number };
    };
    'lorebook.entries': { params: { bookId: string }; result: LbEntry[] };
    /** Create an entry when entryId is absent (comment defaults to 'New Entry'), otherwise update only `patch`. */
    'lorebook.saveEntry': { params: { bookId: string; entryId?: string; patch: LbEntryPatch }; result: LbEntry };
    'lorebook.deleteEntry': { params: { entryId: string }; result: { ok: true } };
    /** Resolve targets and dry-run patches for a proposal card (spec 3.5.1). One result per change. */
    'lorebook.validate': { params: { chatId: string; changes: LbChange[] }; result: LbValidation[] };
    /**
     * Resolve a proposal card: apply `apply` in order, record history lines for applied, rejected and dismissed
     * changes on the message's active swipe, and rewrite the message's lorebook block to hold `keep` plus the
     * applied changes that failed. `results` lines up with `apply`.
     */
    'lorebook.resolve': {
        /** `swipeIndex`: the swipe the card was shown on; the result is written there even if another swipe is shown by then. */
        params: { chatId: string; sessionId: string; messageId: string; swipeIndex?: number; apply: LbChange[]; reject: LbChange[]; dismiss: LbChange[]; keep: LbChange[] };
        /** `note`: an applied change worth a word, e.g. a new book that could not be linked to a character. */
        result: { bucket: Bucket; results: { ok: boolean; error?: string; note?: string }[] };
    };

    /** The chat's characters (group: every member) and persona, with raw field values. */
    'character.entities': {
        params: { chatId: string };
        result: { characters: CharEntity[]; persona: PersonaEntity | null; mainId: string | null; userName: string };
    };
    /** Write fields (Character Manager). The persona target accepts only user_persona. */
    'character.save': {
        params: { chatId: string; target: { kind: 'character'; id: string } | { kind: 'persona' }; values: CharFieldValues };
        result: { character?: CharEntity; persona?: PersonaEntity };
    };
    /**
     * One character's proposal card: apply in order, record history lines, and rewrite the stored character-changes
     * block (other characters' changes stay as stored; this character's become keep + failed). `results` lines up with `apply`.
     */
    'character.resolve': {
        params: {
            chatId: string;
            sessionId: string;
            messageId: string;
            swipeIndex?: number;
            characterId: string;
            apply: CharChange[];
            reject: CharChange[];
            dismiss: CharChange[];
            keep: CharChange[];
        };
        /** `character`: the character as it is after the apply (absent when it could not be read). */
        result: { bucket: Bucket; results: { ok: boolean; error?: string }[]; character?: CharEntity };
    };
    /** The creation card. 'create' makes the character and removes the block only when that succeeds (D30). */
    'character.create': {
        params: {
            chatId: string;
            sessionId: string;
            messageId: string;
            swipeIndex?: number;
            mode: 'create' | 'reject' | 'dismiss';
            data: CharCreation & { name: string };
        };
        result: { bucket: Bucket; characterId?: string };
    };
    'chatEdit.validate': { params: { chatId: string; changes: ChatChange[] }; result: ChatValidation[] };
    /** Apply in order, record history lines, rewrite the chat-changes block to keep + failed (shifted after an add, D26). */
    'chatEdit.resolve': {
        params: {
            chatId: string;
            sessionId: string;
            messageId: string;
            swipeIndex?: number;
            apply: ChatChange[];
            reject: ChatChange[];
            dismiss: ChatChange[];
            keep: ChatChange[];
        };
        result: { bucket: Bucket; results: { ok: boolean; error?: string; affected?: number }[] };
    };

    /** Every stored memory of the user, newest first. */
    'memory.list': { params: void; result: Memory[] };
    /**
     * Add (no id: bound to chatId/sessionId, their character and names) or edit. An edit keeps its bindings unless the
     * scope changes, which re-binds it to chatId/sessionId (D32). Key and value must be non-blank.
     */
    'memory.save': {
        params: { id?: string; key: string; value: string; scope: MemoryScope; chatId?: string; sessionId?: string };
        result: Memory;
    };
    'memory.setDisabled': { params: { id: string; disabled: boolean }; result: Memory };
    'memory.delete': { params: { id: string }; result: { ok: true } };
    'memory.clear': { params: void; result: { ok: true } };

    // ---- phase 5 (docs/phase5-design.md) ----

    /** Every roleplay message of the chat as a picker row (hidden blocks stripped, preview cut to the settings). */
    'chat.messages': { params: { chatId: string; sessionId: string }; result: { messages: PickerMessage[] } };

    /** data: a data URL (image) or the text (text). Rejects 'File too large.' or 'Unsupported file.' */
    'attachment.upload': { params: { chatId: string; name: string; mime: string; kind: AttachmentKind; data: string }; result: Attachment };
    /** The stored body (data URL or text). Rejects 'File not available.' */
    'attachment.get': { params: { chatId: string; id: string }; result: { data: string } };

    /** The user's IANA timezone, for stats day keys (sent on every hello). */
    'stats.setTimezone': { params: { timeZone: string }; result: { ok: true } };
    'stats.get': { params: { chatId: string }; result: StatsView };
    /** Only the quick-prompt count comes from the frontend. */
    'stats.record': { params: { chatId: string; metric: 'qp' }; result: { ok: true } };
    'stats.reset': { params: void; result: { ok: true } };

    'sounds.list': { params: void; result: CustomSound[] };
    'sounds.get': { params: { id: string }; result: { dataUrl: string } };
    /** Rejects 'File too large.' */
    'sounds.upload': { params: { name: string; dataUrl: string }; result: CustomSound };
    /** A completionSound pointing at it falls back to 'none'. */
    'sounds.delete': { params: { id: string }; result: { ok: true } };

    /** The backend's debug ring buffer (D52). */
    'debug.log': { params: void; result: { entries: DebugEntry[] } };
}

export type ApiMethod = keyof Api;
export type ApiParams<M extends ApiMethod> = Api[M]['params'];
export type ApiResult<M extends ApiMethod> = Api[M]['result'];

/** Backend → frontend broadcast events (rpc.onEvent). */
export interface ApiEvents {
    /** Another frontend (tab) changed this chat's bucket. */
    'bucket.changed': { chatId: string; bucket: Bucket };
    'settings.changed': { settings: CopilotSettings };
    /** A world book changed in Lumiverse (null = unknown which). */
    'lorebook.changed': { bookId: string | null };
    /** A character or persona changed in Lumiverse (null = unknown which). */
    'character.changed': { characterId: string | null };
    /** The user's memories changed (any write, from any frontend or a reply). */
    'memory.changed': { memories: Memory[] };
}
