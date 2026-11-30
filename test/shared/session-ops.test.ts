import { describe, expect, test } from 'bun:test';
import {
    MAX_SESSION_MESSAGES,
    addMessage,
    addSwipe,
    clearOverrides,
    createSession,
    deleteActiveSession,
    deleteMessage,
    emptyBucket,
    exportSession,
    genId,
    getActiveSession,
    importSession,
    insertMessageAfter,
    normalizeBucket,
    renameSession,
    replaceSession,
    selectSwipe,
    setActiveSession,
    setOverride,
    setTemporary,
    truncateAfter,
    truncateFrom,
    updateMessage,
    updateSwipe,
} from '../../src/shared/session-ops';
import type { Bucket, CopilotMessage, Session, ToolCallRecord } from '../../src/shared/types';

function session(id = 'sess_a', over: Partial<Session> = {}): Session {
    return { id, name: id, created: 1, messages: [], isTemporary: false, overrides: {}, ...over };
}

function bucketWith(...sessions: Session[]): Bucket {
    return { version: 1, chatId: 'chat1', activeSessionId: sessions[0]?.id ?? null, sessions, updatedAt: 0 };
}

function msg(id: string, role: CopilotMessage['role'] = 'user', content = id): CopilotMessage {
    return { id, role, content, timestamp: 1 };
}

describe('genId / emptyBucket', () => {
    test('genId has the prefix and a random suffix', () => {
        const ids = new Set(Array.from({ length: 20 }, () => genId('sess')));
        expect(ids.size).toBeGreaterThan(15);
        for (const id of ids) expect(id).toMatch(/^sess_\d+_[a-z0-9]{1,5}$/);
    });

    test('emptyBucket', () => {
        const b = emptyBucket('chat1');
        expect(b).toEqual({ version: 1, chatId: 'chat1', activeSessionId: null, sessions: [], updatedAt: expect.any(Number) });
    });
});

describe('normalizeBucket', () => {
    test('garbage becomes an empty bucket', () => {
        for (const raw of [null, undefined, 3, 'x', []]) {
            expect(normalizeBucket(raw, 'c')).toEqual(emptyBucket('c'));
        }
    });

    test('drops malformed sessions and messages', () => {
        const result = normalizeBucket(
            {
                activeSessionId: 'good',
                sessions: [
                    { id: 'good', name: 'Good', created: 5, messages: [msg('m1'), { id: 'bad' }, { role: 'user' }, null], isTemporary: true, overrides: { maxTokens: 1 } },
                    { id: 42, messages: [] },
                    { id: 'noMessages' },
                    'garbage',
                ],
            },
            'c',
        );
        expect(result.sessions).toHaveLength(1);
        expect(result.sessions[0].id).toBe('good');
        expect(result.sessions[0].messages.map((m) => m.id)).toEqual(['m1']);
        expect(result.sessions[0].isTemporary).toBe(true);
        expect(result.sessions[0].overrides).toEqual({ maxTokens: 1 });
        expect(result.activeSessionId).toBe('good');
        expect(result.chatId).toBe('c');
    });

    test('activeSessionId pointing at a missing session becomes null', () => {
        const result = normalizeBucket({ activeSessionId: 'gone', sessions: [session('a')] }, 'c');
        expect(result.activeSessionId).toBeNull();
        const alsoNull = normalizeBucket({ sessions: [session('a')] }, 'c');
        expect(alsoNull.activeSessionId).toBeNull();
    });

    test('repairs a session name and message timestamp', () => {
        const result = normalizeBucket({ sessions: [{ id: 'a', name: '', messages: [{ id: 'm', role: 'user', content: 'x' }] }] }, 'c');
        expect(result.sessions[0].name).toBe('Session');
        expect(typeof result.sessions[0].messages[0].timestamp).toBe('number');
    });

    test('keeps swipes and clamps swipeIndex', () => {
        const result = normalizeBucket(
            {
                sessions: [
                    {
                        id: 'a',
                        messages: [{ id: 'm', role: 'assistant', content: 'b', swipes: [{ content: 'a' }, { content: 'b' }], swipeIndex: 9 }],
                    },
                ],
            },
            'c',
        );
        expect(result.sessions[0].messages[0].swipes).toEqual([{ content: 'a' }, { content: 'b' }]);
        expect(result.sessions[0].messages[0].swipeIndex).toBe(1);
    });

    test('does not mutate the input', () => {
        const raw = { activeSessionId: 'a', sessions: [{ id: 'a', messages: [msg('m')] }] };
        const snapshot = structuredClone(raw);
        const result = normalizeBucket(raw, 'c');
        result.sessions[0].messages.push(msg('m2'));
        expect(raw).toEqual(snapshot);
    });
});

