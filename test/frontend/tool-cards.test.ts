import { describe, expect, test } from 'bun:test';
import type { CopilotMessage, ToolCallRecord } from '../../src/shared/types';
import { bodyParts, displayContent, roundLabel, shownToolCalls, upsertToolCall, visibleRecords } from '../../src/frontend/lib/tool-cards';

const fence = (body: string) => '```tool_call\n' + body + '\n```';
const call = (name: string) => fence(JSON.stringify({ name, input: { q: name } }));
const record = (id: string, name: string, status: ToolCallRecord['status'] = 'done', result?: string): ToolCallRecord => ({ id, name, input: { q: name }, status, result });

test('upsertToolCall appends a new id and replaces a known one in place', () => {
    const a = record('1', 'a', 'running');
    const b = record('2', 'b', 'running');
    const list = upsertToolCall(upsertToolCall(undefined, a), b);
    expect(list.map((r) => r.id)).toEqual(['1', '2']);
    const done = record('1', 'a', 'done', 'ok');
    const next = upsertToolCall(list, done);
    expect(next).toEqual([done, b]);
    expect(list[0].status).toBe('running'); // not mutated
});

test('shownToolCalls reads the shown swipe, or the message when it has no swipes', () => {
    const r0 = [record('1', 'a')];
    const r1 = [record('2', 'b')];
    const swiped = {
        id: 'm',
        role: 'assistant',
        content: '',
        timestamp: 1,
        swipeIndex: 1,
        swipes: [{ content: '', toolCalls: r0 }, { content: '', toolCalls: r1 }],
        toolCalls: [record('x', 'x')],
    } as CopilotMessage;
    expect(shownToolCalls(swiped)).toBe(r1);
    expect(shownToolCalls({ id: 'm', role: 'assistant', content: '', timestamp: 1, toolCalls: r0 })).toBe(r0);
    expect(shownToolCalls({ id: 'm', role: 'assistant', content: '', timestamp: 1 })).toBeUndefined();
});

test('displayContent strips memory blocks, and an unfinished trailing one only while streaming', () => {
    const closed = 'Noted.\n```memory-update\n[{"action":"add"}]\n```\nDone.';
    expect(displayContent(closed, false)).toBe('Noted.\n\nDone.');
    expect(displayContent(closed, true)).toBe('Noted.\n\nDone.');
    const open = 'Noted.\n```memory-update\n[{"action":"ad';
    expect(displayContent(open, true)).toBe('Noted.');
    expect(displayContent(open, false)).toBe(open); // as the original: only closed blocks are stripped
});

test('roundLabel never shows a round above the total', () => {
    expect(roundLabel(2, 5)).toBe('Round 2/5…');
    expect(roundLabel(6, 5)).toBe('Round 6/6…');
});

test('bodyParts: text and cards in order, positions counted across fences', () => {
    const content = `Let me look.\n${call('search_chat')}\nThen\n${fence('[{"name":"get_chat_stats","input":{}},{"name":"get_lorebooks","input":{}}]')}\nDone.`;
    const records = [record('1', 'search_chat', 'done', 'r1'), record('2', 'get_chat_stats', 'error', '{"error":"x"}'), record('3', 'get_lorebooks', 'done', 'r3')];
    const parts = bodyParts(content, records, false);
    expect(parts.map((p) => (p.kind === 'text' ? p.text : `${p.index}:${p.name}:${p.status}`))).toEqual([
        'Let me look.',
        '0:search_chat:done',
        'Then',
        '1:get_chat_stats:error',
        '2:get_lorebooks:done',
        'Done.',
    ]);
    const card = parts[1];
    expect(card.kind === 'card' && card.result).toBe('r1');
    expect(card.kind === 'card' && card.synthesized).toBe(false);
});

test('bodyParts: a call without a record is running while streaming and "skipped" afterwards', () => {
    const content = call('search_chat') + '\n' + call('get_chat_stats');
    const records = [record('1', 'search_chat')];
    const streaming = bodyParts(content, records, true);
    expect(streaming.map((p) => p.kind === 'card' && [p.status, p.synthesized])).toEqual([['done', false], ['running', true]]);
    const settled = bodyParts(content, records, false);
    const second = settled[1];
    expect(second.kind === 'card' && [second.status, second.synthesized, second.result, second.input]).toEqual(['skipped', true, undefined, { q: 'get_chat_stats' }]);
});

test('bodyParts: a stored running record of a finished reply is shown as not run', () => {
    const parts = bodyParts(call('search_chat'), [record('1', 'search_chat', 'running')], false);
    expect(parts[0].kind === 'card' && parts[0].status).toBe('skipped');
});

test('bodyParts: a card with a record is keyed by its id, so the key survives running -> done and the swipe index change at the end', () => {
    const content = call('search_chat');
    const running = bodyParts(content, [record('1', 'search_chat', 'running')], true, '0:');
    const done = bodyParts(content, [record('1', 'search_chat', 'done', 'ok')], false, '1:');
    expect(running[0].key).toBe(done[0].key);
    expect(bodyParts(content, undefined, true, '0:')[0].key).toBe('0:c0');
});

test('visibleRecords: records of fences inside an inline think block are left out', () => {
    const content = '<think>maybe ' + call('search_chat') + '</think> Answer ' + call('get_chat_stats');
    const records = [record('1', 'search_chat', 'done', 'R1'), record('2', 'get_chat_stats', 'done', 'R2')];
    const range = { start: 0, end: content.indexOf('</think>') + '</think>'.length };
    expect(visibleRecords(content, records, range)?.map((r) => r.id)).toEqual(['2']);
    expect(visibleRecords(content, records, null)).toBe(records);
});

test('bodyParts: an unterminated trailing fence is a card; whitespace-only text is dropped; plain text is one part', () => {
    const open = 'Checking\n```tool_call\n{"name":"search_chat","inp';
    const parts = bodyParts(open, undefined, true);
    expect(parts.map((p) => p.kind)).toEqual(['text', 'card']);
    expect(bodyParts('\n\n' + call('a') + '\n\n', undefined, false).map((p) => p.kind)).toEqual(['card']);
    expect(bodyParts('just text', undefined, false)).toEqual([{ kind: 'text', key: 't0', text: 'just text' }]);
});

describe('displayContent and tool fences', () => {
    test('an unterminated memory block before a fence does not hide the fence', () => {
        const text = 'Intro ```memory-update\n[\n```tool_call\n{"name":"get_chat_stats"}\n```\nAfter';
        const shown = displayContent(text, false);
        expect(bodyParts(shown, undefined, false).filter((p) => p.kind === 'card')).toHaveLength(1);
    });

    test('closed memory blocks are removed around fences', () => {
        const text = 'A\n```memory-update\n[]\n```\n```tool_call\n{"name":"get_chat_stats"}\n```\nB';
        const shown = displayContent(text, false);
        expect(shown).not.toContain('memory-update');
        expect(shown).toContain('```tool_call\n{"name":"get_chat_stats"}\n```');
    });
});
