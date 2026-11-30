import { expect, test } from 'bun:test';
import { hotkeyFromEvent, hotkeyMatcher, matchesHotkey, parseHotkey, type KeyEventLike } from '../../src/frontend/lib/hotkeys';

const ev = (init: Partial<KeyEventLike> & { key: string }): KeyEventLike => ({
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    ...init,
});

test('parses modifiers and the key, case-insensitively', () => {
    expect(parseHotkey('Alt+Shift+C')).toEqual({ alt: true, shift: true, ctrl: false, meta: false, key: 'c' });
    expect(parseHotkey('ctrl + f')).toEqual({ alt: false, shift: false, ctrl: true, meta: false, key: 'f' });
    expect(parseHotkey('Cmd+Option+Space')).toEqual({ alt: true, shift: false, ctrl: false, meta: true, key: ' ' });
    expect(parseHotkey('Esc')?.key).toBe('escape');
    expect(parseHotkey('F2')?.key).toBe('f2');
});

test('rejects empty and modifier-only strings', () => {
    expect(parseHotkey('')).toBeNull();
    expect(parseHotkey('  ')).toBeNull();
    expect(parseHotkey('+')).toBeNull();
});

test('matches exactly: extra or missing modifiers do not match', () => {
    const hotkey = parseHotkey('Alt+Shift+C');
    expect(matchesHotkey(ev({ key: 'C', code: 'KeyC', altKey: true, shiftKey: true }), hotkey)).toBe(true);
    expect(matchesHotkey(ev({ key: 'C', code: 'KeyC', altKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(ev({ key: 'C', code: 'KeyC', altKey: true, shiftKey: true, ctrlKey: true }), hotkey)).toBe(false);
    expect(matchesHotkey(ev({ key: 'c', code: 'KeyC', shiftKey: true }), hotkey)).toBe(false);
});

test('letters match on the physical key when Alt changes event.key', () => {
    const hotkey = parseHotkey('Alt+Shift+G');
    expect(matchesHotkey(ev({ key: 'Dead', code: 'KeyG', altKey: true, shiftKey: true }), hotkey)).toBe(true);
    expect(matchesHotkey(ev({ key: 'Dead', code: 'KeyH', altKey: true, shiftKey: true }), hotkey)).toBe(false);
});

test('key repeat never matches', () => {
    expect(matchesHotkey(ev({ key: 'c', code: 'KeyC', altKey: true, shiftKey: true, repeat: true }), parseHotkey('Alt+Shift+C'))).toBe(false);
});

test('named keys match on event.key', () => {
    expect(matchesHotkey(ev({ key: 'F2', ctrlKey: true }), parseHotkey('Ctrl+F2'))).toBe(true);
    expect(matchesHotkey(ev({ key: ' ', code: 'Space', altKey: true }), parseHotkey('Alt+Space'))).toBe(true);
});

test('a disabled or invalid hotkey never matches', () => {
    expect(hotkeyMatcher('Alt+Shift+C', false)(ev({ key: 'c', code: 'KeyC', altKey: true, shiftKey: true }))).toBe(false);
    expect(hotkeyMatcher('', true)(ev({ key: 'c' }))).toBe(false);
    expect(hotkeyMatcher('Alt+Shift+C', true)(ev({ key: 'c', code: 'KeyC', altKey: true, shiftKey: true }))).toBe(true);
});

test('hotkeyFromEvent builds a normalized string and ignores lone modifiers', () => {
    expect(hotkeyFromEvent(ev({ key: 'Dead', code: 'KeyC', altKey: true, shiftKey: true }))).toBe('Alt+Shift+C');
    expect(hotkeyFromEvent(ev({ key: 'f', code: 'KeyF', ctrlKey: true }))).toBe('Ctrl+F');
    expect(hotkeyFromEvent(ev({ key: 'Shift', shiftKey: true }))).toBeNull();
    expect(hotkeyFromEvent(ev({ key: ' ', code: 'Space', altKey: true }))).toBe('Alt+Space');
    const round = parseHotkey(hotkeyFromEvent(ev({ key: 'Dead', code: 'KeyC', altKey: true, shiftKey: true }))!);
    expect(round).toEqual(parseHotkey('Alt+Shift+C'));
});
