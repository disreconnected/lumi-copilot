// Settings overlay, payload inspector, host settings tab.
export const SETTINGS_CSS = `
.lcp-settings { position: absolute; inset: 0; z-index: 15; display: flex; flex-direction: column; background: var(--lcp-surface); border-radius: inherit; }
.lcp-settings-bar { display: flex; align-items: center; gap: 8px; padding: 8px 10px; min-height: 46px; border-bottom: 1px solid var(--lcp-border); }
.lcp-settings-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; user-select: text; }
.lcp-settings-body { display: flex; flex-direction: column; gap: 14px; padding: 12px 12px 28px; }

.lcp-section { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lcp-section-head h3 { margin: 0; font-size: 0.82em; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--lcp-muted); }
.lcp-section-body { display: flex; flex-direction: column; gap: 10px; }
.lcp-section-body.lcp-flat { gap: 0; border-radius: 12px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); overflow: hidden; }

.lcp-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 12px; }
.lcp-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.lcp-field-text { display: flex; flex-direction: column; min-width: 0; }
.lcp-field-label { font-weight: 550; }
.lcp-field-hint { font-size: 0.88em; color: var(--lcp-muted); }
.lcp-field-control { min-width: 0; display: flex; align-items: center; justify-content: flex-end; }
.lcp-field-control .lcp-select { min-width: 150px; max-width: 220px; }
.lcp-field.lcp-stacked { grid-template-columns: minmax(0, 1fr); }
.lcp-field.lcp-stacked .lcp-field-control { justify-content: stretch; }
.lcp-field.lcp-stacked .lcp-field-control > * { width: 100%; }
.lcp-field.lcp-stacked .lcp-field-control .lcp-select { max-width: none; }

.lcp-override { padding: 10px 12px; border-bottom: 1px solid var(--lcp-border); border-left: 3px solid transparent; }
.lcp-override:last-child { border-bottom: 0; }
.lcp-override.lcp-overridden { border-left-color: var(--lcp-accent); background: var(--lcp-accent-soft); }
.lcp-override-tag { display: inline-flex; align-items: center; gap: 2px; }
.lcp-session-summary { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-session-summary > div { display: flex; flex-direction: column; min-width: 0; }

.lcp-btn-row { display: flex; flex-wrap: wrap; gap: 6px; }
.lcp-profile-row { display: flex; align-items: center; gap: 8px; }
.lcp-profile-row .lcp-select { flex: 1; min-width: 0; }
.lcp-profile-select { position: relative; flex: 1; min-width: 0; }
.lcp-dirty { position: absolute; top: 50%; right: 30px; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%; background: #e5b94e; pointer-events: none; }
.lcp-binding { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border-radius: 9px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-binding-text { display: flex; flex-direction: column; min-width: 0; }
.lcp-binding-text strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 550; }
.lcp-check-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; }

.lcp-qp-list { display: flex; flex-direction: column; gap: 8px; }
.lcp-qp-item { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-qp-item-head { display: flex; align-items: center; gap: 4px; }
.lcp-qp-item-head .lcp-input:nth-child(2) { flex: 1; min-width: 0; }
.lcp-qp-icon-input { width: 46px !important; flex: none; text-align: center; }

.lcp-inspector { display: flex; flex-direction: column; gap: 10px; min-height: 0; max-height: 640px; }
.lcp-inspector-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.lcp-inspector-body { overflow-y: auto; display: flex; flex-direction: column; gap: 8px; min-height: 0; padding-right: 2px; }
.lcp-payload { flex: none; border-radius: 9px; border: 1px solid var(--lcp-border); overflow: hidden; }
.lcp-payload-head { padding: 4px 10px; font-size: 0.78em; font-weight: 700; letter-spacing: 0.07em; color: var(--lcp-muted); background: var(--lcp-fill-2); }
.lcp-payload-system .lcp-payload-head { color: var(--lcp-accent); }
.lcp-payload .lcp-pre { padding: 9px 11px; max-height: 360px; overflow: auto; }
.lcp-inspector-body > .lcp-pre { padding: 9px 11px; border-radius: 9px; border: 1px solid var(--lcp-border); background: var(--lcp-fill); }

.lcp-hosttab { display: flex; flex-direction: column; gap: 14px; max-width: 560px; }
.lcp-hosttab p { margin: 0; }
`;
