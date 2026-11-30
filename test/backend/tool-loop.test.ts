import { describe, expect, test } from 'bun:test';
import { toolFenceSegments } from '../../src/shared/tools';
import type { Bucket, CopilotMessage, ToolCallRecord } from '../../src/shared/types';
import { createHarness, deferred, raw, type FakeOptions } from './fake-spindle';

const CHAT = 'chat1';

const rpMessages = [
    raw(0, 'assistant', 'RP-ZERO the tavern is quiet.'),
    raw(1, 'user', 'RP-ONE I walk in.'),
    raw(2, 'assistant', 'RP-TWO the baker waves.'),
];

async function setup(options: FakeOptions = { messages: rpMessages }, backend = {}, settingsPatch: Record<string, unknown> = {}) {
    const h = createHarness(options, backend);
    const bucket = await h.call('bucket.get', { chatId: CHAT });
    if (Object.keys(settingsPatch).length) {
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, ...settingsPatch } });
    }
    return { h, sessionId: bucket.activeSessionId! };
}

const fence = (calls: unknown) => '```tool_call\n' + JSON.stringify(calls) + '\n```';
const STATS = { name: 'get_chat_stats', input: {} };
const SEARCH = { name: 'search_chat', input: { query: 'baker' } };

const sessionOf = (bucket: Bucket, sessionId: string) => bucket.sessions.find((s) => s.id === sessionId)!;
const lastReply = (bucket: Bucket, sessionId: string): CopilotMessage => sessionOf(bucket, sessionId).messages.at(-1)!;
const textOf = (content: unknown) => (typeof content === 'string' ? content : JSON.stringify(content));
const tokenText = (chunks: any[]) => chunks.filter((c) => c.type === 'token').map((c) => c.text).join('');

/** The number of calls the UI maps records to: the sum over toolFenceSegments of the stored content. */
const fenceCalls = (content: string) => toolFenceSegments(content).reduce((n, s) => n + (s.kind === 'tools' ? s.calls.length : 0), 0);

function expectInvariant(message: { content: string; toolCalls?: ToolCallRecord[] }) {
    expect(message.toolCalls?.length ?? 0).toBe(fenceCalls(message.content));
}

