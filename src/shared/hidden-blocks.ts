// Author-side blocks that roleplay presets make the model write into every message (hidden truths, scene plans,
// plotlines, …). Lumiverse shows them as collapsed spoiler cards, but the text is in the message, so Copilot removes
// them before it reads the roleplay: it answers from the story the user has seen, not from the plans behind it.

/** The tags removed by default (the DEM preset family's planning and secret modules). */
export const DEFAULT_HIDDEN_BLOCK_TAGS =
    'truths, hidden_truths, scene_plan, scene_reasoning, plotlines, meanwhile, undercurrents, momentum, momentum_engine, ' +
    'scratchpad, phi_scratchpad, cyoa, threads, story_threads, psych, psychological_states, diary, diaries, conflict, ooc';

/** Tag names from a comma, space or newline separated list; anything that is not a tag name is dropped. */
export function parseBlockTags(list: string): string[] {
    const seen = new Set<string>();
    for (const part of String(list ?? '').split(/[\s,]+/)) {
        const tag = part.trim().replace(/^<\/?|>$/g, '').toLowerCase();
        if (/^[a-z][\w-]*$/.test(tag)) seen.add(tag);
    }
    return [...seen];
}

function escapeRegex(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Remove every `<tag …>…</tag>` block of the given tags (case-insensitive). A block that is never closed runs to the
 * next line that opens another block (other than its own <summary>/<details>), or to the end of the text.
 */
export function stripHiddenBlocks(text: string, tags: readonly string[]): string {
    if (!text || !tags.length) return text;
    const names = tags.map(escapeRegex).join('|');
    const closed = new RegExp(`<(${names})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
    const open = new RegExp(`<(?:${names})\\b[^>]*>[\\s\\S]*?(?=^[ \\t]*<(?!\\/|summary\\b|details\\b)|(?![\\s\\S]))`, 'gim');
    const stripped = text.replace(closed, '').replace(open, '');
    if (stripped === text) return text;
    return stripped.replace(/\n{3,}/g, '\n\n').trim();
}
