// Composer attachments (D46): picking files, uploading them for a send, and the lightbox.
import { ATTACH_ACCEPT } from '../../shared/attachments';
import { errorMessage } from '../../shared/rpc';
import type { Attachment } from '../../shared/types';
import { pickFiles, readPickedFile } from '../lib/attachments';
import type { Env } from './types';

/** Bodies fetched for the lightbox, so a second look needs no call. Capped by their total size; oldest entries go first. */
const CACHE_MAX_CHARS = 8_000_000;

export function createAttachmentActions(env: Env) {
    const { store, api } = env;
    const cache = new Map<string, string>();
    let cacheChars = 0;
    let lightboxSeq = 0;

    /** Read the given files into the pending list; the ones refused are named in one toast. */
    async function addFiles(files: File[]): Promise<void> {
        const errors: string[] = [];
        for (const file of files) {
            const result = await readPickedFile(file);
            if ('error' in result) errors.push(result.error);
            else store.set({ pendingAttachments: [...store.get().pendingAttachments, result.item] });
        }
        if (errors.length) env.toast(errors.join('\n'));
    }

    async function attachFiles(): Promise<void> {
        const files = await pickFiles(ATTACH_ACCEPT);
        if (files.length) await addFiles(files);
    }

    function removePending(id: string): void {
        store.set({ pendingAttachments: store.get().pendingAttachments.filter((item) => item.id !== id) });
    }

    /**
     * Upload every pending file to the chat, one call each. Resolves with the stored metadata and takes the files off
     * the pending list, or with null (after a toast) when anything failed: then the pending files stay and the caller
     * keeps the draft. A retry uploads everything again.
     */
    async function uploadPending(): Promise<Attachment[] | null> {
        const target = env.target();
        const items = store.get().pendingAttachments;
        if (!target || !items.length || store.get().uploading) return null;
        if (store.get().busy) {
            env.toast('Please wait for the generation to finish.');
            return null;
        }
        store.set({ uploading: true });
        try {
            const uploaded: Attachment[] = [];
            for (const item of items) {
                try {
                    uploaded.push(await api.call('attachment.upload', { chatId: target.chatId, name: item.name, mime: item.mime, kind: item.kind, data: item.data }));
                } catch (error) {
                    env.toast(`Could not upload "${item.name}": ${errorMessage(error)}`);
                    return null;
                }
            }
            if (store.get().chatId !== target.chatId) {
                env.toast('The chat changed while the files were uploading. Send again.');
                return null;
            }
            // Something else started a generation meanwhile (a quick prompt, Regenerate): send() would be refused.
            if (store.get().busy) {
                env.toast('A reply started while the files were uploading. Send again when it is done.');
                return null;
            }
            store.set({ pendingAttachments: store.get().pendingAttachments.filter((p) => !items.includes(p)) });
            return uploaded;
        } finally {
            store.set({ uploading: false });
        }
    }

    function openPending(id: string): void {
        const item = store.get().pendingAttachments.find((p) => p.id === id);
        if (!item) return;
        lightboxSeq += 1;
        store.set({ lightbox: { kind: item.kind, name: item.name, data: item.data } });
    }

    function remember(key: string, data: string): void {
        if (data.length > CACHE_MAX_CHARS) return; // one body alone would empty the cache
        cacheChars -= cache.get(key)?.length ?? 0;
        cache.delete(key); // re-insert, so it counts as the newest
        cache.set(key, data);
        cacheChars += data.length;
        for (const [oldest, body] of cache) {
            if (cacheChars <= CACHE_MAX_CHARS) break;
            cache.delete(oldest);
            cacheChars -= body.length;
        }
    }

    /** Open a sent attachment: its body is fetched once per chat and file. */
    async function openAttachment(attachment: Attachment): Promise<void> {
        const chatId = store.get().chatId;
        if (!chatId) return;
        const key = `${chatId}:${attachment.id}`;
        const seq = ++lightboxSeq;
        const cached = cache.get(key);
        if (cached !== undefined) {
            store.set({ lightbox: { kind: attachment.kind, name: attachment.name, data: cached } });
            return;
        }
        store.set({ lightbox: { kind: attachment.kind, name: attachment.name, data: null } });
        try {
            const { data } = await api.call('attachment.get', { chatId, id: attachment.id });
            remember(key, data);
            if (seq === lightboxSeq) store.set({ lightbox: { kind: attachment.kind, name: attachment.name, data } });
        } catch (error) {
            if (seq === lightboxSeq) store.set({ lightbox: { kind: attachment.kind, name: attachment.name, data: null, error: errorMessage(error) } });
        }
    }

    function closeLightbox(): void {
        lightboxSeq += 1;
        if (store.get().lightbox) store.set({ lightbox: null });
    }

    return { addFiles, attachFiles, removePending, uploadPending, openPending, openAttachment, closeLightbox };
}