describe('createSession', () => {
    test('defaults the name to Session N and makes it active', () => {
        const bucket = bucketWith(session('a'));
        const { bucket: next, session: created } = createSession(bucket);
        expect(created.name).toBe('Session 2');
        expect(created.isTemporary).toBe(false);
        expect(created.messages).toEqual([]);
        expect(created.overrides).toEqual({});
        expect(next.activeSessionId).toBe(created.id);
        expect(next.sessions.map((s) => s.id)).toEqual(['a', created.id]);
        expect(bucket.sessions).toHaveLength(1);
    });

    test('drops the active temporary session when asked', () => {
        const temp = session('temp', { isTemporary: true });
        const bucket = bucketWith(temp);
        const { bucket: next } = createSession(bucket, { dropActiveTemporary: true });
        expect(next.sessions.map((s) => s.id)).not.toContain('temp');
        expect(next.sessions).toHaveLength(1);
    });

    test('keeps the active permanent session', () => {
        const bucket = bucketWith(session('a'));
        const { bucket: next } = createSession(bucket, { dropActiveTemporary: true, name: 'Custom', isTemporary: true });
        expect(next.sessions.map((s) => s.id)).toContain('a');
        expect(next.sessions[1].name).toBe('Custom');
        expect(next.sessions[1].isTemporary).toBe(true);
    });
});

describe('getActiveSession', () => {
    test('returns the active session', () => {
        const { session: active } = getActiveSession(bucketWith(session('a')), false);
        expect(active?.id).toBe('a');
    });

    test('auto-creates a permanent session when there is none', () => {
        const { bucket, session: created } = getActiveSession(emptyBucket('c'), true);
        expect(created.name).toBe('Session 1');
        expect(created.isTemporary).toBe(false);
        expect(bucket.sessions).toHaveLength(1);
        expect(bucket.activeSessionId).toBe(created.id);
    });

    test('auto-creates when the active id is missing', () => {
        const { bucket, session: created } = getActiveSession({ ...bucketWith(session('a')), activeSessionId: 'nope' }, true);
        expect(created.id).not.toBe('a');
        expect(bucket.sessions).toHaveLength(2);
    });

    test('returns null without autoCreate', () => {
        expect(getActiveSession(emptyBucket('c'), false).session).toBeNull();
    });
});

describe('setActiveSession', () => {
    test('unknown id leaves the bucket unchanged', () => {
        const bucket = bucketWith(session('a'), session('b'));
        expect(setActiveSession(bucket, 'nope')).toBe(bucket);
    });

    test('switches and deletes the previous temporary session', () => {
        const temp = session('temp', { isTemporary: true });
        const bucket = bucketWith(temp, session('b'));
        const next = setActiveSession(bucket, 'b');
        expect(next.activeSessionId).toBe('b');
        expect(next.sessions.map((s) => s.id)).toEqual(['b']);
    });

    test('keeps a previous permanent session', () => {
        const bucket = bucketWith(session('a'), session('b'));
        const next = setActiveSession(bucket, 'b');
        expect(next.sessions.map((s) => s.id)).toEqual(['a', 'b']);
        expect(bucket.activeSessionId).toBe('a');
    });

    test('selecting the temporary session itself keeps it', () => {
        const bucket = bucketWith(session('temp', { isTemporary: true }));
        expect(setActiveSession(bucket, 'temp').sessions).toHaveLength(1);
    });
});

