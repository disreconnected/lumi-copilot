// Character edit, character creation and chat edit cards: resolve through the backend and keep the bucket in sync.
import type { ApiParams, ApiResult } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { CharEntity } from '../../shared/types';
import type { Env } from './types';

export type CharResolveRequest = Pick<ApiParams<'character.resolve'>, 'swipeIndex' | 'characterId' | 'apply' | 'reject' | 'dismiss' | 'keep'>;
export type CharCreateRequest = Pick<ApiParams<'character.create'>, 'swipeIndex' | 'mode' | 'data'>;
export type ChatResolveRequest = Pick<ApiParams<'chatEdit.resolve'>, 'swipeIndex' | 'apply' | 'reject' | 'dismiss' | 'keep'>;
export type CharResolveResults = ApiResult<'character.resolve'>['results'];
export type ChatResolveResults = ApiResult<'chatEdit.resolve'>['results'];

export function createCharacterActions(env: Env) {
    /**
     * One character's card. Resolves with the per-apply results, or null when the call failed (a toast says why).
     * `onCharacter` receives the character as it is after the apply, before the new bucket is rendered (routing by name must not see a stale one).
     */
    async function resolveCharacterProposal(messageId: string, request: CharResolveRequest, onCharacter?: (character: CharEntity) => void): Promise<CharResolveResults | null> {
        const target = env.target();
        if (!target) return null;
        try {
            const { bucket, results, character } = await env.api.call('character.resolve', { ...target, messageId, ...request });
            if (character) onCharacter?.(character);
            env.applyBucket(target.chatId, bucket);
            return results;
        } catch (error) {
            env.toast(errorMessage(error));
            return null;
        }
    }

    /** The creation card. Resolves with the new character's id ('' for reject and dismiss), or null on failure (the card stays). */
    async function resolveCreationProposal(messageId: string, request: CharCreateRequest): Promise<{ characterId: string } | null> {
        const target = env.target();
        if (!target) return null;
        try {
            const { bucket, characterId } = await env.api.call('character.create', { ...target, messageId, ...request });
            env.applyBucket(target.chatId, bucket);
            return { characterId: characterId ?? '' };
        } catch (error) {
            env.toast(`Failed: ${errorMessage(error)}`);
            return null;
        }
    }

    /** The chat edit card. */
    async function resolveChatProposal(messageId: string, request: ChatResolveRequest): Promise<ChatResolveResults | null> {
        const target = env.target();
        if (!target) return null;
        try {
            const { bucket, results } = await env.api.call('chatEdit.resolve', { ...target, messageId, ...request });
            env.applyBucket(target.chatId, bucket);
            return results;
        } catch (error) {
            env.toast(errorMessage(error));
            return null;
        }
    }

    return { resolveCharacterProposal, resolveCreationProposal, resolveChatProposal };
}
