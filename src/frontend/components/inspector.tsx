// Payload inspector: shows what generate.* would send for the current draft, in a host modal.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ApiResult } from '../../shared/api';
import { errorMessage } from '../../shared/rpc';
import type { LlmMessage } from '../../shared/types';
import type { Controller } from '../controller';
import { copyText } from '../lib/files';
import { Icon } from './icons';

type Preview = ApiResult<'generate.preview'>;

export function messageText(message: LlmMessage): string {
    if (typeof message.content === 'string') return message.content;
    return message.content.map((part) => (part.type === 'text' ? part.text : '[Image]')).join('\n');
}

export function openInspector(controller: Controller): void {
    const { ctx } = controller.env;
    let modal;
    try {
        modal = ctx.ui.showModal({ title: 'Payload inspector', width: 820, maxHeight: 720 });
    } catch (error) {
        controller.env.toast(`Could not open the inspector: ${errorMessage(error)}`);
        return;
    }
    const root = modal.root;
    root.classList.add('lcp-scope');
    render(<Inspector load={() => controller.previewPayload(controller.getDraft())} />, root);
    modal.onDismiss(() => render(null, root));
}

function Inspector({ load }: { load(): Promise<Preview> }) {
    const [preview, setPreview] = useState<Preview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<'formatted' | 'json'>('formatted');
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        load().then(setPreview, (e) => setError(errorMessage(e)));
    }, []);

    if (error) return <div class="lcp-inspector"><p class="lcp-error-text">{error}</p></div>;
    if (!preview) return <div class="lcp-inspector"><p class="lcp-muted">Building the payload...</p></div>;

    const json = JSON.stringify(preview.messages, null, 2);
    const copy = async () => {
        if (await copyText(tab === 'json' ? json : preview.text)) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        }
    };

    return (
        <div class="lcp-inspector">
            <div class="lcp-inspector-bar">
                <div class="lcp-tabs" role="tablist">
                    <button type="button" class={`lcp-tab${tab === 'formatted' ? ' lcp-active' : ''}`} onClick={() => setTab('formatted')}>Formatted</button>
                    <button type="button" class={`lcp-tab${tab === 'json' ? ' lcp-active' : ''}`} onClick={() => setTab('json')}>JSON</button>
                </div>
                <span class="lcp-spacer" />
                <span class="lcp-muted">{preview.messages.length} messages, ~{preview.tokens.toLocaleString()} tokens</span>
                <button type="button" class="lcp-btn" onClick={copy}>
                    <Icon name={copied ? 'check' : 'copy'} size={14} /> {copied ? 'Copied' : 'Copy'}
                </button>
            </div>
            <div class="lcp-inspector-body">
                {tab === 'json' ? (
                    <pre class="lcp-pre">{json}</pre>
                ) : (
                    preview.messages.map((message, index) => (
                        <div class={`lcp-payload lcp-payload-${message.role}`} key={index}>
                            <div class="lcp-payload-head">
                                {message.role.toUpperCase()}
                                {index > 0 ? ` #${index}` : ''}
                            </div>
                            <pre class="lcp-pre">{messageText(message)}</pre>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
