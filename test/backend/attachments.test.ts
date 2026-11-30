import { describe, expect, test } from 'bun:test';
import { IMAGE_MAX_BASE64, TEXT_MAX_BYTES } from '../../src/shared/attachments';
import type { Attachment, Bucket } from '../../src/shared/types';
import { createHarness, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const ELEVEN_MINUTES_AGO = () => new Date(Date.now() - 11 * 60 * 1000);

async function setup(options: FakeOptions = { messages: [raw(0, 'assistant', 'Hello there.')] }) {
    const h = createHarness(options);
    const bucket = await h.call('bucket.get', { chatId: CHAT });
    await h.backend.settle();
    return { h, sessionId: bucket.activeSessionId! };
}

type H = Awaited<ReturnType<typeof setup>>['h'];

const uploadText = (h: H, name = 'notes.txt', data = 'remember the bread') =>
    h.call('attachment.upload', { chatId: CHAT, name, mime: 'text/plain', kind: 'text', data });
const uploadImage = (h: H, name = 'pic.png', data = PNG) => h.call('attachment.upload', { chatId: CHAT, name, mime: 'image/png', kind: 'image', data });
const sessionOf = (bucket: Bucket, id: string) => bucket.sessions.find((s) => s.id === id)!;
const fileKey = (a: Attachment, user = 'u1') => `${user}:attachments/${CHAT}/${a.id}.txt`;

describe('attachment.upload and attachment.get', () => {
    test('a text file is stored under attachments/<chatId>/<id>.txt and read back', async () => {
        const { h } = await setup();
        const a = await uploadText(h, 'notes.txt', 'héllo');
        expect(a).toMatchObject({ name: 'notes.txt', mime: 'text/plain', kind: 'text', size: 6 });
        expect(a.id).toMatch(/^att_\d+_[a-z0-9]+$/);
        expect(h.files.get(fileKey(a))).toBe('héllo');
        expect(await h.call('attachment.get', { chatId: CHAT, id: a.id })).toEqual({ data: 'héllo' });
        // another user cannot read it
        await expect(h.call('attachment.get', { chatId: CHAT, id: a.id }, { userId: 'u2' })).rejects.toThrow('File not available.');
    });

    test('an image is stored as its data URL; size is the decoded bytes', async () => {
        const { h } = await setup();
        const a = await uploadImage(h);
        expect(a).toMatchObject({ kind: 'image', mime: 'image/png', size: 8 });
        expect(h.files.get(fileKey(a))).toBe(PNG);
    });

    test('a text file may report a non-text mime (.json, .js) or none', async () => {
        const { h } = await setup();
        const json = await h.call('attachment.upload', { chatId: CHAT, name: 'a.json', mime: 'application/json', kind: 'text', data: '{}' });
        expect(json.mime).toBe('application/json');
        const none = await h.call('attachment.upload', { chatId: CHAT, name: 'a.log', mime: '', kind: 'text', data: 'x' });
        expect(none.mime).toBe('text/plain');
    });

    test('limits: images up to IMAGE_MAX_BASE64 + 100 characters, text up to TEXT_MAX_BYTES (UTF-8 bytes)', async () => {
        const { h } = await setup();
        const header = 'data:image/png;base64,';
        await expect(uploadImage(h, 'big.png', header + 'A'.repeat(IMAGE_MAX_BASE64 + 100 - header.length + 1))).rejects.toThrow('File too large.');
        await expect(uploadImage(h, 'ok.png', header + 'A'.repeat(IMAGE_MAX_BASE64))).resolves.toMatchObject({ kind: 'image' });
        await expect(uploadText(h, 'big.txt', 'x'.repeat(TEXT_MAX_BYTES + 1))).rejects.toThrow('File too large.');
        await expect(uploadText(h, 'ok.txt', 'x'.repeat(TEXT_MAX_BYTES))).resolves.toMatchObject({ kind: 'text' });
    });

    test('the text limit counts UTF-8 bytes, not characters', async () => {
        const { h } = await setup();
        // 200,000 characters are below the limit by characters; as CJK (3 bytes each) they are over it by bytes
        await expect(uploadText(h, 'cjk.txt', '漢'.repeat(200_000))).rejects.toThrow('File too large.');
        const accented = await uploadText(h, 'e.txt', 'é'.repeat(200_000));
        expect(accented.size).toBe(400_000);
        // exactly at the limit passes, one byte more does not
        await expect(uploadText(h, 'edge.txt', 'é'.repeat(TEXT_MAX_BYTES / 2))).resolves.toMatchObject({ size: TEXT_MAX_BYTES });
        await expect(uploadText(h, 'over.txt', 'é'.repeat(TEXT_MAX_BYTES / 2) + 'x')).rejects.toThrow('File too large.');
    });

    test('an empty text is unsupported', async () => {
        const { h } = await setup();
        await expect(uploadText(h, 'empty.txt', '')).rejects.toThrow('Unsupported file.');
        expect(h.calls.writesFile).toEqual([]);
    });

    test('an empty body counts as missing, also where the host returns "" for a missing file', async () => {
        const { h } = await setup({ messages: [raw(0, 'assistant', 'Hello there.')], readMissingAsEmpty: true });
        await expect(h.call('attachment.get', { chatId: CHAT, id: 'att_1_abcde' })).rejects.toThrow('File not available.');
        const note = await uploadText(h);
        h.files.set(fileKey(note), '');
        await expect(h.call('attachment.get', { chatId: CHAT, id: note.id })).rejects.toThrow('File not available.');
    });

    test('folders are created level by level before the first write', async () => {
        const h = createHarness({ messages: [raw(0, 'assistant', 'Hello there.')], strictDirs: true });
        const a = await uploadText(h);
        expect(h.calls.mkdirs.slice(0, 2)).toEqual(['attachments', `attachments/${CHAT}`]);
        expect(h.files.get(fileKey(a))).toBe('remember the bread');
        // the folders exist now: mkdir fails and the write still goes through
        const b = await uploadText(h, 'b.txt', 'again');
        expect(h.files.get(fileKey(b))).toBe('again');
    });

    test('kind, mime and data must agree', async () => {
        const { h } = await setup();
        const bad = [
            { name: 'a', mime: 'text/plain', kind: 'image', data: PNG },
            { name: 'a', mime: 'image/png', kind: 'image', data: 'not a data url' },
            { name: 'a', mime: 'image/png', kind: 'image', data: 'data:text/plain;base64,QQ==' },
            { name: 'a', mime: 'image/png', kind: 'image', data: 'data:image/png;base64,@@@' },
            { name: 'a', mime: 'image/png', kind: 'text', data: 'x' },
            { name: 'a', mime: 'application/pdf', kind: 'pdf', data: 'x' },
            { name: 'a', mime: 'text/plain', kind: 'text', data: 42 },
        ];
        for (const params of bad) {
            await expect(h.call('attachment.upload', { chatId: CHAT, ...(params as any) })).rejects.toThrow('Unsupported file.');
        }
        expect(h.calls.writesFile).toEqual([]);
    });

    test('the chat id and the attachment id are checked before any path is built', async () => {
        const { h } = await setup();
        await expect(h.call('attachment.upload', { chatId: '../x', name: 'a', mime: 'text/plain', kind: 'text', data: 'x' })).rejects.toThrow('Invalid chat id.');
        await expect(h.call('attachment.get', { chatId: CHAT, id: '../../settings' })).rejects.toThrow('File not available.');
        await expect(h.call('attachment.get', { chatId: CHAT, id: 'att_1_abcde' })).rejects.toThrow('File not available.');
    });
});

describe('generate.send with attachments', () => {
    test('the user message keeps the metadata; the model gets the merged content (text may be empty)', async () => {
        const { h, sessionId } = await setup();
        const note = await uploadText(h, 'notes.txt', 'remember the bread');
        const pic = await uploadImage(h);
        const { result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: '', attachments: [note, pic] });
        expect(error).toBeUndefined();
        const user = sessionOf(result!.bucket, sessionId).messages[0];
        expect(user).toMatchObject({ role: 'user', content: '', attachments: [note, pic] });

        const sent = h.calls.stream[0].request.messages.at(-1);
        expect(sent.role).toBe('user');
        expect(sent.content).toEqual([
            { type: 'image', mime_type: 'image/png', data: 'iVBORw0KGgo=' },
            { type: 'text', text: '[Attached file "notes.txt"]\nremember the bread' },
        ]);
    });

    test('images and files of earlier messages are sent again on every turn', async () => {
        const { h, sessionId } = await setup();
        const pic = await uploadImage(h);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'What colour?', attachments: [pic] });
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'And now?' });
        const second = h.calls.stream[1].request.messages;
        const earlier = second.find((m: any) => Array.isArray(m.content));
        expect(earlier.content[0]).toEqual({ type: 'image', mime_type: 'image/png', data: 'iVBORw0KGgo=' });
        expect(earlier.content[1]).toEqual({ type: 'text', text: 'What colour?' });
        expect(second.at(-1)).toEqual({ role: 'user', content: 'And now?' });
    });

    test('a body that is gone is sent as "(not available)"', async () => {
        const { h, sessionId } = await setup();
        const note = await uploadText(h);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one', attachments: [note] });
        h.files.delete(fileKey(note));
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(messages.some((m) => m.content === '[Attached file "notes.txt" (not available)]\n\none')).toBe(true);
    });

    test('an empty body is sent as "(not available)"', async () => {
        const { h, sessionId } = await setup();
        const note = await uploadText(h);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one', attachments: [note] });
        h.files.set(fileKey(note), '');
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(messages.some((m) => m.content === '[Attached file "notes.txt" (not available)]\n\none')).toBe(true);
    });

    test('an image whose body is not an image data URL is sent as "(not available)", never as an image part', async () => {
        const { h, sessionId } = await setup();
        const pic = await uploadImage(h);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'look', attachments: [pic] });
        h.files.set(fileKey(pic), 'just some text, not an image');
        const { messages } = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(messages.some((m) => m.content === '[Attached file "pic.png" (not available)]\n\nlook')).toBe(true);
        expect(messages.some((m) => Array.isArray(m.content))).toBe(false);
    });

    test('an attachment that was never uploaded (or of another chat) is refused before anything is stored', async () => {
        const { h, sessionId } = await setup();
        const fake: Attachment = { id: 'att_1700000000000_abcde', name: 'x.txt', mime: 'text/plain', size: 1, kind: 'text' };
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi', attachments: [fake] });
        expect((error as Error).message).toBe('File not available.');
        const bad = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi', attachments: [{ id: '../x' } as any] });
        expect((bad.error as Error).message).toBe('File not available.');
        expect(sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages).toEqual([]);
        expect(h.calls.stream).toEqual([]);
    });

    test('no text and no attachments is still refused', async () => {
        const { h, sessionId } = await setup();
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: '  ', attachments: [] });
        expect((error as Error).message).toBe('Type a message first.');
    });

    test('generate.preview shows pending attachments and counts each image as 1000 tokens', async () => {
        const { h, sessionId } = await setup();
        const base = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'Look' });
        const withFiles = await h.call('generate.preview', {
            chatId: CHAT,
            sessionId,
            draft: 'Look',
            pendingAttachments: [
                { name: 'pic.png', kind: 'image' },
                { name: 'b.txt', kind: 'text', text: 'B' },
            ],
        });
        expect(withFiles.messages.at(-1)).toEqual({ role: 'user', content: '[Image "pic.png"]\n[Attached file "b.txt"]\nB\n\nLook' });
        expect(withFiles.text).toContain('[Image "pic.png"]');
        expect(withFiles.tokens - base.tokens).toBeGreaterThanOrEqual(1000);
        // attachments alone still make a pending turn
        const only = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '', pendingAttachments: [{ name: 'pic.png', kind: 'image' }] });
        expect(only.messages.at(-1)).toEqual({ role: 'user', content: '[Image "pic.png"]' });
    });
});

