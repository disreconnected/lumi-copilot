import { DEFAULT_SYSTEM_PROMPT } from '../../../shared/prompts';
import { deepEqual, effectiveValue, hasOverride, overrideCount } from '../../lib/overrides';
import { useAppState, useController } from '../context';
import { IconButton } from '../ui';
import { FieldControl, OVERRIDE_FIELDS } from './fields';

export function SessionTab() {
    const controller = useController();
    const { settings, connections } = useAppState();
    const session = controller.env.activeSession();
    const globals = settings as unknown as Record<string, unknown>;
    const overrides = session?.overrides;
    const count = overrideCount(overrides, globals);

    if (!session) return <div class="lcp-settings-body"><p class="lcp-muted">Open a chat to change this session's settings.</p></div>;

    return (
        <div class="lcp-settings-body">
            <div class="lcp-session-summary">
                <div>
                    <strong>{session.name}</strong>
                    <span class="lcp-muted">
                        {count > 0 ? `${count} session override${count === 1 ? '' : 's'} active` : 'Using the global settings'}
                    </span>
                </div>
                <button type="button" class="lcp-btn" disabled={count === 0 && !Object.keys(overrides ?? {}).length} onClick={() => void controller.clearOverrides()}>
                    Reset all
                </button>
            </div>
            <p class="lcp-muted lcp-note">Changes here apply to this session only. A value equal to the global one is not stored as an override.</p>
            <div class="lcp-section-body lcp-flat">
                {OVERRIDE_FIELDS.map((def) => {
                    const key = def.key as string;
                    const overridden = hasOverride(overrides, key) && !deepEqual(overrides![key], globals[key]);
                    const value = effectiveValue<unknown>(globals, overrides, key);
                    return (
                        <div class={`lcp-override${overridden ? ' lcp-overridden' : ''}`} key={key}>
                            <FieldControl
                                def={def}
                                value={key === 'systemPrompt' && !value ? DEFAULT_SYSTEM_PROMPT : value}
                                connections={connections}
                                onChange={(next) => void controller.setOverride(key, next)}
                                right={
                                    overridden ? (
                                        <span class="lcp-override-tag">
                                            <span class="lcp-badge lcp-badge-accent">overridden</span>
                                            <IconButton icon="rotateCcw" size={13} class="lcp-small" title="Back to the global value" onClick={() => void controller.clearOverride(key)} />
                                        </span>
                                    ) : null
                                }
                            />
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
