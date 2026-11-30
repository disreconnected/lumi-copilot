// The six `lorebook.*` RPC methods (src/shared/api.ts): overview, entries, saveEntry, deleteEntry, validate, resolve.
// Target resolution follows docs/st-copilot-spec.md §3.3.4 and apply follows §3.5.3, adapted to ids and Lumiverse as
// written in docs/phase2-design.md (D15, D18, D20, D21).
import type { WorldBookEntryCreateDTO, WorldBookEntryUpdateDTO } from 'lumiverse-spindle-types';
import type { ApiMethod, ApiParams, ApiResult, LbBookInfo, LbEntryPatch, LbValidation } from '../shared/api';
import { applySearchReplaceToField } from '../shared/anchor';
import { formatHistoryLine, reconstructLBChangesBlock, stripLBChangesBlock, type LbChange } from '../shared/lb-changes';
import { getActiveSession, replaceSession, updateMessage, updateSwipe } from '../shared/session-ops';
import { effectiveSettings } from '../shared/settings';
import type { ActiveEntry, CopilotMessage, LbBook, LbEntry, Session } from '../shared/types';
import { buildLorebookState, loadChatCharacters, readChat, type Deps, type LorebookState } from './gather';
import { characterBookIds, toLbEntry, type Lorebooks } from './lorebooks';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';

type LorebookMethod = 'lorebook.overview' | 'lorebook.entries' | 'lorebook.saveEntry' | 'lorebook.deleteEntry' | 'lorebook.validate' | 'lorebook.resolve';
export type LorebookHandlers = { [M in LorebookMethod & ApiMethod]: (params: ApiParams<M>, ctx: HandlerContext) => Promise<ApiResult<M>> };

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function requireString(value: unknown, name: string): string {
    if (typeof value !== 'string' || !value) throw new Error(`Invalid request: ${name} is required.`);
    return value;
}

const lower = (text: string) => text.toLowerCase();

// ---- target resolution (pure) ---------------------------------------------------------------------------------------

/** Active books called `name`: an exact match, else a case-insensitive one. Names are not unique, so several may match. */
export function booksNamed(books: LbBook[], name: string): LbBook[] {
    const wanted = name.trim();
    if (!wanted) return [];
    const exact = books.filter((book) => book.name === wanted);
    return exact.length ? exact : books.filter((book) => lower(book.name.trim()) === lower(wanted));
}

/** Spec 3.3.4 step 4 name rule: equal, or either contains the other (an entry without a comment is `Entry #<id>`). */
function nameMatches(label: string, fuzzyName: string): boolean {
    const c = lower(label.trim());
    if (!c) return false;
    return c === fuzzyName || c.includes(fuzzyName) || fuzzyName.includes(c);
}

/**
 * Spec 3.3.4 with ids: a book named by `worldName` that matches an active book is strict (only that book is searched);
 * otherwise the active-entries hint, a fuzzy book name and a search across all active books are tried. Inside the
 * candidate books an exact entry id wins over a name match.
 */
export function resolveTarget(books: LbBook[], hint: ActiveEntry[], change: LbChange): { book: LbBook; entry: LbEntry } | null {
    const worldName = (change.worldName ?? '').trim();
    const fuzzyName = lower((change.originalName || change.name || '').trim());
    let uid = change.uid != null && String(change.uid) !== '' ? String(change.uid) : null;

    let candidates = booksNamed(books, worldName);
    const strict = candidates.length > 0;

    // Entry ids are UUIDs (D15), so an exact id is unambiguous: look for it in the strict books, else in all of them.
    if (uid !== null) {
        for (const book of strict ? candidates : books) {
            const entry = book.entries.find((e) => e.id === uid);
            if (entry) return { book, entry };
        }
    }

    if (!strict && fuzzyName) {
        const fuzzyWorld = lower(worldName);
        const match = hint.find((h) => (fuzzyWorld === '' || lower(h.bookName) === fuzzyWorld) && nameMatches(h.entryName, fuzzyName));
        if (match) {
            if (uid === null) uid = match.entryId;
            const hinted = books.find((book) => book.id === match.bookId);
            if (hinted) candidates = [hinted];
        }
    }
    if (!candidates.length && worldName) {
        const fuzzyWorld = lower(worldName);
        const near = books.find((book) => {
            const name = lower(book.name.trim());
            return name !== '' && (name === fuzzyWorld || name.includes(fuzzyWorld) || fuzzyWorld.includes(name));
        });
        if (near) candidates = [near];
    }

    const lookup = (list: LbBook[]): { book: LbBook; entry: LbEntry } | null => {
        if (uid !== null) {
            for (const book of list) {
                const entry = book.entries.find((e) => e.id === uid);
                if (entry) return { book, entry };
            }
        }
        if (fuzzyName) {
            for (const book of list) {
                const entry = book.entries.find((e) => nameMatches(e.comment || `Entry #${e.id}`, fuzzyName));
                if (entry) return { book, entry };
            }
        }
        return null;
    };

    const found = candidates.length ? lookup(candidates) : null;
    if (found || strict) return found;
    return lookup(books.filter((book) => !candidates.includes(book)));
}