describe('deleteActiveSession', () => {
    test('activates the last remaining session', () => {
        const bucket = bucketWith(session('a'), session('b'), session('c'));
        const next = deleteActiveSession(bucket);
        expect(next.sessions.map((s) => s.id)).toEqual(['b', 'c']);
        expect(next.activeSessionId).toBe('c');
    });

    test('empty list leaves no active session', () => {
        const next = deleteActiveSession(emptyBucket('c'));
        expect(next.sessions).toEqual([]);
        expect(next.activeSessionId).toBeNull();
    });
});

describe('session metadata ops', () => {
    test('renameSession / setTemporary', () => {
        const bucket = bucketWith(session('a'));
        expect(renameSession(bucket, 'a', 'Renamed').sessions[0].name).toBe('Renamed');
        expect(setTemporary(bucket, 'a', true).sessions[0].isTemporary).toBe(true);
        expect(renameSession(bucket, 'nope', 'x')).toBe(bucket);
        expect(bucket.sessions[0].name).toBe('a');
    });

    test('setOverride writes and deletes', () => {
        const bucket = bucketWith(session('a'));
        const withValue = setOverride(bucket, 'a', 'maxTokens', 100);
        expect(withValue.sessions[0].overrides).toEqual({ maxTokens: 100 });
        const removed = setOverride(withValue, 'a', 'maxTokens', undefined);
        expect(removed.sessions[0].overrides).toEqual({});
        const removedNull = setOverride(withValue, 'a', 'maxTokens', null);
        expect(removedNull.sessions[0].overrides).toEqual({});
        expect(bucket.sessions[0].overrides).toEqual({});
    });

    test('clearOverrides', () => {
        const bucket = bucketWith(session('a', { overrides: { maxTokens: 1 } }));
        expect(clearOverrides(bucket, 'a').sessions[0].overrides).toEqual({});
    });

    test('replaceSession replaces by id only', () => {
        const bucket = bucketWith(session('a'), session('b'));
        const replacement = session('b', { name: 'new' });
        const next = replaceSession(bucket, replacement);
        expect(next.sessions[1]).toBe(replacement);
        expect(replaceSession(bucket, session('zzz'))).toBe(bucket);
    });
});

