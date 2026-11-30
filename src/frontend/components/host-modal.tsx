// Opens a Lumiverse host modal and renders Preact into it. Host modals live outside .lcp-window, so the root gets the
// scope class (CSS variables) and the controller context; both are needed by every component rendered in it.
import { render, type ComponentChildren } from 'preact';
import type { SpindleModalHandle, SpindleModalOptions } from 'lumiverse-spindle-types';
import { errorMessage } from '../../shared/rpc';
import type { Controller } from '../controller';
import { ControllerContext } from './context';

export function openHostModal(
    controller: Controller,
    options: SpindleModalOptions,
    view: (handle: SpindleModalHandle) => ComponentChildren,
    onClosed?: () => void,
): SpindleModalHandle | null {
    const { ctx } = controller.env;
    let modal: SpindleModalHandle;
    try {
        modal = ctx.ui.showModal(options);
    } catch (error) {
        // The host allows two stacked modals per extension.
        controller.env.toast(`Could not open the window: ${errorMessage(error)}`);
        return null;
    }
    const root = modal.root;
    root.classList.add('lcp-scope');
    root.style.setProperty('--lcp-font-scale', String(controller.store.get().settings.fontScale));
    render(<ControllerContext.Provider value={controller}>{view(modal)}</ControllerContext.Provider>, root);
    modal.onDismiss(() => {
        render(null, root);
        onClosed?.();
    });
    return modal;
}
