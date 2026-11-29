import { expect, test } from 'bun:test';
import { createRpcServer, type Transport } from '../src/backend/rpc-server';
import { createRpcClient } from '../src/frontend/rpc-client';

// Wires a client and a server together in memory, as Lumiverse does between frontend and worker.
function pair(handlers: Parameters<typeof createRpcServer>[1]) {
    const toBackend = new Set<(payload: unknown, userId: string) => void>();
    const toFrontend = new Set<(payload: unknown) => void>();
    const transport: Transport = {
        onFrontendMessage(handler) {
            const h = (p: unknown, u: string) => void handler(p, u);
            toBackend.add(h);
            return () => toBackend.delete(h);
        },
        sendToFrontend(payload) {
            queueMicrotask(() => toFrontend.forEach((h) => h(structuredClone(payload))));
        },
    };
    const client = createRpcClient({
        sendToBackend: (payload) => queueMicrotask(() => toBackend.forEach((h) => h(structuredClone(payload), 'user-1'))),
        onBackendMessage: (handler) => {
            toFrontend.add(handler);
            return () => toFrontend.delete(handler);
        },
    });
    const server = createRpcServer(transport, handlers, 'test');
    return { client, server };
}

test('call returns the handler result and passes the userId', async () => {
    const { client } = pair({ echo: (params, ctx) => ({ params, user: ctx.userId }) });
    expect(await client.call('echo', { a: 1 })).toEqual({ params: { a: 1 }, user: 'user-1' });
});

test('unknown method and handler errors reject', async () => {
    const { client } = pair({
        boom: () => {
            throw new Error('nope');
        },
    });
    await expect(client.call('missing')).rejects.toThrow('Unknown method');
    await expect(client.call('boom')).rejects.toThrow('nope');
});

test('chunks stream before the result', async () => {
    const { client } = pair({
        count: (_p, ctx) => {
            for (let i = 1; i <= 3; i++) ctx.emit(i);
            return 'done';
        },
    });
    const chunks: unknown[] = [];
    expect(await client.call('count', undefined, { onChunk: (c) => chunks.push(c) })).toBe('done');
    expect(chunks).toEqual([1, 2, 3]);
});

test('abort cancels the handler signal and rejects as aborted', async () => {
    let sawAbort = false;
    const { client } = pair({
        wait: (_p, ctx) =>
            new Promise((_resolve, reject) => {
                ctx.signal.addEventListener('abort', () => {
                    sawAbort = true;
                    reject(new DOMException('Aborted', 'AbortError'));
                });
            }),
    });
    const controller = new AbortController();
    const promise = client.call('wait', undefined, { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(promise).rejects.toMatchObject({ aborted: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(sawAbort).toBe(true);
});