describe('message ops', () => {
    test('addMessage appends immutably', () => {
        const base = session('s', { messages: [msg('m1')] });
        const { session: next, message } = addMessage(base, 'assistant', 'hi', { reasoning: 'r' });
        expect(next.messages.map((m) => m.id)).toEqual(['m1', message.id]);
        expect(message.role).toBe('assistant');
        expect(message.reasoning).toBe('r');
        expect(base.messages).toHaveLength(1);
    });

    test('addMessage keeps only the last MAX_SESSION_MESSAGES', () => {
        const messages = Array.from({ length: MAX_SESSION_MESSAGES }, (_, i) => msg(`m${i}`));
        const { session: next, message } = addMessage(session('s', { messages }), 'user', 'x');
        expect(next.messages).toHaveLength(MAX_SESSION_MESSAGES);
        expect(next.messages[0].id).toBe(`m${MAX_SESSION_MESSAGES - MAX_SESSION_MESSAGES + 1}`);
        expect(next.messages.at(-1)?.id).toBe(message.id);
    });

    test('insertMessageAfter inserts, or appends when the id is missing', () => {
        const base = session('s', { messages: [msg('m1'), msg('m3')] });
        const { session: next, message } = insertMessageAfter(base, 'm1', 'user', 'm2');
        expect(next.messages.map((m) => m.id)).toEqual(['m1', message.id, 'm3']);
        const { session: appended } = insertMessageAfter(base, 'missing', 'user', 'x');
        expect(appended.messages).toHaveLength(3);
        expect(appended.messages[2].content).toBe('x');
        expect(base.messages).toHaveLength(2);
    });

    test('updateMessage merges a patch', () => {
        const base = session('s', { messages: [msg('m1', 'assistant', 'a')] });
        const next = updateMessage(base, 'm1', { content: 'b', starred: true });
        expect(next.messages[0]).toMatchObject({ content: 'b', starred: true, role: 'assistant' });
        expect(base.messages[0].content).toBe('a');
        expect(updateMessage(base, 'nope', { content: 'x' })).toBe(base);
    });

    test('updateMessage keeps the selected swipe in sync', () => {
        const message = msg('m1', 'assistant', 'b');
        message.swipes = [{ content: 'a' }, { content: 'b' }];
        message.swipeIndex = 1;
        const next = updateMessage(session('s', { messages: [message] }), 'm1', { content: 'b2' });
        expect(next.messages[0].swipes).toEqual([{ content: 'a' }, { content: 'b2' }]);
        expect(next.messages[0].content).toBe('b2');
    });

    test('updateSwipe writes a swipe that is not shown and leaves the shown one alone', () => {
        const message = msg('m1', 'assistant', 'b');
        message.swipes = [{ content: 'a', historyLines: ['old'] }, { content: 'b' }];
        message.swipeIndex = 1;
        const next = updateSwipe(session('s', { messages: [message] }), 'm1', 0, { content: 'a2', historyLines: ['old', 'new'] });
        expect(next.messages[0].swipes).toEqual([{ content: 'a2', historyLines: ['old', 'new'] }, { content: 'b' }]);
        expect(next.messages[0].content).toBe('b');
        expect(next.messages[0].swipeIndex).toBe(1);
        expect(message.swipes[0].content).toBe('a');
    });

    test('deleteMessage / truncateAfter / truncateFrom', () => {
        const base = session('s', { messages: [msg('m1'), msg('m2'), msg('m3')] });
        expect(deleteMessage(base, 'm2').messages.map((m) => m.id)).toEqual(['m1', 'm3']);
        expect(truncateAfter(base, 'm2').messages.map((m) => m.id)).toEqual(['m1', 'm2']);
        expect(truncateFrom(base, 'm2').messages.map((m) => m.id)).toEqual(['m1']);
        expect(deleteMessage(base, 'nope')).toBe(base);
        expect(truncateAfter(base, 'nope')).toBe(base);
        expect(truncateFrom(base, 'nope')).toBe(base);
        expect(base.messages).toHaveLength(3);
    });
});

describe('swipes', () => {
    test('addSwipe seeds swipes from the current content', () => {
        const message = msg('m1', 'assistant', 'first');
        message.reasoning = 'r1';
        const next = addSwipe(session('s', { messages: [message] }), 'm1', 'second', 'r2');
        const updated = next.messages[0];
        expect(updated.swipes).toEqual([
            { content: 'first', reasoning: 'r1' },
            { content: 'second', reasoning: 'r2' },
        ]);
        expect(updated.swipeIndex).toBe(1);
        expect(updated.content).toBe('second');
        expect(updated.reasoning).toBe('r2');
    });

    test('addSwipe without reasoning clears it', () => {
        const message = msg('m0', 'assistant', 'first');
        message.reasoning = 'r1';
        const seeded = session('s', { messages: [message] });
        const once = addSwipe(seeded, 'm0', 'second');
        expect(once.messages[0].swipes).toEqual([{ content: 'first', reasoning: 'r1' }, { content: 'second' }]);
        expect(once.messages[0].reasoning).toBeUndefined();
    });

    test('addSwipe keeps earlier swipes', () => {
        const message = msg('m1', 'assistant', 'b');
        message.swipes = [{ content: 'a' }, { content: 'b' }];
        message.swipeIndex = 1;
        const next = addSwipe(session('s', { messages: [message] }), 'm1', 'c');
        expect(next.messages[0].swipes).toEqual([{ content: 'a' }, { content: 'b' }, { content: 'c' }]);
        expect(next.messages[0].swipeIndex).toBe(2);
    });

    test('selectSwipe clamps and mirrors content', () => {
        const message = msg('m1', 'assistant', 'b');
        message.swipes = [{ content: 'a', reasoning: 'ra' }, { content: 'b' }];
        message.swipeIndex = 1;
        const base = session('s', { messages: [message] });

        const first = selectSwipe(base, 'm1', 0).messages[0];
        expect(first.content).toBe('a');
        expect(first.reasoning).toBe('ra');
        expect(first.swipeIndex).toBe(0);

        expect(selectSwipe(base, 'm1', 99).messages[0].swipeIndex).toBe(1);
        expect(selectSwipe(base, 'm1', -5).messages[0].swipeIndex).toBe(0);

        const backToSecond = selectSwipe(base, 'm1', 1).messages[0];
        expect(backToSecond.content).toBe('b');
        expect(backToSecond.reasoning).toBeUndefined();
        expect(base.messages[0].content).toBe('b');
    });

    test('selectSwipe on a message without swipes is a no-op', () => {
        const base = session('s', { messages: [msg('m1', 'assistant', 'x')] });
        expect(selectSwipe(base, 'm1', 0).messages[0]).toEqual(base.messages[0]);
    });
});

