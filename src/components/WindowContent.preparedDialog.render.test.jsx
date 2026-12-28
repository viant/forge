// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent, {resolveDeferredDataSourceRefs} from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {getDialogSignal, removeSignalsForKey} from '../core/store/signals.js';
import '../packs/blueprint/index.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ||= class {observe() {} unobserve() {} disconnect() {}};
HTMLElement.prototype.scrollIntoView ||= function () {};

const binding = {event: 'onClick', handler: 'window.openPreparedDialog', args: ['edit'],
    prepareRead: {dataSourceRef: 'choices', owner: {dataSourceRef: 'current', identityField: 'id', parameter: 'recordId'},
        prepare: 'Sample Editor.prepare', pendingField: 'opening', errorField: 'problem'}};
const button = {id: 'choose', type: 'button', label: 'Choose settings', on: [binding],
    disabledWhen: {source: 'windowForm', field: 'opening', equals: true}};

it('defers the named reader for a nested toolbar action until the user clicks', () => {
    const view = {content: {table: {toolbar: {items: [{id: 'menu', menuItems: [button]}]}}}};
    expect(resolveDeferredDataSourceRefs({view}, 'current')).toEqual(new Set(['choices']));
});

it('reads on demand, keeps a failed dialog closed, then publishes choices before the real dialog opens', async () => {
    const windowId = 'prepared-dialog-mounted', calls = [];
    const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
    const metadata = {windowKey: 'settings', namespace: 'Sample Editor',
        actions: {code: `({
            prepare: ({owner}) => ({inputs: {record: owner.id}, parameters: {recordId: owner.id, count: 0}}),
            opened: ({context}) => {
                const row = context.Context('choices').signals.collection.peek()[0];
                context.Context('draft').handlers.dataSource.setFormData({values: {caption: row.caption}});
            }
        })`},
        dataSource: {
            current: {id: 'current', service: {uri: 'mcp://sample/records'}, selectionMode: 'none'},
            choices: {id: 'choices', service: {uri: 'mcp://sample/choices'}, cardinality: 'object', selectionMode: 'none'},
            draft: {id: 'draft', backend: {kind: 'inline', rows: []}, autoFetch: false, cardinality: 'object'},
        },
        view: {content: {id: 'record', dataSourceRef: 'current', items: [button]}},
        dialogs: [{id: 'edit', title: 'Settings', dataSourceRef: 'draft', fetchOnOpen: false, properties: {searchable: false},
            on: [{event: 'onOpen', handler: 'Sample Editor.opened'}],
            content: {id: 'draftForm', dataSourceRef: 'draft', fetchData: false,
                items: [{id: 'caption', type: 'text', label: 'Caption', scope: 'form', dataField: 'caption'}]},
            actions: [{id: 'cancel', label: 'Cancel', close: true}]}],
    };
    let resolveRead;
    const transport = async ({dataSourceRef, options}) => {
        calls.push([dataSourceRef, options.inputParameters]);
        if (dataSourceRef === 'current') return {rows: [{id: 7}]};
        if (dataSourceRef !== 'choices') throw Error('Unexpected read');
        if (calls.length === 2) throw Object.assign(new Error('Unavailable'), {status: 503});
        return new Promise(resolve => { resolveRead = resolve; });
    };
    const until = check => vi.waitFor(async () => {await act(async () => {}); check();}, {timeout: 3000});
    try {
        await act(async () => root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
            services={{dataConnectorTransport: transport}}>
            <WindowContent window={{windowId, windowKey: 'settings'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const caller = getWindowContext(windowId).Context('current');
        const dialog = getDialogSignal(windowId + 'Dialogedit');
        const click = () => [...host.querySelectorAll('button')].find(el => el.textContent.includes('Choose settings')).click();
        await until(() => expect(caller.signals.control.peek().loaded).toBe(true));
        await act(async () => {caller.signals.windowForm.value = {recordId: 7};});
        expect(calls.map(c => c[0])).toEqual(['current']);
        await act(async () => {click();});
        await until(() => expect(caller.signals.windowForm.peek().problem).toBeTruthy());
        expect(dialog.peek().open).toBeFalsy();
        await act(async () => {click();});
        await until(() => expect(resolveRead).toBeTypeOf('function'));
        expect(dialog.peek().open).toBeFalsy();
        expect(caller.signals.windowForm.peek().opening).toBe(true);
        await act(async () => {resolveRead({rows: {caption: 'Read once', choices: []}});});
        expect(caller.Context('choices').signals.collection.peek()).toEqual([{caption: 'Read once', choices: []}]);
        await until(() => expect(caller.Context('draft').signals.form.peek().caption).toBe('Read once'));
        await until(() => expect(document.querySelector('[role=dialog] [data-forge-control-id="caption"] input, [role=dialog] input[data-forge-control-id="caption"]')?.value).toBe('Read once'));
        expect(dialog.peek().args).toEqual({recordId: 7, count: 0});
        expect(caller.signals.windowForm.peek()).toMatchObject({opening: false, problem: ''});
        expect(calls.slice(1)).toEqual([['choices', {record: 7}], ['choices', {record: 7}]]);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});
