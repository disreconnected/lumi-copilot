import { expect, test } from 'bun:test';
import { formatCharCreationHistoryLine, formatCharHistoryLine } from '../../src/shared/char-changes';
import { formatChatHistoryLine } from '../../src/shared/chat-changes';
import { historyLineText, historySummary, historyTone } from '../../src/frontend/lib/lorebook';

const charLines = [
    formatCharHistoryLine({ field: 'description', action: 'replace', char: 'Mira', patches: [{ search: 'a', replace: 'b' }] }, 'Accepted', 'Mira'),
    formatCharHistoryLine({ field: 'alternate_greetings', action: 'prepend', char: 'Mira', index: 2, value: 'x' }, 'Rejected', 'Mira'),
    formatCharHistoryLine({ field: 'tags', action: 'overwrite', char: 'Mira', value: 'x' }, 'Dismissed', 'Mira'),
    formatCharCreationHistoryLine('Kai', 'Accepted'),
];
const chatLines = [
    formatChatHistoryLine({ action: 'replace', msg_index: 3 }, 'Accepted', 1),
    formatChatHistoryLine({ action: 'delete', msg_range: [2, 4] }, 'Rejected'),
    formatChatHistoryLine({ action: 'hide', msg_indices: [1, 2] }, 'Dismissed'),
];

test('the summary counts character, creation and chat lines', () => {
    expect(historySummary(charLines)).toBe('2 applied, 1 rejected, 1 dismissed');
    expect(historySummary(chatLines)).toBe('1 applied, 1 rejected, 1 dismissed');
    expect(historySummary([...charLines, ...chatLines])).toBe('3 applied, 2 rejected, 2 dismissed');
});

test('a status word inside a name does not change the count', () => {
    const line = formatCharHistoryLine({ field: 'name', action: 'overwrite', char: 'REJECTED', value: 'x' }, 'Accepted', 'REJECTED Knight');
    expect(historySummary([line])).toBe('1 applied');
    expect(historyTone(line)).toBe('accepted');
    const lorebook = '✓ **ACCEPTED**: ✎ EDIT "Rejected plans" in `Book`';
    expect(historySummary([lorebook])).toBe('1 applied');
});

test('tone and text of the new lines', () => {
    expect(historyTone(charLines[0])).toBe('accepted');
    expect(historyTone(charLines[1])).toBe('rejected');
    expect(historyTone(charLines[2])).toBe('other');
    expect(historyTone(chatLines[2])).toBe('other');
    expect(historyLineText(charLines[1])).toBe('Alternate Greetings — prepend #2 for Mira');
    expect(historyLineText(charLines[3])).toBe('Character Creation Proposal for "Kai"');
    expect(historyLineText(chatLines[0])).toBe('replace on message #3 (1 affected)');
    expect(historyLineText(chatLines[1])).toBe('delete on message [2–4]');
});
