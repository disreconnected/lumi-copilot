// Tool cards, the ask_user box, the round indicator and the Memory Manager (host modals are scoped through .lcp-scope).
export const TOOLS_CSS = `
.lcp-spinner { flex: none; width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--lcp-border); border-top-color: var(--lcp-accent); animation: lcp-spin 0.8s linear infinite; }
@keyframes lcp-spin { to { transform: rotate(360deg); } }
.lcp-round { display: flex; align-items: center; gap: 7px; margin-top: 6px; color: var(--lcp-muted); font-size: 0.9em; }

/* ---- tool cards ---- */
.lcp-tc { margin: 6px 0; border-radius: 9px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); overflow: hidden; }
.lcp-tc-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border: 0; background: transparent; color: var(--lcp-text); font: inherit; text-align: left; cursor: pointer; }
.lcp-tc-head:hover { background: var(--lcp-fill-2); }
.lcp-tc-head > .lcp-icon { color: var(--lcp-accent); }
.lcp-tc-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 550; }
.lcp-tc-status { flex: none; font-size: 0.86em; color: var(--lcp-muted); }
.lcp-tc-done .lcp-tc-status { color: var(--lcp-ok); }
.lcp-tc-error .lcp-tc-status { color: var(--lcp-danger); }
.lcp-tc-skipped { opacity: 0.7; }
.lcp-tc-chev { flex: none; display: grid; color: var(--lcp-muted); transition: transform 0.12s; }
.lcp-tc.lcp-open .lcp-tc-chev { transform: rotate(90deg); }
.lcp-tc-body { display: flex; flex-direction: column; gap: 4px; padding: 6px 10px 10px; border-top: 1px solid var(--lcp-border); }
.lcp-tc-label { font-size: 0.78em; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--lcp-muted); }
.lcp-tc-pre { max-height: 240px; overflow: auto; padding: 7px 9px; border-radius: 7px; background: rgba(0, 0, 0, 0.22); border: 1px solid var(--lcp-border); }
.lcp-tc-pre.lcp-tc-errpre { color: var(--lcp-danger); border-color: color-mix(in srgb, var(--lcp-danger) 40%, var(--lcp-border)); }

/* ---- ask_user ---- */
.lcp-ask { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--lcp-accent) 45%, var(--lcp-border)); background: var(--lcp-accent-soft); }
.lcp-ask-context { font-style: italic; color: var(--lcp-muted); overflow-wrap: anywhere; }
.lcp-ask-question { font-weight: 600; overflow-wrap: anywhere; white-space: pre-wrap; }
.lcp-ask-input { min-height: 0; resize: vertical; }
.lcp-ask-submit { align-self: flex-end; }

/* ---- Memory Manager ---- */
.lcp-mem { display: flex; flex-direction: column; gap: 10px; min-height: 0; max-height: 680px; }
.lcp-mem-bar { display: flex; align-items: center; gap: 6px; }
.lcp-mem-form { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--lcp-accent) 40%, var(--lcp-border)); background: var(--lcp-fill); }
.lcp-mem-form .lcp-note { margin: 0; }
.lcp-mem-tree { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding-right: 2px; }
.lcp-mem-empty { margin: 16px 0; text-align: center; }
.lcp-mem-group { border-radius: 9px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }
.lcp-mem-group > summary { padding: 6px 10px; cursor: pointer; font-weight: 600; user-select: none; overflow-wrap: anywhere; }
.lcp-mem-group-body { display: flex; flex-direction: column; gap: 6px; padding: 0 8px 8px; }
.lcp-mem-item { display: flex; align-items: flex-start; gap: 8px; padding: 7px 9px; border-radius: 8px; background: var(--lcp-fill-2); }
.lcp-mem-item.lcp-disabled { opacity: 0.5; }
.lcp-mem-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.lcp-mem-key { font-weight: 600; overflow-wrap: anywhere; }
.lcp-mem-val { margin: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
.lcp-mem-long { cursor: pointer; }
.lcp-mem-meta { font-size: 0.82em; color: var(--lcp-muted); }
.lcp-mem-actions { flex: none; display: flex; align-items: center; gap: 4px; }
`;
