// Core data shapes shared by backend and frontend. See docs/port-plan.md and docs/st-copilot-spec.md Part 1 §2.2.
import type { CharField } from './settings';

export type CopilotRole = 'user' | 'assistant' | 'system';

export interface Swipe {
    content: string;
    reasoning?: string;
    /** Proposal outcomes recorded under this reply (spec 3.5.5), sent back to the model as a system notification. */
    historyLines?: string[];
    /** Tool calls run for this reply, in the order of the content's tool_call fences (docs/phase4-design.md, D36/D37). */
    toolCalls?: ToolCallRecord[];
}

export interface Usage {
    input: number;
    output: number;
    /** true when counted by our estimator because the provider sent no usage. */
    estimated: boolean;
}

export interface CopilotMessage {
    id: string; // 'msg_<ts>_<rand5>'
    role: CopilotRole;
    content: string;
    timestamp: number; // ms
    reasoning?: string;
    /** Alternative replies for an assistant message; `content`/`reasoning` mirror swipes[swipeIndex]. */
    swipes?: Swipe[];
    swipeIndex?: number;
    usage?: Usage;
    /** Set when generation failed; content may be partial. */
    error?: string;
    starred?: boolean;
    /** true while the reply is still streaming (never persisted as true after a finished request). */
    pending?: boolean;
    /** Proposal outcomes for a message without swipes (otherwise they live on the active swipe). */
    historyLines?: string[];
    /** Tool calls for a message without swipes (otherwise they live on the active swipe). */
    toolCalls?: ToolCallRecord[];
    /** Files sent with a user message: metadata only, bodies in `attachments/<chatId>/<id>.txt` (phase 5, D46). */
    attachments?: Attachment[];
}

export type AttachmentKind = 'image' | 'text';

export interface Attachment {
    id: string; // 'att_<ts>_<rand5>'
    name: string;
    mime: string;
    /** Bytes of the stored body. */
    size: number;
    kind: AttachmentKind;
}

export interface Session {
    id: string; // 'sess_<ts>_<rand5>'
    name: string;
    created: number; // ms
    messages: CopilotMessage[];
    isTemporary: boolean;
    /** Per-session settings overrides, merged over the global settings (spec Part 1 §2.3). */
    overrides: Record<string, unknown>;
    /** Roleplay message ids hand-picked for context (phase 5, D44); empty = use contextDepth. */
    pickedMessageIds?: string[];
}

/** All Copilot sessions of one roleplay chat. Stored as userStorage `sessions/<chatId>.json`. */
export interface Bucket {
    version: 1;
    chatId: string;
    activeSessionId: string | null;
    sessions: Session[];
    updatedAt: number;
}

/** A message in the LLM request, as sent to spindle.generate (LlmMessageDTO-compatible). */
export interface LlmMessage {
    role: 'system' | 'user' | 'assistant';
    content: string | LlmContentPart[];
}

export type LlmContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** Card fields Copilot can show to the model (spec Part 2 §A.5). */
export interface CharacterInfo {
    id: string;
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    system_prompt: string;
    post_history_instructions: string;
    creator_notes: string;
    /** Lumiverse `extensions.depth_prompt.prompt` (ST "character's note"), '' if none. */
    depth_prompt: string;
    tags: string[];
    alternate_greetings: string[];
}

/** One roleplay chat message as Copilot sees it (already regex-cleaned by the backend). */
export interface RoleplayMessage {
    /** index_in_chat */
    index: number;
    role: 'user' | 'assistant' | 'system';
    name: string;
    content: string;
    hidden: boolean;
    /** Texts of all swipes; swipes[swipeId] === content before regex. */
    swipes: string[];
    swipeId: number;
}

// ---- Characters (phase 3, docs/phase3-design.md) ----

/** Everything Copilot may edit (D22). `user_persona` targets the chat's persona. */
export type CharEditField = CharField | 'user_persona';

