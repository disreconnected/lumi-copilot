// The "Stats" settings tab (D45): totals per metric and a bar chart over time, for Global, this character or this chat.
import { useEffect, useRef, useState } from 'preact/hooks';
import { errorMessage } from '../../shared/rpc';
import { formatStat, statBuckets, statTotals, type StatPeriod } from '../../shared/stats';
import type { StatDays, StatsView } from '../../shared/types';
import { CHART, chartModel, slotAt, STAT_META } from '../lib/stats-chart';
import { useAppState, useController } from './context';
import { Icon } from './icons';

type Scope = 'g' | 'c' | 'ch';

const SCOPES: Array<[Scope, string]> = [['g', 'Global'], ['c', 'Character'], ['ch', 'Chat']];
const PERIODS: Array<[StatPeriod, string]> = [['day', '30 Days'], ['week', '12 Weeks'], ['month', '12 Mo'], ['year', 'All Years']];
/** The delay before the reset confirm can be accepted, as in the original. */
const CONFIRM_DELAY_S = 3;

interface View {
    scope: Scope;
    period: StatPeriod;
    metric: number;
}
/** The choices outlive the tab, as in the original. */
let remembered: View = { scope: 'g', period: 'day', metric: 0 };

function Pills<T extends string>(props: { label: string; items: Array<[T, string]>; value: T; onChange(value: T): void }) {
    return (
        <div class="lcp-st-pills" role="group" aria-label={props.label}>
            <span class="lcp-st-pill-label">{props.label}</span>
            {props.items.map(([value, text]) => (
                <button type="button" key={value} class={`lcp-st-pill${props.value === value ? ' lcp-active' : ''}`} aria-pressed={props.value === value} onClick={() => props.onChange(value)}>
                    {text}
                </button>
            ))}
        </div>
    );
}

