// Global settings: local-first updates, debounced saves, profiles and their bindings.
import {
    OVERRIDE_KEYS,
    applyProfile,
    pruneOverrides,
    snapshotProfile,
    type ConfigProfile,
    type CopilotSettings,
} from '../../shared/settings';
import { errorMessage } from '../../shared/rpc';
import { deepEqual } from '../lib/overrides';
import type { DialogRequest, DialogResult, Env } from './types';

const SAVE_DELAY_MS = 500;

export function createSettingsActions(env: Env, ask: (request: DialogRequest) => Promise<DialogResult | null>) {
    const { store, api } = env;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = 0;
    let lastSentJson = '';

    const settings = () => store.get().settings;

    async function save(): Promise<void> {
        saveTimer = null;
        const payload = settings();
        lastSentJson = JSON.stringify(payload);
        inFlight += 1;
        try {
            await api.call('settings.set', { settings: payload });
        } catch (error) {
            env.toast(`Could not save settings: ${errorMessage(error)}`);
        } finally {
            inFlight -= 1;
        }
    }

    function scheduleSave(): void {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => void save(), SAVE_DELAY_MS);
    }

    /** Write pending changes now (before the window closes or the page unloads). */
    async function flushSettings(): Promise<void> {
        if (saveTimer) {
            clearTimeout(saveTimer);
            await save();
        }
    }

    /** Remove session overrides that now equal the global value (a global change can make them redundant). */
    async function pruneStaleOverrides(): Promise<void> {
        const target = env.target();
        const session = env.activeSession();
        if (!target || !session || !Object.keys(session.overrides ?? {}).length) return;
        try {
            const kept = pruneOverrides(settings(), session.overrides);
            for (const key of Object.keys(session.overrides)) {
                if (key in kept) continue;
                const bucket = await api.call('session.setOverride', { ...target, key, value: null });
                env.applyBucket(target.chatId, bucket);
            }
        } catch {
            /* a leftover redundant override is harmless */
        }
    }

    function commit(next: CopilotSettings): void {
        store.set({ settings: next });
        scheduleSave();
    }

    function updateSettings(patch: Partial<CopilotSettings>): void {
        commit({ ...settings(), ...patch });
        if (Object.keys(patch).some((key) => (OVERRIDE_KEYS as readonly string[]).includes(key))) void pruneStaleOverrides();
    }

    /** A `settings.changed` broadcast: ignore our own echo and anything arriving while we have unsaved edits. */
    function applyRemoteSettings(remote: CopilotSettings): void {
        if (saveTimer || inFlight > 0) return;
        if (JSON.stringify(remote) === lastSentJson || deepEqual(remote, settings())) return;
        // What the backend holds now; otherwise a later change back to our last sent value would be taken for our echo.
        lastSentJson = JSON.stringify(remote);
        store.set({ settings: remote });
    }

    function setLoadedSettings(loaded: CopilotSettings): void {
        lastSentJson = JSON.stringify(loaded);
        store.set({ settings: loaded });
    }

    // ---- profiles -------------------------------------------------------------------------------------------

    const profileNames = () => Object.keys(settings().profiles);

    function uniqueName(base: string): string {
        const names = new Set(profileNames());
        if (!names.has(base)) return base;
        let n = 2;
        while (names.has(`${base} ${n}`)) n += 1;
        return `${base} ${n}`;
    }

    function withProfile(name: string, profile: ConfigProfile): CopilotSettings {
        return { ...settings(), profiles: { ...settings().profiles, [name]: profile }, activeProfile: name };
    }

    function selectProfile(name: string): void {
        const profile = settings().profiles[name];
        if (!profile) return;
        commit({ ...applyProfile(settings(), profile), activeProfile: name });
        void pruneStaleOverrides();
    }

    async function newProfile(): Promise<void> {
        const result = await ask({
            title: 'New profile',
            label: 'Name',
            initial: uniqueName(`Profile ${profileNames().length + 1}`),
            okLabel: 'Create',
        });
        const name = result?.value.trim();
        if (!name) return;
        if (settings().profiles[name]) return env.toast(`A profile named "${name}" already exists`);
        commit(withProfile(name, snapshotProfile(settings())));
    }

    function saveActiveProfile(): void {
        const name = settings().activeProfile;
        if (!name || !settings().profiles[name]) {
            void newProfile();
            return;
        }
        commit(withProfile(name, snapshotProfile(settings())));
        env.toast(`Profile "${name}" saved`);
    }

    async function renameProfile(): Promise<void> {
        const old = settings().activeProfile;
        if (!old || !settings().profiles[old]) return;
        const result = await ask({ title: 'Rename profile', label: 'Name', initial: old, okLabel: 'Rename' });
        const name = result?.value.trim();
        if (!name || name === old) return;
        if (settings().profiles[name]) return env.toast(`A profile named "${name}" already exists`);
        const profiles: Record<string, ConfigProfile> = {};
        for (const [key, value] of Object.entries(settings().profiles)) profiles[key === old ? name : key] = value;
        const profileBindings = Object.fromEntries(
            Object.entries(settings().profileBindings).map(([key, value]) => [key, value === old ? name : value]),
        );
        commit({ ...settings(), profiles, profileBindings, activeProfile: name });
    }

    function duplicateProfile(): void {
        const old = settings().activeProfile;
        const profile = settings().profiles[old];
        if (!profile) return;
        commit(withProfile(uniqueName(`${old} copy`), structuredClone(profile)));
    }

    async function deleteProfile(): Promise<void> {
        const name = settings().activeProfile;
        if (!name || profileNames().length <= 1) return env.toast('The last profile cannot be deleted');
        const ok = await env.confirm({
            title: 'Delete profile',
            message: `Delete profile "${name}" and its bindings?`,
            confirmLabel: 'Delete',
            danger: true,
        });
        if (!ok) return;
        const profiles = { ...settings().profiles };
        delete profiles[name];
        const profileBindings = Object.fromEntries(Object.entries(settings().profileBindings).filter(([, value]) => value !== name));
        const next = Object.keys(profiles)[0];
        commit({ ...applyProfile({ ...settings(), profiles, profileBindings }, profiles[next]), profiles, profileBindings, activeProfile: next });
    }

    function bindingKey(scope: 'char' | 'chat'): string | null {
        const { chatId, chat } = store.get();
        if (scope === 'chat') return chatId ? `chat_${chatId}` : null;
        return chat?.characterId ? `char_${chat.characterId}` : null;
    }

    function bindProfile(scope: 'char' | 'chat'): void {
        const key = bindingKey(scope);
        const name = settings().activeProfile;
        if (!key || !name) return;
        updateSettings({ profileBindings: { ...settings().profileBindings, [key]: name } });
    }

    function unbindProfile(scope: 'char' | 'chat'): void {
        const key = bindingKey(scope);
        if (!key || !(key in settings().profileBindings)) return;
        const profileBindings = { ...settings().profileBindings };
        delete profileBindings[key];
        updateSettings({ profileBindings });
    }

    /** Profile name bound to this chat (first) or its character, if it still exists. */
    function boundProfileName(chatId: string, characterId: string | null): string | null {
        const { profileBindings, profiles } = settings();
        const name = profileBindings[`chat_${chatId}`] ?? (characterId ? profileBindings[`char_${characterId}`] : undefined);
        return name && profiles[name] ? name : null;
    }

    return {
        updateSettings,
        flushSettings,
        applyRemoteSettings,
        setLoadedSettings,
        selectProfile,
        saveActiveProfile,
        newProfile,
        renameProfile,
        duplicateProfile,
        deleteProfile,
        bindProfile,
        unbindProfile,
        bindingKey,
        boundProfileName,
    };
}
