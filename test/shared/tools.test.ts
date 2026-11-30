import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import {
    buildToolsInstructions,
    closeOpenFence,
    enabledTools,
    formatToolResults,
    keepMatchingRecords,
    parseToolCallsFromText,
    resultText,
    toolFenceSegments,
    toolLabel,
} from '../../src/shared/tools';
import { DEFAULT_TOOLS_PROMPT, TOOL_CALL_FORMAT_BLOCK, TOOL_DEFINITIONS } from '../../src/shared/prompts';
import { ensureWrapped } from '../../src/shared/context';

const fence = (body: string): string => '```tool_call\n' + body + '\n```';

describe('parseToolCallsFromText', () => {
    test('strategy 1: a single JSON object', () => {
        expect(parseToolCallsFromText(fence('{"name":"search_chat","input":{"queries":["hi"]}}'))).toEqual([
            { name: 'search_chat', input: { queries: ['hi'] } },
        ]);
    });

    test('strategy 1: a JSON array, elements without a name dropped', () => {
        const text = fence('[{"name":"a","input":{"x":1}},{"input":{}},{"name":"b"}]');
        expect(parseToolCallsFromText(text)).toEqual([
            { name: 'a', input: { x: 1 } },
            { name: 'b', input: {} },
        ]);
    });

    test('strategy 1: input defaults to {}', () => {
        expect(parseToolCallsFromText(fence('{"name":"a"}'))).toEqual([{ name: 'a', input: {} }]);
    });

    test('strategy 2: concatenated objects', () => {
        const text = fence('{"name":"a","input":{"x":1}} {"name":"b","input":{"y":2}}');
        expect(parseToolCallsFromText(text)).toEqual([
            { name: 'a', input: { x: 1 } },
            { name: 'b', input: { y: 2 } },
        ]);
    });

    test('strategy 3: JSON Lines', () => {
        const text = fence('{"name":"a","input":{"x":1}}\n{"name":"b"}');
        expect(parseToolCallsFromText(text)).toEqual([
            { name: 'a', input: { x: 1 } },
            { name: 'b', input: {} },
        ]);
    });

    test('strategy 4: salvages a name with empty input', () => {
        expect(parseToolCallsFromText(fence('{"name": "a", "input": {broken'))).toEqual([{ name: 'a', input: {} }]);
    });

    test('strategy 4: no name gives the parsing... placeholder', () => {
        expect(parseToolCallsFromText(fence('not json at all'))).toEqual([{ name: 'parsing...', input: {} }]);
    });

    test('an unterminated fence still parses', () => {
        expect(parseToolCallsFromText('```tool_call\n{"name":"a","input":{}}')).toEqual([{ name: 'a', input: {} }]);
    });

    test('an empty fence is skipped', () => {
        expect(parseToolCallsFromText('```tool_call\n```')).toEqual([]);
        expect(parseToolCallsFromText('```tool_call\n   \n```')).toEqual([]);
    });

    test('several fences come back in text order', () => {
        const text = `prose\n${fence('{"name":"a"}')}\nmiddle\n${fence('[{"name":"b"},{"name":"c"}]')}\ntail`;
        expect(parseToolCallsFromText(text).map((c) => c.name)).toEqual(['a', 'b', 'c']);
    });

    test('only `input` is honoured, not arguments', () => {
        expect(parseToolCallsFromText(fence('{"name":"a","arguments":{"x":1}}'))).toEqual([{ name: 'a', input: {} }]);
    });

    test('text without a fence parses nothing', () => {
        expect(parseToolCallsFromText('{"name":"a"} plain')).toEqual([]);
    });
});

