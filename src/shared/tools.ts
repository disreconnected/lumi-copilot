// Tool text protocol: enablement, prompt block, fence parsing, and the tool-results user turn. Port of ST-Copilot
// src/features/feature-tools-engine.js:237-328 and src/api.js:950-954 (MIT, Copyright (c) 2026 Quaren).
// Spec: docs/st-copilot-spec.md Part 5 §5.1.2-5.1.4; design: docs/phase4-design.md (D34, D35, D37).

import { ensureWrapped } from './context';
import { DEFAULT_TOOLS_PROMPT, TOOL_CALL_FORMAT_BLOCK, TOOL_DEFINITIONS } from './prompts';
import type { ToolDefinition } from './prompts';

/** One call a fence asked for: the tool name and its (unvalidated) input. */
export type ParsedCall = { name: string; input: Record<string, unknown> };

/** The fence regex as in the parser: a missing closing fence runs to the end of the string. */
const FENCE_SOURCE = '```tool_call\\n?([\\s\\S]*?)(?:```|$)';

/** Apply fn to the text between tool_call fences; the fences themselves are kept byte for byte. */
export function outsideToolFences(text: string, fn: (part: string) => string): string {
    const re = new RegExp(FENCE_SOURCE, 'gi');
    let out = '';
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        out += fn(text.slice(last, m.index)) + m[0];
        last = m.index + m[0].length;
    }
    return out + fn(text.slice(last));
}

/** A stretch of message text between tool_call fences, or one fence and the calls in it. */
export type ToolFenceSegment =
    | { kind: 'text'; text: string }
    | { kind: 'tools'; first: number; calls: ParsedCall[] };

/** One call as an object with a truthy `name`, input defaulted to {} (feature-tools-engine.js:247-286). */
function asCall(value: unknown): ParsedCall | null {
    if (!value || typeof value !== 'object') return null;
    const call = value as { name?: unknown; input?: unknown };
    if (!call.name) return null;
    return { name: String(call.name), input: (call.input || {}) as Record<string, unknown> };
}

/** Every tool call in text order (feature-tools-engine.js:237-291, spec §5.1.4). */
export function parseToolCallsFromText(text: string): ParsedCall[] {
    const results: ParsedCall[] = [];
    const re = new RegExp(FENCE_SOURCE, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        const rawBlock = m[1].trim();
        if (!rawBlock) continue;

        let extracted: ParsedCall[] = [];

        try {
            const parsed: unknown = JSON.parse(rawBlock);
            const items = Array.isArray(parsed) ? parsed : [parsed];
            extracted = items.map(asCall).filter((call): call is ParsedCall => call !== null);
        } catch {
            // fall through to the next strategy
        }

        if (!extracted.length) {
            try {
                const parsed: unknown = JSON.parse('[' + rawBlock.replace(/}\s*{/g, '},{') + ']');
                if (Array.isArray(parsed)) {
                    extracted = parsed.map(asCall).filter((call): call is ParsedCall => call !== null);
                }
            } catch {
                // fall through
            }
        }

        if (!extracted.length) {
            for (const line of rawBlock.split('\n')) {
                if (!line.trim()) continue;
                try {
                    const call = asCall(JSON.parse(line.trim()));
                    if (call) extracted.push(call);
                } catch {
                    // not JSON Lines
                }
            }
        }

        if (!extracted.length) {
            const nameMatch = rawBlock.match(/"name"\s*:\s*"([^"]+)"/);
            extracted.push(nameMatch ? { name: nameMatch[1], input: {} } : { name: 'parsing...', input: {} });
        }

        results.push(...extracted);
    }
    return results;
}

/**
 * Split text at every tool_call fence (closed, or a trailing unterminated one), with running call counts (D37).
 * An empty fence still yields one `parsing...` call, so every fence has at least one.
 */
export function toolFenceSegments(text: string): ToolFenceSegment[] {
    const segments: ToolFenceSegment[] = [];
    const re = new RegExp(FENCE_SOURCE, 'gi');
    let last = 0;
    let first = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) segments.push({ kind: 'text', text: text.slice(last, m.index) });
        const fence = text.slice(m.index, m.index + m[0].length);
        let calls = parseToolCallsFromText(fence);
        if (!calls.length) calls = [{ name: 'parsing...', input: {} }];
        segments.push({ kind: 'tools', first, calls });
        first += calls.length;
        last = m.index + m[0].length;
    }
    if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
    return segments;
}

