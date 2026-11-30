import { describe, expect, test } from 'bun:test';
import { CONTINUE_PROMPT } from '../../src/shared/prompts';
import type { Bucket, CopilotMessage } from '../../src/shared/types';
import { createHarness, deferred, raw, sleep, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

const rpMessages = [
    raw(0, 'assistant', 'RP-ZERO the tavern is quiet.'),
    raw(1, 'user', 'RP-ONE I walk in.'),
    raw(2, 'assistant', 'RP-TWO the baker waves.'),
];

async function setup(options: FakeOptions = { messages: rpMessages }, backend = {}) {
    const h = createHarness(options, backend);
    const bucket = await h.call('bucket.get', { chatId: CHAT });
    return { h, sessionId: bucket.activeSessionId! };
}

const sessionOf = (bucket: Bucket, sessionId: string) => bucket.sessions.find((s) => s.id === sessionId)!;
const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));
const allText = (messages: Array<{ content: unknown }>) => messages.map((m) => textOf(m.content)).join('\n----\n');

describe('generate.send', () => {
    test('emits start, then tokens and reasoning, and stores the reply', async () => {
        const { h, sessionId } = await setup();
        h.setScript([{ reasoning: 'thinking ' }, { reasoning: 'hard' }, 'Hello ', 'there', '!']);
        const { chunks, result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'What now?' });
        expect(error).toBeUndefined();

        // first chunk: start with the user message and the pending reply
        expect(chunks[0].type).toBe('start');
        const startSession = sessionOf(chunks[0].bucket, sessionId);
        expect(startSession.messages.map((m: CopilotMessage) => [m.role, m.content, !!m.pending])).toEqual([
            ['user', 'What now?', false],
            ['assistant', '', true],
        ]);
        expect(chunks[0].messageId).toBe(startSession.messages[1].id);

        // then only token/reasoning chunks, in the order the model produced each kind
        expect(chunks.slice(1).every((c) => c.type === 'token' || c.type === 'reasoning')).toBe(true);
        expect(chunks.filter((c) => c.type === 'token').map((c) => c.text).join('')).toBe('Hello there!');
        expect(chunks.filter((c) => c.type === 'reasoning').map((c) => c.text).join('')).toBe('thinking hard');
        expect(chunks.findIndex((c) => c.type === 'reasoning')).toBeLessThan(chunks.findIndex((c) => c.type === 'token'));

        // final bucket
        const reply = sessionOf(result!.bucket, sessionId).messages.find((m) => m.id === result!.messageId)!;
        expect(reply.content).toBe('Hello there!');
        expect(reply.reasoning).toBe('thinking hard');
        expect(reply.pending).toBe(false);
        expect(reply.error).toBeUndefined();
        expect(reply.usage?.estimated).toBe(true);
        expect(reply.usage!.input).toBeGreaterThan(0);
        expect(reply.usage!.output).toBeGreaterThan(0);

        // saved immediately (no wait for the debounce)
        const saved = JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!) as Bucket;
        expect(sessionOf(saved, sessionId).messages[1].content).toBe('Hello there!');
    });

    test('request: quiet stream on the current connection, max_tokens, userId, signal, roleplay context, no writes to the roleplay chat', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['ok']);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'Question about the baker' });
        expect(h.calls.stream).toHaveLength(1);
        const { kind, request } = h.calls.stream[0];
        expect(kind).toBe('quietStream');
        expect(request.type).toBe('quiet');
        expect(request.connection_id).toBeUndefined();
        expect(request.parameters).toEqual({ max_tokens: 8048 });
        expect(request.userId).toBe('u1');
        expect(request.signal).toBeInstanceOf(AbortSignal);

        const messages = request.messages as Array<{ role: string; content: unknown }>;
        expect(messages[0].role).toBe('system');
        const last = messages.at(-1)!;
        expect(last.role).toBe('user');
        expect(textOf(last.content)).toContain('Question about the baker');
        const text = allText(messages);
        expect(text).toContain('RP-ZERO');
        expect(text).toContain('RP-TWO');
        // the pending reply is not part of the request
        expect(messages.filter((m) => m.role === 'assistant' && textOf(m.content) === '')).toHaveLength(0);
        expect(h.calls.writes).toEqual([]);
    });

    test('a connection profile uses rawStream with connection_id', async () => {
        const { h, sessionId } = await setup();
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, connectionProfileId: 'conn-7', maxTokens: 321 } });
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        const { kind, request } = h.calls.stream[0];
        expect(kind).toBe('rawStream');
        expect(request.type).toBe('raw');
        expect(request.connection_id).toBe('conn-7');
        expect(request.parameters).toEqual({ max_tokens: 321 });
    });

    test('session overrides win over the globals', async () => {
        const { h, sessionId } = await setup();
        await h.call('session.setOverride', { chatId: CHAT, sessionId, key: 'maxTokens', value: 55 });
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect(h.calls.stream[0].request.parameters).toEqual({ max_tokens: 55 });
    });

    test('provider usage from the done chunk is used and not marked estimated', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['abc', { done: { usage: { prompt_tokens: 111, completion_tokens: 22, total_tokens: 133 } } }]);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        const reply = sessionOf(result!.bucket, sessionId).messages.at(-1)!;
        expect(reply.usage).toEqual({ input: 111, output: 22, estimated: false });
    });

    test('without provider usage the server tokenizer is used when available', async () => {
        const { h, sessionId } = await setup({ messages: rpMessages, tokens: true });
        h.setScript(['abc']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        const reply = sessionOf(result!.bucket, sessionId).messages.at(-1)!;
        expect(reply.usage!.estimated).toBe(true); // only the provider's own usage counts as exact
        expect(reply.usage!.input).toBeGreaterThanOrEqual(1000);
        expect(reply.usage!.output).toBe(7 + 3);
    });

    test('forceStreaming off uses the non-streaming call and still reports the text', async () => {
        const { h, sessionId } = await setup();
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, forceStreaming: 'off' } });
        h.setScript(['whole ', 'reply']);
        const { chunks, result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect(error).toBeUndefined();
        expect(h.calls.stream[0].kind).toBe('quiet');
        expect(chunks.filter((c) => c.type === 'token').map((c) => c.text).join('')).toBe('whole reply');
        expect(sessionOf(result!.bucket, sessionId).messages.at(-1)!.content).toBe('whole reply');
    });

    test('reasoningTrimStrings are removed from the reply', async () => {
        const { h, sessionId } = await setup();
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, reasoningTrimStrings: '</think>\n<<END>>' } });
        h.setScript(['</think>Answer<<END>>']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect(sessionOf(result!.bucket, sessionId).messages.at(-1)!.content).toBe('Answer');
    });

    test('autoExpandMacros resolves the typed text before it is stored', async () => {
        const { h, sessionId } = await setup();
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, autoExpandMacros: true } });
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'Tell {{user}} a story' });
        expect(sessionOf(result!.bucket, sessionId).messages[0].content).toBe('Tell Sam a story');
    });

    test('without autoExpandMacros the text is stored as typed', async () => {
        const { h, sessionId } = await setup();
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'Tell {{user}} a story' });
        expect(sessionOf(result!.bucket, sessionId).messages[0].content).toBe('Tell {{user}} a story');
        expect(h.calls.macros).toEqual([]);
    });

    test('empty text and unknown sessions are rejected before anything changes', async () => {
        const { h, sessionId } = await setup();
        const before = await h.call('bucket.get', { chatId: CHAT });
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId, text: '   ' })).error).toBeDefined();
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId: 'nope', text: 'x' })).error).toBeDefined();
        expect((await h.call('bucket.get', { chatId: CHAT })).updatedAt).toBe(before.updatedAt);
        expect(h.calls.stream).toHaveLength(0);
    });

    test('token chunks are coalesced to roughly one per interval', async () => {
        const { h, sessionId } = await setup({ messages: rpMessages }, { coalesceMs: 60 });
        h.setScript(Array.from({ length: 40 }, (_, i) => `t${i} `));
        const { chunks } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        const tokens = chunks.filter((c) => c.type === 'token');
        expect(tokens.length).toBeLessThan(10);
        expect(tokens.map((c) => c.text).join('')).toBe(Array.from({ length: 40 }, (_, i) => `t${i} `).join(''));
    });

    test('a second generation in the same chat is rejected while one runs', async () => {
        const { h, sessionId } = await setup();
        const gate = deferred();
        h.setScript(['a', { wait: gate.promise }, 'b']);
        const first = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'one' });
        await sleep(30);
        const second = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'two' });
        expect((second.error as Error).message).toContain('already running');
        gate.resolve();
        expect((await first).error).toBeUndefined();
        // and the guard is released afterwards
        h.setScript(['c']);
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'three' })).error).toBeUndefined();
    });

    test('progress sync stores the partial text of a new reply while it streams', async () => {
        const { h, sessionId } = await setup({ messages: rpMessages }, { syncMs: 10 });
        const gate = deferred();
        h.setScript(['par', { delay: 25 }, 'tial', { wait: gate.promise }, ' end']);
        const run = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        await sleep(80);
        const mid = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages.at(-1)!;
        expect(mid.pending).toBe(true);
        expect(mid.content.startsWith('par')).toBe(true);
        gate.resolve();
        const { result } = await run;
        expect(sessionOf(result!.bucket, sessionId).messages.at(-1)!.content).toBe('partial end');
    });
});

