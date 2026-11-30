// Lorebook Manager in a host modal (spec §3.7, design "Frontend"). Left: the books active in this chat with a
// three-state toggle; right: the entries of the open book with Copilot-injection overrides, or one entry's detail.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { SpindleModalHandle } from 'lumiverse-spindle-types';
import type { ApiResult } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { LbEntry } from '../../shared/types';
import type { Controller } from '../controller';
import { effectiveValue } from '../lib/overrides';
import {
    BOOK_STATE_TITLES,
    SOURCE_LABELS,
    bookState,
    cycleBookState,
    entryIndicator,
    entryName,
    filterEntries,
    footerText,
    keyPreview,
    nextOverride,
    withBulkOverrides,
    withOverride,
} from '../lib/lorebook';
import { useAppState, useController } from './context';
import { Icon } from './icons';
import { LorebookEntryDetail } from './lorebook-entry-detail';
import { openHostModal } from './host-modal';
import { IconButton } from './ui';

type Overview = ApiResult<'lorebook.overview'>;
type Notice = { text: string; error: boolean } | null;

const PAGE = 300;
const SEARCH_DELAY_MS = 200;
const EVENT_DELAY_MS = 300;

/** What the Manager remembers between openings (spec: the open book and the search box). */
const remembered = { bookId: null as string | null, query: '' };
let current: SpindleModalHandle | null = null;

export function openLorebookManager(controller: Controller): void {
    if (current) return; // one Manager at a time; the host's close button or Escape closes it
    current = openHostModal(
        controller,
        { title: 'Lorebook Manager', width: 940, maxHeight: 760 },
        () => <LorebookManager />,
        () => {
            current = null;
        },
    );
}

function useDebounced<T>(value: T, delay: number): T {
    const [debounced, setDebounced] = useState(value);
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(value), delay);
        return () => clearTimeout(timer);
    }, [value, delay]);
    return debounced;
}

