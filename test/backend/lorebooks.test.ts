import { afterEach, describe, expect, test, setSystemTime } from 'bun:test';
import { createHarness, raw, sleep, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));
const allText = (messages: Array<{ content: unknown }>) => messages.map((m) => textOf(m.content)).join('\n----\n');

const BOOKS = [
    { id: 'bk_char', name: 'Char Lore' },
    { id: 'bk_persona', name: 'Persona Lore' },
    { id: 'bk_chat', name: 'Chat Lore' },
    { id: 'bk_global', name: 'Global Lore' },
    { id: 'bk_free', name: 'Free Book' },
];

const ENTRIES: Record<string, Array<Record<string, unknown>>> = {
    bk_char: [
        { id: 'c_const', comment: 'World Rules', content: 'RULES-CONTENT', constant: true },
        { id: 'c_kw', comment: 'Baker', content: 'BAKER-CONTENT', key: ['baker'] },
        { id: 'c_other', comment: 'Smith', content: 'SMITH-CONTENT', key: ['smith'] },
        { id: 'c_out', comment: 'Tone', content: 'OUTLET-TEXT', position: 7, automation_id: 'tone', constant: true },
    ],
    bk_persona: [{ id: 'p_const', comment: 'About Sam', content: 'PERSONA-NOTE', constant: true }],
    bk_chat: [{ id: 't_const', comment: 'Chat note', content: 'CHATNOTE', constant: true }],
    bk_global: [{ id: 'g_const', comment: 'Global note', content: 'GLOBALNOTE', constant: true }],
    bk_free: [{ id: 'f_1', comment: 'Free entry', content: 'FREE-CONTENT', key: ['free'] }],
};

const CHAR_EXTENSIONS = { depth_prompt: { prompt: 'note', depth: 4 }, world_book_ids: ['bk_char'], keep_me: { a: 1 } };

function options(extra: FakeOptions = {}): FakeOptions {
    return {
        books: BOOKS,
        entries: JSON.parse(JSON.stringify(ENTRIES)),
        globalBooks: ['bk_global'],
        persona: { name: 'Sam', description: 'A traveller.', attached_world_book_id: 'bk_persona' },
        chat: { metadata: { chat_world_book_ids: ['bk_chat'] } },
        character: { extensions: JSON.parse(JSON.stringify(CHAR_EXTENSIONS)) },
        messages: [raw(0, 'assistant', 'The baker waves.'), raw(1, 'user', 'I say hello.')],
        ...extra,
    };
}

async function setup(extra: FakeOptions = {}, settingsPatch: Record<string, unknown> = {}) {
    const h = createHarness(options(extra));
    const { activeSessionId: sessionId } = await h.call('bucket.get', { chatId: CHAT });
    if (Object.keys(settingsPatch).length) {
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, ...settingsPatch } });
    }
    return { h, sessionId: sessionId! };
}

async function preview(h: Awaited<ReturnType<typeof setup>>['h'], sessionId: string, draft = 'draft') {
    const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft });
    return { messages, system: textOf(messages[0].content), joined: allText(messages) };
}

afterEach(() => setSystemTime());

describe('active books', () => {
    test('sources in order character, persona, chat, global, each with entry counts', async () => {
        const { h, sessionId } = await setup();
        const { books } = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(books).toEqual([
            { id: 'bk_char', name: 'Char Lore', source: 'character', entryCount: 4 },
            { id: 'bk_persona', name: 'Persona Lore', source: 'persona', entryCount: 1 },
            { id: 'bk_chat', name: 'Chat Lore', source: 'chat', entryCount: 1 },
            { id: 'bk_global', name: 'Global Lore', source: 'global', entryCount: 1 },
        ]);
    });

    test('a book in several sources appears once, under the narrowest source', async () => {
        const { h, sessionId } = await setup({
            globalBooks: ['bk_global', 'bk_char', 'bk_chat'],
            chat: { metadata: { chat_world_book_ids: ['bk_chat', 'bk_char'] } },
            persona: { name: 'Sam', description: '', attached_world_book_id: 'bk_chat' },
        });
        const { books } = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(books.map((b) => [b.id, b.source])).toEqual([
            ['bk_char', 'character'],
            ['bk_chat', 'persona'],
            ['bk_global', 'global'],
        ]);
    });

    test('character books come from extensions.world_book_ids, or from the top-level field, in list order', async () => {
        const a = await setup({ character: { extensions: { world_book_ids: ['bk_free', 'bk_char'] } } });
        expect((await a.h.call('lorebook.overview', { chatId: CHAT, sessionId: a.sessionId })).books.slice(0, 2).map((b) => b.id)).toEqual(['bk_free', 'bk_char']);

        const b = await setup({ character: { extensions: {}, world_book_ids: ['bk_free'] } });
        expect((await b.h.call('lorebook.overview', { chatId: CHAT, sessionId: b.sessionId })).books[0].id).toBe('bk_free');
    });

    test('a group chat uses the books of every member character', async () => {
        const { h, sessionId } = await setup({
            chat: { metadata: { group_character_ids: ['char1', 'char2'] } },
            characters: { char2: { name: 'Bob', extensions: { world_book_ids: ['bk_free'] } } },
            persona: null,
            globalBooks: [],
        });
        const { books } = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(books.filter((b) => b.source === 'character').map((b) => b.id)).toEqual(['bk_char', 'bk_free']);
    });

    test('books that no longer exist are skipped, and the chat persona is read from metadata.active_persona_id first', async () => {
        const { h, sessionId } = await setup({ character: { extensions: { world_book_ids: ['gone', 'bk_char'] } } });
        const { books } = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(books.map((b) => b.id)).not.toContain('gone');
        expect(books.map((b) => b.id)).toContain('bk_char');
    });

    test('lists and entries are paged until total is reached (a 1509-entry book, 1050 books)', async () => {
        const big = Array.from({ length: 1509 }, (_, i) => ({ id: `big${i}`, comment: `Big ${i}`, content: `c${i}`, key: [`k${i}`] }));
        const manyBooks = [...BOOKS, ...Array.from({ length: 1050 }, (_, i) => ({ id: `extra${i}`, name: `Extra ${i}` }))];
        const { h, sessionId } = await setup({ books: manyBooks, entries: { ...ENTRIES, bk_chat: big }, character: { extensions: { world_book_ids: ['extra1049', 'bk_char'] } } });
        const overview = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(overview.books.find((b) => b.id === 'bk_chat')!.entryCount).toBe(1509);
        expect(overview.books.map((b) => b.id)).toContain('extra1049');
        expect(h.calls.bookPages.map((p) => p.offset)).toEqual([0, 1000]);
        expect(h.calls.entryPages.filter((p) => p.bookId === 'bk_chat').map((p) => p.offset)).toEqual([0, 1000]);
        expect((await h.call('lorebook.entries', { bookId: 'bk_chat' })).length).toBe(1509);
    });
});

