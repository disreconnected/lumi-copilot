// Attachment bodies (D46): one file per upload in the user's storage, `attachments/<chatId>/<id>.txt`, holding the
// image's data URL or the text. Messages hold metadata only (src/shared/types.ts Attachment).
import { ATTACHMENT_ID_RE, IMAGE_MAX_BASE64, TEXT_MAX_BYTES, attachmentId, utf8Bytes } from '../shared/attachments';
import type { Attachment, AttachmentKind, Bucket, CopilotMessage } from '../shared/types';
import { checkChatId, type LogFn, type UserStorage } from './store';

/** A file no message points to is removed only once it is this old, so an upload whose send is on its way survives. */
export const PRUNE_MIN_AGE_MS = 10 * 60 * 1000;
export const NOT_AVAILABLE = 'File not available.';
export const TOO_LARGE = 'File too large.';
export const UNSUPPORTED = 'Unsupported file.';

const IMAGE_DATA_URL = /^data:image\/[A-Za-z0-9.+-]+;base64,/;
const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;
const IMAGE_BODY = /^data:image\//;
const FILE_NAME = /^(att_\d+_[a-z0-9]{1,10})\.txt$/;

function attachmentDir(chatId: string): string {
    return `attachments/${checkChatId(chatId)}/`;
}

/** A `storage.list(prefix)` entry as a '/'-separated path relative to the prefix ('\' on Windows; a full path is tolerated). */
export function listedPath(entry: unknown, prefix: string): string {
    let path = String(entry).replace(/\\/g, '/');
    if (path.startsWith(prefix)) path = path.slice(prefix.length);
    return path.replace(/^\/+/, '');
}

/** The body's path; throws 'File not available.' for an id that is not an attachment id. */
export function attachmentPath(chatId: string, id: string): string {
    const dir = attachmentDir(chatId);
    if (typeof id !== 'string' || !ATTACHMENT_ID_RE.test(id)) throw new Error(NOT_AVAILABLE);
    return `${dir}${id}.txt`;
}

/** Decoded bytes of base64 text (computed from its length; nothing is decoded). */
export function base64Bytes(base64: string): number {
    const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
}

/**
 * Write a file. Its folders are created one level at a time first (the host's mkdir may not be recursive); an error
 * from mkdir (the folder exists already) is ignored, and a folder that really is missing makes the write fail.
 */
export async function writeFile(storage: UserStorage, path: string, data: string, userId: string): Promise<void> {
    const levels = path.split('/').slice(0, -1);
    for (let i = 1; i <= levels.length; i++) {
        try {
            await storage.mkdir(levels.slice(0, i).join('/'), userId);
        } catch {
            // exists already
        }
    }
    await storage.write(path, data, userId);
}

/** The stored body, or null when it is missing, empty or cannot be read. */
export async function readAttachment(storage: UserStorage, userId: string, chatId: string, id: string): Promise<string | null> {
    try {
        const body = await storage.read(attachmentPath(chatId, id), userId);
        return typeof body === 'string' && body ? body : null;
    } catch {
        return null;
    }
}

export async function attachmentExists(storage: UserStorage, userId: string, chatId: string, id: string): Promise<boolean> {
    try {
        return await storage.exists(attachmentPath(chatId, id), userId);
    } catch {
        return false;
    }
}

/** Bodies of every attachment of `messages` that can be read, by id (read in parallel). */
export async function loadAttachmentBodies(storage: UserStorage, userId: string, chatId: string, messages: CopilotMessage[]): Promise<Map<string, string>> {
    const ids = new Set<string>();
    const image = new Set<string>();
    for (const message of messages) {
        for (const attachment of message.attachments ?? []) {
            ids.add(attachment.id);
            if (attachment.kind === 'image') image.add(attachment.id);
        }
    }
    const bodies = new Map<string, string>();
    await Promise.all(
        [...ids].map(async (id) => {
            const body = await readAttachment(storage, userId, chatId, id);
            // A body that does not match its message's kind is as good as missing: no broken image part (D46).
            if (body !== null && !(image.has(id) && !IMAGE_BODY.test(body))) bodies.set(id, body);
        }),
    );
    return bodies;
}

