import { contextDepthTarget, hasOverride } from '../lib/overrides';
import { openCharacterManager } from './character-manager';
import { useAppState, useController } from './context';
import { openInspector } from './inspector';
import { openLorebookManager } from './lorebook-manager';
import { openMemoryManager } from './memory-manager';
import { openMessagePicker } from './message-picker';
import { IconButton, NumberField, Slider } from './ui';

export function Toolbar() {
    const controller = useController();
    const state = useAppState();
    const { settings, chat, busy } = state;
    const session = controller.env.activeSession();
    const globals = settings as unknown as Record<string, unknown>;
    const depth = contextDepthTarget(globals, session?.overrides);
    const max = Math.max(1, chat?.messageCount ?? 0, depth.value);
    const lastAssistant = [...(session?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    const canRegenerate = !busy && !!session && (session.messages.length > 0);
    const canContinue = !busy && !!lastAssistant && session!.messages[session!.messages.length - 1] === lastAssistant;

    // Hand-picked messages replace the depth (D44); the slider stays visible but cannot be used.
    const picked = session?.pickedMessageIds?.length ?? 0;

    const setDepth = (value: number) => {
        if (hasOverride(session?.overrides, 'contextDepth')) void controller.setOverride('contextDepth', value);
        else controller.updateSettings({ contextDepth: value });
    };

    return (
        <div class="lcp-toolbar">
            <fieldset class={`lcp-ctx${depth.overridden ? ' lcp-overridden' : ''}${picked ? ' lcp-picked' : ''}`} disabled={picked > 0}>
                <span
                    class="lcp-ctx-label"
                    title={
                        picked
                            ? 'Hand-picked messages are sent instead of the depth. Open the picker to change them.'
                            : depth.overridden
                              ? 'Roleplay messages in context: overridden for this session'
                              : 'Roleplay messages sent as context (0 = none)'
                    }
                >
                    {picked ? `Picked: ${picked}` : 'CTX'}
                </span>
                <Slider value={Math.min(depth.value, max)} min={0} max={max} onCommit={setDepth} class="lcp-ctx-slider" />
                <NumberField value={depth.value} min={0} max={9999} onCommit={setDepth} class="lcp-ctx-number" />
                {depth.overridden && (
                    <IconButton icon="rotateCcw" size={13} title="Use the global depth again" class="lcp-small" onClick={() => void controller.clearOverride('contextDepth')} />
                )}
            </fieldset>
            <span class="lcp-spacer" />
            <IconButton
                icon="zap"
                title={settings.quickPromptsVisible ? 'Hide quick prompts' : 'Show quick prompts'}
                active={settings.quickPromptsVisible}
                onClick={() => controller.updateSettings({ quickPromptsVisible: !settings.quickPromptsVisible })}
            />
            <span class="lcp-pick">
                <IconButton
                    icon="list"
                    title={picked ? `${picked} picked message${picked === 1 ? '' : 's'}: choose which roleplay messages Copilot sees` : 'Pick the roleplay messages Copilot sees'}
                    active={picked > 0}
                    disabled={!session}
                    onClick={() => openMessagePicker(controller)}
                />
                {picked > 0 && <span class="lcp-pick-count">{picked}</span>}
            </span>
            <IconButton icon="book" title="Lorebooks" disabled={!session} onClick={() => openLorebookManager(controller)} />
            <IconButton icon="user" title="Characters" disabled={!session} onClick={() => openCharacterManager(controller)} />
            <IconButton icon="database" title="Memory" dot={state.memories.length > 0} disabled={!session} onClick={() => openMemoryManager(controller)} />
            <IconButton icon="eye" title="Inspect what will be sent" disabled={!session} onClick={() => openInspector(controller)} />
            <IconButton icon="regen" title="Regenerate the last reply" disabled={!canRegenerate} onClick={() => void controller.regenerate()} />
            <IconButton icon="forward" title="Continue the last reply" disabled={!canContinue} onClick={() => void controller.continueReply()} />
        </div>
    );
}
