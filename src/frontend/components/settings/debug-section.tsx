// Debug log export (D52): one JSON file with the version, settings (prompt texts reduced to their length) and both buffers.
import { useState } from 'preact/hooks';
import { errorMessage } from '../../../shared/rpc';
import { buildDebugExport, debugFileName, debugLog, type DebugExportInput } from '../../lib/debug-log';
import { downloadJson } from '../../lib/files';
import { useController } from '../context';
import { Section } from '../ui';

// A stalled connection is exactly when the log is wanted, so no call may hang the download.
const CALL_TIMEOUT_MS = 5_000;

export function DebugSection() {
    const controller = useController();
    const [busy, setBusy] = useState(false);

    const download = async () => {
        const { api, toast } = controller.env;
        setBusy(true);
        try {
            const now = new Date();
            const version = await api.call('ping', undefined, { timeoutMs: CALL_TIMEOUT_MS }).then(
                (reply) => reply.version,
                () => 'unknown',
            );
            const backend: DebugExportInput['backend'] = await api.call('debug.log', undefined, { timeoutMs: CALL_TIMEOUT_MS }).then(
                (reply) => ({ entries: reply.entries }),
                (error) => ({ error: errorMessage(error) }),
            );
            downloadJson(
                debugFileName(now),
                buildDebugExport({
                    version,
                    userAgent: navigator.userAgent,
                    viewport: { width: window.innerWidth, height: window.innerHeight },
                    settings: controller.store.get().settings,
                    frontend: debugLog.entries(),
                    backend,
                    now,
                }),
            );
        } catch (error) {
            toast(`Could not write the debug log: ${errorMessage(error)}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section title="Debug">
            <p class="lcp-muted lcp-note">
                Saves a file with Copilot's recent calls, errors and the names of settings that changed, plus your settings with every prompt text replaced by its length. It
                never contains message, memory or lorebook text.
            </p>
            <div class="lcp-btn-row">
                <button type="button" class="lcp-btn" disabled={busy} onClick={() => void download()}>
                    Download debug log
                </button>
            </div>
        </Section>
    );
}
