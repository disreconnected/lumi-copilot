import { describe, expect, test } from 'bun:test';
import { createHarness, type FakeOptions } from './fake-spindle';

const bucketJson = (chatId: string) => JSON.stringify({ version: 1, chatId, activeSessionId: null, sessions: [], updatedAt: 1 });

/** u1 has files for chat1 (exists), chat2 (exists), chat3 (lookup throws) and gone (deleted), plus odd names. */
function seeded(extra: FakeOptions = {}, backendOptions: { cleanupDelayMs?: number | null } = {}) {
    const files = new Map<string, string>([
        ['u1:sessions/chat1.json', bucketJson('chat1')],
        ['u1:sessions/chat2.json', bucketJson('chat2')],
        ['u1:sessions/chat3.json', bucketJson('chat3')],
        ['u1:sessions/gone.json', bucketJson('gone')],
        ['u1:attachments/gone/att_1_a.txt', 'old notes'],
        ['u1:attachments/gone/att_2_b.txt', 'data:image/png;base64,AA=='],
        ['u1:attachments/chat1/att_3_c.txt', 'kept'],
        ['u1:sessions/notes.txt', 'not a session file'],
        ['u1:sessions/bad id.json', bucketJson('bad id')],
        ['u1:attachments/stray.txt', 'not in a chat folder'],
        ['u2:sessions/gone.json', bucketJson('gone')],
    ]);
    const h = createHarness({ files, existingChats: ['chat2'], chatLookupErrors: ['chat3'], listSeparator: '\\', ...extra }, backendOptions);
    return { h, files };
}

const keys = (files: Map<string, string>) => [...files.keys()].sort();

describe('deleted-chat cleanup', () => {
    test('removes the session and attachment files of a chat that no longer exists, and nothing else', async () => {
        const { h, files } = seeded();
        expect(await h.backend.cleanup.run('u1')).toEqual(['gone']);
        expect(keys(files)).toEqual([
            'u1:attachments/chat1/att_3_c.txt',
            'u1:attachments/stray.txt',
            'u1:sessions/bad id.json',
            'u1:sessions/chat1.json',
            'u1:sessions/chat2.json',
            'u1:sessions/chat3.json',
            'u1:sessions/notes.txt',
            'u2:sessions/gone.json',
        ]);
    });

    test('a chat whose lookup fails keeps its files and is logged', async () => {
        const { h, files } = seeded();
        await h.backend.cleanup.run('u1');
        expect(files.has('u1:sessions/chat3.json')).toBe(true);
        expect(h.calls.logs.some((line) => line.includes('chat3') && line.includes('kept'))).toBe(true);
    });

    for (const [name, options] of [
        ['chats.get finds no chat at all (as for a wrong user)', { chatGetAlwaysNull: true }],
        ['the host lists no chats', { chatsList: 'empty' }],
    ] as Array<[string, FakeOptions]>) {
        test(`nothing is removed when ${name}`, async () => {
            const { h, files } = seeded(options);
            const before = keys(files);
            expect(await h.backend.cleanup.run('u1')).toEqual([]);
            expect(keys(files)).toEqual(before);
            expect(h.calls.logs.some((line) => line.includes('cleanup skipped'))).toBe(true);
        });
    }

    test('nothing is removed when chats.list throws', async () => {
        const { h, files } = seeded({ chatsList: 'throw' });
        const before = keys(files);
        await expect(h.backend.cleanup.run('u1')).rejects.toThrow('list failed');
        expect(keys(files)).toEqual(before);
    });

    test('a cached bucket with a pending save does not write the file back after removal', async () => {
        const { h, files } = seeded({}, {});
        await h.backend.store.mutate('u1', 'gone', (bucket) => ({ ...bucket, activeSessionId: 'x' }));
        expect(await h.backend.cleanup.run('u1')).toEqual(['gone']);
        await new Promise((resolve) => setTimeout(resolve, 80)); // past the 20 ms save debounce
        expect(files.has('u1:sessions/gone.json')).toBe(false);
    });

    test("the first settings.get starts the user's cleanup once per backend run; a failure never fails the request", async () => {
        const { h, files } = seeded({}, { cleanupDelayMs: 0 });
        await h.call('settings.get', {} as never);
        await new Promise((resolve) => setTimeout(resolve, 10));
        await h.backend.settle();
        expect(files.has('u1:sessions/gone.json')).toBe(false);

        files.set('u1:sessions/gone.json', bucketJson('gone'));
        await h.call('settings.get', {} as never);
        await new Promise((resolve) => setTimeout(resolve, 10));
        await h.backend.settle();
        expect(files.has('u1:sessions/gone.json')).toBe(true);

        const failing = seeded({ chatsList: 'throw' }, { cleanupDelayMs: 0 });
        await expect(failing.h.call('settings.get', {} as never)).resolves.toBeDefined();
        await new Promise((resolve) => setTimeout(resolve, 10));
        await failing.h.backend.settle();
        expect(failing.h.calls.logs.some((line) => line.includes('cleanup failed'))).toBe(true);
        expect(failing.files.has('u1:sessions/gone.json')).toBe(true);
    });
});
