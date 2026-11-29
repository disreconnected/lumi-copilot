export const STYLES = `
.lcp-root { width: 100%; height: 100%; }
.lcp-window {
    position: relative; display: flex; flex-direction: column; width: 100%; height: 100%;
    box-sizing: border-box; overflow: hidden;
    background: var(--lumiverse-bg-elevated, #1e1e24); color: var(--lumiverse-text, #eee);
    border: 1px solid var(--lumiverse-border, #444); border-radius: var(--lumiverse-radius, 10px);
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
    font-family: var(--lumiverse-font-family, inherit); font-size: calc(13px * var(--lumiverse-font-scale, 1));
}
.lcp-window.lcp-ghost { opacity: 0.35; pointer-events: none; }
.lcp-window.lcp-ghost .lcp-header { pointer-events: auto; }
.lcp-header {
    display: flex; align-items: center; gap: 6px; padding: 6px 8px; cursor: move; user-select: none;
    border-bottom: 1px solid var(--lumiverse-border, #444); background: var(--lumiverse-fill-subtle, transparent);
}
.lcp-title { flex: 1; font-weight: 600; }
.lcp-body { flex: 1; display: flex; flex-direction: column; gap: 6px; padding: 8px; min-height: 0; overflow: auto; }
.lcp-row { display: flex; flex-wrap: wrap; gap: 4px; }
.lcp-btn {
    padding: 3px 8px; border-radius: 6px; cursor: pointer; font: inherit;
    background: var(--lumiverse-fill, #333); color: inherit; border: 1px solid var(--lumiverse-border, #444);
}
.lcp-btn:hover { border-color: var(--lumiverse-primary, #8af); }
.lcp-stream, .lcp-log { margin: 0; white-space: pre-wrap; word-break: break-word; font-size: 0.9em; }
.lcp-stream { max-height: 30%; overflow: auto; color: var(--lumiverse-text-muted, #aaa); }
.lcp-resize {
    position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize;
    background: linear-gradient(135deg, transparent 50%, var(--lumiverse-border, #666) 50%);
}
`;
