// Pure helpers behind the tool cards and the message body: live record upserts, the stored records of the shown
// swipe, memory-block hiding, and the split of a reply into text and card parts (docs/phase4-design.md "Frontend").
import { stripMemoryBlock } from '../../shared/memory';
import { outsideToolFences, toolFenceSegments } from '../../shared/tools';
import type { CopilotMessage, ToolCallRecord, ToolCallStatus } from '../../shared/types';

/** Replace the record with the same id, or append it. */
export function upsertToolCall(list: ToolCallRecord[] | undefined, call: ToolCallRecord): ToolCallRecord[] {
    const records = list ?? [];
    const at = records.findIndex((record) => record.id === call.id);
    if (at < 0) return [...records, call];
    const next = records.slice();
    next[at] = call;
    return next;
}

/** The tool call records of the swipe being shown, or of the message when it has no swipes (D36). */
export function shownToolCalls(msg: CopilotMessage): ToolCallRecord[] | undefined {
    return msg.swipes?.length ? msg.swipes[msg.swipeIndex ?? 0]?.toolCalls : msg.toolCalls;
}

/**
 * The text of a reply as shown: memory blocks removed (and while streaming an unterminated one too), only between
 * tool_call fences, so the fences and their positions stay as the backend stored them.
 */
export function displayContent(text: string, streaming: boolean): string {
    return outsideToolFences(text, (part) => {
        const stripped = stripMemoryBlock(part);
        return streaming ? stripped.replace(/```memory-update[\s\S]*$/i, '').trimEnd() : stripped;
    }).trim();
}

/**
 * The records of the fences that stay visible once an inline <think> block (`range`, see inlineReasoningRange) is
 * moved out of `content`. The backend numbers every fence of the stored text, the think block's included, so the
 * records of fences inside the block are left out here.
 */
export function visibleRecords(content: string, records: ToolCallRecord[] | undefined, range: { start: number; end: number } | null): ToolCallRecord[] | undefined {
    if (!records || !range) return records;
    const count = (text: string) => toolFenceSegments(text).reduce((n, s) => n + (s.kind === 'tools' ? s.calls.length : 0), 0);
    const before = count(content.slice(0, range.start));
    const hidden = count(content.slice(range.start, range.end));
    return hidden ? [...records.slice(0, before), ...records.slice(before + hidden)] : records;
}

/** `Round n/m…`; the number never exceeds the total. */
export function roundLabel(round: number, maxRounds: number): string {
    return `Round ${round}/${Math.max(round, maxRounds)}…`;
}

export const TOOL_STATUS_LABELS: Record<ToolCallStatus, string> = {
    running: 'Running',
    done: 'Done',
    error: 'Error',
    skipped: 'Not run',
};

export type BodyPart =
    | { kind: 'text'; key: string; text: string }
    | {
          kind: 'card';
          /** Stable across running -> done, so the open state survives. */
          key: string;
          /** Position among the content's fences' calls (the backend's record index). */
          index: number;
          name: string;
          input: Record<string, unknown>;
          status: ToolCallStatus;
          result?: string;
          /** No record backs this card: it is `running` (streaming) or `skipped`. */
          synthesized: boolean;
      };

/**
 * Split content at its tool_call fences: text parts and one card per call. Card `index` is `first + k` of
 * toolFenceSegments, the same position the backend stored the record at. A call without a record is `running` while
 * the reply streams and `skipped` ("Not run") otherwise; a stored `running` record of a finished reply counts as skipped.
 */
export function bodyParts(content: string, records: ToolCallRecord[] | undefined, streaming: boolean, keyPrefix = ''): BodyPart[] {
    const parts: BodyPart[] = [];
    toolFenceSegments(content).forEach((segment, i) => {
        if (segment.kind === 'text') {
            const text = segment.text.replace(/^\n+|\n+$/g, '');
            if (text.trim()) parts.push({ kind: 'text', key: `${keyPrefix}t${i}`, text });
            return;
        }
        segment.calls.forEach((call, k) => {
            const index = segment.first + k;
            const record = records?.[index];
            const status: ToolCallStatus = record ? (record.status === 'running' && !streaming ? 'skipped' : record.status) : streaming ? 'running' : 'skipped';
            parts.push({
                kind: 'card',
                // The record id survives the end of a swipe's stream; a card without one is keyed by position.
                key: record ? record.id : `${keyPrefix}c${index}`,
                index,
                name: record?.name ?? call.name,
                input: record?.input ?? call.input,
                status,
                result: record?.result,
                synthesized: !record,
            });
        });
    });
    return parts;
}
