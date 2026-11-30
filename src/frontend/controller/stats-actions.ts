// Usage stats (D45): the stats tab's data, the quick-prompt count and the timezone the backend buckets days in.
import { errorMessage } from '../../shared/rpc';
import type { StatsView } from '../../shared/types';
import type { Env } from './types';

export function createStatsActions(env: Env) {
    const { store, api } = env;

    /** Day keys follow the user's zone, which only the browser knows; sent on every connect. Never fails the caller. */
    function sendTimezone(): void {
        let timeZone = '';
        try {
            timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
            return;
        }
        if (timeZone) void api.call('stats.setTimezone', { timeZone }).catch(() => undefined);
    }

    /** A quick-prompt chip was used (the one stat only the frontend sees). Fire and forget. */
    function recordQuickPrompt(): void {
        const chatId = store.get().chatId;
        if (chatId) void api.call('stats.record', { chatId, metric: 'qp' }).catch(() => undefined);
    }

    function loadStats(chatId: string): Promise<StatsView> {
        return api.call('stats.get', { chatId });
    }

    /** Delete every statistic (all scopes). Resolves false after a toast when it failed. */
    async function resetStats(): Promise<boolean> {
        try {
            await api.call('stats.reset');
            return true;
        } catch (error) {
            env.toast(errorMessage(error));
            return false;
        }
    }

    return { sendTimezone, recordQuickPrompt, loadStats, resetStats };
}
