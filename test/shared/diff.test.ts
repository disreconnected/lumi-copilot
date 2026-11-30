import { describe, expect, test } from 'bun:test';
import { computeLineDiff, inlineDiff, splitRows, unifiedRows } from '../../src/shared/diff';

describe('computeLineDiff', () => {
    test('empty inputs give no lines', () => {
        expect(computeLineDiff('', '')).toEqual([]);
        expect(computeLineDiff('', 'a')).toEqual([{ type: 'added', text: 'a' }]);
        expect(computeLineDiff('a', '')).toEqual([{ type: 'removed', text: 'a' }]);
    });

    test('identical input is all unchanged', () => {
        expect(computeLineDiff('a\nb', 'a\nb')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'unchanged', text: 'b' },
        ]);
    });

    test('a changed middle line emits removed then added then the match', () => {
        expect(computeLineDiff('a\nb\nc', 'a\nx\nc')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'removed', text: 'b' },
            { type: 'added', text: 'x' },
            { type: 'unchanged', text: 'c' },
        ]);
    });

    test('trailing removals come before trailing additions', () => {
        expect(computeLineDiff('a\nb\nc', 'a')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'removed', text: 'b' },
            { type: 'removed', text: 'c' },
        ]);
        expect(computeLineDiff('a', 'a\nb\nc')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'added', text: 'b' },
            { type: 'added', text: 'c' },
        ]);
    });

    test('CRLF is normalised', () => {
        expect(computeLineDiff('a\r\nb', 'a\nb')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'unchanged', text: 'b' },
        ]);
    });

    test('blank lines count as lines', () => {
        expect(computeLineDiff('a\n\nb', 'a\nb')).toEqual([
            { type: 'unchanged', text: 'a' },
            { type: 'removed', text: '' },
            { type: 'unchanged', text: 'b' },
        ]);
    });

    test('the LCS tie rule matches the original (the backtracker pairs the later line)', () => {
        expect(computeLineDiff('x\nx', 'x')).toEqual([
            { type: 'removed', text: 'x' },
            { type: 'unchanged', text: 'x' },
        ]);
        expect(computeLineDiff('x', 'x\nx')).toEqual([
            { type: 'added', text: 'x' },
            { type: 'unchanged', text: 'x' },
        ]);
    });
});

describe('inlineDiff', () => {
    test('identical lines are unchanged token segments', () => {
        expect(inlineDiff('hello world', 'hello world')).toEqual({
            old: [
                { text: 'hello', changed: false },
                { text: ' ', changed: false },
                { text: 'world', changed: false },
            ],
            new: [
                { text: 'hello', changed: false },
                { text: ' ', changed: false },
                { text: 'world', changed: false },
            ],
        });
    });

    test('consecutive changed tokens merge into a single segment per gap', () => {
        expect(inlineDiff('the quick brown fox', 'the slow red fox')).toEqual({
            old: [
                { text: 'the', changed: false },
                { text: ' ', changed: false },
                { text: 'quick', changed: true },
                { text: ' ', changed: false },
                { text: 'brown', changed: true },
                { text: ' ', changed: false },
                { text: 'fox', changed: false },
            ],
            new: [
                { text: 'the', changed: false },
                { text: ' ', changed: false },
                { text: 'slow', changed: true },
                { text: ' ', changed: false },
                { text: 'red', changed: true },
                { text: ' ', changed: false },
                { text: 'fox', changed: false },
            ],
        });
    });

    test('a pure addition has an empty old side', () => {
        expect(inlineDiff('a', 'a b')).toEqual({
            old: [{ text: 'a', changed: false }],
            new: [
                { text: 'a', changed: false },
                { text: ' b', changed: true },
            ],
        });
    });

    test('a pure removal has an empty new side', () => {
        expect(inlineDiff('a b', 'a')).toEqual({
            old: [
                { text: 'a', changed: false },
                { text: ' b', changed: true },
            ],
            new: [{ text: 'a', changed: false }],
        });
    });

    test('empty inputs', () => {
        expect(inlineDiff('', '')).toEqual({ old: [], new: [] });
        expect(inlineDiff('', 'x')).toEqual({ old: [], new: [{ text: 'x', changed: true }] });
        expect(inlineDiff('x', '')).toEqual({ old: [{ text: 'x', changed: true }], new: [] });
    });

    test('punctuation and whitespace runs are separate tokens', () => {
        expect(inlineDiff('Hello, world!', 'Hello, there!')).toEqual({
            old: [
                { text: 'Hello', changed: false },
                { text: ',', changed: false },
                { text: ' ', changed: false },
                { text: 'world', changed: true },
                { text: '!', changed: false },
            ],
            new: [
                { text: 'Hello', changed: false },
                { text: ',', changed: false },
                { text: ' ', changed: false },
                { text: 'there', changed: true },
                { text: '!', changed: false },
            ],
        });
    });
});

