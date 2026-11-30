// Line and word diffing for the diff viewer. Port of ST-Copilot src/utils/util-diff.js (MIT, Copyright (c) 2026
// Quaren), returning data instead of HTML. Spec: docs/st-copilot-spec.md Part 3 §3.6; design: docs/phase2-design.md.

export interface DiffLine {
    type: 'added' | 'removed' | 'unchanged';
    text: string;
}

export interface Segment {
    text: string;
    changed: boolean;
}

export interface DiffRow {
    type: DiffLine['type'];
    segments: Segment[];
}

export interface SplitRow {
    type: 'changed' | 'unchanged';
    left: Segment[] | null;
    right: Segment[] | null;
}

/** A matched line, identical on both sides (the original escapes it whole). */
const unchangedRow = (text: string): SplitRow => ({
    type: 'unchanged',
    left: [{ text, changed: false }],
    right: [{ text, changed: false }],
});

const INLINE_TOKEN_RE = /[\w]+|[^\w\s]+|\s+/g;

/** Index pairs of a longest common subsequence (src/utils/util-diff.js:4-19). */
function computeLCS<T>(a: readonly T[], b: readonly T[]): [number, number][] {
    const m = a.length;
    const n = b.length;
    if (m === 0 || n === 0) return [];
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
    }
    const result: [number, number][] = [];
    let i = m;
    let j = n;
    while (i > 0 && j > 0) {
        if (a[i - 1] === b[j - 1]) {
            result.unshift([i - 1, j - 1]);
            i--;
            j--;
        } else if (dp[i - 1][j] > dp[i][j - 1]) i--;
        else j--;
    }
    return result;
}

function splitLines(text: string): string[] {
    return text ? text.replace(/\r\n/g, '\n').split('\n') : [];
}

/** Line diff with the original ordering: gaps before a match emit removed then added (util-diff.js:21-39). */
export function computeLineDiff(orig: string, mod: string): DiffLine[] {
    const a = splitLines(orig);
    const b = splitLines(mod);
    const lcs = computeLCS(a, b);
    const result: DiffLine[] = [];
    let ai = 0;
    let bi = 0;
    let li = 0;
    while (ai < a.length || bi < b.length) {
        if (li < lcs.length) {
            while (ai < lcs[li][0]) result.push({ type: 'removed', text: a[ai++] });
            while (bi < lcs[li][1]) result.push({ type: 'added', text: b[bi++] });
            result.push({ type: 'unchanged', text: a[ai++] });
            bi++;
            li++;
        } else {
            while (ai < a.length) result.push({ type: 'removed', text: a[ai++] });
            while (bi < b.length) result.push({ type: 'added', text: b[bi++] });
        }
    }
    return result;
}

/** Word-level diff of one line, consecutive changed tokens merged into one segment (util-diff.js:41-76). */
export function inlineDiff(oldLine: string, newLine: string): { old: Segment[]; new: Segment[] } {
    const a = oldLine.match(INLINE_TOKEN_RE) ?? [];
    const b = newLine.match(INLINE_TOKEN_RE) ?? [];
    const lcs = computeLCS(a, b);
    const oldSegments: Segment[] = [];
    const newSegments: Segment[] = [];
    let ai = 0;
    let bi = 0;
    let li = 0;

    const push = (segments: Segment[], text: string, changed: boolean): void => {
        if (!text) return;
        segments.push({ text, changed });
    };

    while (ai < a.length || bi < b.length) {
        if (li < lcs.length) {
            let removed = '';
            let added = '';
            while (ai < lcs[li][0]) removed += a[ai++];
            while (bi < lcs[li][1]) added += b[bi++];
            push(oldSegments, removed, true);
            push(newSegments, added, true);
            push(oldSegments, a[ai], false);
            push(newSegments, a[ai], false);
            ai++;
            bi++;
            li++;
        } else {
            let removed = '';
            let added = '';
            while (ai < a.length) removed += a[ai++];
            while (bi < b.length) added += b[bi++];
            push(oldSegments, removed, true);
            push(newSegments, added, true);
        }
    }
    return { old: oldSegments, new: newSegments };
}

/** Unified rows with paired removed/added runs highlighted per word (util-diff.js:78-115). */
export function unifiedRows(lines: DiffLine[]): DiffRow[] {
    const result: DiffRow[] = [];
    let i = 0;
    while (i < lines.length) {
        if (lines[i].type === 'removed') {
            const remStart = i;
            while (i < lines.length && lines[i].type === 'removed') i++;
            const remEnd = i;
            const addStart = i;
            while (i < lines.length && lines[i].type === 'added') i++;
            const addEnd = i;

            const remLines = lines.slice(remStart, remEnd);
            const addLines = lines.slice(addStart, addEnd);
            const maxLen = Math.max(remLines.length, addLines.length);
            for (let j = 0; j < maxLen; j++) {
                if (j < remLines.length && j < addLines.length) {
                    const pair = inlineDiff(remLines[j].text, addLines[j].text);
                    result.push({ type: 'removed', segments: pair.old });
                    result.push({ type: 'added', segments: pair.new });
                } else if (j < remLines.length) {
                    result.push({ type: 'removed', segments: [{ text: remLines[j].text, changed: true }] });
                } else {
                    result.push({ type: 'added', segments: [{ text: addLines[j].text, changed: true }] });
                }
            }
        } else if (lines[i].type === 'added') {
            result.push({ type: 'added', segments: [{ text: lines[i].text, changed: true }] });
            i++;
        } else {
            result.push({ type: 'unchanged', segments: [{ text: lines[i].text, changed: false }] });
            i++;
        }
    }
    return result;
}

/**
 * Split-view rows (util-diff.js:127-168): mismatched runs paired by index, matched lines as a both-sides row.
 * An empty cell is null. A changed cell is one segment, as the original escapes the whole line.
 */
export function splitRows(orig: string, mod: string): SplitRow[] {
    const a = splitLines(orig);
    const b = splitLines(mod);
    const lcs = computeLCS(a, b);
    const rows: SplitRow[] = [];
    let ai = 0;
    let bi = 0;
    let li = 0;

    const processMismatch = (startA: number, endA: number, startB: number, endB: number): void => {
        const remLines = a.slice(startA, endA);
        const addLines = b.slice(startB, endB);
        const maxLen = Math.max(remLines.length, addLines.length);
        for (let j = 0; j < maxLen; j++) {
            const hasRem = j < remLines.length;
            const hasAdd = j < addLines.length;
            if (hasRem && hasAdd) {
                const pair = inlineDiff(remLines[j], addLines[j]);
                rows.push({ type: 'changed', left: pair.old, right: pair.new });
            } else if (hasRem) {
                rows.push({ type: 'changed', left: [{ text: remLines[j], changed: true }], right: null });
            } else {
                rows.push({ type: 'changed', left: null, right: [{ text: addLines[j], changed: true }] });
            }
        }
    };

    while (ai < a.length || bi < b.length) {
        if (li < lcs.length) {
            processMismatch(ai, lcs[li][0], bi, lcs[li][1]);
            ai = lcs[li][0];
            bi = lcs[li][1];
            const text = a[ai];
            rows.push(unchangedRow(text));
            ai++;
            bi++;
            li++;
        } else {
            processMismatch(ai, a.length, bi, b.length);
            ai = a.length;
            bi = b.length;
        }
    }
    return rows;
}