describe('prune', () => {
    test('message.delete removes files no message points to once they are 10 minutes old', async () => {
        const { h, sessionId } = await setup();
        const kept = await uploadText(h, 'kept.txt');
        const dropped = await uploadText(h, 'dropped.txt');
        const young = await uploadText(h, 'young.txt');
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one', attachments: [kept, dropped] });
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'two', attachments: [dropped] });
        for (const a of [kept, dropped]) h.setModified(`attachments/${CHAT}/${a.id}.txt`, ELEVEN_MINUTES_AGO());

        // `dropped` is on both user messages: deleting the second one leaves it in use
        const second = sessionOf(sent.result!.bucket, sessionId).messages[2];
        await h.call('message.delete', { chatId: CHAT, sessionId, messageId: second.id });
        await h.backend.settle();
        expect(h.files.has(fileKey(dropped))).toBe(true);

        const first = sessionOf(result!.bucket, sessionId).messages[0];
        await h.call('message.delete', { chatId: CHAT, sessionId, messageId: first.id });
        await h.backend.settle();
        expect(h.files.has(fileKey(kept))).toBe(false);
        expect(h.files.has(fileKey(dropped))).toBe(false);
        expect(h.files.has(fileKey(young))).toBe(true); // an upload whose send may be on its way
    });

    test('runs after the first bucket.get of a chat per backend run, with Windows separators', async () => {
        const files = new Map<string, string>();
        const first = createHarness({ files, listSeparator: '\\' });
        await first.call('bucket.get', { chatId: CHAT });
        const orphan = await first.call('attachment.upload', { chatId: CHAT, name: 'a.txt', mime: 'text/plain', kind: 'text', data: 'x' });

        const second = createHarness({ files, listSeparator: '\\' });
        second.setModified(`attachments/${CHAT}/${orphan.id}.txt`, ELEVEN_MINUTES_AGO());
        await second.call('bucket.get', { chatId: CHAT });
        await second.backend.settle();
        expect(files.has(fileKey(orphan))).toBe(false);

        // only the first bucket.get of the run cleans up
        const later = await second.call('attachment.upload', { chatId: CHAT, name: 'b.txt', mime: 'text/plain', kind: 'text', data: 'y' });
        second.setModified(`attachments/${CHAT}/${later.id}.txt`, ELEVEN_MINUTES_AGO());
        await second.call('bucket.get', { chatId: CHAT });
        await second.backend.settle();
        expect(files.has(fileKey(later))).toBe(true);
    });

    test('session.delete and a regenerate that drops messages clean up; files of other sessions stay', async () => {
        const { h, sessionId } = await setup();
        const a = await uploadText(h, 'a.txt');
        const b = await uploadText(h, 'b.txt');
        const other = await uploadText(h, 'other.txt');
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one', attachments: [a] });
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'two', attachments: [b] });
        const created = await h.call('session.create', { chatId: CHAT });
        const otherId = created.activeSessionId!;
        await h.stream('generate.send', { chatId: CHAT, sessionId: otherId, text: 'x', attachments: [other] });
        for (const f of [a, b, other]) h.setModified(`attachments/${CHAT}/${f.id}.txt`, ELEVEN_MINUTES_AGO());

        // regenerate on the first user message drops "two" and its file
        const firstUser = sessionOf(result!.bucket, sessionId).messages[0];
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: firstUser.id });
        await h.backend.settle();
        expect(h.files.has(fileKey(b))).toBe(false);
        expect(h.files.has(fileKey(a))).toBe(true);
        expect(h.files.has(fileKey(other))).toBe(true);

        await h.call('session.delete', { chatId: CHAT, sessionId: otherId });
        await h.backend.settle();
        expect(h.files.has(fileKey(other))).toBe(false);
        expect(h.files.has(fileKey(a))).toBe(true);
    });

    test('session.create and session.import clean up after a dropped temporary session', async () => {
        const { h, sessionId } = await setup();
        await h.call('session.setTemporary', { chatId: CHAT, sessionId, isTemporary: true });
        const a = await uploadText(h, 'a.txt');
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one', attachments: [a] });
        h.setModified(`attachments/${CHAT}/${a.id}.txt`, ELEVEN_MINUTES_AGO());
        // creating a session drops the active temporary one
        const created = await h.call('session.create', { chatId: CHAT });
        await h.backend.settle();
        expect(created.sessions.some((s) => s.id === sessionId)).toBe(false);
        expect(h.files.has(fileKey(a))).toBe(false);

        // importing makes the import active, which drops a temporary active session too
        const exported = await h.call('session.export', { chatId: CHAT, sessionId: created.activeSessionId! });
        await h.call('session.setTemporary', { chatId: CHAT, sessionId: created.activeSessionId!, isTemporary: true });
        const b = await uploadText(h, 'b.txt');
        await h.stream('generate.send', { chatId: CHAT, sessionId: created.activeSessionId!, text: 'two', attachments: [b] });
        h.setModified(`attachments/${CHAT}/${b.id}.txt`, ELEVEN_MINUTES_AGO());
        await h.call('session.import', { chatId: CHAT, data: exported });
        await h.backend.settle();
        expect(h.files.has(fileKey(b))).toBe(false);
    });

    test('a failing list never fails the request', async () => {
        const h = createHarness();
        (h.spindle.userStorage as any).list = async () => {
            throw new Error('no folder');
        };
        await expect(h.call('bucket.get', { chatId: CHAT })).resolves.toMatchObject({ chatId: CHAT });
        await h.backend.settle();
    });
});