describe('tool loop', () => {
    test('runs each round, appends the round turns to the first call, and stores the rounds and the records', async () => {
        const { h, sessionId } = await setup();
        const r1 = 'Let me check. ' + fence(STATS);
        const r2 = 'Now the search. ' + fence(SEARCH);
        h.queueScripts([r1], [r2], ['All done.']);
        const { chunks, result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'Who waves?' });
        expect(error).toBeUndefined();

        expect(h.calls.stream).toHaveLength(3);
        const [first, second, third] = h.calls.stream.map((c) => c.request.messages as Array<{ role: string; content: unknown }>);
        expect(second.slice(0, first.length)).toEqual(first);
        expect(second.slice(first.length).map((m) => m.role)).toEqual(['assistant', 'user']);
        expect(textOf(second[first.length].content)).toBe(r1);
        const results = textOf(second[first.length + 1].content);
        expect(results.startsWith('<tool_results>\n<tool_result name="get_chat_stats" status="done">\n')).toBe(true);
        expect(results).toContain('"total_messages": 3');
        expect(results.endsWith('CONTINUE your response using these results. Write exactly where you left off.')).toBe(true);
        expect(third.slice(0, second.length)).toEqual(second);
        expect(textOf(third[second.length + 1].content)).toContain('RP-TWO the baker waves.');

        // chunks: running then done for each call, a round marker and a blank line before each follow-up call
        const kinds = chunks.filter((c) => c.type !== 'token').map((c) => (c.type === 'tool' ? `tool:${c.call.name}:${c.call.status}` : c.type === 'round' ? `round:${c.round}/${c.maxRounds}` : c.type));
        expect(kinds).toEqual(['start', 'tool:get_chat_stats:running', 'tool:get_chat_stats:done', 'round:2/6', 'tool:search_chat:running', 'tool:search_chat:done', 'round:3/6']);
        expect(tokenText(chunks)).toBe(`${r1}\n\n${r2}\n\nAll done.`);
        const roundAt = chunks.findIndex((c) => c.type === 'round');
        expect(chunks[roundAt + 1]).toEqual({ type: 'token', text: '\n\n' });

        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.content).toBe(`${r1}\n\n${r2}\n\nAll done.`);
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([
            ['get_chat_stats', 'done'],
            ['search_chat', 'done'],
        ]);
        expect(reply.toolCalls![0].id).toMatch(/^tc_\d+_[a-z0-9]+$/);
        expect(reply.toolCalls![1].input).toEqual({ query: 'baker' });
        expect(JSON.parse(reply.toolCalls![1].result!).found).toBe(1);
        // the done chunk carries the same record as stored
        expect(chunks.find((c) => c.type === 'tool' && c.call.name === 'search_chat' && c.call.status === 'done').call).toEqual(reply.toolCalls![1]);
        expectInvariant(reply);
        // usage adds up over the three calls
        expect(reply.usage!.output).toBeGreaterThan(0);
    });

    test('reasoning of the rounds is joined by a blank line', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([{ reasoning: 'think one' }, fence(STATS)], [{ reasoning: 'think two' }, 'ok']);
        const { chunks, result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(lastReply(result!.bucket, sessionId).reasoning).toBe('think one\n\nthink two');
        expect(chunks.filter((c) => c.type === 'reasoning').map((c) => c.text).join('')).toBe('think one\n\nthink two');
    });

    test('the round budget: calls of the last round are stored as skipped', async () => {
        const { h, sessionId } = await setup(undefined, {}, { toolsMaxRounds: 1 });
        const r2 = 'Again ' + fence(STATS) + ' and ' + fence([SEARCH, STATS]);
        h.queueScripts([fence(STATS)], [r2]);
        const { chunks, result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(h.calls.stream).toHaveLength(2);
        expect(chunks.find((c) => c.type === 'round')).toEqual({ type: 'round', round: 2, maxRounds: 2 });
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([
            ['get_chat_stats', 'done'],
            ['get_chat_stats', 'skipped'],
            ['search_chat', 'skipped'],
            ['get_chat_stats', 'skipped'],
        ]);
        expect(reply.toolCalls!.slice(1).every((c) => c.result === undefined)).toBe(true);
        expectInvariant(reply);
        expect(chunks.filter((c) => c.type === 'tool' && c.call.status === 'skipped')).toHaveLength(3);
    });

    test('a disabled tool is left out of the prompt and refused when called (D35)', async () => {
        const { h, sessionId } = await setup(undefined, {}, { toolsEnabledTools: { toolsEnabled_get_chat_stats: false } });
        h.queueScripts([fence(STATS)], ['ok']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const system = textOf(h.calls.stream[0].request.messages[0].content);
        expect(system).toContain('<tool_calls_system>');
        expect(system).toContain('**search_chat**');
        expect(system).not.toContain('**get_chat_stats**');
        const [call] = lastReply(result!.bucket, sessionId).toolCalls!;
        expect(call.status).toBe('error');
        expect(JSON.parse(call.result!)).toEqual({ error: 'Tool "get_chat_stats" is disabled.' });
        expect(textOf(h.calls.stream[1].request.messages.at(-1).content)).toContain('status="error"');
    });

    test('an unknown tool and an empty fence are errors', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence({ name: 'nope', input: {} }) + '\n```tool_call\n```'], ['ok']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.toolCalls!.map((c) => [c.name, c.status, JSON.parse(c.result!).error])).toEqual([
            ['nope', 'error', 'Unknown tool: nope'],
            ['parsing...', 'error', 'Unknown tool: parsing...'],
        ]);
        expectInvariant(reply);
    });

    test('a tool whose data cannot be read is an error result, and the run goes on', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence(STATS)], ['ok']);
        const getMessages = h.spindle.chat.getMessages;
        (h.spindle.chat as any).getMessages = async (chatId: string, opts?: unknown) => {
            if (!opts) throw new Error('rows unavailable');
            return getMessages(chatId, opts as never);
        };
        const { result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(error).toBeUndefined();
        const [call] = lastReply(result!.bucket, sessionId).toolCalls!;
        expect(call.status).toBe('error');
        expect(JSON.parse(call.result!)).toEqual({ error: 'rows unavailable' });
    });

    test('tools off: fences are not run and no records are stored', async () => {
        const { h, sessionId } = await setup(undefined, {}, { toolsEnabled: false });
        h.setScript([fence(STATS)]);
        const { chunks, result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(h.calls.stream).toHaveLength(1);
        expect(textOf(h.calls.stream[0].request.messages[0].content)).not.toContain('<tool_calls_system>');
        expect(chunks.some((c) => c.type === 'tool')).toBe(false);
        expect(lastReply(result!.bucket, sessionId).toolCalls).toBeUndefined();
    });

    test('a cut-off fence is closed before the next round, in the stored text and the stream', async () => {
        const { h, sessionId } = await setup();
        const open = 'Checking ```tool_call\n' + JSON.stringify(STATS);
        h.queueScripts([open], ['after']);
        const { chunks, result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.content).toBe(`${open}\n\`\`\`\n\nafter`);
        expect(tokenText(chunks)).toBe(reply.content);
        expect(reply.toolCalls!.map((c) => c.status)).toEqual(['done']);
        expectInvariant(reply);
    });

    test('tool and round chunks come after the text before them (coalesced tokens are flushed first)', async () => {
        const { h, sessionId } = await setup({ messages: rpMessages }, { coalesceMs: 200 });
        const r1 = 'a b c ' + fence(STATS);
        h.queueScripts(['a ', 'b ', 'c ', fence(STATS)], ['d']);
        const { chunks } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const firstTool = chunks.findIndex((c) => c.type === 'tool');
        expect(tokenText(chunks.slice(0, firstTool))).toBe(r1);
        const roundAt = chunks.findIndex((c) => c.type === 'round');
        expect(tokenText(chunks.slice(0, roundAt))).toBe(r1);
        expect(tokenText(chunks)).toBe(`${r1}\n\nd`);
    });

    test('an unterminated memory block before a fence does not hide the fence from the stored records', async () => {
        const { h, sessionId } = await setup();
        const r1 = 'Noted ```memory-update\n[\n' + fence(STATS) + '\nrest';
        h.queueScripts([r1], ['fine ```memory-update\n[]\n```']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([['get_chat_stats', 'done']]);
        expect(reply.content).toContain(fence(STATS));
        expect(reply.content.endsWith('fine')).toBe(true);
        expectInvariant(reply);
    });
});

