// Search inside the window (D47): match finding, the state the header button and the search bar share, and the
// highlight ranges. The message DOM is never touched; matches are StaticRanges shown through the CSS Custom Highlight API.
import { useEffect, useState } from 'preact/hooks';
import { matchesHotkey, parseHotkey } from './hotkeys';

export const HIGHLIGHT_ALL = 'lumi-copilot-search';
export const HIGHLIGHT_CURRENT = 'lumi-copilot-search-current';

export interface MatchSpan {
    start: number;
    end: number;
}

const WORD_CHAR = '[\\p{L}\\p{N}_]';

/** Matches kept per rebuild; more would make the highlight and the rebuild slow, and nobody steps through them. */
export const MAX_MATCHES = 2000;

/** The case-insensitive regex for `query`, compiled once per search; null for a blank query. One escaped regex for both modes, so offsets never drift. */
export function compileSearch(query: string, wholeWord: boolean): RegExp | null {
    if (!query.trim()) return null;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const source = wholeWord ? `(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})` : escaped;
    try {
        return new RegExp(source, 'giu');
    } catch {
        return null;
    }
}

/** At most `limit` matches of the compiled regex in `text`. (exec on a shared regex: matchAll would clone it per text.) */
function spansIn(text: string, regex: RegExp, limit: number): MatchSpan[] {
    const spans: MatchSpan[] = [];
    regex.lastIndex = 0;
    for (let match = regex.exec(text); match && spans.length < limit; match = regex.exec(text)) {
        if (match[0]) spans.push({ start: match.index, end: match.index + match[0].length });
        else regex.lastIndex += 1;
    }
    return spans;
}

/** All matches of `query` in `text`, case-insensitive. */
export function findMatches(text: string, query: string, wholeWord: boolean): MatchSpan[] {
    const regex = text ? compileSearch(query, wholeWord) : null;
    return regex ? spansIn(text, regex, Infinity) : [];
}

/**
 * Matches of `query` over many texts, in order: the regex is compiled once, and the walk stops at `limit` matches
 * (`capped`: there were more).
 */
export function collectMatches<T>(
    items: Iterable<T>,
    textOf: (item: T) => string,
    query: string,
    wholeWord: boolean,
    limit = MAX_MATCHES,
): { matches: Array<{ item: T; span: MatchSpan }>; capped: boolean } {
    const matches: Array<{ item: T; span: MatchSpan }> = [];
    const regex = compileSearch(query, wholeWord);
    if (!regex) return { matches, capped: false };
    for (const item of items) {
        const text = textOf(item);
        if (!text) continue;
        // One more than fits tells that the walk was cut short.
        for (const span of spansIn(text, regex, limit - matches.length + 1)) {
            if (matches.length >= limit) return { matches, capped: true };
            matches.push({ item, span });
        }
    }
    return { matches, capped: false };
}

/** The count shown next to the input: "n / m" ("n / 2000+" when the matches were capped), empty while there is no query. */
export function formatCount(query: string, current: number, total: number, capped = false): string {
    if (!query.trim()) return '';
    return `${total ? current + 1 : 0} / ${total}${capped ? '+' : ''}`;
}

/** Index after a rebuild: keep the current match when the query did not change, otherwise start at the first. */
export function nextIndex(previous: number, total: number, reset: boolean): number {
    if (total === 0) return -1;
    if (reset || previous < 0) return 0;
    return Math.min(previous, total - 1);
}

export interface HotkeyContext {
    enabled: boolean;
    hotkeyEnabled: boolean;
    visible: boolean;
    /** The last pointer press was inside the Copilot window. */
    pointerInside: boolean;
    hasChat: boolean;
    /** The settings panel or a dialog covers the message list. */
    blocked: boolean;
}

/** Whether the search hotkey should be taken from the browser. Otherwise the browser's own Ctrl+F runs. */
export function searchHotkeyApplies(context: HotkeyContext): boolean {
    return context.enabled && context.hotkeyEnabled && context.visible && context.pointerInside && context.hasChat && !context.blocked;
}

// ---- shared state -----------------------------------------------------------------------------------------------

export interface SearchState {
    open: boolean;
    query: string;
    wholeWord: boolean;
    /** Index of the current match, -1 for none. */
    current: number;
    total: number;
    /** There are more matches than MAX_MATCHES; `total` is the cap. */
    capped: boolean;
    /** Bumped to move the focus into the input (the hotkey while the bar is already open). */
    focusToken: number;
}

