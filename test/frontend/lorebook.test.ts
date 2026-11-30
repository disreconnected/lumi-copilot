import { expect, test } from 'bun:test';
import type { LbChange } from '../../src/shared/lb-changes';
import type { LbEntry } from '../../src/shared/types';
import {
    appliedToast,
    bookNameOptions,
    bookState,
    changeKey,
    changedEntryPatch,
    cloneChange,
    cycleBookState,
    draftFromEntry,
    entryIndicator,
    entryName,
    filterEntries,
    footerText,
    historyLineText,
    historySummary,
    historyTone,
    isInvalid,
    itemName,
    itemWarning,
    keyPreview,
    keysLine,
    nextOverride,
    parseKeyList,
    planResolve,
    reconcileItems,
    settleResolve,
    withBulkOverrides,
    withOverride,
    type CardItem,
} from '../../src/frontend/lib/lorebook';

const entry = (over: Partial<LbEntry> = {}): LbEntry => ({
    id: 'e1', world_book_id: 'b1', key: ['alpha', 'beta'], keysecondary: [], content: 'Hello', comment: 'Alpha',
    position: 0, order_value: 100, selective: false, selective_logic: 0, constant: false, disabled: false,
    case_sensitive: false, match_whole_words: false, use_regex: false, automation_id: null, group_name: '', extensions: {},
    ...over,
});

test('book state cycles default -> selected -> excluded -> default and leaves other ids alone', () => {
    let lists = { selected: ['other'], excluded: ['gone'] };
    lists = cycleBookState('b', lists.selected, lists.excluded);
    expect(lists).toEqual({ selected: ['other', 'b'], excluded: ['gone'] });
    expect(bookState('b', lists.selected, lists.excluded)).toBe('selected');
    lists = cycleBookState('b', lists.selected, lists.excluded);
    expect(lists).toEqual({ selected: ['other'], excluded: ['gone', 'b'] });
    expect(bookState('b', lists.selected, lists.excluded)).toBe('excluded');
    lists = cycleBookState('b', lists.selected, lists.excluded);
    expect(lists).toEqual({ selected: ['other'], excluded: ['gone'] });
    expect(bookState('b', lists.selected, lists.excluded)).toBe('default');
});

test('an id in both lists counts as excluded and one more click clears both', () => {
    expect(bookState('b', ['b'], ['b'])).toBe('excluded');
    expect(cycleBookState('b', ['b'], ['b'])).toEqual({ selected: [], excluded: [] });
});

test('entry override cycle follows spec 3.7.2', () => {
    expect(nextOverride(undefined, { constant: false, disabled: false })).toBe(true);
    expect(nextOverride(undefined, { constant: true, disabled: false })).toBe(false);
    expect(nextOverride(undefined, { constant: true, disabled: true })).toBe(true);
    expect(nextOverride(true, { constant: true, disabled: false })).toBe(false);
    expect(nextOverride(false, { constant: false, disabled: false })).toBeUndefined();
});

test('withOverride and withBulkOverrides only touch the given ids', () => {
    const base = { a: true, other: false };
    expect(withOverride(base, 'a', undefined)).toEqual({ other: false });
    expect(withOverride(base, 'b', false)).toEqual({ a: true, other: false, b: false });
    expect(base).toEqual({ a: true, other: false });
    const entries = [{ id: 'a' }, { id: 'c' }];
    expect(withBulkOverrides(base, entries, false)).toEqual({ a: false, other: false, c: false });
    expect(withBulkOverrides(base, entries, undefined)).toEqual({ other: false });
});

test('entry indicator: override first, then constant, then in context', () => {
    const plain = { constant: false, disabled: false };
    expect(entryIndicator(plain, true, false).kind).toBe('on');
    expect(entryIndicator({ constant: true, disabled: false }, false, true).kind).toBe('off');
    expect(entryIndicator({ constant: true, disabled: false }, undefined, false).kind).toBe('on');
    expect(entryIndicator({ constant: true, disabled: true }, undefined, false).kind).toBe('none');
    expect(entryIndicator(plain, undefined, true).kind).toBe('ctx');
    expect(entryIndicator(plain, undefined, false)).toMatchObject({ kind: 'none', glyph: '~' });
});

