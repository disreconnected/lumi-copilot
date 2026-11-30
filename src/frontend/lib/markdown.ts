// Markdown to safe HTML for assistant messages.
// Layer 1 (pure string logic, unit tested): marked with raw HTML escaped, unsafe link/image targets dropped.
// Layer 2 (browser): DOMPurify over the result; without a DOM the output is fully escaped instead (fail closed).
import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';

export function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const SAFE_URL = /^(https?:|mailto:)/i;

/** http(s) and mailto links only; anything else (javascript:, data:, relative) is not clickable. */
export function safeUrl(href: string | null | undefined): string | null {
    const trimmed = String(href ?? '')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\s]+/g, '')
        .trim();
    return SAFE_URL.test(trimmed) ? String(href).trim() : null;
}

const marked = new Marked({
    gfm: true,
    breaks: true,
    async: false,
    renderer: {
        html({ text }: Tokens.HTML | Tokens.Tag) {
            return escapeHtml(text);
        },
        link(this: { parser: { parseInline(tokens: Tokens.Link['tokens']): string } }, { href, title, tokens }: Tokens.Link) {
            const inner = this.parser.parseInline(tokens);
            const url = safeUrl(href);
            if (!url) return inner;
            const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
            return `<a href="${escapeHtml(url)}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`;
        },
        image({ href, text }: Tokens.Image) {
            const url = safeUrl(href);
            const label = escapeHtml(text || 'image');
            return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">[${label}]</a>` : `[${label}]`;
        },
    },
});

/** Layer 1 only. Exported for tests. */
export function markdownToHtml(text: string): string {
    return marked.parse(text ?? '', { async: false });
}

let hookInstalled = false;
function installHook(): void {
    if (hookInstalled) return;
    hookInstalled = true;
    DOMPurify.addHook('afterSanitizeAttributes', (node: Element) => {
        if (node.tagName === 'A') {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer');
        }
    });
}

const PURIFY_CONFIG = {
    ALLOWED_TAGS: [
        'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'del', 's', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'a',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'input', 'span',
    ],
    ALLOWED_ATTR: ['href', 'title', 'target', 'rel', 'class', 'type', 'checked', 'disabled', 'align', 'start'],
    ALLOW_DATA_ATTR: false,
};

function purify(html: string): string {
    const instance = DOMPurify as unknown as { isSupported?: boolean; sanitize?: (dirty: string, config: object) => string };
    if (!instance.isSupported || typeof instance.sanitize !== 'function') return escapeHtml(html);
    installHook();
    return instance.sanitize(html, PURIFY_CONFIG);
}

const cache = new Map<string, string>();
const CACHE_LIMIT = 300;

/** Sanitized HTML for a message body. Cached by text so only changed (streaming) messages are re-rendered. */
export function renderMarkdown(text: string): string {
    const hit = cache.get(text);
    if (hit !== undefined) return hit;
    const html = purify(markdownToHtml(text));
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(text, html);
    return html;
}

/** Event handler for clicks inside rendered markdown: open links in a new tab (hosts may block in-page navigation). */
export function openLinkFromClick(event: MouseEvent): void {
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    event.preventDefault();
    const url = safeUrl(anchor.getAttribute('href'));
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
}