describe('failure paths', () => {
    test('stop keeps the partial text, sets error "Stopped" and rejects as an abort', async () => {
        const { h, sessionId } = await setup();
        const gate = deferred();
        h.setScript(['Partial ', 'text', { wait: gate.promise }, ' never']);
        const controller = new AbortController();
        const run = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' }, { signal: controller.signal });
        await sleep(30);
        controller.abort();
        const { error, chunks } = await run;
        expect((error as Error).name).toBe('AbortError');
        expect(chunks.filter((c) => c.type === 'token').map((c) => c.text).join('')).toBe('Partial text');

        const bucket = await h.call('bucket.get', { chatId: CHAT });
        const reply = sessionOf(bucket, sessionId).messages.at(-1)!;
        expect(reply.content).toBe('Partial text');
        expect(reply.error).toBe('Stopped');
        expect(reply.pending).toBe(false);
        // persisted immediately
        const saved = JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!) as Bucket;
        expect(sessionOf(saved, sessionId).messages.at(-1)!.error).toBe('Stopped');
    });

    test('stop before any text removes the empty reply and keeps the question (ST parity)', async () => {
        const { h, sessionId } = await setup();
        const gate = deferred();
        h.setScript([{ wait: gate.promise }, 'never']);
        const controller = new AbortController();
        const run = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' }, { signal: controller.signal });
        await sleep(30);
        controller.abort();
        const { error } = await run;
        expect((error as Error).name).toBe('AbortError');

        const messages = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages;
        expect(messages.map((m) => [m.role, m.content])).toEqual([['user', 'hi']]);
    });

    test('a model error keeps partial text, stores the message and throws it', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Half', { error: 'provider exploded' }]);
        const { error, chunks } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect((error as Error).message).toBe('provider exploded');
        expect(chunks.some((c) => c.type === 'token')).toBe(true);
        const reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages.at(-1)!;
        expect(reply).toMatchObject({ content: 'Half', error: 'provider exploded', pending: false });
        const saved = JSON.parse(h.files.get(`u1:sessions/${CHAT}.json`)!) as Bucket;
        expect(sessionOf(saved, sessionId).messages.at(-1)!.error).toBe('provider exploded');
        // the guard is released
        h.setScript(['fine']);
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'again' })).error).toBeUndefined();
    });

    test('an empty reply is an error', async () => {
        const { h, sessionId } = await setup();
        h.setScript([{ done: { content: '' } }]);
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect((error as Error).message).toContain('empty');
        expect(sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages.at(-1)!.pending).toBe(false);
    });

    test('a failure while gathering context leaves no pending message', async () => {
        const { h, sessionId } = await setup({ chat: null, messages: rpMessages });
        const { error, chunks } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        expect((error as Error).message).toContain('Chat not found');
        expect(chunks[0].type).toBe('start');
        const reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages.at(-1)!;
        expect(reply.pending).toBe(false);
        expect(reply.error).toContain('Chat not found');
    });

    test('finishing after the session was deleted does not throw', async () => {
        const { h, sessionId } = await setup();
        const gate = deferred();
        h.setScript(['text', { wait: gate.promise }]);
        const run = h.stream('generate.send', { chatId: CHAT, sessionId, text: 'hi' });
        await sleep(30);
        await h.call('session.delete', { chatId: CHAT, sessionId });
        gate.resolve();
        const { error, result } = await run;
        expect(error).toBeUndefined();
        expect(result!.bucket.sessions.every((s) => s.id !== sessionId)).toBe(true);
    });
});

