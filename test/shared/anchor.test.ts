import { existsSync } from 'node:fs';
import { describe, expect, mock, test } from 'bun:test';
import * as ours from '../../src/shared/anchor';

// Optional differential check against an ST-Copilot checkout. Set ST_COPILOT_SRC to its src folder.
const ORIGINAL_DIR = process.env.ST_COPILOT_SRC ?? 'G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src';
const ORIGINAL_FILE = `${ORIGINAL_DIR}/utils/util-text.js`;
const available = existsSync(ORIGINAL_FILE);

describe('spec §3.4.5 conformance vectors', () => {
    const SRC = 'The ancient castle was built in 1240 by a grumpy dwarf. It stands tall.';

    test('1: range with a trailing period absorbed', () => {
        expect(ours.applySearchReplaceToField(SRC, 'The ancient castle || grumpy dwarf.', 'X.')).toEqual({
            result: 'X. It stands tall.',
            matched: true,
        });
    });

    test('2: fuzzy window [ancient, castle, was] scores 0.95', () => {
        expect(ours.applySearchReplaceToField(SRC, 'ancient castles was', 'Y')).toEqual({
            result: 'The Y built in 1240 by a grumpy dwarf. It stands tall.',
            matched: true,
        });
    });

    test('3: exact match', () => {
        expect(ours.applySearchReplaceToField(SRC, 'It stands tall', 'Z')).toEqual({
            result: 'The ancient castle was built in 1240 by a grumpy dwarf. Z.',
            matched: true,
        });
    });

    test('4: typo query scores below the threshold', () => {
        expect(ours.applySearchReplaceToField(SRC, 'teh ancent castel', 'W')).toEqual({ result: SRC, matched: false });
    });

    test('5: unrelated query', () => {
        expect(ours.applySearchReplaceToField(SRC, 'completely unrelated words here', 'Q')).toEqual({
            result: SRC,
            matched: false,
        });
    });

    test('6: empty field is replaced whole', () => {
        expect(ours.applySearchReplaceToField('', 'anything', 'R')).toEqual({ result: 'R', matched: true });
    });

    test('7: exact match on punctuation', () => {
        expect(ours.applySearchReplaceToField('Hello, world! (note) end.', '(note)', 'N')).toEqual({
            result: 'Hello, world! N end.',
            matched: true,
        });
    });

    test('8: range through ... with asymmetric punctuation', () => {
        expect(ours.applySearchReplaceToField('Hello, world! (note) end.', '"world!" ... end.', 'M')).toEqual({
            result: 'Hello, M',
            matched: true,
        });
    });
});

describe('sim and the prefix rule', () => {
    test('levenshtein basics', () => {
        expect(ours.levenshtein('', '')).toBe(0);
        expect(ours.levenshtein('', 'abc')).toBe(3);
        expect(ours.levenshtein('abc', '')).toBe(3);
        expect(ours.levenshtein('kitten', 'sitting')).toBe(3);
        expect(ours.levenshtein('same', 'same')).toBe(0);
    });

    test('a three-letter prefix scores 0.85 even when Levenshtein would score higher', () => {
        // castle/castles: prefix rule 0.85, Levenshtein would give 0.857 — matched through a window score.
        // Query "castle" against "castles" in a one-token field. 0.85 >= 0.72 so it matches at all.
        expect(ours.findFuzzyRange('castles', 'castle')).toEqual({ start: 0, end: 7, score: 0.85 });
    });

    test('the prefix rule needs both tokens to be at least three chars', () => {
        // "ca" vs "castles": no prefix rule, so 1 - 7/7 = 0 < 0.72.
        expect(ours.findFuzzyRange('castles', 'ca')).toBeNull();
    });
});

