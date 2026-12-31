// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {signal} from '@preact/signals-react';
import Basic from './Basic.jsx';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {ForgeThemeBoundary, ForgeThemeProvider} from '../ThemeBoundary.jsx';

let host, root;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
});

async function fixture(sortMode, seededOrder, applySort, {theme, mode, range = 'week', showRank, opening, preference} = {}) {
    const collection = signal([{id: 3, rank: 2}, {id: 2, rank: 1}, {id: 1, rank: 2}]);
    const signals = {
        collection, input: signal({fetch: false, page: 1}), control: signal({loaded: true, loading: false}),
        selection: signal({selected: null, rowIndex: -1, selection: []}), message: signal([]),
        form: signal({}), formStatus: signal({dirty: false, version: 1}), windowForm: signal({}), metrics: signal(showRank == null ? {} : {showRank}),
    };
    let complete;
    const setSort = vi.fn(() => {
        signals.control.value = {loaded: true, loading: true};
        return new Promise(resolve => {
            complete = rows => {
                collection.value = rows;
                signals.control.value = {loaded: true, loading: false};
                resolve();
            };
        });
    });
    const handlers = {dataSource: {
        setSort, peekInput: () => signals.input.peek(), fetchCollection: vi.fn(), getCollection: () => collection.peek(), peekCollection: () => collection.peek(),
        getCollectionInfo: () => ({}), isInactive: () => false, getSelection: () => signals.selection.peek(),
        isSelected: () => false, getPage: () => 1, getFilterSets: () => [], getFilterSet: () => [],
        peekFilter: () => ({}), setAllSelection() {}, resetSelection() {},
    }};
    const context = {
        identity: {windowId: 'sort-window', dataSourceRef: 'rows'}, signals, handlers,
        dataSource: {selectionMode: 'none', sortMode, backend: {kind: 'mcp_tool'}},
        tableSettingKey: () => 'sort-window',
    };
    const container = {id: 'sort-grid', table: {selectionEnabled: false, toolbar: {items: []}}};
    const columns = [
        {id: 'id', name: 'ID', visible: true, width: 100},
        {id: 'rank', name: 'Rank', visible: true, sortable: true, width: 100},
    ];
    const services = {tablePreferences: {get: async () => null, set: async () => null, reset: async () => null}};
    if (seededOrder) {
        signals.input.value = {...signals.input.peek(), parameters: {OrderBy: seededOrder}};
        context.dataSource.sortMapping = {parameter: 'OrderBy', template: '{{field}}:{{direction}}',
            fields: {rank: 'score'}, thenBy: ['id:{{direction}}']};
        services.tablePreferences.get = async () => ({version: 1, columns: [], sort: {columnId: 'rank', direction: 'asc'}});
    }
    if (opening) {
        columns[0].sortable = true;
        context.dataSource.sortMapping.fields.id = 'id';
        container.table.defaultSort = {columnId: 'id', direction: 'desc', applyOnOpen: true};
        if (preference) services.tablePreferences.get = preference;
    }
    if (applySort) {
        signals.windowForm.value = {range};
        container.table.on = [{event: 'onApplySort', handler: 'records.applySort'}];
        columns[1].disabledWhen = {source: 'windowForm', field: 'range', empty: true};
        context.lookupHandler = name => name === 'records.applySort' ? applySort : undefined;
    }
    if (showRank !== undefined) columns[1].visibleWhen={source:'metrics',field:'showRank',equals:true};
    const table = <Basic context={context} container={container} columns={columns}/>;
    await act(async () => root.render(
        <SettingProvider endpoints={{}} connectorConfig={{}} services={services}>
            {theme ? <ForgeThemeProvider themeId={theme} mode={mode} componentSystem="shared">
                <ForgeThemeBoundary>{table}</ForgeThemeBoundary>
            </ForgeThemeProvider> : table}
        </SettingProvider>,
    ));
    return {
        collection, setSort, signals,
        ids: () => [...host.querySelectorAll('td[data-col="id"]')].map(cell => cell.textContent.trim()).filter(Boolean),
        sort: async () => act(async () => host.querySelector('button[aria-label="Sort by Rank"]').click()),
        replace: async rows => act(async () => complete(rows)),
    };
}

it('sends mapped orders to the declared handler on restore and click and honors a veto', async () => {
    const applySort = vi.fn(({context, restoring, ...order}) => {
        if (!restoring) return false;
        context.handlers.dataSource.setSort({columnId:order.columnId, value:order.value});
        return true;
    });
    const f = await fixture('server', ['id:desc'], applySort);
    expect(applySort).toHaveBeenCalledTimes(1);
    expect(applySort.mock.calls[0][0]).toMatchObject({
        restoring: true, parameter:'OrderBy', value:['score:asc','id:asc'], columnId:'rank', direction:'asc',
    });
    expect(f.setSort).toHaveBeenCalledTimes(1);
    await f.sort();
    await f.sort();
    expect(applySort.mock.calls.slice(1).map(([args])=>[args.restoring, args.value]))
        .toEqual([[false, ['score:desc', 'id:desc']], [false, ['score:desc', 'id:desc']]]);
    expect(f.setSort).toHaveBeenCalledTimes(1);
    expect(host.querySelector('th[data-column-id=rank]').getAttribute('aria-sort')).toBe('ascending');
});