test('search filters name, content and keys case-insensitively; empty query keeps all', () => {
    const list = [entry({ id: '1', comment: 'Dragon', key: ['wyrm'], content: 'fire' }), entry({ id: '2', comment: 'Elf', key: ['Sylvan'], content: 'Forest folk' })];
    expect(filterEntries(list, '').length).toBe(2);
    expect(filterEntries(list, 'DRAG').map((e) => e.id)).toEqual(['1']);
    expect(filterEntries(list, 'sylv').map((e) => e.id)).toEqual(['2']);
    expect(filterEntries(list, 'forest').map((e) => e.id)).toEqual(['2']);
    expect(filterEntries(list, 'nothing')).toEqual([]);
});

test('key helpers', () => {
    expect(parseKeyList(' a, b ,, c ,')).toEqual(['a', 'b', 'c']);
    expect(parseKeyList('')).toEqual([]);
    expect(keyPreview(entry({ key: ['1', '2', '3', '4', '5', '6'] }))).toBe('1 · 2 · 3 · 4 · 5');
    expect(keyPreview(entry({ key: [] }))).toBe('—');
    expect(entryName(entry({ comment: '  ' }))).toBe('Entry e1');
});

test('changedEntryPatch holds only the fields that changed', () => {
    const e = entry({ keysecondary: ['x'] });
    const same = draftFromEntry(e);
    expect(changedEntryPatch(e, same)).toEqual({});
    expect(changedEntryPatch(e, { ...same, content: 'New' })).toEqual({ content: 'New' });
    expect(changedEntryPatch(e, { ...same, key: 'alpha,beta' })).toEqual({});
    expect(changedEntryPatch(e, { ...same, key: 'alpha, gamma', keysecondary: '' })).toEqual({ key: ['alpha', 'gamma'], keysecondary: [] });
    expect(changedEntryPatch(e, { ...same, comment: 'Renamed' })).toEqual({ comment: 'Renamed' });
});

test('changedEntryPatch leaves keys alone that hold commas or spaces when their text was not edited', () => {
    const e = entry({ key: ['Seoul, Korea', ' padded '], keysecondary: ['/a,b/i'] });
    const same = draftFromEntry(e);
    expect(changedEntryPatch(e, { ...same, content: 'New' })).toEqual({ content: 'New' });
});

test('footer counts only active books and shows the auto-keyword state', () => {
    const books = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(footerText({ books, selected: ['a', 'zzz'], excluded: ['b', 'yyy'], autoKeyword: true })).toBe('1 selected · 1 excluded · Auto-keywords ON');
    expect(footerText({ books, selected: [], excluded: [], autoKeyword: false })).toBe('0 selected · 0 excluded · Auto-keywords OFF');
});

test('history summary counts statuses, otherwise counts lines', () => {
    const lines = [
        '✓ **ACCEPTED**: ✎ EDIT "A" in `Book`',
        '✓ **ACCEPTED**: ✚ ADD "B" in `Book`',
        '✕ **REJECTED**: ✂ PATCH "C" in `Book`',
        '· **DISMISSED (ignored)**: · APPEND "D" in `Book`',
    ];
    expect(historySummary(lines)).toBe('2 applied, 1 rejected, 1 dismissed');
    expect(historySummary(lines.slice(2, 3))).toBe('1 rejected');
    expect(historySummary(['something else'])).toBe('1 change');
    expect(historySummary(['a', 'b'])).toBe('2 changes');
});

