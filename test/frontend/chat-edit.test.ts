import { expect, test } from 'bun:test';
import type { ChatTarget } from '../../src/shared/api';
import { parseChatChangesFromText, reconstructChatChangesBlock, type ChatChange } from '../../src/shared/chat-changes';
import {
    CHAT_DIFF_SEPARATOR,
    chatActionTone,
    chatAppliedToast,
    chatChangeKey,
    chatDiff,
    chatItemWarning,
    chatPreview,
    chatTargetLine,
    cloneChatChange,
    indexPatch,
    isChatInvalid,
    parseIndexList,
} from '../../src/frontend/lib/chat-edit';

const target = (index: number, content: string, role: ChatTarget['role'] = 'assistant'): ChatTarget => ({ index, id: `m${index}`, role, name: '', hidden: false, content });
const ok = (targets: ChatTarget[]) => ({ ok: true, targets });

test('the key survives a round trip through the stored block', () => {
    const samples: ChatChange[] = [
        { action: 'replace', msg_index: 3, patches: [{ search: 'a', replace: 'b' }] },
        { action: 'bulk_replace', msg_range: [2, 5], replacements: [{ search: 'x', replace: 'y' }] },
        { action: 'add', role: 'system', content: 'Note' },
        { action: 'hide', msg_indices: [1, 4] },
        { action: 'rename_chat', name: 'New name' },
    ];
    for (const sample of samples) {
        const parsed = parseChatChangesFromText(reconstructChatChangesBlock([sample]));
        expect(parsed).not.toBeNull();
        expect(chatChangeKey(parsed![0])).toBe(chatChangeKey(sample));
    }
    expect(chatChangeKey({ action: 'add', content: 'x', msg_index: undefined })).toBe(chatChangeKey({ action: 'add', content: 'x' }));
});

test('clone shares no arrays', () => {
    const original: ChatChange = { action: 'bulk_replace', msg_indices: [1, 2], replacements: [{ search: 'a', replace: 'b' }] };
    const copy = cloneChatChange(original);
    copy.msg_indices!.push(3);
    copy.replacements![0].search = 'z';
    expect(original.msg_indices).toEqual([1, 2]);
    expect(original.replacements![0].search).toBe('a');
});

test('warning and invalid flags: a failed apply shows but does not block, a failed validation blocks', () => {
    expect(chatItemWarning({ validation: undefined })).toBeNull();
    expect(chatItemWarning({ validation: ok([]), error: 'Boom' })).toBe('Boom');
    expect(chatItemWarning({ validation: { ok: false, error: 'Message not found (Index: 9)', targets: [] } })).toBe('Message not found (Index: 9)');
    expect(isChatInvalid({ validation: { ok: false, targets: [] } })).toBe(true);
    expect(isChatInvalid({ validation: null })).toBe(false);
    expect(isChatInvalid({ validation: ok([]), error: 'Boom' })).toBe(false);
});

test('preview text per action', () => {
    expect(chatPreview({ action: 'rename_chat', name: 'Act 2' })).toBe('New Name: Act 2');
    expect(chatPreview({ action: 'hide', msg_index: 1 })).toBe('Exclude message(s) from AI prompt context.');
    expect(chatPreview({ action: 'unhide', msg_index: 1 })).toBe('Include message(s) back into AI context.');
    expect(chatPreview({ action: 'replace', msg_index: 1, patches: [{ search: 'a\nb', replace: 'c' }] })).toBe('Patch 1: "a↵b" → "c"');
    expect(chatPreview({ action: 'bulk_replace', msg_range: [1, 2], replacements: [{ search: 'a', replace: 'b' }, { search: 'c', replace: 'd' }] })).toBe('"a" → "b"\n"c" → "d"');
    expect(chatPreview({ action: 'regex', msg_index: 1, regex: '/x/g', replace: 'y' })).toBe('Regex: /x/g\nReplace: y');
    expect(chatPreview({ action: 'append', msg_index: 1, content: 'tail' })).toBe('tail');
    expect(chatPreview({ action: 'delete', msg_index: 1 })).toBe('');
});

test('target line adds the role of a single resolved message or of the added one', () => {
    expect(chatTargetLine({ action: 'replace', msg_index: 4 }, ok([target(4, 'x', 'user')]))).toBe('msg #4 (user)');
    expect(chatTargetLine({ action: 'replace', msg_index: 4 })).toBe('msg #4');
    expect(chatTargetLine({ action: 'hide', msg_range: [1, 3] }, ok([target(1, ''), target(3, '')]))).toBe('msgs [1–3]');
    expect(chatTargetLine({ action: 'add', msg_index: 2, role: 'system' })).toBe('Insert at #2 (system)');
    expect(chatTargetLine({ action: 'add', content: 'x' })).toBe('Append at end (assistant)');
    expect(chatTargetLine({ action: 'rename_chat', name: 'x' })).toBe('Current chat');
});

test('badge tones', () => {
    expect(chatActionTone('delete')).toBe('delete');
    expect(chatActionTone('regex')).toBe('edit');
    expect(chatActionTone('hide')).toBe('add');
});

test('diff of one target compares the stored text with the result', () => {
    const diff = chatDiff({ action: 'append', msg_index: 3, content: '!' }, [target(3, 'Hi', 'user')]);
    expect(diff).toEqual({ title: 'Diff: User message #3', original: 'Hi', modified: 'Hi!' });
});

test('diff of several targets lists only the changed ones as [Message #i] blocks', () => {
    const change: ChatChange = { action: 'regex', msg_range: [1, 3], regex: '/cat/g', replace: 'dog' };
    const diff = chatDiff(change, [target(1, 'a cat'), target(2, 'nothing'), target(3, 'cat cat')]);
    expect(diff).toEqual({
        title: 'Diff: Messages [1, 3]',
        original: `[Message #1]\na cat${CHAT_DIFF_SEPARATOR}[Message #3]\ncat cat`,
        modified: `[Message #1]\na dog${CHAT_DIFF_SEPARATOR}[Message #3]\ndog dog`,
    });
    expect(CHAT_DIFF_SEPARATOR).toBe(`\n${'—'.repeat(30)}\n`);
});

test('diff notes: no messages, nothing changes', () => {
    expect('note' in chatDiff({ action: 'overwrite', msg_index: 1, content: 'x' }, [])).toBe(true);
    const same = chatDiff({ action: 'replace', msg_index: 1, patches: [{ search: 'zzz', replace: 'y' }] }, [target(1, 'abc')]);
    expect(same).toEqual({ note: 'No changes would be made to these messages.' });
});

test('index inputs: a list keeps integers, an empty index box removes the index (D27)', () => {
    expect(parseIndexList('1, 3, x, 3, -2')).toEqual([1, 3]);
    expect(parseIndexList('5, 2, 5, 0, 2')).toEqual([0, 2, 5]);
    expect(parseIndexList('')).toEqual([]);
    expect(indexPatch('7')).toEqual({ msg_index: 7 });
    expect(indexPatch(' 0 ')).toEqual({ msg_index: 0 });
    expect(indexPatch('')).toEqual({ msg_index: undefined });
    expect(indexPatch('abc')).toEqual({ msg_index: undefined });
});

test('toast wording', () => {
    expect(chatAppliedToast(3)).toBe('[ChatEdit] 3 change(s) applied.');
    expect(chatAppliedToast(0)).toBeNull();
});
