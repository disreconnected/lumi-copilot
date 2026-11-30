// Lorebook selection, matching, outlet expansion and prompt block assembly. Port of ST-Copilot
// src/features/feature-lorebook-engine.js:242-443,663-714 (MIT, Copyright (c) 2026 Quaren), documented by
// docs/st-copilot-spec.md Part 3 §3.2/§3.3.1 and adapted to ids in docs/phase2-design.md (D15-D17, D21).
import type { ActiveEntry, CopilotMessage, LbBook, LbEntry, RoleplayMessage } from './types';
import type { EffectiveSettings } from './settings';
import { DEFAULT_LB_MANAGE_PROMPT, LB_FORMAT_BLOCK } from './prompts';

export interface LorebookContext {
    block: string;
    active: ActiveEntry[];
    omitted: number;
}

/** Scripts written without spaces between words: their letters never block a whole-word match. */
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Word character for whole-word matching: a letter, a digit or '_', except letters of spaceless scripts. */
function isWordChar(ch: string): boolean {
    return ch !== '' && /[\p{L}\p{N}_]/u.test(ch) && !SPACELESS.test(ch);
}

/** Literal rule: substring, case-insensitive unless caseSensitive; whole-word matches must not touch a word char. */
function literalMatches(key: string, text: string, caseSensitive: boolean, wholeWords: boolean): boolean {
    if (!key) return false;
    const needle = caseSensitive ? key : key.toLowerCase();
    const haystack = caseSensitive ? text : text.toLowerCase();
    if (!wholeWords) return haystack.includes(needle);

    let from = 0;
    while (from <= haystack.length - needle.length) {
        const index = haystack.indexOf(needle, from);
        if (index === -1) return false;
        const before = index > 0 ? haystack[index - 1] : '';
        const after = index + needle.length < haystack.length ? haystack[index + needle.length] : '';
        if (!isWordChar(before) && !isWordChar(after)) return true;
        from = index + 1;
    }
    return false;
}

/** Does one key match? See docs/phase2-design.md `keyMatches`. */
export function keyMatches(
    key: string,
    text: string,
    entry: Pick<LbEntry, 'case_sensitive' | 'match_whole_words' | 'use_regex'>,
): boolean {
    if (typeof key !== 'string' || !key) return false;

    const slash = /^\/(.+)\/([gimsuy]*)$/.exec(key);
    if (slash) {
        try {
            // Flags come from the key itself, as in the original `/pattern/flags` form.
            return new RegExp(slash[1], slash[2]).test(text);
        } catch (_) {
            // An invalid regex falls back to the literal rule (slashes included, as in the original).
            return literalMatches(key, text, entry.case_sensitive, entry.match_whole_words);
        }
    }

    if (entry.use_regex) {
        try {
            return new RegExp(key, entry.case_sensitive ? '' : 'i').test(text);
        } catch (_) {
            // Invalid regex: fall back to the literal rule.
        }
    }

    return literalMatches(key, text, entry.case_sensitive, entry.match_whole_words);
}

function stringKeys(raw: unknown): string[] {
    return Array.isArray(raw) ? raw.filter((key): key is string => typeof key === 'string') : [];
}

/** Primary keys plus, when selective, the secondary keys under selective_logic. See design. */
export function entryMatches(entry: LbEntry, text: string): boolean {
    if (entry.disabled) return false;
    if (!text) return false;

    const keys = stringKeys(entry.key);
    if (!keys.length) return false;
    if (!keys.some((key) => keyMatches(key, text, entry))) return false;

    const secondary = stringKeys(entry.keysecondary);
    if (!entry.selective || !secondary.length) return true;

    const matches = (key: string) => keyMatches(key, text, entry);
    switch (entry.selective_logic) {
        case 0: // AND ANY
            return secondary.some(matches);
        case 1: // NOT ALL
            return !secondary.every(matches);
        case 2: // NOT ANY
            return !secondary.some(matches);
        case 3: // AND ALL
            return secondary.every(matches);
        default:
            return secondary.some(matches);
    }
}

