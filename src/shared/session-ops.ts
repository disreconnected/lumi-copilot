// Pure operations on a Bucket (all sessions of one roleplay chat). Port of ST-Copilot src/session.js:414-512
// (MIT, Copyright (c) 2026 Quaren). Every function returns a NEW bucket/session; inputs are never mutated.
import type { Bucket, CopilotMessage, CopilotRole, Session } from './types';

export const MAX_SESSION_MESSAGES = 400;

/** `${prefix}_${Date.now()}_${5 random base36 chars}` */
export function genId(prefix: string): string {
    throw new Error('TODO(phase1-shared): genId');
}

export function emptyBucket(chatId: string): Bucket {
    throw new Error('TODO(phase1-shared): emptyBucket');
}

/** Validate/repair a stored bucket (unknown shape) for chatId; returns an empty bucket for garbage. */
export function normalizeBucket(raw: unknown, chatId: string): Bucket {
    throw new Error('TODO(phase1-shared): normalizeBucket');
}

/**
 * New session made active. name defaults to `Session ${n}` (n = count + 1). When `dropActiveTemporary` is true and the
 * current active session is temporary, it is removed first (spec Part 1 §2.2 createSession).
 */
export function createSession(
    bucket: Bucket,
    opts?: { name?: string; isTemporary?: boolean; dropActiveTemporary?: boolean },
): { bucket: Bucket; session: Session } {
    throw new Error('TODO(phase1-shared): createSession');
}

/** Active session; when none exists and autoCreate, creates a permanent `Session N` (no temp drop). */
export function getActiveSession(bucket: Bucket, autoCreate: true): { bucket: Bucket; session: Session };
export function getActiveSession(bucket: Bucket, autoCreate: false): { bucket: Bucket; session: Session | null };
export function getActiveSession(bucket: Bucket, autoCreate: boolean): { bucket: Bucket; session: Session | null } {
    throw new Error('TODO(phase1-shared): getActiveSession');
}

/** Unknown id: unchanged. If the previous active session is temporary and differs, it is deleted. */
export function setActiveSession(bucket: Bucket, sessionId: string): Bucket {
    throw new Error('TODO(phase1-shared): setActiveSession');
}

/** Remove the active session; the last remaining session becomes active (or null). */
export function deleteActiveSession(bucket: Bucket): Bucket {
    throw new Error('TODO(phase1-shared): deleteActiveSession');
}

export function renameSession(bucket: Bucket, sessionId: string, name: string): Bucket {
    throw new Error('TODO(phase1-shared): renameSession');
}

export function setTemporary(bucket: Bucket, sessionId: string, isTemporary: boolean): Bucket {
    throw new Error('TODO(phase1-shared): setTemporary');
}

export function setOverride(bucket: Bucket, sessionId: string, key: string, value: unknown): Bucket {
    throw new Error('TODO(phase1-shared): setOverride (undefined/null deletes the key)');
}

export function clearOverrides(bucket: Bucket, sessionId: string): Bucket {
    throw new Error('TODO(phase1-shared): clearOverrides');
}

/** Replace one session (by id) inside the bucket. */
export function replaceSession(bucket: Bucket, session: Session): Bucket {
    throw new Error('TODO(phase1-shared): replaceSession');
}

/** Append a message, keeping only the last MAX_SESSION_MESSAGES. */
export function addMessage(
    session: Session,
    role: CopilotRole,
    content: string,
    extra?: Partial<CopilotMessage>,
): { session: Session; message: CopilotMessage } {
    throw new Error('TODO(phase1-shared): addMessage');
}

/** Insert after afterId (append when not found), keeping the cap. */
export function insertMessageAfter(
    session: Session,
    afterId: string,
    role: CopilotRole,
    content: string,
    extra?: Partial<CopilotMessage>,
): { session: Session; message: CopilotMessage } {
    throw new Error('TODO(phase1-shared): insertMessageAfter');
}

/** Shallow-merge a patch into one message. Keeps swipes[swipeIndex] in sync when content/reasoning change. */
export function updateMessage(session: Session, messageId: string, patch: Partial<CopilotMessage>): Session {
    throw new Error('TODO(phase1-shared): updateMessage');
}

export function deleteMessage(session: Session, messageId: string): Session {
    throw new Error('TODO(phase1-shared): deleteMessage');
}

/** Remove everything after messageId (keep it). */
export function truncateAfter(session: Session, messageId: string): Session {
    throw new Error('TODO(phase1-shared): truncateAfter');
}

/** Remove messageId and everything after it. */
export function truncateFrom(session: Session, messageId: string): Session {
    throw new Error('TODO(phase1-shared): truncateFrom');
}

/** Add a swipe to an assistant message and select it (creates swipes[0] from the current content first). */
export function addSwipe(session: Session, messageId: string, content: string, reasoning?: string): Session {
    throw new Error('TODO(phase1-shared): addSwipe');
}

/** Select swipe `index` (clamped); content/reasoning follow it. */
export function selectSwipe(session: Session, messageId: string, index: number): Session {
    throw new Error('TODO(phase1-shared): selectSwipe');
}

/** Session export file (spec Part 1 §2.2 Export), without secrets. */
export interface SessionExport {
    version: 1;
    exported: string; // ISO
    charName: string;
    session: Session;
}

export function exportSession(session: Session, charName: string): SessionExport {
    throw new Error('TODO(phase1-shared): exportSession');
}

/** Validate an imported file; returns a copy with a fresh id, name '<name> (imported)', isTemporary false. Throws 'Invalid session file.' */
export function importSession(data: unknown): Session {
    throw new Error('TODO(phase1-shared): importSession');
}