function LorebookManager() {
    const controller = useController();
    const state = useAppState();
    const { settings, chatId } = state;
    const sessionId = state.bucket?.activeSessionId ?? null;
    const { api } = controller.env;

    const [overview, setOverview] = useState<Overview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [bookId, setBookId] = useState<string | null>(remembered.bookId);
    const [entries, setEntries] = useState<LbEntry[] | null>(null);
    const [entriesError, setEntriesError] = useState<string | null>(null);
    const [detailId, setDetailId] = useState<string | null>(null);
    const [query, setQuery] = useState(remembered.query);
    const [limit, setLimit] = useState(PAGE);
    const [naming, setNaming] = useState<string | null>(null);
    const [notice, setNotice] = useState<Notice>(null);
    const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const overviewSeq = useRef(0);
    const entriesSeq = useRef(0);
    const search = useDebounced(query, SEARCH_DELAY_MS);
    const namingInput = useRef<HTMLInputElement>(null);
    const bookIdRef = useRef(bookId);
    bookIdRef.current = bookId;

    const notify = (text: string, isError = false) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current);
        setNotice({ text, error: isError });
        noticeTimer.current = setTimeout(() => setNotice(null), isError ? 8000 : 3500);
    };
    useEffect(() => () => noticeTimer.current && clearTimeout(noticeTimer.current), []);

    /** Reload the books and the "in context" list. Saved settings decide both, so unsaved edits are written first. */
    const refreshOverview = async (flush: boolean): Promise<void> => {
        const token = ++overviewSeq.current;
        if (flush) await controller.flushSettings();
        const target = controller.env.target();
        if (!target) {
            setOverview(null);
            return;
        }
        try {
            const result = await api.call('lorebook.overview', target);
            if (token !== overviewSeq.current || controller.store.get().chatId !== target.chatId) return;
            setOverview(result);
            setError(null);
        } catch (e) {
            if (token === overviewSeq.current) setError(errorMessage(e));
        }
    };

    const loadEntries = async (id: string): Promise<void> => {
        const token = ++entriesSeq.current;
        try {
            const result = await api.call('lorebook.entries', { bookId: id });
            if (token !== entriesSeq.current) return;
            setEntries(result);
            setEntriesError(null);
        } catch (e) {
            if (token === entriesSeq.current) setEntriesError(errorMessage(e));
        }
    };

    // Opening, and switching chat or session while the Manager is open.
    useEffect(() => {
        setOverview(null);
        void refreshOverview(true);
    }, [chatId, sessionId]);

    useEffect(() => {
        if (naming !== null) namingInput.current?.focus();
    }, [naming === null]);

    // The open book's entries.
    useEffect(() => {
        remembered.bookId = bookId;
        setEntries(null);
        setEntriesError(null);
        setDetailId(null);
        setLimit(PAGE);
        if (bookId) void loadEntries(bookId);
    }, [bookId, chatId]);

    useEffect(() => {
        remembered.query = search;
        setLimit(PAGE);
    }, [search]);

    // Lumiverse reported a world book change (also our own saves): refetch quietly, keep what is on screen meanwhile.
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let touched: Array<string | null> = [];
        const off = controller.env.rpc.onEvent('lorebook.changed', (data) => {
            touched.push((data as { bookId?: string | null } | null)?.bookId ?? null);
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                const ids = touched;
                touched = [];
                void refreshOverview(false);
                if (bookIdRef.current && ids.some((id) => id === null || id === bookIdRef.current)) void loadEntries(bookIdRef.current);
            }, EVENT_DELAY_MS);
        });
        return () => {
            off();
            if (timer) clearTimeout(timer);
        };
    }, [controller]);

    const globals = settings as unknown as Record<string, unknown>;
    const session = controller.env.activeSession();
    const autoKeyword = effectiveValue<boolean>(globals, session?.overrides, 'lorebookAutoKeyword') !== false;
    const books = overview?.books ?? [];
    const openBook = books.find((book) => book.id === bookId) ?? null;
    const activeIds = useMemo(
        () => new Set((overview?.active ?? []).filter((entry) => entry.bookId === bookId).map((entry) => entry.entryId)),
        [overview, bookId],
    );
    const shown = useMemo(() => filterEntries(entries ?? [], search), [entries, search]);
    const detailEntry = detailId ? (entries ?? []).find((entry) => entry.id === detailId) ?? null : null;

    // Settings the backend reads: write them, then recompute the overview.
    const changeSettings = (patch: Parameters<Controller['updateSettings']>[0]) => {
        controller.updateSettings(patch);
        void refreshOverview(true);
    };
    const cycleBook = (id: string) => {
        const next = cycleBookState(id, settings.lorebookSelectedBooks, settings.lorebookExcludedBooks);
        changeSettings({ lorebookSelectedBooks: next.selected, lorebookExcludedBooks: next.excluded });
    };
    const overrides = settings.lorebookEntryOverrides;
    const setOverrides = (next: Record<string, boolean>) => changeSettings({ lorebookEntryOverrides: next });

    const bulk = async (value: boolean | undefined) => {
        if (!entries || !openBook) return;
        if (value === undefined) {
            const ok = await controller.env.confirm({
                title: 'Reset overrides',
                message: `Reset all Copilot injection overrides for "${openBook.name}"?`,
                confirmLabel: 'Reset',
                danger: true,
            });
            if (!ok) return;
        }
        setOverrides(withBulkOverrides(overrides, entries, value));
    };

    const createEntry = async () => {
        const name = (naming ?? '').trim() || 'New Entry';
        if (!bookId) return;
        setNaming(null);
        try {
            const created = await api.call('lorebook.saveEntry', { bookId, patch: { comment: name } });
            setEntries((prev) => [...(prev ?? []), created]);
            setDetailId(created.id);
            void refreshOverview(false);
        } catch (e) {
            notify(`Could not create the entry: ${errorMessage(e)}`, true);
        }
    };

    return (
        <div class="lcp-lbm">
            <div class="lcp-lbm-bar">
                <label class="lcp-lbm-search">
                    <Icon name="search" size={14} />
                    <input
                        class="lcp-input"
                        type="search"
                        value={query}
                        placeholder="Search entries by name, keys, content…"
                        aria-label="Search entries"
                        onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
                    />
                </label>
            </div>
            <div class="lcp-lbm-body">
                <aside class="lcp-lbm-books" aria-label="Lorebooks">
                    <div class="lcp-lbm-sidehead">
                        <strong>Lorebooks</strong>
                        <IconButton icon="regen" size={14} class="lcp-small" title="Refresh" onClick={() => { void refreshOverview(true); if (bookId) void loadEntries(bookId); }} />
                    </div>
                    <div class="lcp-lbm-booklist">
                        {!chatId || !sessionId ? (
                            <p class="lcp-muted lcp-lbm-empty">Open a chat to see its lorebooks.</p>
                        ) : error ? (
                            <p class="lcp-error-text lcp-lbm-empty">{error}</p>
                        ) : !overview ? (
                            <p class="lcp-muted lcp-lbm-empty">Loading…</p>
                        ) : books.length === 0 ? (
                            <p class="lcp-muted lcp-lbm-empty">No active lorebooks found. Link one to the character, the persona or the chat, or make one global.</p>
                        ) : (
                            books.map((book) => {
                                const st = bookState(book.id, settings.lorebookSelectedBooks, settings.lorebookExcludedBooks);
                                const source = SOURCE_LABELS[book.source];
                                return (
                                    <div class={`lcp-lbm-book lcp-st-${st}${book.id === bookId ? ' lcp-open' : ''}`} key={book.id}>
                                        <button
                                            type="button"
                                            class="lcp-lbm-tri"
                                            title={BOOK_STATE_TITLES[st]}
                                            aria-label={`${book.name}: ${st}. ${BOOK_STATE_TITLES[st]}`}
                                            onClick={() => cycleBook(book.id)}
                                        >
                                            {st === 'selected' && <Icon name="check" size={12} />}
                                            {st === 'excluded' && <Icon name="x" size={12} />}
                                        </button>
                                        <button type="button" class="lcp-lbm-bookmain" aria-pressed={book.id === bookId} onClick={() => setBookId(book.id)}>
                                            <span class="lcp-lbm-bookname">{book.name}</span>
                                            <span class="lcp-lbm-bookmeta">
                                                {book.entryCount} {book.entryCount === 1 ? 'entry' : 'entries'}
                                                <span class={`lcp-badge lcp-src-${book.source}`} title={source.title}>{source.short}</span>
                                            </span>
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </aside>
                <section class="lcp-lbm-main">
                    {!openBook ? (
                        <div class="lcp-lbm-placeholder">
                            <Icon name="book" size={26} />
                            <span class="lcp-muted">Select a lorebook to view its entries</span>
                        </div>
                    ) : detailEntry ? (
                        <LorebookEntryDetail
                            key={detailEntry.id}
                            bookId={openBook.id}
                            bookName={openBook.name}
                            entry={detailEntry}
                            override={overrides[detailEntry.id]}
                            onOverride={(value) => setOverrides(withOverride(overrides, detailEntry.id, value))}
                            onSaved={(saved) => setEntries((prev) => (prev ?? []).map((entry) => (entry.id === saved.id ? saved : entry)))}
                            onDeleted={(id) => {
                                setEntries((prev) => (prev ?? []).filter((entry) => entry.id !== id));
                                setDetailId(null);
                                void refreshOverview(false);
                            }}
                            onBack={() => {
                                setDetailId(null);
                                void refreshOverview(false);
                            }}
                            notify={notify}
                        />
                    ) : (
                        <>
                            <div class="lcp-lbm-toolbar">
                                <strong class="lcp-lbm-label">
                                    {openBook.name} — {entries ? (search.trim() ? `${shown.length} of ${entries.length}` : entries.length) : '…'} {entries?.length === 1 ? 'entry' : 'entries'}
                                </strong>
                                <span class="lcp-spacer" />
                                <button type="button" class="lcp-btn lcp-small-btn" disabled={!entries?.length} onClick={() => void bulk(true)} title="Always send every entry of this book to Copilot">Force all on</button>
                                <button type="button" class="lcp-btn lcp-small-btn" disabled={!entries?.length} onClick={() => void bulk(false)} title="Never send any entry of this book to Copilot">Force all off</button>
                                <button type="button" class="lcp-btn lcp-small-btn" disabled={!entries?.length} onClick={() => void bulk(undefined)} title="Clear this book's overrides">Reset</button>
                                <button type="button" class="lcp-btn lcp-small-btn lcp-primary" disabled={!entries || naming !== null} onClick={() => setNaming('')}>
                                    <Icon name="plus" size={13} /> New entry
                                </button>
                            </div>
                            {naming !== null && (
                                <form
                                    class="lcp-lbm-naming"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        void createEntry();
                                    }}
                                    onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setNaming(null))}
                                >
                                    <input
                                        class="lcp-input"
                                        type="text"
                                        ref={namingInput}
                                        value={naming}
                                        placeholder="Entry name"
                                        aria-label="Name of the new entry"
                                        onInput={(e) => setNaming((e.target as HTMLInputElement).value)}
                                    />
                                    <button type="submit" class="lcp-btn lcp-primary">Create</button>
                                    <button type="button" class="lcp-btn lcp-ghostbtn" onClick={() => setNaming(null)}>Cancel</button>
                                </form>
                            )}
                            <div class="lcp-lbm-entries">
                                {entriesError ? (
                                    <p class="lcp-error-text lcp-lbm-empty">{entriesError}</p>
                                ) : !entries ? (
                                    <p class="lcp-muted lcp-lbm-empty">Loading…</p>
                                ) : shown.length === 0 ? (
                                    <p class="lcp-muted lcp-lbm-empty">{entries.length ? 'No entry matches the search.' : 'This lorebook has no entries yet.'}</p>
                                ) : (
                                    <>
                                        {shown.slice(0, limit).map((entry) => {
                                            const indicator = entryIndicator(entry, overrides[entry.id], activeIds.has(entry.id));
                                            const inContext = activeIds.has(entry.id);
                                            return (
                                                <div class={`lcp-lbm-entry${entry.disabled ? ' lcp-disabled' : ''}${inContext ? ' lcp-inctx' : ''}`} key={entry.id}>
                                                    <button
                                                        type="button"
                                                        class={`lcp-lbm-ind lcp-ind-${indicator.kind}`}
                                                        title={indicator.title}
                                                        aria-label={`${entryName(entry)}: ${indicator.title}`}
                                                        onClick={() => setOverrides(withOverride(overrides, entry.id, nextOverride(overrides[entry.id], entry)))}
                                                    >
                                                        {indicator.glyph}
                                                    </button>
                                                    <button type="button" class="lcp-lbm-entrymain" onClick={() => setDetailId(entry.id)}>
                                                        <span class="lcp-lbm-entryname">
                                                            {entryName(entry)}
                                                            {entry.disabled && <span class="lcp-badge">disabled</span>}
                                                            {inContext && <span class="lcp-badge lcp-badge-accent">in context</span>}
                                                        </span>
                                                        <span class="lcp-lbm-entrykeys">{keyPreview(entry)}</span>
                                                    </button>
                                                </div>
                                            );
                                        })}
                                        {shown.length > limit && (
                                            <button type="button" class="lcp-btn lcp-lbm-more" onClick={() => setLimit((value) => value + PAGE)}>
                                                Show more ({shown.length - limit} left)
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        </>
                    )}
                </section>
            </div>
            <footer class="lcp-lbm-foot">
                <span>
                    {footerText({ books, selected: settings.lorebookSelectedBooks, excluded: settings.lorebookExcludedBooks, autoKeyword })}
                    {overview && overview.omitted > 0 && ` · ${overview.omitted} left out by the entry limit`}
                </span>
                {notice && (
                    <span class={`lcp-lbm-notice${notice.error ? ' lcp-error-text' : ''}`} role="status">{notice.text}</span>
                )}
            </footer>
        </div>
    );
}
