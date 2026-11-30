// The floating window: widget creation, header-only dragging, own resize handle, geometry, ghost mode, visibility.
import { render } from 'preact';
import type { SpindleFloatWidgetHandle, SpindleFrontendContext } from 'lumiverse-spindle-types';
import { App } from './components/app';
import { ControllerContext } from './components/context';
import type { Controller } from './controller';
import { primeAudio } from './lib/sounds';

const DEFAULT_SIZE = { width: 440, height: 600 };
const MIN_SIZE = { width: 320, height: 300 };
const GEOMETRY_KEY = 'lumi_copilot.window';

interface Geometry {
    x: number;
    y: number;
    width: number;
    height: number;
}

function loadGeometry(): Geometry | null {
    try {
        const raw = JSON.parse(localStorage.getItem(GEOMETRY_KEY) ?? 'null') as Partial<Geometry> | null;
        if (raw && [raw.x, raw.y, raw.width, raw.height].every((n) => typeof n === 'number' && Number.isFinite(n))) return raw as Geometry;
    } catch {
        /* storage blocked or corrupt: use the default geometry */
    }
    return null;
}

function saveGeometry(geometry: Geometry): void {
    try {
        localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry));
    } catch {
        /* geometry just isn't remembered */
    }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

export function createWindowManager(ctx: SpindleFrontendContext, controller: Controller) {
    const { store } = controller;
    const isMobile = store.get().isMobile;
    const cleanups: Array<() => void> = [];
    let widget: SpindleFloatWidgetHandle | null = null;
    let size = { ...DEFAULT_SIZE };
    let ghostTargets: HTMLElement[] = [];

    const isVisible = () => !!widget && widget.isVisible();

    /** Elements that must stop catching the mouse in ghost mode: our root, its content element, the host wrapper. */
    function collectGhostTargets(root: HTMLElement): HTMLElement[] {
        const wrapper = root.closest('[class*="_widget_"]') as HTMLElement | null;
        return [root, root.parentElement, wrapper].filter((el, index, all): el is HTMLElement => !!el && all.indexOf(el) === index);
    }

    function setGhost(on: boolean): void {
        for (const el of ghostTargets) el.style.pointerEvents = on ? 'none' : '';
        if (store.get().ghost !== on) controller.setUi({ ghost: on });
    }

    function remember(): void {
        if (!widget || isMobile) return;
        saveGeometry({ ...widget.getPosition(), ...size });
    }

    function startResize(event: PointerEvent): void {
        if (!widget) return;
        event.preventDefault();
        event.stopPropagation();
        const start = { x: event.clientX, y: event.clientY, ...size };
        const move = (e: PointerEvent) => {
            size = {
                width: clamp(start.width + e.clientX - start.x, MIN_SIZE.width, window.innerWidth - 8),
                height: clamp(start.height + e.clientY - start.y, MIN_SIZE.height, window.innerHeight - 8),
            };
            widget?.setSize(size.width, size.height);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            remember();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    }

    function ensureWidget(): SpindleFloatWidgetHandle {
        if (widget) return widget;
        if (isMobile) {
            widget = ctx.ui.createFloatWidget({ fullscreen: true, chromeless: true, tooltip: 'Copilot' });
        } else {
            const saved = loadGeometry();
            size = saved
                ? { width: clamp(saved.width, MIN_SIZE.width, window.innerWidth - 8), height: clamp(saved.height, MIN_SIZE.height, window.innerHeight - 8) }
                : { ...DEFAULT_SIZE };
            const initialPosition = saved
                ? { x: clamp(saved.x, 0, window.innerWidth - 80), y: clamp(saved.y, 0, window.innerHeight - 60) }
                : { x: Math.max(12, window.innerWidth - size.width - 24), y: 80 };
            widget = ctx.ui.createFloatWidget({ ...size, initialPosition, chromeless: true, tooltip: 'Copilot' });
        }
        const handle = widget;
        handle.root.classList.add('lcp-root');
        ghostTargets = collectGhostTargets(handle.root);
        // The host drags the widget from anywhere inside it; keep dragging to our header so text stays selectable.
        for (const type of ['pointerdown', 'mousedown', 'touchstart']) {
            handle.root.addEventListener(type, (event) => {
                if (!(event.target as Element | null)?.closest?.('[data-drag-handle]')) event.stopPropagation();
            });
        }
        // Audio may only start after a user gesture: the first press in the window readies the completion sound.
        handle.root.addEventListener('pointerdown', primeAudio, { capture: true, once: true });
        cleanups.push(handle.onDragEnd(remember));
        render(
            <ControllerContext.Provider value={controller}>
                <App resizable={!isMobile} onClose={hide} onToggleGhost={toggleGhost} onResizeStart={startResize} />
            </ControllerContext.Provider>,
            handle.root,
        );
        controller.setUi({ visible: true });
        controller.refreshChatInfo(0);
        return handle;
    }

    function show(): void {
        if (!store.get().settings.enabled) return;
        if (!widget) ensureWidget();
        else if (!widget.isVisible()) {
            widget.setVisible(true);
            controller.setUi({ visible: true });
            controller.refreshChatInfo(0);
        }
    }

    function hide(): void {
        if (!widget) return;
        setGhost(false);
        widget.setVisible(false);
        controller.setUi({ visible: false, settingsOpen: false });
        void controller.flushSettings();
    }

    function toggle(): void {
        if (isVisible()) hide();
        else show();
    }

    function toggleGhost(): void {
        if (!isVisible()) return;
        setGhost(!store.get().ghost);
    }

    // Keep the window on screen when the viewport shrinks.
    if (!isMobile) {
        const onResize = () => {
            if (!widget) return;
            const { x, y } = widget.getPosition();
            const nx = clamp(x, 0, window.innerWidth - 80);
            const ny = clamp(y, 0, window.innerHeight - 60);
            if (nx !== x || ny !== y) widget.moveTo(nx, ny);
        };
        window.addEventListener('resize', onResize);
        cleanups.push(() => window.removeEventListener('resize', onResize));
    }

    // Disabling Copilot hides the window.
    cleanups.push(
        store.subscribe(() => {
            if (!store.get().settings.enabled && isVisible()) hide();
        }),
    );

    function destroy(): void {
        for (const cleanup of cleanups.splice(0)) {
            try {
                cleanup();
            } catch {
                /* keep tearing down */
            }
        }
        for (const el of ghostTargets) el.style.pointerEvents = '';
        if (widget) {
            render(null, widget.root);
            widget.destroy();
            widget = null;
        }
    }

    return { show, hide, toggle, toggleGhost, isVisible, destroy, getWidget: () => widget };
}

export type WindowManager = ReturnType<typeof createWindowManager>;
