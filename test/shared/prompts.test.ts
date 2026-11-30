import { existsSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import * as ours from '../../src/shared/prompts';

// Compares against an ST-Copilot checkout; skipped where there is none. Set ST_COPILOT_SRC to its src folder.
const ORIGINAL_DIR = process.env.ST_COPILOT_SRC ?? 'G:/SillyTavern/public/scripts/extensions/third-party/ST-Copilot/src';
const available = existsSync(`${ORIGINAL_DIR}/constants.js`);
const constants = (available ? await import(`${ORIGINAL_DIR}/constants.js`) : {}) as Record<string, unknown>;
const sessionSource = available ? await Bun.file(`${ORIGINAL_DIR}/session.js`).text() : '';
const apiSource = available ? await Bun.file(`${ORIGINAL_DIR}/api.js`).text() : '';

const PROMPT_KEYS = [
    'DEFAULT_LB_MANAGE_PROMPT',
    'DEFAULT_CHAR_EDIT_DIRECTIVE',
    'DEFAULT_CHAT_EDIT_DIRECTIVE',
    'LB_FORMAT_BLOCK',
    'CHAR_EDIT_FORMAT_BLOCK',
    'CHAR_CREATE_FORMAT_BLOCK',
    'CHAT_EDIT_FORMAT_BLOCK',
    'DEFAULT_MEMORY_PROMPT',
    'MEMORY_FORMAT_BLOCK',
    'DEFAULT_TOOLS_PROMPT',
    'TOOL_CALL_FORMAT_BLOCK',
] as const;

function extractQuoted(source: string, anchor: string, fromEnd = false): string {
    const line = source.split(/\r?\n/).find((l) => l.includes(anchor));
    if (!line) throw new Error(`anchor not found: ${anchor}`);
    const matches = [...line.matchAll(/'((?:[^'\\]|\\.)*)'/g)];
    const match = fromEnd ? matches[matches.length - 1] : matches[0];
    if (!match) throw new Error(`no quoted string on the line with: ${anchor}`);
    return match[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
}

describe.skipIf(!available)('prompt constants match the original constants.js', () => {
    test('DEFAULT_SYSTEM_PROMPT only renames the extension and the host app', () => {
        const expected = (constants.DEFAULT_SYSTEM_PROMPT as string)
            .replaceAll('ST-Copilot', 'Copilot')
            .replaceAll('SillyTavern', 'Lumiverse');
        expect(ours.DEFAULT_SYSTEM_PROMPT).toBe(expected);
    });

    for (const key of PROMPT_KEYS) {
        test(key, () => {
            expect((ours as Record<string, unknown>)[key]).toBe(constants[key]);
        });
    }

    test('TOOL_DEFINITIONS', () => {
        expect(ours.TOOL_DEFINITIONS as unknown).toEqual(constants.TOOL_DEFINITIONS);
    });
});

describe.skipIf(!available)('other ported strings', () => {
    test('DEFAULT_QUICK_PROMPTS match session.js', () => {
        const start = sessionSource.indexOf('quickPrompts: [');
        const startBracket = sessionSource.indexOf('[', start);
        const end = sessionSource.indexOf('],', startBracket);
        const literal = sessionSource.slice(startBracket, end + 1);
        const expected = new Function(`return ${literal};`)();
        expect(ours.DEFAULT_QUICK_PROMPTS).toEqual(expected);
        expect(ours.DEFAULT_QUICK_PROMPTS).toHaveLength(5);
    });

    test('CONTEXT_ACK matches api.js:211', () => {
        expect(ours.CONTEXT_ACK).toBe(
            extractQuoted(apiSource, 'Understood. I have reviewed the current roleplay context', true),
        );
    });

    test('CONTINUE_PROMPT matches api.js:1096', () => {
        expect(ours.CONTINUE_PROMPT).toBe(extractQuoted(apiSource, 'const CONTINUE_PROMPT ='));
    });
});
