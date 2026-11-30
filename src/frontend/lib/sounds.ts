// Completion sounds (D48): the original's synthesized presets, and uploaded sounds played from their data URL.
import { SOUND_PRESET_KEYS } from '../../shared/settings';

const PRESET_LABELS: Record<(typeof SOUND_PRESET_KEYS)[number], string> = {
    chime: 'Chime',
    bell: 'Bell',
    soft: 'Soft Ping',
    digital: 'Digital Blip',
    pop: 'Pop',
};

/** The settings' preset keys with the original's labels, after 'None'. */
export const SOUND_PRESETS: ReadonlyArray<{ key: string; label: string }> = [
    { key: 'none', label: 'None' },
    ...SOUND_PRESET_KEYS.map((key) => ({ key, label: PRESET_LABELS[key] })),
];

const CUSTOM_PREFIX = 'custom_';

export const isCustomSound = (value: string): boolean => value.startsWith(CUSTOM_PREFIX) && value.length > CUSTOM_PREFIX.length;
export const customSoundId = (value: string): string => value.slice(CUSTOM_PREFIX.length);
export const customSoundValue = (id: string): string => CUSTOM_PREFIX + id;
export const isPresetSound = (value: string): boolean => value !== 'none' && SOUND_PRESETS.some((preset) => preset.key === value);

/** Whether the sound should play: never for 'none', and with "only when unfocused" not while the page has focus. */
export function shouldPlay(options: { sound: string; onlyWhenUnfocused: boolean; focused: boolean; force: boolean }): boolean {
    if (!options.sound || options.sound === 'none') return false;
    return options.force || !(options.onlyWhenUnfocused && options.focused);
}

let sharedContext: AudioContext | null = null;

/** The one AudioContext, created on first use (browsers cap how many may exist, and a fresh one starts suspended). */
function audioContext(): AudioContext | null {
    if (sharedContext && sharedContext.state !== 'closed') return sharedContext;
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return null;
    sharedContext = new Context();
    return sharedContext;
}

/**
 * Create and resume the shared context. Browsers only let audio start from a user gesture, so this runs on the first
 * pointer press inside the Copilot window; a reply finishing later can then play without one.
 */
export function primeAudio(): void {
    try {
        const ctx = audioContext();
        if (ctx?.state === 'suspended') void ctx.resume().catch(() => {});
    } catch {
        /* no audio on this device */
    }
}

/** Port of `_synthSound`. */
export function synthSound(type: string, volume: number): void {
    try {
        const ctx = audioContext();
        if (!ctx) return;
        if (ctx.state === 'suspended') ctx.resume().then(() => playPreset(ctx, type, volume), () => {});
        else playPreset(ctx, type, volume);
    } catch {
        /* no audio on this device: the sound is a courtesy */
    }
}

function playPreset(ctx: AudioContext, type: string, volume: number): void {
    try {
        const master = ctx.createGain();
        master.gain.value = Math.max(0, Math.min(1, volume / 100));
        master.connect(ctx.destination);
        const now = ctx.currentTime;

        // One oscillator through its own gain node into the master gain.
        const tone = (wave: OscillatorType, freq: number, start: number, length: number, shape: (gain: AudioParam, at: number) => void) => {
            const osc = ctx.createOscillator();
            osc.type = wave;
            osc.frequency.value = freq;
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(master);
            shape(gain.gain, now + start);
            osc.start(now + start);
            osc.stop(now + start + length);
            return osc;
        };

        if (type === 'chime') {
            [523.25, 659.25, 783.99].forEach((freq, i) =>
                tone('sine', freq, i * 0.12, 0.5, (gain, at) => {
                    gain.setValueAtTime(0, at);
                    gain.linearRampToValueAtTime(0.18, at + 0.02);
                    gain.exponentialRampToValueAtTime(0.001, at + 0.5);
                }),
            );
        } else if (type === 'bell') {
            tone('sine', 880, 0, 1.2, (gain, at) => {
                gain.setValueAtTime(0.25, at);
                gain.exponentialRampToValueAtTime(0.001, at + 1.2);
            });
        } else if (type === 'soft') {
            tone('sine', 660, 0, 0.4, (gain, at) => {
                gain.setValueAtTime(0, at);
                gain.linearRampToValueAtTime(0.15, at + 0.05);
                gain.exponentialRampToValueAtTime(0.001, at + 0.4);
            });
        } else if (type === 'digital') {
            [440, 880].forEach((freq, i) =>
                tone('square', freq, i * 0.07, 0.12, (gain, at) => {
                    gain.setValueAtTime(0.08, at);
                    gain.exponentialRampToValueAtTime(0.001, at + 0.12);
                }),
            );
        } else if (type === 'pop') {
            const osc = tone('sine', 600, 0, 0.15, (gain, at) => {
                gain.setValueAtTime(0.22, at);
                gain.exponentialRampToValueAtTime(0.001, at + 0.15);
            });
            osc.frequency.setValueAtTime(600, now);
            osc.frequency.exponentialRampToValueAtTime(200, now + 0.1);
        }
        setTimeout(() => master.disconnect(), 2000);
    } catch {
        /* no audio on this device: the sound is a courtesy */
    }
}

function playDataUrl(dataUrl: string, volume: number): void {
    try {
        const audio = new Audio(dataUrl);
        audio.volume = Math.max(0, Math.min(1, volume / 100));
        void audio.play().catch(() => {});
    } catch {
        /* blocked or undecodable: stay silent */
    }
}

export interface SoundPlayer {
    /** Plays a preset or `custom_<id>`; never throws. */
    play(sound: string, volume: number): Promise<void>;
    /** Forget a cached upload (after Delete). */
    forget(id: string): void;
}

/** `load` fetches an upload's data URL (the `sounds.get` call); each id is fetched once. */
export function createSoundPlayer(load: (id: string) => Promise<string>): SoundPlayer {
    const cache = new Map<string, Promise<string>>();
    return {
        async play(sound, volume) {
            try {
                if (isCustomSound(sound)) {
                    const id = customSoundId(sound);
                    let pending = cache.get(id);
                    if (!pending) cache.set(id, (pending = load(id)));
                    try {
                        playDataUrl(await pending, volume);
                    } catch {
                        cache.delete(id); // a failed fetch (or a missing upload) may work next time
                    }
                } else if (isPresetSound(sound)) {
                    synthSound(sound, volume);
                }
            } catch {
                /* never fail the caller */
            }
        },
        forget: (id) => void cache.delete(id),
    };
}
