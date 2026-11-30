// Lorebook proposal cards: resolve (apply / reject / dismiss) through the backend and keep the bucket in sync.
import type { ApiParams } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { Env } from './types';

export type ResolveRequest = Pick<ApiParams<'lorebook.resolve'>, 'swipeIndex' | 'apply' | 'reject' | 'dismiss' | 'keep'>;
export type ResolveResults = Array<{ ok: boolean; error?: string; note?: string }>;

export function createLorebookActions(env: Env) {
    /**
     * Resolve the proposal card of one message. The returned bucket replaces the store's bucket (when it still belongs
     * to the current chat). Resolves with the per-apply results, or null when the call failed (a toast says why).
     */
    async function resolveProposal(messageId: string, request: ResolveRequest): Promise<ResolveResults | null> {
        const target = env.target();
        if (!target) return null;
        try {
            const { bucket, results } = await env.api.call('lorebook.resolve', { ...target, messageId, ...request });
            env.applyBucket(target.chatId, bucket);
            return results;
        } catch (error) {
            env.toast(errorMessage(error));
            return null;
        }
    }

    return { resolveProposal };
}
