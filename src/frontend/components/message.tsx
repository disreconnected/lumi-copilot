import { memo } from '../lib/memo';
import { useEffect, useRef, useState } from 'preact/hooks';
import { parseCharChangesFromText, parseCharCreationFromText, stripCharChangesBlock, stripCharCreationBlock } from '../../shared/char-changes';
import { parseChatChangesFromText, stripChatChangesBlock } from '../../shared/chat-changes';
import { parseLBChangesFromText, stripLBChangesBlock } from '../../shared/lb-changes';
import type { CopilotMessage } from '../../shared/types';
import type { StreamState } from '../controller/types';
import { copyText } from '../lib/files';
import { openLinkFromClick, renderMarkdown } from '../lib/markdown';
import { inlineReasoningRange, splitReasoning } from '../lib/reasoning';
import { useController } from './context';
import { CharacterProposals } from './char-proposal-card';
import { CharCreationCard } from './char-creation-card';
import { ChatEditCard } from './chat-proposal-card';
import { creationKey } from '../lib/character';
import { bodyParts, displayContent, roundLabel, shownToolCalls, visibleRecords } from '../lib/tool-cards';
import { AskBox } from './ask-box';
import { AttachmentBadges } from './attachments';
import { HistoryLines } from './history-lines';
import { Icon } from './icons';
import { ProposalCard } from './proposal-card';
import { ToolCard } from './tool-card';
import { IconButton } from './ui';

interface Props {
    msg: CopilotMessage;
    /** Live text while this message is being generated, otherwise null. */
    live: StreamState | null;
    /** Last assistant message: always shows the swipe bar (› generates a new swipe). */
    isLastAssistant: boolean;
    busy: boolean;
}

