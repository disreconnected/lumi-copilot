// File helpers for session export/import. Links are created OUTSIDE the widget root (on document.body) because
// Spindle blocks navigation from anchors inside extension roots.

export function safeFileName(name: string, fallback = 'session'): string {
    const cleaned = String(name ?? '')
        .replace(/[\/:*?"<>|\u0000-\u001f]+/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
    return cleaned || fallback;
}

export function downloadJson(fileName: string, data: unknown): void {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
        anchor.remove();
        URL.revokeObjectURL(url);
    }, 1000);
}

/** The picker still waiting for its dialog, if any (see pickFileList). */
let openPicker: { cancel(): void } | null = null;

/**
 * Open a file picker and resolve with the choice (empty when cancelled). The input lives on document.body, outside the
 * widget root. `change` and `cancel` settle it. A browser without the input `cancel` event gives no signal for a
 * dismissed dialog, so opening the next picker settles the previous one; at most one hidden input is ever left over.
 * (A focus-based timeout was tried and dropped: a `change` arriving late after focus lost the user's files.)
 */
export function pickFileList(accept: string, multiple: boolean): Promise<File[]> {
    openPicker?.cancel();
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = multiple;
        input.accept = accept;
        input.style.display = 'none';
        document.body.appendChild(input);
        const self = { cancel: () => finish([]) };
        let done = false;
        const finish = (files: File[]) => {
            if (done) return;
            done = true;
            if (openPicker === self) openPicker = null;
            input.remove();
            resolve(files);
        };
        input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
        input.addEventListener('cancel', () => finish([]));
        openPicker = self;
        input.click();
    });
}

/** Open a file picker for one .json file and resolve with its parsed content (null when cancelled). */
export async function pickJsonFile(): Promise<unknown | null> {
    const [file] = await pickFileList('.json,application/json', false);
    if (!file) return null;
    try {
        return JSON.parse(await file.text());
    } catch {
        throw new Error('Invalid session file.');
    }
}

export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch {
            ok = false;
        }
        area.remove();
        return ok;
    }
}
