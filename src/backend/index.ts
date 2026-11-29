import type { SpindleAPI } from 'lumiverse-spindle-types';
import { createRpcServer, type Handler } from './rpc-server';
import { spikeHandlers } from './spike';

declare const spindle: SpindleAPI;

export const VERSION = '0.1.0';
const SETTINGS_PATH = 'settings.json';

const handlers: Record<string, Handler> = {
    ping: () => ({ version: VERSION }),

    'settings.load': async (_params, { userId }) =>
        spindle.userStorage.getJson(SETTINGS_PATH, { fallback: {}, userId }),

    'settings.save': async (params: { settings: unknown }, { userId }) => {
        await spindle.userStorage.setJson(SETTINGS_PATH, params.settings, { userId });
        return true;
    },

    ...spikeHandlers(spindle),
};

createRpcServer(spindle, handlers, VERSION);
spindle.log?.info?.(`[lumi_copilot] backend ${VERSION} started`);
