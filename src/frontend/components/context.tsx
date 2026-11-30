import { createContext } from 'preact';
import { useContext, useLayoutEffect, useReducer, useRef } from 'preact/hooks';
import type { Controller } from '../controller';
import type { AppState } from '../controller/types';

export const ControllerContext = createContext<Controller>(null as unknown as Controller);

export const useController = (): Controller => useContext(ControllerContext);

/** The whole app state; re-renders on every store change (updates while streaming are throttled by the store). */
export function useAppState(): AppState {
    const controller = useController();
    const [, bump] = useReducer((n: number) => n + 1, 0);
    const rendered = useRef<AppState | null>(null);
    rendered.current = controller.store.get();
    // Layout effect + re-check: a store change between render and subscription must not be missed.
    useLayoutEffect(() => {
        const unsubscribe = controller.store.subscribe(() => bump(0));
        if (controller.store.get() !== rendered.current) bump(0);
        return unsubscribe;
    }, [controller]);
    return rendered.current;
}
