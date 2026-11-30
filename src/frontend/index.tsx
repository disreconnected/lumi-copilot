import { render } from 'preact';
import type { SpindleFloatWidgetHandle, SpindleFrontendContext } from 'lumiverse-spindle-types';
import { createRpcClient } from './rpc-client';
import { SpikePanel } from './spike-panel';
import { STYLES } from './styles';

const DEFAULT_SIZE = { width: 420, height: 560 };
const MIN_SIZE = { width: 300, height: 260 };
const GEOMETRY_KEY = 'lumi_copilot.window';

interface Geometry {
    x: number;
    y: number;
    width: number;
    height: number;
}

function loadGeometry(): Geometry | null {
    try {
        const raw = localStorage.getItem(GEOMETRY_KEY);
        return raw ? (JSON.parse(raw) as Geometry) : null;
    } catch {
        return null;
    }
}

function saveGeometry(geometry: Geometry): void {
    try {
        localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry));
    } catch {
        /* storage full or blocked: geometry just isn't remembered */
    }
}

export function setup(ctx: SpindleFrontendContext) {
    const cleanups: Array<() => void> = [];
    const rpc = createRpcClient(ctx);
    cleanups.push(() => rpc.dispose());
    cleanups.push(ctx.dom.addStyle(STYLES));

    let widget: SpindleFloatWidgetHandle | null = null;
    let size = { ...DEFAULT_SIZE };

    function ensureWidget(): SpindleFloatWidgetHandle {
        if (widget) return widget;
        const saved = loadGeometry();
        size = saved ? { width: saved.width, height: saved.height } : { ...DEFAULT_SIZE };
        const initialPosition = saved
            ? { x: saved.x, y: saved.y }
            : { x: Math.max(12, window.innerWidth - size.width - 24), y: 80 };
        widget = ctx.ui.createFloatWidget({ ...size, initialPosition, chromeless: true, tooltip: 'Copilot' });
        widget.root.classList.add('lcp-root');
        // The host drags the widget from anywhere inside it; keep dragging to our header so text stays selectable.
        for (const type of ['pointerdown', 'mousedown', 'touchstart']) {
            widget.root.addEventListener(type, (event) => {
                if (!(event.target as Element | null)?.closest?.('[data-drag-handle]')) event.stopPropagation();
            });
        }
        const remember = () => {
            if (!widget) return;
            saveGeometry({ ...widget.getPosition(), ...size });
        };
        cleanups.push(widget.onDragEnd(remember));
        render(
            <SpikePanel
                rpc={rpc}
                ctx={ctx}
                onClose={() => widget?.setVisible(false)}
                onResize={(width, height) => {
                    size = { width: Math.max(MIN_SIZE.width, width), height: Math.max(MIN_SIZE.height, height) };
                    widget?.setSize(size.width, size.height);
                }}
                onResizeEnd={remember}
                getSize={() => size}
            />,
            widget.root,
        );
        cleanups.push(() => {
            if (widget) render(null, widget.root);
            widget?.destroy();
            widget = null;
        });
        return widget;
    }

    function toggle(): void {
        if (!widget) {
            ensureWidget(); // a new widget starts visible
            return;
        }
        widget.setVisible(!widget.isVisible());
    }

    const action = ctx.ui.registerInputBarAction({ id: 'lumi_copilot_open', label: 'Copilot', subtitle: 'Alt+Shift+C' });
    cleanups.push(action.onClick(toggle));
    cleanups.push(() => action.destroy());

    const onKey = (event: KeyboardEvent) => {
        if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyC') {
            event.preventDefault();
            toggle();
        }
    };
    document.addEventListener('keydown', onKey);
    cleanups.push(() => document.removeEventListener('keydown', onKey));

    // Debug handle for the phase 0 spike; removed afterwards.
    (window as any).__lumiCopilot = { ctx, rpc, toggle, getWidget: () => widget };
    cleanups.push(() => delete (window as any).__lumiCopilot);

    return () => {
        for (const cleanup of cleanups.reverse()) {
            try {
                cleanup();
            } catch {
                /* keep tearing down */
            }
        }
    };
}
