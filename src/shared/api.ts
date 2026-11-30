// RPC contract between frontend and backend. Every method is called with rpc.call(method, params) and answered by a
// backend handler of the same name. Generation methods stream GenerationChunk values through the chunk channel
// (handler ctx.emit / call option onChunk) before resolving; aborting the call (AbortSignal) stops generation.
import type { CopilotSettings } from './settings';
import type { SessionExport } from './session-ops';
import type { Bucket, CopilotMessage, LlmMessage } from './types';

export interface ChatInfo {
    chatId: string;
    chatName: string;
    characterId: string | null;
    characterName: string;
    isGroup: boolean;
    /** Number of roleplay messages (max for the context-depth slider). */
    messageCount: number;
}

export type GenerationChunk =
    /** Sent once before any token: the bucket with the user message (if any) and the pending assistant message. */
    | { type: 'start'; bucket: Bucket; messageId: string }
    | { type: 'token'; text: string }
    | { type: 'reasoning'; text: string };

export interface GenerationResult {
    /** Final bucket (assistant message no longer pending; error set on failure/abort with partial content kept). */
    bucket: Bucket;
    messageId: string;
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
    'session.setPicked': { params: { chatId: string; sessionId: string; indices: number[] }; result: Bucket };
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

    /** Add a user message with `text` and generate the reply. */
    'generate.send': { params: { chatId: string; sessionId: string; text: string }; result: GenerationResult };
    /**
     * Regenerate. On an assistant message: generate a new swipe for it (history = messages before it).
     * On a user message: drop everything after it and generate a new reply. With no messageId: the last assistant
     * message (toolbar "Msg Regen").
     */
    'generate.regenerate': { params: { chatId: string; sessionId: string; messageId?: string }; result: GenerationResult };
    /** Continue an assistant message (default: the last one) with CONTINUE_PROMPT, appending to it. */
    'generate.continue': { params: { chatId: string; sessionId: string; messageId?: string }; result: GenerationResult };
    /** What would be sent for `draft` right now (payload inspector). */
    'generate.preview': {
        params: { chatId: string; sessionId: string; draft: string };
        result: { messages: LlmMessage[]; text: string; tokens: number };
    };
}

export type ApiMethod = keyof Api;
export type ApiParams<M extends ApiMethod> = Api[M]['params'];
export type ApiResult<M extends ApiMethod> = Api[M]['result'];

/** Backend → frontend broadcast events (rpc.onEvent). */
export interface ApiEvents {
    /** Another frontend (tab) changed this chat's bucket. */
    'bucket.changed': { chatId: string; bucket: Bucket };
    'settings.changed': { settings: CopilotSettings };
}