describe('export / import', () => {
    test('exportSession deep-copies the session', () => {
        const base = session('s', { messages: [msg('m1')] });
        const exported = exportSession(base, 'Alice');
        expect(exported.version).toBe(1);
        expect(exported.charName).toBe('Alice');
        expect(Number.isNaN(Date.parse(exported.exported))).toBe(false);
        expect(exported.session).toEqual(base);
        expect(exported.session).not.toBe(base);
        exported.session.messages.push(msg('m2'));
        expect(base.messages).toHaveLength(1);
    });

    test('importSession rejects garbage', () => {
        for (const data of [null, {}, { session: {} }, { session: { id: 'a' } }, { session: { id: 'a', messages: 'x' } }, { session: { messages: [] } }]) {
            expect(() => importSession(data)).toThrow('Invalid session file.');
        }
    });

    test('importSession reassigns id, name and flags', () => {
        const data = {
            session: {
                id: 'old',
                name: 'Chat',
                created: 5,
                messages: [msg('m1')],
                isTemporary: true,
                overrides: { maxTokens: 10 },
            },
        };
        const imported = importSession(data);
        expect(imported.id).not.toBe('old');
        expect(imported.id.startsWith('sess_')).toBe(true);
        expect(imported.name).toBe('Chat (imported)');
        expect(imported.isTemporary).toBe(false);
        expect(imported.overrides).toEqual({ maxTokens: 10 });
        expect(imported.messages.map((m) => m.id)).toEqual(['m1']);
        expect((data.session as { id: string }).id).toBe('old');
    });

    test('importSession defaults the name and overrides', () => {
        const imported = importSession({ session: { id: 'old', messages: [] } });
        expect(imported.name).toBe('Imported (imported)');
        expect(imported.overrides).toEqual({});
    });

    test('an exported file imports back', () => {
        const base = session('s', { messages: [msg('m1')] });
        const imported = importSession(JSON.parse(JSON.stringify(exportSession(base, 'A'))));
        expect(imported.messages).toEqual(base.messages);
        expect(imported.name).toBe('s (imported)');
    });
});