describe('ask_user', () => {
    const ASK = { name: 'ask_user', input: { question: 'Which colour?', context: 'For the cake' } };

    test('the answer is the result, and the follow-up call is sent it', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence(ASK)], ['Blue it is.']);
        const answers: Promise<{ ok: boolean }>[] = [];
        const { chunks, result, error } = await h.stream(
            'generate.send',
            { chatId: CHAT, sessionId, text: 'q' },
            { onChunk: (c) => c.type === 'ask' && answers.push(h.call('generate.answer', { askId: c.askId, answer: 'Blue' })) },
        );
        expect(error).toBeUndefined();
        expect(await Promise.all(answers)).toEqual([{ ok: true }]);
        const ask = chunks.find((c) => c.type === 'ask');
        expect(ask).toMatchObject({ question: 'Which colour?', context: 'For the cake' });
        expect(ask.askId).toMatch(/^ask_/);
        // the ask comes after the running record
        expect(chunks.findIndex((c) => c.type === 'tool')).toBeLessThan(chunks.indexOf(ask));
        const [call] = lastReply(result!.bucket, sessionId).toolCalls!;
        expect(call).toMatchObject({ name: 'ask_user', status: 'done', result: 'Blue' });
        expect(textOf(h.calls.stream[1].request.messages.at(-1).content)).toContain('<tool_result name="ask_user" status="done">\nBlue\n</tool_result>');
        // nothing waits any more
        expect(await h.call('generate.answer', { askId: ask.askId, answer: 'again' })).toEqual({ ok: false });
    });

    test('no answer within the timeout: the call is an error result and the run goes on (the chat is not held)', async () => {
        const { h, sessionId } = await setup({ messages: rpMessages }, { askTimeoutMs: 30 });
        h.queueScripts([fence(ASK)], ['Going on without it.']);
        const { result, error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(error).toBeUndefined();
        const [call] = lastReply(result!.bucket, sessionId).toolCalls!;
        expect(call.status).toBe('error');
        expect(call.result).toContain('No answer from the user');
        // the guard is free again
        h.queueScripts(['next']);
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'again' })).error).toBeUndefined();
    });

    test('works with forceStreaming off', async () => {
        const { h, sessionId } = await setup(undefined, {}, { forceStreaming: 'off' });
        h.queueScripts([fence(ASK)], ['ok']);
        const { chunks, result } = await h.stream(
            'generate.send',
            { chatId: CHAT, sessionId, text: 'q' },
            { onChunk: (c) => c.type === 'ask' && void h.call('generate.answer', { askId: c.askId, answer: 'Red' }) },
        );
        expect(h.calls.stream.map((c) => c.kind)).toEqual(['quiet', 'quiet']);
        expect(chunks.filter((c) => c.type === 'tool').map((c) => c.call.status)).toEqual(['running', 'done']);
        expect(chunks.some((c) => c.type === 'round')).toBe(true);
        expect(lastReply(result!.bucket, sessionId).toolCalls![0].result).toBe('Red');
    });

    test('an answer from another user is refused and the ask keeps waiting', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence(ASK)], ['ok']);
        const replies: Array<{ ok: boolean }> = [];
        let checks: Promise<void> | undefined;
        const answer = async (askId: string) => {
            replies.push(await h.call('generate.answer', { askId, answer: 'mine' }, { userId: 'u2' }));
            replies.push(await h.call('generate.answer', { askId: 'ask_unknown', answer: 'x' }));
            replies.push(await h.call('generate.answer', { askId, answer: 'Green' }));
        };
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' }, { onChunk: (c) => c.type === 'ask' && (checks = answer(c.askId)) });
        await checks;
        expect(replies).toEqual([{ ok: false }, { ok: false }, { ok: true }]);
        expect(lastReply(result!.bucket, sessionId).toolCalls![0].result).toBe('Green');
    });

    test('stop while waiting: the record and the calls not started are skipped, the run ends as stopped', async () => {
        const { h, sessionId } = await setup();
        const r1 = 'Asking. ' + fence([ASK, STATS]);
        h.queueScripts([r1], ['never']);
        const controller = new AbortController();
        const { chunks, error } = await h.stream(
            'generate.send',
            { chatId: CHAT, sessionId, text: 'q' },
            { signal: controller.signal, onChunk: (c) => c.type === 'ask' && controller.abort() },
        );
        expect((error as Error).name).toBe('AbortError');
        expect(h.calls.stream).toHaveLength(1);
        const reply = lastReply(await h.call('bucket.get', { chatId: CHAT }), sessionId);
        expect(reply).toMatchObject({ content: r1, error: 'Stopped', pending: false });
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([
            ['ask_user', 'skipped'],
            ['get_chat_stats', 'skipped'],
        ]);
        expect(reply.toolCalls![0].result).toBeUndefined();
        expectInvariant(reply);
        // the frontend is told the waiting card ended
        expect(chunks.filter((c) => c.type === 'tool').map((c) => `${c.call.name}:${c.call.status}`)).toEqual([
            'ask_user:running',
            'ask_user:skipped',
            'get_chat_stats:skipped',
        ]);
        // and the generation guard is released
        h.setScript(['next']);
        expect((await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'again' })).error).toBeUndefined();
    });
});

