// Fuzzy anchor matching for lorebook patches. Port of ST-Copilot src/utils/util-text.js:71-227
// (`applySearchReplaceToField` and its helpers) (MIT, Copyright (c) 2026 Quaren).
// Spec: docs/st-copilot-spec.md Part 3 §3.4; design: docs/phase2-design.md.

const TOKEN_RE = /[a-zA-Z0-9À-ÿ]+/g;
const TRAILING_PUNCT_RE = /^[^a-zA-Z0-9À-ÿ]+/;
const LEADING_PUNCT_RE = /[^a-zA-Z0-9À-ÿ]+$/;

/** Standard two-row Levenshtein distance over UTF-16 code units (src/utils/util-text.js:77-94). */
export function levenshtein(a: string, b: string): number {
    if (a === b) return 0;
    const l1 = a.length;
    const l2 = b.length;
    if (l1 === 0) return l2;
    if (l2 === 0) return l1;
    let prev = new Int32Array(l2 + 1);
    let curr = new Int32Array(l2 + 1);
    for (let j = 0; j <= l2; j++) prev[j] = j;
    for (let i = 1; i <= l1; i++) {
        curr[0] = i;
        for (let j = 1; j <= l2; j++) {
            const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
            curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        const temp = prev;
        prev = curr;
        curr = temp;
    }
    return prev[l2];
}

/** Token similarity (src/utils/util-text.js:96-103). The prefix rule wins outright, it is not a floor. */
function sim(t1: string, t2: string): number {
    if (t1 === t2) return 1.0;
    if (t1.length >= 3 && t2.length >= 3 && (t1.startsWith(t2) || t2.startsWith(t1))) return 0.85;
    return 1 - levenshtein(t1, t2) / Math.max(t1.length, t2.length);
}

interface Token {
    text: string;
    start: number;
    end: number;
}

function tokensWithOffsets(text: string): Token[] {
    const tokens: Token[] = [];
    TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN_RE.exec(text)) !== null) {
        tokens.push({ text: match[0].toLowerCase(), start: match.index, end: TOKEN_RE.lastIndex });
    }
    return tokens;
}

function queryTokens(text: string): string[] {
    TOKEN_RE.lastIndex = 0;
    return text.toLowerCase().match(TOKEN_RE) ?? [];
}

/** Fuzzy range search (src/utils/util-text.js:115-178), with the leading-extension fix from spec §3.4.4. */
export function findFuzzyRange(
    srcText: string,
    queryText: string,
    minScore = 0.72,
): { start: number; end: number; score: number } | null {
    const srcTokens = tokensWithOffsets(srcText);
    const q = queryTokens(queryText);

    if (q.length === 0) {
        const i = srcText.indexOf(queryText.trim());
        return i !== -1 ? { start: i, end: i + queryText.trim().length, score: 1.0 } : null;
    }
    if (srcTokens.length === 0) return null;

    let best = 0;
    let bestStartIdx = -1;
    let bestEndIdx = -1;

    const minWinSize = Math.max(1, q.length - 1);
    const maxWinSize = q.length + 1;

    for (let winSize = minWinSize; winSize <= maxWinSize; winSize++) {
        for (let i = 0; i <= srcTokens.length - winSize; i++) {
            let total = 0;
            const compareCount = Math.max(q.length, winSize);
            for (let j = 0; j < compareCount; j++) {
                if (j >= q.length || j >= winSize) continue;
                total += sim(q[j], srcTokens[i + j].text);
            }
            const score = total / compareCount;
            if (score > best) {
                best = score;
                bestStartIdx = i;
                bestEndIdx = i + winSize - 1;
            }
        }
    }

    if (best < minScore) return null;

    let startPos = srcTokens[bestStartIdx].start;
    let endPos = srcTokens[bestEndIdx].end;

    const qLower = queryText.toLowerCase();
    const lastTok = q[q.length - 1];
    const lastTokIdx = qLower.lastIndexOf(lastTok);
    if (lastTokIdx !== -1) {
        const trail = queryText.slice(lastTokIdx + lastTok.length).match(TRAILING_PUNCT_RE);
        if (trail && srcText.slice(endPos, endPos + trail[0].length) === trail[0]) endPos += trail[0].length;
    }

    const firstTok = q[0];
    const firstTokIdx = qLower.indexOf(firstTok);
    if (firstTokIdx > 0) {
        const lead = queryText.slice(0, firstTokIdx).match(LEADING_PUNCT_RE);
        // Spec §3.4.4: require startPos >= lead.length; a negative slice start can never match.
        if (lead && startPos >= lead[0].length && srcText.slice(startPos - lead[0].length, startPos) === lead[0]) {
            startPos -= lead[0].length;
        }
    }

    return { start: startPos, end: endPos, score: best };
}

/** Search/replace with exact, range and fuzzy fallbacks (src/utils/util-text.js:71-227, spec §3.4.1). */
export function applySearchReplaceToField(
    fieldContent: string,
    searchText: string,
    replaceText: string,
): { result: string; matched: boolean } {
    if (!fieldContent) return { result: replaceText || '', matched: true };
    const src = fieldContent;
    const srch = searchText || '';
    const repl = replaceText || '';

    if (srch.trim()) {
        const exactIdx = src.indexOf(srch.trim());
        if (exactIdx !== -1) {
            return {
                result: src.slice(0, exactIdx) + repl + src.slice(exactIdx + srch.trim().length),
                matched: true,
            };
        }
    }

    let sepIdx = srch.indexOf(' || ');
    let sepLen = 4;
    if (sepIdx === -1) {
        sepIdx = srch.indexOf('||');
        sepLen = 2;
    }
    if (sepIdx === -1) {
        sepIdx = srch.indexOf('...');
        sepLen = 3;
    }

    if (sepIdx !== -1 && sepIdx > 0 && srch.length - sepIdx - sepLen > 0) {
        const startPart = srch.slice(0, sepIdx).trim();
        const endPart = srch.slice(sepIdx + sepLen).trim();
        if (startPart && endPart) {
            const startMatch = findFuzzyRange(src, startPart);
            if (startMatch) {
                const remainingSrc = src.slice(startMatch.end);
                const endMatch = findFuzzyRange(remainingSrc, endPart);
                if (endMatch) {
                    return {
                        result: src.slice(0, startMatch.start) + repl + src.slice(startMatch.end + endMatch.end),
                        matched: true,
                    };
                }
            }
        }
    }

    if (srch.trim()) {
        const match = findFuzzyRange(src, srch);
        if (match) return { result: src.slice(0, match.start) + repl + src.slice(match.end), matched: true };
    }

    return { result: src, matched: false };
}