function validateChange(books: LbBook[], hint: ActiveEntry[], change: LbChange): LbValidation {
    if (change.action === 'add') {
        const worldName = (change.worldName ?? '').trim();
        if (!worldName) return { ok: false, error: 'Lorebook not found' };
        const book = booksNamed(books, worldName)[0];
        return book ? { ok: true, bookId: book.id, bookName: book.name } : { ok: true, willCreateBook: true };
    }

    const found = resolveTarget(books, hint, change);
    if (!found) {
        const book = booksNamed(books, change.worldName ?? '')[0];
        return { ok: false, error: 'Entry not found', ...(book ? { bookId: book.id, bookName: book.name } : {}) };
    }
    const { book, entry } = found;
    const result: LbValidation = {
        ok: true,
        bookId: book.id,
        bookName: book.name,
        entryId: entry.id,
        originalName: entry.comment || `Entry #${entry.id}`,
        originalKeys: entry.key.slice(),
        originalContent: entry.content,
    };
    if (change.action === 'patch') {
        let current = entry.content;
        for (const patch of change.patches ?? []) {
            const applied = applySearchReplaceToField(current, patch.search || '', patch.replace || '');
            if (!applied.matched) return { ...result, ok: false, error: `ANCHOR not found: "${(patch.search || '').slice(0, 40)}..."` };
            current = applied.result;
        }
    }
    return result;
}

// ---- apply (entry fields) ---------------------------------------------------------------------------------------

function sameValue(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** Fields of an existing entry that `change` would modify (spec 3.5.3 edit/patch/prepend/append, D18, D21), changed ones only. */
function entryUpdate(entry: LbEntry, change: LbChange): { update: WorldBookEntryUpdateDTO; error?: string } {
    const next: Record<string, unknown> = {};
    let content = entry.content;

    if (change.action === 'patch') {
        for (const patch of change.patches ?? []) {
            const applied = applySearchReplaceToField(content, patch.search || '', patch.replace || '');
            if (!applied.matched) return { update: {}, error: `SEARCH not found in "${entry.comment}": "${(patch.search || '').slice(0, 60)}"` };
            content = applied.result;
        }
    } else if (change.action === 'prepend') {
        content = (change.content || '') + content;
    } else if (change.action === 'append') {
        content = content + (change.content || '');
    } else if (change.action === 'edit' && change.content !== undefined) {
        content = String(change.content);
    }
    next.content = content;

    if (change.name !== undefined) next.comment = String(change.name);

    let constant = entry.constant;
    if (Array.isArray(change.triggers)) {
        next.key = change.triggers.slice();
        // D18: only an explicit empty list means "make it constant".
        if (change.triggers.length === 0 && change.constant !== false) constant = true;
    }
    if (change.constant !== undefined) constant = !!change.constant;

    if (change.action === 'edit' && (change.outlet !== undefined || change.outlet_name !== undefined)) {
        const outletName = String(change.outlet_name ?? '').trim();
        if (change.outlet || outletName) {
            next.position = 7;
            next.automation_id = outletName;
            next.group_name = outletName;
            constant = false;
        } else {
            next.position = typeof change.position === 'number' && Number.isFinite(change.position) ? change.position : 0;
            next.automation_id = '';
            next.group_name = '';
            // An imported entry may also name its outlet in extensions; clear that too (the whole object is sent).
            const stale = ['outlet_name', 'outlet'].filter((k) => typeof entry.extensions[k] === 'string' && (entry.extensions[k] as string).trim());
            if (stale.length) next.extensions = { ...entry.extensions, ...Object.fromEntries(stale.map((k) => [k, ''])) };
        }
    }
    next.constant = constant;

    const current: Record<string, unknown> = { ...entry, automation_id: entry.automation_id ?? '' };
    const update: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(next)) {
        if (!sameValue(current[field], value)) update[field] = value;
    }
    return { update: update as WorldBookEntryUpdateDTO };
}

