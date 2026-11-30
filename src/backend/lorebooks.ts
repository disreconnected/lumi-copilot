// World book access for the Lorebook features (docs/phase2-design.md, "Backend"): a per-user cache of the book list and
// of each book's entries (30 s, always paged), the active books of a chat with their source, and the WORLD_BOOK_*
// event subscription that invalidates the caches. Writes live in lorebook-handlers.ts and call `invalidate` after them.
import type { CharacterDTO, ChatDTO, PersonaDTO, SpindleAPI, WorldBookDTO, WorldBookEntryDTO } from 'lumiverse-spindle-types';
import type { BookSource, LbBook, LbEntry } from '../shared/types';
import type { LogFn } from './store';

export const CACHE_TTL_MS = 30_000;

/** `limit` asked for per page. The host may return fewer (the REST list caps at 1000); paging follows what arrives. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 500;

const EVENTS = ['WORLD_BOOK_CHANGED', 'WORLD_BOOK_DELETED', 'WORLD_BOOK_ENTRY_CHANGED', 'WORLD_BOOK_ENTRY_DELETED'] as const;

export interface LorebooksOptions {
    /** Called after a WORLD_BOOK_* event (userId undefined: the host did not say whose book it was). */
    onChanged?: (userId: string | undefined, bookId: string | null) => void;
}

export interface Lorebooks {
    /** Every world book of the user (paged, cached). */
    listBooks(userId: string): Promise<WorldBookDTO[]>;
    /** All entries of one book (paged, cached). */
    entries(userId: string, bookId: string): Promise<LbEntry[]>;
    /** Active books of a chat with entries, in source order, de-duplicated by id. */
    activeBooksFor(userId: string, chat: ChatDTO, characters: CharacterDTO[]): Promise<LbBook[]>;
    /** Forget cached data: one book's entries (and the book list, which may have changed too), or everything of the user. */
    invalidate(userId: string | undefined, bookId?: string | null): void;
}

function errText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
}

