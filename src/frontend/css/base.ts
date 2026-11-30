// Window frame, header, buttons and form atoms. All selectors are scoped under .lcp-.
export const BASE_CSS = `
.lcp-root { width: 100%; height: 100%; }
.lcp-scope {
    --lcp-bg: var(--lumiverse-bg-elevated, #1c1c22);
    /* Lumiverse's surface colours are translucent; lay them over its opaque base so only the opacity setting shows the chat through. */
    --lcp-surface: linear-gradient(var(--lcp-bg), var(--lcp-bg)), var(--lumiverse-bg-opaque, #16141c);
    --lcp-text: var(--lumiverse-text, #e9e9ee);
    --lcp-muted: var(--lumiverse-text-muted, color-mix(in srgb, var(--lcp-text) 58%, transparent));
    --lcp-border: var(--lumiverse-border, rgba(255, 255, 255, 0.12));
    --lcp-fill: var(--lumiverse-fill-subtle, rgba(255, 255, 255, 0.04));
    --lcp-fill-2: var(--lumiverse-fill, rgba(255, 255, 255, 0.09));
    --lcp-accent: var(--lumiverse-primary, #8b7cf6);
    --lcp-accent-soft: color-mix(in srgb, var(--lcp-accent) 16%, transparent);
    --lcp-danger: var(--lumiverse-danger, #ef5b5b);
    --lcp-ok: var(--lumiverse-success, #4cc38a);
    --lcp-radius: min(var(--lumiverse-radius, 10px), 14px);
    --lcp-mono: var(--lumiverse-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    color: var(--lcp-text);
    font-family: var(--lumiverse-font-family, inherit);
    font-size: calc(13px * var(--lcp-font-scale, 1) * var(--lumiverse-font-scale, 1));
    line-height: 1.45;
}
.lcp-scope *, .lcp-scope *::before, .lcp-scope *::after { box-sizing: border-box; }
.lcp-scope :focus-visible { outline: 2px solid var(--lcp-accent); outline-offset: 1px; }

.lcp-window {
    position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden;
    background: var(--lcp-surface); border: 1px solid var(--lcp-border); border-radius: var(--lcp-radius);
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4);
}
.lcp-window.lcp-mobile { border-radius: 0; border: 0; padding-top: env(safe-area-inset-top, 0); padding-bottom: env(safe-area-inset-bottom, 0); }
.lcp-window.lcp-ghost { pointer-events: none; box-shadow: none; }
.lcp-window.lcp-ghost .lcp-header { pointer-events: auto; }
.lcp-content { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.lcp-spacer { flex: 1; }
.lcp-muted { color: var(--lcp-muted); }
.lcp-note { margin: 0 0 8px; font-size: 0.92em; }
.lcp-icon { flex: none; display: block; }
.lcp-error-text { color: var(--lcp-danger); }

.lcp-header {
    display: flex; align-items: center; gap: 4px; padding: 6px 8px; min-height: 42px; cursor: move; user-select: none;
    border-bottom: 1px solid var(--lcp-border); background: var(--lcp-fill);
}
.lcp-window.lcp-mobile .lcp-header { cursor: default; }
.lcp-logo { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; color: var(--lcp-accent); background: var(--lcp-accent-soft); flex: none; margin-right: 2px; }

.lcp-iconbtn {
    position: relative; display: inline-grid; place-items: center; width: 30px; height: 30px; padding: 0; flex: none;
    border: 0; border-radius: 8px; background: transparent; color: var(--lcp-muted); cursor: pointer; font: inherit;
    transition: background 0.12s, color 0.12s;
}
.lcp-iconbtn:hover:not(:disabled) { background: var(--lcp-fill-2); color: var(--lcp-text); }
.lcp-iconbtn.lcp-active { color: var(--lcp-accent); background: var(--lcp-accent-soft); }
.lcp-iconbtn.lcp-danger:hover:not(:disabled) { color: var(--lcp-danger); }
.lcp-iconbtn.lcp-small { width: 24px; height: 24px; border-radius: 6px; }
.lcp-iconbtn:disabled { opacity: 0.35; cursor: default; }
.lcp-dot { position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--lcp-accent); box-shadow: 0 0 0 2px var(--lcp-bg); }

.lcp-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 5px 11px; border-radius: 8px; cursor: pointer;
    font: inherit; color: var(--lcp-text); background: var(--lcp-fill-2); border: 1px solid var(--lcp-border);
    transition: background 0.12s, border-color 0.12s;
}
.lcp-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--lcp-accent) 60%, var(--lcp-border)); }
.lcp-btn:disabled { opacity: 0.4; cursor: default; }
.lcp-btn.lcp-primary { background: var(--lcp-accent); border-color: var(--lcp-accent); color: #fff; }
.lcp-btn.lcp-primary:hover:not(:disabled) { filter: brightness(1.08); }
.lcp-btn.lcp-ghostbtn { background: transparent; }
.lcp-btn.lcp-danger { color: var(--lcp-danger); }
.lcp-linkbtn {
    display: inline-flex; align-items: center; gap: 5px; padding: 4px 8px; border: 0; border-radius: 6px; background: transparent;
    color: var(--lcp-text); font: inherit; cursor: pointer;
}
.lcp-linkbtn:hover:not(:disabled) { background: var(--lcp-fill-2); }
.lcp-linkbtn:disabled { opacity: 0.35; cursor: default; }
.lcp-linkbtn.lcp-danger { color: var(--lcp-danger); }

.lcp-input {
    width: 100%; padding: 6px 9px; font: inherit; color: var(--lcp-text); background: var(--lcp-fill);
    border: 1px solid var(--lcp-border); border-radius: 8px; transition: border-color 0.12s;
}
.lcp-input:focus { outline: none; border-color: var(--lcp-accent); }
.lcp-input::placeholder { color: var(--lcp-muted); }
.lcp-textarea { resize: vertical; min-height: 60px; line-height: 1.45; }
.lcp-number { width: 92px; text-align: right; }
.lcp-select { appearance: auto; }
.lcp-select option { background: var(--lcp-bg); color: var(--lcp-text); }
.lcp-hotkey { text-align: center; cursor: pointer; font-family: var(--lcp-mono); }

.lcp-toggle { display: inline-flex; align-items: center; gap: 9px; cursor: pointer; user-select: none; }
.lcp-toggle input { position: absolute; opacity: 0; pointer-events: none; }
.lcp-toggle-track { position: relative; width: 32px; height: 18px; flex: none; border-radius: 9px; background: var(--lcp-fill-2); border: 1px solid var(--lcp-border); transition: background 0.15s; }
.lcp-toggle-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--lcp-muted); transition: transform 0.15s, background 0.15s; }
.lcp-toggle input:checked + .lcp-toggle-track { background: var(--lcp-accent); border-color: var(--lcp-accent); }
.lcp-toggle input:checked + .lcp-toggle-track::after { transform: translateX(14px); background: #fff; }
.lcp-toggle input:focus-visible + .lcp-toggle-track { outline: 2px solid var(--lcp-accent); outline-offset: 2px; }
.lcp-toggle.lcp-disabled { opacity: 0.45; cursor: default; }

.lcp-badge { display: inline-block; padding: 0 6px; border-radius: 99px; font-size: 0.78em; line-height: 1.6; background: var(--lcp-fill-2); color: var(--lcp-muted); }
.lcp-badge-accent { background: var(--lcp-accent-soft); color: var(--lcp-accent); }

.lcp-tabs { display: inline-flex; gap: 2px; padding: 2px; border-radius: 9px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-tab { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border: 0; border-radius: 7px; background: transparent; color: var(--lcp-muted); font: inherit; cursor: pointer; }
.lcp-tab:hover { color: var(--lcp-text); }
.lcp-tab.lcp-active { background: var(--lcp-fill-2); color: var(--lcp-text); }

.lcp-placeholder { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; }
.lcp-placeholder strong { font-size: 1.05em; }

.lcp-resize { position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; z-index: 5; touch-action: none;
    background: linear-gradient(135deg, transparent 55%, var(--lcp-muted) 55%, var(--lcp-muted) 62%, transparent 62%, transparent 72%, var(--lcp-muted) 72%, var(--lcp-muted) 79%, transparent 79%); opacity: 0.55; }
.lcp-resize:hover { opacity: 1; }

.lcp-toast { position: absolute; left: 12px; right: 12px; bottom: 12px; z-index: 30; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; border-radius: 10px;
    background: color-mix(in srgb, var(--lcp-danger) 22%, var(--lcp-bg)); border: 1px solid color-mix(in srgb, var(--lcp-danger) 45%, transparent); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); }
.lcp-toast.lcp-success { background: color-mix(in srgb, var(--lcp-ok) 22%, var(--lcp-bg)); border-color: color-mix(in srgb, var(--lcp-ok) 45%, transparent); }
.lcp-toast span { flex: 1; word-break: break-word; white-space: pre-line; }

.lcp-overlay { position: absolute; inset: 0; z-index: 25; }
.lcp-dialog-overlay { display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.5); }
.lcp-dialog { width: min(340px, 100%); display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 12px; background: var(--lcp-surface); border: 1px solid var(--lcp-border); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5); }
.lcp-dialog h3 { margin: 0; font-size: 1.05em; }
.lcp-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }

.lcp-pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: var(--lcp-mono); font-size: 0.9em; }

@media (prefers-reduced-motion: reduce) { .lcp-scope * { transition: none !important; animation: none !important; } }
.lcp-lowperf, .lcp-lowperf * { transition: none !important; animation: none !important; }
`;