export interface UploadParams {
    chatId: string;
    name: string;
    mime: string;
    kind: AttachmentKind;
    data: string;
}

/**
 * Check an upload: kind and mime agree, an image is a base64 `data:image/...` URL of at most IMAGE_MAX_BASE64 (+100
 * for the header), a text at most TEXT_MAX_BYTES (UTF-8 bytes) and not empty. Rejects 'File too large.' or 'Unsupported file.'
 */
export function validateUpload(params: Partial<UploadParams>): Omit<Attachment, 'id'> {
    const data = params?.data;
    const mime = typeof params?.mime === 'string' ? params.mime.trim().slice(0, 100) : '';
    const name = (typeof params?.name === 'string' ? params.name.trim().slice(0, 200) : '') || 'file';
    if (typeof data !== 'string') throw new Error(UNSUPPORTED);
    if (params.kind === 'image') {
        if (!mime.startsWith('image/')) throw new Error(UNSUPPORTED);
        if (data.length > IMAGE_MAX_BASE64 + 100) throw new Error(TOO_LARGE);
        const header = IMAGE_DATA_URL.exec(data);
        const base64 = header ? data.slice(header[0].length) : '';
        if (!header || !base64 || !BASE64_BODY.test(base64)) throw new Error(UNSUPPORTED);
        return { name, mime, size: base64Bytes(base64), kind: 'image' };
    }
    if (params.kind === 'text') {
        // A .json or .js file reports a non-text mime (or none), so only images are refused here.
        if (mime.startsWith('image/')) throw new Error(UNSUPPORTED);
        const size = utf8Bytes(data);
        if (size > TEXT_MAX_BYTES) throw new Error(TOO_LARGE);
        if (!size) throw new Error(UNSUPPORTED);
        return { name, mime: mime || 'text/plain', size, kind: 'text' };
    }
    throw new Error(UNSUPPORTED);
}

/** Every attachment id any message of any session of the bucket points to. */
export function referencedIds(bucket: Bucket): Set<string> {
    const ids = new Set<string>();
    for (const session of bucket.sessions) {
        for (const message of session.messages) for (const attachment of message.attachments ?? []) ids.add(attachment.id);
    }
    return ids;
}

export function createAttachments(storage: UserStorage, log: LogFn, now: () => number = Date.now) {
    return {
        async upload(userId: string, params: Partial<UploadParams>): Promise<Attachment> {
            const chatId = checkChatId(params?.chatId as string);
            const meta = validateUpload(params);
            const attachment: Attachment = { id: attachmentId(now()), ...meta };
            await writeFile(storage, attachmentPath(chatId, attachment.id), params.data as string, userId);
            return attachment;
        },

        async get(userId: string, chatId: string, id: string): Promise<string> {
            const body = await readAttachment(storage, userId, checkChatId(chatId), id);
            if (!body) throw new Error(NOT_AVAILABLE);
            return body;
        },

        /**
         * Remove the files of `attachments/<chatId>/` that no message of the bucket points to and that are older than
         * PRUNE_MIN_AGE_MS. Returns how many were removed. Listing failures count as an empty folder.
         */
        async prune(userId: string, chatId: string, bucket: Bucket): Promise<number> {
            const dir = attachmentDir(chatId);
            let listed: string[];
            try {
                listed = await storage.list(dir, userId);
            } catch {
                return 0;
            }
            const used = referencedIds(bucket);
            let removed = 0;
            for (const entry of Array.isArray(listed) ? listed : []) {
                const path = listedPath(entry, dir);
                const match = FILE_NAME.exec(path);
                if (!match || used.has(match[1])) continue;
                const full = `${dir}${path}`;
                let modified = Number.NaN;
                try {
                    modified = Date.parse((await storage.stat(full, userId)).modifiedAt);
                } catch {
                    // fall back to the upload time in the id
                }
                if (!Number.isFinite(modified)) modified = Number(match[1].split('_')[1]);
                if (!Number.isFinite(modified) || now() - modified < PRUNE_MIN_AGE_MS) continue;
                try {
                    await storage.delete(full, userId);
                    removed++;
                } catch (error) {
                    log('warn', `could not remove an unused attachment: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
            return removed;
        },
    };
}

export type Attachments = ReturnType<typeof createAttachments>;