const INITIAL: SearchState = { open: false, query: '', wholeWord: false, current: -1, total: 0, capped: false, focusToken: 0 };

let state: SearchState = INITIAL;
const listeners = new Set<() => void>();

export const searchStore = {
    get: () => state,
    set(patch: Partial<SearchState>): void {
        const next = { ...state, ...patch };
        if ((Object.keys(next) as Array<keyof SearchState>).every((key) => next[key] === state[key])) return;
        state = next;
        for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
};

export function openSearch(): void {
    searchStore.set({ open: true, focusToken: state.focusToken + 1 });
}

/** Closing forgets the query and the whole-word switch, as in the original. */
export function closeSearch(): void {
    searchStore.set({ ...INITIAL, focusToken: state.focusToken });
}

export function toggleSearch(): void {
    if (state.open) closeSearch();
    else openSearch();
}

export function useSearchState(): SearchState {
    const [, bump] = useState(0);
    useEffect(() => searchStore.subscribe(() => bump((n) => n + 1)), []);
    return state;
}

// ---- highlights and the engine ----------------------------------------------------------------------------------

interface HighlightLike {
    priority: number;
    add(range: AbstractRange): void;
}
interface HighlightRegistry {
    set(name: string, highlight: HighlightLike): void;
    delete(name: string): void;
}

function highlightRegistry(): HighlightRegistry | null {
    const registry = typeof CSS !== 'undefined' ? (CSS as unknown as { highlights?: HighlightRegistry }).highlights : undefined;
    const Highlight = (globalThis as { Highlight?: unknown }).Highlight;
    return registry && typeof Highlight === 'function' ? registry : null;
}

/** Built empty and filled with add(): spreading thousands of ranges into the constructor overflows the call stack. */
function makeHighlight(ranges: AbstractRange[], priority: number): HighlightLike {
    const Highlight = (globalThis as unknown as { Highlight: new () => HighlightLike }).Highlight;
    const highlight = new Highlight();
    for (const range of ranges) highlight.add(range);
    highlight.priority = priority;
    return highlight;
}

export function clearHighlights(): void {
    const registry = highlightRegistry();
    registry?.delete(HIGHLIGHT_ALL);
    registry?.delete(HIGHLIGHT_CURRENT);
}

const SKIP_SELECTOR = 'summary, button, textarea, .lcp-edit, .lcp-typing';
const REBUILD_DELAY_MS = 150;

export interface SearchEngine {
    /** A new query or switch: rebuild from the first match and scroll to it. */
    search(query: string, wholeWord: boolean): void;
    step(direction: 1 | -1): void;
    dispose(): void;
}

/**
 * `root` is the element that holds the message list (`.lcp-messages`) and the search bar. Matches are rebuilt, without
 * scrolling, whenever the message DOM changes, so streaming and re-renders keep working.
 */
export function createSearchEngine(options: { root: HTMLElement; report(total: number, current: number, capped: boolean): void }): SearchEngine {
    const { root, report } = options;
    let query = '';
    let wholeWord = false;
    let ranges: StaticRange[] = [];
    let capped = false;
    let index = -1;
    let timer: ReturnType<typeof setTimeout> | null = null;

    /** Every searchable text node of the messages, in order (lazily: a capped search stops the walk). */
    function* textNodes(): Generator<Text> {
        for (const bubble of root.querySelectorAll('.lcp-messages .lcp-bubble')) {
            const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT, {
                acceptNode(node) {
                    const parent = node.parentElement;
                    if (!parent || !node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
                    // Text inside a closed <details> is not rendered, so it can neither be seen nor scrolled to.
                    if (parent.closest(SKIP_SELECTOR) || parent.closest('details:not([open])')) return NodeFilter.FILTER_REJECT;
                    return NodeFilter.FILTER_ACCEPT;
                },
            });
            for (let node = walker.nextNode(); node; node = walker.nextNode()) yield node as Text;
        }
    }

    /** StaticRanges: highlights take any AbstractRange, and they cost nothing while the DOM changes (a rebuild follows). */
    function collect(): { found: StaticRange[]; capped: boolean } {
        const result = collectMatches(textNodes(), (node) => node.nodeValue ?? '', query, wholeWord);
        const found = result.matches.map(
            ({ item, span }) => new StaticRange({ startContainer: item, startOffset: span.start, endContainer: item, endOffset: span.end }),
        );
        return { found, capped: result.capped };
    }

    function paint(): void {
        const registry = highlightRegistry();
        if (!registry) return;
        if (!ranges.length) return clearHighlights();
        registry.set(HIGHLIGHT_ALL, makeHighlight(ranges, 0));
        const current = ranges[index];
        if (current) registry.set(HIGHLIGHT_CURRENT, makeHighlight([current], 1));
        else registry.delete(HIGHLIGHT_CURRENT);
    }

    /** Scrolls the message box itself: the match may be in a bubble the list has scrolled away from. */
    function scrollToCurrent(): void {
        const found = ranges[index];
        const box = root.querySelector('.lcp-messages');
        if (!found || !box) return;
        // A live Range only here: it measures the match (a static one cannot).
        let target: DOMRect;
        try {
            const range = document.createRange();
            range.setStart(found.startContainer, found.startOffset);
            range.setEnd(found.endContainer, found.endOffset);
            target = range.getBoundingClientRect();
        } catch {
            return; // the text changed since the rebuild
        }
        if (!target.width && !target.height) return;
        const frame = box.getBoundingClientRect();
        const top = box.scrollTop + (target.top - frame.top) - (frame.height - target.height) / 2;
        box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }

    function rebuild(reset: boolean): void {
        const result = query.trim() ? collect() : { found: [], capped: false };
        ranges = result.found;
        capped = result.capped;
        index = nextIndex(index, ranges.length, reset);
        paint();
        report(ranges.length, index, capped);
        if (reset) scrollToCurrent();
    }

    const observer =
        typeof MutationObserver === 'undefined'
            ? null
            : new MutationObserver((records) => {
                  if (!query.trim() || timer) return;
                  // The bar's own count changes on every rebuild; reacting to it would loop.
                  if (records.every((record) => (record.target instanceof Element ? record.target : record.target.parentElement)?.closest('.lcp-searchbar'))) return;
                  // Throttle rather than debounce: a stream changes the DOM continuously.
                  timer = setTimeout(() => {
                      timer = null;
                      try {
                          rebuild(false);
                      } catch {
                          /* a failed rebuild (a node removed mid-walk) keeps the previous highlights until the next change */
                      }
                  }, REBUILD_DELAY_MS);
              });
    observer?.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open'] });

    return {
        search(nextQuery, nextWholeWord) {
            query = nextQuery;
            wholeWord = nextWholeWord;
            rebuild(true);
        },
        step(direction) {
            if (!ranges.length) return;
            index = (index + direction + ranges.length) % ranges.length;
            paint();
            report(ranges.length, index, capped);
            scrollToCurrent();
        },
        dispose() {
            observer?.disconnect();
            if (timer) clearTimeout(timer);
            timer = null;
            ranges = [];
            clearHighlights();
        },
    };
}

// ---- hotkey -----------------------------------------------------------------------------------------------------

export interface HotkeyHost {
    settings(): { enabled: boolean; searchHotkey: string; searchHotkeyEnabled: boolean };
    isVisible(): boolean;
    /** The widget root, or null before the window was first opened. */
    widgetRoot(): HTMLElement | null;
    hasChat(): boolean;
    isBlocked(): boolean;
}

/**
 * Takes the search hotkey from the browser only while the last pointer press was inside the Copilot window.
 * The press is watched in the capture phase because the window stops pointerdown from reaching the page. The key is
 * taken in the window's capture phase and stopped there: Lumiverse's own "Find in chat" also answers Ctrl+F and would
 * otherwise open too and take the focus. The settings panel blocks the hotkey, so its hotkey recorder still gets keys.
 */
export function installSearchHotkey(host: HotkeyHost): () => void {
    let pointerInside = false;
    const onPointer = (event: PointerEvent) => {
        const root = host.widgetRoot();
        pointerInside = !!root && event.target instanceof Node && root.contains(event.target);
    };
    const onKey = (event: KeyboardEvent) => {
        const settings = host.settings();
        if (!matchesHotkey(event, parseHotkey(settings.searchHotkey))) return;
        const applies = searchHotkeyApplies({
            enabled: settings.enabled,
            hotkeyEnabled: settings.searchHotkeyEnabled,
            visible: host.isVisible(),
            pointerInside,
            hasChat: host.hasChat(),
            blocked: host.isBlocked(),
        });
        if (!applies) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        openSearch();
        // Already open: openSearch only moved the focus token, which the bar turns into a focus() on its input.
    };
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
        document.removeEventListener('pointerdown', onPointer, true);
        window.removeEventListener('keydown', onKey, true);
        clearHighlights();
    };
}