it('defers the opening read until saved table preferences resolve', async () => {
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    const applySort = vi.fn(() => true);
    const f = await fixture('server', ['id:desc'], applySort, {opening: true, preference: () => pending});
    expect(applySort).not.toHaveBeenCalled();
    await act(async () => resolve({version: 1, columns: [], sort: {columnId: 'rank', direction: 'asc'}}));
    expect(applySort).toHaveBeenCalledTimes(1);
    expect(applySort).toHaveBeenCalledWith(expect.objectContaining({
        value: ['score:asc', 'id:asc'], restoring: true, initialDefault: false,
    }));
    expect(f.setSort).not.toHaveBeenCalled();
});

it('never dispatches an ineligible saved order on open or revocation', async () => {
    const applySort = vi.fn(() => true);
    const f = await fixture('server', ['id:desc'], applySort, {opening: true, showRank: false});
    expect(applySort).toHaveBeenCalledTimes(1);
    expect(applySort).toHaveBeenCalledWith(expect.objectContaining({
        value: ['id:desc'], restoring: true, initialDefault: true,
    }));
    await act(async()=>{ f.signals.metrics.value = {showRank: true}; });
    expect(applySort.mock.calls[1][0].value).toEqual(['score:asc', 'id:asc']);
    await act(async()=>{ f.signals.metrics.value = {}; });
    expect(applySort).toHaveBeenCalledTimes(2);
    expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeNull();
});

it('rejects an unavailable saved sort before dispatch', async () => {
    const applySort = vi.fn(() => false);
    const f = await fixture('server', ['id:desc'], applySort, {range:null});
    expect(applySort).not.toHaveBeenCalled();
    expect(f.setSort).not.toHaveBeenCalled();
    expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeNull();
});

it.each([['baseline','light',1440], ['design-system-2','dark',390], ['partner-review','light',1024]])(
    'revokes sorting when a window input disappears while retaining rows (%s %s %d)',
    async (theme, mode, width) => {
        vi.stubGlobal('innerWidth', width);
        try {
            const applySort = vi.fn(() => true);
            const f = await fixture('server', ['score:asc','id:asc'], applySort, {theme,mode});
            expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeTruthy();
            expect(applySort).not.toHaveBeenCalled();
            await act(async () => { f.signals.windowForm.value = {range:null}; });
            expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeNull();
            expect(host.querySelector('th[data-column-id=rank]').hasAttribute('aria-sort')).toBe(false);
            expect(f.ids()).toEqual(['3','2','1']);
            expect(f.setSort).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    },
);

it('restores an exact seeded order without refetching and still honors the next header click', async () => {
    const f = await fixture('server', ['score:asc', 'id:asc']);
    expect(host.querySelector('th[data-column-id="rank"]').getAttribute('aria-sort')).toBe('ascending');
    expect(f.setSort).not.toHaveBeenCalled();
    await f.sort();
    expect(f.setSort).toHaveBeenCalledTimes(1);
    expect(f.setSort).toHaveBeenCalledWith(expect.objectContaining({value: ['score:desc', 'id:desc']}));
});

it('fetches when a restored order has a different tie breaker', async () => {
    const f = await fixture('server', ['score:asc', 'id:desc']);
    expect(f.setSort).toHaveBeenCalledTimes(1);
    expect(f.setSort).toHaveBeenCalledWith(expect.objectContaining({value: ['score:asc', 'id:asc']}));
});

it('keeps the old page order during a pending server sort and retains the replacement producer order', async () => {
    const f = await fixture('server');
    expect(f.ids()).toEqual(['3', '2', '1']);
    await f.sort();
    expect(f.setSort).toHaveBeenCalledWith({columnId: 'rank', direction: 'asc', fetch: true});
    expect(f.ids()).toEqual(['3', '2', '1']);
    // A producer can apply collation, ranking or grouping that differs from
    // a JavaScript comparator. Its returned page remains authoritative.
    await f.replace([{id: 8, rank: 2}, {id: 9, rank: 1}, {id: 7, rank: 2}]);
    expect(f.ids()).toEqual(['8', '9', '7']);
    expect(f.collection.peek().map(row => row.id)).toEqual([8, 9, 7]);
});

it('continues sorting client rows in both directions without a server request', async () => {
    const f = await fixture('client');
    await f.sort();
    expect(f.ids()).toEqual(['2', '3', '1']);
    await f.sort();
    expect(f.ids()).toEqual(['3', '1', '2']);
    expect(f.setSort).not.toHaveBeenCalled();
    expect(f.collection.peek().map(row => row.id)).toEqual([3, 2, 1]);
});

it('restores an eligible saved order only while the metric permits its column', async () => {
    const applySort = vi.fn(() => true);
    const f = await fixture('server', ['id:desc'], applySort, {showRank: false});
    expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeNull();
    expect(applySort).not.toHaveBeenCalled();
    await act(async()=>{ f.signals.metrics.value = {showRank:true}; });
    expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeTruthy();
    expect(applySort).toHaveBeenCalledTimes(1);
    await act(async()=>{ f.signals.metrics.value = {}; });
    await act(async()=>{ f.signals.windowForm.value = {range:null}; });
    await act(async()=>{ f.signals.windowForm.value = {range:'month'}; });
    expect(host.querySelector('button[aria-label="Sort by Rank"]')).toBeNull();
    expect(applySort).toHaveBeenCalledTimes(1);
});
