import { expect, test } from 'bun:test';
import { escapeHtml, markdownToHtml, renderMarkdown, safeUrl } from '../../src/frontend/lib/markdown';

test('keeps common formatting', () => {
    const html = markdownToHtml('# Title\n\n**bold** and *italic* and `code`\n\n- one\n- two\n\n1. a\n2. b\n\n> quote\n\n```js\nconst x = 1;\n```');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<pre><code');
    expect(html).toContain('const x = 1;');
});

test('single newlines become line breaks', () => {
    expect(markdownToHtml('a\nb')).toContain('<br>');
});

test('raw HTML is escaped, never emitted', () => {
    const html = markdownToHtml('hello <script>alert(1)</script> <img src=x onerror=alert(1)> <b onclick="x()">b</b>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b ');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img');
});

test('block-level raw HTML is escaped too', () => {
    const html = markdownToHtml('<div onclick="evil()">\nhi\n</div>\n\n<iframe src="https://x"></iframe>');
    expect(html).not.toContain('<div');
    expect(html).not.toContain('<iframe');
    expect(html).toContain('&lt;iframe');
});

test('links: http(s) get target and rel, javascript: and data: are dropped', () => {
    const ok = markdownToHtml('[site](https://example.com/a?b=1&c=2 "T")');
    expect(ok).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(ok).toContain('target="_blank"');
    expect(ok).toContain('rel="noopener noreferrer"');

    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative', '//host/x']) {
        const html = markdownToHtml(`[click](${bad})`);
        expect(html).not.toContain('href');
        expect(html).toContain('click');
    }
    expect(markdownToHtml('[mail](mailto:a@b.co)')).toContain('href="mailto:a@b.co"');
});

test('autolinked urls are safe links', () => {
    expect(markdownToHtml('see https://example.com now')).toContain('target="_blank"');
});

test('images are never embedded: a safe link or plain text', () => {
    const remote = markdownToHtml('![alt text](https://example.com/p.png)');
    expect(remote).not.toContain('<img');
    expect(remote).toContain('alt text');
    const evil = markdownToHtml('![x](javascript:alert(1))');
    expect(evil).not.toContain('<img');
    expect(evil).not.toContain('href');
});

test('safeUrl handles control characters used to smuggle schemes', () => {
    expect(safeUrl('java\tscript:alert(1)')).toBeNull();
    expect(safeUrl(' https://ok.example ')).toBe('https://ok.example');
    expect(safeUrl(undefined)).toBeNull();
});

test('escapeHtml covers quotes', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('without a DOM the sanitizer fails closed (escapes everything instead of returning raw HTML)', () => {
    const html = renderMarkdown('**x** <script>alert(1)</script>');
    expect(html).not.toContain('<');
    expect(html).toContain('&lt;');
});