function num(value: unknown, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function toLbEntry(e: WorldBookEntryDTO): LbEntry {
    const extensions = e.extensions && typeof e.extensions === 'object' && !Array.isArray(e.extensions) ? e.extensions : {};
    return {
        id: String(e.id),
        world_book_id: String(e.world_book_id ?? ''),
        key: stringList(e.key),
        keysecondary: stringList(e.keysecondary),
        content: typeof e.content === 'string' ? e.content : '',
        comment: typeof e.comment === 'string' ? e.comment : '',
        position: num(e.position),
        order_value: num(e.order_value),
        selective: !!e.selective,
        selective_logic: num(e.selective_logic),
        constant: !!e.constant,
        disabled: !!e.disabled,
        case_sensitive: !!e.case_sensitive,
        match_whole_words: !!e.match_whole_words,
        use_regex: !!e.use_regex,
        automation_id: typeof e.automation_id === 'string' ? e.automation_id : null,
        group_name: typeof e.group_name === 'string' ? e.group_name : '',
        extensions: extensions as Record<string, unknown>,
    };
}

/** Book ids attached to a character: `extensions.world_book_ids` first, then the top-level field (the DTO may lift it). */
export function characterBookIds(character: Pick<CharacterDTO, 'extensions' | 'world_book_ids'>): string[] {
    const fromExtensions = stringList((character.extensions as Record<string, unknown> | undefined)?.world_book_ids);
    return Array.from(new Set([...fromExtensions, ...stringList(character.world_book_ids)]));
}

/** The book id a WORLD_BOOK_* payload names, or null. Entry events carry an entry id in `id`, so only book-named fields count there. */
export function bookIdFromPayload(event: string, payload: unknown): string | null {
    if (!payload || typeof payload !== 'object') return typeof payload === 'string' && !event.includes('ENTRY') ? payload : null;
    const record = payload as Record<string, unknown>;
    const str = (value: unknown) => (typeof value === 'string' && value ? value : null);
    for (const field of ['worldBookId', 'world_book_id', 'bookId', 'book_id']) {
        const found = str(record[field]);
        if (found) return found;
    }
    for (const nested of ['entry', 'worldBookEntry', 'world_book_entry']) {
        const inner = record[nested];
        if (inner && typeof inner === 'object') {
            const found = str((inner as Record<string, unknown>).world_book_id) ?? str((inner as Record<string, unknown>).worldBookId);
            if (found) return found;
        }
    }
    if (!event.includes('ENTRY')) {
        const direct = str(record.id);
        if (direct) return direct;
        for (const nested of ['worldBook', 'world_book', 'book']) {
            const inner = record[nested];
            if (inner && typeof inner === 'object') {
                const found = str((inner as Record<string, unknown>).id);
                if (found) return found;
            }
        }
    }
    return null;
}

interface Slot<T> {
    at: number;
    value: Promise<T>;
}

interface UserCache {
    books: Slot<WorldBookDTO[]> | null;
    entries: Map<string, Slot<LbEntry[]>>;
}

export function createLorebooks(deps: { spindle: SpindleAPI; log: LogFn }, options: LorebooksOptions = {}): Lorebooks {
    const { spindle, log } = deps;
    const caches = new Map<string, UserCache>();

    const cacheOf = (userId: string): UserCache => {
        let cache = caches.get(userId);
        if (!cache) {
            cache = { books: null, entries: new Map() };
            caches.set(userId, cache);
        }
        return cache;
    };

    async function fetchBooks(userId: string): Promise<WorldBookDTO[]> {
        const out: WorldBookDTO[] = [];
        for (let page = 0; page < MAX_PAGES; page++) {
            const result = await spindle.world_books.list({ limit: PAGE_SIZE, offset: out.length, userId });
            const data = Array.isArray(result?.data) ? result.data : [];
            out.push(...data);
            if (!data.length || out.length >= (result?.total ?? 0)) break;
        }
        return out;
    }

    async function fetchEntries(userId: string, bookId: string): Promise<LbEntry[]> {
        const out: LbEntry[] = [];
        for (let page = 0; page < MAX_PAGES; page++) {
            const result = await spindle.world_books.entries.list(bookId, { limit: PAGE_SIZE, offset: out.length, userId });
            const data = Array.isArray(result?.data) ? result.data : [];
            out.push(...data.map(toLbEntry));
            if (!data.length || out.length >= (result?.total ?? 0)) break;
        }
        return out;
    }

    const listBooks = (userId: string): Promise<WorldBookDTO[]> => {
        const cache = cacheOf(userId);
        const slot = cache.books;
        if (slot && Date.now() - slot.at < CACHE_TTL_MS) return slot.value;
        const fresh: Slot<WorldBookDTO[]> = { at: Date.now(), value: fetchBooks(userId) };
        cache.books = fresh;
        fresh.value.catch(() => {
            if (cache.books === fresh) cache.books = null;
        });
        return fresh.value;
    };

    const entries = (userId: string, bookId: string): Promise<LbEntry[]> => {
        const cache = cacheOf(userId);
        const slot = cache.entries.get(bookId);
        if (slot && Date.now() - slot.at < CACHE_TTL_MS) return slot.value;
        const fresh: Slot<LbEntry[]> = { at: Date.now(), value: fetchEntries(userId, bookId) };
        cache.entries.set(bookId, fresh);
        fresh.value.catch(() => {
            if (cache.entries.get(bookId) === fresh) cache.entries.delete(bookId);
        });
        return fresh.value;
    };

    function invalidate(userId: string | undefined, bookId?: string | null): void {
        const targets = userId === undefined ? [...caches.values()] : caches.has(userId) ? [caches.get(userId)!] : [];
        for (const cache of targets) {
            cache.books = null; // a created/renamed/deleted book changes the list
            if (bookId) cache.entries.delete(bookId);
            else cache.entries.clear();
        }
    }

    async function attempt<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
        try {
            return await fn();
        } catch (error) {
            log('warn', `${label} failed: ${errText(error)}`);
            return fallback;
        }
    }

    /** The chat's persona: `metadata.active_persona_id`, else the active persona. */
    async function chatPersona(userId: string, chat: ChatDTO): Promise<PersonaDTO | null> {
        const id = chat.metadata?.active_persona_id;
        let persona: PersonaDTO | null = null;
        if (typeof id === 'string' && id) persona = await attempt('personas.get', () => spindle.personas.get(id, userId), null);
        if (!persona) persona = await attempt('personas.getActive', () => spindle.personas.getActive(userId), null);
        return persona;
    }

    async function activeBooksFor(userId: string, chat: ChatDTO, characters: CharacterDTO[]): Promise<LbBook[]> {
        const [all, persona, globalIds] = await Promise.all([
            attempt('world_books.list', () => listBooks(userId), [] as WorldBookDTO[]),
            chatPersona(userId, chat),
            attempt('world_books.getGlobal', () => spindle.world_books.getGlobal(userId), [] as string[]),
        ]);
        const byId = new Map(all.map((book) => [book.id, book]));

        const sources: Array<[BookSource, string[]]> = [
            ['character', characters.flatMap((c) => characterBookIds(c))],
            ['persona', typeof persona?.attached_world_book_id === 'string' && persona.attached_world_book_id ? [persona.attached_world_book_id] : []],
            ['chat', stringList(chat.metadata?.chat_world_book_ids)],
            ['global', stringList(globalIds)],
        ];

        const picked: Array<{ dto: WorldBookDTO; source: BookSource }> = [];
        const seen = new Set<string>();
        for (const [source, ids] of sources) {
            for (const id of ids) {
                if (seen.has(id)) continue;
                const dto = byId.get(id);
                if (!dto) continue; // attached to something that no longer exists
                seen.add(id);
                picked.push({ dto, source });
            }
        }

        const loaded = await Promise.all(
            picked.map(async ({ dto, source }): Promise<LbBook | null> => {
                const list = await attempt(`world_books.entries.list(${dto.id})`, () => entries(userId, dto.id), null);
                return list ? { id: dto.id, name: dto.name ?? '', source, entries: list } : null;
            }),
        );
        return loaded.filter((book): book is LbBook => book !== null);
    }

    // ---- events -----------------------------------------------------------------------------------------------

    if (typeof spindle.on === 'function') {
        const logged = new Set<string>();
        for (const event of EVENTS) {
            try {
                spindle.on(event, (payload: unknown, userId?: string) => {
                    if (!logged.has(event)) {
                        // The payload shapes are not documented: record the first of each kind so they can be checked.
                        logged.add(event);
                        let text = '';
                        try {
                            text = JSON.stringify(payload) ?? '';
                        } catch {
                            text = String(payload);
                        }
                        log('info', `first ${event} payload (user ${userId ?? '?'}): ${text.slice(0, 300)}`);
                    }
                    const bookId = bookIdFromPayload(event, payload);
                    invalidate(userId, bookId);
                    try {
                        options.onChanged?.(userId, bookId);
                    } catch (error) {
                        log('warn', `lorebook.changed broadcast failed: ${errText(error)}`);
                    }
                });
            } catch (error) {
                log('warn', `could not subscribe to ${event}: ${errText(error)}`);
            }
        }
    }

    return { listBooks, entries, activeBooksFor, invalidate };
}
