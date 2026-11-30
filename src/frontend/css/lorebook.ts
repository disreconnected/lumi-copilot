// Proposal card, history lines, diff viewer and the Lorebook Manager (host modals are scoped through .lcp-scope).
export const LOREBOOK_CSS = `
.lcp-small-btn { padding: 3px 9px; font-size: 0.92em; }

/* ---- proposal card ---- */
.lcp-lbc { margin-top: 10px; display: flex; flex-direction: column; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--lcp-accent) 40%, var(--lcp-border)); background: var(--lcp-fill); overflow: hidden; }
.lcp-lbc-head { display: flex; align-items: center; gap: 7px; padding: 6px 8px 6px 10px; background: var(--lcp-accent-soft); }
.lcp-lbc-head strong { font-weight: 650; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbc-items { display: flex; flex-direction: column; }
.lcp-lbc-item { display: flex; flex-direction: column; gap: 5px; padding: 8px 10px; border-top: 1px solid var(--lcp-border); border-left: 3px solid transparent; }
.lcp-lbc-item:first-child { border-top: 0; }
.lcp-lbc-item.lcp-invalid { border-left-color: var(--lcp-danger); }
.lcp-lbc-top { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
.lcp-lbc-action { flex: none; padding: 0 7px; border-radius: 99px; font-size: 0.82em; font-weight: 650; line-height: 1.7; background: var(--lcp-fill-2); }
.lcp-act-add { color: var(--lcp-ok); } .lcp-act-delete { color: var(--lcp-danger); } .lcp-act-edit, .lcp-act-patch { color: var(--lcp-accent); }
.lcp-lbc-name { min-width: 0; flex: 0 1 auto; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.lcp-lbc-star { color: #e5b94e; flex: none; }
.lcp-lbc-btn { padding: 2px 8px; font-size: 0.92em; }
.lcp-lbc-diffbtn { padding: 2px 6px; }
.lcp-lbc-bookrow { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
.lcp-lbc-book { width: auto; max-width: 100%; min-width: 0; padding: 3px 7px; font-size: 0.92em; }
.lcp-lbc-note { font-size: 0.86em; color: var(--lcp-muted); }
.lcp-lbc-preview { padding: 5px 8px; border-radius: 7px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); font-size: 0.92em; white-space: pre-wrap; overflow-wrap: anywhere; cursor: pointer; }
.lcp-lbc-preview.lcp-expanded { max-height: 320px; overflow-y: auto; }
.lcp-lbc-keys { font-size: 0.88em; color: var(--lcp-muted); overflow-wrap: anywhere; }
.lcp-lbc-keys.lcp-dim { opacity: 0.6; }
.lcp-lbc-warning { display: block; width: 100%; padding: 4px 8px; text-align: left; font: inherit; font-size: 0.9em; cursor: pointer; border: 0; border-radius: 7px; color: var(--lcp-danger); background: color-mix(in srgb, var(--lcp-danger) 12%, transparent); overflow-wrap: anywhere; }
.lcp-lbc-panel { display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: 8px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-lbc-label { display: flex; flex-direction: column; gap: 3px; font-size: 0.88em; color: var(--lcp-muted); }
.lcp-lbc-label .lcp-input { color: var(--lcp-text); font-size: 1.04em; }
.lcp-lbc-patch { display: flex; flex-direction: column; gap: 6px; padding-bottom: 6px; border-bottom: 1px dashed var(--lcp-border); }
.lcp-lbc-toggles { display: flex; flex-wrap: wrap; gap: 6px 16px; }
.lcp-lbc-foot { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--lcp-border); }

/* ---- history lines ---- */
.lcp-history { margin: 0 4px; font-size: 0.88em; color: var(--lcp-muted); }
.lcp-history summary { cursor: pointer; user-select: none; padding: 2px 0; }
.lcp-history-list { margin: 2px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.lcp-history-list li { display: flex; gap: 6px; overflow-wrap: anywhere; }
.lcp-history-glyph { flex: none; width: 1em; text-align: center; }
.lcp-history-accepted { color: var(--lcp-ok); } .lcp-history-rejected { color: var(--lcp-danger); } .lcp-history-other { color: var(--lcp-muted); }

/* ---- diff viewer ---- */
.lcp-diff { display: flex; flex-direction: column; gap: 10px; min-height: 0; max-height: 640px; }
.lcp-diff .lcp-tabs { align-self: flex-start; }
.lcp-diff-body { overflow: auto; border-radius: 9px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); font-family: var(--lcp-mono); font-size: 0.9em; }
.lcp-diff-empty-note { margin: 0; padding: 14px; font-family: inherit; }
.lcp-diff-split { width: 100%; table-layout: fixed; border-collapse: collapse; }
.lcp-diff-split th { position: sticky; top: 0; padding: 4px 8px; text-align: left; font-family: var(--lumiverse-font-family, inherit); font-size: 0.86em; color: var(--lcp-muted); background: var(--lcp-fill-2); }
.lcp-diff-split td { width: 50%; padding: 1px 8px; vertical-align: top; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 1.45em; }
.lcp-diff-split td + td, .lcp-diff-split th + th { border-left: 1px solid var(--lcp-border); }
.lcp-diff-line { display: flex; gap: 6px; padding: 1px 8px; }
.lcp-diff-sign { flex: none; width: 1ch; color: var(--lcp-muted); user-select: none; }
.lcp-diff-text { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.lcp-diff-add { background: color-mix(in srgb, var(--lcp-ok) 16%, transparent); }
.lcp-diff-rem { background: color-mix(in srgb, var(--lcp-danger) 16%, transparent); }
.lcp-diff-none { background: var(--lcp-fill-2); }
.lcp-diff-hl { border-radius: 2px; }
.lcp-diff-add .lcp-diff-hl { background: color-mix(in srgb, var(--lcp-ok) 45%, transparent); }
.lcp-diff-rem .lcp-diff-hl { background: color-mix(in srgb, var(--lcp-danger) 45%, transparent); text-decoration: line-through; text-decoration-thickness: 1px; }

/* ---- Lorebook Manager ---- */
.lcp-lbm { display: flex; flex-direction: column; gap: 8px; min-height: 0; height: min(640px, 78vh); }
.lcp-lbm-bar { display: flex; }
.lcp-lbm-search { position: relative; flex: 1; display: flex; align-items: center; }
.lcp-lbm-search .lcp-icon { position: absolute; left: 9px; color: var(--lcp-muted); pointer-events: none; }
.lcp-lbm-search .lcp-input { padding-left: 28px; }
.lcp-lbm-body { flex: 1; min-height: 0; display: flex; flex-wrap: wrap; gap: 10px; overflow-y: auto; }
.lcp-lbm-books { flex: 1 1 200px; max-width: 260px; min-width: 180px; display: flex; flex-direction: column; min-height: 0; max-height: 100%; border-radius: 10px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }
.lcp-lbm-sidehead { display: flex; align-items: center; justify-content: space-between; padding: 6px 6px 6px 10px; border-bottom: 1px solid var(--lcp-border); }
.lcp-lbm-booklist { flex: 1; min-height: 0; overflow-y: auto; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
.lcp-lbm-empty { margin: 0; padding: 10px; text-align: center; }
.lcp-lbm-book { display: flex; align-items: stretch; gap: 4px; border-radius: 8px; }
.lcp-lbm-book.lcp-open { background: var(--lcp-accent-soft); }
.lcp-lbm-book:not(.lcp-open):hover { background: var(--lcp-fill-2); }
.lcp-lbm-tri { flex: none; align-self: center; width: 20px; height: 20px; margin-left: 4px; display: grid; place-items: center; padding: 0; cursor: pointer; border-radius: 5px; border: 1.5px solid var(--lcp-muted); background: transparent; color: #fff; }
.lcp-st-selected .lcp-lbm-tri { background: var(--lcp-accent); border-color: var(--lcp-accent); }
.lcp-st-excluded .lcp-lbm-tri { background: var(--lcp-danger); border-color: var(--lcp-danger); }
.lcp-st-excluded .lcp-lbm-bookname { text-decoration: line-through; opacity: 0.7; }
.lcp-lbm-bookmain { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; padding: 5px 6px; text-align: left; font: inherit; color: var(--lcp-text); background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
.lcp-lbm-bookname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbm-bookmeta { display: flex; align-items: center; gap: 6px; font-size: 0.84em; color: var(--lcp-muted); }
.lcp-src-character { color: var(--lcp-accent); } .lcp-src-persona { color: #e5b94e; } .lcp-src-chat { color: var(--lcp-ok); }
.lcp-lbm-main { flex: 3 1 320px; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 6px; max-height: 100%; }
.lcp-lbm-placeholder { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; border-radius: 10px; border: 1px dashed var(--lcp-border); }
.lcp-lbm-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; }
.lcp-lbm-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbm-naming { display: flex; gap: 6px; }
.lcp-lbm-entries { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; border-radius: 10px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); padding: 4px; }
.lcp-lbm-entry { display: flex; align-items: stretch; gap: 4px; border-radius: 8px; }
.lcp-lbm-entry:hover { background: var(--lcp-fill-2); }
.lcp-lbm-entry.lcp-inctx { box-shadow: inset 3px 0 0 var(--lcp-accent); }
.lcp-lbm-entry.lcp-disabled .lcp-lbm-entrymain { opacity: 0.5; }
.lcp-lbm-ind { flex: none; align-self: center; width: 26px; height: 26px; margin-left: 4px; padding: 0; font: inherit; font-weight: 700; cursor: pointer; border-radius: 6px; border: 1px solid var(--lcp-border); background: transparent; color: var(--lcp-muted); }
.lcp-ind-on { color: var(--lcp-ok); border-color: color-mix(in srgb, var(--lcp-ok) 55%, transparent); background: color-mix(in srgb, var(--lcp-ok) 12%, transparent); }
.lcp-ind-off { color: var(--lcp-danger); border-color: color-mix(in srgb, var(--lcp-danger) 55%, transparent); background: color-mix(in srgb, var(--lcp-danger) 12%, transparent); }
.lcp-ind-ctx { color: var(--lcp-accent); border-color: color-mix(in srgb, var(--lcp-accent) 55%, transparent); }
.lcp-lbm-entrymain { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; padding: 5px 6px; text-align: left; font: inherit; color: var(--lcp-text); background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
.lcp-lbm-entryname { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbm-entrykeys { font-size: 0.84em; color: var(--lcp-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbm-more { align-self: center; margin: 6px 0; }
.lcp-lbm-foot { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; padding-top: 6px; border-top: 1px solid var(--lcp-border); font-size: 0.88em; color: var(--lcp-muted); }
.lcp-lbm-notice { color: var(--lcp-text); }
.lcp-lbd { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; }
.lcp-lbd-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; }
.lcp-lbd-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-lbd-form { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding-right: 2px; }
.lcp-lbd-content { min-height: 160px; font-family: var(--lcp-mono); font-size: 0.92em; }
.lcp-lbd-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; }
.lcp-lbd-seg { display: inline-flex; gap: 4px; }
`;
