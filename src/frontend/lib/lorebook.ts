// Pure logic behind the Lorebook Manager, the proposal card and the history lines (no DOM, unit tested).
// Spec: docs/st-copilot-spec.md Part 3 §3.5, §3.7; design: docs/phase2-design.md (D15, D18).
import type { LbBookInfo, LbEntryPatch, LbValidation } from '../../shared/api';
import type { LbChange } from '../../shared/lb-changes';
import type { LbEntry } from '../../shared/types';

// ---- books (Manager sidebar) -------------------------------------------------------------------------------------

export type BookState = 'default' | 'selected' | 'excluded';

/** Excluded wins when an id is in both lists (the backend drops excluded books first). */
export function bookState(id: string, selected: readonly string[], excluded: readonly string[]): BookState {
    if (excluded.includes(id)) return 'excluded';
    return selected.includes(id) ? 'selected' : 'default';
}

/** Default → Selected → Excluded → Default. Only `id` is touched: the lists also hold books of other chats. */
export function cycleBookState(
    id: string,
    selected: readonly string[],
    excluded: readonly string[],
): { selected: string[]; excluded: string[] } {
    const without = (list: readonly string[]) => list.filter((item) => item !== id);
    switch (bookState(id, selected, excluded)) {
        case 'default':
            return { selected: [...without(selected), id], excluded: without(excluded) };
        case 'selected':
            return { selected: without(selected), excluded: [...without(excluded), id] };
        default:
            return { selected: without(selected), excluded: without(excluded) };
    }
}

export const BOOK_STATE_TITLES: Record<BookState, string> = {
    default: 'Default: only keyword matches and forced entries are sent. Click to select the whole book.',
    selected: 'Selected: every entry is sent. Click to exclude the book.',
    excluded: 'Excluded: nothing from this book is sent. Click to go back to the default.',
};

export const SOURCE_LABELS: Record<LbBookInfo['source'], { short: string; title: string }> = {
    character: { short: 'Char', title: "Linked to the chat's character" },
    persona: { short: 'Persona', title: "Attached to the chat's persona" },
    chat: { short: 'Chat', title: 'Attached to this chat' },
    global: { short: 'Global', title: 'Active in every chat' },
};

/** The Manager footer: counts only cover books that are active in this chat (the lists are global). */
export function footerText(opts: {
    books: readonly Pick<LbBookInfo, 'id'>[];
    selected: readonly string[];
    excluded: readonly string[];
    autoKeyword: boolean;
}): string {
    const ids = new Set(opts.books.map((book) => book.id));
    const selected = opts.selected.filter((id) => ids.has(id) && !opts.excluded.includes(id)).length;
    const excluded = opts.excluded.filter((id) => ids.has(id)).length;
    return `${selected} selected · ${excluded} excluded · Auto-keywords ${opts.autoKeyword ? 'ON' : 'OFF'}`;
}

// ---- entries (Manager main pane) ---------------------------------------------------------------------------------

export type Overrides = Record<string, boolean>;

/** Spec §3.7.2 cycle: undefined → (constant and enabled ? off : on) → off → undefined. */
export function nextOverride(current: boolean | undefined, entry: Pick<LbEntry, 'constant' | 'disabled'>): boolean | undefined {
    if (current === undefined) return entry.constant && !entry.disabled ? false : true;
    return current === true ? false : undefined;
}

/** A copy of `overrides` with `value` set for `entryId`; undefined removes it. */
export function withOverride(overrides: Overrides, entryId: string, value: boolean | undefined): Overrides {
    const next = { ...overrides };
    if (value === undefined) delete next[entryId];
    else next[entryId] = value;
    return next;
}

/** Force every entry of one book on or off (true/false), or clear them (undefined). Other books are untouched. */
export function withBulkOverrides(overrides: Overrides, entries: readonly Pick<LbEntry, 'id'>[], value: boolean | undefined): Overrides {
    const next = { ...overrides };
    for (const entry of entries) {
        if (value === undefined) delete next[entry.id];
        else next[entry.id] = value;
    }
    return next;
}

export interface EntryIndicator {
    kind: 'on' | 'off' | 'ctx' | 'none';
    glyph: string;
    title: string;
}