/** Body of `entries.create` for an `add` (spec 3.5.3 add, with the original's outlet and auto-constant rules). */
function newEntry(change: LbChange): WorldBookEntryCreateDTO {
    const outletName = String(change.outlet_name ?? '').trim();
    const isOutlet = !!(change.outlet || outletName);
    const keys = isOutlet ? [] : Array.isArray(change.triggers) ? change.triggers.slice() : [];
    const autoConstant = !isOutlet && keys.length === 0 && change.constant !== false;
    const position = typeof change.position === 'number' && Number.isFinite(change.position) ? change.position : 0;
    return {
        key: keys,
        keysecondary: [],
        content: change.content ?? '',
        comment: change.name ?? '',
        constant: !isOutlet && (change.constant === true || autoConstant),
        disabled: false,
        position: isOutlet ? 7 : position,
        group_name: change.group || (isOutlet ? outletName : ''),
        ...(isOutlet ? { automation_id: outletName } : {}),
    };
}

const ENTRY_PATCH_FIELDS = ['key', 'keysecondary', 'content', 'comment', 'constant', 'disabled'] as const;

function cleanEntryPatch(patch: unknown): LbEntryPatch {
    const out: Record<string, unknown> = {};
    const source = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
    for (const field of ENTRY_PATCH_FIELDS) {
        const value = source[field];
        if (value === undefined) continue;
        if (field === 'key' || field === 'keysecondary') {
            if (Array.isArray(value)) out[field] = value.filter((v): v is string => typeof v === 'string');
        } else if (field === 'content' || field === 'comment') {
            if (typeof value === 'string') out[field] = value;
        } else if (typeof value === 'boolean') {
            out[field] = value;
        }
    }
    return out as LbEntryPatch;
}

// ---- handlers ---------------------------------------------------------------------------------------------------

interface ChatLorebooks extends LorebookState {
    chatId: string;
    characterId: string;
    isGroup: boolean;
}

interface Applied {
    change: LbChange;
    bookName: string;
    note?: string;
}

/** A copy that names the entry for its history line when the model gave no name; `originalName` is display only. */
function withEntryName(change: LbChange, entry: LbEntry | undefined): LbChange {
    return change.name || change.originalName || !entry?.comment ? change : { ...change, originalName: entry.comment };
}

