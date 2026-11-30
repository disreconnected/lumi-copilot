// One tool call as a collapsible card: icon (spinner while running), label, status, and Input / Result when opened.
import { useState } from 'preact/hooks';
import { TOOL_DEFINITIONS } from '../../shared/prompts';
import { toolLabel } from '../../shared/tools';
import { TOOL_STATUS_LABELS, type BodyPart } from '../lib/tool-cards';
import { Icon, type IconName } from './icons';

/** The definitions carry FontAwesome names; the window draws its own SVG set. */
const TOOL_ICONS: Record<string, IconName> = {
    search_chat: 'message',
    search_lorebook: 'search',
    get_lorebooks: 'book',
    ask_user: 'circleHelp',
    get_char_info: 'user',
    get_chat_stats: 'barChart',
    get_recent_messages: 'list',
};

export type ToolCardPart = Extract<BodyPart, { kind: 'card' }>;

export function ToolCard({ part }: { part: ToolCardPart }) {
    // The parent keys the card by its position, so this survives running -> done and every re-render.
    const [open, setOpen] = useState(false);
    const definition = TOOL_DEFINITIONS.find((def) => def.name === part.name);
    const icon = (definition && TOOL_ICONS[definition.id]) || 'wrench';
    const running = part.status === 'running';
    return (
        <div class={`lcp-tc lcp-tc-${part.status}${open ? ' lcp-open' : ''}`} data-tool={part.name}>
            <button type="button" class="lcp-tc-head" aria-expanded={open} onClick={() => setOpen(!open)}>
                {running ? <span class="lcp-spinner" aria-hidden="true" /> : <Icon name={icon} size={14} />}
                <span class="lcp-tc-name">{toolLabel(part.name)}</span>
                <span class="lcp-tc-status">{TOOL_STATUS_LABELS[part.status]}</span>
                <span class="lcp-tc-chev"><Icon name="chevronRight" size={13} /></span>
            </button>
            {open && (
                <div class="lcp-tc-body">
                    <div class="lcp-tc-label">Input</div>
                    <pre class="lcp-pre lcp-tc-pre">{JSON.stringify(part.input, null, 2)}</pre>
                    {part.result !== undefined && (
                        <>
                            <div class="lcp-tc-label">Result</div>
                            <pre class={`lcp-pre lcp-tc-pre${part.status === 'error' ? ' lcp-tc-errpre' : ''}`}>{part.result}</pre>
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
