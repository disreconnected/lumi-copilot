import { describe, expect, test } from 'bun:test';
import { createHarness, sleep } from './fake-spindle';

const CHAT = 'chat1';

describe('settings storage', () => {
    test('settings.get returns defaults, settings.set stores the normalized value and a restart reads it back', async () => {
        const a = createHarness();
        const defaults = await a.call('settings.get', undefined);
        expect(defaults.contextDepth).toBeGreaterThan(0);

        const stored = await a.call('settings.set', { settings: { ...defaults, contextDepth: 7, maxTokens: 123 } });
        expect(stored.contextDepth).toBe(7);
        expect(JSON.parse(a.files.get('u1:settings.json')!).contextDepth).toBe(7);
        expect(a.calls.setJson.at(-1)).toEqual({ path: 'settings.json', userId: 'u1' });

        const b = createHarness({ files: a.files });
        expect((await b.call('settings.get', undefined)).contextDepth).toBe(7);
        // another user is unaffected
        expect((await b.call('settings.get', undefined, { userId: 'u2' })).contextDepth).toBe(defaults.contextDepth);
    });

    test('settings.set broadcasts settings.changed', async () => {
        const h = createHarness();
        const defaults = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: defaults });
        expect(h.events.some((e) => e.name === 'settings.changed' && e.userId === 'u1')).toBe(true);
    });
});

describe('bucket storage', () => {
    test('bucket.get creates and persists an active session; a restart loads it', async () => {
        const a = createHarness();
        const bucket = await a.call('bucket.get', { chatId: CHAT });
        expect(bucket.chatId).toBe(CHAT);
        expect(bucket.sessions).toHaveLength(1);
        expect(bucket.activeSessionId).toBe(bucket.sessions[0].id);

        await sleep(60); // debounce
        expect(a.files.has(`u1:sessions/${CHAT}.json`)).toBe(true);

        const b = createHarness({ files: a.files });
        const again = await b.call('bucket.get', { chatId: CHAT });
        expect(again.sessions[0].id).toBe(bucket.sessions[0].id);
        expect(b.calls.setJson).toHaveLength(0); // nothing changed, nothing written
    });

    test('writes are debounced into one', async () => {
        const h = createHarness();
        await h.call('bucket.get', { chatId: CHAT });
        for (let i = 0; i < 5; i++) await h.call('session.create', { chatId: CHAT, name: `S${i}` });
        await sleep(80);
        expect(h.calls.setJson.filter((c) => c.path === `sessions/${CHAT}.json`)).toHaveLength(1);
        const saved = JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!);
        expect(saved.sessions).toHaveLength(6);
    });

    test('updatedAt is set on every change', async () => {
        const h = createHarness();
        const first = await h.call('bucket.get', { chatId: CHAT });
        await sleep(5);
        const second = await h.call('session.create', { chatId: CHAT });
        expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    });

    test('concurrent requests on one chat lose no update (per-chat queue)', async () => {
        const h = createHarness();
        h.setGetJsonDelay(15); // the first load is slow, so everything piles up behind it
        const calls = Array.from({ length: 12 }, (_, i) => h.call('session.create', { chatId: CHAT, name: `S${i}` }));
        const [first] = await Promise.all([h.call('bucket.get', { chatId: CHAT }), ...calls]);
        expect(first).toBeDefined();
        const final = await h.call('bucket.get', { chatId: CHAT });
        expect(final.sessions.map((s) => s.name).sort()).toEqual(Array.from({ length: 12 }, (_, i) => `S${i}`).sort());
        expect(h.calls.getJson.filter((p) => p === `sessions/${CHAT}.json`)).toHaveLength(1); // loaded once
    });

    test('a failing request does not break the queue', async () => {
        const h = createHarness();
        await h.call('bucket.get', { chatId: CHAT });
        await expect(h.call('message.delete', { chatId: CHAT, sessionId: 'nope', messageId: 'x' })).rejects.toThrow('Session not found');
        const next = await h.call('session.create', { chatId: CHAT, name: 'after' });
        expect(next.sessions.some((s) => s.name === 'after')).toBe(true);
    });

    test('users and chats are separate', async () => {
        const h = createHarness();
        await h.call('session.create', { chatId: CHAT, name: 'mine' }, { userId: 'u1' });
        await h.call('session.create', { chatId: 'other', name: 'theirs' }, { userId: 'u2' });
        await sleep(60);
        expect(JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!).sessions[0].name).toBe('mine');
        expect(JSON.parse(h.files.get(`u2:sessions/other.json`)!).sessions[0].name).toBe('theirs');
        expect(h.files.has('u1:sessions/other.json')).toBe(false);
    });

    test('a pending message found on a cold load is marked interrupted', async () => {
        const files = new Map<string, string>();
        const bucket = {
            version: 1,
            chatId: CHAT,
            activeSessionId: 's1',
            updatedAt: 1,
            sessions: [{ id: 's1', name: 'S', created: 1, isTemporary: false, overrides: {}, messages: [{ id: 'm1', role: 'assistant', content: 'part', timestamp: 1, pending: true }] }],
        };
        files.set(`u1:sessions/${CHAT}.json`, JSON.stringify(bucket));
        const h = createHarness({ files });
        const loaded = await h.call('bucket.get', { chatId: CHAT });
        const message = loaded.sessions[0].messages[0];
        expect(message.pending).toBe(false);
        expect(message.content).toBe('part');
        expect(message.error).toBeTruthy();
    });

    test('a failed read is an error and never replaces the stored file with an empty one', async () => {
        const files = new Map<string, string>();
        const a = createHarness({ files });
        await a.call('session.create', { chatId: CHAT, name: 'precious' });
        await sleep(60);
        const before = files.get('u1:sessions/chat1.json')!;

        const b = createHarness({ files });
        b.setFailReads(true);
        await expect(b.call('bucket.get', { chatId: CHAT })).rejects.toThrow('storage unavailable');
        await expect(b.call('settings.get', undefined)).rejects.toThrow('storage unavailable');
        await sleep(60);
        expect(b.calls.setJson).toHaveLength(0);
        expect(files.get('u1:sessions/chat1.json')).toBe(before);

        // once storage works again the real data is loaded
        b.setFailReads(false);
        expect((await b.call('bucket.get', { chatId: CHAT })).sessions[0].name).toBe('precious');
    });

    test('invalid chat ids are rejected', async () => {
        const h = createHarness();
        await expect(h.call('bucket.get', { chatId: '../evil' })).rejects.toThrow('Invalid chat id');
        await expect(h.call('bucket.get', { chatId: '' })).rejects.toThrow();
    });

    test('mutations broadcast bucket.changed to the user', async () => {
        const h = createHarness();
        await h.call('session.create', { chatId: CHAT, name: 'x' });
        const event = h.events.find((e) => e.name === 'bucket.changed')!;
        expect(event.userId).toBe('u1');
        expect((event.data as any).chatId).toBe(CHAT);
    });
});