describe('toolFenceSegments', () => {
    test('text around fences, call counts and first offsets', () => {
        const text = `before\n${fence('[{"name":"a"},{"name":"b"}]')}\nbetween\n${fence('{"name":"c"}')}\nafter`;
        const segments = toolFenceSegments(text);
        expect(segments[0]).toEqual({ kind: 'text', text: 'before\n' });
        expect(segments[1]).toEqual({
            kind: 'tools',
            first: 0,
            calls: [
                { name: 'a', input: {} },
                { name: 'b', input: {} },
            ],
        });
        expect(segments[2]).toEqual({ kind: 'text', text: '\nbetween\n' });
        expect(segments[3]).toEqual({ kind: 'tools', first: 2, calls: [{ name: 'c', input: {} }] });
        expect(segments[4]).toEqual({ kind: 'text', text: '\nafter' });
    });

    test('text segments keep the text verbatim and empty ones are omitted', () => {
        const text = fence('{"name":"a"}') + fence('{"name":"b"}');
        const segments = toolFenceSegments(text);
        expect(segments.map((s) => s.kind)).toEqual(['tools', 'tools']);
    });

    test('an empty fence still has one call', () => {
        const segments = toolFenceSegments('x' + fence('') + 'y');
        const tools = segments.filter((s) => s.kind === 'tools');
        expect(tools).toHaveLength(1);
        expect(tools[0].kind === 'tools' && tools[0].calls).toEqual([{ name: 'parsing...', input: {} }]);
    });

    test('a trailing unterminated fence runs to the end of the string', () => {
        const text = `prose\n\`\`\`tool_call\n{"name":"a"} and trailing words`;
        const segments = toolFenceSegments(text);
        const tools = segments.filter((s) => s.kind === 'tools');
        expect(tools).toHaveLength(1);
        expect(segments[segments.length - 1].kind).toBe('tools');
    });

    test('no fence gives a single text segment', () => {
        expect(toolFenceSegments('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
        expect(toolFenceSegments('')).toEqual([]);
    });

    test('invariant: segment calls ≥ parsed calls, by the number of empty fences', () => {
        // Fences with an empty (or whitespace-only) body: the parser skips them, the segments show one placeholder.
        const emptyFenceCount = (text: string): number =>
            [...text.matchAll(/```tool_call\n?([\s\S]*?)(?:```|$)/gi)].filter((m) => !m[1].trim()).length;

        const cases = [
            `a${fence('{"name":"a"}')}b${fence('[{"name":"b"},{"name":"c"}]')}c`,
            `a${fence('')}b${fence('{"name":"c"}')}`,
            `${fence('junk')}${fence('')}${fence('')}`,
            `${fence('[{"name":"a"},{"input":1}]')}`,
            '',
            'no fences',
        ];
        for (const text of cases) {
            const segments = toolFenceSegments(text);
            const segmentCalls = segments.flatMap((s) => (s.kind === 'tools' ? s.calls : []));
            const parsed = parseToolCallsFromText(text);
            expect(segmentCalls.length).toBeGreaterThanOrEqual(parsed.length);
            expect(segmentCalls.length).toBe(parsed.length + emptyFenceCount(text));
            // Every fence has at least one call and `first` indexes into the flat list.
            segments.forEach((s) => {
                if (s.kind !== 'tools') return;
                expect(s.calls.length).toBeGreaterThan(0);
                expect(segmentCalls.slice(s.first, s.first + s.calls.length)).toEqual(s.calls);
            });
        }
    });
});

describe('closeOpenFence', () => {
    test('closes an unterminated fence', () => {
        expect(closeOpenFence('```tool_call\n{"name":"a"}')).toBe('```tool_call\n{"name":"a"}\n```');
    });

    test('leaves a closed fence alone', () => {
        const text = fence('{"name":"a"}');
        expect(closeOpenFence(text)).toBe(text);
    });

    test('leaves text without a fence alone', () => {
        expect(closeOpenFence('plain')).toBe('plain');
        expect(closeOpenFence('```js\ncode\n```')).toBe('```js\ncode\n```');
    });

    test('a closed fence followed by an open one is closed', () => {
        expect(closeOpenFence(fence('{"name":"a"}') + '\n```tool_call\n{"name":"b"}')).toBe(
            fence('{"name":"a"}') + '\n```tool_call\n{"name":"b"}\n```',
        );
    });

    test('an empty closed fence and trailing whitespace are left alone', () => {
        expect(closeOpenFence('```tool_call\n```')).toBe('```tool_call\n```');
        expect(closeOpenFence(fence('{"name":"a"}') + '\n\n')).toBe(fence('{"name":"a"}') + '\n\n');
    });

    test('a fence opened with no body at all is closed', () => {
        expect(closeOpenFence('```tool_call')).toBe('```tool_call\n```');
        expect(closeOpenFence('```tool_call\n')).toBe('```tool_call\n\n```');
    });
});

describe('enabledTools', () => {
    test('[] when tools are off', () => {
        expect(enabledTools({ toolsEnabled: false, toolsEnabledTools: {} })).toEqual([]);
    });

    test('every tool when no toggle is set', () => {
        expect(enabledTools({ toolsEnabled: true, toolsEnabledTools: {} })).toEqual(TOOL_DEFINITIONS);
    });

    test('a tool switched off is left out; a missing key counts as enabled', () => {
        const tools = enabledTools({
            toolsEnabled: true,
            toolsEnabledTools: { toolsEnabled_search_chat: false, toolsEnabled_get_lorebooks: true },
        });
        expect(tools.map((t) => t.name)).not.toContain('search_chat');
        expect(tools.map((t) => t.name)).toContain('get_lorebooks');
        expect(tools).toHaveLength(TOOL_DEFINITIONS.length - 1);
    });
});

describe('buildToolsInstructions', () => {
    const allOn = { toolsEnabled: true, toolsEnabledTools: {}, toolsSystemPrompt: '' };

    test('"" when no tool is enabled', () => {
        expect(buildToolsInstructions({ toolsEnabled: false, toolsEnabledTools: {}, toolsSystemPrompt: '' })).toBe('');
    });

    test('the default prompt, one line per tool, wrapped and prefixed', () => {
        const block = buildToolsInstructions(allOn);
        expect(block.startsWith('\n\n<tool_calls_system>\n')).toBe(true);
        expect(block.endsWith('\n</tool_calls_system>')).toBe(true);

        const inner = block.slice('\n\n<tool_calls_system>\n'.length, -'\n</tool_calls_system>'.length);
        for (const def of TOOL_DEFINITIONS) {
            const props = def.schema.properties;
            const keys = Object.keys(props);
            const params =
                keys.length === 0
                    ? '{}'
                    : `{${keys.map((k) => `"${k}": ${JSON.stringify(props[k])}`).join(',\n    ')}}`;
            expect(inner).toContain(`- **${def.name}**: ${def.description} | Params: ${params}`);
        }
        expect(inner).toContain(TOOL_CALL_FORMAT_BLOCK);
        expect(inner).not.toContain('{{tools_list}}');
        expect(inner).not.toContain('{{tool_call_format}}');
        expect(inner.startsWith(DEFAULT_TOOLS_PROMPT.split('{{tools_list}}')[0].trim())).toBe(true);
    });

    test('a disabled tool is left out of the list', () => {
        const block = buildToolsInstructions({
            toolsEnabled: true,
            toolsEnabledTools: { toolsEnabled_search_chat: false },
            toolsSystemPrompt: '',
        });
        expect(block).not.toContain('- **search_chat**');
        expect(block).toContain('- **get_lorebooks**');
    });

    test('a custom prompt without placeholders gets the list appended and the format dropped', () => {
        const block = buildToolsInstructions({ ...allOn, toolsSystemPrompt: 'Use tools when needed.' });
        const defaultBlock = buildToolsInstructions(allOn);
        const start = defaultBlock.indexOf('<available_tools>\n') + '<available_tools>\n'.length;
        const end = defaultBlock.indexOf('\n</available_tools>');
        const toolList = defaultBlock.slice(start, end);
        expect(toolList.startsWith('- **search_chat**')).toBe(true);
        const expected = '\n\n' + ensureWrapped('Use tools when needed.\n\nTools available:\n' + toolList, 'tool_calls_system');
        expect(block).toBe(expected);
        // No 'Format requirement:' in the custom prompt: the format block is silently dropped.
        expect(block).not.toContain(TOOL_CALL_FORMAT_BLOCK);
    });

    test('a custom prompt with a Format requirement gets the format placeholder', () => {
        const block = buildToolsInstructions({ ...allOn, toolsSystemPrompt: 'Do it.\nFormat requirement: as below' });
        expect(block).toContain('Format requirement:\n' + TOOL_CALL_FORMAT_BLOCK);
        expect(block).toContain('Do it.');
    });

    test('a custom prompt with both placeholders is used as is', () => {
        const block = buildToolsInstructions({ ...allOn, toolsSystemPrompt: 'A\n{{tools_list}}\nB\n{{tool_call_format}}' });
        expect(block).toContain('A\n- **search_chat**');
        expect(block).toContain('B\n' + TOOL_CALL_FORMAT_BLOCK);
        expect(block).not.toContain('Tools available:');
    });

    test('an existing outer tag is not doubled', () => {
        const block = buildToolsInstructions({ ...allOn, toolsSystemPrompt: '<tool_calls_system>\nX {{tools_list}}\n</tool_calls_system>' });
        expect(block.match(/<tool_calls_system>/g)).toHaveLength(1);
    });
});

describe('formatToolResults', () => {
    test('exact wrapper and continuation sentence', () => {
        expect(formatToolResults([{ name: 'a', status: 'done', result: '{"found":0}' }])).toBe(
            '<tool_results>\n<tool_result name="a" status="done">\n{"found":0}\n</tool_result>\n</tool_results>\n\nCONTINUE your response using these results. Write exactly where you left off.',
        );
    });

    test('records are joined with a newline and a missing result is empty', () => {
        expect(formatToolResults([{ name: 'a', status: 'error' }, { name: 'b', status: 'done', result: 'x' }])).toBe(
            '<tool_results>\n<tool_result name="a" status="error">\n\n</tool_result>\n<tool_result name="b" status="done">\nx\n</tool_result>\n</tool_results>\n\nCONTINUE your response using these results. Write exactly where you left off.',
        );
    });

    test('no records still wraps the empty group', () => {
        expect(formatToolResults([])).toBe(
            '<tool_results>\n\n</tool_results>\n\nCONTINUE your response using these results. Write exactly where you left off.',
        );
    });
});

describe('resultText', () => {
    test('strings verbatim', () => {
        expect(resultText('the answer')).toBe('the answer');
    });

    test('objects and arrays as pretty JSON', () => {
        expect(resultText({ a: 1 })).toBe('{\n  "a": 1\n}');
        expect(resultText([1, 2])).toBe('[\n  1,\n  2\n]');
        expect(resultText(undefined)).toBe('');
    });
});

describe('toolLabel', () => {
    test('the definition label, else the raw name', () => {
        expect(toolLabel('search_chat')).toBe('Search Chat History');
        expect(toolLabel('parsing...')).toBe('parsing...');
        expect(toolLabel('nope')).toBe('nope');
    });
});

// ─── Differential test against the original ─────────────────────────────────────────────────────────────
// feature-tools-engine.js imports session.js (window at load time), so it cannot be imported under Bun.
// The parser is self-contained (JSON and a regex only), so its source is extracted and evaluated instead.
// (mock.module would leak into other test files' mocks of the same modules.)
const ORIGINAL_DIR = process.env.ST_COPILOT_SRC ?? 'G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src';
const ORIGINAL_FILE = `${ORIGINAL_DIR}/features/feature-tools-engine.js`;
const available = existsSync(ORIGINAL_FILE);

/** The source of a top-level function from the original, without its `export` keyword. */
function originalFnSource(name: string): string {
    const source = readFileSync(ORIGINAL_FILE, 'utf8');
    const start = source.indexOf(`export function ${name}`);
    if (start < 0) throw new Error(`${name} not found in the original`);
    const end = source.indexOf('\nexport function', start + 1);
    const body = source.slice(start, end < 0 ? undefined : end);
    return body.replace(`export function ${name}`, `function ${name}`);
}

describe.skipIf(!available)('differential test against the original parser', () => {
    const parseOriginal = new Function(originalFnSource('parseToolCallsFromText') + '\nreturn parseToolCallsFromText;')() as (
        text: string,
    ) => unknown[];

    const cases = [
        `before\n${fence('{"name":"a","input":{"x":1}}')}\nafter`,
        fence('[{"name":"a"},{"name":"b","input":{"y":2}}]'),
        fence('{"name":"a","input":{"x":1}} {"name":"b"}'),
        fence('{"name":"a","input":{"x":1}}\n{"name":"b"}'),
        fence('{"name": "a", "input": {broken'),
        fence('nothing named here'),
        '```tool_call\n{"name":"a","input":{}}',
        '```tool_call\n```',
        '```tool_call\n\n```',
        `${fence('{"name":"a"}')}${fence('[{"name":"b"},{"input":1},{"name":"c"}]')}`,
        fence('[]'),
        fence('null'),
        fence('[{"name":""},{"name":"z"}]'),
        'no fences',
        '',
    ];

    test('matches on every case', () => {
        for (const text of cases) {
            expect({ text, calls: parseToolCallsFromText(text) as unknown[] }).toEqual({
                text,
                calls: parseOriginal(text),
            });
        }
    });
});

describe.skipIf(!available)('differential test against the original prompt block', () => {
    // The original reads `settings[settingKey]` flat; the port keeps one nested record, so the flat keys are
    // derived from it here. Everything else (list formatting, placeholder handling, wrapping) is the original.
    let settings: Record<string, unknown> = {};
    const buildOriginal = new Function(
        'DEFAULT_TOOLS_PROMPT',
        'TOOL_CALL_FORMAT_BLOCK',
        'TOOL_DEFINITIONS',
        'getSettings',
        '_ensureWrapped',
        originalFnSource('getEnabledTools') + '\n' + originalFnSource('buildToolCallsSystemBlock') + '\nreturn buildToolCallsSystemBlock;',
    )(DEFAULT_TOOLS_PROMPT, TOOL_CALL_FORMAT_BLOCK, TOOL_DEFINITIONS, () => settings, ensureWrapped) as () => string;

    const flat = (toolsEnabled: boolean, toggles: Record<string, boolean>, toolsSystemPrompt: string) => {
        const s: Record<string, unknown> = { toolsEnabled, toolsSystemPrompt };
        for (const def of TOOL_DEFINITIONS) {
            if (def.settingKey in toggles) s[def.settingKey] = toggles[def.settingKey];
        }
        return s;
    };

    const cases: [boolean, Record<string, boolean>, string][] = [
        [true, {}, ''],
        [false, {}, ''],
        [true, { toolsEnabled_search_chat: false }, ''],
        [true, { toolsEnabled_get_char_info: false }, ''],
        [true, {}, 'Use tools when needed.'],
        [true, {}, 'Do it.\nFormat requirement: as below'],
        [true, {}, 'A\n{{tools_list}}\nB\n{{tool_call_format}}'],
        [true, {}, 'Only the list: {{tools_list}}'],
        [true, {}, '  padded prompt  '],
        [true, { toolsEnabled_ask_user: false, toolsEnabled_get_chat_stats: false }, 'Custom {{tool_call_format}} here'],
    ];

    test('matches on every settings set', () => {
        for (const [toolsEnabled, toggles, toolsSystemPrompt] of cases) {
            settings = flat(toolsEnabled, toggles, toolsSystemPrompt);
            expect({
                toolsEnabled,
                toggles,
                toolsSystemPrompt,
                block: buildToolsInstructions({ toolsEnabled, toolsEnabledTools: toggles, toolsSystemPrompt }),
            }).toEqual({ toolsEnabled, toggles, toolsSystemPrompt, block: buildOriginal() });
        }
    });
});

describe('keepMatchingRecords', () => {
    const f = (name: string, q = 1) => '```tool_call\n' + JSON.stringify({ name, input: { q } }) + '\n```';
    const r = (name: string, q = 1) => ({ name, input: { q } });
    test('all still match: the same array', () => {
        const records = [r('a'), r('b')];
        expect(keepMatchingRecords(records, f('a') + ' x ' + f('b'))).toBe(records);
    });
    test('the first fence removed: nothing lines up any more', () => {
        expect(keepMatchingRecords([r('a'), r('b')], f('b'))).toEqual([]);
    });
    test('the last fence removed or its input changed: the leading records stay', () => {
        expect(keepMatchingRecords([r('a'), r('b')], f('a'))).toEqual([r('a')]);
        expect(keepMatchingRecords([r('a'), r('b')], f('a') + f('b', 2))).toEqual([r('a')]);
    });
});
