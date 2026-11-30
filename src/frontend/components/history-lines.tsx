// Proposal outcomes recorded under a reply: a one-line summary and a collapsible list (spec §3.5.5).
import { historyLineText, historySummary, historyTone, type HistoryTone } from '../lib/lorebook';

const GLYPHS: Record<HistoryTone, string> = { accepted: '✓', rejected: '✕', other: '·' };
const WORDS: Record<HistoryTone, string> = { accepted: 'Applied', rejected: 'Rejected', other: 'Dismissed' };

export function HistoryLines({ lines }: { lines: readonly string[] }) {
    if (!lines.length) return null;
    return (
        <details class="lcp-history">
            <summary>
                <span class="lcp-history-label">{historySummary(lines)}</span>
            </summary>
            <ul class="lcp-history-list">
                {lines.map((line, index) => {
                    const tone = historyTone(line);
                    return (
                        <li class={`lcp-history-${tone}`} key={index}>
                            <span class="lcp-history-glyph" role="img" aria-label={WORDS[tone]}>{GLYPHS[tone]}</span>
                            <span>{historyLineText(line)}</span>
                        </li>
                    );
                })}
            </ul>
        </details>
    );
}