describe('historyLines', () => {
    test('normalizeBucket keeps message and swipe history lines', () => {
        const result = normalizeBucket(
            {
                sessions: [
                    {
                        id: 'a',
                        messages: [
                            { id: 'm1', role: 'assistant', content: 'x', historyLines: ['+ Entry A'] },
                            { id: 'm2', role: 'assistant', content: 'y', swipes: [{ content: 'y', historyLines: ['+ Entry B'] }, { content: 'z' }], swipeIndex: 0 },
                            { id: 'm3', role: 'user', content: 'q', historyLines: [1, 'ok'] },
                        ],
                    },
                ],
            },
            'c',
        );
        const [m1, m2, m3] = result.sessions[0].messages;
        expect(m1.historyLines).toEqual(['+ Entry A']);
        expect(m2.swipes?.[0].historyLines).toEqual(['+ Entry B']);
        expect(m2.swipes?.[1].historyLines).toBeUndefined();
        expect(m3.historyLines).toEqual(['ok']);
    });

    test('empty or non-array history lines are dropped', () => {
        const result = normalizeBucket(
            { sessions: [{ id: 'a', messages: [{ id: 'm', role: 'user', content: 'x', historyLines: [] }] }] },
            'c',
        );
        expect(result.sessions[0].messages[0].historyLines).toBeUndefined();
    });

    test('selecting a swipe carries that swipe history lines to the message', () => {
        const base = session('s', {
            messages: [
                {
                    id: 'm1',
                    role: 'assistant',
                    content: 'a',
                    timestamp: 1,
                    swipes: [{ content: 'a', historyLines: ['+ A'] }, { content: 'b', historyLines: ['+ B'] }],
                    swipeIndex: 0,
                },
            ],
        });
        const second = selectSwipe(base, 'm1', 1);
        expect(second.messages[0].content).toBe('b');
        expect(second.messages[0].historyLines).toEqual(['+ B']);
        const first = selectSwipe(second, 'm1', 0);
        expect(first.messages[0].historyLines).toEqual(['+ A']);
    });

    test('updateMessage writes history lines to the active swipe', () => {
        const base = session('s', {
            messages: [{ id: 'm1', role: 'assistant', content: 'a', timestamp: 1, swipes: [{ content: 'a' }, { content: 'b' }], swipeIndex: 1 }],
        });
        const updated = updateMessage(base, 'm1', { historyLines: ['+ new'] });
        expect(updated.messages[0].swipes?.[1].historyLines).toEqual(['+ new']);
        expect(updated.messages[0].swipes?.[0].historyLines).toBeUndefined();
        const cleared = updateMessage(updated, 'm1', { historyLines: [] });
        expect(cleared.messages[0].swipes?.[1].historyLines).toBeUndefined();
    });

    test('addSwipe starts from the message history lines', () => {
        const base = session('s', { messages: [{ id: 'm1', role: 'assistant', content: 'a', timestamp: 1, historyLines: ['+ A'] }] });
        const swiped = addSwipe(base, 'm1', 'b');
        expect(swiped.messages[0].swipes?.[0].historyLines).toEqual(['+ A']);
        expect(swiped.messages[0].swipes?.[1].historyLines).toBeUndefined();
        expect(swiped.messages[0].historyLines).toBeUndefined();
    });

    test('history lines survive export and import', () => {
        const base = session('s', {
            messages: [{ id: 'm1', role: 'assistant', content: 'a', timestamp: 1, swipes: [{ content: 'a', historyLines: ['+ A'] }], swipeIndex: 0 }],
        });
        const imported = importSession(JSON.parse(JSON.stringify(exportSession(base, 'A'))));
        expect(imported.messages[0].swipes?.[0].historyLines).toEqual(['+ A']);
    });
});