describe('findFuzzyRange details', () => {
    test('window sizes are len(q)-1..len(q)+1 and ties keep the smaller window', () => {
        // One-token query over "the quick brown": best is a single source token, leftmost on a tie.
        const m = ours.findFuzzyRange('the quick brown', 'brown');
        expect(m).toEqual({ start: 10, end: 15, score: 1 });
    });

    test('the trailing punctuation is absorbed only when it matches exactly', () => {
        expect(ours.findFuzzyRange('end. next', 'end.')).toEqual({ start: 0, end: 4, score: 1 });
        expect(ours.findFuzzyRange('end, next', 'end.')).toEqual({ start: 0, end: 3, score: 1 });
    });

    test('leading punctuation extends when present', () => {
        expect(ours.findFuzzyRange('a (note) b', '(note)')).toEqual({ start: 2, end: 8, score: 1 });
    });

    test('leading punctuation at offset 0 does not throw or mis-slice', () => {
        // ` (note` starts at 0; the negative-slice bug in the original would compare a tail substring.
        expect(ours.findFuzzyRange('(note) x', '(note)')).toEqual({ start: 0, end: 6, score: 1 });
    });

    test('query with no tokens falls back to a literal, trimmed search', () => {
        expect(ours.findFuzzyRange('Hello, world!', '!')).toEqual({ start: 12, end: 13, score: 1 });
        expect(ours.findFuzzyRange('Hello, world!', ' ? ')).toBeNull();
    });

    test('an empty source or an empty query has nothing to match', () => {
        expect(ours.findFuzzyRange('', 'word')).toBeNull();
    });

    test('minScore is inclusive', () => {
        // Same single-token match, threshold exactly at the score.
        expect(ours.findFuzzyRange('word', 'ward', 0.75)).toEqual({ start: 0, end: 4, score: 0.75 });
        expect(ours.findFuzzyRange('word', 'ward', 0.76)).toBeNull();
    });
});

describe('range mode separators', () => {
    const SRC = 'alpha beta gamma delta epsilon';

    test("' || ' replaces from the start anchor through the end anchor", () => {
        expect(ours.applySearchReplaceToField(SRC, 'beta || delta', 'X')).toEqual({
            result: 'alpha X epsilon',
            matched: true,
        });
    });

    test("'||' without spaces works", () => {
        expect(ours.applySearchReplaceToField(SRC, 'beta||delta', 'X')).toEqual({
            result: 'alpha X epsilon',
            matched: true,
        });
    });

    test("'...' works", () => {
        expect(ours.applySearchReplaceToField(SRC, 'beta...delta', 'X')).toEqual({
            result: 'alpha X epsilon',
            matched: true,
        });
    });

    test('the end anchor is searched only after the start match', () => {
        // "alpha" appears once, "beta" twice: the second beta must not be reachable from the first alpha.
        expect(ours.applySearchReplaceToField('alpha beta beta', 'alpha || beta', 'X')).toEqual({
            result: 'X beta',
            matched: true,
        });
    });

    test('a failed range falls through to a whole-string fuzzy match', () => {
        const src = 'one two three';
        // Range parts cannot be matched, but the whole untrimmed query ("one || zzz") tokenises to
        // [one, zzz]; that also fails, so the source is unchanged.
        expect(ours.applySearchReplaceToField(src, 'one || zzz', 'X')).toEqual({ result: src, matched: false });
    });

    test('a leading separator with an empty side is not a range', () => {
        const src = 'one two';
        // sepIdx 0 fails the `sepIdx > 0` guard, so the whole-string fuzzy match of "two" wins.
        expect(ours.applySearchReplaceToField(src, ' || two', 'X')).toEqual({ result: 'one X', matched: true });
        // A trailing empty side leaves nothing after the separator, so the range is skipped too and the
        // whole-string fuzzy match of "one" applies.
        expect(ours.applySearchReplaceToField(src, 'one || ', 'X')).toEqual({ result: 'X two', matched: true });
    });
});

describe('empty field rule', () => {
    test('empty content is replaced whole, even for an empty search', () => {
        expect(ours.applySearchReplaceToField('', '', 'R')).toEqual({ result: 'R', matched: true });
        expect(ours.applySearchReplaceToField('', 'x', '')).toEqual({ result: '', matched: true });
    });
});

