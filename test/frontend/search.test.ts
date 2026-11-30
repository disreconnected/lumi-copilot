import { beforeEach, expect, test } from 'bun:test';
import { closeSearch, collectMatches, compileSearch, findMatches, formatCount, installSearchHotkey, MAX_MATCHES, nextIndex, openSearch, searchHotkeyApplies, searchStore, toggleSearch, type HotkeyContext } from '../../src/frontend/lib/search';

const found = (text: string, query: string, wholeWord = false) => findMatches(text, query, wholeWord).map((m) => text.slice(m.start, m.end));

test('finds every occurrence, ignoring case, with offsets into the original text', () => {
    const text = 'The cat and the CAT. Category.';
    expect(findMatches(text, 'cat', false)).toEqual([
        { start: 4, end: 7 },
        { start: 16, end: 19 },
        { start: 21, end: 24 },
    ]);
    expect(found(text, 'the')).toEqual(['The', 'the']);
});

test('whole word skips matches inside longer words and keeps punctuation as a boundary', () => {
    expect(found('The cat and the CAT. Category, cats.', 'cat', true)).toEqual(['cat', 'CAT']);
    expect(found('a_cat cat_ cat-fish', 'cat', true)).toEqual(['cat']);
});

test('whole word treats non-ASCII letters as word characters', () => {
    expect(found('café cafés', 'café', true)).toEqual(['café']);
    expect(found('élan', 'lan', true)).toEqual([]);
});

test('regex characters in the query are literal', () => {
    expect(found('what (is) a.b? a+b', '(is)')).toEqual(['(is)']);
    expect(found('a.b axb', 'a.b')).toEqual(['a.b']);
    expect(found('1+1=2', '1+1')).toEqual(['1+1']);
});

test('a blank query or text finds nothing, and spaces inside a query count', () => {
    expect(findMatches('anything', '   ', false)).toEqual([]);
    expect(findMatches('', 'a', false)).toEqual([]);
    expect(found('no one noone', 'no one')).toEqual(['no one']);
});

test('offsets stay right where lower-casing changes the length', () => {
    // 'I with dot' lower-cases to two code units; a toLowerCase + indexOf search drifts after it.
    const text = 'İİİ target';
    const [match] = findMatches(text, 'target', false);
    expect(text.slice(match.start, match.end)).toBe('target');
});

test('count text and the index after a rebuild', () => {
    expect(formatCount('', 0, 0)).toBe('');
    expect(formatCount('x', -1, 0)).toBe('0 / 0');
    expect(formatCount('x', 1, 4)).toBe('2 / 4');
    expect(formatCount('x', 0, MAX_MATCHES, true)).toBe('1 / 2000+');
    expect(formatCount('x', 0, MAX_MATCHES, false)).toBe('1 / 2000');
    expect(nextIndex(-1, 0, true)).toBe(-1);
    expect(nextIndex(3, 5, true)).toBe(0);
    expect(nextIndex(3, 5, false)).toBe(3);
    expect(nextIndex(3, 2, false)).toBe(1);
    expect(nextIndex(-1, 2, false)).toBe(0);
});

const base: HotkeyContext = { enabled: true, hotkeyEnabled: true, visible: true, pointerInside: true, hasChat: true, blocked: false };

test('the hotkey is taken from the browser only when every condition holds', () => {
    expect(searchHotkeyApplies(base)).toBe(true);
    for (const key of ['enabled', 'hotkeyEnabled', 'visible', 'pointerInside', 'hasChat'] as const) {
        expect(searchHotkeyApplies({ ...base, [key]: false })).toBe(false);
    }
    expect(searchHotkeyApplies({ ...base, blocked: true })).toBe(false);
});

const collected = (texts: string[], query: string, wholeWord = false, limit?: number) => collectMatches(texts, (t) => t, query, wholeWord, limit);

test('collectMatches spans many texts in order and reports which text each match is in', () => {
    const { matches, capped } = collected(['a cat', 'no', 'cat cat'], 'cat');
    expect(capped).toBe(false);
    expect(matches.map((m) => [m.item, m.span.start])).toEqual([['a cat', 2], ['cat cat', 0], ['cat cat', 4]]);
    expect(collected(['x'], '  ').matches).toEqual([]);
});