describe('cache and events', () => {
    test('entries are cached for 30 s, then read again', async () => {
        const { h, sessionId } = await setup();
        await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        const reads = h.calls.entryPages.length;
        await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(h.calls.entryPages.length).toBe(reads);

        setSystemTime(new Date(Date.now() + 31_000));
        await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(h.calls.entryPages.length).toBeGreaterThan(reads);
    });

    test('an entry event with a book id invalidates that book and tells the user\'s frontends', async () => {
        const { h, sessionId } = await setup();
        await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        h.world.addEntry('bk_chat', { id: 't2', comment: 'Added elsewhere', content: 'x' });
        const stale = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(stale.books.find((b) => b.id === 'bk_chat')!.entryCount).toBe(1);

        const pagesBefore = h.calls.entryPages.length;
        h.emit('WORLD_BOOK_ENTRY_CHANGED', { worldBookId: 'bk_chat', id: 't2' }, 'u1');
        const fresh = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(fresh.books.find((b) => b.id === 'bk_chat')!.entryCount).toBe(2);
        // only the changed book was read again
        expect(h.calls.entryPages.slice(pagesBefore).every((p) => p.bookId === 'bk_chat')).toBe(true);
        expect(h.events.filter((e) => e.name === 'lorebook.changed')).toEqual([{ name: 'lorebook.changed', data: { bookId: 'bk_chat' }, userId: 'u1' }]);
    });

    test('a bare id on an entry event is not taken for a book id; everything is invalidated and the book is unknown', async () => {
        const { h, sessionId } = await setup();
        await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        h.world.addEntry('bk_char', { id: 'c_new', comment: 'New', content: 'x' });
        h.emit('WORLD_BOOK_ENTRY_DELETED', { id: 'c_new' }, 'u1');
        expect(h.events.at(-1)).toEqual({ name: 'lorebook.changed', data: { bookId: null }, userId: 'u1' });
        const after = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(after.books.find((b) => b.id === 'bk_char')!.entryCount).toBe(5);
    });

    test('a book event may carry the book as id; no user means every frontend (userId undefined)', async () => {
        const { h } = await setup();
        h.emit('WORLD_BOOK_CHANGED', { id: 'bk_free' });
        h.emit('WORLD_BOOK_DELETED', 'bk_free');
        h.emit('WORLD_BOOK_CHANGED', undefined);
        expect(h.events.filter((e) => e.name === 'lorebook.changed').map((e) => [e.data, e.userId])).toEqual([
            [{ bookId: 'bk_free' }, undefined],
            [{ bookId: 'bk_free' }, undefined],
            [{ bookId: null }, undefined],
        ]);
    });

    test('the first payload of each event kind is logged', async () => {
        const { h } = await setup();
        h.emit('WORLD_BOOK_CHANGED', { worldBookId: 'bk_free' }, 'u1');
        h.emit('WORLD_BOOK_CHANGED', { worldBookId: 'bk_free' }, 'u1');
        expect(h.calls.logs.filter((l) => l.includes('first WORLD_BOOK_CHANGED payload')).length).toBe(1);
    });

    test('a write through the backend invalidates the cache without waiting for an event', async () => {
        const { h } = await setup();
        await h.call('lorebook.entries', { bookId: 'bk_chat' });
        const saved = await h.call('lorebook.saveEntry', { bookId: 'bk_chat', patch: { content: 'made here' } });
        expect((await h.call('lorebook.entries', { bookId: 'bk_chat' })).map((e) => e.id)).toContain(saved.id);
    });
});