// ─── Differential test against the original implementation ─────────────────────────────────────────────
// util-text.js imports util-debug.js, which reaches session.js and index.js (browser globals). Stubbing the
// debug module is enough to load it under bun.
describe.skipIf(!available)('differential test against the original applySearchReplaceToField', () => {
    let original: Record<string, unknown> = {};
    let ready = false;

    const load = async (): Promise<void> => {
        if (ready) return;
        mock.module(`${ORIGINAL_DIR}/utils/util-debug.js`, () => ({ _dbgAdd: () => {} }));
        original = await import(ORIGINAL_FILE);
        ready = true;
    };

    // Deterministic PRNG (mulberry32) so the generated cases are reproducible.
    const prng = (seed: number): (() => number) => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const WORDS = [
        'the', 'ancient', 'castle', 'was', 'built', 'in', 'grumpy', 'dwarf', 'it', 'stands', 'tall',
        'silver', 'river', 'beneath', 'moon', 'café', 'naïve', 'gate', 'green', 'stone', 'quiet',
        'whisper', 'shadow', 'ember', 'frost', 'wanderer', 'kingdom', 'crown', 'forest', 'oath',
    ];
    const PUNCT = ['.', ',', '!', '?', ';', ':', ' - ', ' (', ') ', '"', "'", ' — '];

    const makeCase = (rand: () => number): { src: string; search: string; replace: string } => {
        const wordCount = 4 + Math.floor(rand() * 14);
        const parts: string[] = [];
        for (let i = 0; i < wordCount; i++) {
            let w = WORDS[Math.floor(rand() * WORDS.length)];
            if (rand() < 0.2) w = w.toUpperCase();
            parts.push(w);
            if (rand() < 0.35) parts.push(PUNCT[Math.floor(rand() * PUNCT.length)]);
            else parts.push(' ');
        }
        const src = parts.join('').trim();

        const words = src.split(/\s+/);
        const kind = rand();
        let search: string;
        if (kind < 0.35) {
            // a literal substring
            const start = Math.floor(rand() * Math.max(1, src.length - 1));
            const len = 3 + Math.floor(rand() * Math.max(1, src.length - start - 3));
            search = src.slice(start, start + len);
        } else if (kind < 0.55) {
            // contiguous word run
            const i = Math.floor(rand() * Math.max(1, words.length - 1));
            search = words.slice(i, i + 1 + Math.floor(rand() * 3)).join(' ');
        } else if (kind < 0.75) {
            // word-dropped run
            const i = Math.floor(rand() * Math.max(1, words.length - 3));
            const run = words.slice(i, i + 3);
            search = [run[0], run[2]].filter(Boolean).join(' ');
        } else if (kind < 0.9) {
            // typo'd run
            const i = Math.floor(rand() * Math.max(1, words.length - 2));
            const run = words.slice(i, i + 2);
            search = run
                .map((w) => (rand() < 0.5 ? w.slice(0, -1) + 'z' : w + 's'))
                .join(' ');
        } else {
            // a range with one of the three separators
            const sep = rand() < 0.5 ? ' || ' : rand() < 0.5 ? ' || ' : '...';
            const i = Math.floor(rand() * Math.max(1, words.length - 2));
            search = `${words[i]}${sep}${words[Math.min(words.length - 1, i + 2)]}`;
        }

        const replace = rand() < 0.85 ? `R${Math.floor(rand() * 100)}` : '';
        return { src, search, replace };
    };

    test('300 generated cases agree with the original', async () => {
        await load();
        const fn = original.applySearchReplaceToField as (
            f: string,
            s: string,
            r: string,
        ) => { result: string; matched: boolean };
        expect(typeof fn).toBe('function');

        const rand = prng(0x5eed);
        // Leading-punctuation cases are included: the spec's fix (require startPos >= lead.length)
        // is behaviour-identical to the original here, because a negative `slice` start clamps to
        // `length + start` and, whenever that is >= end, yields '' \u2014 which can never equal a non-empty
        // punctuation run. The second test below checks that property on punctuation-heavy inputs.
        let compared = 0;
        let mismatches = 0;
        for (let i = 0; i < 300; i++) {
            const c = makeCase(rand);
            const expected = fn(c.src, c.search, c.replace);
            const actual = ours.applySearchReplaceToField(c.src, c.search, c.replace);
            compared++;
            if (actual.result !== expected.result || actual.matched !== expected.matched) {
                mismatches++;
                expect({ case: c, actual }).toEqual({ case: c, actual: expected });
            }
        }
        expect(compared).toBe(300);
        expect(mismatches).toBe(0);
    });

    test('the leading-punctuation fix never changes a result the original got right', async () => {
        await load();
        const fn = original.applySearchReplaceToField as (
            f: string,
            s: string,
            r: string,
        ) => { result: string; matched: boolean };
        const rand = prng(0xfeed);
        let compared = 0;
        for (let i = 0; i < 200; i++) {
            const wordCount = 2 + Math.floor(rand() * 5);
            const words: string[] = [];
            for (let w = 0; w < wordCount; w++) words.push(WORDS[Math.floor(rand() * WORDS.length)]);
            // Deliberately include leading and trailing punctuation and varying separators.
            const src = words.join(' ');
            const lead = ['(', '"', ' - ', ''][Math.floor(rand() * 4)];
            const trail = [')', '!', ' .', ''][Math.floor(rand() * 4)];
            const query = `${lead}${words[0]}${trail}`;
            const expected = fn(src, query, 'Z');
            const actual = ours.applySearchReplaceToField(src, query, 'Z');
            compared++;
            // The fix only fires when the leading punctuation actually sits in the source, in which case
            // the original agrees anyway. Where it does not sit there, neither side extends.
            expect(actual).toEqual(expected);
        }
        expect(compared).toBe(200);
    });
});