export function createLorebookHandlers(deps: Deps, store: Store, lorebooks: Lorebooks): LorebookHandlers {
    const { spindle, log } = deps;

    /** The chat's active books and context block, built the way generation builds them (session = given, else the active one). */
    async function chatLorebooks(userId: string, chatId: string, sessionId?: string): Promise<ChatLorebooks> {
        const chat = await readChat(deps, userId, chatId);
        const { isGroup, characters } = await loadChatCharacters(deps, userId, chat);
        const bucket = await store.read(userId, chatId);
        const session: Session | null = sessionId ? bucket.sessions.find((s) => s.id === sessionId) ?? null : getActiveSession(bucket, false).session;
        const settings = effectiveSettings(await store.getSettings(userId), session?.overrides);
        const state = await buildLorebookState(deps, {
            userId,
            chatId,
            chat,
            characters,
            settings,
            session,
            history: session?.messages ?? [],
            pendingUserText: null,
        });
        return { ...state, chatId, characterId: chat.character_id || '', isGroup };
    }

    /** Append `bookId` to the chat's character (D20). The character is read right now and sent back with its whole `extensions`. */
    async function bindToCharacter(userId: string, ctx: ChatLorebooks, bookId: string): Promise<boolean> {
        if (ctx.isGroup || !ctx.characterId) return false;
        const character = await spindle.characters.get(ctx.characterId, userId);
        if (!character) return false;
        const ids = characterBookIds(character);
        if (ids.includes(bookId)) return true;
        const next = [...ids, bookId];
        await spindle.characters.update(
            character.id,
            { extensions: { ...(character.extensions ?? {}), world_book_ids: next }, world_book_ids: next },
            userId,
        );
        return true;
    }

    /** `add` into a name no active book has: bind an existing book of that exact name, or create it and bind it (D20). */
    async function createOrBindBook(userId: string, ctx: ChatLorebooks, worldName: string): Promise<{ book: LbBook; note?: string }> {
        const all = await lorebooks.listBooks(userId);
        let dto = all.find((b) => b.name === worldName) ?? all.find((b) => lower(b.name.trim()) === lower(worldName));
        const created = !dto;
        if (!dto) {
            dto = await spindle.world_books.create({ name: worldName }, userId);
            lorebooks.invalidate(userId, dto.id);
        }
        const bound = await bindToCharacter(userId, ctx, dto.id);
        let note: string | undefined;
        if (!bound) {
            const why = ctx.isGroup ? 'this is a group chat' : 'this chat has no character';
            log('info', `lorebook "${dto.name}" was not bound to a character (${why})`);
            note = `Lorebook "${dto.name}" was ${created ? 'created' : 'used'} but not linked to a character because ${why}, so this chat will not read it.`;
        } else lorebooks.invalidate(userId, dto.id);
        return { book: { id: dto.id, name: dto.name, source: 'character', entries: await lorebooks.entries(userId, dto.id) }, note };
    }

    async function applyToEntry(userId: string, book: LbBook, entry: LbEntry, change: LbChange): Promise<Applied> {
        if (change.action === 'delete') {
            if (!(await spindle.world_books.entries.delete(entry.id, userId))) throw new Error('Entry not found');
        } else {
            const { update, error } = entryUpdate(entry, change);
            if (error) throw new Error(error);
            if (Object.keys(update).length) await spindle.world_books.entries.update(entry.id, update, userId);
        }
        lorebooks.invalidate(userId, book.id);
        return { change: withEntryName(change, entry), bookName: book.name };
    }

    async function applyChange(userId: string, chatId: string, sessionId: string, original: LbChange): Promise<Applied> {
        const ctx = await chatLorebooks(userId, chatId, sessionId);

        if (original.action !== 'add') {
            const found = resolveTarget(ctx.books, ctx.active, original);
            if (!found) throw new Error('Entry not found');
            return applyToEntry(userId, found.book, found.entry, original);
        }

        const worldName = (original.worldName ?? '').trim();
        if (!worldName) throw new Error('Lorebook not found');
        const activeBook = booksNamed(ctx.books, worldName)[0];
        const { book, note } = activeBook ? { book: activeBook, note: undefined } : await createOrBindBook(userId, ctx, worldName);

        // Add on an existing name becomes an edit of that entry (spec 3.5.3 step 4).
        const wanted = lower((original.name ?? '').trim());
        const existing = wanted ? book.entries.find((e) => lower(e.comment.trim()) === wanted) : undefined;
        if (existing) return { ...(await applyToEntry(userId, book, existing, { ...original, action: 'edit', uid: existing.id })), note };

        await spindle.world_books.entries.create(book.id, newEntry(original), userId);
        lorebooks.invalidate(userId, book.id);
        return { change: original, bookName: book.name, note };
    }

    return {
        'lorebook.overview': async (params, ctx) => {
            const state = await chatLorebooks(ctx.userId, requireString(params?.chatId, 'chatId'), typeof params.sessionId === 'string' ? params.sessionId : undefined);
            const books: LbBookInfo[] = state.books.map((b) => ({ id: b.id, name: b.name, source: b.source, entryCount: b.entries.length }));
            return { books, active: state.active, omitted: state.omitted };
        },

        'lorebook.entries': (params, ctx) => lorebooks.entries(ctx.userId, requireString(params?.bookId, 'bookId')),

        'lorebook.saveEntry': async (params, ctx) => {
            const bookId = requireString(params?.bookId, 'bookId');
            const patch = cleanEntryPatch(params.patch);
            let saved;
            if (!params.entryId) {
                saved = await spindle.world_books.entries.create(bookId, { ...patch, comment: patch.comment ?? 'New Entry' }, ctx.userId);
            } else if (Object.keys(patch).length) {
                saved = await spindle.world_books.entries.update(requireString(params.entryId, 'entryId'), patch, ctx.userId);
            } else {
                saved = await spindle.world_books.entries.get(params.entryId, ctx.userId);
                if (!saved) throw new Error('Entry not found.');
            }
            lorebooks.invalidate(ctx.userId, bookId);
            return toLbEntry(saved);
        },

        'lorebook.deleteEntry': async (params, ctx) => {
            const deleted = await spindle.world_books.entries.delete(requireString(params?.entryId, 'entryId'), ctx.userId);
            lorebooks.invalidate(ctx.userId, null); // the book of the entry is not known here
            if (!deleted) throw new Error('Entry not found.');
            return { ok: true };
        },

        'lorebook.validate': async (params, ctx) => {
            const state = await chatLorebooks(ctx.userId, requireString(params?.chatId, 'chatId'));
            const changes = Array.isArray(params.changes) ? params.changes : [];
            return changes.map((change) => validateChange(state.books, state.active, change));
        },

        'lorebook.resolve': async (params, ctx) => {
            const { userId } = ctx;
            const chatId = requireString(params?.chatId, 'chatId');
            const sessionId = requireString(params.sessionId, 'sessionId');
            const messageId = requireString(params.messageId, 'messageId');
            const list = (value: unknown): LbChange[] => (Array.isArray(value) ? (value as LbChange[]) : []);
            const [apply, reject, dismiss, keep] = [params.apply, params.reject, params.dismiss, params.keep].map(list);

            // Check the target exists before anything is written to Lumiverse.
            const before = await store.read(userId, chatId);
            const session = before.sessions.find((s) => s.id === sessionId);
            if (!session) throw new Error('Session not found.');
            if (!session.messages.some((m) => m.id === messageId)) throw new Error('Message not found.');

            const results: { ok: boolean; error?: string; note?: string }[] = [];
            const applied: Applied[] = [];
            const failed: LbChange[] = [];
            for (const change of apply) {
                try {
                    const done = await applyChange(userId, chatId, sessionId, change);
                    applied.push(done);
                    results.push(done.note ? { ok: true, note: done.note } : { ok: true });
                } catch (error) {
                    log('warn', `lorebook change (${change?.action} "${change?.name ?? change?.uid ?? '?'}") failed: ${errText(error)}`);
                    results.push({ ok: false, error: errText(error) });
                    failed.push(change);
                }
            }

            // Rejected and dismissed lines name the entry they point at, as the applied ones do.
            const current = reject.length || dismiss.length ? await chatLorebooks(userId, chatId, sessionId).catch(() => null) : null;
            const named = (c: LbChange) =>
                current && c.action !== 'add' ? withEntryName(c, resolveTarget(current.books, current.active, c)?.entry) : c;
            const lines = [
                ...applied.map((a) => formatHistoryLine(a.change, 'Accepted', a.bookName)),
                ...reject.map((c) => formatHistoryLine(named(c), 'Rejected')),
                ...dismiss.map((c) => formatHistoryLine(named(c), 'Dismissed')),
            ];
            const remaining = [...keep, ...failed];

            const { bucket } = await store.mutateWith(userId, chatId, (b) => {
                const current = b.sessions.find((s) => s.id === sessionId);
                const message = current?.messages.find((m) => m.id === messageId);
                if (!current || !message) return { bucket: b, value: undefined };
                // Write to the swipe the card was on, even if the user has switched swipes while the apply ran.
                const count = message.swipes?.length ?? 0;
                const clamp = (i: number) => Math.min(count - 1, Math.max(0, i));
                const shown = count ? clamp(message.swipeIndex ?? 0) : -1;
                const target = count && typeof params.swipeIndex === 'number' ? clamp(params.swipeIndex) : shown;
                const source = target >= 0 ? message.swipes![target] : message;
                const content = stripLBChangesBlock(source.content) + (remaining.length ? '\n\n' + reconstructLBChangesBlock(remaining) : '');
                const historyLines = lines.length ? [...(source.historyLines ?? []), ...lines] : undefined;
                let next: Session;
                if (target === shown) {
                    const patch: Partial<CopilotMessage> = { content };
                    if (historyLines) patch.historyLines = historyLines;
                    next = updateMessage(current, messageId, patch);
                } else {
                    next = updateSwipe(current, messageId, target, { content, historyLines });
                }
                return { bucket: replaceSession(b, next), value: undefined };
            });
            return { bucket, results };
        },
    };
}