describe('generate.regenerate', () => {
    async function withReply() {
        const ctx = await setup();
        ctx.h.setScript(['first answer']);
        const sent = await ctx.h.stream('generate.send', { chatId: CHAT, sessionId: ctx.sessionId, text: 'question one' });
        return { ...ctx, replyId: sent.result!.messageId };
    }

    test('on an assistant message: a new swipe, history is the messages before it', async () => {
        const { h, sessionId, replyId } = await withReply();
        h.setScript(['second answer']);
        const { chunks, result, error } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: replyId });
        expect(error).toBeUndefined();
        expect(chunks[0].type).toBe('start');
        expect(chunks[0].messageId).toBe(replyId);
        expect(sessionOf(chunks[0].bucket, sessionId).messages.find((m) => m.id === replyId)!.pending).toBe(true);

        const messages = sessionOf(result!.bucket, sessionId).messages;
        expect(messages).toHaveLength(2);
        const reply = messages[1];
        expect(reply.content).toBe('second answer');
        expect(reply.swipes?.map((s) => s.content)).toEqual(['first answer', 'second answer']);
        expect(reply.swipeIndex).toBe(1);
        expect(reply.pending).toBe(false);

        const sent = h.calls.stream.at(-1)!.request.messages;
        const text = allText(sent);
        expect(text).toContain('question one');
        expect(text).not.toContain('first answer');
        expect(sent.at(-1)!.role).toBe('user');
    });

    test('without a messageId it regenerates the last assistant message', async () => {
        const { h, sessionId } = await withReply();
        h.setScript(['again']);
        const { result } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId });
        const reply = sessionOf(result!.bucket, sessionId).messages.at(-1)!;
        expect(reply.swipes).toHaveLength(2);
        expect(reply.content).toBe('again');
    });

    test('on a user message: later messages are dropped and a new reply is generated', async () => {
        const { h, sessionId } = await withReply();
        h.setScript(['follow-up answer']);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'question two' });
        const bucket = await h.call('bucket.get', { chatId: CHAT });
        const first = sessionOf(bucket, sessionId).messages[0];
        expect(first.role).toBe('user');

        h.setScript(['replacement']);
        const { result, error } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: first.id });
        expect(error).toBeUndefined();
        const messages = sessionOf(result!.bucket, sessionId).messages;
        expect(messages.map((m) => [m.role, m.content])).toEqual([
            ['user', 'question one'],
            ['assistant', 'replacement'],
        ]);
        expect(messages[1].swipes).toBeUndefined();
        const sent = allText(h.calls.stream.at(-1)!.request.messages);
        expect(sent).toContain('question one');
        expect(sent).not.toContain('question two');
        expect(sent).not.toContain('first answer');
    });

    test('a failed regeneration with no text leaves the old swipes untouched; with partial text it adds that swipe plus the error', async () => {
        const { h, sessionId, replyId } = await withReply();
        h.setScript([{ error: 'down' }]);
        const failed = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: replyId });
        expect((failed.error as Error).message).toBe('down');
        let reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages[1];
        expect(reply).toMatchObject({ content: 'first answer', pending: false });
        expect(reply.swipes).toBeUndefined();
        expect(reply.error).toBeUndefined();

        h.setScript(['cut of', { error: 'down again' }]);
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: replyId });
        reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages[1];
        expect(reply.swipes?.map((s) => s.content)).toEqual(['first answer', 'cut of']);
        expect(reply.error).toBe('down again');
        expect(reply.pending).toBe(false);
    });

    test('a failed, empty reply is refilled in place', async () => {
        const { h, sessionId } = await setup();
        h.setScript([{ error: 'boom' }]);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const failedReply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages[1];
        expect(failedReply.error).toBe('boom');
        h.setScript(['recovered']);
        const { result } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: failedReply.id });
        const messages = sessionOf(result!.bucket, sessionId).messages;
        expect(messages).toHaveLength(2);
        expect(messages[1]).toMatchObject({ content: 'recovered', pending: false });
        expect(messages[1].error).toBeUndefined();
        expect(messages[1].swipes).toBeUndefined();
    });

    test('nothing to regenerate', async () => {
        const { h, sessionId } = await setup();
        const { error } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId });
        expect((error as Error).message).toContain('Nothing to regenerate');
    });
});

