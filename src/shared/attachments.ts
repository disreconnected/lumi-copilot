// Attachments (phase 5, D46): limits and the message-content merge. Port of ST-Copilot
// src/features/feature-attachments.js (MIT, Copyright (c) 2026 Quaren). Design: docs/phase5-design.md.
import type { Attachment, AttachmentKind, LlmContentPart } from './types';

/** Largest JSON (UTF-8 bytes) one frontend → backend call may carry; larger calls are dropped by the host. */
export const RPC_MAX_BYTES = 1_500_000;
/** Images are re-encoded in the browser when a side is longer than this. */
export const IMAGE_MAX_SIDE = 2048;
/** Longest image data (base64 characters, without the data URL header) accepted. */
export const IMAGE_MAX_BASE64 = 1_200_000;
/** Largest text file accepted (UTF-8 bytes): bytes, not characters, so an accepted file always fits one RPC call. */
export const TEXT_MAX_BYTES = 512 * 1024;

/** UTF-8 bytes of a string. */
export function utf8Bytes(text: string): number {
    return new TextEncoder().encode(text).length;
}
/** Largest uploaded completion sound (bytes of audio). */
export const SOUND_MAX_BYTES = 1_000_000;
/** The attach button's file input `accept`. */
export const ATTACH_ACCEPT = 'image/*,text/*,.json,.txt,.md,.csv,.log,.js,.ts,.py,.html,.css,.xml,.yaml,.yml';

/** 'att_<ts>_<rand5>' */
export function attachmentId(now: number, rand: () => number = Math.random): string {
    return `att_${now}_${rand().toString(36).slice(2, 7)}`;
}

/** A valid attachment id (it becomes a file name, so nothing else is accepted). */
export const ATTACHMENT_ID_RE = /^att_\d+_[a-z0-9]{1,10}$/;

const fileLine = (name: string, body: string | null) =>
    body === null ? `[Attached file "${name}" (not available)]` : `[Attached file "${name}"]\n${body}`;

/** Text parts, a blank line, then the message text (feature-attachments.js:50-56). */
function joinText(text: string, parts: string[]): string {
    const prefix = parts.join('\n\n');
    if (prefix && text) return `${prefix}\n\n${text}`;
    return prefix || text;
}

/**
 * A user message's content with its attachments (`_mergeContent`): text files become `[Attached file "name"]\n<body>`
 * (a missing body: `[Attached file "name" (not available)]`), joined by blank lines before the message text; images
 * become image_url parts before the text part. No images: a plain string.
 */
export function mergeAttachmentContent(
    text: string,
    items: { attachment: Attachment; body: string | null }[],
): string | LlmContentPart[] {
    if (!items.length) return text;
    // feature-attachments.js:48-64. A missing image body is sent as a text line, like a missing file (D46).
    const parts = items.filter((i) => i.attachment.kind !== 'image' || i.body === null).map((i) => fileLine(i.attachment.name, i.body));
    const combined = joinText(text, parts);
    const images: LlmContentPart[] = items
        .filter((i) => i.attachment.kind === 'image' && i.body !== null)
        .map((i) => ({ type: 'image_url', image_url: { url: i.body as string } }));
    return images.length ? [...images, { type: 'text', text: combined }] : combined;
}

/** The payload inspector's text for attachments that are not uploaded yet (`[Image "name"]` for images). */
export function attachmentPreviewText(text: string, items: { name: string; kind: AttachmentKind; text?: string }[]): string {
    // The layout formatPayloadAsText gives a merged message: one line per image, then the text.
    const images = items.filter((i) => i.kind === 'image').map((i) => `[Image "${i.name}"]`);
    const files = items.filter((i) => i.kind !== 'image').map((i) => fileLine(i.name, typeof i.text === 'string' ? i.text : null));
    const combined = joinText(text, files);
    return images.length ? [...images, ...(combined ? [combined] : [])].join('\n') : combined;
}
