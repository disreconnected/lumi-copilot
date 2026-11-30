import { describe, expect, test } from 'bun:test';
import { ATTACHMENT_ID_RE, attachmentId, attachmentPreviewText, mergeAttachmentContent } from '../../src/shared/attachments';
import { formatPayloadAsText } from '../../src/shared/context';
import { pickerPreview } from '../../src/shared/picker';
import type { Attachment } from '../../src/shared/types';

const file = (id: string, name: string, kind: 'image' | 'text' = 'text'): Attachment => ({
    id,
    name,
    mime: kind === 'image' ? 'image/png' : 'text/plain',
    size: 1,
    kind,
});

describe('attachmentId', () => {
    test('att_<ts>_<rand5>, accepted by ATTACHMENT_ID_RE', () => {
        const id = attachmentId(1700000000000, () => 0.123456789);
        expect(id).toMatch(/^att_1700000000000_[a-z0-9]{1,5}$/);
        expect(ATTACHMENT_ID_RE.test(id)).toBe(true);
        for (const bad of ['att_1_../x', '../att_1_a', 'att_x_abc', 'att_1_ABC', 'snd_1_abc']) expect(ATTACHMENT_ID_RE.test(bad)).toBe(false);
    });
});

describe('mergeAttachmentContent (_mergeContent)', () => {
    test('no attachments: the text itself', () => {
        expect(mergeAttachmentContent('hello', [])).toBe('hello');
    });

    test('text files become headed blocks joined by blank lines, then the message text', () => {
        const out = mergeAttachmentContent('What do these say?', [
            { attachment: file('att_1_a', 'notes.txt'), body: 'line one\nline two' },
            { attachment: file('att_2_b', 'data.json'), body: '{"a":1}' },
        ]);
        expect(out).toBe('[Attached file "notes.txt"]\nline one\nline two\n\n[Attached file "data.json"]\n{"a":1}\n\nWhat do these say?');
    });

    test('a missing body is marked not available; an empty message text leaves only the files', () => {
        expect(mergeAttachmentContent('', [{ attachment: file('att_1_a', 'gone.md'), body: null }])).toBe('[Attached file "gone.md" (not available)]');
    });

    test('images become image_url parts before the text part', () => {
        const out = mergeAttachmentContent('Look', [
            { attachment: file('att_1_a', 'a.png', 'image'), body: 'data:image/png;base64,AAAA' },
            { attachment: file('att_2_b', 'b.txt'), body: 'B' },
            { attachment: file('att_3_c', 'c.png', 'image'), body: 'data:image/png;base64,CCCC' },
        ]);
        expect(out).toEqual([
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,CCCC' } },
            { type: 'text', text: '[Attached file "b.txt"]\nB\n\nLook' },
        ]);
    });

    test('an image whose body is missing is a text line, and with no image left the result is a string', () => {
        expect(mergeAttachmentContent('Hi', [{ attachment: file('att_1_a', 'a.png', 'image'), body: null }])).toBe(
            '[Attached file "a.png" (not available)]\n\nHi',
        );
    });
});

describe('attachmentPreviewText', () => {
    test('images as [Image "name"] lines first, then files and the draft', () => {
        const text = attachmentPreviewText('Draft', [
            { name: 'a.png', kind: 'image' },
            { name: 'b.txt', kind: 'text', text: 'B' },
        ]);
        expect(text).toBe('[Image "a.png"]\n[Attached file "b.txt"]\nB\n\nDraft');
    });

    test('matches what the inspector shows for the same message once sent, apart from the image placeholder', () => {
        const merged = mergeAttachmentContent('Draft', [
            { attachment: file('att_1_a', 'a.png', 'image'), body: 'data:image/png;base64,AA' },
            { attachment: file('att_2_b', 'b.txt'), body: 'B' },
        ]);
        const shown = formatPayloadAsText([{ role: 'user', content: merged }]).split('\n').slice(2).join('\n');
        expect(shown).toBe('[Image Base64 Attached]\n[Attached file "b.txt"]\nB\n\nDraft');
    });

    test('no items: the draft; a text item without text is not available', () => {
        expect(attachmentPreviewText('x', [])).toBe('x');
        expect(attachmentPreviewText('', [{ name: 'b.txt', kind: 'text' }])).toBe('[Attached file "b.txt" (not available)]');
    });
});

describe('pickerPreview', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `L${i + 1}`).join('\n');

    test('first line only (the defaults): the rest is cut with " …"', () => {
        expect(pickerPreview(lines(3), 1, 0)).toEqual({ preview: 'L1 …', truncated: true });
        expect(pickerPreview('single', 1, 0)).toEqual({ preview: 'single', truncated: false });
    });

    test('first N, an ellipsis line, last M', () => {
        expect(pickerPreview(lines(10), 2, 3)).toEqual({ preview: 'L1\nL2\n…\nL8\nL9\nL10', truncated: true });
    });

    test('a text with no more than N + M lines is shown whole, without repeated lines', () => {
        expect(pickerPreview(lines(4), 2, 2)).toEqual({ preview: 'L1\nL2\nL3\nL4', truncated: false });
        expect(pickerPreview(lines(3), 2, 2)).toEqual({ preview: 'L1\nL2\nL3', truncated: false });
    });

    test('tags are removed and the text trimmed, as the original', () => {
        expect(pickerPreview('  <b>Bold</b> move\n', 1, 0)).toEqual({ preview: 'Bold move', truncated: false });
    });

    test('each line is at most 200 characters', () => {
        const { preview, truncated } = pickerPreview('x'.repeat(500), 1, 0);
        expect(preview).toHaveLength(200);
        expect(preview.endsWith('…')).toBe(true);
        expect(truncated).toBe(true);
    });

    test('a clipped last line before the truncation marker ends in a single ellipsis', () => {
        const { preview, truncated } = pickerPreview(`${'x'.repeat(500)}\nsecond`, 1, 0);
        expect(preview).toHaveLength(200);
        expect(preview.endsWith('…')).toBe(true);
        expect(preview.endsWith('… …')).toBe(false);
        expect(truncated).toBe(true);
        // a short first line keeps the " …" marker
        expect(pickerPreview('short\nsecond', 1, 0).preview).toBe('short …');
    });

    test('bad settings fall back to one first line and no last lines', () => {
        expect(pickerPreview(lines(3), 0, -2).preview).toBe('L1 …');
        expect(pickerPreview(lines(3), Number.NaN, Number.NaN).preview).toBe('L1 …');
    });
});