/** Outlet name ('' if not an outlet). See docs/phase2-design.md and spec 3.2.4 d. */
export function outletName(entry: LbEntry): string {
    const extensions = (entry.extensions ?? {}) as Record<string, unknown>;
    const candidates: unknown[] = [entry.automation_id, extensions.outlet_name, extensions.outlet];
    for (const value of candidates) {
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    if (entry.position === 7) {
        return typeof entry.group_name === 'string' ? entry.group_name.trim() : '';
    }
    return '';
}

/** Scan text (spec 3.2.4 step 4). */
export function buildScanText(roleplay: RoleplayMessage[], copilot: CopilotMessage[], copilotDepth: number): string {
    const userTexts: string[] = [];
    const otherTexts: string[] = [];
    for (const message of roleplay) {
        if (message.role === 'user') userTexts.push(message.content);
        else otherTexts.push(message.content);
    }
    const userJoined = userTexts.join('\n');
    const otherJoined = otherTexts.join('\n');
    const roleplayText = userJoined || otherJoined ? `${userJoined}\n${otherJoined}` : '';

    const copilotMessages = copilot.filter((message) => message.role !== 'system');
    const depth = Number.isFinite(copilotDepth) ? Math.floor(copilotDepth) : 0;
    // slice(-0) returns every message, as in the original.
    const used = depth > 0 ? copilotMessages.slice(-depth) : copilotMessages;
    const copilotText = used.map((message) => message.content).join('\n');

    return [roleplayText, copilotText].filter(Boolean).join('\n');
}

/** Sort key of an entry inside its book (design: displayIndex when numeric, else order_value). */
function entryOrder(entry: LbEntry): number {
    const raw = (entry.extensions ?? {}).displayIndex;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    return typeof entry.order_value === 'number' && Number.isFinite(entry.order_value) ? entry.order_value : 0;
}

/** Entries of a book in injection order, ties broken by their stored order (stable). */
function orderedEntries(entries: LbEntry[]): LbEntry[] {
    return entries
        .map((entry, index) => ({ entry, index, order: entryOrder(entry) }))
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map((item) => item.entry);
}

interface Candidate {
    book: LbBook;
    bookIndex: number;
    entryIndex: number;
    entry: LbEntry;
    outlet: boolean;
    outletNm: string;
    /** 0 forced on, 1 constant, 2 keyword, 3 selected book (D17). */
    priority: number;
}

function entryLabel(entry: LbEntry): string {
    return entry.comment || `Entry #${entry.id}`;
}

/** Spec 3.2.4 with D15-D17 and the original template strings. */
export function buildLorebookContext(books: LbBook[], settings: EffectiveSettings, scanText: string): LorebookContext {
    const overrides = (settings.lorebookEntryOverrides ?? {}) as Record<string, unknown>;
    const selected = new Set(
        Array.isArray(settings.lorebookSelectedBooks) ? settings.lorebookSelectedBooks : [],
    );
    const autoKeyword = !!settings.lorebookAutoKeyword && !!scanText;

    const candidates: Candidate[] = [];
    books.forEach((book, bookIndex) => {
        orderedEntries(book.entries).forEach((entry, entryIndex) => {
            if (!entry.content) return;

            const override = overrides[entry.id];
            if (override === false) return;

            const isConstant = !!entry.constant && !entry.disabled;
            const isSelected = selected.has(book.id);
            const keyword = autoKeyword && entryMatches(entry, scanText);
            if (!(override === true || isConstant || isSelected || keyword)) return;

            const outletNm = outletName(entry);
            const outlet = outletNm !== '' || entry.position === 7;
            // The original never emits a disabled outlet entry, even when a selected book includes it.
            if (outlet && entry.disabled) return;

            const priority = override === true ? 0 : isConstant ? 1 : keyword ? 2 : 3;
            candidates.push({ book, bookIndex, entryIndex, entry, outlet, outletNm, priority });
        });
    });

    const configuredMax = settings.lorebookMaxEntries;
    const max = typeof configuredMax === 'number' && Number.isFinite(configuredMax) ? Math.max(0, Math.floor(configuredMax)) : 0;

    let kept: Candidate[] = candidates;
    let omitted = 0;
    if (max > 0 && candidates.length > max) {
        const ranked = candidates
            .slice()
            .sort(
                (a, b) =>
                    a.priority - b.priority || a.bookIndex - b.bookIndex || a.entryIndex - b.entryIndex,
            );
        kept = ranked.slice(0, max);
        omitted = candidates.length - max;
        kept.sort((a, b) => a.bookIndex - b.bookIndex || a.entryIndex - b.entryIndex);
    }

    if (!kept.length) return { block: '', active: [], omitted: 0 };

    let block = '\n\n<lorebook_context>\n';
    const active: ActiveEntry[] = [];

    const byBook = new Map<LbBook, Candidate[]>();
    const outlets: Candidate[] = [];
    for (const candidate of kept) {
        if (candidate.outlet) {
            outlets.push(candidate);
            continue;
        }
        const list = byBook.get(candidate.book);
        if (list) list.push(candidate);
        else byBook.set(candidate.book, [candidate]);
    }

    for (const [book, list] of byBook) {
        block += `## ${book.name}\n`;
        for (const candidate of list) {
            const entry = candidate.entry;
            block += `### ${entryLabel(entry)} (uid: ${entry.id})`;
            const keys = stringKeys(entry.key);
            if (keys.length) block += ` [keys: ${keys.slice(0, 5).join(', ')}]`;
            block += `\n${entry.content}\n\n`;

            active.push({
                bookId: book.id,
                bookName: book.name,
                entryId: entry.id,
                entryName: entry.comment || `#${entry.id}`,
                outlet: false,
            });
        }
    }

    if (outlets.length) {
        const lines = outlets.map(
            (candidate) =>
                `### ${entryLabel(candidate.entry)} (uid: ${candidate.entry.id}, book: "${candidate.book.name}") [outlet name: ${candidate.outletNm}]\n${candidate.entry.content}`,
        );
        block += `## Outlet Entries (injected only where an outlet::<name> macro is manually placed elsewhere, not directly)\n${lines.join('\n\n')}\n\n`;

        for (const candidate of outlets) {
            active.push({
                bookId: candidate.book.id,
                bookName: candidate.book.name,
                entryId: candidate.entry.id,
                entryName: candidate.entry.comment || `#${candidate.entry.id}`,
                outlet: true,
            });
        }
    }

    if (omitted > 0) {
        block += `(${omitted} more lorebook entries left out: Copilot's entry limit is ${max})\n`;
    }

    block += '</lorebook_context>';
    return { block, active, omitted };
}

/** Spec 3.3.1 in the port's shape: the active list is the unique book names in `active`. */
export function buildLorebookInstructions(settings: EffectiveSettings, active: ActiveEntry[]): string {
    if (!settings.lorebookAIManageEnabled) return '';

    const bookNames = [...new Set(active.map((entry) => entry.bookName))];
    const activeBooksStr = bookNames.length > 0 ? bookNames.map((name) => `"${name}"`).join(', ') : 'None';

    let rawPrompt =
        typeof settings.lorebookManagePrompt === 'string' && settings.lorebookManagePrompt
            ? settings.lorebookManagePrompt
            : DEFAULT_LB_MANAGE_PROMPT;

    if (!rawPrompt.includes('{{active_lorebooks}}')) {
        if (rawPrompt.includes('Format requirment:')) {
            rawPrompt = rawPrompt.replace(
                'Format requirment:',
                'Active lorebooks: {{active_lorebooks}}\n\nFormat requirment:',
            );
        } else {
            rawPrompt = `Active lorebooks: {{active_lorebooks}}\n\n${rawPrompt}`;
        }
    }

    const prompt = rawPrompt
        .replace('{{active_lorebooks}}', activeBooksStr)
        .replace('{{lorebook_output}}', LB_FORMAT_BLOCK);

    return `<lorebook_management>\n${prompt}\n</lorebook_management>`;
}

/** Replace every literal `{{outlet::<name>}}` with the matching entries' contents joined '\n'. */
function replaceOutlet(text: string, name: string, books: LbBook[]): string {
    const searchName = name.trim();
    const contents: string[] = [];
    for (const book of books) {
        for (const entry of book.entries ?? []) {
            if (entry.disabled) continue;
            if (outletName(entry) !== searchName) continue;
            contents.push(entry.content);
        }
    }

    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A replacer function keeps `$&`/`$1` in entry content literal (the original substitutes them).
    return text.replace(new RegExp(`\\{\\{outlet::${escaped}\\}\\}`, 'g'), () => contents.join('\n'));
}

/** Spec 3.2.5, synchronous and without macro expansion, depth limit 3. */
export function expandOutlets(text: string, books: LbBook[], depth = 0): string {
    if (!text || typeof text !== 'string' || !text.includes('{{outlet::') || depth > 3) return text;

    const names = [...new Set([...text.matchAll(/\{\{outlet::(.*?)\}\}/gi)].map((match) => match[1]))];
    if (!names.length) return text;

    let result = text;
    for (const name of names) result = replaceOutlet(result, name, books);

    if (result.includes('{{outlet::')) result = expandOutlets(result, books, depth + 1);
    return result;
}
