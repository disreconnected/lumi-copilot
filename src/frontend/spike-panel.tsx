// Phase 0 test window: checks drag, resize, streaming and payload limits. Replaced in phase 1.
import { useState } from 'preact/hooks';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import type { RpcClient } from './rpc-client';

interface Props {
    rpc: RpcClient;
    ctx: SpindleFrontendContext;
    onClose(): void;
    onResize(width: number, height: number): void;
    onResizeEnd(): void;
    getSize(): { width: number; height: number };
}

export function SpikePanel({ rpc, ctx, onClose, onResize, onResizeEnd, getSize }: Props) {
    const [log, setLog] = useState<string[]>([]);
    const [streamText, setStreamText] = useState('');
    const [busy, setBusy] = useState<AbortController | null>(null);
    const [ghost, setGhost] = useState(false);

    const add = (line: string) => setLog((prev) => [...prev.slice(-40), line]);

    async function run(label: string, fn: () => Promise<unknown>) {
        const started = performance.now();
        try {
            const result = await fn();
            add(`${label}: ${JSON.stringify(result)?.slice(0, 600)} (${Math.round(performance.now() - started)} ms)`);
        } catch (error) {
            add(`${label} FAILED: ${(error as Error).message}`);
        }
    }

    async function stream() {
        const controller = new AbortController();
        setBusy(controller);
        setStreamText('');
        await run('stream', () =>
            rpc.call(
                'spike.stream',
                { prompt: 'Count from 1 to 40, one number per line.' },
                {
                    signal: controller.signal,
                    onChunk: (chunk: any) => {
                        if (chunk?.type === 'token') setStreamText((t) => t + chunk.token);
                    },
                },
            ),
        );
        setBusy(null);
    }

    function startResize(event: PointerEvent) {
        event.preventDefault();
        event.stopPropagation();
        const start = { x: event.clientX, y: event.clientY, ...getSize() };
        const move = (e: PointerEvent) => onResize(start.width + e.clientX - start.x, start.height + e.clientY - start.y);
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            onResizeEnd();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    }

    return (
        <div class={`lcp-window${ghost ? ' lcp-ghost' : ''}`}>
            <div class="lcp-header" data-drag-handle>
                <span class="lcp-title">Copilot (phase 0 test)</span>
                <button class="lcp-btn" onClick={() => setGhost((g) => !g)}>Ghost</button>
                <button class="lcp-btn" onClick={onClose}>✕</button>
            </div>
            <div class="lcp-body">
                <div class="lcp-row">
                    <button class="lcp-btn" onClick={() => run('ping', () => rpc.call('ping'))}>Ping</button>
                    <button class="lcp-btn" onClick={() => run('host', () => rpc.call('spike.host'))}>Host</button>
                    <button class="lcp-btn" onClick={() => run('fe-caps', async () => ctx.host?.capabilities)}>FE caps</button>
                    <button class="lcp-btn" onClick={() => run('data', () => rpc.call('spike.data'))}>Data</button>
                    <button
                        class="lcp-btn"
                        onClick={() =>
                            run('1MB', async () => ((await rpc.call<string>('spike.payload', { bytes: 1_000_000 })) ?? '').length)
                        }
                    >
                        1 MB
                    </button>
                    <button
                        class="lcp-btn"
                        onClick={() =>
                            run('5MB', async () => ((await rpc.call<string>('spike.payload', { bytes: 5_000_000 })) ?? '').length)
                        }
                    >
                        5 MB
                    </button>
                    {busy ? (
                        <button class="lcp-btn" onClick={() => busy.abort()}>Stop</button>
                    ) : (
                        <button class="lcp-btn" onClick={stream}>Stream</button>
                    )}
                </div>
                <pre class="lcp-stream">{streamText}</pre>
                <pre class="lcp-log">{log.join('\n')}</pre>
            </div>
            <div class="lcp-resize" onPointerDown={startResize as any} title="Resize" />
        </div>
    );
}
