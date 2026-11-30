// The message picker's row preview (phase 5, D44). Port of ST-Copilot src/ui/ui-chat.js `renderPickerMessages`
// (MIT, Copyright (c) 2026 Quaren); the backend cuts the text so full messages never cross the RPC.

/** Longest preview line (characters, the ellipsis included). Port addition. */
export const PICKER_LINE_MAX = 200;

function clip(line: string): { line: string; cut: boolean } {
    return line.length > PICKER_LINE_MAX ? { line: line.slice(0, PICKER_LINE_MAX - 1) + '…', cut: true } : { line, cut: false };
}

/**
 * The first `firstLines` lines, then '…' and the last `lastLines` lines (ui-chat.js renderPickerMessages). Tags are
 * removed and the text trimmed, as the original. With lastLines 0 a cut preview ends in ' …' (a single '…' when the last line shown was clipped
 * itself). Unlike the original, a
 * text with no more than firstLines + lastLines lines is shown whole instead of repeating lines. `truncated`: lines
 * were left out or a line was clipped to PICKER_LINE_MAX.
 */
export function pickerPreview(text: string, firstLines: number, lastLines: number): { preview: string; truncated: boolean } {
    const raw = String(text ?? '').replace(/<[^>]+>/g, '').trim();
    const first = Math.max(1, Math.floor(Number(firstLines)) || 1);
    const last = Math.max(0, Math.floor(Number(lastLines)) || 0);
    const lines = raw.split(/\r?\n/);

    let shown: string[];
    let truncated = false;
    let suffix = '';
    if (lines.length <= first + last) {
        shown = lines;
    } else if (last > 0) {
        shown = [...lines.slice(0, first), '…', ...lines.slice(-last)];
        truncated = true;
    } else {
        shown = lines.slice(0, first);
        truncated = true;
        suffix = ' …';
    }
    const clipped = shown.map((line) => {
        const result = clip(line);
        if (result.cut) truncated = true;
        return result.line;
    });
    const joined = clipped.join('\n');
    return { preview: suffix && joined.endsWith('…') ? joined : joined + suffix, truncated };
}
