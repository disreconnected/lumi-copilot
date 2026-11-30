import { expect, test } from 'bun:test';
import { chatIdFromEvent } from '../../src/frontend/lib/chat-events';
import { splitReasoning } from '../../src/frontend/lib/reasoning';

test('chat id from event payloads of different shapes', () => {
    expect(chatIdFromEvent({ chatId: 'c1' })).toBe('c1');
    expect(chatIdFromEvent({ chat: { id: 'c2' } })).toBe('c2');
    expect(chatIdFromEvent({ chatId: null })).toBeNull();
    expect(chatIdFromEvent({})).toBeUndefined();
    expect(chatIdFromEvent(undefined)).toBeUndefined();
    expect(chatIdFromEvent('c3')).toBeUndefined();
    expect(chatIdFromEvent({ chatId: 'c1', chat: { id: 'other' } })).toBe('c1');
});

test('explicit reasoning wins and leaves the content alone', () => {
    expect(splitReasoning('answer', 'thinking')).toEqual({ content: 'answer', reasoning: 'thinking' });
});

test('<think> blocks are moved out of the content', () => {
    expect(splitReasoning('<think>hmm</think>\nAnswer')).toEqual({ content: 'Answer', reasoning: 'hmm' });
    expect(splitReasoning('Before <thinking> a\nb </thinking> after')).toEqual({ content: 'Before  after', reasoning: 'a\nb' });
});

test('an unclosed think tag (still streaming) is reasoning', () => {
    expect(splitReasoning('<think>half a thou')).toEqual({ content: '', reasoning: 'half a thou' });
});

test('plain content has no reasoning', () => {
    expect(splitReasoning('just text')).toEqual({ content: 'just text', reasoning: '' });
    expect(splitReasoning('')).toEqual({ content: '', reasoning: '' });
});
