// The one write-back path of every proposal card (lorebook, character edits, character creation, chat edits): inside one
// queued bucket change, take the stored text of the swipe the card was shown on, let the caller rewrite it (strip its own
// block, append the rebuilt one) and add the history lines to that swipe (docs/phase3-design.md, "Backend").
import { replaceSession, updateMessage, updateSwipe } from '../shared/session-ops';
import type { Bucket, CopilotMessage, Session } from '../shared/types';
import type { Store } from './store';

export interface ProposalTarget {
    userId: string;
    chatId: string;
    sessionId: string;
    messageId: string;
    /** The swipe the card was shown on; the result is written there even if another swipe is shown by then. */
    swipeIndex?: number;
}

/** Throw before anything is written to Lumiverse when the session or the message is gone. */
export async function assertProposalTarget(store: Store, target: ProposalTarget): Promise<void> {
    const bucket = await store.read(target.userId, target.chatId);
    const session = bucket.sessions.find((s) => s.id === target.sessionId);
    if (!session) throw new Error('Session not found.');
    if (!session.messages.some((m) => m.id === target.messageId)) throw new Error('Message not found.');
}

/**
 * `rewrite` gets the stored content of the target swipe and returns the new content; `lines` are appended to that
 * swipe's history lines. A session or message deleted meanwhile leaves the bucket as it is.
 */
export async function writeBackProposal(
    store: Store,
    target: ProposalTarget,
    lines: string[],
    rewrite: (content: string) => string,
): Promise<Bucket> {
    const { bucket } = await store.mutateWith(target.userId, target.chatId, (b) => {
        const current = b.sessions.find((s) => s.id === target.sessionId);
        const message = current?.messages.find((m) => m.id === target.messageId);
        if (!current || !message) return { bucket: b, value: undefined };
        const count = message.swipes?.length ?? 0;
        const clamp = (i: number) => Math.min(count - 1, Math.max(0, i));
        const shown = count ? clamp(message.swipeIndex ?? 0) : -1;
        const index = count && typeof target.swipeIndex === 'number' ? clamp(target.swipeIndex) : shown;
        const source = index >= 0 ? message.swipes![index] : message;
        const content = rewrite(source.content);
        const historyLines = lines.length ? [...(source.historyLines ?? []), ...lines] : undefined;
        let next: Session;
        if (index === shown) {
            const patch: Partial<CopilotMessage> = { content };
            if (historyLines) patch.historyLines = historyLines;
            next = updateMessage(current, target.messageId, patch);
        } else {
            next = updateSwipe(current, target.messageId, index, { content, historyLines });
        }
        return { bucket: replaceSession(b, next), value: undefined };
    });
    return bucket;
}