describe('session and message methods', () => {
    async function setup() {
        const h = createHarness();
        const b0 = await h.call('bucket.get', { chatId: CHAT });
        return { h, sessionId: b0.activeSessionId! };
    }

    test('create, select, rename, setTemporary, delete', async () => {
        const { h, sessionId } = await setup();
        const created = await h.call('session.create', { chatId: CHAT, name: '  Plot  ' });
        expect(created.sessions).toHaveLength(2);
        const plot = created.sessions[1];
        expect(plot.name).toBe('Plot');
        expect(created.activeSessionId).toBe(plot.id);

        const back = await h.call('session.select', { chatId: CHAT, sessionId });
        expect(back.activeSessionId).toBe(sessionId);

        const renamed = await h.call('session.rename', { chatId: CHAT, sessionId: plot.id, name: 'Lore' });
        expect(renamed.sessions.find((s) => s.id === plot.id)!.name).toBe('Lore');
        const unchanged = await h.call('session.rename', { chatId: CHAT, sessionId: plot.id, name: '   ' });
        expect(unchanged.sessions.find((s) => s.id === plot.id)!.name).toBe('Lore');

        const temp = await h.call('session.setTemporary', { chatId: CHAT, sessionId: plot.id, isTemporary: true });
        expect(temp.sessions.find((s) => s.id === plot.id)!.isTemporary).toBe(true);

        // deleting a non-active session keeps the active one
        const afterDelete = await h.call('session.delete', { chatId: CHAT, sessionId: plot.id });
        expect(afterDelete.sessions.map((s) => s.id)).toEqual([sessionId]);
        expect(afterDelete.activeSessionId).toBe(sessionId);

        // deleting the last session creates a fresh one
        const last = await h.call('session.delete', { chatId: CHAT, sessionId });
        expect(last.sessions).toHaveLength(1);
        expect(last.sessions[0].id).not.toBe(sessionId);
        expect(last.activeSessionId).toBe(last.sessions[0].id);
    });

    test('creating a session drops an active temporary one', async () => {
        const { h, sessionId } = await setup();
        await h.call('session.setTemporary', { chatId: CHAT, sessionId, isTemporary: true });
        const next = await h.call('session.create', { chatId: CHAT, name: 'perm' });
        expect(next.sessions.map((s) => s.name)).toEqual(['perm']);
    });

    test('overrides: set, delete, clear, and unknown keys are rejected', async () => {
        const { h, sessionId } = await setup();
        const set = await h.call('session.setOverride', { chatId: CHAT, sessionId, key: 'contextDepth', value: 3 });
        expect(set.sessions[0].overrides).toEqual({ contextDepth: 3 });
        const removed = await h.call('session.setOverride', { chatId: CHAT, sessionId, key: 'contextDepth', value: null });
        expect(removed.sessions[0].overrides).toEqual({});
        await h.call('session.setOverride', { chatId: CHAT, sessionId, key: 'maxTokens', value: 99 });
        const cleared = await h.call('session.clearOverrides', { chatId: CHAT, sessionId });
        expect(cleared.sessions[0].overrides).toEqual({});
        await expect(h.call('session.setOverride', { chatId: CHAT, sessionId, key: '__proto__', value: 1 })).rejects.toThrow('Invalid override key');
    });

    test('setPicked stores unique non-empty message ids in the order given', async () => {
        const { h, sessionId } = await setup();
        const ids = ['m5', 'm2', 'm2', '', 7, null, 'm9'] as unknown as string[];
        const b = await h.call('session.setPicked', { chatId: CHAT, sessionId, ids });
        expect(b.sessions[0].pickedMessageIds).toEqual(['m5', 'm2', 'm9']);
        const empty = await h.call('session.setPicked', { chatId: CHAT, sessionId, ids: [] });
        expect(empty.sessions[0].pickedMessageIds).toEqual([]);
    });

    test('export then import adds a new active session', async () => {
        const { h, sessionId } = await setup();
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hello' });
        const exported = await h.call('session.export', { chatId: CHAT, sessionId });
        expect(exported.version).toBe(1);
        expect(exported.session.messages.length).toBeGreaterThan(0);
        const imported = await h.call('session.import', { chatId: CHAT, data: exported });
        expect(imported.sessions).toHaveLength(2);
        const added = imported.sessions.find((s) => s.id !== sessionId)!;
        expect(imported.activeSessionId).toBe(added.id);
        expect(added.name).toContain('(imported)');
        expect(added.messages).toHaveLength(exported.session.messages.length);
        await expect(h.call('session.import', { chatId: CHAT, data: { nope: true } })).rejects.toThrow('Invalid session file.');
    });

    test('message.update only accepts content and starred; delete; selectSwipe', async () => {
        const { h, sessionId } = await setup();
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        const messageId = sent.result!.messageId;

        const edited = await h.call('message.update', {
            chatId: CHAT,
            sessionId,
            messageId,
            patch: { content: 'edited', starred: true, role: 'user', pending: true } as any,
        });
        const message = edited.sessions[0].messages.find((m) => m.id === messageId)!;
        expect(message.content).toBe('edited');
        expect(message.starred).toBe(true);
        expect(message.role).toBe('assistant');
        expect(message.pending).toBeFalsy();

        const regen = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId });
        expect(regen.error).toBeUndefined();
        const swiped = await h.call('message.selectSwipe', { chatId: CHAT, sessionId, messageId, index: 0 });
        expect(swiped.sessions[0].messages.find((m) => m.id === messageId)!.content).toBe('edited');

        const deleted = await h.call('message.delete', { chatId: CHAT, sessionId, messageId });
        expect(deleted.sessions[0].messages.some((m) => m.id === messageId)).toBe(false);
    });
});
