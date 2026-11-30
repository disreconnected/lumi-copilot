import { RPC_MAX_BYTES } from '../shared/attachments';
import { isBackendToFrontend, type FrontendToBackend } from '../shared/rpc';

export class RpcError extends Error {
    constructor(message: string, readonly aborted = false) {
        super(message);
        this.name = 'RpcError';
    }
}

export interface CallOptions {
    signal?: AbortSignal;
    onChunk?: (data: unknown) => void;
    timeoutMs?: number;
}

/** A finished call, for the debug log: no params, no result. */
export interface CallReport {
    method: string;
    ms: number;
    /** Absent when the call succeeded. */
    error?: string;
}

interface Pending {
    method: string;
    startedAt: number;
    resolve(value: unknown): void;
    reject(error: RpcError): void;
    onChunk?: (data: unknown) => void;
    cleanup(): void;
}

export interface RpcTransport {
    sendToBackend(payload: unknown): void;
    onBackendMessage(handler: (payload: unknown) => void): () => void;
}

let counter = 0;
function newId(): string {
    counter += 1;
    return globalThis.crypto?.randomUUID?.() ?? `cp-${Date.now().toString(36)}-${counter}`;
}

/** UTF-8 bytes of `value` as JSON. */
function jsonBytes(value: unknown): number {
    const json = JSON.stringify(value) ?? '';
    // Fast path: even at 3 bytes per character it fits.
    if (json.length * 3 <= RPC_MAX_BYTES) return json.length;
    return new TextEncoder().encode(json).length;
}

export function createRpcClient(transport: RpcTransport, observe?: (report: CallReport) => void) {
    const pending = new Map<string, Pending>();
    const eventHandlers = new Map<string, Set<(data: unknown) => void>>();
    const helloHandlers = new Set<() => void>();
    let backendReady = false;

    function report(method: string, startedAt: number, error?: string): void {
        try {
            observe?.({ method, ms: Date.now() - startedAt, error });
        } catch {
            /* an observer must never break a call */
        }
    }

    const unsubscribe = transport.onBackendMessage((payload) => {
        if (!isBackendToFrontend(payload)) return;
        switch (payload.kind) {
            case 'hello':
                backendReady = true;
                for (const handler of [...helloHandlers]) handler();
                return;
            case 'event':
                for (const handler of [...(eventHandlers.get(payload.name) ?? [])]) handler(payload.data);
                return;
            case 'chunk':
                pending.get(payload.id)?.onChunk?.(payload.data);
                return;
            case 'res': {
                const entry = pending.get(payload.id);
                if (!entry) return;
                pending.delete(payload.id);
                entry.cleanup();
                if (payload.ok) {
                    report(entry.method, entry.startedAt);
                    entry.resolve(payload.result);
                } else {
                    report(entry.method, entry.startedAt, payload.error);
                    entry.reject(new RpcError(payload.error, payload.aborted));
                }
            }
        }
    });

    function post(message: FrontendToBackend): void {
        transport.sendToBackend(message);
    }

    function call<T = unknown>(method: string, params?: unknown, options: CallOptions = {}): Promise<T> {
        const { signal, onChunk, timeoutMs } = options;
        const startedAt = Date.now();
        if (signal?.aborted) {
            report(method, startedAt, 'Aborted');
            return Promise.reject(new RpcError('Aborted', true));
        }
        // The host silently drops a large frontend -> backend message, and one dropped call can stall the connection
        // (docs/phase5-design.md), so a call that is too large is refused here and never sent.
        if (params !== undefined && jsonBytes(params) > RPC_MAX_BYTES) {
            report(method, startedAt, 'Request too large to send.');
            return Promise.reject(new RpcError('Request too large to send.'));
        }
        const id = newId();
        return new Promise<T>((resolve, reject) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const onAbort = () => {
                if (!pending.has(id)) return;
                post({ kind: 'cancel', id });
                pending.get(id)?.cleanup();
                pending.delete(id);
                report(method, startedAt, 'Aborted');
                reject(new RpcError('Aborted', true));
            };
            pending.set(id, {
                method,
                startedAt,
                resolve: resolve as (value: unknown) => void,
                reject,
                onChunk,
                cleanup() {
                    if (timer) clearTimeout(timer);
                    signal?.removeEventListener('abort', onAbort);
                },
            });
            signal?.addEventListener('abort', onAbort);
            if (timeoutMs) {
                timer = setTimeout(() => {
                    if (!pending.delete(id)) return;
                    post({ kind: 'cancel', id });
                    signal?.removeEventListener('abort', onAbort);
                    const message = `Backend did not answer "${method}" within ${timeoutMs} ms`;
                    report(method, startedAt, message);
                    reject(new RpcError(message));
                }, timeoutMs);
            }
            post({ kind: 'req', id, method, params });
        });
    }

    /** Resolves once the backend has answered a ping (it may start before or after the frontend). */
    async function waitForBackend(totalMs = 15_000): Promise<void> {
        const deadline = Date.now() + totalMs;
        while (Date.now() < deadline) {
            try {
                await call('ping', undefined, { timeoutMs: 1_000 });
                backendReady = true;
                return;
            } catch {
                await new Promise((r) => setTimeout(r, 300));
            }
        }
        throw new RpcError('Copilot backend did not start');
    }

    return {
        call,
        waitForBackend,
        get backendReady() {
            return backendReady;
        },
        onEvent(name: string, handler: (data: unknown) => void): () => void {
            let set = eventHandlers.get(name);
            if (!set) eventHandlers.set(name, (set = new Set()));
            set.add(handler);
            return () => set!.delete(handler);
        },
        onHello(handler: () => void): () => void {
            helloHandlers.add(handler);
            return () => helloHandlers.delete(handler);
        },
        dispose() {
            unsubscribe();
            for (const [id, entry] of pending) {
                post({ kind: 'cancel', id });
                entry.cleanup();
                entry.reject(new RpcError('Copilot was unloaded', true));
            }
            pending.clear();
        },
    };
}

export type RpcClient = ReturnType<typeof createRpcClient>;
