// `chatEdit.validate` and `chatEdit.resolve` (src/shared/api.ts). Validation follows spec §4.6.6 and apply §4.6.4, with
// the exact index_in_chat addressing and the other changes of docs/phase3-design.md (D24, D26-D29).
import type { ApiMethod, ApiParams, ApiResult, ChatTarget, ChatValidation } from '../shared/api';
import { applySearchReplaceToField } from '../shared/anchor';
import {
    chatChangeResult,
    formatChatHistoryLine,
    parseRegex,
    reconstructChatChangesBlock,
    resolveTargets,
    shiftAfterInsert,
    stripChatChangesBlock,
    type ChatChange,
} from '../shared/chat-changes';
import { fetchMessages, isHidden, readChat, type Deps, type RawMessage } from './gather';
import { assertProposalTarget, writeBackProposal } from './proposals';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';

type ChatEditMethod = 'chatEdit.validate' | 'chatEdit.resolve';
export type ChatEditHandlers = { [M in ChatEditMethod & ApiMethod]: (params: ApiParams<M>, ctx: HandlerContext) => Promise<ApiResult<M>> };

/** Lumiverse caps `chat.setMessagesHidden` at this many ids per call. */
const HIDE_CHUNK = 500;

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function requireString(value: unknown, name: string): string {
    if (typeof value !== 'string' || !value) throw new Error(`Invalid request: ${name} is required.`);
    return value;
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** The chat as the edits see it: rows by index_in_chat (gaps are normal), kept in step with the writes of one apply. */
class ChatRows {
    private rows: ChatTarget[];

    constructor(raw: RawMessage[]) {
        this.rows = raw
            .map(
                (m): ChatTarget => ({
                    index: m.index_in_chat,
                    id: m.id,
                    role: m.role === 'system' || m.role === 'user' || m.role === 'assistant' ? m.role : m.is_user ? 'user' : 'assistant',
                    name: m.name ?? '',
                    hidden: isHidden(m),
                    content: typeof m.content === 'string' ? m.content : '',
                }),
            )
            .sort((a, b) => a.index - b.index);
    }

    indices(): number[] {
        return this.rows.map((r) => r.index);
    }

    at(index: number): ChatTarget | undefined {
        return this.rows.find((r) => r.index === index);
    }

    /** The first row at or after `index`: what an `add` inserts before (none: append). */
    firstFrom(index: number): ChatTarget | undefined {
        return this.rows.find((r) => r.index >= index);
    }

    /** Lumiverse renumbers every row at or after an insert point by +1; deletes leave gaps. */
    insert(row: ChatTarget): void {
        for (const r of this.rows) if (r.index >= row.index) r.index += 1;
        this.rows.push(row);
        this.rows.sort((a, b) => a.index - b.index);
    }

    remove(id: string): void {
        this.rows = this.rows.filter((r) => r.id !== id);
    }

    nextIndex(): number {
        return this.rows.length ? this.rows[this.rows.length - 1].index + 1 : 0;
    }
}

interface Checked {
    error?: string;
    targets: ChatTarget[];
}

function range(change: ChatChange): [number, number] | null {
    return Array.isArray(change.msg_range) ? change.msg_range : null;
}

function hasIndices(change: ChatChange): boolean {
    return Array.isArray(change.msg_indices) && change.msg_indices.length > 0;
}

/** Validation per spec 4.6.6 on the stored text, with D26-D28. */
export function checkChange(change: ChatChange, rows: ChatRows): Checked {
    const action = change.action;
    if (action === 'rename_chat') {
        return typeof change.name === 'string' && change.name.trim() ? { targets: [] } : { error: 'Chat name cannot be empty', targets: [] };
    }
    if (action === 'add') {
        if (change.role !== 'user' && change.role !== 'assistant' && change.role !== 'system') return { error: 'Invalid role', targets: [] };
        if (change.msg_index !== undefined && !(Number.isInteger(change.msg_index) && change.msg_index >= 0)) return { error: 'Index out of bounds', targets: [] };
        return { targets: [] };
    }

    const bulk = action === 'hide' || action === 'unhide' || action === 'bulk_replace' || action === 'regex';
    if (bulk && !hasIndices(change) && !range(change) && typeof change.msg_index !== 'number') {
        return { error: 'Target index or range not specified', targets: [] };
    }

    const { found, missing } = resolveTargets(change, rows.indices());
    const targets = found.map((i) => rows.at(i)!);
    if (hasIndices(change) && missing.length && bulk) return { error: `Indices not found: ${missing.join(', ')}`, targets };
    if (missing.length) return { error: `Message not found (Index: ${missing.join(', ')})`, targets };
    const r = range(change);
    if (!hasIndices(change) && r) {
        if (r[0] > r[1]) return { error: `Range [${r[0]}-${r[1]}] starts after it ends`, targets };
        if (!found.length) return { error: `Range [${r[0]}-${r[1]}] holds no messages`, targets };
    }
    if (!found.length) return { error: 'Message not found (Index: ?)', targets };

    if (action === 'replace') {
        for (const target of targets) {
            let text = target.content;
            for (const patch of change.patches ?? []) {
                const search = patch.search || patch.anchor || '';
                const out = applySearchReplaceToField(text, search, patch.replace || '');
                if (!out.matched) return { error: `ANCHOR not found in #${target.index}: "${search.slice(0, 40)}..."`, targets };
                text = out.result;
            }
        }
    } else if (action === 'bulk_replace') {
        // Valid when at least one target matches every replacement, chained as the apply runs them.
        const some = targets.some((t) => {
            let text = t.content;
            return (change.replacements ?? []).every((p) => {
                const out = applySearchReplaceToField(text, p.search || p.anchor || '', p.replace || '');
                if (out.matched) text = out.result;
                return out.matched;
            });
        });
        if (!some) return { error: 'Anchors not found in the specified messages/range', targets };
    } else if (action === 'regex') {
        if (!change.regex || !parseRegex(change.regex)) return { error: 'Invalid regex syntax', targets };
        if (!targets.some((t) => chatChangeResult(change, t.content).matched)) return { error: 'Regex matched nothing in the specified messages/range', targets };
    }
    return { targets };
}

export function createChatEditHandlers(deps: Deps, store: Store): ChatEditHandlers {
    const { spindle, log } = deps;

    async function readRows(userId: string, chatId: string): Promise<ChatRows> {
        await readChat(deps, userId, chatId); // an unknown chat is "Chat not found."
        return new ChatRows(await fetchMessages(deps, chatId));
    }

    interface Done {
        affected?: number;
        /** Where an `add` went in: what is still to come moves up by one from here (D26). */
        insertedAt?: number;
    }

    async function applyOne(userId: string, chatId: string, change: ChatChange, rows: ChatRows): Promise<Done> {
        const checked = checkChange(change, rows);
        if (checked.error) throw new Error(checked.error);
        const { targets } = checked;

        switch (change.action) {
            case 'rename_chat':
                await spindle.chats.update(chatId, { name: change.name!.trim() }, userId);
                return {};

            case 'add': {
                const before = typeof change.msg_index === 'number' ? rows.firstFrom(change.msg_index) : undefined;
                const id = crypto.randomUUID();
                const content = change.content ?? '';
                const role = change.role!;
                const ack = await spindle.runtimeState.write(
                    chatId,
                    { kind: 'message.create', id, content, role, ...(before ? { beforeId: before.id } : {}) },
                    userId,
                );
                const acked = ack?.patch?.message?.index_in_chat;
                const index = typeof acked === 'number' ? acked : before ? before.index : rows.nextIndex();
                rows.insert({ index, id, role, name: '', hidden: false, content });
                // Appending moves nothing; an insert moves every row at or after it.
                return before ? { affected: 1, insertedAt: index } : { affected: 1 };
            }

            case 'delete': {
                for (const target of [...targets].sort((a, b) => b.index - a.index)) {
                    await spindle.chat.deleteMessage(chatId, target.id);
                    rows.remove(target.id);
                }
                return { affected: targets.length };
            }

            case 'hide':
            case 'unhide': {
                const hidden = change.action === 'hide';
                for (let i = 0; i < targets.length; i += HIDE_CHUNK) {
                    await spindle.chat.setMessagesHidden(chatId, targets.slice(i, i + HIDE_CHUNK).map((t) => t.id), hidden);
                    for (const t of targets.slice(i, i + HIDE_CHUNK)) t.hidden = hidden;
                }
                return { affected: targets.length };
            }

            default: {
                let affected = 0;
                for (const target of targets) {
                    const result = chatChangeResult(change, target.content);
                    if (!result.matched || result.content === target.content) continue;
                    await spindle.chat.updateMessage(chatId, target.id, { content: result.content });
                    target.content = result.content;
                    affected++;
                }
                return { affected };
            }
        }
    }

    return {
        'chatEdit.validate': async (params, ctx) => {
            const rows = await readRows(ctx.userId, requireString(params?.chatId, 'chatId'));
            return list<ChatChange>(params.changes).map((change): ChatValidation => {
                const { error, targets } = checkChange(change, rows);
                return error ? { ok: false, error, targets } : { ok: true, targets };
            });
        },

        'chatEdit.resolve': async (params, ctx) => {
            const { userId } = ctx;
            const chatId = requireString(params?.chatId, 'chatId');
            const target = { userId, chatId, sessionId: requireString(params.sessionId, 'sessionId'), messageId: requireString(params.messageId, 'messageId'), swipeIndex: params.swipeIndex };
            const [apply, reject, dismiss] = [params.apply, params.reject, params.dismiss].map((v) => list<ChatChange>(v));
            let keep = list<ChatChange>(params.keep);
            await assertProposalTarget(store, target);

            const rows = await readRows(userId, chatId);
            const results: { ok: boolean; error?: string; affected?: number }[] = [];
            const applied: { change: ChatChange; affected?: number }[] = [];
            let failed: ChatChange[] = [];
            let batch = apply.slice();

            for (let i = 0; i < batch.length; i++) {
                const change = batch[i];
                try {
                    const before = rows.indices();
                    const done = await applyOne(userId, chatId, change, rows);
                    applied.push({ change, affected: done.affected });
                    results.push(done.affected === undefined ? { ok: true } : { ok: true, affected: done.affected });
                    if (done.insertedAt !== undefined) {
                        const at = done.insertedAt;
                        const shift = (c: ChatChange) => shiftAfterInsert(c, at, before);
                        batch = [...batch.slice(0, i + 1), ...batch.slice(i + 1).map(shift)];
                        keep = keep.map(shift);
                        failed = failed.map(shift);
                    }
                } catch (error) {
                    log('warn', `chat change (${change?.action}) failed: ${errText(error)}`);
                    results.push({ ok: false, error: errText(error) });
                    failed.push(change);
                }
            }

            const lines = [
                ...applied.map((a) => formatChatHistoryLine(a.change, 'Accepted', a.affected)),
                ...reject.map((c) => formatChatHistoryLine(c, 'Rejected')),
                ...dismiss.map((c) => formatChatHistoryLine(c, 'Dismissed')),
            ];
            const remaining = [...keep, ...failed];
            const bucket = await writeBackProposal(
                store,
                target,
                lines,
                (content) => stripChatChangesBlock(content) + (remaining.length ? '\n\n' + reconstructChatChangesBlock(remaining) : ''),
            );
            return { bucket, results };
        },
    };
}