describe('failures mid-loop keep the text and the records', () => {
    test('a model error in a later round', async () => {
        const { h, sessionId } = await setup();
        const r1 = fence(STATS);
        h.queueScripts([r1], ['Partial ' + fence(SEARCH), { error: 'provider down' }]);
        const { error } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect((error as Error).message).toBe('provider down');
        const reply = lastReply(await h.call('bucket.get', { chatId: CHAT }), sessionId);
        expect(reply.content).toBe(`${r1}\n\nPartial ${fence(SEARCH)}`);
        expect(reply.error).toBe('provider down');
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([
            ['get_chat_stats', 'done'],
            ['search_chat', 'skipped'],
        ]);
        expectInvariant(reply);
    });

    test('stop while a later round streams a cut-off fence', async () => {
        const { h, sessionId } = await setup();
        const gate = deferred();
        h.queueScripts([fence(STATS)], ['More ```tool_call\n{"name":"search_chat"', { wait: gate.promise }, ',"input":{}}\n```']);
        const controller = new AbortController();
        const run = await h.stream(
            'generate.send',
            { chatId: CHAT, sessionId, text: 'q' },
            { signal: controller.signal, onChunk: (c) => c.type === 'token' && c.text.includes('search_chat') && controller.abort() },
        );
        expect((run.error as Error).name).toBe('AbortError');
        const reply = lastReply(await h.call('bucket.get', { chatId: CHAT }), sessionId);
        expect(reply.content).toBe(`${fence(STATS)}\n\nMore \`\`\`tool_call\n{"name":"search_chat"\n\`\`\``);
        expect(reply.toolCalls!.map((c) => [c.name, c.status])).toEqual([
            ['get_chat_stats', 'done'],
            ['search_chat', 'skipped'],
        ]);
        expectInvariant(reply);
    });
});

