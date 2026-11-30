// Selection rules of the message picker (ui-chat.js setupChatPickerListeners). Pure: ids in, ids out.
import type { PickerMessage } from '../../shared/types';

export type PickerSelection = ReadonlySet<string>;

/** Ids of the selected messages in chat order (what session.setPicked stores). */
export function orderedIds(messages: readonly PickerMessage[], selected: PickerSelection): string[] {
    return messages.filter((m) => selected.has(m.id)).map((m) => m.id);
}

export function selectAll(messages: readonly PickerMessage[]): Set<string> {
    return new Set(messages.map((m) => m.id));
}

/** The last `count` messages of the chat (count is clamped to 0..length). */
export function selectLast(messages: readonly PickerMessage[], count: number): Set<string> {
    const n = Math.max(0, Math.min(messages.length, Math.floor(count) || 0));
    return new Set(n ? messages.slice(-n).map((m) => m.id) : []);
}

export function invert(messages: readonly PickerMessage[], selected: PickerSelection): Set<string> {
    return new Set(messages.filter((m) => !selected.has(m.id)).map((m) => m.id));
}

function withState(selected: PickerSelection, ids: Iterable<string>, on: boolean): Set<string> {
    const next = new Set(selected);
    for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
    }
    return next;
}

/** Shift-click: every message between the last clicked one and this one (inclusive) takes the opposite of this one's state. */
export function toggleRange(messages: readonly PickerMessage[], selected: PickerSelection, fromId: string, toId: string): Set<string> {
    const from = messages.findIndex((m) => m.id === fromId);
    const to = messages.findIndex((m) => m.id === toId);
    if (from < 0 || to < 0) return new Set(selected);
    const [lo, hi] = from < to ? [from, to] : [to, from];
    return withState(selected, messages.slice(lo, hi + 1).map((m) => m.id), !selected.has(toId));
}

const sameAuthor = (a: PickerMessage, b: PickerMessage) => a.role === b.role && a.name === b.name;

/** Ctrl-click: every message by the same author takes the opposite of this one's state. */
export function toggleSameAuthor(messages: readonly PickerMessage[], selected: PickerSelection, id: string): Set<string> {
    const target = messages.find((m) => m.id === id);
    if (!target) return new Set(selected);
    return withState(selected, messages.filter((m) => sameAuthor(m, target)).map((m) => m.id), !selected.has(id));
}

/** Alt-click: every message by someone else takes the opposite of this one's state. */
export function toggleOtherAuthors(messages: readonly PickerMessage[], selected: PickerSelection, id: string): Set<string> {
    const target = messages.find((m) => m.id === id);
    if (!target) return new Set(selected);
    return withState(selected, messages.filter((m) => !sameAuthor(m, target)).map((m) => m.id), !selected.has(id));
}

/** Stored picks whose message is no longer in the chat (they drop out when the picks are saved). */
export function missingPickCount(stored: readonly string[] | undefined, messages: readonly PickerMessage[]): number {
    if (!stored?.length) return 0;
    const present = new Set(messages.map((m) => m.id));
    return stored.filter((id) => !present.has(id)).length;
}
