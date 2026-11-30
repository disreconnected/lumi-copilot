import type { Session } from '../../shared/types';
import { overrideCount } from '../lib/overrides';
import { toggleSearch, useSearchState } from '../lib/search';
import { useAppState, useController } from './context';
import { Icon } from './icons';
import { SessionDropdown } from './session-dropdown';
import { IconButton } from './ui';

export function Header(props: { onClose(): void; onToggleGhost(): void }) {
    const controller = useController();
    const state = useAppState();
    const search = useSearchState();
    const bucket = state.bucket;
    const session: Session | null = bucket?.sessions.find((s) => s.id === bucket.activeSessionId) ?? null;
    const overrides = overrideCount(session?.overrides, state.settings as unknown as Record<string, unknown>);

    return (
        <div class="lcp-header" data-drag-handle>
            <span class="lcp-logo" aria-hidden="true">
                <Icon name="bot" size={18} />
            </span>
            <SessionDropdown />
            <span class="lcp-spacer" />
            <IconButton icon="search" title="Search this chat" active={search.open} disabled={!state.bucket} onClick={toggleSearch} />
            <IconButton
                icon="ghost"
                title={state.ghost ? 'Ghost mode on (click to turn off)' : 'Ghost mode: see-through and click-through'}
                active={state.ghost}
                onClick={props.onToggleGhost}
            />
            <IconButton
                icon="sliders"
                title={overrides ? `Settings (${overrides} session override${overrides === 1 ? '' : 's'} active)` : 'Settings'}
                active={state.settingsOpen}
                dot={overrides > 0}
                onClick={() => controller.setUi({ settingsOpen: !state.settingsOpen })}
            />
            <IconButton icon="x" title="Close" onClick={props.onClose} />
        </div>
    );
}
