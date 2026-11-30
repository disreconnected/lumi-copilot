// The five memory.* RPC methods (src/shared/api.ts) and the memory-update apply of a reply (docs/phase4-design.md,
// D31/D32). Every write goes through the store, which broadcasts memory.changed.
import type { ApiParams, ApiResult } from '../shared/api';
import { applyMemoryUpdates } from '../shared/memory';
import type { AppliedMemory, Memory, MemoryContext, MemoryScope, MemoryUpdate } from '../shared/types';
import { readChat, type Deps } from './gather';
import type { HandlerContext } from './rpc-server';
import type { Store } from './store';

type MemoryMethod = 'memory.list' | 'memory.save' | 'memory.setDisabled' | 'memory.delete' | 'memory.clear';
type MemoryHandlers = { [M in MemoryMethod]: (params: ApiParams<M>, ctx: HandlerContext) => Promise<ApiResult<M>> };

const SCOPES: readonly string[] = ['global', 'character', 'chat', 'session'];

/** 'mem_<ts>_<rand4>' */
export function makeMemoryId(): string {
    return `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

/** Newest first (later stored first on equal times). */
export function newestFirst(memories: Memory[]): Memory[] {
    return memories
        .slice()
        .reverse()
        .sort((a, b) => b.createdAt - a.createdAt);
}

function requireText(value: unknown, name: string): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) throw new Error(`${name} is required.`);
    return text;
}

/** Where a memory is written from: the chat's character_id, chat name and character name, and the session name. */
export async function memoryContext(deps: Deps, store: Store, userId: string, chatId?: string, sessionId?: string): Promise<MemoryContext> {
    const ctx: MemoryContext = { characterId: null, characterName: '', chatId: null, chatName: '', sessionId: null, sessionName: '' };
    if (!chatId) return ctx;
    const chat = await readChat(deps, userId, chatId);
    ctx.chatId = chatId;
    ctx.chatName = chat.name ?? '';
    ctx.characterId = chat.character_id || null;
    if (ctx.characterId) {
        try {
            ctx.characterName = (await deps.spindle.characters.get(ctx.characterId, userId))?.name ?? '';
        } catch (error) {
            deps.log('warn', `characters.get(${ctx.characterId}) failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    if (sessionId) {
        const session = (await store.read(userId, chatId)).sessions.find((s) => s.id === sessionId);
        ctx.sessionId = sessionId;
        ctx.sessionName = session?.name ?? '';
    }
    return ctx;
}

function bind(memory: Memory, ctx: MemoryContext): Memory {
    return { ...memory, ...ctx };
}

/** Apply a reply's memory-update block with the context it was generated in; returns what changed. */
export async function applyReplyMemory(
    deps: Deps,
    store: Store,
    userId: string,
    chatId: string,
    sessionId: string,
    updates: MemoryUpdate[],
): Promise<AppliedMemory[]> {
    const ctx = await memoryContext(deps, store, userId, chatId, sessionId);
    const { value } = await store.mutateMemories(userId, (all) => {
        const { memories, applied } = applyMemoryUpdates(all, updates, ctx, Date.now(), makeMemoryId);
        return { memories: applied.length ? memories : all, value: applied };
    });
    return value;
}

export function createMemoryHandlers(deps: Deps, store: Store): MemoryHandlers {
    const find = (memories: Memory[], id: unknown): number => {
        const index = typeof id === 'string' ? memories.findIndex((m) => m.id === id) : -1;
        if (index === -1) throw new Error('Memory not found.');
        return index;
    };

    return {
        'memory.list': async (_params, ctx) => newestFirst(await store.getMemories(ctx.userId)),

        'memory.save': async (params, ctx) => {
            const key = requireText(params?.key, 'Key');
            const value = requireText(params.value, 'Value');
            if (!SCOPES.includes(params.scope)) throw new Error(`Invalid scope "${String(params.scope)}".`);
            const scope = params.scope as MemoryScope;
            const chatId = typeof params.chatId === 'string' && params.chatId ? params.chatId : undefined;
            const sessionId = typeof params.sessionId === 'string' && params.sessionId ? params.sessionId : undefined;

            // D32: an edit keeps its bindings; only a new memory or a change of scope reads the context.
            const existing = params.id ? (await store.getMemories(ctx.userId)).find((m) => m.id === params.id) : undefined;
            if (params.id && !existing) throw new Error('Memory not found.');
            const rebind = !existing || existing.scope !== scope;
            const where = rebind ? await memoryContext(deps, store, ctx.userId, chatId, sessionId) : null;

            const { value: saved } = await store.mutateMemories(ctx.userId, (all) => {
                const now = Date.now();
                if (!params.id) {
                    const memory: Memory = { id: makeMemoryId(), key, value, scope, createdAt: now, ...where!, disabled: false };
                    return { memories: [...all, memory], value: memory };
                }
                const index = find(all, params.id);
                let memory: Memory = { ...all[index], key, value, updatedAt: now };
                if (memory.scope !== scope) memory = bind({ ...memory, scope }, where!);
                const memories = all.slice();
                memories[index] = memory;
                return { memories, value: memory };
            });
            return saved;
        },

        'memory.setDisabled': async (params, ctx) => {
            const { value } = await store.mutateMemories(ctx.userId, (all) => {
                const index = find(all, params?.id);
                const disabled = params.disabled === true;
                if (all[index].disabled === disabled) return { memories: all, value: all[index] };
                const memories = all.slice();
                memories[index] = { ...all[index], disabled };
                return { memories, value: memories[index] };
            });
            return value;
        },

        'memory.delete': async (params, ctx) => {
            await store.mutateMemories(ctx.userId, (all) => {
                const memories = all.filter((m) => m.id !== params?.id);
                return { memories: memories.length === all.length ? all : memories, value: undefined };
            });
            return { ok: true };
        },

        'memory.clear': async (_params, ctx) => {
            await store.mutateMemories(ctx.userId, (all) => ({ memories: all.length ? [] : all, value: undefined }));
            return { ok: true };
        },
    };
}
