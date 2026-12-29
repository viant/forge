import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';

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
