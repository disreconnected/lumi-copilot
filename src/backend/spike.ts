// Phase 0 runtime probes. Removed once docs/runtime-findings.md is written.
import type { SpindleAPI } from 'lumiverse-spindle-types';
import type { Handler } from './rpc-server';

function keysOf(value: unknown): string[] {
    return value && typeof value === 'object' ? Object.keys(value as object) : [];
}

export function spikeHandlers(spindle: SpindleAPI): Record<string, Handler> {
    const api = spindle as any;
    return {
        'spike.host': async () => {
            let version: unknown = null;
            try {
                version = await api.version?.getInfo?.();
            } catch (error) {
                version = String(error);
            }
            return { host: api.host ?? null, version };
        },

        'spike.payload': (params: { bytes: number }) => 'x'.repeat(Math.max(0, Math.min(params.bytes, 20_000_000))),

        'spike.stream': async (params: { prompt: string; connectionId?: string }, { userId, signal, emit }) => {
            const input = {
                type: params.connectionId ? 'raw' : 'quiet',
                connection_id: params.connectionId,
                messages: [{ role: 'user', content: params.prompt }],
                parameters: { max_tokens: 300 },
                signal,
                userId,
            };
            const stream = params.connectionId ? api.generate.rawStream(input) : api.generate.quietStream(input);
            const kinds: Record<string, number> = {};
            let done: unknown = null;
            for await (const chunk of stream) {
                kinds[chunk.type] = (kinds[chunk.type] ?? 0) + 1;
                if (chunk.type === 'done') done = chunk;
                else emit(chunk);
            }
            return { kinds, done };
        },

        'spike.data': async (_params, { userId }) => {
            const chat = await api.chats.getActive(userId);
            if (!chat) return { chat: null };
            const out: Record<string, unknown> = {
                chatKeys: keysOf(chat),
                chatMetadataKeys: keysOf(chat.metadata),
                chatWorldBookIds: chat.metadata?.chat_world_book_ids ?? null,
                characterId: chat.character_id ?? null,
            };
            if (chat.character_id) {
                const character = await api.characters.get(chat.character_id, userId);
                out.characterKeys = keysOf(character);
                out.characterExtensionsKeys = keysOf(character?.extensions);
                out.depthPrompt = character?.extensions?.depth_prompt ?? null;
            }
            try {
                const active = await api.presets.getActive(chat.id, userId);
                out.activePresetKeys = keysOf(active);
                out.activePreset = { preset_id: active?.preset_id, source: active?.source };
                if (active?.preset_id) {
                    const blocks = await api.presets.blocks.list(active.preset_id, userId);
                    out.blockKeys = keysOf(blocks[0]);
                    out.blockMarkers = blocks.map((b: any) => ({
                        name: b.name ?? b.block?.name,
                        marker: b.marker ?? b.block?.marker ?? null,
                        enabled: active.block_states?.[b.id ?? b.block?.id] ?? b.enabled ?? b.block?.enabled,
                        len: (b.content ?? b.block?.content ?? '').length,
                    }));
                }
            } catch (error) {
                out.presetError = String(error);
            }
            try {
                const messages = await api.chat.getMessages(chat.id, { tail: 2 });
                out.messageKeys = keysOf(Array.isArray(messages) ? messages[0] : (messages as any)?.messages?.[0]);
            } catch (error) {
                out.messagesError = String(error);
            }
            return out;
        },
    };
}
