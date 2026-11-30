// Core data shapes shared by backend and frontend. See docs/port-plan.md and docs/st-copilot-spec.md Part 1 §2.2.
import type { CharField } from './settings';

export type CopilotRole = 'user' | 'assistant' | 'system';

export interface Swipe {
    content: string;
    reasoning?: string;
    /** Proposal outcomes recorded under this reply (spec 3.5.5), sent back to the model as a system notification. */
    historyLines?: string[];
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
}

export interface Session {
    id: string; // 'sess_<ts>_<rand5>'
    name: string;
    created: number; // ms
    messages: CopilotMessage[];
    isTemporary: boolean;
    /** Per-session settings overrides, merged over the global settings (spec Part 1 §2.3). */
    overrides: Record<string, unknown>;
    /** Roleplay message indices (index_in_chat) hand-picked for context (phase 5); empty = use contextDepth. */
    pickedChatIndices?: number[];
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
