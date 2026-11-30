import { describe, expect, test } from 'bun:test';
import { DEFAULT_HIDDEN_BLOCK_TAGS, parseBlockTags, stripHiddenBlocks } from '../../src/shared/hidden-blocks';

const TAGS = parseBlockTags(DEFAULT_HIDDEN_BLOCK_TAGS);

describe('parseBlockTags', () => {
    test('commas, spaces, newlines and angle brackets; lower case; no duplicates or junk', () => {
        expect(parseBlockTags('truths, <Scene_Plan>\nplotlines  truths, 1bad, </ooc>')).toEqual(['truths', 'scene_plan', 'plotlines', 'ooc']);
        expect(parseBlockTags('')).toEqual([]);
    });

    test('the default list covers the DEM modules', () => {
        for (const tag of ['truths', 'hidden_truths', 'scene_plan', 'plotlines', 'meanwhile', 'undercurrents', 'momentum']) expect(TAGS).toContain(tag);
        expect(TAGS).not.toContain('prose');
        expect(TAGS).not.toContain('status');
    });
});

describe('stripHiddenBlocks', () => {
    const message = [
        '<scene_plan>',
        '<summary>Scene Plan</summary>',
        '<details>',
        '- Story progression: the reveal comes later',
        '</details>',
        '</scene_plan>',
        '<prose>',
        'Cocolia smiles and pours the tea.',
        '</prose>',
        '<status>Snow, evening</status>',
        '<truths>',
        '<summary>Hidden Truths</summary>',
        '<details>',
        "- [Secret] Cocolia's corruption | she worships the Stellaron",
        '</details>',
        '</truths>',
    ].join('\n');

    test('keeps the story and the status, removes the plan and the secrets', () => {
        const out = stripHiddenBlocks(message, TAGS);
        expect(out).toContain('Cocolia smiles and pours the tea.');
        expect(out).toContain('<status>Snow, evening</status>');
        expect(out).not.toContain('Stellaron');
        expect(out).not.toContain('reveal comes later');
        expect(out).not.toMatch(/\n{3,}/);
    });

    test('tags match case-insensitively and with attributes', () => {
        expect(stripHiddenBlocks('a <Truths id="1">secret</TRUTHS> b', TAGS)).toBe('a  b');
    });

    test('an unclosed block ends at the next block that opens, or at the end', () => {
        const unclosed = '<scene_plan>\n<summary>Plan</summary>\n- spoiler\n<prose>\nStory.\n</prose>';
        expect(stripHiddenBlocks(unclosed, TAGS)).toBe('<prose>\nStory.\n</prose>');
        expect(stripHiddenBlocks('Story.\n<truths>\n- secret', TAGS)).toBe('Story.');
    });

    test('nothing to remove, or no tags: the text is returned as it is', () => {
        expect(stripHiddenBlocks('  plain\n\n\n\ntext ', TAGS)).toBe('  plain\n\n\n\ntext ');
        expect(stripHiddenBlocks(message, [])).toBe(message);
    });
});
