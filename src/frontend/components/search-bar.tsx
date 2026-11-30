// Search inside the window (D47). The matches are highlighted with the CSS Custom Highlight API (see lib/search.ts).
import { useEffect, useRef, useState } from 'preact/hooks';
import { closeSearch, createSearchEngine, formatCount, searchStore, useSearchState, type SearchEngine } from '../lib/search';
import { Icon } from './icons';
import { IconButton } from './ui';

const DEBOUNCE_MS = 220;

export function SearchBar() {
    const search = useSearchState();
    const bar = useRef<HTMLDivElement>(null);
    const input = useRef<HTMLInputElement>(null);
    const engine = useRef<SearchEngine | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [text, setText] = useState(search.query);

    // The engine watches the whole content area (message list and bar) while the bar is open.
    useEffect(() => {
        const root = bar.current?.parentElement;
        if (!search.open || !root) return;
        const created = createSearchEngine({ root, report: (total, current, capped) => searchStore.set({ total, current, capped }) });
        engine.current = created;
        created.search(searchStore.get().query, searchStore.get().wholeWord);
        return () => {
            created.dispose();
            if (engine.current === created) engine.current = null;
        };
    }, [search.open]);

    useEffect(() => engine.current?.search(search.query, search.wholeWord), [search.query, search.wholeWord]);

    // Opening, and the hotkey while already open, put the cursor in the input.
    useEffect(() => {
        if (!search.open) return;
        setText(searchStore.get().query);
        input.current?.focus();
        input.current?.select();
    }, [search.open, search.focusToken]);

    const cancelPending = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };
    // Closed by any route (Escape, the button, the hotkey): a query typed just before must not be committed afterwards.
    useEffect(() => {
        if (!search.open) cancelPending();
    }, [search.open]);
    useEffect(() => cancelPending, []);

    if (!search.open) return null;

    const commit = (value: string) => {
        cancelPending();
        searchStore.set({ query: value });
    };
    const close = () => {
        cancelPending();
        closeSearch();
    };

    return (
        <div class="lcp-searchbar" ref={bar} role="search">
            <Icon name="search" size={14} />
            <input
                ref={input}
                class="lcp-input lcp-search-input"
                type="text"
                value={text}
                placeholder="Search this chat..."
                aria-label="Search this chat"
                onInput={(event) => {
                    const value = (event.target as HTMLInputElement).value;
                    setText(value);
                    cancelPending();
                    timer.current = setTimeout(() => commit(value), DEBOUNCE_MS);
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        // Enter before the pause ends applies the new text (and lands on its first match) instead of stepping.
                        if (timer.current) commit(text);
                        else engine.current?.step(event.shiftKey ? -1 : 1);
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        close();
                    }
                }}
            />
            <span class="lcp-search-count" aria-live="polite">
                {formatCount(search.query, search.current, search.total, search.capped)}
            </span>
            <button
                type="button"
                class={`lcp-iconbtn lcp-small lcp-search-word${search.wholeWord ? ' lcp-active' : ''}`}
                title="Match whole words"
                aria-label="Match whole words"
                aria-pressed={search.wholeWord}
                onClick={() => searchStore.set({ wholeWord: !search.wholeWord })}
            >
                W
            </button>
            <IconButton icon="arrowUp" size={14} class="lcp-small" title="Previous match (Shift+Enter)" disabled={search.total === 0} onClick={() => engine.current?.step(-1)} />
            <IconButton icon="arrowDown" size={14} class="lcp-small" title="Next match (Enter)" disabled={search.total === 0} onClick={() => engine.current?.step(1)} />
            <IconButton icon="x" size={14} class="lcp-small" title="Close search (Escape)" onClick={close} />
        </div>
    );
}
