import type { SpindleAPI } from 'lumiverse-spindle-types';
import { createBackend } from './handlers';
import { createRpcServer } from './rpc-server';

declare const spindle: SpindleAPI;

export const VERSION = '0.1.0';

const backend = createBackend(spindle, { version: VERSION });
const server = createRpcServer(spindle, backend.handlers, VERSION);
backend.setBroadcast((name, data, userId) => server.broadcast(name, data, userId));

spindle.log.info(`[lumi_copilot] backend ${VERSION} started`);
