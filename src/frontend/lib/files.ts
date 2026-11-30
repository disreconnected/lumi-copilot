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

/** Open a file picker for one .json file and resolve with its parsed content (null when cancelled). */
export function pickJsonFile(): Promise<unknown | null> {
    return new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        document.body.appendChild(input);
        const done = () => input.remove();
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            done();
            if (!file) return resolve(null);
            try {
                resolve(JSON.parse(await file.text()));
            } catch {
                reject(new Error('Invalid session file.'));
            }
        });
        input.addEventListener('cancel', () => {
            done();
            resolve(null);
        });
        input.click();
    });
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
