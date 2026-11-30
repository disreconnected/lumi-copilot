// Called once at the end of every send, regenerate and continue (completion sound, D48).
import type { CopilotSettings } from '../../shared/settings';
import type { GenerationKind } from '../controller/types';
import { createSoundPlayer, shouldPlay, type SoundPlayer } from './sounds';

type SoundSettings = Pick<CopilotSettings, 'completionSound' | 'completionSoundVolume' | 'completionSoundOnlyWhenUnfocused'>;

let installed: { settings(): SoundSettings; player: SoundPlayer } | null = null;

/** Wire the sounds to the live settings and to `sounds.get`. Returns the teardown. */
export function installCompletion(options: { settings(): SoundSettings; loadSound(id: string): Promise<string> }): () => void {
    const current = { settings: options.settings, player: createSoundPlayer(options.loadSound) };
    installed = current;
    return () => {
        if (installed === current) installed = null;
    };
}

/** `ok`: the reply finished without an error or a stop. */
export function onGenerationFinished(_kind: GenerationKind, ok: boolean): void {
    if (!installed || !ok) return;
    const { completionSound, completionSoundVolume, completionSoundOnlyWhenUnfocused } = installed.settings();
    if (!completionSound || completionSound === 'none') return;
    const focused = typeof document !== 'undefined' && document.hasFocus();
    if (!shouldPlay({ sound: completionSound, onlyWhenUnfocused: completionSoundOnlyWhenUnfocused, focused, force: false })) return;
    void installed.player.play(completionSound, completionSoundVolume);
}

/** The settings group's Preview: plays the given sound whether or not the page has focus. */
export function previewSound(sound: string, volume: number): void {
    void installed?.player.play(sound, volume);
}

/** An upload was deleted: its cached data URL is stale. */
export function forgetSound(id: string): void {
    installed?.player.forget(id);
}
