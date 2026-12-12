import {activeWindows, getDialogSignal, getMetadataSignal, removeWindow} from '../store/signals.js';
import {runUICommand} from './commands.js';
import {invokeRegisteredControlAction, listRegisteredControlActions} from './controlActions.js';

const pendingOrigins = new Set();
const mountedWindow = id => activeWindows.peek().find(window => window.windowId === id);

async function waitForFormControl(originId, ownerId, controlId) {
    const deadline = Date.now() + 16000;
    do {
        if (!mountedWindow(originId) || !mountedWindow(ownerId)) throw new Error('The form workspace closed.');
        if (listRegisteredControlActions({windowId: ownerId}).some(control =>
            control.controlId === controlId && control.visible && control.supportedActions.includes('openForm'))) return;
        await new Promise(resolve => setTimeout(resolve, 25));
    } while (Date.now() < deadline);
    throw new Error('The form is unavailable in the destination workspace.');
}

function waitForFormClose(originId, ownerId, interaction) {
    const dialog = interaction.kind === 'dialog' ? interaction.signal : null;
    const shouldFinish = () => !mountedWindow(originId) || !mountedWindow(ownerId)
        || (dialog ? !dialog.peek()?.open : !mountedWindow(interaction.windowId));
    return new Promise(resolve => {
        let stopWindows, stopDialog;
        const check = () => {
            if (!shouldFinish()) return;
            stopWindows?.();
            stopDialog?.();
            resolve();
        };
        stopWindows = activeWindows.subscribe(() => queueMicrotask(check));
        stopDialog = dialog?.subscribe(() => queueMicrotask(check));
        check();
    });
}

// The owned form must be a currently visible, owner-opted-in control. The
// normal host mounts and admits the resource, and invocation applies the
// same live guard and handler as a direct click inside that resource.
export async function openOwnedForm({originId, windowKey, windowTitle, controlId, parameters = {}}) {
    const origin = mountedWindow(originId);
    if (!origin || typeof windowKey !== 'string' || !windowKey.startsWith('window://') || !controlId) {
        throw new Error('An open workspace and a declared form owner are required.');
    }
    if (pendingOrigins.has(originId)) return false;

    pendingOrigins.add(originId);
    const returnFocus = typeof document !== 'undefined' ? document.activeElement : null;
    let ownerId, childId;
    let completion;
    const activateOrigin = async () => {
        if (mountedWindow(originId)) {
            await runUICommand({method: 'ui.window.activate', params: {windowId: originId}});
        }
    };
    try {
        ({windowId: ownerId} = await runUICommand({method: 'ui.window.open', params: {
            windowKey, windowTitle, parentKey: originId, parameters,
            options: {newInstance: true, windowScopeId: origin.windowScopeId},
        }}));
        if (!ownerId) throw new Error('The form workspace could not open.');

        await waitForFormControl(originId, ownerId, controlId);
        const {pendingInteraction} = await invokeRegisteredControlAction({windowId: ownerId, controlId}, 'openForm', {
            trackCompletion: promise => { completion = promise; },
        });
        const dialog = (getMetadataSignal(ownerId).peek()?.dialogs || [])
            .filter(entry => entry.id)
            .map(entry => getDialogSignal(`${ownerId}Dialog${entry.id}`))
            .find(signal => signal.peek()?.open);
        childId = pendingInteraction?.kind === 'window'
            ? pendingInteraction.targetId
            : activeWindows.peek().find(window => window.parentKey === ownerId && window.isModal)?.windowId;
        if (!dialog && !childId) throw new Error('The destination did not open a form.');

        const closed = waitForFormClose(originId, ownerId, dialog
            ? {kind: 'dialog', signal: dialog}
            : {kind: 'window', windowId: childId});
        await activateOrigin();
        await closed;
        if (mountedWindow(originId) && mountedWindow(ownerId)) await completion;
        return true;
    } finally {
        pendingOrigins.delete(originId);
        if (childId && mountedWindow(childId)) removeWindow(childId);
        if (ownerId && mountedWindow(ownerId)) removeWindow(ownerId);
        await activateOrigin();
        if (mountedWindow(originId) && returnFocus?.isConnected) returnFocus.focus({preventScroll: true});
    }
}