/** Spec §3.7.2: override true/false first; else constant and enabled counts as forced on; else in context or plain. */
export function entryIndicator(
    entry: Pick<LbEntry, 'constant' | 'disabled'>,
    override: boolean | undefined,
    inContext: boolean,
): EntryIndicator {
    if (override === true) return { kind: 'on', glyph: '✓', title: 'Forced on for Copilot. Click to force off.' };
    if (override === false) return { kind: 'off', glyph: '✕', title: 'Forced off for Copilot. Click to use the default.' };
    if (entry.constant && !entry.disabled) return { kind: 'on', glyph: '✓', title: 'Constant entry, sent by default. Click to force off.' };
    if (inContext) return { kind: 'ctx', glyph: '~', title: 'In Copilot context now (keyword match). Click to force on.' };
    return { kind: 'none', glyph: '~', title: 'Default: sent only on a keyword match. Click to force on.' };
}

export function entryName(entry: Pick<LbEntry, 'id' | 'comment'>): string {
    return entry.comment?.trim() || `Entry ${entry.id.slice(0, 8)}`;
}

/** First `max` keys joined with " · ", or an em dash. */
export function keyPreview(entry: Pick<LbEntry, 'key'>, max = 5): string {
    const keys = (entry.key ?? []).filter(Boolean).slice(0, max);
    return keys.length ? keys.join(' · ') : '—';
}

/** Case-insensitive substring match on name, content or keys (spec §3.7.2). */
export function filterEntries<T extends Pick<LbEntry, 'comment' | 'content' | 'key'>>(entries: readonly T[], query: string): T[] {
    const q = query.trim().toLowerCase();
    if (!q) return [...entries];
    return entries.filter(
        (entry) =>
            (entry.comment ?? '').toLowerCase().includes(q) ||
            (entry.content ?? '').toLowerCase().includes(q) ||
            (entry.key ?? []).join(' ').toLowerCase().includes(q),
    );
}