test('matches are capped, and the walk stops at the cap', () => {
    expect(MAX_MATCHES).toBe(2000);
    // Exactly at the limit is not capped; one more is.
    expect(collected(['aaaaa'], 'a', false, 5)).toMatchObject({ capped: false });
    expect(collected(['aaaaa'], 'a', false, 5).matches).toHaveLength(5);
    const over = collected(['aaaaaa'], 'a', false, 5);
    expect(over.capped).toBe(true);
    expect(over.matches).toHaveLength(5);
    // The default cap, over several texts: the later texts are never read once it is hit.
    let read = 0;
    function* texts() {
        for (let i = 0; i < 100; i += 1) {
            read += 1;
            yield 'a'.repeat(100);
        }
    }
    const result = collectMatches(texts(), (t) => t, 'a', false);
    expect(result.capped).toBe(true);
    expect(result.matches).toHaveLength(MAX_MATCHES);
    expect(read).toBeLessThan(25);
});

test('the regex is compiled once per search, however many texts there are', () => {
    const Original = RegExp;
    let built = 0;
    globalThis.RegExp = class extends Original {
        constructor(...args: ConstructorParameters<typeof RegExp>) {
            super(...args);
            built += 1;
        }
    } as RegExpConstructor;
    try {
        const texts = Array.from({ length: 50 }, (_, i) => `text ${i} with a cat and a Cat`);
        built = 0;
        expect(collected(texts, 'cat').matches).toHaveLength(100);
        expect(built).toBe(1);
        built = 0;
        expect(collected(texts, 'cat', true).matches).toHaveLength(100);
        expect(built).toBe(1);
    } finally {
        globalThis.RegExp = Original;
    }
    expect(compileSearch('  ', false)).toBeNull();
    expect(compileSearch('a.b', false)?.test('A.B')).toBe(true);
});

beforeEach(() => closeSearch());

test('open, toggle and close share one state; close forgets the query', () => {
    let notified = 0;
    const off = searchStore.subscribe(() => (notified += 1));
    openSearch();
    expect(searchStore.get().open).toBe(true);
    searchStore.set({ query: 'cat', wholeWord: true, total: 3, current: 1 });
    openSearch(); // already open: only the focus token moves
    expect(searchStore.get().query).toBe('cat');
    toggleSearch();
    expect(searchStore.get()).toMatchObject({ open: false, query: '', wholeWord: false, total: 0, current: -1 });
    const before = notified;
    searchStore.set({ query: '' }); // no change, no notification
    expect(notified).toBe(before);
    off();
});

test('the search hotkey is taken in the window capture phase and stopped there only when it applies', () => {
    // Lumiverse's own "Find in chat" also answers Ctrl+F; without the stop both searches opened and Lumiverse's took the focus.
    type Entry = [string, (event: unknown) => void, unknown];
    const fakeTarget = (list: Entry[]) => ({
        addEventListener: (type: string, fn: (event: unknown) => void, options?: unknown) => void list.push([type, fn, options]),
        removeEventListener: (type: string, fn: (event: unknown) => void) => void list.splice(list.findIndex(([t, f]) => t === type && f === fn), 1),
    });
    const onWindow: Entry[] = [];
    const onDocument: Entry[] = [];
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, document: g.document, Node: g.Node };
    class FakeNode {}
    g.Node = FakeNode;
    g.window = fakeTarget(onWindow);
    g.document = fakeTarget(onDocument);
    try {
        const inside = new FakeNode();
        const outside = new FakeNode();
        const uninstall = installSearchHotkey({
            settings: () => ({ enabled: true, searchHotkey: 'Ctrl+F', searchHotkeyEnabled: true }),
            isVisible: () => true,
            widgetRoot: () => ({ contains: (node: unknown) => node === inside }) as unknown as HTMLElement,
            hasChat: () => true,
            isBlocked: () => false,
        });
        const key = onWindow.find(([type]) => type === 'keydown');
        expect(key?.[2]).toBe(true);
        expect(onDocument.some(([type]) => type === 'keydown')).toBe(false);
        const pointer = onDocument.find(([type]) => type === 'pointerdown');
        const press = (target: FakeNode) => {
            const calls: string[] = [];
            pointer?.[1]({ target });
            key?.[1]({
                key: 'f', code: 'KeyF', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, repeat: false,
                preventDefault: () => calls.push('prevent'),
                stopImmediatePropagation: () => calls.push('stop'),
            });
            return calls;
        };
        closeSearch();
        expect(press(outside)).toEqual([]);
        expect(searchStore.get().open).toBe(false);
        expect(press(inside)).toEqual(['prevent', 'stop']);
        expect(searchStore.get().open).toBe(true);
        uninstall();
        expect(onWindow).toEqual([]);
        expect(onDocument).toEqual([]);
    } finally {
        closeSearch();
        for (const [name, value] of Object.entries(saved)) {
            if (value === undefined) delete g[name];
            else g[name] = value;
        }
    }
});
