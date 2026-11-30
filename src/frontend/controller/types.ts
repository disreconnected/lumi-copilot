import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import type { ChatInfo } from '../../shared/api';
import type { CopilotSettings } from '../../shared/settings';
import type { AttachmentKind, Bucket, Memory, Session, ToolCallRecord } from '../../shared/types';
import type { TypedApi } from '../api';
import type { PendingAttachment } from '../lib/attachments';
import type { RpcClient } from '../rpc-client';
import type { Store } from './store';

export interface ConnectionOption {
    id: string;
    name: string;
    model?: string;
}

/** An ask_user question the generation is waiting on. */
export interface AskState {
    askId: string;
    question: string;
    context?: string;
}

/**
 * Live text of the reply being generated; layered over the message in the bucket until the call resolves.
 * The tool fields stay absent until their chunk arrives.
 */
export interface StreamState {
    messageId: string;
    content: string;
    reasoning: string;
    /** Every tool call record of the reply so far (a continuation starts with the stored ones). */
    toolCalls?: ToolCallRecord[];
    /** The follow-up model call in progress (`Round n/m…`). */
    round?: { round: number; maxRounds: number };
    ask?: AskState;
}

export type GenerationKind = 'send' | 'regenerate' | 'continue';

export interface ToastState {
    id: number;
    text: string;
    /** 'error' (default, red) or 'success' (green). */
    tone: 'error' | 'success';
}

/** An in-window dialog asking for a name (and optionally a checkbox). Resolved through DialogRequest.resolve. */
export interface DialogRequest {
    title: string;
    label: string;
    initial: string;
    okLabel: string;
    checkbox?: { label: string; initial: boolean };
}

export interface DialogResult {
    value: string;
    checked: boolean;
}

/** The attachment shown in the lightbox; `data` is null while a sent file is being fetched. */
export interface LightboxState {
    kind: AttachmentKind;
    name: string;
    data: string | null;
    error?: string;
}

export interface AppState {
    /** 'loading' until the backend answered and settings are loaded. */
    phase: 'loading' | 'ready' | 'error';
    error: string | null;
    toast: ToastState | null;
    settings: CopilotSettings;
    chatId: string | null;
    characterId: string | null;
    chat: ChatInfo | null;
    chatLoading: boolean;
    bucket: Bucket | null;
    busy: GenerationKind | null;
    stream: StreamState | null;
    visible: boolean;
    ghost: boolean;
    settingsOpen: boolean;
    dialog: DialogRequest | null;
    connections: ConnectionOption[];
    isMobile: boolean;
    /** Every stored memory of the user (all scopes), newest first as the backend lists them. */
    memories: Memory[];
    /** Files picked in the composer and not sent yet (D46). */
    pendingAttachments: PendingAttachment[];
    /** true while the pending files are being uploaded for a send. */
    uploading: boolean;
    lightbox: LightboxState | null;
}

/** Everything the action modules share. */
export interface Env {
    store: Store<AppState>;
    api: TypedApi;
    rpc: RpcClient;
    ctx: SpindleFrontendContext;
    toast(text: string, tone?: ToastState['tone'], durationMs?: number): void;
    confirm(options: { title: string; message: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean }): Promise<boolean>;
    activeSession(): Session | null;
    /** chatId + sessionId of the active session, or null when there is no chat or no session. */
    target(): { chatId: string; sessionId: string } | null;
    /** Apply a bucket returned by the backend if it still belongs to the current chat. */
    applyBucket(chatId: string, bucket: Bucket): void;
}