describe('toolCalls', () => {
    const tc = (id: string, status: ToolCallRecord['status'] = 'done'): ToolCallRecord => ({ id, name: 'get_chat_stats', input: {}, status, ...(status === 'done' ? { result: '{}' } : {}) });

    test('normalizeBucket keeps records in place; a broken one becomes a skipped placeholder (D37 positions)', () => {
        const result = normalizeBucket(
            {
                sessions: [
                    {
                        id: 'a',
                        messages: [
                            { id: 'm1', role: 'assistant', content: 'x', toolCalls: [tc('t1'), { id: 't2', name: 'x', status: 'weird' }, { id: 't3', name: 'y', status: 'skipped', input: 'no' }] },
                            { id: 'm2', role: 'assistant', content: 'y', swipes: [{ content: 'y', toolCalls: [tc('t4')] }, { content: 'z', toolCalls: [] }], swipeIndex: 0 },
                        ],
                    },
                ],
            },
            'c',
        );
        const [m1, m2] = result.sessions[0].messages;
        expect(m1.toolCalls).toEqual([tc('t1'), { id: 't2', name: 'x', input: {}, status: 'skipped' }, { id: 't3', name: 'y', input: {}, status: 'skipped' }]);
        expect(m2.swipes?.[0].toolCalls).toEqual([tc('t4')]);
        expect(m2.swipes?.[1].toolCalls).toBeUndefined();
    });

    test('addSwipe moves the message records to swipe 0, gives the new swipe its own, and the message mirrors it', () => {
        const base = session('s', { messages: [{ id: 'm1', role: 'assistant', content: 'a', timestamp: 1, toolCalls: [tc('t1')] }] });
        const swiped = addSwipe(base, 'm1', 'b', undefined, [tc('t2')]);
        const m = swiped.messages[0];
        expect(m.swipes?.map((s) => s.toolCalls)).toEqual([[tc('t1')], [tc('t2')]]);
        expect(m.toolCalls).toEqual([tc('t2')]);
        const plain = addSwipe(swiped, 'm1', 'c');
        expect(plain.messages[0].swipes?.[2].toolCalls).toBeUndefined();
        expect(plain.messages[0].toolCalls).toBeUndefined();
    });

    test('selectSwipe and updateMessage follow the shown swipe', () => {
        const base = session('s', {
            messages: [{ id: 'm1', role: 'assistant', content: 'b', timestamp: 1, swipes: [{ content: 'a', toolCalls: [tc('t1')] }, { content: 'b' }], swipeIndex: 1 }],
        });
        expect(selectSwipe(base, 'm1', 0).messages[0].toolCalls).toEqual([tc('t1')]);
        expect(selectSwipe(base, 'm1', 1).messages[0].toolCalls).toBeUndefined();
        const updated = updateMessage(base, 'm1', { toolCalls: [tc('t9')] });
        expect(updated.messages[0].swipes?.[1].toolCalls).toEqual([tc('t9')]);
        expect(updated.messages[0].swipes?.[0].toolCalls).toEqual([tc('t1')]);
    });
});

describe('attachments and picks (phase 5)', () => {
    const attachment = { id: 'att_1700000000000_ab12c', name: 'notes.txt', mime: 'text/plain', size: 12, kind: 'text' as const };

    test('normalizeBucket keeps valid attachment metadata and drops the rest', () => {
        const raw = bucketWith(
            session('s', {
                messages: [
                    {
                        ...msg('m1'),
                        attachments: [attachment, { id: '../x', kind: 'text' }, { id: 'att_1_a', kind: 'video' }, 'junk'],
                    } as unknown as CopilotMessage,
                    { ...msg('m2'), attachments: [] } as CopilotMessage,
                ],
            }),
        );
        const [m1, m2] = normalizeBucket(raw, 'chat1').sessions[0].messages;
        expect(m1.attachments).toEqual([attachment]);
        expect(m2.attachments).toBeUndefined();
    });

    test('pickedMessageIds is kept; the old pickedChatIndices is dropped', () => {
        const raw = bucketWith({ ...session('s'), pickedMessageIds: ['a', 3, '', 'b'], pickedChatIndices: [1, 2] } as unknown as Session);
        const out = normalizeBucket(raw, 'chat1').sessions[0];
        expect(out.pickedMessageIds).toEqual(['a', 'b']);
        expect('pickedChatIndices' in out).toBe(false);
    });

    test('export and import keep attachments', () => {
        const base = session('s', { messages: [{ ...msg('m1'), attachments: [attachment] }] });
        const imported = importSession(JSON.parse(JSON.stringify(exportSession(base, 'A'))));
        expect(imported.messages[0].attachments).toEqual([attachment]);
    });
});
