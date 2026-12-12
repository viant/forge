import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {findDialogSignal, removeSignalsForKey} from '../core/store/signals.js';
import '../packs/blueprint/index.jsx';

const recordDrawerSize = vi.hoisted(() => vi.fn());
vi.mock('./table/ListPageDrawer.jsx', async importOriginal => {
    const original = await importOriginal();
    const Drawer = original.default;
    return {...original, default: function ObservedDrawer(props) {
        recordDrawerSize(props.size);
        return <Drawer {...props}/>;
    }};
});

it.each([
    ['medium', 'min(520px, 100vw)'],
    ['wide', 'min(560px, 100vw)'],
    [undefined, 'min(360px, 100vw)'],
])('uses the shared drawer with size %s for authored dialogs', async (drawerSize, width) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'authored-drawer-test';
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const metadata = {
        dataSource: {draft: {id: 'draft', autoFetch: false, backend: {kind: 'inline', rows: []}}},
        view: {content: {id: 'home', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{
            id: 'edit', title: 'Edit record', dataSourceRef: 'draft', fetchOnOpen: false,
            properties: {presentation: 'action-drawer', drawerSize, portalClassName: 'example-editor-portal'},
            content: {id: 'editor', items: [{id: 'name', label: 'Name', dataField: 'name', type: 'text'}]},
            actions: [{id: 'cancel', label: 'Cancel', close: true}],
        }],
    };
    recordDrawerSize.mockClear();
    try {
        await act(async () => {
            root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}>
                <WindowContent window={{windowId, windowKey: 'example'}} selectedMetadata={metadata}/>
            </SettingProvider>);
        });
        const context = getWindowContext(windowId);
        await act(async () => {context.handlers.window.openDialog({execution: {args: ['edit']}});});
        const drawer = document.querySelector('.example-editor-portal .forge-list-page-drawer[role="dialog"]');
        expect(drawer?.getAttribute('aria-label')).toBe('Edit record');
        expect(recordDrawerSize).toHaveBeenLastCalledWith(width);
        expect(drawer.querySelector('.forge-drawer-body input')).toBeTruthy();
        const cancel = [...drawer.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel');
        expect(cancel).toBeTruthy();
        await act(async () => {cancel.click();});
        expect(findDialogSignal(windowId + 'Dialogedit')?.peek().open).toBeFalsy();
    } finally {
        await act(async () => {root.unmount();});
        host.remove();
        removeSignalsForKey(windowId);
    }
});
