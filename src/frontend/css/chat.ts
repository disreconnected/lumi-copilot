// Session dropdown, toolbar, messages, composer.
export const CHAT_CSS = `
.lcp-sess { position: relative; min-width: 0; flex: 0 1 auto; }
.lcp-sess-trigger {
    display: inline-flex; align-items: center; gap: 7px; max-width: 100%; height: 30px; padding: 0 8px 0 10px; border-radius: 8px; cursor: pointer;
    font: inherit; font-weight: 600; color: var(--lcp-text); background: transparent; border: 1px solid transparent; transition: background 0.12s;
}
.lcp-sess-trigger:hover:not(:disabled), .lcp-sess-trigger.lcp-open { background: var(--lcp-fill-2); }
.lcp-sess-trigger:disabled { opacity: 0.6; cursor: default; }
.lcp-sess-name { min-width: 0; max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-sess-panel {
    position: absolute; top: calc(100% + 6px); left: 0; z-index: 20; width: 310px; max-width: calc(100vw - 32px); display: flex; flex-direction: column;
    border-radius: 12px; background: var(--lcp-surface); border: 1px solid var(--lcp-border); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5); cursor: default;
}
.lcp-sess-list { max-height: 240px; overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 2px; }
.lcp-sess-empty { padding: 12px; text-align: center; color: var(--lcp-muted); }
.lcp-sess-row { display: flex; align-items: center; gap: 4px; border-radius: 8px; }
.lcp-sess-row.lcp-active { background: var(--lcp-accent-soft); }
.lcp-sess-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--lcp-text); font: inherit; text-align: left; cursor: pointer; }
.lcp-sess-row:not(.lcp-active) .lcp-sess-main:hover { background: var(--lcp-fill-2); }
.lcp-sess-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--lcp-border); }
.lcp-sess-row.lcp-active .lcp-sess-dot { background: var(--lcp-accent); }
.lcp-sess-rowname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lcp-sess-count { color: var(--lcp-muted); font-variant-numeric: tabular-nums; font-size: 0.9em; }
.lcp-sess-actions { display: flex; flex-wrap: wrap; gap: 2px; padding: 6px; border-top: 1px solid var(--lcp-border); }

.lcp-toolbar { display: flex; align-items: center; gap: 2px; padding: 5px 8px; border-bottom: 1px solid var(--lcp-border); }
.lcp-ctx { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1 1 auto; max-width: 340px; }
.lcp-ctx-label { font-size: 0.78em; font-weight: 700; letter-spacing: 0.06em; color: var(--lcp-muted); cursor: help; }
.lcp-ctx.lcp-overridden .lcp-ctx-label { color: var(--lcp-accent); }
.lcp-ctx.lcp-overridden .lcp-ctx-number { border-color: var(--lcp-accent); }
.lcp-ctx-slider { flex: 1; min-width: 60px; }
.lcp-ctx-slider .lcp-slider-value { display: none; }
.lcp-ctx-number { width: 54px; padding: 3px 5px; font-variant-numeric: tabular-nums; }
.lcp-slider { display: flex; align-items: center; gap: 10px; width: 100%; }
.lcp-slider input[type=range] { flex: 1; min-width: 0; accent-color: var(--lcp-accent); margin: 0; }
.lcp-slider-value { min-width: 3.4em; text-align: right; font-variant-numeric: tabular-nums; color: var(--lcp-muted); }

.lcp-messages-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.lcp-messages { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 12px 10px 8px; display: flex; flex-direction: column; gap: 12px; user-select: text; scroll-behavior: auto; }
.lcp-empty { margin: auto; max-width: 280px; display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; color: var(--lcp-muted); }
.lcp-empty .lcp-icon { color: var(--lcp-accent); opacity: 0.8; }
.lcp-empty strong { color: var(--lcp-text); font-size: 1.05em; }
.lcp-jump { position: absolute; right: 14px; bottom: 10px; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 50%; cursor: pointer; color: var(--lcp-text); background: var(--lcp-fill-2); border: 1px solid var(--lcp-border); box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35); }

.lcp-msg { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.lcp-msg.lcp-user { align-items: flex-end; }
.lcp-bubble { max-width: 100%; min-width: 0; padding: 9px 12px; border-radius: 12px; overflow-wrap: anywhere; }
.lcp-user .lcp-bubble { max-width: 88%; background: var(--lcp-accent-soft); border: 1px solid color-mix(in srgb, var(--lcp-accent) 30%, transparent); border-bottom-right-radius: 4px; }
.lcp-assistant .lcp-bubble { width: 100%; background: var(--lcp-fill); border: 1px solid var(--lcp-border); border-bottom-left-radius: 4px; }
.lcp-text { white-space: pre-wrap; }
.lcp-msg-error { margin-top: 8px; padding: 6px 9px; border-radius: 8px; font-size: 0.92em; color: var(--lcp-danger); background: color-mix(in srgb, var(--lcp-danger) 12%, transparent); }
.lcp-starred .lcp-bubble { border-color: color-mix(in srgb, #e5b94e 55%, transparent); }
.lcp-starred-btn { color: #e5b94e !important; }

.lcp-msg-foot { display: flex; align-items: center; gap: 8px; padding: 0 4px; min-height: 24px; color: var(--lcp-muted); font-size: 0.85em; }
.lcp-time { font-variant-numeric: tabular-nums; }
.lcp-swipes { display: inline-flex; align-items: center; gap: 2px; font-variant-numeric: tabular-nums; }
.lcp-actions { display: inline-flex; gap: 0; opacity: 0.5; transition: opacity 0.12s; }
.lcp-msg:hover .lcp-actions, .lcp-actions:focus-within { opacity: 1; }
@media (hover: none) { .lcp-actions { opacity: 1; } }

.lcp-md > :first-child { margin-top: 0; }
.lcp-md > :last-child { margin-bottom: 0; }
.lcp-md p { margin: 0 0 0.65em; }
.lcp-md h1, .lcp-md h2, .lcp-md h3, .lcp-md h4, .lcp-md h5, .lcp-md h6 { margin: 0.9em 0 0.4em; line-height: 1.3; font-weight: 650; }
.lcp-md h1 { font-size: 1.3em; } .lcp-md h2 { font-size: 1.2em; } .lcp-md h3 { font-size: 1.1em; } .lcp-md h4, .lcp-md h5, .lcp-md h6 { font-size: 1em; }
.lcp-md ul, .lcp-md ol { margin: 0 0 0.65em; padding-left: 1.4em; }
.lcp-md li { margin: 0.15em 0; }
.lcp-md li > p { margin: 0; }
.lcp-md a { color: var(--lcp-accent); text-decoration: underline; text-underline-offset: 2px; }
.lcp-md code { padding: 1px 5px; border-radius: 5px; font-family: var(--lcp-mono); font-size: 0.9em; background: var(--lcp-fill-2); }
.lcp-md pre { margin: 0 0 0.7em; padding: 10px 12px; overflow-x: auto; border-radius: 8px; background: rgba(0, 0, 0, 0.28); border: 1px solid var(--lcp-border); }
.lcp-md pre code { padding: 0; background: none; font-size: 0.88em; white-space: pre; }
.lcp-md blockquote { margin: 0 0 0.65em; padding: 2px 0 2px 12px; border-left: 3px solid var(--lcp-accent); color: var(--lcp-muted); }
.lcp-md hr { border: 0; border-top: 1px solid var(--lcp-border); margin: 0.9em 0; }
.lcp-md table { display: block; max-width: 100%; overflow-x: auto; margin: 0 0 0.7em; border-collapse: collapse; }
.lcp-md th, .lcp-md td { padding: 4px 9px; border: 1px solid var(--lcp-border); text-align: left; }
.lcp-md th { background: var(--lcp-fill-2); font-weight: 600; }

.lcp-reasoning { margin: 0 0 8px; border-radius: 8px; background: var(--lcp-fill); border: 1px solid var(--lcp-border); }
.lcp-reasoning summary { padding: 5px 10px; cursor: pointer; color: var(--lcp-muted); font-size: 0.9em; user-select: none; }
.lcp-reasoning .lcp-md { padding: 2px 10px 8px; color: var(--lcp-muted); font-size: 0.94em; max-height: 260px; overflow-y: auto; }

.lcp-edit { display: flex; flex-direction: column; gap: 8px; }
.lcp-edit .lcp-textarea { min-height: 80px; max-height: 320px; resize: none; }
.lcp-edit-actions { display: flex; flex-wrap: wrap; gap: 6px; }

.lcp-typing { display: inline-flex; gap: 4px; padding: 5px 0; }
.lcp-typing span { width: 6px; height: 6px; border-radius: 50%; background: var(--lcp-muted); animation: lcp-bounce 1.2s infinite ease-in-out; }
.lcp-typing span:nth-child(2) { animation-delay: 0.15s; } .lcp-typing span:nth-child(3) { animation-delay: 0.3s; }
@keyframes lcp-bounce { 0%, 80%, 100% { opacity: 0.25; transform: translateY(0); } 40% { opacity: 1; transform: translateY(-3px); } }
.lcp-cursor { display: inline-block; width: 7px; height: 1em; margin-left: 2px; vertical-align: text-bottom; border-radius: 1px; background: var(--lcp-accent); animation: lcp-blink 1s steps(2) infinite; }
@keyframes lcp-blink { 50% { opacity: 0; } }

.lcp-qp-bar { display: flex; gap: 6px; padding: 6px 10px 0; overflow-x: auto; scrollbar-width: none; flex: none; }
.lcp-qp-bar::-webkit-scrollbar { display: none; }
.lcp-qp-chip { display: inline-flex; align-items: center; gap: 6px; flex: none; padding: 4px 11px; border-radius: 99px; cursor: pointer; font: inherit; color: var(--lcp-text); background: var(--lcp-fill); border: 1px solid var(--lcp-border); white-space: nowrap; transition: border-color 0.12s, background 0.12s; }
.lcp-qp-chip:hover:not(:disabled) { border-color: var(--lcp-accent); background: var(--lcp-accent-soft); }
.lcp-qp-chip:disabled { opacity: 0.45; cursor: default; }

.lcp-composer { display: flex; align-items: flex-end; gap: 8px; padding: 8px 10px 10px; }
.lcp-composer-input { flex: 1; min-height: 38px; max-height: 180px; resize: none; padding: 8px 11px; line-height: 1.4; border-radius: 12px; overflow-y: auto; }
.lcp-composer-input:disabled { opacity: 0.6; }
.lcp-send { flex: none; width: 38px; height: 38px; display: grid; place-items: center; border: 0; border-radius: 12px; cursor: pointer; color: #fff; background: var(--lcp-accent); transition: filter 0.12s, opacity 0.12s; }
.lcp-send:hover:not(:disabled) { filter: brightness(1.1); }
.lcp-send:disabled { opacity: 0.35; cursor: default; }
.lcp-send.lcp-stop { background: var(--lcp-danger); }
`;
