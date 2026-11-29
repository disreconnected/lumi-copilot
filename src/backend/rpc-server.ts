import { errorMessage, isAbortError, isFrontendToBackend, type BackendToFrontend } from '../shared/rpc';

export interface HandlerContext {
    userId: string;
    signal: AbortSignal;
    /** Send a streaming chunk for this request to the frontend that made it. */
    emit(data: unknown): void;
}

export type Handler = (params: any, ctx: HandlerContext) => unknown | Promise<unknown>;

export interface Transport {
    onFrontendMessage(
        handler: (payload: unknown, userId: string, frontendSessionId?: string) => void | Promise<void>,
    ): () => void;
    sendToFrontend(payload: unknown, userId?: string, options?: { frontendSessionId?: string }): void;
}

export function createRpcServer(transport: Transport, handlers: Record<string, Handler>, version: string) {
    const running = new Map<string, AbortController>();

    function send(message: BackendToFrontend, userId?: string, frontendSessionId?: string): void {
        transport.sendToFrontend(message, userId, frontendSessionId ? { frontendSessionId } : undefined);
    }

    const unsubscribe = transport.onFrontendMessage(async (payload, userId, frontendSessionId) => {
        if (!isFrontendToBackend(payload)) return;
        const key = `${userId}:${payload.id}`;
        if (payload.kind === 'cancel') {
            running.get(key)?.abort();
            return;
        }
        const handler = handlers[payload.method];
        if (!handler) {
            send({ kind: 'res', id: payload.id, ok: false, error: `Unknown method "${payload.method}"` }, userId, frontendSessionId);
            return;
        }
        const controller = new AbortController();
        running.set(key, controller);
        try {
            const result = await handler(payload.params, {
                userId,
                signal: controller.signal,
                emit: (data) => send({ kind: 'chunk', id: payload.id, data }, userId, frontendSessionId),
            });
            send({ kind: 'res', id: payload.id, ok: true, result }, userId, frontendSessionId);
        } catch (error) {
            const aborted = controller.signal.aborted || isAbortError(error);
            send({ kind: 'res', id: payload.id, ok: false, error: errorMessage(error), aborted }, userId, frontendSessionId);
        } finally {
            running.delete(key);
        }
    });

    // Tell any already-loaded frontends that the backend is (re)started.
    send({ kind: 'hello', version });

    return {
        broadcast(name: string, data?: unknown, userId?: string) {
            send({ kind: 'event', name, data }, userId);
        },
        dispose() {
            unsubscribe();
            for (const controller of running.values()) controller.abort();
            running.clear();
        },
    };
}