/** Field values in the shape the parsers and the anchor matcher use: tags as "a, b", greetings as an array. */
export interface CharValues {
    name: string;
    tags: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    system_prompt: string;
    post_history_instructions: string;
    creator_notes: string;
    /** extensions.depth_prompt.prompt ('' if none). */
    depth_prompt: string;
    alternate_greetings: string[];
}

export interface CharEntity {
    id: string;
    name: string;
    avatarUrl: string | null;
    values: CharValues;
}

export interface PersonaEntity {
    id: string;
    name: string;
    avatarUrl: string | null;
    description: string;
}

// ---- Lorebooks (phase 2, docs/phase2-design.md) ----

export type BookSource = 'character' | 'persona' | 'chat' | 'global';

/** The world book entry fields Copilot reads (a subset of Lumiverse's WorldBookEntryDTO). */
export interface LbEntry {
    id: string;
    world_book_id: string;
    key: string[];
    keysecondary: string[];
    content: string;
    comment: string;
    position: number;
    order_value: number;
    selective: boolean;
    selective_logic: number;
    constant: boolean;
    disabled: boolean;
    case_sensitive: boolean;
    match_whole_words: boolean;
    use_regex: boolean;
    automation_id: string | null;
    group_name: string;
    extensions: Record<string, unknown>;
}

export interface LbBook {
    id: string;
    name: string;
    source: BookSource;
    entries: LbEntry[];
}

/** An entry that made it into the last lorebook context block (spec `lastActiveEntries`). */
export interface ActiveEntry {
    bookId: string;
    bookName: string;
    entryId: string;
    entryName: string;
    outlet: boolean;
}

// ── Phase 4: persistent memory and tools (docs/phase4-design.md) ─────────────────────────────────────────────────

export type MemoryScope = 'global' | 'character' | 'chat' | 'session';

export interface Memory {
    id: string; // 'mem_<ts>_<rand4>'
    key: string;
    value: string;
    scope: MemoryScope;
    createdAt: number;
    updatedAt?: number;
    /** Lumiverse character id of the chat it was made in; null when the chat had no character. */
    characterId: string | null;
    characterName: string;
    chatId: string | null;
    chatName: string;
    sessionId: string | null;
    sessionName: string;
    disabled: boolean;
}

/** Where a memory is read or written from. */
export interface MemoryContext {
    characterId: string | null;
    characterName: string;
    chatId: string | null;
    chatName: string;
    sessionId: string | null;
    sessionName: string;
}

/** One action of a memory-update block (spec C.6). */
export interface MemoryUpdate {
    action: string;
    scope?: string;
    key?: string;
    value?: string;
}

/** What a reply changed, for the toast. */
export interface AppliedMemory {
    action: 'add' | 'update' | 'delete';
    key: string;
    value: string;
}

export type ToolCallStatus = 'running' | 'done' | 'error' | 'skipped';

export interface ToolCallRecord {
    id: string; // 'tc_<ts>_<rand5>'
    name: string;
    input: Record<string, unknown>;
    status: ToolCallStatus;
    /** What the model was sent: the string result, or JSON.stringify(result, null, 2). Absent while running or skipped. */
    result?: string;
}

/** One roleplay message in the message picker (phase 5, D44). */
export interface PickerMessage {
    /** index_in_chat */
    index: number;
    id: string;
    role: 'user' | 'assistant' | 'system';
    name: string;
    hidden: boolean;
    /** Hidden blocks stripped; first N lines, '…', last M lines; each line at most 200 characters. */
    preview: string;
    truncated: boolean;
}

export type StatMetric = 'msg' | 'regen' | 'sess' | 'tokIn' | 'tokOut' | 'qp' | 'lb' | 'edit';
/** 'YYYYMMDD' -> 8 counts in STAT_METRICS order. */
export type StatDays = Record<string, number[]>;
/** Stats for the stats tab; `c` is null in a group chat (D45). */
export interface StatsView {
    g: StatDays;
    c: StatDays | null;
    ch: StatDays;
}

export interface CustomSound {
    id: string;
    name: string;
    size: number;
}

export interface DebugEntry {
    ts: number;
    type: string;
    data?: Record<string, unknown>;
}