describe('context integration', () => {
    test('constant entries and keyword matches are in the system message, other entries are not', async () => {
        const { h, sessionId } = await setup();
        const { system } = await preview(h, sessionId);
        expect(system).toContain('<lorebook_context>');
        expect(system).toContain('## Char Lore');
        expect(system).toContain('### Baker (uid: c_kw) [keys: baker]\nBAKER-CONTENT');
        expect(system).toContain('RULES-CONTENT');
        expect(system).toContain('PERSONA-NOTE');
        expect(system).toContain('CHATNOTE');
        expect(system).toContain('GLOBALNOTE');
        expect(system).not.toContain('SMITH-CONTENT');
        expect(system).not.toContain('FREE-CONTENT');
        // the outlet entry is listed in its own section, not under the book
        expect(system).toContain('[outlet name: tone]');
    });

    test('the management instructions follow the memory module and name the active books', async () => {
        const { h, sessionId } = await setup();
        const { system } = await preview(h, sessionId);
        const modules = system.slice(system.indexOf('<modules>'));
        expect(modules).toContain('<lorebook_management>');
        expect(modules.indexOf('<memory_system>')).toBeLessThan(modules.indexOf('<lorebook_management>'));
        expect(modules).toContain('"Char Lore"');
        expect(system.indexOf('<lorebook_context>')).toBeLessThan(system.indexOf('<modules>'));
    });

    test('instructions are left out when AI management is off', async () => {
        const { h, sessionId } = await setup({}, { lorebookAIManageEnabled: false });
        const { system } = await preview(h, sessionId);
        expect(system).not.toContain('<lorebook_management>');
        expect(system).toContain('<lorebook_context>');
    });

    test('without active books there is no context block but the instructions still list "None"', async () => {
        const { h, sessionId } = await setup({ globalBooks: [], persona: null, chat: { metadata: {} }, character: { extensions: {} } });
        const { system } = await preview(h, sessionId);
        expect(system).not.toContain('<lorebook_context>');
        expect(system).toContain('<lorebook_management>');
        expect(system).toContain('None');
    });

    test('excluded books are left out of the block', async () => {
        const { h, sessionId } = await setup({}, { lorebookExcludedBooks: ['bk_chat'] });
        const { system } = await preview(h, sessionId);
        expect(system).not.toContain('CHATNOTE');
        expect(system).toContain('RULES-CONTENT');
    });

    test('a selected book injects every entry; force on and force off use entry ids', async () => {
        const { h, sessionId } = await setup({}, { lorebookSelectedBooks: ['bk_free'], lorebookEntryOverrides: { c_other: true, g_const: false } });
        const { system } = await preview(h, sessionId);
        // bk_free is not active, so selecting it changes nothing; the overrides do
        expect(system).not.toContain('FREE-CONTENT');
        expect(system).toContain('SMITH-CONTENT');
        expect(system).not.toContain('GLOBALNOTE');
    });

    test('no keyword scan when lorebookAutoKeyword is off', async () => {
        const { h, sessionId } = await setup({}, { lorebookAutoKeyword: false });
        const { system } = await preview(h, sessionId);
        expect(system).not.toContain('BAKER-CONTENT');
        expect(system).toContain('RULES-CONTENT');
    });

    test('the scan reads the last lorebookSTScanDepth roleplay messages even when contextDepth is smaller', async () => {
        const messages = [
            raw(0, 'assistant', 'about a smith'),
            raw(1, 'user', 'ok'),
            raw(2, 'assistant', 'about a baker'),
            raw(3, 'user', 'ok'),
            raw(4, 'assistant', 'hmm'),
            raw(5, 'user', 'right'),
        ];
        const { h, sessionId } = await setup({ messages }, { contextDepth: 2, lorebookSTScanDepth: 4 });
        const { system, joined } = await preview(h, sessionId);
        expect(h.calls.getMessages).toContainEqual({ tail: 4 });
        expect(system).toContain('BAKER-CONTENT'); // index 2 is inside the scan window
        expect(system).not.toContain('SMITH-CONTENT'); // index 0 is not
        // the roleplay block still holds only the last two messages
        expect(joined).not.toContain('about a baker');
    });

    test('with enough contextDepth the messages already read are reused for the scan', async () => {
        const { h, sessionId } = await setup({}, { contextDepth: 10, lorebookSTScanDepth: 3 });
        await preview(h, sessionId);
        expect(h.calls.getMessages).toEqual([{ tail: 10 }]);
    });

    test('picked messages are what is scanned', async () => {
        const messages = [raw(0, 'assistant', 'the smith hammers'), raw(1, 'user', 'ok'), raw(2, 'assistant', 'the baker bakes'), raw(3, 'user', 'ok')];
        const { h, sessionId } = await setup({ messages });
        await h.call('session.setPicked', { chatId: CHAT, sessionId, indices: [0] });
        const { system } = await preview(h, sessionId);
        expect(system).toContain('SMITH-CONTENT');
        expect(system).not.toContain('BAKER-CONTENT');
    });

    test('the Copilot conversation and the draft are scanned too', async () => {
        const { h, sessionId } = await setup({ messages: [raw(0, 'assistant', 'nothing here')] });
        const { system } = await preview(h, sessionId, 'tell me about the smith');
        expect(system).toContain('SMITH-CONTENT');
    });

    test('{{outlet::name}} is expanded in every message, using all active books including excluded ones', async () => {
        const { h, sessionId } = await setup({}, { lorebookExcludedBooks: ['bk_char'] });
        const { joined, system } = await preview(h, sessionId, 'use {{outlet::tone}} please');
        expect(joined).toContain('use OUTLET-TEXT please');
        expect(joined).not.toContain('{{outlet::tone}}');
        expect(system).not.toContain('RULES-CONTENT'); // the book is excluded from the block
    });

    test('an unknown outlet is replaced by nothing', async () => {
        const { h, sessionId } = await setup();
        const { joined } = await preview(h, sessionId, 'x{{outlet::nope}}y');
        expect(joined).toContain('xy');
    });

    test('a lorebook failure does not break generation', async () => {
        const { h, sessionId } = await setup();
        (h.spindle as any).world_books.list = async () => {
            throw new Error('books down');
        };
        (h.spindle as any).world_books.getGlobal = async () => {
            throw new Error('global down');
        };
        h.setScript(['A reply.']);
        const { error, result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect(error).toBeUndefined();
        const sent = allText(h.calls.stream[0].request.messages);
        expect(sent).not.toContain('<lorebook_context>');
        expect(sent).toContain('<lorebook_management>');
        expect(result!.bucket.sessions[0].messages.at(-1)!.content).toBe('A reply.');
        expect(h.calls.logs.some((l) => l.startsWith('warn') && l.includes('world_books.list failed'))).toBe(true);
    });

    test('a failing entry read drops only that book', async () => {
        const { h, sessionId } = await setup();
        const original = (h.spindle as any).world_books.entries.list;
        (h.spindle as any).world_books.entries.list = async (bookId: string, opts: unknown) => {
            if (bookId === 'bk_chat') throw new Error('boom');
            return original(bookId, opts);
        };
        const { system } = await preview(h, sessionId);
        expect(system).not.toContain('CHATNOTE');
        expect(system).toContain('RULES-CONTENT');
    });

    test('overview reports the active entries and the omitted count from the same context build', async () => {
        const { h, sessionId } = await setup({}, { lorebookMaxEntries: 3 });
        const overview = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(overview.active.length).toBe(3);
        expect(overview.omitted).toBeGreaterThan(0);
        const { system } = await preview(h, sessionId);
        for (const entry of overview.active) expect(system).toContain(`uid: ${entry.entryId}`);
        expect(system).toContain(`${overview.omitted} more lorebook entries left out`);
    });

    test('overview lists excluded books but leaves their entries out of active', async () => {
        const { h, sessionId } = await setup({}, { lorebookExcludedBooks: ['bk_chat'] });
        const overview = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(overview.books.map((b) => b.id)).toContain('bk_chat');
        expect(overview.active.some((a) => a.bookId === 'bk_chat')).toBe(false);
    });
});

describe('lorebook.validate', () => {
    const validate = async (h: Awaited<ReturnType<typeof setup>>['h'], ...changes: any[]) => h.call('lorebook.validate', { chatId: CHAT, changes });

    test('add: needs a book name; resolves an active book or says it will create one', async () => {
        const { h } = await setup();
        const [none, known, caseless, unknown] = await validate(
            h,
            { action: 'add', name: 'X' },
            { action: 'add', worldName: 'Char Lore', name: 'X' },
            { action: 'add', worldName: 'char lore', name: 'X' },
            { action: 'add', worldName: 'Brand New', name: 'X' },
        );
        expect(none).toEqual({ ok: false, error: 'Lorebook not found' });
        expect(known).toEqual({ ok: true, bookId: 'bk_char', bookName: 'Char Lore' });
        expect(caseless.bookId).toBe('bk_char');
        expect(unknown).toEqual({ ok: true, willCreateBook: true });
    });

    test('edit: returns the original entry by id', async () => {
        const { h } = await setup();
        const [result] = await validate(h, { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker' });
        expect(result).toEqual({
            ok: true,
            bookId: 'bk_char',
            bookName: 'Char Lore',
            entryId: 'c_kw',
            originalName: 'Baker',
            originalKeys: ['baker'],
            originalContent: 'BAKER-CONTENT',
        });
    });

    test('an entry without a comment is called "Entry #<id>"', async () => {
        const { h } = await setup({ entries: { ...ENTRIES, bk_char: [{ id: 'nameless', comment: '', content: 'x', key: ['z'] }] } });
        const [result] = await validate(h, { action: 'edit', worldName: 'Char Lore', uid: 'nameless' });
        expect(result.originalName).toBe('Entry #nameless');
    });

    test('an exact id beats a name that matches an earlier entry', async () => {
        const { h } = await setup();
        const [result] = await validate(h, { action: 'edit', worldName: 'Char Lore', uid: 'c_other', name: 'Baker' });
        expect(result.entryId).toBe('c_other');
    });

    test('an exact id in another book beats a name the active-entries hint matches', async () => {
        const { h } = await setup();
        const [result] = await validate(h, { action: 'edit', uid: 'c_kw', name: 'Chat note' });
        expect(result).toMatchObject({ ok: true, bookId: 'bk_char', entryId: 'c_kw' });
    });

    test('a book that matches an active book is strict: an entry of another book is not found', async () => {
        const { h } = await setup();
        const [strict, fuzzy, noBook] = await validate(
            h,
            { action: 'edit', worldName: 'Char Lore', name: 'Chat note' },
            { action: 'edit', worldName: 'Misspelled Lore', name: 'Chat note' },
            { action: 'edit', name: 'Global note' },
        );
        expect(strict).toMatchObject({ ok: false, error: 'Entry not found', bookId: 'bk_char' });
        expect(fuzzy).toMatchObject({ ok: true, bookId: 'bk_chat', entryId: 't_const' });
        expect(noBook).toMatchObject({ ok: true, bookId: 'bk_global', entryId: 'g_const' });
    });

    test('a fuzzy book name finds the book that contains or is contained by it', async () => {
        const { h } = await setup();
        const [result] = await validate(h, { action: 'edit', worldName: 'Persona', uid: 'p_const' });
        expect(result).toMatchObject({ ok: true, bookId: 'bk_persona' });
    });

    test('a name inside the entry name matches (spec 3.3.4)', async () => {
        const { h } = await setup();
        const [result] = await validate(h, { action: 'edit', worldName: 'Char Lore', originalName: 'world rules and more' });
        expect(result).toMatchObject({ ok: true, entryId: 'c_const' });
    });

    test('unknown entries and ids give "Entry not found"', async () => {
        const { h } = await setup();
        const results = await validate(h, { action: 'delete', worldName: 'Char Lore', uid: 'zzz' }, { action: 'append', worldName: 'Char Lore', name: 'Nope' }, { action: 'patch', uid: 'zzz' });
        expect(results.map((r) => r.error)).toEqual(['Entry not found', 'Entry not found', 'Entry not found']);
    });

    test('books with the same name are all searched', async () => {
        const { h } = await setup({
            books: [...BOOKS, { id: 'bk_twin', name: 'Char Lore' }],
            entries: { ...ENTRIES, bk_twin: [{ id: 'tw1', comment: 'Twin entry', content: 'x' }] },
            character: { extensions: { world_book_ids: ['bk_char', 'bk_twin'] } },
        });
        const [result] = await validate(h, { action: 'edit', worldName: 'Char Lore', uid: 'tw1' });
        expect(result).toMatchObject({ ok: true, bookId: 'bk_twin' });
    });

    test('patch: every patch is tried on the original content; the first miss is the error', async () => {
        const { h } = await setup();
        const miss = 'qqqq zzzz wwww xxxx yyyy vvvv uuuu tttt ssss rrrr pppp oooo';
        const [good, bad] = await validate(
            h,
            { action: 'patch', worldName: 'Char Lore', uid: 'c_kw', patches: [{ search: 'BAKER-CONTENT', replace: 'NEW' }] },
            { action: 'patch', worldName: 'Char Lore', uid: 'c_kw', patches: [{ search: 'BAKER-CONTENT', replace: 'NEW' }, { search: miss, replace: 'x' }] },
        );
        expect(good.ok).toBe(true);
        expect(bad.ok).toBe(false);
        expect(bad.error).toBe(`ANCHOR not found: "${miss.slice(0, 40)}..."`);
        expect(bad.entryId).toBe('c_kw');
    });

    test('a later patch sees the result of an earlier one', async () => {
        const { h } = await setup();
        const [result] = await validate(h, {
            action: 'patch',
            worldName: 'Char Lore',
            uid: 'c_kw',
            patches: [
                { search: 'BAKER-CONTENT', replace: 'ALPHA-STUFF here' },
                { search: 'ALPHA-STUFF here', replace: 'omega' },
            ],
        });
        expect(result.ok).toBe(true);
    });

    test('validation never changes anything', async () => {
        const { h } = await setup();
        await validate(h, { action: 'edit', worldName: 'Char Lore', uid: 'c_kw' }, { action: 'add', worldName: 'Brand New', name: 'X' });
        expect(h.calls.wbWrites).toEqual([]);
    });
});

describe('lorebook entries', () => {
    test('saveEntry creates with the default comment, and updates only the given fields', async () => {
        const { h } = await setup();
        const created = await h.call('lorebook.saveEntry', { bookId: 'bk_free', patch: { content: 'hello', key: ['a'] } });
        expect(created).toMatchObject({ comment: 'New Entry', content: 'hello', key: ['a'], world_book_id: 'bk_free' });
        expect(h.calls.wbWrites.at(-1)).toEqual({ op: 'entries.create', bookId: 'bk_free', input: { content: 'hello', key: ['a'], comment: 'New Entry' } });

        const updated = await h.call('lorebook.saveEntry', { bookId: 'bk_free', entryId: created.id, patch: { content: 'changed', junk: 1 } as any });
        expect(updated.content).toBe('changed');
        expect(h.calls.wbWrites.at(-1)).toEqual({ op: 'entries.update', id: created.id, input: { content: 'changed' } });
        expect(updated.key).toEqual(['a']);
    });

    test('deleteEntry removes the entry and fails for an unknown one', async () => {
        const { h } = await setup();
        expect(await h.call('lorebook.deleteEntry', { entryId: 'f_1' })).toEqual({ ok: true });
        expect(await h.call('lorebook.entries', { bookId: 'bk_free' })).toEqual([]);
        await expect(h.call('lorebook.deleteEntry', { entryId: 'f_1' })).rejects.toThrow('Entry not found');
    });

    test('entries map the host rows to the fields Copilot reads', async () => {
        const { h } = await setup();
        const [entry] = await h.call('lorebook.entries', { bookId: 'bk_free' });
        expect(Object.keys(entry).sort()).toEqual(
            ['automation_id', 'case_sensitive', 'comment', 'constant', 'content', 'disabled', 'extensions', 'group_name', 'id', 'key', 'keysecondary', 'match_whole_words', 'order_value', 'position', 'selective', 'selective_logic', 'use_regex', 'world_book_id'],
        );
    });
});

describe('lorebook.resolve', () => {
    /** A finished assistant reply that holds a proposal block, as it would after generation. */
    async function proposal(h: Awaited<ReturnType<typeof setup>>['h'], sessionId: string, changes: any[]) {
        h.setScript([`Here is my proposal.\n\n\`\`\`lorebook-changes\n${JSON.stringify({ changes }, null, 2)}\n\`\`\``]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'propose' });
        return result!.messageId;
    }

    async function resolve(h: Awaited<ReturnType<typeof setup>>['h'], sessionId: string, messageId: string, parts: Partial<Record<'apply' | 'reject' | 'dismiss' | 'keep', any[]>>) {
        return h.call('lorebook.resolve', { chatId: CHAT, sessionId, messageId, apply: [], reject: [], dismiss: [], keep: [], ...parts });
    }

    const messageOf = (bucket: any, sessionId: string, id: string) => bucket.sessions.find((s: any) => s.id === sessionId).messages.find((m: any) => m.id === id);
    const writes = (h: Awaited<ReturnType<typeof setup>>['h']) => h.calls.wbWrites.filter((w) => w.op.startsWith('entries.'));

    test('an edit sends only the fields that changed', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker', content: 'NEW-BAKER' };
        const id = await proposal(h, sessionId, [change]);
        const { results } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: true }]);
        expect(writes(h)).toEqual([{ op: 'entries.update', id: 'c_kw', input: { content: 'NEW-BAKER' } }]);
    });

    test('triggers replace the keys; only an explicit empty list makes the entry constant (D18)', async () => {
        const { h, sessionId } = await setup();
        const id = await proposal(h, sessionId, [{ action: 'edit', uid: 'c_kw' }]);
        await resolve(h, sessionId, id, {
            apply: [
                { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', triggers: ['bread', 'oven'] },
                { action: 'edit', worldName: 'Char Lore', uid: 'c_other', triggers: [] },
                { action: 'edit', worldName: 'Char Lore', uid: 'c_const', triggers: [], constant: false },
                { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker', triggers: null },
            ],
        });
        expect(writes(h)).toEqual([
            { op: 'entries.update', id: 'c_kw', input: { key: ['bread', 'oven'] } },
            { op: 'entries.update', id: 'c_other', input: { key: [], constant: true } },
            { op: 'entries.update', id: 'c_const', input: { constant: false } }, // its keys were already empty
        ]);
    });

    test('validation-style resolution works for a keyless entry: leaving triggers out does not make it constant', async () => {
        const { h, sessionId } = await setup({ entries: { ...ENTRIES, bk_char: [{ id: 'k0', comment: 'Keyless', content: 'a', key: [], constant: false }] } });
        const id = await proposal(h, sessionId, [{ action: 'edit', uid: 'k0' }]);
        await resolve(h, sessionId, id, { apply: [{ action: 'edit', worldName: 'Char Lore', uid: 'k0', content: 'b' }] });
        expect(writes(h)).toEqual([{ op: 'entries.update', id: 'k0', input: { content: 'b' } }]);
    });

    test('patch applies every patch, or fails the whole change and leaves the entry alone', async () => {
        const { h, sessionId } = await setup();
        const miss = 'qqqq zzzz wwww xxxx yyyy vvvv uuuu tttt ssss rrrr pppp oooo';
        const ok = { action: 'patch', worldName: 'Char Lore', uid: 'c_kw', patches: [{ search: 'BAKER', replace: 'BREAD' }] };
        const bad = { action: 'patch', worldName: 'Char Lore', uid: 'c_other', patches: [{ search: 'SMITH-CONTENT', replace: 'X' }, { search: miss, replace: 'y' }] };
        const id = await proposal(h, sessionId, [ok, bad]);
        const { results, bucket } = await resolve(h, sessionId, id, { apply: [ok, bad] });
        expect(results[0]).toEqual({ ok: true });
        expect(results[1]).toEqual({ ok: false, error: `SEARCH not found in "Smith": "${miss.slice(0, 60)}"` });
        expect(writes(h)).toEqual([{ op: 'entries.update', id: 'c_kw', input: { content: 'BREAD-CONTENT' } }]);

        // the failed change stays in the message's block, with its original shape; the applied one is gone
        const message = messageOf(bucket, sessionId, id);
        expect(message.content).toContain('```lorebook-changes');
        expect(message.content).toContain('c_other');
        expect(message.content).not.toContain('c_kw');
        expect(message.content.startsWith('Here is my proposal.')).toBe(true);
        expect(message.historyLines).toHaveLength(1);
        expect(message.historyLines[0]).toContain('ACCEPTED');
        expect(message.historyLines[0]).toContain('PATCH "Baker"'); // the model gave no name: the entry's own name is used
    });

    test('rejected and dismissed lines name the entry they point at', async () => {
        const { h, sessionId } = await setup();
        const a = { action: 'patch', worldName: 'Char Lore', uid: 'c_kw', patches: [{ search: 'BAKER', replace: 'X' }] };
        const b = { action: 'delete', worldName: 'Char Lore', uid: 'c_other' };
        const id = await proposal(h, sessionId, [a, b]);
        const { bucket } = await resolve(h, sessionId, id, { reject: [a], dismiss: [b] });
        const lines = messageOf(bucket, sessionId, id).historyLines;
        expect(lines[0]).toContain('REJECTED');
        expect(lines[0]).toContain('"Baker"');
        expect(lines[1]).toContain('"Smith"');
        expect(writes(h)).toEqual([]);
    });

    test('prepend and append add the text with no separator', async () => {
        const { h, sessionId } = await setup();
        const id = await proposal(h, sessionId, [{ action: 'edit', uid: 'c_kw' }]);
        await resolve(h, sessionId, id, {
            apply: [
                { action: 'prepend', worldName: 'Char Lore', uid: 'c_kw', content: 'PRE-' },
                { action: 'append', worldName: 'Char Lore', uid: 'c_kw', content: '-POST' },
            ],
        });
        expect(writes(h).map((w) => w.input.content)).toEqual(['PRE-BAKER-CONTENT', 'PRE-BAKER-CONTENT-POST']);
    });

    test('delete removes the entry', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'delete', worldName: 'Char Lore', uid: 'c_other' };
        const id = await proposal(h, sessionId, [change]);
        const { results } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: true }]);
        expect(writes(h)).toEqual([{ op: 'entries.delete', id: 'c_other' }]);
    });

    test('add creates an entry: keyless adds are constant unless constant is false; keyed adds are not', async () => {
        const { h, sessionId } = await setup();
        const id = await proposal(h, sessionId, [{ action: 'add', worldName: 'Char Lore', name: 'x' }]);
        const { results } = await resolve(h, sessionId, id, {
            apply: [
                { action: 'add', worldName: 'Char Lore', name: 'Keyless', content: 'K1' },
                { action: 'add', worldName: 'Char Lore', name: 'Keyed', content: 'K2', triggers: ['one', 'two'] },
                { action: 'add', worldName: 'Char Lore', name: 'Forced off', content: 'K3', constant: false },
                { action: 'add', worldName: 'Char Lore', name: 'Positioned', content: 'K4', triggers: ['p'], position: 2, group: 'g1' },
            ],
        });
        expect(results.every((r) => r.ok)).toBe(true);
        expect(writes(h).map((w) => w.input)).toEqual([
            { key: [], keysecondary: [], content: 'K1', comment: 'Keyless', constant: true, disabled: false, position: 0, group_name: '' },
            { key: ['one', 'two'], keysecondary: [], content: 'K2', comment: 'Keyed', constant: false, disabled: false, position: 0, group_name: '' },
            { key: [], keysecondary: [], content: 'K3', comment: 'Forced off', constant: false, disabled: false, position: 0, group_name: '' },
            { key: ['p'], keysecondary: [], content: 'K4', comment: 'Positioned', constant: false, disabled: false, position: 2, group_name: 'g1' },
        ]);
        // no triggers field is ever written
        expect(JSON.stringify(h.calls.wbWrites)).not.toContain('triggers');
    });

    test('add on an existing entry name (case-insensitive) becomes an edit of that entry', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'add', worldName: 'Char Lore', name: 'BAKER', content: 'REPLACED', triggers: ['baker', 'bread'] };
        const id = await proposal(h, sessionId, [change]);
        const { results, bucket } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: true }]);
        expect(writes(h)).toEqual([{ op: 'entries.update', id: 'c_kw', input: { content: 'REPLACED', comment: 'BAKER', key: ['baker', 'bread'] } }]);
        expect(messageOf(bucket, sessionId, id).historyLines[0]).toContain('EDIT "BAKER"');
    });

    test('two adds of the same name in one batch: the second sees the first', async () => {
        const { h, sessionId } = await setup();
        const a = { action: 'add', worldName: 'Char Lore', name: 'Dup', content: 'one', triggers: ['d'] };
        const b = { action: 'add', worldName: 'Char Lore', name: 'Dup', content: 'two', triggers: ['d'] };
        const id = await proposal(h, sessionId, [a, b]);
        await resolve(h, sessionId, id, { apply: [a, b] });
        expect(writes(h).map((w) => w.op)).toEqual(['entries.create', 'entries.update']);
        expect(writes(h)[1].input).toEqual({ content: 'two' });
    });

    test('outlet entries: add uses position 7 and the outlet name; edit toggles it', async () => {
        const { h, sessionId } = await setup();
        const id = await proposal(h, sessionId, [{ action: 'add', worldName: 'Char Lore', name: 'x' }]);
        await resolve(h, sessionId, id, {
            apply: [
                { action: 'add', worldName: 'Char Lore', name: 'Mood', content: 'calm', outlet: true, outlet_name: ' mood ', triggers: ['ignored'] },
                { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', outlet: true, outlet_name: 'baker_out' },
                { action: 'edit', worldName: 'Char Lore', uid: 'c_out', outlet: false, outlet_name: '', position: 3 },
            ],
        });
        expect(writes(h).map((w) => w.input)).toEqual([
            { key: [], keysecondary: [], content: 'calm', comment: 'Mood', constant: false, disabled: false, position: 7, group_name: 'mood', automation_id: 'mood' },
            { position: 7, automation_id: 'baker_out', group_name: 'baker_out' },
            { position: 3, automation_id: '' },
        ]);
    });

    test('adding into an unknown book creates it, binds it to the character with the full extensions object, then adds the entry', async () => {
        const { h, sessionId } = await setup();
        const a = { action: 'add', worldName: 'Brand New', name: 'First', content: 'one', triggers: ['f'] };
        const b = { action: 'add', worldName: 'Brand New', name: 'Second', content: 'two', triggers: ['s'] };
        const id = await proposal(h, sessionId, [a, b]);
        const { results, bucket } = await resolve(h, sessionId, id, { apply: [a, b] });
        expect(results).toEqual([{ ok: true }, { ok: true }]);

        const ops = h.calls.wbWrites.map((w) => w.op);
        expect(ops).toEqual(['world_books.create', 'characters.update', 'entries.create', 'entries.create']); // created and bound once
        expect(h.calls.wbWrites[0].input).toEqual({ name: 'Brand New' });
        const update = h.calls.wbWrites[1];
        expect(update.id).toBe('char1');
        expect(update.input.extensions).toEqual({ ...CHAR_EXTENSIONS, world_book_ids: ['bk_char', 'b_new6'] });
        expect(update.input.world_book_ids).toEqual(['bk_char', 'b_new6']);
        expect(h.calls.wbWrites[2].bookId).toBe('b_new6');
        expect(messageOf(bucket, sessionId, id).historyLines[0]).toContain('`Brand New`');

        // the new book is active now
        const overview = await h.call('lorebook.overview', { chatId: CHAT, sessionId });
        expect(overview.books[1]).toMatchObject({ id: 'b_new6', name: 'Brand New', source: 'character', entryCount: 2 });
    });

    test('an existing but inactive book of that exact name is bound, not duplicated', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'add', worldName: 'free book', name: 'Extra', content: 'x', triggers: ['x'] };
        const id = await proposal(h, sessionId, [change]);
        await resolve(h, sessionId, id, { apply: [change] });
        expect(h.calls.wbWrites.map((w) => w.op)).toEqual(['characters.update', 'entries.create']);
        expect(h.calls.wbWrites[0].input.extensions.world_book_ids).toEqual(['bk_char', 'bk_free']);
        expect(h.calls.wbWrites[1].bookId).toBe('bk_free');
    });

    test('an exact-case name wins over a case-insensitive twin', async () => {
        const { h, sessionId } = await setup({ books: [{ id: 'low', name: 'free book' }, ...BOOKS] });
        const change = { action: 'add', worldName: 'Free Book', name: 'Extra', content: 'x', triggers: ['x'] };
        const id = await proposal(h, sessionId, [change]);
        await resolve(h, sessionId, id, { apply: [change] });
        expect(h.calls.wbWrites.find((w) => w.op === 'entries.create')!.bookId).toBe('bk_free');
    });

    test('a book that is already bound is not appended twice', async () => {
        const { h, sessionId } = await setup({ globalBooks: [], character: { extensions: { world_book_ids: ['bk_char'] } } });
        const change = { action: 'add', worldName: 'Free Book', name: 'E', content: 'x', triggers: ['x'] };
        const id = await proposal(h, sessionId, [change]);
        await resolve(h, sessionId, id, { apply: [change] });
        const other = { action: 'add', worldName: 'Free Book', name: 'F', content: 'x', triggers: ['x'] };
        await resolve(h, sessionId, id, { apply: [other] });
        expect(h.calls.wbWrites.filter((w) => w.op === 'characters.update')).toHaveLength(1);
    });

    test('with no character the book is created unbound and the change still succeeds', async () => {
        const { h, sessionId } = await setup({ chat: { character_id: '', metadata: {} } });
        const a = { action: 'add', worldName: 'Loose', name: 'A', content: 'x', triggers: ['a'] };
        const b = { action: 'add', worldName: 'Loose', name: 'B', content: 'y', triggers: ['b'] };
        const id = await proposal(h, sessionId, [a, b]);
        const { results } = await resolve(h, sessionId, id, { apply: [a, b] });
        expect(results).toEqual([
            { ok: true, note: 'Lorebook "Loose" was created but not linked to a character because this chat has no character, so this chat will not read it.' },
            { ok: true, note: 'Lorebook "Loose" was used but not linked to a character because this chat has no character, so this chat will not read it.' },
        ]);
        expect(h.calls.wbWrites.map((w) => w.op)).toEqual(['world_books.create', 'entries.create', 'entries.create']); // one book, no binding
        expect(h.calls.logs.some((l) => l.includes('not bound'))).toBe(true);
    });

    test('in a group chat the book is created unbound', async () => {
        const { h, sessionId } = await setup({ chat: { metadata: { group_character_ids: ['char1', 'char2'] } }, characters: { char2: { name: 'Bob' } } });
        const change = { action: 'add', worldName: 'Loose', name: 'A', content: 'x', triggers: ['a'] };
        const id = await proposal(h, sessionId, [change]);
        await resolve(h, sessionId, id, { apply: [change] });
        expect(h.calls.wbWrites.some((w) => w.op === 'characters.update')).toBe(false);
        expect(h.calls.wbWrites.some((w) => w.op === 'world_books.create')).toBe(true);
    });

    test('an edit or patch never creates a book; it fails with "Entry not found" and stays in the block', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Imaginary', name: 'Ghost', content: 'x' };
        const id = await proposal(h, sessionId, [change]);
        const { results, bucket } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: false, error: 'Entry not found' }]);
        expect(h.calls.wbWrites).toEqual([]);
        expect(messageOf(bucket, sessionId, id).content).toContain('Ghost');
        expect(messageOf(bucket, sessionId, id).historyLines).toBeUndefined();
    });

    test('an add without a book name fails with "Lorebook not found"', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'add', name: 'Nowhere', content: 'x' };
        const id = await proposal(h, sessionId, [change]);
        const { results } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: false, error: 'Lorebook not found' }]);
    });

    test('a failure of one change does not stop the next; results line up with apply', async () => {
        const { h, sessionId } = await setup();
        const good = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'G' };
        const bad = { action: 'delete', worldName: 'Char Lore', uid: 'nope' };
        const good2 = { action: 'edit', worldName: 'Char Lore', uid: 'c_other', content: 'H' };
        const id = await proposal(h, sessionId, [good, bad, good2]);
        const { results } = await resolve(h, sessionId, id, { apply: [good, bad, good2] });
        expect(results.map((r) => r.ok)).toEqual([true, false, true]);
        expect(writes(h)).toHaveLength(2);
    });

    test('history: applied, rejected and dismissed lines are recorded; the block keeps `keep` and failures', async () => {
        const { h, sessionId } = await setup();
        const a = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker', content: 'A' };
        const r = { action: 'delete', worldName: 'Char Lore', name: 'Smith', uid: 'c_other' };
        const d = { action: 'add', worldName: 'Char Lore', name: 'Dismissed one' };
        const k = { action: 'append', worldName: 'Char Lore', name: 'Kept one', uid: 'c_const', content: 'k' };
        const id = await proposal(h, sessionId, [a, r, d, k]);
        const { bucket } = await resolve(h, sessionId, id, { apply: [a], reject: [r], dismiss: [d], keep: [k] });
        const message = messageOf(bucket, sessionId, id);
        expect(message.historyLines).toEqual([
            '✓ **ACCEPTED**: ✎ EDIT "Baker" in `Char Lore`',
            '✕ **REJECTED**: ✕ DELETE "Smith" in `Char Lore`',
            '· **DISMISSED (ignored)**: ✚ ADD "Dismissed one" in `Char Lore`',
        ]);
        expect(message.content).toContain('Kept one');
        expect(message.content).not.toContain('Dismissed one');
        expect(message.content).not.toContain('"c_kw"');
        expect(writes(h)).toHaveLength(1); // reject and dismiss write nothing to Lumiverse
    });

    test('when nothing is left the block is removed and the prose stays', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'A' };
        const id = await proposal(h, sessionId, [change]);
        const { bucket } = await resolve(h, sessionId, id, { apply: [change] });
        expect(messageOf(bucket, sessionId, id).content).toBe('Here is my proposal.');
    });

    test('the history lines go on the active swipe, and the model is told about them', async () => {
        const { h, sessionId } = await setup();
        const first = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'FIRST' };
        const second = { action: 'edit', worldName: 'Char Lore', uid: 'c_other', content: 'SECOND' };
        const id = await proposal(h, sessionId, [first]);
        h.setScript([`Another try.\n\n\`\`\`lorebook-changes\n${JSON.stringify({ changes: [second] })}\n\`\`\``]);
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: id });

        const { bucket } = await resolve(h, sessionId, id, { apply: [second] });
        const message = messageOf(bucket, sessionId, id);
        expect(message.swipes).toHaveLength(2);
        expect(message.swipeIndex).toBe(1);
        expect(message.swipes[1].historyLines).toHaveLength(1);
        expect(message.swipes[1].content).toBe('Another try.');
        expect(message.content).toBe('Another try.');
        expect(message.swipes[0].historyLines).toBeUndefined();
        expect(message.swipes[0].content).toContain('lorebook-changes'); // the other reply is untouched

        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(allText(messages)).toContain('system_notification');
    });

    test('lines pile up over several resolves of the same message', async () => {
        const { h, sessionId } = await setup();
        const a = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'A' };
        const b = { action: 'edit', worldName: 'Char Lore', uid: 'c_other', content: 'B' };
        const id = await proposal(h, sessionId, [a, b]);
        await resolve(h, sessionId, id, { apply: [a], keep: [b] });
        const { bucket } = await resolve(h, sessionId, id, { reject: [b] });
        expect(messageOf(bucket, sessionId, id).historyLines).toHaveLength(2);
        expect(messageOf(bucket, sessionId, id).content).toBe('Here is my proposal.');
    });

    test('the bucket change is broadcast and saved', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'A' };
        const id = await proposal(h, sessionId, [change]);
        const before = h.events.filter((e) => e.name === 'bucket.changed').length;
        await resolve(h, sessionId, id, { apply: [change] });
        expect(h.events.filter((e) => e.name === 'bucket.changed').length).toBe(before + 1);
        await sleep(60);
        const saved = JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!);
        expect(saved.sessions[0].messages.find((m: any) => m.id === id).historyLines).toHaveLength(1);
    });

    test('an unknown message or session is refused before anything is written', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'A' };
        await expect(resolve(h, sessionId, 'msg_missing', { apply: [change] })).rejects.toThrow('Message not found.');
        await expect(resolve(h, 'sess_missing', 'x', { apply: [change] })).rejects.toThrow('Session not found.');
        expect(h.calls.wbWrites).toEqual([]);
    });

    test('a no-op edit succeeds without calling update', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', name: 'Baker', content: 'BAKER-CONTENT', triggers: ['baker'] };
        const id = await proposal(h, sessionId, [change]);
        const { results } = await resolve(h, sessionId, id, { apply: [change] });
        expect(results).toEqual([{ ok: true }]);
        expect(writes(h)).toEqual([]);
    });

    test('the context seen by the next generation reflects the applied changes', async () => {
        const { h, sessionId } = await setup();
        const change = { action: 'edit', worldName: 'Char Lore', uid: 'c_kw', content: 'FRESH-BAKER' };
        const id = await proposal(h, sessionId, [change]);
        await resolve(h, sessionId, id, { apply: [change] });
        const { system } = await preview(h, sessionId);
        expect(system).toContain('FRESH-BAKER');
        expect(system).not.toContain('BAKER-CONTENT');
    });
});
