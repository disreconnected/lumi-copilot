// Picker, stats tab and attachments. Host modals live outside .lcp-window, so nothing here is scoped to it.
export const EXTRAS_CSS = `
/* ---- toolbar: picked messages ---- */
fieldset.lcp-ctx { margin: 0; padding: 0; border: 0; }
fieldset.lcp-ctx:disabled { opacity: 0.55; }
.lcp-ctx.lcp-picked .lcp-ctx-label { color: var(--lcp-accent); font-size: 0.82em; letter-spacing: 0.02em; white-space: nowrap; }
.lcp-pick { position: relative; display: inline-flex; flex: none; }
.lcp-pick-count {
    position: absolute; top: -1px; right: -2px; min-width: 15px; height: 15px; padding: 0 4px; border-radius: 99px; pointer-events: none;
    font-size: 0.72em; font-weight: 700; line-height: 15px; text-align: center; color: #fff; background: var(--lcp-accent); font-variant-numeric: tabular-nums;
}

/* ---- message picker (host modal) ---- */
.lcp-pk { display: flex; flex-direction: column; gap: 8px; min-height: 0; max-height: 640px; }
.lcp-pk-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.lcp-pk-last { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; }
.lcp-pk-n { width: 64px; padding: 3px 6px; }
.lcp-pk-note { margin: 0; padding: 6px 9px; border-radius: 8px; font-size: 0.92em; background: color-mix(in srgb, #e5b94e 14%, transparent); border: 1px solid color-mix(in srgb, #e5b94e 40%, transparent); }
.lcp-pk-list { flex: 1; min-height: 120px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; padding: 4px; border-radius: 10px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-pk-empty { margin: 16px; text-align: center; }
.lcp-pk-row {
    display: flex; align-items: flex-start; gap: 9px; padding: 6px 8px; border-radius: 8px; cursor: pointer; user-select: none;
    border: 1px solid transparent; content-visibility: auto; contain-intrinsic-size: auto 48px;
}
.lcp-pk-row:hover { background: var(--lcp-fill-2); }
.lcp-pk-row.lcp-selected { background: var(--lcp-accent-soft); border-color: color-mix(in srgb, var(--lcp-accent) 40%, transparent); }
.lcp-pk-cb { flex: none; display: grid; place-items: center; width: 18px; height: 18px; margin-top: 1px; border-radius: 5px; color: #fff; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }
.lcp-pk-row.lcp-selected .lcp-pk-cb { background: var(--lcp-accent); border-color: var(--lcp-accent); }
.lcp-pk-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.lcp-pk-meta { display: flex; align-items: center; gap: 8px; min-width: 0; }
.lcp-pk-idx { font-variant-numeric: tabular-nums; font-size: 0.85em; color: var(--lcp-muted); }
.lcp-pk-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.lcp-pk-row.lcp-user .lcp-pk-name { color: var(--lcp-accent); }
.lcp-pk-text { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--lcp-muted); font-size: 0.94em; }
.lcp-pk-row.lcp-selected .lcp-pk-text { color: var(--lcp-text); }
.lcp-pk-foot { display: flex; align-items: center; gap: 8px; }

/* ---- stats tab ---- */
.lcp-st-controls { display: flex; flex-direction: column; gap: 8px; }
.lcp-st-pills { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.lcp-st-pill-label { min-width: 48px; font-size: 0.85em; font-weight: 600; color: var(--lcp-muted); }
.lcp-st-pill { padding: 3px 11px; border-radius: 99px; cursor: pointer; font: inherit; font-size: 0.92em; color: var(--lcp-muted); background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-st-pill:hover { color: var(--lcp-text); }
.lcp-st-pill.lcp-active { color: var(--lcp-accent); background: var(--lcp-accent-soft); border-color: color-mix(in srgb, var(--lcp-accent) 50%, transparent); }
.lcp-st-none { padding: 18px 0; text-align: center; }
.lcp-st-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 8px; }
.lcp-st-card {
    --lcp-stat: var(--lcp-accent);
    display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; text-align: left; cursor: pointer; font: inherit; color: var(--lcp-text);
    border-radius: 10px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); border-left: 3px solid var(--lcp-stat);
}
.lcp-st-card:hover { background: var(--lcp-fill-2); }
.lcp-st-card.lcp-active { background: color-mix(in srgb, var(--lcp-stat) 14%, transparent); border-color: var(--lcp-stat); }
.lcp-st-card-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.lcp-st-card-val { font-size: 1.35em; font-weight: 700; font-variant-numeric: tabular-nums; }
.lcp-st-card-icon { display: inline-flex; color: var(--lcp-stat); opacity: 0.5; }
.lcp-st-card-label { font-size: 0.85em; color: var(--lcp-muted); }
.lcp-st-chart { position: relative; padding: 6px 4px 2px; border-radius: 10px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-st-chart svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
.lcp-st-grid { stroke: var(--lcp-border); stroke-width: 1; }
.lcp-st-axis { fill: var(--lcp-muted); font-size: 10px; font-family: inherit; }
.lcp-st-tip {
    position: absolute; z-index: 2; display: flex; flex-direction: column; align-items: center; padding: 3px 8px; border-radius: 7px; pointer-events: none;
    transform: translate(-50%, calc(-100% - 6px)); white-space: nowrap; font-size: 0.85em; background: var(--lcp-bg); border: 1px solid var(--lcp-border); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}
.lcp-st-danger { border-color: color-mix(in srgb, var(--lcp-danger) 40%, var(--lcp-border)); }
.lcp-st-danger-title { color: var(--lcp-danger) !important; }
.lcp-st-confirm { display: flex; flex-direction: column; gap: 8px; }
.lcp-st-confirm p { margin: 0; }

/* ---- attachments ---- */
.lcp-composer-wrap { flex: none; display: flex; flex-direction: column; }
.lcp-attach { align-self: flex-end; width: 34px; height: 38px; }
.lcp-att-bar { display: flex; gap: 8px; padding: 8px 10px 0; overflow-x: auto; scrollbar-width: thin; }
.lcp-att-item { position: relative; flex: none; }
.lcp-att-open { display: block; padding: 0; font: inherit; color: var(--lcp-text); cursor: pointer; border-radius: 9px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); overflow: hidden; }
.lcp-att-open:hover { border-color: var(--lcp-accent); }
.lcp-att-thumb { display: block; width: 56px; height: 56px; object-fit: cover; }
.lcp-att-file { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 72px; height: 56px; padding: 4px; }
.lcp-att-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.78em; color: var(--lcp-muted); }
.lcp-att-remove {
    position: absolute; top: -5px; right: -5px; display: grid; place-items: center; width: 18px; height: 18px; padding: 0; cursor: pointer; border-radius: 50%;
    color: var(--lcp-text); background: var(--lcp-bg); border: 1px solid var(--lcp-border);
}
.lcp-att-remove:hover:not(:disabled) { color: #fff; background: var(--lcp-danger); border-color: var(--lcp-danger); }
.lcp-att-remove:disabled { opacity: 0.4; cursor: default; }
.lcp-att-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.lcp-att-badge {
    display: inline-flex; align-items: center; gap: 5px; max-width: 100%; padding: 2px 9px; font: inherit; font-size: 0.88em; cursor: pointer; border-radius: 99px;
    color: var(--lcp-text); background: var(--lcp-fill-2); border: 1px solid var(--lcp-border);
}
.lcp-att-badge:hover { border-color: var(--lcp-accent); }
.lcp-att-badge span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.lcp-lightbox { z-index: 28; display: flex; align-items: center; justify-content: center; padding: 16px; overflow: hidden; background: rgba(0, 0, 0, 0.82); }
.lcp-lightbox-img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; transition: transform 0.18s ease; }
.lcp-lightbox-text {
    box-sizing: border-box; width: 100%; max-height: 100%; margin: 0; padding: 12px 14px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text;
    font-family: var(--lcp-mono); font-size: 0.9em; border-radius: 10px; background: var(--lcp-bg); border: 1px solid var(--lcp-border);
}
.lcp-lightbox-close { position: absolute; top: 10px; right: 10px; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; cursor: pointer; border-radius: 8px; color: #fff; background: rgba(255, 255, 255, 0.14); border: 0; }
.lcp-lightbox-close:hover { background: rgba(255, 255, 255, 0.26); }
`;