/** "a, b ,, c" → ["a", "b", "c"] (empties dropped, as in the Manager's detail form). */
export function parseKeyList(text: string): string[] {
    return text
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

export interface EntryDraft {
    comment: string;
    key: string;
    keysecondary: string;
    content: string;
}

export function draftFromEntry(entry: LbEntry): EntryDraft {
    return {
        comment: entry.comment ?? '',
        key: (entry.key ?? []).join(', '),
        keysecondary: (entry.keysecondary ?? []).join(', '),
        content: entry.content ?? '',
    };
}

/** Only the fields the user changed (spec: "Save with only changed fields"). Empty when nothing changed. */
export function changedEntryPatch(entry: LbEntry, draft: EntryDraft): LbEntryPatch {
    const patch: LbEntryPatch = {};
    const base = draftFromEntry(entry);
    if (draft.comment !== (entry.comment ?? '')) patch.comment = draft.comment;
    // Keys are parsed only when their text was edited: a key that holds a comma or spaces would not survive a round trip.
    if (draft.key !== base.key) {
        const key = parseKeyList(draft.key);
        if (!sameList(key, entry.key ?? [])) patch.key = key;
    }
    if (draft.keysecondary !== base.keysecondary) {
        const secondary = parseKeyList(draft.keysecondary);
        if (!sameList(secondary, entry.keysecondary ?? [])) patch.keysecondary = secondary;
    }
    if (draft.content !== (entry.content ?? '')) patch.content = draft.content;
    return patch;
}

// ---- history lines (under a message) -----------------------------------------------------------------------------

/** The status word of a history line: the bold marker every formatter writes, else a bare word (older text). */
function historyStatus(line: string): 'ACCEPTED' | 'REJECTED' | 'DISMISSED' | null {
    const marked = line.match(/\*\*(ACCEPTED|REJECTED|DISMISSED)/);
    if (marked) return marked[1] as 'ACCEPTED' | 'REJECTED' | 'DISMISSED';
    // A character or entry name may hold a status word, so the first marker decides when there is one.
    const bare = line.match(/ACCEPTED|REJECTED|DISMISSED/);
    return bare ? (bare[0] as 'ACCEPTED' | 'REJECTED' | 'DISMISSED') : null;
}

/** "X applied, Y rejected, Z dismissed" (zero parts left out), else "N change(s)" (spec §3.5.5). Lorebook, character and chat lines alike. */
export function historySummary(lines: readonly string[]): string {
    const statuses = lines.map(historyStatus);
    const applied = statuses.filter((status) => status === 'ACCEPTED').length;
    const rejected = statuses.filter((status) => status === 'REJECTED').length;
    const dismissed = statuses.filter((status) => status === 'DISMISSED').length;
    const parts = [applied && `${applied} applied`, rejected && `${rejected} rejected`, dismissed && `${dismissed} dismissed`].filter(Boolean);
    if (parts.length) return parts.join(', ');
    return `${lines.length} change${lines.length === 1 ? '' : 's'}`;
}

/** The line without markdown, and only the part after the status word. */
export function historyLineText(line: string): string {
    const plain = line.replace(/\*\*/g, '').replace(/`/g, '');
    const match = plain.match(/(?:ACCEPTED|REJECTED|DISMISSED[^:]*): (.+)/);
    return (match ? match[1] : plain).trim();
}

export type HistoryTone = 'accepted' | 'rejected' | 'other';

export function historyTone(line: string): HistoryTone {
    const status = historyStatus(line);
    if (status === 'ACCEPTED') return 'accepted';
    if (status === 'REJECTED') return 'rejected';
    return 'other';
}

// ---- proposal card -----------------------------------------------------------------------------------------------

/** One pending change on the card. `validation`: undefined = not checked yet, null = the check itself failed. */
export interface CardItem {
    id: number;
    change: LbChange;
    validation?: LbValidation | null;
    /** Why the last apply failed; cleared by an edit. */
    error?: string;
}

/** A copy that shares nothing mutable with the parsed change (the panel edits patches in place otherwise). */
export function cloneChange(change: LbChange): LbChange {
    return {
        ...change,
        triggers: Array.isArray(change.triggers) ? [...change.triggers] : change.triggers,
        patches: change.patches?.map((patch) => ({ ...patch })),
    };
}

/** Stable text for a change: key order and undefined fields do not matter. */
export function changeKey(change: LbChange): string {
    const entries = Object.entries(change as unknown as Record<string, unknown>)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(entries);
}

export const ACTION_LABELS: Record<LbChange['action'], string> = {
    add: '+ Add',
    edit: '✎ Edit',
    patch: '✂ Patch',
    prepend: '⬆ Prepend',
    append: '⬇ Append',
    delete: '✕ Remove',
};

/** Display name: the proposal's name, else the entry's current name, else its id (spec §3.5.1). */
export function itemName(item: Pick<CardItem, 'change' | 'validation'>): string {
    return item.change.name || item.validation?.originalName || `Entry #${item.change.uid ?? '?'}`;
}

/** The reason Apply is blocked or the item is flagged: a failed apply wins over validation. */
export function itemWarning(item: Pick<CardItem, 'validation' | 'error'>): string | null {
    if (item.error) return item.error;
    if (item.validation && !item.validation.ok) return item.validation.error || 'This change cannot be applied.';
    return null;
}

/** An item that failed validation (not one that merely failed to validate): Apply is disabled for it. */
export const isInvalid = (item: Pick<CardItem, 'validation' | 'error'>): boolean => !!item.validation && !item.validation.ok;

/** Option names for the book dropdown: unique active names, then the proposal's own name if it is not among them. */
export function bookNameOptions(activeNames: readonly string[], own?: string): string[] {
    const names: string[] = [];
    for (const name of activeNames) if (name && !names.includes(name)) names.push(name);
    if (own && !names.includes(own)) names.unshift(own);
    return names;
}

export type ResolveMode =
    | { kind: 'apply-one'; id: number }
    | { kind: 'reject-one'; id: number }
    | { kind: 'apply-all' }
    | { kind: 'reject-all' }
    | { kind: 'dismiss' };

export interface ResolvePlan {
    apply: LbChange[];
    reject: LbChange[];
    dismiss: LbChange[];
    keep: LbChange[];
    /** Item ids of `apply`, in order (results line up with these). */
    applyIds: number[];
    /** Item ids that leave the card whatever the results are (rejected and dismissed). */
    leaveIds: number[];
}

/** What to send to lorebook.resolve. Apply all skips invalid items, which stay pending (D18). */
export function planResolve(items: readonly CardItem[], mode: ResolveMode): ResolvePlan {
    const send = (chosen: readonly CardItem[]) => chosen.map((item) => item.change);
    const plan: ResolvePlan = { apply: [], reject: [], dismiss: [], keep: [], applyIds: [], leaveIds: [] };
    let chosen: CardItem[] = [];
    switch (mode.kind) {
        case 'apply-one':
            chosen = items.filter((item) => item.id === mode.id);
            plan.apply = send(chosen);
            plan.applyIds = chosen.map((item) => item.id);
            break;
        case 'apply-all':
            chosen = items.filter((item) => !isInvalid(item));
            plan.apply = send(chosen);
            plan.applyIds = chosen.map((item) => item.id);
            break;
        case 'reject-one':
            chosen = items.filter((item) => item.id === mode.id);
            plan.reject = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
        case 'reject-all':
            chosen = [...items];
            plan.reject = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
        case 'dismiss':
            chosen = [...items];
            plan.dismiss = send(chosen);
            plan.leaveIds = chosen.map((item) => item.id);
            break;
    }
    const chosenIds = new Set(chosen.map((item) => item.id));
    plan.keep = send(items.filter((item) => !chosenIds.has(item.id)));
    return plan;
}

/**
 * Card state after lorebook.resolve answered: rejected and dismissed items are gone, applied items that succeeded are
 * gone, applied items that failed stay pending with the backend's reason (D18). Works by id, so it gives the same
 * answer whether or not the re-parsed message has already replaced the items.
 */
export function settleResolve(
    items: readonly CardItem[],
    plan: Pick<ResolvePlan, 'applyIds' | 'leaveIds'>,
    results: ReadonlyArray<{ ok: boolean; error?: string }>,
): CardItem[] {
    const leaving = new Set(plan.leaveIds);
    const outcome = new Map<number, { ok: boolean; error?: string }>();
    plan.applyIds.forEach((id, index) => outcome.set(id, results[index] ?? { ok: false, error: 'No result from the backend.' }));
    const next: CardItem[] = [];
    for (const item of items) {
        if (leaving.has(item.id)) continue;
        const result = outcome.get(item.id);
        if (!result) next.push(item);
        else if (!result.ok) next.push({ ...item, error: result.error || 'The change could not be applied.' });
    }
    return next;
}

/**
 * Re-sync the card with the changes parsed from the message after its text changed. An item whose change is still in
 * the message keeps its identity (validation, error, edits); the others are new. Order follows the message.
 */
export function reconcileItems(prev: readonly CardItem[], parsed: readonly LbChange[], nextId: () => number): CardItem[] {
    const free = [...prev];
    return parsed.map((change) => {
        const key = changeKey(change);
        const at = free.findIndex((item) => changeKey(item.change) === key);
        if (at >= 0) return free.splice(at, 1)[0];
        return { id: nextId(), change: cloneChange(change) };
    });
}

/** Toast text for the number of successful applies (original wording), or null for none. */
export function appliedToast(count: number): string | null {
    if (count <= 0) return null;
    return count === 1 ? '[LB] Change applied.' : `[LB] ${count} changes applied.`;
}

/** "Keys: a, b" or "Keys: keep original". */
export function keysLine(change: Pick<LbChange, 'triggers'>): { text: string; keep: boolean } {
    if (change.triggers == null) return { text: 'Keys: keep original', keep: true };
    return { text: `Keys: ${change.triggers.length ? change.triggers.join(', ') : '(none)'}`, keep: false };
}

/** Preview text of a change: its content, or what its patches write. */
export function previewSource(change: LbChange): string {
    if (change.action === 'patch') return (change.patches ?? []).map((patch) => patch.replace).join(' … ');
    return change.content ?? '';
}

/** First `max` characters plus an ellipsis when cut. */
export function clip(text: string, max = 120): string {
    return text.length > max ? `${text.slice(0, max)}…` : text;
}
