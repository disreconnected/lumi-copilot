// Search bar, sounds settings, debug export; mobile and low performance (lead's pass). Owner: search/sounds agent, then the lead.
export const POLISH_CSS = `
.lcp-searchbar {
    flex: none; display: flex; align-items: center; gap: 4px; padding: 5px 8px;
    border-bottom: 1px solid var(--lcp-border); background: var(--lcp-fill); color: var(--lcp-muted);
}
.lcp-searchbar .lcp-icon { margin: 0 2px; }
.lcp-search-input { flex: 1; min-width: 0; width: auto; padding: 4px 8px; }
.lcp-search-count { flex: none; min-width: 44px; text-align: center; font-size: 0.85em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lcp-search-word { font-weight: 700; font-size: 11px; line-height: 1; }

/* Search matches (CSS Custom Highlight API). Literal colours: the pseudo may not see the widget's custom properties. */
::highlight(lumi-copilot-search) { background-color: rgba(255, 213, 79, 0.4); }
::highlight(lumi-copilot-search-current) { background-color: rgba(255, 145, 0, 0.85); color: #111; }
/* Low performance mode (D50): no shadows or blur either (transitions and animations are off in base.ts). */
.lcp-lowperf, .lcp-lowperf * { box-shadow: none !important; backdrop-filter: none !important; text-shadow: none !important; }

/* Narrow window (D51): the layout keys on the window's own width, because the desktop window resizes. */
.lcp-window { container-type: inline-size; container-name: lcp-window; }
@container lcp-window (max-width: 400px) {
    .lcp-toolbar { flex-wrap: wrap; row-gap: 4px; }
    .lcp-ctx { flex: 1 1 100%; }
    .lcp-ctx-slider { flex: 1; min-width: 60px; }
    .lcp-sess-name { max-width: 110px; }
    .lcp-tabs { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
    .lcp-tab { flex: none; padding: 4px 9px; }
}
/* Host modals (managers, picker) sit outside the window: stack their side list over the main pane on a narrow screen. */
@media (max-width: 640px) {
    .lcp-cm-list, .lcp-lbm-books { flex-basis: 100%; max-width: none; max-height: 34vh; }
    .lcp-cm, .lcp-lbm { height: min(640px, 86vh); }
}
`;
