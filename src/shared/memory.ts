// Persistent memory: visibility, prompt blocks, update-block parsing and apply. Port of ST-Copilot
// src/features/feature-memory.js:17-205 (MIT, Copyright (c) 2026 Quaren). Spec: docs/st-copilot-spec.md Part 2 §C;
// design: docs/phase4-design.md (D31-D34).
import { ensureWrapped } from './context';
import { DEFAULT_MEMORY_PROMPT, MEMORY_FORMAT_BLOCK } from './prompts';
import type { AppliedMemory, Memory, MemoryContext, MemoryScope, MemoryUpdate } from './types';

const SCOPES: readonly string[] = ['global', 'character', 'chat', 'session'];

/** A stored scope, or 'character' for anything else (feature-memory.js:51). */
export function normalizeScope(value: unknown): MemoryScope {
    return SCOPES.includes(value as string) ? (value as MemoryScope) : 'character';
}

/** Non-disabled memories visible from `ctx`, in the original order (feature-memory.js:17-36, spec C.2). */
export function visibleMemories(all: Memory[], ctx: MemoryContext): Memory[] {
    return all.filter((m) => {
        if (m.disabled) return false;
        if (m.scope === 'global') return true;
        if (m.scope === 'character') return m.characterId === ctx.characterId;
        if (m.scope === 'chat') return m.characterId === ctx.characterId && m.chatId === ctx.chatId;
        if (m.scope === 'session') {
            return m.characterId === ctx.characterId && m.chatId === ctx.chatId && m.sessionId === ctx.sessionId;
        }
        return m.characterId === ctx.characterId; // fallback
    });
}

/** The `<persistent_memory>` block, or '' (feature-memory.js:90-98, spec C.4). Leading blank lines dropped for `<modules>`. */
export function buildMemoryContextBlock(
    visible: Memory[],
    settings: { memoryEnabled: boolean; memoryInject: boolean },
): string {
    if (!settings.memoryEnabled || !settings.memoryInject || !visible.length) return '';
    const lines = visible.map((m) => `- [${m.scope.toUpperCase()}][${m.key}]: ${m.value}`).join('\n');
    return `<persistent_memory>\nThese are facts about the user that you should remember and reference when relevant:\n${lines}\n</persistent_memory>`;
}

/** The `<memory_system>` instructions block, or '' (feature-memory.js:100-123, spec C.5, D33 key list). */
export function buildMemoryInstructions(
    visible: Memory[],
    settings: { memoryEnabled: boolean; memoryManagePrompt: string },
): string {
    if (!settings.memoryEnabled) return '';
    const rawPrompt = settings.memoryManagePrompt || DEFAULT_MEMORY_PROMPT.trim();

    let memsText = 'None';
    if (visible.length > 0) {
        const grouped = new Map<string, string[]>();
        for (const m of visible) {
            const keys = grouped.get(m.scope) ?? [];
            keys.push(`"${m.key}"`);
            grouped.set(m.scope, keys);
        }
        memsText = [...grouped]
            .map(([scope, keys]) => `- ${scope.toUpperCase()}: ${keys.join(', ')}`)
            .join('\n');
    }

    const finalPrompt = rawPrompt
        .replace('{{memory_format}}', MEMORY_FORMAT_BLOCK)
        .replace('{{current_memories}}', memsText);

    return ensureWrapped(finalPrompt, 'memory_system');
}

/** The first ```memory-update block as updates, or null (feature-memory.js:125-135, spec C.6). */
export function parseMemoryBlockFromText(text: string): MemoryUpdate[] | null {
    const m = text.match(/```memory-update\s*([\s\S]*?)```/i);
    if (!m) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(m[1].trim());
    } catch {
        try {
            parsed = JSON.parse(m[1].trim().replace(/,\s*]/g, ']').replace(/,\s*}/g, '}'));
        } catch {
            return null;
        }
    }
    return Array.isArray(parsed) ? (parsed as MemoryUpdate[]) : null;
}

/** Remove every closed ```memory-update block, then trim (feature-memory.js:137-139). */
export function stripMemoryBlock(text: string): string {
    return text.replace(/```memory-update[\s\S]*?```/gi, '').trim();
}

/**
 * Apply parsed updates (feature-memory.js:141-181, spec C.6). Matching sees only visible memories, recomputed after
 * each change; `all` is not mutated. New memories (add) are stamped with `ctx`'s bindings, as the original stamps
 * the current character, chat and session.
 */
export function applyMemoryUpdates(
    all: Memory[],
    updates: MemoryUpdate[],
    ctx: MemoryContext,
    now: number,
    makeId: () => string,
): { memories: Memory[]; applied: AppliedMemory[] } {
    const memories = all.map((m) => ({ ...m }));
    const applied: AppliedMemory[] = [];

    for (const ch of updates) {
        if (ch.action === 'add' && ch.key && ch.value) {
            const targetScope = normalizeScope(ch.scope);
            const mem = visibleMemories(memories, ctx).find((m) => m.scope === targetScope && m.key === ch.key);

            if (mem) {
                const newVal = mem.value + '\n' + ch.value;
                mem.key = ch.key.trim();
                mem.value = newVal.trim();
                mem.updatedAt = now;
                applied.push({ action: 'update', key: ch.key, value: newVal });
            } else {
                memories.push({
                    id: makeId(),
                    key: ch.key.trim(),
                    value: ch.value.trim(),
                    createdAt: now,
                    scope: normalizeScope(ch.scope),
                    characterId: ctx.characterId,
                    characterName: ctx.characterName,
                    chatId: ctx.chatId,
                    chatName: ctx.chatName,
                    sessionId: ctx.sessionId,
                    sessionName: ctx.sessionName,
                    disabled: false,
                });
                applied.push({ action: 'add', key: ch.key, value: ch.value });
            }
        } else if ((ch.action === 'edit' || ch.action === 'update') && ch.scope && ch.key && ch.value) {
            // As the original, edit matches the raw scope string; only `add` normalises it.
            const mem = visibleMemories(memories, ctx).find((m) => m.scope === ch.scope && m.key === ch.key);
            if (mem) {
                mem.key = ch.key.trim();
                mem.value = ch.value.trim();
                mem.updatedAt = now;
                applied.push({ action: 'update', key: ch.key, value: ch.value });
            }
        } else if (ch.action === 'delete' && ch.scope && ch.key) {
            const mem = visibleMemories(memories, ctx).find((m) => m.scope === ch.scope && m.key === ch.key);
            if (mem) {
                // As the original, a delete reports no value, so the toast shows "(deleted)".
                applied.push({ action: 'delete', key: mem.key, value: '' });
                memories.splice(memories.indexOf(mem), 1);
            }
        }
        // Anything else (unknown action, missing scope/key/value, invalid scope) is skipped, as the original does.
    }

    return { memories, applied };
}

/** Up to 3 toast lines `icon key: value[0..60]` (feature-memory.js:188-189, spec C.7). */
export function memoryToastLines(applied: AppliedMemory[]): string[] {
    const icons: Record<string, string> = { add: '✦', update: '✎', delete: '✕' };
    return applied
        .slice(0, 3)
        .map((a) => `${icons[a.action] || '·'} ${a.key}: ${(a.value || '(deleted)').slice(0, 60)}`);
}
