import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { installCompletion, onGenerationFinished, previewSound } from '../../src/frontend/lib/completion';
import { createSoundPlayer, customSoundId, customSoundValue, isCustomSound, isPresetSound, primeAudio, shouldPlay, SOUND_PRESETS, synthSound } from '../../src/frontend/lib/sounds';

test('preset keys match the original', () => {
    expect(SOUND_PRESETS.map((p) => p.key)).toEqual(['none', 'chime', 'bell', 'soft', 'digital', 'pop']);
    expect(isPresetSound('bell')).toBe(true);
    expect(isPresetSound('none')).toBe(false);
    expect(isPresetSound('custom_x')).toBe(false);
});

test('custom sound values round-trip and reject an empty id', () => {
    expect(customSoundValue('abc')).toBe('custom_abc');
    expect(isCustomSound('custom_abc')).toBe(true);
    expect(isCustomSound('custom_')).toBe(false);
    expect(isCustomSound('chime')).toBe(false);
    expect(customSoundId('custom_abc')).toBe('abc');
});

test('shouldPlay follows none, focus and force', () => {
    const on = { sound: 'chime', onlyWhenUnfocused: false, focused: true, force: false };
    expect(shouldPlay(on)).toBe(true);
    expect(shouldPlay({ ...on, sound: 'none' })).toBe(false);
    expect(shouldPlay({ ...on, onlyWhenUnfocused: true })).toBe(false);
    expect(shouldPlay({ ...on, onlyWhenUnfocused: true, focused: false })).toBe(true);
    expect(shouldPlay({ ...on, onlyWhenUnfocused: true, force: true })).toBe(true);
});

test('an upload is fetched once, and a failed fetch is retried next time', async () => {
    let calls = 0;
    let fail = true;
    const player = createSoundPlayer(async () => {
        calls += 1;
        if (fail) throw new Error('gone');
        return 'data:audio/wav;base64,AAAA';
    });
    await player.play('custom_a', 80); // fails, must not throw
    expect(calls).toBe(1);
    fail = false;
    await player.play('custom_a', 80);
    await player.play('custom_a', 80);
    expect(calls).toBe(2);
    player.forget('a');
    await player.play('custom_a', 80);
    expect(calls).toBe(3);
});

test('onGenerationFinished never throws, with no install, a failure, or no sound', async () => {
    expect(() => onGenerationFinished('send', true)).not.toThrow();
    let loaded = 0;
    const off = installCompletion({
        settings: () => ({ ...DEFAULT_SETTINGS, completionSound: 'custom_a' }),
        loadSound: async () => {
            loaded += 1;
            throw new Error('missing');
        },
    });
    onGenerationFinished('send', false); // a failed reply is silent
    expect(loaded).toBe(0);
    previewSound('custom_a', 50);
    await new Promise((r) => setTimeout(r, 0));
    expect(loaded).toBe(1);
    off();
    expect(() => onGenerationFinished('send', true)).not.toThrow();
});

test('presets share one AudioContext, resumed when suspended, and primeAudio readies it early', async () => {
    const made: any[] = [];
    class FakeContext {
        state = 'suspended';
        currentTime = 0;
        destination = {};
        resumed = 0;
        closed = false;
        constructor() {
            made.push(this);
        }
        resume() {
            this.resumed += 1;
            this.state = 'running';
            return Promise.resolve();
        }
        close() {
            this.closed = true;
            return Promise.resolve();
        }
        createGain() {
            return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
        }
        createOscillator() {
            return { type: '', frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
        }
    }
    const g = globalThis as any;
    const hadWindow = 'window' in g;
    const previous = g.window;
    g.window = { AudioContext: FakeContext };
    try {
        primeAudio();
        expect(made).toHaveLength(1);
        expect(made[0].resumed).toBe(1);
        synthSound('chime', 50);
        synthSound('pop', 50);
        await Promise.resolve();
        expect(made).toHaveLength(1);
        expect(made[0].resumed).toBe(1); // already running: no second resume
        expect(made[0].closed).toBe(false);
        made[0].state = 'suspended'; // the browser suspended it again
        synthSound('bell', 50);
        expect(made[0].resumed).toBe(2);
        await Promise.resolve();
    } finally {
        if (hadWindow) g.window = previous;
        else delete g.window;
    }
});
