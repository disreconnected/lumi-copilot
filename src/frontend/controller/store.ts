// A tiny observable store. `throttle: true` coalesces rapid updates (streaming tokens) into one notification.

export interface Store<S> {
    get(): S;
    set(patch: Partial<S>, options?: { throttle?: boolean }): void;
    subscribe(listener: () => void): () => void;
}

const THROTTLE_MS = 40;

/** `throttleMs`: read at each throttled update (low performance mode renders a stream less often, D50). */
export function createStore<S extends object>(initial: S, config: { throttleMs?: () => number } = {}): Store<S> {
    let state = initial;
    const listeners = new Set<() => void>();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const notify = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        for (const listener of [...listeners]) listener();
    };

    return {
        get: () => state,
        set(patch, options) {
            state = { ...state, ...patch };
            if (options?.throttle) {
                if (!timer) timer = setTimeout(notify, config.throttleMs?.() ?? THROTTLE_MS);
            } else {
                notify();
            }
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}