test('history line text drops markdown and the status, and tone follows the status word', () => {
    expect(historyLineText('✓ **ACCEPTED**: ✎ EDIT "A" in `Book`')).toBe('✎ EDIT "A" in Book');
    expect(historyLineText('· **DISMISSED (ignored)**: · APPEND "D" in `Book`')).toBe('· APPEND "D" in Book');
    expect(historyLineText('plain `text`')).toBe('plain text');
    expect(historyTone('✓ **ACCEPTED**: x')).toBe('accepted');
    expect(historyTone('✕ **REJECTED**: x')).toBe('rejected');
    expect(historyTone('· **DISMISSED (ignored)**: x')).toBe('other');
});

// ---- proposal card ----

const edit = (uid: string, over: Partial<LbChange> = {}): LbChange => ({ action: 'edit', worldName: 'Book', uid, name: `N${uid}`, triggers: null, content: `c${uid}`, ...over });
let counter = 100;
const nextId = () => (counter += 1);
const items = (...changes: LbChange[]): CardItem[] => changes.map((change, i) => ({ id: i + 1, change }));

test('changeKey ignores key order and undefined fields', () => {
    expect(changeKey({ action: 'edit', uid: '1', name: 'x' })).toBe(changeKey({ name: 'x', uid: '1', action: 'edit', content: undefined }));
    expect(changeKey(edit('1'))).not.toBe(changeKey(edit('2')));
});

test('cloneChange shares no patches or triggers with the original', () => {
    const original: LbChange = { action: 'patch', uid: '1', triggers: ['a'], patches: [{ search: 's', replace: 'r' }] };
    const copy = cloneChange(original);
    copy.patches![0].search = 'changed';
    copy.triggers!.push('b');
    expect(original.patches![0].search).toBe('s');
    expect(original.triggers).toEqual(['a']);
});

test('item name falls back from the proposal to the original entry to the uid', () => {
    expect(itemName({ change: edit('7', { name: 'Given' }), validation: { ok: true, originalName: 'Orig' } })).toBe('Given');
    expect(itemName({ change: edit('7', { name: undefined }), validation: { ok: true, originalName: 'Orig' } })).toBe('Orig');
    expect(itemName({ change: edit('7', { name: undefined }) })).toBe('Entry #7');
    expect(itemName({ change: { action: 'add', name: undefined, worldName: 'B' } })).toBe('Entry #?');
});

test('warnings: a failed apply wins; only a failed validation makes an item invalid', () => {
    expect(itemWarning({ validation: { ok: false, error: 'Entry not found' } })).toBe('Entry not found');
    expect(itemWarning({ validation: { ok: false, error: 'Entry not found' }, error: 'Write failed' })).toBe('Write failed');
    expect(itemWarning({ validation: { ok: true } })).toBeNull();
    expect(itemWarning({ validation: null })).toBeNull();
    expect(isInvalid({ validation: { ok: false } })).toBe(true);
    expect(isInvalid({ validation: null })).toBe(false);
    expect(isInvalid({})).toBe(false);
    // an apply error alone does not disable Apply: the user can edit and retry
    expect(isInvalid({ validation: { ok: true }, error: 'x' })).toBe(false);
});

test('keys line shows keep original for null triggers', () => {
    expect(keysLine({ triggers: null })).toEqual({ text: 'Keys: keep original', keep: true });
    expect(keysLine({ triggers: undefined })).toEqual({ text: 'Keys: keep original', keep: true });
    expect(keysLine({ triggers: ['a', 'b'] })).toEqual({ text: 'Keys: a, b', keep: false });
    expect(keysLine({ triggers: [] }).keep).toBe(false);
});

test('book options: unique names, the proposal own book added when it is not active', () => {
    expect(bookNameOptions(['A', 'B', 'A'], 'B')).toEqual(['A', 'B']);
    expect(bookNameOptions(['A'], 'Zed')).toEqual(['Zed', 'A']);
    expect(bookNameOptions([], undefined)).toEqual([]);
});

test('planResolve: apply one keeps the others with their edits', () => {
    const list = items(edit('1'), edit('2'), edit('3'));
    const plan = planResolve(list, { kind: 'apply-one', id: 2 });
    expect(plan.apply.map((c) => c.uid)).toEqual(['2']);
    expect(plan.keep.map((c) => c.uid)).toEqual(['1', '3']);
    expect(plan.reject).toEqual([]);
    expect(plan.applyIds).toEqual([2]);
    expect(plan.leaveIds).toEqual([]);
});

