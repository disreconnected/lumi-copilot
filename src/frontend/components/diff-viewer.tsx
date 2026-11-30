// Diff viewer in a host modal: Split (default) and Unified tabs over shared/diff.ts (spec §3.6).
import { useState } from 'preact/hooks';
import { computeLineDiff, splitRows, unifiedRows, type Segment } from '../../shared/diff';
import type { Controller } from '../controller';
import { openHostModal } from './host-modal';

export interface DiffRequest {
    title: string;
    original: string;
    modified: string;
}

export function openDiffModal(controller: Controller, request: DiffRequest): void {
    openHostModal(controller, { title: request.title, width: 900, maxHeight: 720 }, () => (
        <DiffView original={request.original} modified={request.modified} />
    ));
}

function Segments({ segments }: { segments: Segment[] }) {
    return (
        <>
            {segments.map((segment, index) =>
                segment.changed ? (
                    <span class="lcp-diff-hl" key={index}>{segment.text}</span>
                ) : (
                    segment.text
                ),
            )}
        </>
    );
}

const SIGNS = { added: '+', removed: '-', unchanged: ' ' } as const;
const UNIFIED_CLASS = { added: 'lcp-diff-add', removed: 'lcp-diff-rem', unchanged: 'lcp-diff-ctx' } as const;

export function DiffView({ original, modified }: { original: string; modified: string }) {
    const [tab, setTab] = useState<'split' | 'unified'>('split');
    const lines = computeLineDiff(original, modified);
    const rows = tab === 'split' ? splitRows(original, modified) : [];
    const unified = tab === 'unified' ? unifiedRows(lines) : [];
    const empty = lines.length === 0;

    return (
        <div class="lcp-diff">
            <div class="lcp-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={tab === 'split'} class={`lcp-tab${tab === 'split' ? ' lcp-active' : ''}`} onClick={() => setTab('split')}>Split</button>
                <button type="button" role="tab" aria-selected={tab === 'unified'} class={`lcp-tab${tab === 'unified' ? ' lcp-active' : ''}`} onClick={() => setTab('unified')}>Unified</button>
            </div>
            <div class="lcp-diff-body">
                {empty ? (
                    <p class="lcp-muted lcp-diff-empty-note">No changes to display</p>
                ) : tab === 'split' ? (
                    <table class="lcp-diff-split">
                        <thead>
                            <tr>
                                <th scope="col">Original</th>
                                <th scope="col">Modified</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row, index) => (
                                <tr key={index}>
                                    <td class={row.left ? (row.type === 'changed' ? 'lcp-diff-rem' : 'lcp-diff-ctx') : 'lcp-diff-none'}>
                                        {row.left && <Segments segments={row.left} />}
                                    </td>
                                    <td class={row.right ? (row.type === 'changed' ? 'lcp-diff-add' : 'lcp-diff-ctx') : 'lcp-diff-none'}>
                                        {row.right && <Segments segments={row.right} />}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : (
                    <div class="lcp-diff-unified">
                        {unified.map((row, index) => (
                            <div class={`lcp-diff-line ${UNIFIED_CLASS[row.type]}`} key={index}>
                                <span class="lcp-diff-sign" aria-hidden="true">{SIGNS[row.type]}</span>
                                <span class="lcp-diff-text"><Segments segments={row.segments} /></span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