describe('records and swipes', () => {
    test('a regenerated swipe runs the loop and carries its own records; the message mirrors the shown swipe; they persist', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence(STATS)], ['first']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const id = sent.result!.messageId;
        expect(lastReply(sent.result!.bucket, sessionId).toolCalls!.map((c) => c.name)).toEqual(['get_chat_stats']);

        h.queueScripts([fence(SEARCH)], ['second']);
        const { result } = await h.stream('generate.regenerate', { chatId: CHAT, sessionId, messageId: id });
        expect(h.calls.stream).toHaveLength(4);
        let reply = lastReply(result!.bucket, sessionId);
        expect(reply.swipeIndex).toBe(1);
        expect(reply.swipes!.map((s) => s.toolCalls!.map((c) => c.name))).toEqual([['get_chat_stats'], ['search_chat']]);
        expect(reply.toolCalls!.map((c) => c.name)).toEqual(['search_chat']);
        reply.swipes!.forEach(expectInvariant);

        const selected = await h.call('message.selectSwipe', { chatId: CHAT, sessionId, messageId: id, index: 0 });
        expect(lastReply(selected, sessionId).toolCalls!.map((c) => c.name)).toEqual(['get_chat_stats']);

        // a restarted backend reads them back
        await h.backend.flushAll();
        const again = createHarness({ messages: rpMessages, files: h.files });
        reply = lastReply(await again.call('bucket.get', { chatId: CHAT }), sessionId);
        expect(reply.swipes!.map((s) => s.toolCalls!.map((c) => [c.name, c.status]))).toEqual([[['get_chat_stats', 'done']], [['search_chat', 'done']]]);
        expect(reply.toolCalls!.map((c) => c.name)).toEqual(['get_chat_stats']);
    });

    test('continue runs no tools and leaves the records as they are', async () => {
        const { h, sessionId } = await setup();
        h.queueScripts([fence(STATS)], ['first']);
        const sent = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        const before = lastReply(sent.result!.bucket, sessionId).toolCalls;
        h.setScript([' and ' + fence(SEARCH)]);
        const { chunks, result } = await h.stream('generate.continue', { chatId: CHAT, sessionId, messageId: sent.result!.messageId });
        expect(h.calls.stream).toHaveLength(3);
        expect(chunks.some((c) => c.type === 'tool' || c.type === 'round')).toBe(false);
        expect(textOf(h.calls.stream[2].request.messages[0].content)).toContain('<tool_calls_system>');
        const reply = lastReply(result!.bucket, sessionId);
        expect(reply.content.endsWith(fence(SEARCH))).toBe(true);
        expect(reply.toolCalls).toEqual(before);
    });
});

describe('preset author blocks (stripHiddenBlocks)', () => {
    const secretMessages = [
        raw(0, 'assistant', 'RP-ZERO the tavern is quiet.\n<truths>\n- [Secret] the baker is the thief\n</truths>'),
        raw(1, 'user', 'RP-ONE I walk in.'),
    ];
    const SEARCH_SECRET = { name: 'search_chat', input: { query: 'thief' } };

    test('on by default: the context and the search tool never see the blocks', async () => {
        const { h, sessionId } = await setup({ messages: secretMessages });
        const preview = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'x' });
        expect(preview.text).toContain('RP-ZERO the tavern is quiet.');
        expect(preview.text).not.toContain('thief');
        h.queueScripts([fence(SEARCH_SECRET)], ['done']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(JSON.parse(lastReply(result!.bucket, sessionId).toolCalls![0].result!).found).toBe(0);
    });

    test('switched off: the blocks are read as before', async () => {
        const { h, sessionId } = await setup({ messages: secretMessages }, {}, { stripHiddenBlocks: false });
        const preview = await h.call('generate.preview', { chatId: CHAT, sessionId, draft: 'x' });
        expect(preview.text).toContain('the baker is the thief');
        h.queueScripts([fence(SEARCH_SECRET)], ['done']);
        const { result } = await h.stream('generate.send', { chatId: CHAT, sessionId, text: 'q' });
        expect(JSON.parse(lastReply(result!.bucket, sessionId).toolCalls![0].result!).found).toBe(1);
    });
});