test('planResolve: apply all skips invalid items and keeps them (D18)', () => {
    const list = items(edit('1'), edit('2'), edit('3'));
    list[1].validation = { ok: false, error: 'Entry not found' };
    list[2].validation = null;
    const plan = planResolve(list, { kind: 'apply-all' });
    expect(plan.apply.map((c) => c.uid)).toEqual(['1', '3']);
    expect(plan.keep.map((c) => c.uid)).toEqual(['2']);
    expect(plan.applyIds).toEqual([1, 3]);
});

test('planResolve: reject one, reject all and dismiss', () => {
    const list = items(edit('1'), edit('2'));
    expect(planResolve(list, { kind: 'reject-one', id: 1 })).toMatchObject({ reject: [edit('1')], keep: [edit('2')], leaveIds: [1] });
    const all = planResolve(list, { kind: 'reject-all' });
    expect(all.reject.length).toBe(2);
    expect(all.keep).toEqual([]);
    const dismissed = planResolve(list, { kind: 'dismiss' });
    expect(dismissed.dismiss.length).toBe(2);
    expect(dismissed.reject).toEqual([]);
    expect(dismissed.keep).toEqual([]);
});

test('settleResolve: applied successes leave, failures stay pending with their error, rejected leave', () => {
    const list = items(edit('1'), edit('2'), edit('3'), edit('4'));
    const plan = { applyIds: [1, 2, 3], leaveIds: [] as number[] };
    const next = settleResolve(list, plan, [{ ok: true }, { ok: false, error: 'ANCHOR not found: "x..."' }, { ok: true }]);
    expect(next.map((i) => i.id)).toEqual([2, 4]);
    expect(next[0].error).toBe('ANCHOR not found: "x..."');
    expect(next[1].error).toBeUndefined();
    const rejected = settleResolve(list, { applyIds: [], leaveIds: [1, 4] }, []);
    expect(rejected.map((i) => i.id)).toEqual([2, 3]);
});

test('settleResolve gives a reason when the backend sent none, and works if the item list was already re-synced', () => {
    const list = items(edit('1'));
    expect(settleResolve(list, { applyIds: [1], leaveIds: [] }, [{ ok: false }])[0].error).toBeTruthy();
    expect(settleResolve(list, { applyIds: [1], leaveIds: [] }, [])[0].error).toBeTruthy();
    // item 1 was dropped by a re-sync before the results arrived: nothing to mark, nothing invented
    expect(settleResolve([], { applyIds: [1], leaveIds: [] }, [{ ok: false, error: 'x' }])).toEqual([]);
});

test('reconcileItems keeps items whose change is still in the message and creates the rest in message order', () => {
    const list = items(edit('1'), edit('2'), edit('3'));
    list[1].validation = { ok: true, originalName: 'Two' };
    list[1].error = 'old error';
    const parsed = [edit('3'), edit('2'), edit('9')];
    const next = reconcileItems(list, parsed, nextId);
    expect(next.map((i) => i.change.uid)).toEqual(['3', '2', '9']);
    expect(next[0].id).toBe(3);
    expect(next[1]).toBe(list[1]); // same object: validation and error survive
    expect(next[2].validation).toBeUndefined();
    expect(next[2].id).toBeGreaterThan(100);
});

test('reconcileItems matches duplicates one to one', () => {
    const list = items(edit('1'), edit('1'));
    const next = reconcileItems(list, [edit('1')], nextId);
    expect(next.length).toBe(1);
    expect(next[0].id).toBe(1);
});

test('applied toast wording', () => {
    expect(appliedToast(0)).toBeNull();
    expect(appliedToast(1)).toBe('[LB] Change applied.');
    expect(appliedToast(3)).toBe('[LB] 3 changes applied.');
});
