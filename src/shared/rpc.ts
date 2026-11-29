// Wire format between the frontend module and the backend worker.
// Every request carries an id; the backend answers with exactly one `res` for it,
// optionally preceded by `chunk` messages (streaming). `cancel` aborts a request.

export type FrontendToBackend =
    | { kind: 'req'; id: string; method: string; params?: unknown }
    | { kind: 'cancel'; id: string };

export type BackendToFrontend =
    | { kind: 'hello'; version: string }
    | { kind: 'res'; id: string; ok: true; result?: unknown }
    | { kind: 'res'; id: string; ok: false; error: string; aborted?: boolean }
    | { kind: 'chunk'; id: string; data: unknown }
    | { kind: 'event'; name: string; data?: unknown };

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

export function isFrontendToBackend(value: unknown): value is FrontendToBackend {
    if (!isObject(value) || typeof value.id !== 'string') return false;
    return (value.kind === 'req' && typeof value.method === 'string') || value.kind === 'cancel';
}

export function isBackendToFrontend(value: unknown): value is BackendToFrontend {
    if (!isObject(value)) return false;
    switch (value.kind) {
        case 'hello':
            return true;
        case 'res':
        case 'chunk':
            return typeof value.id === 'string';
        case 'event':
            return typeof value.name === 'string';
        default:
            return false;
    }
}

export function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    try {
        return JSON.stringify(error);
    } catch {
        return String(error);
    }
}

export function isAbortError(error: unknown): boolean {
    return error instanceof Error && (error.name === 'AbortError' || /abort/i.test(error.message));
}
