import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';

it('keeps off-page checks on mapped reorder, updates visible checks and clears them on a new filter', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const windowId = crypto.randomUUID();
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const calls = [];
    const transport = async ({options}) => {
        const order = options.inputParameters?.OrderBy;
        calls.push(order);
        return {data: order ? [{id: 3}, {id: 2, revision: 2}] : [{id: 1}, {id: 2}]};
    };
    const metadata = {
        dataSource: {items: {
            service: {uri: '/items'}, autoFetch: false, selectors: {data: 'data'},
            uniqueKey: [{field: 'id'}], selectionMode: 'multi', selectionRetention: 'pages',
            sortMode: 'server', sortMapping: {parameter: 'OrderBy', fields: {id:'id'}, template:'{{field}}:{{direction}}'},
            paginationMode: 'server', paging: {enabled: true, size: 2}
        }},
        view: {content: {id: 'root', dataSourceRef: 'items', fetchData: false}}
    };
    try {
        await act(async () => {
            root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
                                          services={{dataConnectorTransport: transport}}>
                <WindowContent window={{windowId, windowKey: 'example'}} selectedMetadata={metadata}/>
            </SettingProvider>);
        });
        const {handlers: {dataSource}, signals} = getWindowContext(windowId).Context('items');
        const selected = () => signals.selection.peek().selection;
        await act(async () => { dataSource.fetchCollection(); });
        await act(async () => {
            dataSource.toggleSelection({rowIndex: 0});
            dataSource.toggleSelection({rowIndex: 1});
            dataSource.setSort({columnId: 'id', direction: 'desc', parameter: 'OrderBy', value: ['id:desc']});
        });
        expect(calls).toEqual([undefined, ['id:desc']]);
        expect(selected()).toEqual([{id: 1}, {id: 2, revision: 2}]);
        await act(async () => { dataSource.setFilter({filter: {name: 'different'}}); });
        expect(selected()).toEqual([]);
    } finally {
        await act(async () => root.unmount());
        removeSignalsForKey(windowId);
        host.remove();
    }
});

it.each([
    ['default', {}],
    ['pages', {selectionRetention: 'pages'}],
    ['preserve across pages', {selectionPreserveAcrossPages: true}]
])('keeps checks and unchecks during an append when earlier rows change (%s)', async (_, policy) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const windowId = crypto.randomUUID();
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    // Synthetic rows. Hold the next response until the visible rows have changed.
    const nextPage = Promise.withResolvers();
    const transport = async request => request.options.page === 2
        ? nextPage.promise
        : {data: [{id: 1}, {id: 2}, {id: 3}]};
    const metadata = {
        dataSource: {items: {
            service: {uri: '/items'}, autoFetch: false, selectors: {data: 'data'},
            uniqueKey: [{field: 'id'}], selectionMode: 'multi', ...policy,
            paginationMode: 'server', paging: {enabled: true, size: 3}
        }},
        view: {content: {id: 'root', dataSourceRef: 'items', fetchData: false}}
    };
    try {
        await act(async () => {
            root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
                                          services={{dataConnectorTransport: transport}}>
                <WindowContent window={{windowId, windowKey: 'example'}} selectedMetadata={metadata}/>
            </SettingProvider>);
        });
        const {handlers, signals} = getWindowContext(windowId).Context('items');
        const toggle = rowIndex => handlers.dataSource.toggleSelection({rowIndex});
        const selected = () => signals.selection.peek().selection;
        await act(async () => { handlers.dataSource.fetchCollection(); });
        await act(async () => {
            toggle(0);
            toggle(1);
            handlers.dataSource.setPage(2, {append: true});
        });
        expect(signals.control.peek().appending).toBe(true);
        await act(async () => {
            signals.collection.value = signals.collection.peek().map(row => ({...row, score: row.id * 2}));
            toggle(1);
            toggle(2);
        });
        expect(selected().map(row => row.id)).toEqual([1, 3]);
        await act(async () => { nextPage.resolve({data: [{id: 4}]}); });
        expect(signals.collection.peek().map(row => row.id)).toEqual([1, 2, 3, 4]);
        expect(selected()).toEqual([{id: 1, score: 2}, {id: 3, score: 6}]);
        if (policy.selectionRetention === 'pages') {
            await act(async () => { handlers.dataSource.setFilter({filter: {name: 'new'}}); });
            expect(selected()).toEqual([]);
        }
    } finally {
        await act(async () => root.unmount());
        removeSignalsForKey(windowId);
        host.remove();
    }
});