const formatTime = (timestamp: number) =>
    new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function Markdown({ text }: { text: string }) {
    // eslint-disable-next-line react/no-danger
    return <div class="lcp-md" onClick={openLinkFromClick} dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

function MessageView({ msg, live, isLastAssistant, busy }: Props) {
    const controller = useController();
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState('');
    const [copied, setCopied] = useState(false);
    const area = useRef<HTMLTextAreaElement>(null);

    const isUser = msg.role === 'user';
    const streaming = !!live;
    const rawContent = live ? live.content : msg.content;
    const rawReasoning = live ? live.reasoning : msg.reasoning;
    const parts = splitReasoning(rawContent, rawReasoning);
    const swipeTotal = msg.swipes?.length ?? 1;
    const swipeIndex = msg.swipeIndex ?? 0;
    const showSwipes = !isUser && (swipeTotal > 1 || isLastAssistant);
    // A finished reply with proposal blocks: the text without them, and a card per kind, in the original's order
    // (lorebook, character edits, character creation, chat edits). Each card strips only its own block.
    const settled = !isUser && !streaming && !msg.pending && !msg.error && !editing;
    // Memory blocks are the model's bookkeeping: never shown, and an unfinished one is hidden while it streams.
    const content = isUser ? parts.content : displayContent(parts.content, streaming);
    const proposal = settled ? parseLBChangesFromText(content) : null;
    const charChanges = settled ? parseCharChangesFromText(content) : null;
    const creation = settled ? parseCharCreationFromText(content) : null;
    const chatChanges = settled ? parseChatChangesFromText(content) : null;
    const hasCards = !!(proposal || charChanges || creation || chatChanges);
    let shownText = content;
    if (proposal) shownText = stripLBChangesBlock(shownText);
    if (charChanges) shownText = stripCharChangesBlock(shownText);
    if (creation) shownText = stripCharCreationBlock(shownText);
    if (chatChanges) shownText = stripChatChangesBlock(shownText);
    const cardSwipe = msg.swipes?.length ? swipeIndex : undefined;
    // Text and tool cards in order; a card's record sits at its fence position in the shown swipe (or the live list).
    const body = isUser || editing ? [] : bodyParts(shownText, visibleRecords(rawContent, live ? live.toolCalls : shownToolCalls(msg), inlineReasoningRange(rawContent, rawReasoning)), streaming, `${swipeIndex}:`);
    const historyLines = (msg.swipes?.length ? msg.swipes[swipeIndex]?.historyLines : msg.historyLines) ?? [];

    useEffect(() => {
        const el = area.current;
        if (!editing || !el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
    }, [editing, draft]);

    const startEdit = () => {
        setDraft(msg.content);
        setEditing(true);
        setTimeout(() => area.current?.focus(), 0);
    };
    const save = async (regenerate: boolean) => {
        const text = draft.trim();
        if (!text) return;
        setEditing(false);
        if (regenerate) await controller.saveAndRegenerate(msg, text);
        else if (text !== msg.content) await controller.editMessage(msg.id, text);
    };
    const copy = async () => {
        if (await copyText(msg.content)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
        }
    };

    return (
        <div class={`lcp-msg ${isUser ? 'lcp-user' : 'lcp-assistant'}${msg.starred ? ' lcp-starred' : ''}${streaming ? ' lcp-streaming' : ''}`} data-id={msg.id}>
            <div class="lcp-bubble">
                {!isUser && parts.reasoning && (
                    <details class="lcp-reasoning">
                        <summary>{streaming && !parts.content ? 'Thinking...' : 'Reasoning'}</summary>
                        <Markdown text={parts.reasoning} />
                    </details>
                )}
                {editing ? (
                    <div class="lcp-edit">
                        <textarea
                            ref={area}
                            class="lcp-input lcp-textarea"
                            value={draft}
                            onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
                            onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
                        />
                        <div class="lcp-edit-actions">
                            <button type="button" class="lcp-btn lcp-primary" onClick={() => void save(false)}>Save</button>
                            {isUser && (
                                <button type="button" class="lcp-btn" onClick={() => void save(true)} disabled={busy}>
                                    Save &amp; regenerate
                                </button>
                            )}
                            <button type="button" class="lcp-btn lcp-ghostbtn" onClick={() => setEditing(false)}>Cancel</button>
                        </div>
                    </div>
                ) : isUser ? (
                    <>
                        {msg.attachments?.length ? <AttachmentBadges items={msg.attachments} /> : null}
                        {msg.content && <div class="lcp-text">{msg.content}</div>}
                    </>
                ) : body.length ? (
                    body.map((part) => (part.kind === 'text' ? <Markdown key={part.key} text={part.text} /> : <ToolCard key={part.key} part={part} />))
                ) : hasCards ? null : streaming ? (
                    <div class="lcp-typing" aria-label="Generating"><span /><span /><span /></div>
                ) : !parts.reasoning && !msg.error ? (
                    <div class="lcp-muted">(empty reply)</div>
                ) : null}
                {proposal && <ProposalCard key={`${msg.id}:${swipeIndex}`} msgId={msg.id} swipeIndex={cardSwipe} changes={proposal} />}
                {charChanges && <CharacterProposals key={`${msg.id}:${swipeIndex}:char`} msgId={msg.id} swipeIndex={cardSwipe} changes={charChanges} />}
                {creation && <CharCreationCard key={`${msg.id}:${swipeIndex}:${creationKey(creation)}`} msgId={msg.id} swipeIndex={cardSwipe} data={creation} />}
                {chatChanges && <ChatEditCard key={`${msg.id}:${swipeIndex}:chat`} msgId={msg.id} swipeIndex={cardSwipe} changes={chatChanges} />}
                {live?.round && (
                    <div class="lcp-round" role="status">
                        <span class="lcp-spinner" aria-hidden="true" />
                        {roundLabel(live.round.round, live.round.maxRounds)}
                    </div>
                )}
                {streaming && parts.content && <span class="lcp-cursor" aria-hidden="true" />}
                {msg.error && !streaming && <div class="lcp-msg-error">{msg.error}</div>}
            </div>
            {live?.ask && <AskBox key={live.ask.askId} ask={live.ask} onSubmit={(askId, answer) => void controller.answerAsk(askId, answer)} />}
            {!isUser && !streaming && historyLines.length > 0 && <HistoryLines lines={historyLines} />}
            {!streaming && !editing && (
                <div class="lcp-msg-foot">
                    <span class="lcp-time">{formatTime(msg.timestamp)}</span>
                    {msg.usage && msg.usage.output > 0 && (
                        <span class="lcp-time">{msg.usage.estimated ? '~' : ''}{msg.usage.output} tokens</span>
                    )}
                    {showSwipes && (
                        <span class="lcp-swipes">
                            <button type="button" class="lcp-iconbtn lcp-small" title="Previous reply" disabled={busy || swipeIndex <= 0} onClick={() => void controller.stepSwipe(msg, -1)}>
                                <Icon name="chevronLeft" size={14} />
                            </button>
                            <span>{swipeIndex + 1}/{swipeTotal}</span>
                            <button
                                type="button"
                                class="lcp-iconbtn lcp-small"
                                title={swipeIndex + 1 >= swipeTotal ? 'Generate another reply' : 'Next reply'}
                                disabled={busy || (swipeIndex + 1 >= swipeTotal && !isLastAssistant)}
                                onClick={() => void controller.stepSwipe(msg, 1)}
                            >
                                <Icon name="chevronRight" size={14} />
                            </button>
                        </span>
                    )}
                    <span class="lcp-spacer" />
                    <span class="lcp-actions">
                        <IconButton icon={copied ? 'check' : 'copy'} size={14} title="Copy" class="lcp-small" onClick={() => void copy()} />
                        <IconButton icon="pencil" size={14} title="Edit" class="lcp-small" disabled={busy} onClick={startEdit} />
                        <IconButton icon="regen" size={14} title="Regenerate" class="lcp-small" disabled={busy} onClick={() => void controller.regenerateFrom(msg)} />
                        <IconButton icon={msg.starred ? 'starFill' : 'star'} size={14} title={msg.starred ? 'Remove star' : 'Star'} class={`lcp-small${msg.starred ? ' lcp-starred-btn' : ''}`} onClick={() => void controller.toggleStar(msg)} />
                        <IconButton icon="trash" size={14} title="Delete" class="lcp-small" danger disabled={busy} onClick={() => void controller.deleteMessage(msg)} />
                    </span>
                </div>
            )}
        </div>
    );
}

export const Message = memo(MessageView);