describe('generate.continue', () => {
    test('appends to the last assistant message, sending the continue prompt after the history', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['The story so far']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'tell me' });
        h.setScript([' and then', ' more.']);
        const { chunks, result, error } = await h.stream('generate.continue', { chatId: CHAT, sessionId });
        expect(error).toBeUndefined();
        expect(chunks[0].type).toBe('start');
        expect(chunks[0].messageId).toBe(sent.result!.messageId);
        expect(chunks.filter((c) => c.type === 'token').map((c) => c.text).join('')).toBe(' and then more.');

        const messages = sessionOf(result!.bucket, sessionId).messages;
        expect(messages).toHaveLength(2);
        expect(messages[1].content).toBe('The story so far and then more.');
        expect(messages[1].pending).toBe(false);

        const request = h.calls.stream.at(-1)!.request.messages as Array<{ role: string; content: unknown }>;
        expect(textOf(request.at(-1)!.content)).toContain(CONTINUE_PROMPT);
        expect(request.at(-1)!.role).toBe('user');
        expect(allText(request.slice(0, -1))).toContain('The story so far');
    });

    test('works on a message that has swipes (the active swipe follows)', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['one']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        h.setScript(['two']);
        await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: sent.result!.messageId });
        h.setScript([' more']);
        const { result } = await h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: sent.result!.messageId });
        const reply = sessionOf(result!.bucket, sessionId).messages[1];
        expect(reply.content).toBe('two more');
        expect(reply.swipes!.map((s) => s.content)).toEqual(['one', 'two more']);
    });

    test('stop keeps the joined partial text; a failure with no text changes nothing', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['Base']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const id = sent.result!.messageId;

        const gate = deferred();
        h.setScript(['part', { wait: gate.promise }]);
        const controller = new AbortController();
        const run = h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: id }, { signal: controller.signal });
        await sleep(30);
        controller.abort();
        expect(((await run).error as Error).name).toBe('AbortError');
        let reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages[1];
        expect(reply).toMatchObject({ content: 'Base part', error: 'Stopped', pending: false });

        h.setScript([{ error: 'nope' }]);
        await h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: id });
        reply = sessionOf(await h.call('bucket.get', { chatId: CHAT }), sessionId).messages[1];
        expect(reply).toMatchObject({ content: 'Base part', pending: false });
    });

    test('only assistant messages with text can be continued', async () => {
        const { h, sessionId } = await setup();
        expect(((await h.stream('generate.continue', { chatId: CHAT, sessionId })).error as Error).message).toContain('Nothing to continue');
    });
});