function BarChart({ buckets, metric }: { buckets: Array<{ label: string; vals: number[] }>; metric: number }) {
    const meta = STAT_META[metric];
    const { W, H, PL, PR } = CHART;
    const model = chartModel(buckets, metric, formatStat);
    const [hover, setHover] = useState(-1);
    const bar = model.bars[hover];
    const move = (event: PointerEvent) => {
        const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
        setHover(slotAt(buckets.length, ((event.clientX - rect.left) / rect.width) * W));
    };
    return (
        <div class="lcp-st-chart">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${meta.label} over time`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(-1)}>
                {model.yTicks.map((tick) => (
                    <g key={tick.y}>
                        <line class="lcp-st-grid" x1={PL} x2={W - PR} y1={tick.y} y2={tick.y} />
                        <text class="lcp-st-axis" x={PL - 4} y={tick.y + 3} text-anchor="end">{tick.label}</text>
                    </g>
                ))}
                {model.bars.map((b) => (
                    <rect key={b.index} class="lcp-st-bar" x={b.x} y={b.y} width={b.width} height={b.height} rx={2} fill={meta.color} opacity={hover === b.index ? 1 : 0.78} />
                ))}
                {model.xLabels.map((label) => (
                    <text key={label.x} class="lcp-st-axis" x={label.x} y={H - 8} text-anchor="middle">{label.label}</text>
                ))}
            </svg>
            {bar && (
                <div class="lcp-st-tip" style={{ left: `${Math.min(86, Math.max(14, (bar.cx / W) * 100))}%`, top: `${(bar.y / H) * 100}%` }}>
                    <span class="lcp-muted">{bar.label}</span>
                    <strong style={{ color: meta.color }}>{formatStat(bar.value)}</strong>
                </div>
            )}
        </div>
    );
}

/** Inline replacement for a confirm dialog that cannot be accepted for the first seconds. */
function ResetConfirm({ onConfirm, onCancel }: { onConfirm(): void; onCancel(): void }) {
    const [left, setLeft] = useState(CONFIRM_DELAY_S);
    useEffect(() => {
        if (left <= 0) return;
        const timer = setTimeout(() => setLeft(left - 1), 1000);
        return () => clearTimeout(timer);
    }, [left]);
    return (
        <div class="lcp-st-confirm" role="alertdialog" aria-label="Reset statistics">
            <p>Delete ALL collected statistics permanently? This cannot be undone.</p>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn lcp-ghostbtn" onClick={onCancel}>Cancel</button>
                <button type="button" class="lcp-btn lcp-danger" disabled={left > 0} onClick={onConfirm}>
                    {left > 0 ? `Delete (${left})` : 'Delete'}
                </button>
            </div>
        </div>
    );
}

export function StatsTab() {
    const controller = useController();
    const { chatId } = useAppState();
    const [view, setViewState] = useState<View>(remembered);
    const [stats, setStats] = useState<StatsView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    const seq = useRef(0);

    const setView = (patch: Partial<View>) => {
        remembered = { ...remembered, ...patch };
        setViewState(remembered);
    };

    const load = () => {
        if (!chatId) return;
        const mine = ++seq.current;
        controller.loadStats(chatId).then(
            (result) => mine === seq.current && (setStats(result), setError(null)),
            (e) => mine === seq.current && setError(errorMessage(e)),
        );
    };
    useEffect(() => {
        setStats(null);
        load();
        return () => {
            seq.current += 1;
        };
    }, [chatId]);

    const reset = async () => {
        setConfirming(false);
        if (!(await controller.resetStats())) return;
        controller.env.toast('Statistics cleared.', 'success');
        load();
    };

    if (!chatId) return <div class="lcp-settings-body"><p class="lcp-muted">Open a chat to see its statistics.</p></div>;

    const days: StatDays | null | undefined = stats ? stats[view.scope] : undefined;
    // Group chats have no single character: the Character scope has nothing to show (D45).
    const noCharacter = !!stats && view.scope === 'c' && stats.c === null;

    let body;
    if (error) body = <p class="lcp-error-text">{error}</p>;
    else if (!stats) body = <p class="lcp-muted">Loading...</p>;
    else if (noCharacter || !days) body = <p class="lcp-muted lcp-st-none">This chat has no single character</p>;
    else {
        const totals = statTotals(days);
        const buckets = statBuckets(days, view.period, new Date());
        body = (
            <>
                <div class="lcp-st-cards">
                    {STAT_META.map((meta, index) => (
                        <button
                            type="button"
                            key={meta.key}
                            class={`lcp-st-card${view.metric === index ? ' lcp-active' : ''}`}
                            style={{ '--lcp-stat': meta.color } as Record<string, string>}
                            aria-pressed={view.metric === index}
                            onClick={() => setView({ metric: index })}
                        >
                            <span class="lcp-st-card-top">
                                <span class="lcp-st-card-val">{formatStat(totals[index] ?? 0)}</span>
                                <span class="lcp-st-card-icon"><Icon name={meta.icon} size={16} /></span>
                            </span>
                            <span class="lcp-st-card-label">{meta.label}</span>
                        </button>
                    ))}
                </div>
                <BarChart buckets={buckets} metric={view.metric} />
            </>
        );
    }

    return (
        <div class="lcp-settings-body">
            <div class="lcp-st-controls">
                <Pills label="Scope" items={SCOPES} value={view.scope} onChange={(scope) => setView({ scope })} />
                <Pills label="Period" items={PERIODS} value={view.period} onChange={(period) => setView({ period })} />
            </div>
            {body}
            <section class="lcp-section lcp-st-danger">
                <header class="lcp-section-head">
                    <h3 class="lcp-st-danger-title">Danger zone</h3>
                </header>
                {confirming ? (
                    <ResetConfirm onConfirm={() => void reset()} onCancel={() => setConfirming(false)} />
                ) : (
                    <div class="lcp-btn-row">
                        <button type="button" class="lcp-btn lcp-danger" onClick={() => setConfirming(true)}>
                            <Icon name="trash" size={14} /> Reset statistics
                        </button>
                    </div>
                )}
            </section>
        </div>
    );
}