/** Append '\n```' when the text ends inside an unterminated tool_call fence. */
export function closeOpenFence(text: string): string {
    const re = new RegExp(FENCE_SOURCE, 'gi');
    let open = false;
    let m: RegExpExecArray | null;
    // Only the last match can be unterminated, and then it ends at end-of-string without a closing fence.
    while ((m = re.exec(text)) !== null) open = !m[0].endsWith('```');
    return open ? text + '\n```' : text;
}

/** The tools the prompt advertises (feature-tools-engine.js:7-11); a missing toggle counts as enabled. */
export function enabledTools(settings: {
    toolsEnabled: boolean;
    toolsEnabledTools: Record<string, boolean>;
}): ToolDefinition[] {
    if (!settings.toolsEnabled) return [];
    return TOOL_DEFINITIONS.filter((def) => settings.toolsEnabledTools[def.settingKey] !== false);
}

export interface ToolsSettings {
    toolsEnabled: boolean;
    toolsEnabledTools: Record<string, boolean>;
    toolsSystemPrompt: string;
}

/** `{"key": <schema>,\n    ...}`, or `{}` when there are no properties (feature-tools-engine.js:302-309). */
function formatSchemaProps(properties: Record<string, unknown> | undefined): string {
    if (!properties || Object.keys(properties).length === 0) return '{}';
    return `{${Object.entries(properties)
        .map(([key, prop]) => `"${key}": ${JSON.stringify(prop)}`)
        .join(',\n    ')}}`;
}

/** The `<tool_calls_system>` module block, prefixed with a blank line; '' when no tool is enabled (spec §5.1.2). */
export function buildToolsInstructions(settings: ToolsSettings): string {
    const tools = enabledTools(settings);
    if (!tools.length) return '';

    const toolsList = tools
        .map((t) => `- **${t.name}**: ${t.description} | Params: ${formatSchemaProps(t.schema.properties)}`)
        .join('\n');

    let prompt = settings.toolsSystemPrompt || DEFAULT_TOOLS_PROMPT;
    if (!prompt.includes('{{tools_list}}')) {
        prompt += '\n\nTools available:\n{{tools_list}}';
    }
    if (!prompt.includes('{{tool_call_format}}')) {
        prompt = prompt.replace('Format requirement:', 'Format requirement:\n{{tool_call_format}}');
    }

    const finalPrompt = prompt
        .replace('{{tools_list}}', toolsList)
        .replace('{{tool_call_format}}', TOOL_CALL_FORMAT_BLOCK);

    return '\n\n' + ensureWrapped(finalPrompt, 'tool_calls_system');
}

export interface ToolResultLike {
    name: string;
    status: string;
    /** The string the model is sent; '' when undefined. */
    result?: string;
}

/** The synthetic user turn carrying this round's results (src/api.js:950-954). */
export function formatToolResults(records: ToolResultLike[]): string {
    const resultsText = records
        .map((e) => `<tool_result name="${e.name}" status="${e.status}">\n${e.result ?? ''}\n</tool_result>`)
        .join('\n');
    return `<tool_results>\n${resultsText}\n</tool_results>\n\nCONTINUE your response using these results. Write exactly where you left off.`;
}

/** A result as the model receives it: strings verbatim, anything else as pretty JSON (src/api.js:951). */
export function resultText(result: unknown): string {
    return typeof result === 'string' ? result : (JSON.stringify(result, null, 2) ?? '');
}

/** The tool's display label, or the raw name for an unknown tool. */
export function toolLabel(name: string): string {
    return TOOL_DEFINITIONS.find((def) => def.name === name)?.label ?? name;
}

/**
 * The records still backed by `content` after an edit: the leading records whose call (name and input) is still at
 * the same position. The rest are dropped, so their fences show "Not run" instead of another call's result.
 */
export function keepMatchingRecords<T extends { name: string; input: Record<string, unknown> }>(records: T[], content: string): T[] {
    const calls = toolFenceSegments(content).flatMap((s) => (s.kind === 'tools' ? s.calls : []));
    let n = 0;
    while (n < records.length && n < calls.length && records[n].name === calls[n].name && JSON.stringify(records[n].input) === JSON.stringify(calls[n].input)) n++;
    return n === records.length ? records : records.slice(0, n);
}
