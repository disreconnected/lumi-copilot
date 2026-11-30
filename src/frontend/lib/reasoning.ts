// Reasoning handling for display: models that put their thinking in <think> tags inside the content.

export interface DisplayParts {
    content: string;
    reasoning: string;
}

const CLOSED = /<(think|thinking)>([\s\S]*?)<\/\1>/i;
const OPEN_ONLY = /<(think|thinking)>([\s\S]*)$/i;

/**
 * Separate the reasoning from the visible text. An explicit `reasoning` (from the provider) wins and the content is
 * left alone; otherwise the first <think>/<thinking> block is moved out. An unclosed tag (still streaming) counts as
 * reasoning up to the end of the text.
 */
export function splitReasoning(content: string, reasoning?: string | null): DisplayParts {
    const text = content ?? '';
    if (reasoning && reasoning.trim()) return { content: text, reasoning: reasoning.trim() };
    const closed = CLOSED.exec(text);
    if (closed) {
        return { content: (text.slice(0, closed.index) + text.slice(closed.index + closed[0].length)).trim(), reasoning: closed[2].trim() };
    }
    const open = OPEN_ONLY.exec(text);
    if (open) return { content: text.slice(0, open.index).trim(), reasoning: open[2].trim() };
    return { content: text, reasoning: '' };
}

/** Where splitReasoning took an inline <think> block from (start/end in `content`), or null when it took none. */
export function inlineReasoningRange(content: string, reasoning?: string | null): { start: number; end: number } | null {
    const text = content ?? '';
    if (reasoning && reasoning.trim()) return null;
    const closed = CLOSED.exec(text);
    if (closed) return { start: closed.index, end: closed.index + closed[0].length };
    const open = OPEN_ONLY.exec(text);
    return open ? { start: open.index, end: text.length } : null;
}
