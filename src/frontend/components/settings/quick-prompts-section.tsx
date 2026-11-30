import type { QuickPrompt } from '../../../shared/settings';
import { useAppState, useController } from '../context';
import { Icon } from '../icons';
import { IconButton, Section, SelectField, TextAreaField, TextField } from '../ui';

const clone = (prompts: QuickPrompt[]): QuickPrompt[] => prompts.map((p) => ({ ...p }));

export function QuickPromptsSection() {
    const controller = useController();
    const { settings } = useAppState();
    const prompts = settings.quickPrompts;
    const sets = settings.quickPromptSets;
    const setNames = Object.keys(sets);
    const activeSet = settings.activeQuickPromptSet;
    const hasSet = !!activeSet && !!sets[activeSet];

    const write = (next: QuickPrompt[]) => controller.updateSettings({ quickPrompts: next });
    const edit = (index: number, patch: Partial<QuickPrompt>) => write(prompts.map((p, i) => (i === index ? { ...p, ...patch } : p)));
    const move = (index: number, delta: -1 | 1) => {
        const next = [...prompts];
        const target = index + delta;
        if (target < 0 || target >= next.length) return;
        [next[index], next[target]] = [next[target], next[index]];
        write(next);
    };
    const remove = async (index: number) => {
        const ok = await controller.env.confirm({ title: 'Delete quick prompt', message: `Delete "${prompts[index].label || 'this prompt'}"?`, confirmLabel: 'Delete', danger: true });
        if (ok) write(prompts.filter((_, i) => i !== index));
    };
    const add = () => write([...prompts, { id: `qp_${Date.now().toString(36)}`, label: 'New prompt', icon: '', text: '' }]);

    const loadSet = (name: string) => {
        if (!name || !sets[name]) return controller.updateSettings({ activeQuickPromptSet: '' });
        controller.updateSettings({ quickPrompts: clone(sets[name]), activeQuickPromptSet: name });
    };
    const saveSetAs = async (forceAsk: boolean) => {
        let name = hasSet && !forceAsk ? activeSet : '';
        if (!name) {
            const result = await controller.ask({ title: 'Save quick prompt set', label: 'Set name', initial: activeSet || 'My prompts', okLabel: 'Save' });
            name = result?.value.trim() ?? '';
        }
        if (!name) return;
        controller.updateSettings({ quickPromptSets: { ...sets, [name]: clone(prompts) }, activeQuickPromptSet: name });
    };
    const renameSet = async () => {
        const result = await controller.ask({ title: 'Rename set', label: 'Set name', initial: activeSet, okLabel: 'Rename' });
        const name = result?.value.trim();
        if (!name || name === activeSet) return;
        const next: Record<string, QuickPrompt[]> = {};
        for (const [key, value] of Object.entries(sets)) next[key === activeSet ? name : key] = value;
        controller.updateSettings({ quickPromptSets: next, activeQuickPromptSet: name });
    };
    const deleteSet = async () => {
        const ok = await controller.env.confirm({ title: 'Delete set', message: `Delete the set "${activeSet}"? The prompts in the list stay.`, confirmLabel: 'Delete', danger: true });
        if (!ok) return;
        const next = { ...sets };
        delete next[activeSet];
        controller.updateSettings({ quickPromptSets: next, activeQuickPromptSet: '' });
    };

    return (
        <Section
            title="Quick prompts"
            actions={
                <button type="button" class="lcp-btn" onClick={add}>
                    <Icon name="plus" size={14} /> Add
                </button>
            }
        >
            <p class="lcp-muted lcp-note">Chips under the toolbar (lightning button). Clicking one sends its text.</p>
            <div class="lcp-qp-list">
                {prompts.length === 0 && <div class="lcp-muted">No quick prompts.</div>}
                {prompts.map((prompt, index) => (
                    <div class="lcp-qp-item" key={prompt.id}>
                        <div class="lcp-qp-item-head">
                            <TextField class="lcp-qp-icon-input" value={prompt.icon} maxLength={4} placeholder="Icon" onCommit={(icon) => edit(index, { icon })} />
                            <TextField value={prompt.label} placeholder="Label" onCommit={(label) => edit(index, { label })} />
                            <IconButton icon="arrowUp" size={14} title="Move up" class="lcp-small" disabled={index === 0} onClick={() => move(index, -1)} />
                            <IconButton icon="arrowDown" size={14} title="Move down" class="lcp-small" disabled={index === prompts.length - 1} onClick={() => move(index, 1)} />
                            <IconButton icon="trash" size={14} title="Delete" class="lcp-small" danger onClick={() => void remove(index)} />
                        </div>
                        <TextAreaField value={prompt.text} rows={2} placeholder="Text sent when the chip is clicked" onCommit={(text) => edit(index, { text })} />
                    </div>
                ))}
            </div>
            <div class="lcp-profile-row">
                <SelectField
                    value={hasSet ? activeSet : ''}
                    options={[{ value: '', label: setNames.length ? 'Saved sets...' : 'No saved sets' }, ...setNames.map((n) => ({ value: n, label: `${n} (${sets[n].length})` }))]}
                    onChange={loadSet}
                />
            </div>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" onClick={() => void saveSetAs(false)}>{hasSet ? 'Save set' : 'Save as set'}</button>
                {hasSet && <button type="button" class="lcp-btn" onClick={() => void saveSetAs(true)}>Save as...</button>}
                <button type="button" class="lcp-btn" disabled={!hasSet} onClick={() => void renameSet()}>Rename</button>
                <button type="button" class="lcp-btn lcp-danger" disabled={!hasSet} onClick={() => void deleteSet()}>Delete</button>
            </div>
        </Section>
    );
}
