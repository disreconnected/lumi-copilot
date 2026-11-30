// Core data shapes shared by backend and frontend. See docs/port-plan.md and docs/st-copilot-spec.md Part 1 §2.2.

export type CopilotRole = 'user' | 'assistant' | 'system';

export interface Swipe {
    content: string;
    reasoning?: string;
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
    role: 'user' | 'assistant';
    name: string;
    content: string;
    hidden: boolean;
    /** Texts of all swipes; swipes[swipeId] === content before regex. */
    swipes: string[];
    swipeId: number;
}
