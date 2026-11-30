// Character edit, creation and chat edit cards reuse the lorebook card styles (css/lorebook.ts); this adds their extras
// and the Character Manager (host modal, scoped through .lcp-scope).
export const CHARACTERS_CSS = `
.lcp-lbc-body { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px; }
.lcp-lbc-hint { margin: 0; font-size: 0.9em; }
.lcp-lbc-patchhead { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.lcp-lbc-rangerow { display: flex; align-items: center; gap: 6px; }
.lcp-lbc-rangerow .lcp-number { width: 110px; text-align: left; }
.lcp-lbc-panel .lcp-number { text-align: left; }

/* ---- Character Manager ---- */
.lcp-cm { display: flex; flex-direction: column; gap: 8px; min-height: 0; height: min(640px, 78vh); }
.lcp-cm-body { flex: 1; min-height: 0; display: flex; flex-wrap: wrap; gap: 10px; overflow-y: auto; }
.lcp-cm-list { flex: 1 1 200px; max-width: 260px; min-width: 180px; display: flex; flex-direction: column; min-height: 0; max-height: 100%; border-radius: 10px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }
.lcp-cm-row { display: flex; align-items: center; gap: 4px; padding-right: 8px; border-radius: 8px; }
.lcp-cm-row.lcp-open { background: var(--lcp-accent-soft); }
.lcp-cm-row:not(.lcp-open):hover { background: var(--lcp-fill-2); }
.lcp-cm-row.lcp-excluded .lcp-cm-name { opacity: 0.55; }
.lcp-cm-rowmain { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 5px 6px; text-align: left; font: inherit; color: var(--lcp-text); background: transparent; border: 0; border-radius: 8px; cursor: pointer; }
.lcp-cm-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-cm-dirty { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #e5b94e; }
.lcp-cm-lock { flex: none; display: grid; place-items: center; color: var(--lcp-muted); }
.lcp-cm-check { flex: none; width: 16px; height: 16px; margin: 0; cursor: pointer; accent-color: var(--lcp-accent); }
.lcp-cm-avatar { flex: none; width: 28px; height: 28px; border-radius: 50%; object-fit: cover; background: var(--lcp-fill-2); }
.lcp-cm-avatar-blank { display: grid; place-items: center; font-weight: 650; color: var(--lcp-muted); }
.lcp-cm-main { flex: 3 1 320px; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 6px; max-height: 100%; }

.lcp-cd { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; }
.lcp-cd > .lcp-tabs { align-self: flex-start; }
.lcp-cd-banner { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }
.lcp-cd-banner .lcp-cm-avatar { width: 44px; height: 44px; }
.lcp-cd-title { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.lcp-cd-title strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1.08em; }
.lcp-cd-actions { display: flex; gap: 6px; }
.lcp-cd-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 2px; }
.lcp-cd-group { display: flex; flex-direction: column; gap: 10px; }
.lcp-cd-group h4 { margin: 0; font-size: 0.8em; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--lcp-muted); }
.lcp-cd-fieldhead { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.lcp-cd-tokens { font-size: 0.92em; font-variant-numeric: tabular-nums; }
.lcp-dirty-field .lcp-input { border-color: #e5b94e; }
.lcp-cd-ovlist { display: flex; flex-direction: column; border-radius: 10px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); overflow: hidden; }
.lcp-cd-ov { display: flex; flex-direction: column; gap: 6px; padding: 7px 10px; border-bottom: 1px solid var(--lcp-border); border-left: 3px solid transparent; }
.lcp-cd-ov:last-child { border-bottom: 0; }
.lcp-cd-ov.lcp-overridden { border-left-color: var(--lcp-accent); background: var(--lcp-accent-soft); }
.lcp-cd-ovrow { display: flex; align-items: center; gap: 8px; }
.lcp-cd-ovlabel { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; cursor: pointer; }
.lcp-cd-ovlabel input { width: 16px; height: 16px; margin: 0; accent-color: var(--lcp-accent); }
.lcp-cd-ovdefault { flex: none; font-size: 0.88em; }
.lcp-cd-pickernote { margin: 0; font-size: 0.9em; }
.lcp-cd-picker { display: flex; flex-direction: column; gap: 6px; padding: 6px 8px; border-radius: 8px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-cd-pickerhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lcp-cd-pickerlist { display: flex; flex-direction: column; gap: 4px; max-height: 160px; overflow-y: auto; }
.lcp-cd-greeting { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; overflow-wrap: anywhere; }
.lcp-cd-greeting input { flex: none; width: 15px; height: 15px; margin: 2px 0 0; accent-color: var(--lcp-accent); }
`;
