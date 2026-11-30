import { describe, expect, test } from 'bun:test';
import { createRegexRunner, parseFindRegex, type RegexScriptLike } from '../../src/backend/regex';

function script(over: Partial<RegexScriptLike>): RegexScriptLike {
    return { find_regex: 'x', replace_string: '', flags: 'g', placement: ['ai_output'], ...over };
}

async function run(scripts: RegexScriptLike[], text: string, placement: 'user_input' | 'ai_output' = 'ai_output', depth = 0) {
    return createRegexRunner(scripts).apply(text, placement, depth);
}

describe('parseFindRegex', () => {
    test('bare pattern takes flags from the flags field', () => {
        const re = parseFindRegex('a+b', 'gi')!;
        expect(re.source).toBe('a+b');
        expect(re.flags).toBe('gi');
    });
    test('slash-delimited pattern carries its own flags', () => {
        const re = parseFindRegex('/foo/gi', 'm')!;
        expect(re.source).toBe('foo');
        expect(re.flags).toBe('gi');
    });
    test('slash-delimited pattern without flags falls back to the flags field', () => {
        expect(parseFindRegex('/foo/', 'g')!.flags).toBe('g');
    });
    test('invalid pattern or flags give null', () => {
        expect(parseFindRegex('(unclosed', '')).toBeNull();
        expect(parseFindRegex('a', 'gX')).toBeNull();
        expect(parseFindRegex('', '')).toBeNull();
    });
});

describe('regex runner', () => {
    test('replaces matches with groups and {{match}}', async () => {
        const out = await run([script({ find_regex: '(\\w+)@(\\w+)', replace_string: '$2:$1 [{{match}}]' })], 'bob@home');
        expect(out).toBe('home:bob [bob@home]');
    });

    test('named groups and a missing group give the empty string', async () => {
        const out = await run([script({ find_regex: '(?<n>\\d+)', replace_string: '<$<n>|$5|$<nope>>' })], 'a 12');
        expect(out).toBe('a <12||>');
    });

    test('trim_strings are removed from captured text, not from literal replacement text', async () => {
        const out = await run(
            [script({ find_regex: '<think>(.*?)</think>', flags: 'gs', replace_string: 'T:$1 </think>', trim_strings: ['</think>', 'um '] })],
            'hi <think>um plan</think> bye',
        );
        expect(out).toBe('hi T:plan </think> bye');
    });

    test('placement decides which scripts run', async () => {
        const scripts = [
            script({ find_regex: 'a', replace_string: 'U', placement: ['user_input'] }),
            script({ find_regex: 'a', replace_string: 'A', placement: ['ai_output'] }),
        ];
        expect(await run(scripts, 'a', 'user_input')).toBe('U');
        expect(await run(scripts, 'a', 'ai_output')).toBe('A');
        expect(await run([script({ placement: ['world_info'], find_regex: 'a', replace_string: 'W' })], 'a')).toBe('a');
    });

    test('depth: min_depth skips newer messages, max_depth skips older ones', async () => {
        const older = script({ find_regex: 'a', replace_string: 'O', min_depth: 2 });
        const newer = script({ find_regex: 'a', replace_string: 'N', max_depth: 1 });
        expect(await run([older], 'a', 'ai_output', 1)).toBe('a');
        expect(await run([older], 'a', 'ai_output', 2)).toBe('O');
        expect(await run([newer], 'a', 'ai_output', 1)).toBe('N');
        expect(await run([newer], 'a', 'ai_output', 2)).toBe('a');
    });

    test('null depths and max_depth below zero mean no limit', async () => {
        const s = script({ find_regex: 'a', replace_string: 'X', min_depth: null, max_depth: -1 });
        expect(await run([s], 'a', 'ai_output', 99)).toBe('X');
    });

    test('disabled scripts and scripts that do not compile are skipped', async () => {
        const scripts = [
            script({ find_regex: 'a', replace_string: 'D', disabled: true }),
            script({ find_regex: '(broken', replace_string: 'B' }),
            script({ find_regex: 'a', replace_string: 'OK' }),
        ];
        expect(await run(scripts, 'a')).toBe('OK');
    });

    test('scripts run in order, each seeing the previous result', async () => {
        const scripts = [script({ find_regex: 'a', replace_string: 'b' }), script({ find_regex: 'b', replace_string: 'c' })];
        expect(await run(scripts, 'aab')).toBe('ccc');
    });

    test('without the g flag only the first match is replaced; the regex state does not leak between calls', async () => {
        const runner = createRegexRunner([script({ find_regex: 'a', replace_string: 'X', flags: '' })]);
        expect(await runner.apply('aaa', 'ai_output', 0)).toBe('Xaa');
        expect(await runner.apply('aaa', 'ai_output', 0)).toBe('Xaa');
        const sticky = createRegexRunner([script({ find_regex: 'a', replace_string: 'X', flags: 'g' })]);
        expect(await sticky.apply('aa', 'ai_output', 0)).toBe('XX');
        expect(await sticky.apply('aa', 'ai_output', 0)).toBe('XX');
    });

    test('empty and non-string text pass through', async () => {
        expect(await run([script({ find_regex: '^', replace_string: 'X' })], '')).toBe('');
    });

    test('macro modes resolve {{tokens}} in the find pattern (raw) or escaped, and in the replacement (after)', async () => {
        const resolve = async (token: string) => (token === '{{char}}' ? 'A.B' : token === '{{user}}' ? 'Sam' : token);
        const raw = createRegexRunner([script({ find_regex: '{{char}}', replace_string: 'X', substitute_macros: 'raw' })], resolve);
        expect(await raw.apply('A.B AxB', 'ai_output', 0)).toBe('X X');
        const escaped = createRegexRunner([script({ find_regex: '{{char}}', replace_string: 'X', substitute_macros: 'escaped' })], resolve);
        expect(await escaped.apply('A.B AxB', 'ai_output', 0)).toBe('X AxB');
        const after = createRegexRunner([script({ find_regex: 'hi', replace_string: 'hi {{user}}', substitute_macros: 'after' })], resolve);
        expect(await after.apply('hi', 'ai_output', 0)).toBe('hi Sam');
        const none = createRegexRunner([script({ find_regex: 'hi', replace_string: 'hi {{user}}', substitute_macros: 'none' })], resolve);
        expect(await none.apply('hi', 'ai_output', 0)).toBe('hi {{user}}');
    });
});
