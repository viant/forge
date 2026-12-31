import {afterEach, describe, expect, it, vi} from 'vitest';
import {activeWindows, addWindow, getDialogSignal, getMetadataSignal, removeWindow, selectedWindowId} from '../store/signals.js';
import {registerControlActions} from './controlActions.js';
import {openOwnedForm} from './ownedForm.js';
import {useWindowHandlers} from '../../hooks/window.js';
import {useControlEvents} from '../../hooks/event.js';

const cleanups = [];
afterEach(() => {
    vi.useRealTimers();
    for (const dispose of cleanups.splice(0).reverse()) dispose();
    for (const window of activeWindows.peek()) removeWindow(window.windowId);
});

function setupOwner({disabled = false, asChild = false, asynchronous = false, visible = () => true} = {}) {
    const parent = addWindow('Record', 'review', 'window://example/record', '', true, {ParentId: [7]}, {
        newInstance: true, windowScopeId: 'test-scope',
    });
    let state;
    cleanups.push(activeWindows.subscribe(windows => {
        if (state) return;
        const owner = windows.find(window => window.windowKey === 'window://example/records');
        if (!owner) return;
        const dialog = getDialogSignal(`${owner.windowId}DialognewRecord`);
        state = {owner, dialog, clicked: 0};
        getMetadataSignal(owner.windowId).value = {dialogs: [{id: 'newRecord'}]};
        const openForm = asChild
            ? () => {
                state.child = addWindow('Choose a record', owner.windowId, 'window://example/picker', '', false, {}, {modal: true, newInstance: true});
                return new Promise(resolve => { state.finish = resolve; });
            }
            : () => {
                state.clicked++;
                dialog.value = {open: true};
                if (asynchronous) return new Promise(resolve => { state.finish = resolve; });
            };
        cleanups.push(registerControlActions({windowId: owner.windowId, controlId: 'newRecord'},
            () => ({visible: visible(), disabled, actions: {openForm}}),
            () => ({visible: true, disabled, actions: {openForm}})));
    }));
    const target = {windowKey: 'window://example/records', windowTitle: 'Records', controlId: 'newRecord'};
    const parameters = {ParentId: [7]};
    const ownerAction = useWindowHandlers(parent.windowId).openOwnedForm;
    const context = {
        signals: {windowForm: {peek: () => ({ParentId: '7'})}},
        lookupHandler: name => name === 'window.openOwnedForm' ? ownerAction : null,
    };
    const {events} = useControlEvents(context, [{
        id: 'create', type: 'button', on: [{event: 'onClick', handler: 'window.openOwnedForm', args: [target],
            parameters: [{name: 'ParentId', in: 'windowForm', location: 'ParentId', codec: {name: 'int[]'}}]}],
    }]).create;
    return {
        parent, state: () => state,
        open: () => openOwnedForm({originId: parent.windowId, ...target, parameters}),
        openFromMetadata: () => events.onClick(),
    };
}

describe('forms owned by another window', () => {
    it('waits for the live condition when registration precedes the eligibility response', async () => {
        vi.useFakeTimers();
        let eligible = false;
        const flow = setupOwner({visible: () => eligible});
        const operation = flow.open().catch(error => error);
        await vi.advanceTimersByTimeAsync(100);
        expect(flow.state().clicked).toBe(0);
        eligible = true;
        await vi.advanceTimersByTimeAsync(50);
        expect(flow.state().clicked).toBe(1);
        flow.state().dialog.value = {open: false};
        expect(await operation).toBe(true);
    });

    it('leaves a persistently hidden destination closed and restores the caller', async () => {
        vi.useFakeTimers();
        const flow = setupOwner({visible: () => false});
        const check = expect(flow.open()).rejects.toThrow(/unavailable/i);
        await vi.advanceTimersByTimeAsync(16050);
        await check;
        expect(flow.state().clicked).toBe(0);
        expect(activeWindows.peek().map(w => w.windowId)).toEqual([flow.parent.windowId]);
    });

    it('rejects a grant revoked between readiness and invocation', async () => {
        let reads = 0;
        const flow = setupOwner({visible: () => ++reads === 1});
        const result = flow.open().catch(error => error);
        await expect.poll(() => reads > 1 || flow.state()?.clicked > 0).toBe(true);
        if (flow.state().clicked) flow.state().dialog.value = {open: false};
        expect(await result).toMatchObject({message: expect.stringMatching(/hidden or disconnected/i)});
        expect(flow.state().clicked).toBe(0);
    });

    it('opens the admitted owner form and returns to the same caller on dismissal', async () => {
        const flow = setupOwner();
        const operation = flow.openFromMetadata();
        await expect.poll(() => flow.state()?.dialog.peek()?.open).toBe(true);
        await expect.poll(() => selectedWindowId.peek()).toBe(flow.parent.windowId);
        expect(flow.state().owner).toMatchObject({parentKey: flow.parent.windowId, windowScopeId: 'test-scope', parameters: {ParentId: [7]}});
        expect(flow.state().clicked).toBe(1);
        expect(await flow.open()).toBe(false);
        flow.state().dialog.value = {open: false};
        expect(await operation).toBe(true);
        expect(activeWindows.peek().map(window => window.windowId)).toEqual([flow.parent.windowId]);
        expect(selectedWindowId.peek()).toBe(flow.parent.windowId);
    });

    it('respects the owner’s disabled control and closes the temporary window', async () => {
        const flow = setupOwner({disabled: true});
        await expect(flow.open()).rejects.toThrow(/disabled or read-only/i);
        expect(flow.state().clicked).toBe(0);
        expect(activeWindows.peek().map(window => window.windowId)).toEqual([flow.parent.windowId]);
    });

    it('keeps normal asynchronous completion alive after the form closes', async () => {
        const flow = setupOwner({asynchronous: true});
        const operation = flow.open();
        await expect.poll(() => selectedWindowId.peek()).toBe(flow.parent.windowId);
        await expect.poll(() => flow.state()?.dialog.peek()?.open).toBe(true);
        flow.state().dialog.value = {open: false};
        await Promise.resolve();
        expect(activeWindows.peek().some(window => window.windowId === flow.state().owner.windowId)).toBe(true);
        flow.state().finish(false);
        expect(await operation).toBe(true);
        expect(activeWindows.peek().map(window => window.windowId)).toEqual([flow.parent.windowId]);
    });

    it('leaves a modal child visible until its ordinary close, then restores the caller', async () => {
        const flow = setupOwner({asChild: true});
        const operation = flow.open();
        await expect.poll(() => flow.state()?.child?.windowId).toBeTruthy();
        removeWindow(flow.state().child.windowId);
        flow.state().finish();
        expect(await operation).toBe(true);
        expect(activeWindows.peek().map(window => window.windowId)).toEqual([flow.parent.windowId]);
        expect(selectedWindowId.peek()).toBe(flow.parent.windowId);
    });
});
