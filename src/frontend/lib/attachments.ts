// Attach button support (D46): reading files in the browser and re-encoding big images so every upload stays under
// the RPC limit. The decisions are pure and tested; the canvas and file calls are thin wrappers around them.
import { attachmentId, IMAGE_MAX_BASE64, IMAGE_MAX_SIDE, TEXT_MAX_BYTES, utf8Bytes } from '../../shared/attachments';
import type { AttachmentKind } from '../../shared/types';
import { pickFileList } from './files';

/** A file picked in the composer, held in the browser until the message is sent. `data`: a data URL (image) or the text. */
export interface PendingAttachment {
    id: string;
    name: string;
    mime: string;
    kind: AttachmentKind;
    data: string;
    /** Bytes of the body (decoded image bytes or UTF-8 text), for display only. */
    size: number;
}

/** Image types the providers take as they are; anything else (svg, bmp...) is re-encoded to JPEG. */
const PASS_THROUGH = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
/** Smallest longest side the re-encode may shrink to before it gives up. */
const MIN_SIDE = 256;
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4];
const SHRINK = 0.75;

/** Base64 characters of a data URL, without its header. */
export function base64Length(dataUrl: string): number {
    const comma = dataUrl.indexOf(',');
    return comma < 0 ? dataUrl.length : dataUrl.length - comma - 1;
}

/** Size of the decoded bytes of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
    const chars = base64Length(dataUrl);
    const pad = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((chars * 3) / 4) - pad);
}

export function needsReencode(mime: string, width: number, height: number, base64Chars: number): boolean {
    return !PASS_THROUGH.has(mime) || Math.max(width, height) > IMAGE_MAX_SIDE || base64Chars > IMAGE_MAX_BASE64;
}

/** `width` x `height` scaled so its longest side is at most `maxSide` (never enlarged). */
export function fitSize(width: number, height: number, maxSide: number): { width: number; height: number } {
    const longest = Math.max(width, height);
    if (longest <= maxSide) return { width, height };
    const scale = maxSide / longest;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Draws the image at the given size and returns it as a JPEG data URL. */
export type JpegEncoder = (width: number, height: number, quality: number) => string;

/**
 * A JPEG data URL of the image that fits IMAGE_MAX_BASE64 with its longest side at most IMAGE_MAX_SIDE: quality steps
 * down first, then the size shrinks and the qualities start again. Null when nothing small enough was found.
 */
export function shrinkImage(width: number, height: number, encode: JpegEncoder): string | null {
    let side = Math.min(IMAGE_MAX_SIDE, Math.max(width, height));
    for (;;) {
        const size = fitSize(width, height, side);
        for (const quality of QUALITIES) {
            const url = encode(size.width, size.height, quality);
            if (base64Length(url) <= IMAGE_MAX_BASE64) return url;
        }
        side = Math.floor(side * SHRINK);
        if (side < MIN_SIDE) return null;
    }
}

/** Text that cannot be a text file: a NUL character shows up in binary data decoded as text. */
export const looksBinary = (text: string): boolean => text.includes(String.fromCharCode(0));

export type ReadResult = { item: PendingAttachment } | { error: string };

const textTooLarge = (name: string): ReadResult => ({ error: `"${name}" is too large (text files are limited to ${Math.round(TEXT_MAX_BYTES / 1024)} KB).` });

/** A file this much over the limit is refused without reading it (UTF-16 text takes up to 2 bytes a character). */
const READ_SIZE_FACTOR = 4;

/** The text of a text file as a pending item, or why it was refused. Pure (the caller reads the file). */
export function textAttachment(name: string, mime: string, text: string, now = Date.now()): ReadResult {
    // A character is at least one byte, so a long text needs no encoding to be refused.
    const bytes = text.length > TEXT_MAX_BYTES ? Infinity : utf8Bytes(text);
    if (bytes > TEXT_MAX_BYTES) return textTooLarge(name);
    if (looksBinary(text)) return { error: `"${name}" is not a text file.` };
    // The backend wants text/* for a text file; a .json or .js file reports another type.
    const type = mime.split(';')[0].trim().toLowerCase();
    const textMime = type.startsWith('text/') ? type : 'text/plain';
    return { item: { id: attachmentId(now), name, mime: textMime, kind: 'text', data: text, size: bytes } };
}

function readDataUrl(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error ?? new Error('read failed'));
        reader.readAsDataURL(file);
    });
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('decode failed'));
        image.src = src;
    });
}

