import { expect, test } from 'bun:test';
import { IMAGE_MAX_BASE64, IMAGE_MAX_SIDE, TEXT_MAX_BYTES } from '../../src/shared/attachments';
import { base64Length, clipPreviewText, dataUrlBytes, fitSize, looksBinary, needsReencode, previewAttachments, readPickedFile, shrinkImage, textAttachment, type PendingAttachment } from '../../src/frontend/lib/attachments';

const url = (chars: number) => `data:image/jpeg;base64,${'A'.repeat(chars)}`;

test('base64 length ignores the data URL header', () => {
    expect(base64Length('data:image/png;base64,AAAA')).toBe(4);
    expect(base64Length('AAAA')).toBe(4);
    expect(dataUrlBytes('data:image/png;base64,AAAA')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,AAA=')).toBe(2);
    expect(dataUrlBytes('data:image/png;base64,AA==')).toBe(1);
});

test('an image is re-encoded when it is too wide, too heavy, or of a type the providers may not take', () => {
    expect(needsReencode('image/png', 800, 600, 1000)).toBe(false);
    expect(needsReencode('image/jpeg', IMAGE_MAX_SIDE, 10, 1000)).toBe(false);
    expect(needsReencode('image/jpeg', IMAGE_MAX_SIDE + 1, 10, 1000)).toBe(true);
    expect(needsReencode('image/jpeg', 10, IMAGE_MAX_SIDE + 1, 1000)).toBe(true);
    expect(needsReencode('image/png', 100, 100, IMAGE_MAX_BASE64)).toBe(false);
    expect(needsReencode('image/png', 100, 100, IMAGE_MAX_BASE64 + 1)).toBe(true);
    expect(needsReencode('image/svg+xml', 100, 100, 100)).toBe(true);
    expect(needsReencode('image/bmp', 100, 100, 100)).toBe(true);
});

test('fitSize keeps the aspect ratio and never enlarges', () => {
    expect(fitSize(4096, 2048, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(fitSize(1000, 3000, 2048)).toEqual({ width: 683, height: 2048 });
    expect(fitSize(800, 600, 2048)).toEqual({ width: 800, height: 600 });
});

test('shrinkImage encodes at the capped size and keeps the first quality that fits', () => {
    const calls: Array<[number, number, number]> = [];
    const out = shrinkImage(4096, 2048, (w, h, q) => {
        calls.push([w, h, q]);
        return url(q <= 0.7 ? 1000 : IMAGE_MAX_BASE64 + 1);
    });
    expect(out).toBe(url(1000));
    expect(calls[0]).toEqual([2048, 1024, 0.9]);
    // Quality steps down at one size before anything shrinks.
    expect(calls.map((c) => c[2])).toEqual([0.9, 0.8, 0.7]);
    expect(new Set(calls.map((c) => c[0])).size).toBe(1);
});

test('shrinkImage shrinks the side when no quality fits, and gives up when it is too small', () => {
    const sides: number[] = [];
    const out = shrinkImage(2000, 1000, (w) => {
        sides.push(w);
        return url(w <= 1000 ? 10 : IMAGE_MAX_BASE64 + 1);
    });
    expect(out).toBe(url(10));
    expect(sides[0]).toBe(2000);
    expect(sides[sides.length - 1]).toBeLessThanOrEqual(1000);

    let attempts = 0;
    expect(shrinkImage(2000, 2000, () => (attempts += 1, url(IMAGE_MAX_BASE64 + 1)))).toBeNull();
    expect(attempts).toBeGreaterThan(6);
    expect(attempts).toBeLessThan(100);
});

test('a text file within the limit becomes a pending item with a text mime', () => {
    const result = textAttachment('notes.json', 'application/json', '{"a":"é"}', 1700000000000);
    if ('error' in result) throw new Error(result.error);
    expect(result.item).toMatchObject({ name: 'notes.json', mime: 'text/plain', kind: 'text', data: '{"a":"é"}', size: 10 });
    expect(result.item.id).toMatch(/^att_1700000000000_/);
    const md = textAttachment('a.md', 'text/markdown', 'hi');
    expect('item' in md && md.item.mime).toBe('text/markdown');
});

test('text over the limit, or with NUL characters, is refused with the file name', () => {
    const big = textAttachment('big.log', 'text/plain', 'x'.repeat(TEXT_MAX_BYTES + 1));
    expect(big).toEqual({ error: expect.stringContaining('"big.log" is too large') });
    expect('item' in textAttachment('edge.txt', 'text/plain', 'x'.repeat(TEXT_MAX_BYTES))).toBe(true);
    const binary = textAttachment('x.bin', '', `ab${String.fromCharCode(0)}cd`);
    expect(binary).toEqual({ error: '"x.bin" is not a text file.' });
    expect(looksBinary('plain')).toBe(false);
});

test('the text limit counts UTF-8 bytes, not characters', () => {
    // 'é' is two bytes: half the limit in characters is exactly the limit in bytes.
    const edge = textAttachment('edge.txt', 'text/plain', 'é'.repeat(TEXT_MAX_BYTES / 2));
    expect('item' in edge && edge.item.size).toBe(TEXT_MAX_BYTES);
    const over = textAttachment('wide.txt', 'text/plain', 'é'.repeat(TEXT_MAX_BYTES / 2 + 1));
    expect(over).toEqual({ error: '"wide.txt" is too large (text files are limited to 512 KB).' });
    // A three-byte character (CJK) hits the limit at a third of it.
    expect('error' in textAttachment('cjk.txt', 'text/plain', '漢'.repeat(Math.floor(TEXT_MAX_BYTES / 3) + 1))).toBe(true);
});

test('a file far over the limit is refused without being read', async () => {
    let read = false;
    const huge = { name: 'huge.log', type: 'text/plain', size: 4 * TEXT_MAX_BYTES + 1, text: async () => ((read = true), '') } as unknown as File;
    expect(await readPickedFile(huge)).toEqual({ error: '"huge.log" is too large (text files are limited to 512 KB).' });
    expect(read).toBe(false);
    const fine = { name: 'a.txt', type: 'text/plain', size: 5, text: async () => 'hello' } as unknown as File;
    expect('item' in (await readPickedFile(fine))).toBe(true);
});

const bytesOf = (text: string) => new TextEncoder().encode(text).length;

test('clipPreviewText keeps short text, and cuts long text on a character boundary with a note', () => {
    expect(clipPreviewText('short', 100)).toBe('short');
    expect(clipPreviewText('abcdefghij', 10)).toBe('abcdefghij');
    expect(clipPreviewText('abcdefghij', 4)).toBe('abcd\n[… 6 more characters not shown]');
    // 'é' is 2 bytes: a cut at 5 bytes must not split the third one.
    const clipped = clipPreviewText('ééééé', 5);
    expect(clipped).toBe('éé\n[… 3 more characters not shown]');
    expect(clipped).not.toContain('\uFFFD');
    // An astral character (4 bytes) is dropped whole.
    expect(clipPreviewText('a😀b', 3)).toBe('a\n[… 3 more characters not shown]');
    expect(bytesOf(clipPreviewText('x'.repeat(1000), 100).split('\n')[0])).toBe(100);
});

const pending = (name: string, kind: 'text' | 'image', data: string): PendingAttachment => ({ id: name, name, mime: kind === 'text' ? 'text/plain' : 'image/png', kind, data, size: data.length });

test('previewAttachments gives each text file an equal share of the budget and leaves images as names', () => {
    const items = [pending('a.txt', 'text', 'x'.repeat(500)), pending('pic.png', 'image', 'data:image/png;base64,AAAA'), pending('b.txt', 'text', 'y'.repeat(50)), pending('c.txt', 'text', 'z'.repeat(500))];
    const out = previewAttachments(items, 300); // three texts: 100 bytes each
    expect(out.map((o) => o.name)).toEqual(['a.txt', 'pic.png', 'b.txt', 'c.txt']);
    expect(out[0].text).toBe(`${'x'.repeat(100)}\n[… 400 more characters not shown]`);
    expect('text' in out[1]).toBe(false);
    expect(out[2].text).toBe('y'.repeat(50));
    expect(out[3].text?.startsWith('z'.repeat(100))).toBe(true);
    // Whatever the number of files, the bodies together stay under the default budget.
    const many = Array.from({ length: 7 }, (_, i) => pending(`f${i}.txt`, 'text', 'é'.repeat(TEXT_MAX_BYTES / 2)));
    const total = previewAttachments(many).reduce((sum, o) => sum + bytesOf(o.text ?? ''), 0);
    expect(total).toBeLessThan(900_000 + 7 * 100);
});
