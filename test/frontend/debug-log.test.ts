import { expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { buildDebugExport, changedKeys, createDebugLog, debugFileName, DEBUG_MAX, isOwnError, recordRpc, redactSettings } from '../../src/frontend/lib/debug-log';

test('the ring buffer keeps the newest 500 entries', () => {
    const log = createDebugLog();
    for (let i = 0; i < DEBUG_MAX + 25; i++) log.add('n', { i });
    const entries = log.entries();
    expect(entries).toHaveLength(DEBUG_MAX);
    expect(entries[0].data).toEqual({ i: 25 });
    expect(entries.at(-1)?.data).toEqual({ i: DEBUG_MAX + 24 });
    expect(typeof entries[0].ts).toBe('number');
    log.clear();
    expect(log.entries()).toEqual([]);
});

test('an entry without data has no data key', () => {
    const log = createDebugLog();
    log.add('x');
    expect('data' in log.entries()[0]).toBe(false);
});

test('rpc entries hold the method, duration and error text, and skip ping', () => {
    const log = createDebugLog();
    recordRpc({ method: 'ping', ms: 3 }, log);
    recordRpc({ method: 'settings.get', ms: 12.4 }, log);
    recordRpc({ method: 'generate.send', ms: 80, error: 'x'.repeat(1000) }, log);
    const [ok, failed] = log.entries();
    expect(log.entries()).toHaveLength(2);
    expect(ok.data).toEqual({ method: 'settings.get', ms: 12, ok: true });
    expect(failed.data?.ok).toBe(false);
    expect(String(failed.data?.error).length).toBeLessThan(400);
});

test('changedKeys names only the keys whose value changed', () => {
    const next = { ...DEFAULT_SETTINGS, opacity: 50, quickPrompts: [], charEditFields: { ...DEFAULT_SETTINGS.charEditFields, tags: false } };
    expect(changedKeys(DEFAULT_SETTINGS, next).sort()).toEqual(['charEditFields', 'opacity', 'quickPrompts']);
    expect(changedKeys(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS })).toEqual([]);
});

test('own errors are recognized by the bundle URL or the extension name', () => {
    const own = 'https://host.example/ext/lumi_copilot/frontend.js';
    expect(isOwnError({ stack: `Error: x\n    at f (${own}:10:5)` }, own)).toBe(true);
    expect(isOwnError({ filename: 'https://host.example/blob/abc-123' }, 'https://host.example/blob/abc-123?v=2')).toBe(true);
    expect(isOwnError({ filename: 'https://host.example/spindle/lumi-copilot/frontend.js' })).toBe(true);
    expect(isOwnError({ filename: 'https://host.example/app.js', stack: 'Error\n at app.js:1:1' }, own)).toBe(false);
    expect(isOwnError({})).toBe(false);
});

const SECRET = 'SENTINEL-prompt-text';

function secretSettings() {
    const prompts = {
        systemPrompt: SECRET,
        lorebookManagePrompt: SECRET,
        charEditPrompt: SECRET,
        chatEditPrompt: SECRET,
        memoryManagePrompt: SECRET,
        toolsSystemPrompt: SECRET,
        reasoningTrimStrings: SECRET,
    };
    return {
        ...DEFAULT_SETTINGS,
        ...prompts,
        connectionProfileId: 'conn-SENTINEL',
        promptPresets: { Mine: SECRET },
        quickPrompts: [{ id: 'q1', label: 'Label', icon: 'zap', text: SECRET }],
        quickPromptSets: { Set: [{ id: 'q2', label: 'L2', icon: 'zap', text: SECRET }] },
        profiles: { P: { ...prompts, connectionProfileId: 'conn-SENTINEL', maxTokens: 100 } },
    };
}

test('redaction replaces every prompt text with its length and hides the connection', () => {
    const settings = secretSettings();
    const redacted = redactSettings(settings);
    expect(JSON.stringify(redacted)).not.toContain('SENTINEL');
    expect(redacted.systemPrompt).toEqual({ length: SECRET.length });
    expect(redacted.promptPresets).toEqual({ Mine: { length: SECRET.length } });
    expect((redacted.quickPrompts as Array<{ text: unknown; label: string }>)[0]).toMatchObject({ label: 'Label', text: { length: SECRET.length } });
    expect((redacted.profiles as Record<string, Record<string, unknown>>).P.maxTokens).toBe(100);
    expect(redacted.opacity).toBe(DEFAULT_SETTINGS.opacity);
    expect(redacted.connectionProfileId).toBe('[set]');
    // the input is untouched
    expect(settings.systemPrompt).toBe(SECRET);
});

test('the default empty prompts become { length: 0 } and an unset connection stays empty', () => {
    const redacted = redactSettings(DEFAULT_SETTINGS);
    expect(redacted.systemPrompt).toEqual({ length: 0 });
    expect(redacted.connectionProfileId).toBe('');
});

test('the export holds the version, environment, redacted settings and both buffers', () => {
    const now = new Date(2026, 10, 30, 9, 5);
    const data = buildDebugExport({
        version: '0.1.0',
        userAgent: 'UA',
        viewport: { width: 1200, height: 800 },
        settings: secretSettings(),
        frontend: [{ ts: 1, type: 'rpc', data: { method: 'a', ms: 1, ok: true } }],
        backend: { error: 'timed out' },
        now,
    });
    expect(JSON.stringify(data)).not.toContain('SENTINEL');
    expect(data).toMatchObject({ version: '0.1.0', userAgent: 'UA', viewport: { width: 1200, height: 800 }, backend: { error: 'timed out' } });
    expect((data.frontend as unknown[]).length).toBe(1);
    const withBackend = buildDebugExport({ version: 'v', userAgent: '', viewport: { width: 1, height: 1 }, settings: {}, frontend: [], backend: { entries: [{ ts: 2, type: 'warn' }] }, now });
    expect(withBackend.backend).toEqual({ entries: [{ ts: 2, type: 'warn' }] });
});

test('the file name uses local time as yyyymmdd-hhmm', () => {
    expect(debugFileName(new Date(2026, 10, 30, 9, 5))).toBe('lumi-copilot-debug-20261130-0905.json');
});
