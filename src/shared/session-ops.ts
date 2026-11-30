// Pure operations on a Bucket (all sessions of one roleplay chat). Port of ST-Copilot src/session.js:414-512
// (MIT, Copyright (c) 2026 Quaren). Every function returns a NEW bucket/session; inputs are never mutated.
import { ATTACHMENT_ID_RE } from './attachments';
import type { Attachment, Bucket, CopilotMessage, CopilotRole, Session, Swipe, ToolCallRecord } from './types';

export const MAX_SESSION_MESSAGES = 400;

/** `${prefix}_${Date.now()}_${5 random base36 chars}` */
export function genId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function emptyBucket(chatId: string): Bucket {
    return { version: 1, chatId, activeSessionId: null, sessions: [], updatedAt: Date.now() };
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeHistoryLines(raw: unknown): string[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const lines = raw.filter((line): line is string => typeof line === 'string');
    return lines.length ? lines : undefined;
}

const TOOL_STATUSES: readonly string[] = ['running', 'done', 'error', 'skipped'];

function normalizeToolCalls(raw: unknown): ToolCallRecord[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const calls: ToolCallRecord[] = [];
    // A malformed record is kept as a 'skipped' placeholder: records line up with fences by position (D37).
    raw.forEach((item, i) => {
        const obj = isObject(item) ? item : {};
        const status = TOOL_STATUSES.includes(obj.status as string) ? (obj.status as ToolCallRecord['status']) : 'skipped';
        const call: ToolCallRecord = {
            id: typeof obj.id === 'string' ? obj.id : `tc_restored_${i}`,
            name: typeof obj.name === 'string' ? obj.name : String(obj.name ?? 'unknown'),
            input: isObject(obj.input) ? structuredClone(obj.input) : {},
            status,
        };
        if (typeof obj.result === 'string' && status !== 'skipped') call.result = obj.result;
        calls.push(call);
    });
    return calls.length ? calls : undefined;
}

/** Attachment metadata with a valid id and kind (bodies live in storage, D46); anything else is dropped. */
export function normalizeAttachments(raw: unknown): Attachment[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out: Attachment[] = [];
    for (const item of raw) {
        if (!isObject(item) || typeof item.id !== 'string' || !ATTACHMENT_ID_RE.test(item.id)) continue;
        if (item.kind !== 'image' && item.kind !== 'text') continue;
        out.push({
            id: item.id,
            name: typeof item.name === 'string' && item.name ? item.name : 'file',
            mime: typeof item.mime === 'string' ? item.mime : '',
            size: typeof item.size === 'number' && Number.isFinite(item.size) ? item.size : 0,
            kind: item.kind,
        });
    }
    return out.length ? out : undefined;
}

function normalizeSwipe(raw: unknown): Swipe | null {
    if (typeof raw === 'string') return { content: raw };
    if (!isObject(raw) || typeof raw.content !== 'string') return null;
    const swipe: Swipe = { content: raw.content };
    if (typeof raw.reasoning === 'string') swipe.reasoning = raw.reasoning;
    const historyLines = normalizeHistoryLines(raw.historyLines);
    if (historyLines) swipe.historyLines = historyLines;
    const toolCalls = normalizeToolCalls(raw.toolCalls);
    if (toolCalls) swipe.toolCalls = toolCalls;
    return swipe;
}

function normalizeMessage(raw: unknown): CopilotMessage | null {
    if (!isObject(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id) return null;
    if (raw.role !== 'user' && raw.role !== 'assistant' && raw.role !== 'system') return null;
    if (typeof raw.content !== 'string') return null;

    const message: CopilotMessage = {
        id: raw.id,
        role: raw.role,
        content: raw.content,
        timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now(),
    };
    if (typeof raw.reasoning === 'string') message.reasoning = raw.reasoning;
    const historyLines = normalizeHistoryLines(raw.historyLines);
    if (historyLines) message.historyLines = historyLines;
    const toolCalls = normalizeToolCalls(raw.toolCalls);
    if (toolCalls) message.toolCalls = toolCalls;
    if (typeof raw.error === 'string') message.error = raw.error;
    if (typeof raw.starred === 'boolean') message.starred = raw.starred;
    if (typeof raw.pending === 'boolean') message.pending = raw.pending;
    const attachments = normalizeAttachments(raw.attachments);
    if (attachments) message.attachments = attachments;
    if (isObject(raw.usage) && typeof raw.usage.input === 'number' && typeof raw.usage.output === 'number') {
        message.usage = { input: raw.usage.input, output: raw.usage.output, estimated: raw.usage.estimated === true };
    }
    if (Array.isArray(raw.swipes)) {
        const swipes = raw.swipes.map(normalizeSwipe).filter((s): s is Swipe => s !== null);
        if (swipes.length) {
            message.swipes = swipes;
            const index = typeof raw.swipeIndex === 'number' ? raw.swipeIndex : 0;
            message.swipeIndex = Math.min(swipes.length - 1, Math.max(0, Math.floor(index)));
        }
    }
    return message;
}

function normalizeSession(raw: unknown): Session | null {
    if (!isObject(raw)) return null;
    if (typeof raw.id !== 'string' || !raw.id) return null;
    if (!Array.isArray(raw.messages)) return null;

    const session: Session = {
        id: raw.id,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Session',
        created: typeof raw.created === 'number' ? raw.created : Date.now(),
        messages: raw.messages.map(normalizeMessage).filter((m): m is CopilotMessage => m !== null),
        isTemporary: raw.isTemporary === true,
        overrides: isObject(raw.overrides) ? structuredClone(raw.overrides) : {},
    };
    // The old pickedChatIndices is dropped: no UI ever wrote it (D44).
    if (Array.isArray(raw.pickedMessageIds)) {
        session.pickedMessageIds = raw.pickedMessageIds.filter((id): id is string => typeof id === 'string' && id.length > 0);
    }
    return session;
}

/** Validate/repair a stored bucket (unknown shape) for chatId; returns an empty bucket for garbage. */
export function normalizeBucket(raw: unknown, chatId: string): Bucket {
    if (!isObject(raw)) return emptyBucket(chatId);

    const sessions = Array.isArray(raw.sessions)
        ? raw.sessions.map(normalizeSession).filter((s): s is Session => s !== null)
        : [];
    const activeSessionId = typeof raw.activeSessionId === 'string' && sessions.some((s) => s.id === raw.activeSessionId)
        ? raw.activeSessionId
        : null;

    return {
        version: 1,
        chatId,
        activeSessionId,
        sessions,
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    };
}

function findSession(bucket: Bucket, sessionId: string): Session | undefined {
    return bucket.sessions.find((s) => s.id === sessionId);
}

function withSessions(bucket: Bucket, sessions: Session[], activeSessionId: string | null = bucket.activeSessionId): Bucket {
    return { ...bucket, sessions, activeSessionId };
}

function updateSession(bucket: Bucket, sessionId: string, fn: (session: Session) => Session): Bucket {
    const index = bucket.sessions.findIndex((s) => s.id === sessionId);
    if (index === -1) return bucket;
    const sessions = bucket.sessions.slice();
    sessions[index] = fn(bucket.sessions[index]);
    return withSessions(bucket, sessions);
}

/**
 * New session made active. name defaults to `Session ${n}` (n = count + 1). When `dropActiveTemporary` is true and the
 * current active session is temporary, it is removed first (spec Part 1 §2.2 createSession).
 */
export function createSession(
    bucket: Bucket,
    opts?: { name?: string; isTemporary?: boolean; dropActiveTemporary?: boolean },
): { bucket: Bucket; session: Session } {
    const session: Session = {
        id: genId('sess'),
        name: opts?.name || `Session ${bucket.sessions.length + 1}`,
        created: Date.now(),
        messages: [],
        isTemporary: opts?.isTemporary === true,
        overrides: {},
    };

    let sessions = bucket.sessions;
    if (opts?.dropActiveTemporary) {
        const active = bucket.activeSessionId ? findSession(bucket, bucket.activeSessionId) : undefined;
        if (active?.isTemporary) sessions = sessions.filter((s) => s.id !== active.id);
    }

    const next = withSessions(bucket, [...sessions, session], session.id);
    return { bucket: next, session };
}

/** Active session; when none exists and autoCreate, creates a permanent `Session N` (no temp drop). */
export function getActiveSession(bucket: Bucket, autoCreate: true): { bucket: Bucket; session: Session };
export function getActiveSession(bucket: Bucket, autoCreate: false): { bucket: Bucket; session: Session | null };
export function getActiveSession(bucket: Bucket, autoCreate: boolean): { bucket: Bucket; session: Session | null } {
    const active = bucket.activeSessionId ? findSession(bucket, bucket.activeSessionId) : undefined;
    if (active) return { bucket, session: active };
    if (!autoCreate) return { bucket, session: null };
    return createSession(bucket);
}

/** Unknown id: unchanged. If the previous active session is temporary and differs, it is deleted. */
export function setActiveSession(bucket: Bucket, sessionId: string): Bucket {
    if (!findSession(bucket, sessionId)) return bucket;
    const previous = bucket.activeSessionId ? findSession(bucket, bucket.activeSessionId) : undefined;
    if (previous?.isTemporary && previous.id !== sessionId) {
        return withSessions(bucket, bucket.sessions.filter((s) => s.id !== previous.id), sessionId);
    }
    return withSessions(bucket, bucket.sessions, sessionId);
}

/** Remove the active session; the last remaining session becomes active (or null). */
export function deleteActiveSession(bucket: Bucket): Bucket {
    const sessions = bucket.sessions.filter((s) => s.id !== bucket.activeSessionId);
    return withSessions(bucket, sessions, sessions.length ? sessions[sessions.length - 1].id : null);
}

export function renameSession(bucket: Bucket, sessionId: string, name: string): Bucket {
    return updateSession(bucket, sessionId, (s) => ({ ...s, name }));
}

export function setTemporary(bucket: Bucket, sessionId: string, isTemporary: boolean): Bucket {
    return updateSession(bucket, sessionId, (s) => ({ ...s, isTemporary }));
}

export function setOverride(bucket: Bucket, sessionId: string, key: string, value: unknown): Bucket {
    return updateSession(bucket, sessionId, (s) => {
        const overrides = { ...s.overrides };
        if (value === undefined || value === null) delete overrides[key];
        else overrides[key] = value;
        return { ...s, overrides };
    });
}

export function clearOverrides(bucket: Bucket, sessionId: string): Bucket {
    return updateSession(bucket, sessionId, (s) => ({ ...s, overrides: {} }));
}

/** Replace one session (by id) inside the bucket. */
export function replaceSession(bucket: Bucket, session: Session): Bucket {
    const index = bucket.sessions.findIndex((s) => s.id === session.id);
    if (index === -1) return bucket;
    const sessions = bucket.sessions.slice();
    sessions[index] = session;
    return withSessions(bucket, sessions);
}

function capMessages(messages: CopilotMessage[]): CopilotMessage[] {
    return messages.length > MAX_SESSION_MESSAGES ? messages.slice(-MAX_SESSION_MESSAGES) : messages;
}

function makeMessage(role: CopilotRole, content: string, extra?: Partial<CopilotMessage>): CopilotMessage {
    return { id: genId('msg'), role, content, timestamp: Date.now(), ...extra };
}

/** Append a message, keeping only the last MAX_SESSION_MESSAGES. */
export function addMessage(
    session: Session,
    role: CopilotRole,
    content: string,
    extra?: Partial<CopilotMessage>,
): { session: Session; message: CopilotMessage } {
    const message = makeMessage(role, content, extra);
    return { session: { ...session, messages: capMessages([...session.messages, message]) }, message };
}

/** Insert after afterId (append when not found), keeping the cap. */
export function insertMessageAfter(
    session: Session,
    afterId: string,
    role: CopilotRole,
    content: string,
    extra?: Partial<CopilotMessage>,
): { session: Session; message: CopilotMessage } {
    const message = makeMessage(role, content, extra);
    const messages = session.messages.slice();
    const index = afterId ? messages.findIndex((m) => m.id === afterId) : -1;
    if (index === -1) messages.push(message);
    else messages.splice(index + 1, 0, message);
    return { session: { ...session, messages: capMessages(messages) }, message };
}

function updateMessageAt(session: Session, messageId: string, fn: (m: CopilotMessage) => CopilotMessage): Session {
    const index = session.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return session;
    const messages = session.messages.slice();
    messages[index] = fn(session.messages[index]);
    return { ...session, messages };
}

/** Shallow-merge a patch into one message. Keeps swipes[swipeIndex] in sync when content/reasoning change. */
export function updateMessage(session: Session, messageId: string, patch: Partial<CopilotMessage>): Session {
    return updateMessageAt(session, messageId, (message) => {
        const next = { ...message, ...patch };
        if (message.swipes?.length) {
            const swipes = message.swipes.slice();
            const index = Math.min(swipes.length - 1, Math.max(0, message.swipeIndex ?? 0));
            const swipe: Swipe = { ...swipes[index] };
            if ('content' in patch && typeof patch.content === 'string') swipe.content = patch.content;
            if ('reasoning' in patch) {
                if (typeof patch.reasoning === 'string') swipe.reasoning = patch.reasoning;
                else delete swipe.reasoning;
            }
            if ('historyLines' in patch) {
                if (Array.isArray(patch.historyLines) && patch.historyLines.length) swipe.historyLines = patch.historyLines.slice();
                else delete swipe.historyLines;
            }
            if ('toolCalls' in patch) {
                if (Array.isArray(patch.toolCalls) && patch.toolCalls.length) swipe.toolCalls = patch.toolCalls.slice();
                else delete swipe.toolCalls;
            }
            swipes[index] = swipe;
            next.swipes = swipes;
            next.swipeIndex = index;
        }
        return next;
    });
}

/** Write content and history lines into a swipe that is not the shown one (use updateMessage for the shown one). */
export function updateSwipe(session: Session, messageId: string, swipeIndex: number, patch: { content: string; historyLines?: string[] }): Session {
    return updateMessageAt(session, messageId, (message) => {
        if (!message.swipes?.[swipeIndex]) return message;
        const swipes = message.swipes.slice();
        const swipe: Swipe = { ...swipes[swipeIndex], content: patch.content };
        if (patch.historyLines?.length) swipe.historyLines = patch.historyLines.slice();
        swipes[swipeIndex] = swipe;
        return { ...message, swipes };
    });
}

export function deleteMessage(session: Session, messageId: string): Session {
    const index = session.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return session;
    const messages = session.messages.slice();
    messages.splice(index, 1);
    return { ...session, messages };
}

/** Remove everything after messageId (keep it). */
export function truncateAfter(session: Session, messageId: string): Session {
    const index = session.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return session;
    return { ...session, messages: session.messages.slice(0, index + 1) };
}

/** Remove messageId and everything after it. */
export function truncateFrom(session: Session, messageId: string): Session {
    const index = session.messages.findIndex((m) => m.id === messageId);
    if (index === -1) return session;
    return { ...session, messages: session.messages.slice(0, index) };
}

/** Add a swipe to an assistant message and select it (creates swipes[0] from the current content first). */
export function addSwipe(session: Session, messageId: string, content: string, reasoning?: string, toolCalls?: ToolCallRecord[]): Session {
    return updateMessageAt(session, messageId, (message) => {
        const swipes: Swipe[] = message.swipes?.length
            ? message.swipes.map((s) => ({ ...s }))
            : [
                  {
                      content: message.content,
                      ...(typeof message.reasoning === 'string' ? { reasoning: message.reasoning } : {}),
                      ...(message.historyLines?.length ? { historyLines: message.historyLines.slice() } : {}),
                      ...(message.toolCalls?.length ? { toolCalls: message.toolCalls.slice() } : {}),
                  },
              ];
        const swipe: Swipe = reasoning === undefined ? { content } : { content, reasoning };
        if (toolCalls?.length) swipe.toolCalls = toolCalls.slice();
        swipes.push(swipe);
        const swipeIndex = swipes.length - 1;
        const next: CopilotMessage = { ...message, swipes, swipeIndex, content };
        if (reasoning === undefined) delete next.reasoning;
        else next.reasoning = reasoning;
        delete next.historyLines; // they now live on the swipes
        // The message mirrors the shown swipe's tool calls.
        if (swipe.toolCalls) next.toolCalls = swipe.toolCalls;
        else delete next.toolCalls;
        return next;
    });
}

/** Select swipe `index` (clamped); content/reasoning follow it. */
export function selectSwipe(session: Session, messageId: string, index: number): Session {
    return updateMessageAt(session, messageId, (message) => {
        if (!message.swipes?.length) return message;
        const swipeIndex = Math.min(message.swipes.length - 1, Math.max(0, Math.floor(index)));
        const swipe = message.swipes[swipeIndex];
        const next: CopilotMessage = { ...message, swipes: message.swipes.slice(), swipeIndex, content: swipe.content };
        if (typeof swipe.reasoning === 'string') next.reasoning = swipe.reasoning;
        else delete next.reasoning;
        if (swipe.historyLines?.length) next.historyLines = swipe.historyLines;
        else delete next.historyLines;
        if (swipe.toolCalls?.length) next.toolCalls = swipe.toolCalls;
        else delete next.toolCalls;
        return next;
    });
}

/** Session export file (spec Part 1 §2.2 Export), without secrets. */
export interface SessionExport {
    version: 1;
    exported: string; // ISO
    charName: string;
    session: Session;
}

export function exportSession(session: Session, charName: string): SessionExport {
    return {
        version: 1,
        exported: new Date().toISOString(),
        charName,
        session: structuredClone(session),
    };
}

/** Validate an imported file; returns a copy with a fresh id, name '<name> (imported)', isTemporary false. Throws 'Invalid session file.' */
export function importSession(data: unknown): Session {
    const raw = isObject(data) ? data.session : undefined;
    if (
        !isObject(raw) ||
        typeof raw.id !== 'string' ||
        !raw.id ||
        !Array.isArray(raw.messages)
    ) {
        throw new Error('Invalid session file.');
    }
    const session = normalizeSession(raw);
    if (!session) throw new Error('Invalid session file.');
    const name = typeof raw.name === 'string' ? raw.name : '';
    return {
        ...session,
        id: genId('sess'),
        name: `${name || 'Imported'} (imported)`,
        isTemporary: false,
        overrides: session.overrides ?? {},
    };
}
