// Hotkey strings such as 'Alt+Shift+C': parse and match against keyboard events (exact modifiers, as in ST-Copilot).

export interface Hotkey {
    alt: boolean;
    ctrl: boolean;
    shift: boolean;
    meta: boolean;
    /** Lower-case key name: a letter/digit, or a named key such as 'space', 'escape', 'f2'. */
    key: string;
}

export interface KeyEventLike {
    key: string;
    code?: string;
    altKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    repeat?: boolean;
}

const MODIFIERS: Record<string, keyof Omit<Hotkey, 'key'>> = {
    alt: 'alt',
    option: 'alt',
    ctrl: 'ctrl',
    control: 'ctrl',
    shift: 'shift',
    meta: 'meta',
    cmd: 'meta',
    command: 'meta',
};

const KEY_ALIASES: Record<string, string> = {
    esc: 'escape',
    space: ' ',
    spacebar: ' ',
    return: 'enter',
    del: 'delete',
};

/** Returns null for an empty or modifier-only string. */
export function parseHotkey(text: string): Hotkey | null {
    const parts = String(text ?? '')
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean);
    if (!parts.length) return null;
    const hotkey: Hotkey = { alt: false, ctrl: false, shift: false, meta: false, key: '' };
    parts.forEach((part, index) => {
        const lower = part.toLowerCase();
        const modifier = MODIFIERS[lower];
        if (modifier && index < parts.length - 1) hotkey[modifier] = true;
        else hotkey.key = KEY_ALIASES[lower] ?? lower;
    });
    return hotkey.key ? hotkey : null;
}

export function matchesHotkey(event: KeyEventLike, hotkey: Hotkey | null): boolean {
    if (!hotkey || event.repeat) return false;
    if (event.altKey !== hotkey.alt || event.ctrlKey !== hotkey.ctrl) return false;
    if (event.shiftKey !== hotkey.shift || event.metaKey !== hotkey.meta) return false;
    const key = hotkey.key;
    if (event.key?.toLowerCase() === key) return true;
    // Alt (and Shift) change event.key on many layouts, so letters and digits also match on the physical key.
    if (event.code && key.length === 1) {
        if (/[a-z]/.test(key)) return event.code === `Key${key.toUpperCase()}`;
        if (/[0-9]/.test(key)) return event.code === `Digit${key}`;
    }
    return false;
}

/** Convenience for a settings value: parses lazily and ignores a disabled hotkey. */
export function hotkeyMatcher(text: string, enabled: boolean): (event: KeyEventLike) => boolean {
    const parsed = enabled ? parseHotkey(text) : null;
    return (event) => matchesHotkey(event, parsed);
}

/** Build a hotkey string from a keydown while the user records a new binding; null for a lone modifier key. */
export function hotkeyFromEvent(event: KeyEventLike): string | null {
    if (['Alt', 'Control', 'Shift', 'Meta'].includes(event.key)) return null;
    const parts: string[] = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');
    let key = event.key;
    if (event.code?.startsWith('Key')) key = event.code.slice(3);
    else if (event.code?.startsWith('Digit')) key = event.code.slice(5);
    else if (key === ' ') key = 'Space';
    else if (key.length === 1) key = key.toUpperCase();
    parts.push(key);
    return parts.join('+');
}
