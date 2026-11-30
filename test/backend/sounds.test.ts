import { describe, expect, test } from 'bun:test';
import { SOUND_MAX_BYTES } from '../../src/shared/attachments';
import { createHarness } from './fake-spindle';

const WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZF';

/** A data URL whose base64 decodes to `bytes` bytes. */
const audioOf = (bytes: number) => 'data:audio/mpeg;base64,' + 'A'.repeat(Math.ceil(bytes / 3) * 4);

describe('sounds', () => {
    test('upload stores the data URL and lists it; get reads it back', async () => {
        const h = createHarness();
        const sound = await h.call('sounds.upload', { name: ' Ding ', dataUrl: WAV });
        expect(sound).toMatchObject({ name: 'Ding', size: 12 });
        expect(sound.id).toMatch(/^snd_\d+_[a-z0-9]+$/);
        expect(h.files.get(`u1:sounds/${sound.id}.txt`)).toBe(WAV);
        expect(JSON.parse(h.files.get('u1:sounds/index.json')!)).toEqual([sound]);
        expect(await h.call('sounds.list', undefined)).toEqual([sound]);
        expect(await h.call('sounds.get', { id: sound.id })).toEqual({ dataUrl: WAV });
        // per user
        expect(await h.call('sounds.list', undefined, { userId: 'u2' })).toEqual([]);
        await expect(h.call('sounds.get', { id: sound.id }, { userId: 'u2' })).rejects.toThrow('File not available.');
    });

    test('audio with codec parameters is accepted', async () => {
        const h = createHarness();
        await expect(h.call('sounds.upload', { name: 'a', dataUrl: 'data:audio/webm;codecs=opus;base64,AAAA' })).resolves.toMatchObject({ size: 3 });
    });

    test('the decoded size is limited to SOUND_MAX_BYTES; other data is refused', async () => {
        const h = createHarness();
        await expect(h.call('sounds.upload', { name: 'ok', dataUrl: audioOf(SOUND_MAX_BYTES - 2) })).resolves.toBeTruthy();
        await expect(h.call('sounds.upload', { name: 'big', dataUrl: audioOf(SOUND_MAX_BYTES + 3) })).rejects.toThrow('File too large.');
        for (const dataUrl of ['data:image/png;base64,AAAA', 'data:audio/wav,plain', 'not a url', 'data:audio/wav;base64,@@']) {
            await expect(h.call('sounds.upload', { name: 'x', dataUrl })).rejects.toThrow('Unsupported file.');
        }
        expect((await h.call('sounds.list', undefined)).map((s) => s.name)).toEqual(['ok']);
    });

    test('delete removes the file and resets a completionSound that points at it (settings.changed)', async () => {
        const h = createHarness();
        const keep = await h.call('sounds.upload', { name: 'keep', dataUrl: WAV });
        const gone = await h.call('sounds.upload', { name: 'gone', dataUrl: WAV });
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, completionSound: `custom_${gone.id}` } });
        h.events.length = 0;

        await h.call('sounds.delete', { id: gone.id });
        expect(h.files.has(`u1:sounds/${gone.id}.txt`)).toBe(false);
        expect(await h.call('sounds.list', undefined)).toEqual([keep]);
        expect((await h.call('settings.get', undefined)).completionSound).toBe('none');
        expect(h.events.filter((e) => e.name === 'settings.changed')).toHaveLength(1);
        await expect(h.call('sounds.get', { id: gone.id })).rejects.toThrow('File not available.');
    });

    test('deleting another sound leaves the setting alone', async () => {
        const h = createHarness();
        const chosen = await h.call('sounds.upload', { name: 'chosen', dataUrl: WAV });
        const other = await h.call('sounds.upload', { name: 'other', dataUrl: WAV });
        const settings = await h.call('settings.get', undefined);
        await h.call('settings.set', { settings: { ...settings, completionSound: `custom_${chosen.id}` } });
        h.events.length = 0;
        await h.call('sounds.delete', { id: other.id });
        expect((await h.call('settings.get', undefined)).completionSound).toBe(`custom_${chosen.id}`);
        expect(h.events.some((e) => e.name === 'settings.changed')).toBe(false);
    });

    test('ids are checked before any path is built', async () => {
        const h = createHarness();
        await expect(h.call('sounds.get', { id: '../settings' })).rejects.toThrow('File not available.');
        await expect(h.call('sounds.delete', { id: '../settings' })).rejects.toThrow('File not available.');
        expect(h.calls.deletes).toEqual([]);
    });

    test('a missing index (a host that returns "" for it too) is an empty list', async () => {
        const h = createHarness({ readMissingAsEmpty: true });
        expect(await h.call('sounds.list', undefined)).toEqual([]);
        const sound = await h.call('sounds.upload', { name: 'a', dataUrl: WAV });
        expect(await h.call('sounds.list', undefined)).toEqual([sound]);
    });

    test('an index that does not parse is never written over: uploads and deletes are refused', async () => {
        const bad = '[{ "id": "snd_1_abcde", "name": "Mine"';
        const files = new Map<string, string>([
            ['u1:sounds/index.json', bad],
            ['u1:sounds/snd_1_abcde.txt', WAV],
        ]);
        const h = createHarness({ files });
        await expect(h.call('sounds.upload', { name: 'new', dataUrl: WAV })).rejects.toThrow('Sound list could not be read.');
        await expect(h.call('sounds.delete', { id: 'snd_1_abcde' })).rejects.toThrow('Sound list could not be read.');
        expect(files.get('u1:sounds/index.json')).toBe(bad);
        expect(files.get('u1:sounds/snd_1_abcde.txt')).toBe(WAV);
        expect(h.calls.writesFile).toEqual([]);
        expect(h.calls.deletes).toEqual([]);
        expect(h.calls.setJson).toEqual([]);
        // listing shows nothing rather than failing; the sound file itself can still be read
        expect(await h.call('sounds.list', undefined)).toEqual([]);
        expect(await h.call('sounds.get', { id: 'snd_1_abcde' })).toEqual({ dataUrl: WAV });
    });
});