describe('generate.preview', () => {
    test('returns the payload for a draft and changes nothing', async () => {
        const { h, sessionId } = await setup();
        h.setScript(['an earlier reply']);
        await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'earlier question' });
        await sleep(60);
        const before = await h.call('bucket.get', { chatId: CHAT });
        const streamCalls = h.calls.stream.length;
        const setJsonCalls = h.calls.setJson.length;
        const events = h.events.length;

        const preview = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'my draft question' });
        expect(preview.messages[0].role).toBe('system');
        expect(textOf(preview.messages.at(-1)!.content)).toContain('my draft question');
        expect(allText(preview.messages)).toContain('earlier question');
        expect(preview.text).toContain('my draft question');
        expect(preview.tokens).toBeGreaterThan(0);

        expect(h.calls.stream.length).toBe(streamCalls);
        await sleep(60);
        expect(h.calls.setJson.length).toBe(setJsonCalls);
        expect(h.events.length).toBe(events);
        const after = await h.call('bucket.get', { chatId: CHAT });
        expect(after).toEqual(before);
        expect(h.calls.writes).toEqual([]);
    });

    test('an empty draft adds no trailing user turn; an unknown session is an error', async () => {
        const { h, sessionId } = await setup();
        const preview = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: '' });
        expect(preview.messages.length).toBeGreaterThan(0);
        await expect(h.call('generate.preview', { chatId: CHAT, sessionId: 'nope', draft: '' })).rejects.toThrow('Session not found');
    });
});
