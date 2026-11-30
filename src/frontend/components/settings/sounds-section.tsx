// Completion sound (D48): choose a preset or an uploaded sound, volume, preview, upload and delete.
import { useEffect, useState } from 'preact/hooks';
import { SOUND_MAX_BYTES } from '../../../shared/attachments';
import { errorMessage } from '../../../shared/rpc';
import type { CustomSound } from '../../../shared/types';
import { forgetSound, previewSound } from '../../lib/completion';
import { pickFileList } from '../../lib/files';
import { customSoundId, customSoundValue, isCustomSound, SOUND_PRESETS } from '../../lib/sounds';
import { useAppState, useController } from '../context';
import { Field, Section, SelectField, Slider, Toggle } from '../ui';

/** Opens a file picker for one audio file (the input lives on document.body, outside the widget root). */
async function pickAudioFile(): Promise<File | null> {
    return (await pickFileList('audio/*', false))[0] ?? null;
}

function readDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read the file.'));
        reader.readAsDataURL(file);
    });
}

export function SoundsSection() {
    const controller = useController();
    const { settings } = useAppState();
    const [sounds, setSounds] = useState<CustomSound[]>([]);
    const [loadError, setLoadError] = useState(false);
    const [busy, setBusy] = useState(false);
    const { api, toast } = controller.env;

    const refresh = async () => {
        try {
            setSounds(await api.call('sounds.list'));
            setLoadError(false);
        } catch {
            setLoadError(true);
        }
    };
    useEffect(() => void refresh(), []);

    const selected = settings.completionSound;
    const selectedId = isCustomSound(selected) ? customSoundId(selected) : null;
    const options = [
        ...SOUND_PRESETS.map((preset) => ({ value: preset.key, label: preset.label })),
        ...sounds.map((sound) => ({ value: customSoundValue(sound.id), label: sound.name })),
    ];
    // A value the list does not hold (still loading, or deleted elsewhere) must not silently show another option.
    if (!options.some((option) => option.value === selected)) options.push({ value: selected, label: loadError ? 'Uploaded sound' : 'Missing sound' });

    const upload = async () => {
        const file = await pickAudioFile();
        if (!file) return;
        if (file.size > SOUND_MAX_BYTES) {
            toast(`That file is ${(file.size / 1_000_000).toFixed(1)} MB. Sounds can be up to ${SOUND_MAX_BYTES / 1_000_000} MB.`);
            return;
        }
        setBusy(true);
        try {
            const sound = await api.call('sounds.upload', { name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Sound', dataUrl: await readDataUrl(file) });
            await refresh();
            controller.updateSettings({ completionSound: customSoundValue(sound.id) });
        } catch (error) {
            toast(`Could not upload the sound: ${errorMessage(error)}`);
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        if (!selectedId) return;
        const name = sounds.find((sound) => sound.id === selectedId)?.name ?? 'this sound';
        if (!(await controller.env.confirm({ title: 'Delete sound', message: `Delete "${name}"?`, confirmLabel: 'Delete', danger: true }))) return;
        setBusy(true);
        try {
            await api.call('sounds.delete', { id: selectedId });
            forgetSound(selectedId);
            // The backend resets the stored setting too, but a pending local save would win over its broadcast.
            controller.updateSettings({ completionSound: 'none' });
            await refresh();
        } catch (error) {
            toast(`Could not delete the sound: ${errorMessage(error)}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section title="Completion sound">
            <Field stacked label="Sound" hint="Played when Copilot finishes a reply.">
                <SelectField value={selected} options={options} onChange={(completionSound) => controller.updateSettings({ completionSound })} />
            </Field>
            <Field stacked label="Volume">
                <Slider value={settings.completionSoundVolume} min={0} max={100} suffix="%" onCommit={(completionSoundVolume) => controller.updateSettings({ completionSoundVolume })} />
            </Field>
            <Field label="Only when unfocused" hint="Stay silent while this page has focus.">
                <Toggle
                    checked={settings.completionSoundOnlyWhenUnfocused}
                    onChange={(completionSoundOnlyWhenUnfocused) => controller.updateSettings({ completionSoundOnlyWhenUnfocused })}
                />
            </Field>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" disabled={selected === 'none'} onClick={() => previewSound(selected, settings.completionSoundVolume)}>
                    Preview
                </button>
                <button type="button" class="lcp-btn" disabled={busy} onClick={() => void upload()}>
                    Upload sound
                </button>
                <button type="button" class="lcp-btn lcp-danger" disabled={busy || !selectedId} onClick={() => void remove()}>
                    Delete sound
                </button>
            </div>
            <p class="lcp-muted lcp-note">
                {loadError ? 'Uploaded sounds could not be loaded. ' : ''}
                Upload an audio file up to {SOUND_MAX_BYTES / 1_000_000} MB. Delete removes the selected upload.
            </p>
        </Section>
    );
}
