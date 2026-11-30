import { expect, test } from 'bun:test';
import type { PickerMessage } from '../../src/shared/types';
import { invert, missingPickCount, orderedIds, selectAll, selectLast, toggleOtherAuthors, toggleRange, toggleSameAuthor } from '../../src/frontend/lib/picker';

const msg = (index: number, role: PickerMessage['role'], name: string): PickerMessage => ({
    index,
    id: `m${index}`,
    role,
    name,
    hidden: false,
    preview: '',
    truncated: false,
});
// m0 user Ann, m1 assistant Bot, m2 user Ann, m3 assistant Bot, m4 assistant Cat
const messages = [msg(0, 'user', 'Ann'), msg(1, 'assistant', 'Bot'), msg(2, 'user', 'Ann'), msg(3, 'assistant', 'Bot'), msg(4, 'assistant', 'Cat')];
const ids = (set: ReadonlySet<string>) => orderedIds(messages, set);

test('select all, last N and invert', () => {
    expect(ids(selectAll(messages))).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
    expect(ids(selectLast(messages, 2))).toEqual(['m3', 'm4']);
    expect(ids(selectLast(messages, 99))).toHaveLength(5);
    expect(ids(selectLast(messages, 0))).toEqual([]);
    expect(ids(selectLast(messages, Number.NaN))).toEqual([]);
    expect(ids(invert(messages, new Set(['m1', 'm4'])))).toEqual(['m0', 'm2', 'm3']);
});

test('ordered ids follow the chat, not the click order, and skip unknown ids', () => {
    expect(ids(new Set(['m3', 'gone', 'm0']))).toEqual(['m0', 'm3']);
});

test('shift range takes the opposite of the clicked row, in either direction', () => {
    expect(ids(toggleRange(messages, new Set(), 'm1', 'm3'))).toEqual(['m1', 'm2', 'm3']);
    expect(ids(toggleRange(messages, new Set(), 'm3', 'm1'))).toEqual(['m1', 'm2', 'm3']);
    // The clicked row is already picked: the range is cleared.
    expect(ids(toggleRange(messages, new Set(['m0', 'm1', 'm2', 'm3']), 'm1', 'm3'))).toEqual(['m0']);
    expect(ids(toggleRange(messages, new Set(['m0']), 'missing', 'm3'))).toEqual(['m0']);
});

test('ctrl takes every message by the same author, alt everyone else', () => {
    expect(ids(toggleSameAuthor(messages, new Set(), 'm0'))).toEqual(['m0', 'm2']);
    expect(ids(toggleSameAuthor(messages, new Set(['m0', 'm2']), 'm2'))).toEqual([]);
    expect(ids(toggleOtherAuthors(messages, new Set(), 'm0'))).toEqual(['m1', 'm3', 'm4']);
    // Same role, different name is another author.
    expect(ids(toggleSameAuthor(messages, new Set(), 'm4'))).toEqual(['m4']);
});

test('missing picks are the stored ids the chat no longer has', () => {
    expect(missingPickCount(undefined, messages)).toBe(0);
    expect(missingPickCount([], messages)).toBe(0);
    expect(missingPickCount(['m1', 'gone', 'also-gone'], messages)).toBe(2);
});
