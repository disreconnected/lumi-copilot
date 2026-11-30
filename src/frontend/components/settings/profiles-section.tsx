import { snapshotProfile } from '../../../shared/settings';
import { isProfileDirty } from '../../lib/overrides';
import { useAppState, useController } from '../context';
import { Icon } from '../icons';
import { Section, SelectField } from '../ui';

function dirty(state: ReturnType<typeof useAppState>): boolean {
    const { settings } = state;
    try {
        return isProfileDirty(settings.profiles[settings.activeProfile], snapshotProfile(settings));
    } catch {
        return false;
    }
}

export function ProfilesSection() {
    const controller = useController();
    const state = useAppState();
    const { settings, chat, chatId } = state;
    const names = Object.keys(settings.profiles);
    const active = settings.activeProfile;
    const hasActive = !!active && !!settings.profiles[active];
    const isDirty = hasActive && dirty(state);
    const charKey = controller.bindingKey('char');
    const chatKey = controller.bindingKey('chat');

    const binding = (key: string | null, scope: 'char' | 'chat', label: string) => {
        const bound = key ? settings.profileBindings[key] : undefined;
        return (
            <div class="lcp-binding">
                <span class="lcp-binding-text">
                    <strong>{label}</strong>
                    <span class="lcp-muted">{!key ? 'Not available' : bound ? `Uses "${bound}"` : 'No profile bound'}</span>
                </span>
                {key && bound ? (
                    <button type="button" class="lcp-btn" onClick={() => controller.unbindProfile(scope)}>Unbind</button>
                ) : (
                    <button type="button" class="lcp-btn" disabled={!key || !hasActive} onClick={() => controller.bindProfile(scope)}>
                        Bind "{hasActive ? active : '...'}"
                    </button>
                )}
            </div>
        );
    };

    return (
        <Section title="Profiles">
            <p class="lcp-muted lcp-note">A profile stores the generation, context and prompt settings. Bind one to a character or chat to load it automatically.</p>
            <div class="lcp-profile-row">
                <div class="lcp-profile-select">
                    <SelectField
                        value={hasActive ? active : ''}
                        options={[{ value: '', label: names.length ? 'No profile loaded' : 'No profiles yet' }, ...names.map((name) => ({ value: name, label: name }))]}
                        onChange={(name) => name && controller.selectProfile(name)}
                    />
                    {isDirty && <span class="lcp-dirty" title="Settings differ from the saved profile" />}
                </div>
            </div>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn lcp-primary" onClick={() => controller.saveActiveProfile()} disabled={!hasActive && names.length > 0} title="Save the current settings into this profile">
                    <Icon name="save" size={14} /> Save
                </button>
                <button type="button" class="lcp-btn" onClick={() => void controller.newProfile()}>
                    <Icon name="plus" size={14} /> New
                </button>
                <button type="button" class="lcp-btn" disabled={!hasActive} onClick={() => void controller.renameProfile()}>Rename</button>
                <button type="button" class="lcp-btn" disabled={!hasActive} onClick={() => controller.duplicateProfile()}>Duplicate</button>
                <button type="button" class="lcp-btn lcp-danger" disabled={!hasActive || names.length <= 1} onClick={() => void controller.deleteProfile()}>Delete</button>
            </div>
            {binding(charKey, 'char', chat?.characterName ? `Character: ${chat.characterName}` : 'This character')}
            {binding(chatKey, 'chat', chatId ? `This chat${chat?.chatName ? `: ${chat.chatName}` : ''}` : 'This chat')}
        </Section>
    );
}
