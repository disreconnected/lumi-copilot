// Attachment bar, badges and lightbox (D46).
import { useEffect, useState } from 'preact/hooks';
import type { Attachment } from '../../shared/types';
import { formatBytes } from '../lib/attachments';
import { useAppState, useController } from './context';
import { Icon } from './icons';

/** icons.tsx has no paperclip or file glyph; these two follow its geometry (24x24 stroke icons). */
export function PaperclipIcon({ size = 16 }: { size?: number }) {
    return (
        <svg class="lcp-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
        </svg>
    );
}

function FileIcon({ size = 16, image = false }: { size?: number; image?: boolean }) {
    return (
        <svg class="lcp-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            {image ? (
                <>
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <circle cx="9" cy="9" r="2" />
                    <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
                </>
            ) : (
                <>
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <path d="M14 2v6h6M8 13h8M8 17h8" />
                </>
            )}
        </svg>
    );
}

const shortName = (name: string) => (name.length > 14 ? `${name.slice(0, 12)}…` : name);

/** The composer's bar of files waiting to be sent. */
export function AttachmentBar() {
    const controller = useController();
    const { pendingAttachments, uploading } = useAppState();
    if (!pendingAttachments.length) return null;
    return (
        <div class="lcp-att-bar" aria-label="Attached files">
            {pendingAttachments.map((item) => (
                <div class="lcp-att-item" key={item.id} title={`${item.name} (${formatBytes(item.size)})`}>
                    <button type="button" class="lcp-att-open" onClick={() => controller.openPending(item.id)}>
                        {item.kind === 'image' ? (
                            <img class="lcp-att-thumb" src={item.data} alt={item.name} />
                        ) : (
                            <span class="lcp-att-file">
                                <FileIcon size={20} />
                                <span class="lcp-att-label">{shortName(item.name)}</span>
                            </span>
                        )}
                    </button>
                    <button type="button" class="lcp-att-remove" title="Remove" aria-label={`Remove ${item.name}`} disabled={uploading} onClick={() => controller.removePending(item.id)}>
                        <Icon name="x" size={11} />
                    </button>
                </div>
            ))}
        </div>
    );
}

/** Badges under a sent user message; each opens the file in the lightbox. */
export function AttachmentBadges({ items }: { items: Attachment[] }) {
    const controller = useController();
    return (
        <div class="lcp-att-badges">
            {items.map((att) => (
                <button type="button" class="lcp-att-badge" key={att.id} title={`${att.name} (${formatBytes(att.size)})`} onClick={() => void controller.openAttachment(att)}>
                    <FileIcon size={13} image={att.kind === 'image'} />
                    <span>{shortName(att.name)}</span>
                </button>
            ))}
        </div>
    );
}

const ZOOMS = [1, 2, 3];

function LightboxImage({ src, name }: { src: string; name: string }) {
    const [zoom, setZoom] = useState(0);
    const [origin, setOrigin] = useState('50% 50%');
    return (
        <img
            class="lcp-lightbox-img"
            src={src}
            alt={name}
            style={{ transform: `scale(${ZOOMS[zoom]})`, transformOrigin: origin, cursor: zoom === ZOOMS.length - 1 ? 'zoom-out' : 'zoom-in' }}
            onClick={(event) => {
                // Zoom around the clicked point: 1x -> 2x -> 3x -> 1x.
                const rect = (event.currentTarget as HTMLImageElement).getBoundingClientRect();
                setOrigin(`${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}% ${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
                setZoom((zoom + 1) % ZOOMS.length);
            }}
        />
    );
}

/** Full-window viewer for an image or a text file. Mounted once in app.tsx. */
export function LightboxHost() {
    const controller = useController();
    const { lightbox } = useAppState();
    const open = !!lightbox;

    // Escape closes the viewer first: this listener runs in the capture phase on window and stops the event, so the
    // settings panel's document listener and the search input's key handler never see it.
    useEffect(() => {
        if (!open) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            event.preventDefault();
            controller.closeLightbox();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [open, controller]);

    if (!lightbox) return null;
    let body;
    if (lightbox.error) body = <p class="lcp-error-text">{lightbox.error}</p>;
    else if (lightbox.data === null) body = <p class="lcp-muted">Loading...</p>;
    else if (lightbox.kind === 'image') body = <LightboxImage key={lightbox.name} src={lightbox.data} name={lightbox.name} />;
    else body = <pre class="lcp-lightbox-text">{lightbox.data}</pre>;

    return (
        <div class="lcp-overlay lcp-lightbox" role="dialog" aria-label={lightbox.name} onMouseDown={(e) => e.target === e.currentTarget && controller.closeLightbox()}>
            <button type="button" class="lcp-lightbox-close" title="Close" aria-label="Close" onClick={() => controller.closeLightbox()}>
                <Icon name="x" size={16} />
            </button>
            {body}
        </div>
    );
}