function imageAttachment(file: File, dataUrl: string, mime: string): PendingAttachment {
    return { id: attachmentId(Date.now()), name: file.name, mime, kind: 'image', data: dataUrl, size: dataUrlBytes(dataUrl) };
}

async function readImage(file: File): Promise<ReadResult> {
    const fail = { error: `Could not read "${file.name}".` };
    let dataUrl: string;
    try {
        dataUrl = await readDataUrl(file);
    } catch {
        return fail;
    }
    const mime = file.type || 'image/png';
    // Decode only to learn the size; a file the browser cannot decode could not be shown or sent anyway.
    let image: HTMLImageElement;
    try {
        image = await loadImage(dataUrl);
    } catch {
        return fail;
    }
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) return fail;
    if (!needsReencode(mime, width, height, base64Length(dataUrl))) return { item: imageAttachment(file, dataUrl, mime) };

    const canvas = document.createElement('canvas');
    const encode: JpegEncoder = (w, h, quality) => {
        canvas.width = w;
        canvas.height = h;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('no canvas');
        // JPEG has no alpha: paint white under transparent images.
        context.fillStyle = '#fff';
        context.fillRect(0, 0, w, h);
        context.drawImage(image, 0, 0, w, h);
        return canvas.toDataURL('image/jpeg', quality);
    };
    let shrunk: string | null;
    try {
        shrunk = shrinkImage(width, height, encode);
    } catch {
        return fail;
    }
    if (!shrunk) return { error: `"${file.name}" is too large to send, even when shrunk.` };
    return { item: imageAttachment(file, shrunk, 'image/jpeg') };
}

/** Read one picked file: images are checked and shrunk when needed, anything else must be text. */
export async function readPickedFile(file: File): Promise<ReadResult> {
    if (file.type.startsWith('image/')) return readImage(file);
    if (file.size > READ_SIZE_FACTOR * TEXT_MAX_BYTES) return textTooLarge(file.name);
    let text: string;
    try {
        text = await file.text();
    } catch {
        return { error: `Could not read "${file.name}".` };
    }
    return textAttachment(file.name, file.type, text);
}

/** Open the file picker (multiple files) and resolve with the choice; empty when cancelled. */
export function pickFiles(accept: string): Promise<File[]> {
    return pickFileList(accept, true);
}

/** UTF-8 bytes of pending text one generate.preview call may carry in total (RPC_MAX_BYTES leaves room for the rest). */
export const PREVIEW_TEXT_BUDGET = 900_000;

/** `text` cut to at most `maxBytes` UTF-8 bytes on a character boundary, with a note of what was left out. */
export function clipPreviewText(text: string, maxBytes: number): string {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length <= maxBytes) return text;
    let cut = Math.max(0, maxBytes);
    // Never end inside a multi-byte character: back up over continuation bytes (10xxxxxx).
    while (cut > 0 && (bytes[cut] & 0xc0) === 0x80) cut -= 1;
    const kept = new TextDecoder().decode(bytes.subarray(0, cut));
    return `${kept}
[… ${text.length - kept.length} more characters not shown]`;
}

/** Pending files as the payload inspector takes them: each text body gets an equal share of the budget. */
export function previewAttachments(items: PendingAttachment[], totalBudget = PREVIEW_TEXT_BUDGET): { name: string; kind: AttachmentKind; text?: string }[] {
    const share = Math.floor(totalBudget / Math.max(1, items.filter((item) => item.kind === 'text').length));
    return items.map((item) => ({ name: item.name, kind: item.kind, ...(item.kind === 'text' ? { text: clipPreviewText(item.data, share) } : {}) }));
}

/** '1.2 MB', '340 KB' */
export function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
}