describe('unifiedRows', () => {
    test('empty input gives no rows', () => {
        expect(unifiedRows([])).toEqual([]);
    });

    test('a removed run followed by an added run is paired by index', () => {
        const rows = unifiedRows(computeLineDiff('a\nb\nc', 'a\nx\nc'));
        expect(rows.map((r) => r.type)).toEqual(['unchanged', 'removed', 'added', 'unchanged']);
        expect(rows[1].segments).toEqual([{ text: 'b', changed: true }]);
        expect(rows[2].segments).toEqual([{ text: 'x', changed: true }]);
    });

    test('paired lines get word-level segments', () => {
        const rows = unifiedRows(computeLineDiff('the quick fox', 'the slow fox'));
        expect(rows[0].segments).toEqual([
            { text: 'the', changed: false },
            { text: ' ', changed: false },
            { text: 'quick', changed: true },
            { text: ' ', changed: false },
            { text: 'fox', changed: false },
        ]);
        expect(rows[1].segments).toEqual([
            { text: 'the', changed: false },
            { text: ' ', changed: false },
            { text: 'slow', changed: true },
            { text: ' ', changed: false },
            { text: 'fox', changed: false },
        ]);
    });

    test('extras in an uneven run are whole changed segments', () => {
        const rows = unifiedRows(computeLineDiff('a\nb\nc', 'x'));
        expect(rows).toEqual([
            { type: 'removed', segments: [{ text: 'a', changed: true }] },
            { type: 'added', segments: [{ text: 'x', changed: true }] },
            { type: 'removed', segments: [{ text: 'b', changed: true }] },
            { type: 'removed', segments: [{ text: 'c', changed: true }] },
        ]);
    });

    test('a lone added line is one changed segment', () => {
        const rows = unifiedRows([{ type: 'added', text: 'new' }]);
        expect(rows).toEqual([{ type: 'added', segments: [{ text: 'new', changed: true }] }]);
    });

    test('unchanged lines are one unchanged segment', () => {
        expect(unifiedRows([{ type: 'unchanged', text: 'ctx' }])).toEqual([
            { type: 'unchanged', segments: [{ text: 'ctx', changed: false }] },
        ]);
    });

    test('an added run with no removed run before it stays unpaired', () => {
        const rows = unifiedRows([
            { type: 'added', text: 'a' },
            { type: 'added', text: 'b' },
        ]);
        expect(rows).toEqual([
            { type: 'added', segments: [{ text: 'a', changed: true }] },
            { type: 'added', segments: [{ text: 'b', changed: true }] },
        ]);
    });
});

describe('splitRows', () => {
    test('empty inputs give no rows', () => {
        expect(splitRows('', '')).toEqual([]);
        expect(splitRows('', 'a')).toEqual([
            { type: 'changed', left: null, right: [{ text: 'a', changed: true }] },
        ]);
        expect(splitRows('a', '')).toEqual([
            { type: 'changed', left: [{ text: 'a', changed: true }], right: null },
        ]);
    });

    test('identical input gives unchanged rows on both sides', () => {
        expect(splitRows('a\nb', 'a\nb')).toEqual([
            { type: 'unchanged', left: [{ text: 'a', changed: false }], right: [{ text: 'a', changed: false }] },
            { type: 'unchanged', left: [{ text: 'b', changed: false }], right: [{ text: 'b', changed: false }] },
        ]);
    });

    test('a changed line is paired with word segments', () => {
        const rows = splitRows('a\nthe quick fox', 'a\nthe slow fox');
        expect(rows[0].type).toBe('unchanged');
        expect(rows[1]).toEqual({
            type: 'changed',
            left: [
                { text: 'the', changed: false },
                { text: ' ', changed: false },
                { text: 'quick', changed: true },
                { text: ' ', changed: false },
                { text: 'fox', changed: false },
            ],
            right: [
                { text: 'the', changed: false },
                { text: ' ', changed: false },
                { text: 'slow', changed: true },
                { text: ' ', changed: false },
                { text: 'fox', changed: false },
            ],
        });
    });

    test('unpaired lines leave an empty cell', () => {
        const rows = splitRows('x', 'x\ny');
        expect(rows).toEqual([
            { type: 'unchanged', left: [{ text: 'x', changed: false }], right: [{ text: 'x', changed: false }] },
            { type: 'changed', left: null, right: [{ text: 'y', changed: true }] },
        ]);
    });

    test('CRLF is normalised', () => {
        expect(splitRows('a\r\nb', 'a\nb')[0]).toEqual({
            type: 'unchanged',
            left: [{ text: 'a', changed: false }],
            right: [{ text: 'a', changed: false }],
        });
    });
});
