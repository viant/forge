import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';
import {ForgeThemeProvider, ForgeThemeBoundary} from '../ThemeBoundary.jsx';
import BasicTable from './Basic.jsx';
import {Context} from '../../core/context/Context.jsx';
import '../../packs/blueprint/index.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root, host;
afterEach(async () => {if (root) await act(async () => root.unmount()); host?.remove(); root = null; host = null;});

// Independently authored synthetic records exercise the native datasource path.
it.each([
    ['ListPage', 'list-page', '.forge-list-page__summary'],
    ['ordinary table', undefined, '.basic-table-footer'],
])('uses the authored %s footer pager on loaded client rows', async (label, presentation, footerSelector) => {
    const metadata = {
        actions: {import: () => ({
            showPager: ({context}) => context.signals.windowForm.value.showPager === true,
            readOnlyPager: ({context}) => context.signals.windowForm.value.readOnlyPager === true,
        })},
        dataSource: {
            records: {autoFetch: false, cardinality: 'collection', selectionMode: 'none',
                uniqueKey: [{field: 'id'}], paginationMode: 'client', paging: {enabled: true, size: 2}},
            pagerPolicy: {autoFetch: false, cardinality: 'collection'},
        },
    };
    const owner = Context('footer-pager-' + presentation, metadata, 'records', {});
    owner.init();
    const context = owner.Context('records');
    context.handlers.dataSource.setCollection([1, 2, 3, 4, 5].map(id => ({id})));
    context.signals.control.value = {loaded: true};
    const policy = owner.Context('pagerPolicy');
    const container = {id: 'records', fetchData: false, table: {presentation,
        toolbar: {items: [{
            id: 'pagination', type: 'pagination', placement: 'footer', dataSourceRef: 'pagerPolicy',
            visibleWhen: {source: 'metrics', field: 'allowed', equals: true},
            on: [{event: 'onVisible', handler: 'showPager'}, {event: 'onReadonly', handler: 'readOnlyPager'}],
        }]}}};
    policy.signals.metrics.value = {allowed: true};
    context.signals.windowForm.value = {showPager: true};
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const rowIds = () => [...host.querySelectorAll('tbody td[data-col="id"]')].map(cell => cell.textContent.trim());
    try {
        await act(async () => root.render(<BasicTable container={container} context={context} columns={[{id: 'id', name: 'ID'}]}/>));
        const footer = host.querySelector(footerSelector);
        expect(footer.querySelector('.forge-pagination-announcement')?.textContent).toBe('Page 1 of 3');
        expect(rowIds()).toEqual(['1', '2']);
        await act(async () => footer.querySelector('button[aria-label="Next Page"]').click());
        expect(rowIds()).toEqual(['3', '4']);
        await act(async () => footer.querySelector('button[aria-label="Next Page"]').click());
        expect(rowIds()).toEqual(['5']);
        expect(footer.querySelector('button[aria-label="Next Page"]').disabled).toBe(true);
        await act(async () => footer.querySelector('button[aria-label="First Page"]').click());
        expect(rowIds()).toEqual(['1', '2']);

        await act(async () => { context.signals.windowForm.value = {showPager: true, readOnlyPager: true}; });
        expect(footer.querySelector('button[aria-label="Next Page"]').disabled).toBe(true);
        expect(rowIds()).toEqual(['1', '2']);

        await act(async () => { context.signals.windowForm.value = {showPager: false}; });
        expect(host.querySelector('.forge-pagination-announcement')).toBeNull();
        expect(rowIds()).toEqual(['1', '2', '3', '4', '5']);
        await act(async () => { context.signals.windowForm.value = {showPager: true}; });
        expect(rowIds()).toEqual(['1', '2']);
        await act(async () => { policy.signals.metrics.value = {allowed: false}; });
        expect(host.querySelector('.forge-pagination-announcement')).toBeNull();
        expect(rowIds()).toEqual(['1', '2', '3', '4', '5']);
        await act(async () => { policy.signals.metrics.value = {allowed: true}; });
        expect(rowIds()).toEqual(['1', '2']);

        const unpaginatedContainer = {...container, table: {presentation: 'list-page'}};
        await act(async () => root.render(<BasicTable container={unpaginatedContainer} context={context} columns={[{id: 'id', name: 'ID'}]}/>));
        expect(host.querySelector('.forge-pagination-announcement')).toBeNull();
        expect(rowIds()).toEqual(['1', '2', '3', '4', '5']);
    } finally {
        await act(async () => root.unmount());
        root = null;
        owner.dispose();
    }
});

// Synthetic sibling data changes independently of the records displayed in the grid.
it.each([['baseline', 'light'], ['design-system-2', 'dark'], ['partner-review', 'light']])(
    'updates selection in place when its visibility source changes (%s, %s)', async (theme, mode) => {
        const metadata = {actions: {import: () => ({})}, dataSource: {
            records: {autoFetch: false, cardinality: 'collection', selectionMode: 'multi', uniqueKey: [{field:'id'}]},
            options: {autoFetch: false, cardinality: 'collection'},
        }};
        const owner = Context('selection-visibility-'+theme, metadata, 'records', {});
        owner.init();
        const context = owner.Context('records');
        const options = owner.Context('options').handlers.dataSource;
        context.handlers.dataSource.setCollection([{id: 1, name: 'Example record'}]);
        context.signals.control.value = {loaded: true};
        options.setCollection([{enabled: true}]);
        const container = {id: 'records', fetchData: false, table: {presentation: 'list-page',
            selectionVisibleWhen: {source:'collection', dataSourceRef:'options', field:'0.enabled', equals:true}}};
        const columns = [{id:'__select__', type:'checkbox', multiSelect:true}, {id:'name',name:'Name'}];
        const checkbox = () => host.querySelector('tbody input[type=checkbox]');
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
        try {
            await act(async () => root.render(
                <ForgeThemeProvider themeId={theme} componentSystem="shared" mode={mode}><ForgeThemeBoundary>
                    <BasicTable container={container} context={context} columns={columns}/>
                </ForgeThemeBoundary></ForgeThemeProvider>
            ));
            expect(checkbox()).toBeTruthy();
            await act(async () => options.setCollection([{enabled:false}]));
            expect(checkbox()).toBeNull();
            expect(host.textContent).toContain('Example record');
            await act(async () => options.setCollection([{enabled:true}]));
            expect(checkbox()).toBeTruthy();
        } finally {
            await act(async () => root.unmount());
            root = null;
            owner.dispose();
        }
    }
);

it.each([['baseline','light',1440], ['design-system-2','dark',390], ['partner-review','light',1024]])(
    'applies metric column visibility to headers and Customize without changing row rules (%s, %s, %d)',
    async (theme, mode, width) => {
        const metadata = {actions:{import:()=>({})}, dataSource:{
            records:{autoFetch:false, cardinality:'collection', selectionMode:'multi', uniqueKey:[{field:'id'}]},
            options:{autoFetch:false, cardinality:'collection'},
        }};
        const owner = Context('metric-column-'+theme, metadata, 'records', {});
        owner.init();
        const context = owner.Context('records');
        const options = owner.Context('options').signals.metrics;
        context.handlers.dataSource.setCollection([{id:1, name:'One', extra:12, optional:6, local:3, available:false}]);
        context.signals.control.value = {loaded:true};
        const allow = {source:'metrics', dataSourceRef:'options', field:'enabled', equals:true};
        const columns = [
            {id:'name', name:'Name'},
            {id:'extra', name:'Extra value', visibleWhen:allow},
            {id:'optional', name:'Optional value', visible:false, hiddenWhen:{not:allow}},
            {id:'local', name:'Row value', visibleWhen:{all:[allow,{source:'row', field:'available', equals:true}]}},
        ];
        const container = {id:'records', fetchData:false, table:{presentation:'list-page',
            toolbar:{items:[{id:'settings', icon:'settings', label:'Customize'}]}}};
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
        const headers = () => host.querySelector('thead').textContent;
        const choices = () => document.querySelector('.forge-list-page__columns');
        const checkbox = () => host.querySelector('tbody input[type=checkbox]');
        vi.stubGlobal('innerWidth', width);
        try {
            await act(async () => root.render(
                <ForgeThemeProvider themeId={theme} mode={mode} componentSystem="shared"><ForgeThemeBoundary>
                    <BasicTable container={container} context={context} columns={columns}/>
                </ForgeThemeBoundary></ForgeThemeProvider>
            ));
            expect(headers()).not.toContain('Extra value');
            expect(headers()).toContain('Row value');
            await act(async () => checkbox().click());
            await act(async () => host.querySelector('[data-testid="toolbar-btn-settings"]').click());
            expect(choices().textContent).not.toContain('Optional value');
            expect(choices().textContent).not.toContain('Extra value');
            await act(async () => {options.value = {enabled:true};});
            expect(headers()).toContain('Extra value');
            expect(headers()).not.toContain('Optional value');
            expect(choices().textContent).toContain('Optional value');
            expect(choices().textContent).toContain('Extra value');
            expect(host.querySelector('td[data-col="extra"]').textContent).toContain('12');
            expect(host.querySelector('td[data-col="local"]')).toBeNull();
            expect(headers()).toContain('Row value');
            const optional = () => [...choices().querySelectorAll('label')].find(label =>
                label.textContent.includes('Optional value')).querySelector('input');
            await act(async () => optional().click());
            await act(async () => {options.value = {enabled:true, other:1};});
            expect(optional().checked).toBe(true);
            await act(async () => {options.value = {enabled:false};});
            expect(headers()).not.toContain('Extra value');
            expect(choices().textContent).not.toContain('Extra value');
            expect(choices().textContent).not.toContain('Optional value');
            expect(checkbox().checked).toBe(true);
        } finally {
            await act(async () => root.unmount());
            root = null;
            owner.dispose();
            vi.unstubAllGlobals();
        }
    }
);

// Independently authored synthetic records exercise the native datasource path.
it('applies the declared list-page presentation across brands and retains its existing select binding',async()=>{
 const metadata={actions:{import:()=>({})},dataSource:{records:{autoFetch:false,cardinality:'collection',selectionMode:'multi',uniqueKey:[{field:'id'}]}}};
 const windowContext=Context('native-list-pattern-test',metadata,'records',{});
 windowContext.init();
 const context=windowContext.Context('records');
 context.handlers.dataSource.setCollection([{id:1,name:'Example record'}]);
 context.signals.control.value={loaded:true};
 const container={id:'records',title:'Records',fetchData:false,table:{presentation:'list-page',toolbar:{items:[
  {id:'period',type:'dateRangePreset',placement:'header',align:'right',value:'current_month',options:[{value:'current_month',label:'Month'}]},
  {id:'view',label:'View',type:'select',scope:'windowForm',appearance:'starred-toggle',value:'all',options:[{value:'all',label:'All records'},{value:'starred',label:'Starred only'}]},
  {id:'search',type:'quickSearch',appearance:'field',properties:{field:'name',placeholder:'Search records'}},
  {id:'settings',icon:'settings',label:'Customize',hideLabel:true,align:'right'},
 ]}}};
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 const render=theme=><ForgeThemeProvider themeId={theme} mode="light"><ForgeThemeBoundary><BasicTable container={container} context={context} columns={[{id:'name',name:'Name'}]}/></ForgeThemeBoundary></ForgeThemeProvider>;
 try {
  await act(async()=>root.render(render('baseline')));
  expect(host.querySelector('.forge-list-page')).not.toBeNull();
  expect(host.querySelector('.forge-toolbar-select-trigger')).not.toBeNull();
  await act(async()=>root.render(render('design-system-2')));
  expect(host.querySelector('.forge-list-page h1').textContent).toBe('Records');
  expect(host.querySelector('.forge-list-page__period').textContent).toContain('Month:');
  expect(host.querySelector('input[placeholder="Search records"]')).not.toBeNull();
  await act(async()=>host.querySelector('[aria-label="Starred view"]').click());
  expect(context.signals.windowForm.peek().view).toBe('starred');
  expect(host.querySelector('[aria-label="Starred view"]').getAttribute('aria-pressed')).toBe('true');
  await act(async()=>host.querySelector('[data-testid="toolbar-btn-settings"]').click());
  expect(document.querySelector('.bp6-drawer.forge-table-settings')).not.toBeNull();
 } finally {
  await act(async()=>root.unmount());root=null;windowContext.dispose();
 }
});

it.each([undefined, 'filters'])('checks eligible search results across client pages with retention %s', async selectionRetention => {
    const owner = Context('filtered-checks-' + selectionRetention, {
        actions: {import: () => ({})},
        dataSource: {records: {
            autoFetch: false, cardinality: 'collection', selectionMode: 'multi', selectionRetention,
            uniqueKey: [{field: 'id'}], filterMode: 'client', paginationMode: 'client', paging: {enabled: true, size: 1},
        }},
    }, 'records', {});
    owner.init();
    const context = owner.Context('records');
    const source = context.handlers.dataSource;
    source.setCollection([{id: 1, name: 'North'}, {id: 2, name: 'East'}, {id: 3, name: 'North', locked: true}, {id: 4, name: 'North'}]);
    context.signals.control.value = {loaded: true};
    const container = {id: 'records', fetchData: false, table: {toolbar: {items: [
        {id: 'search', type: 'quickSearch', properties: {field: 'query', searchVisibleColumns: true}},
    ]}}};
    const columns = [
        {id: '__select__', type: 'checkbox', multiSelect: true, selectionDisabledWhen: {source: 'row', field: 'locked', equals: true}},
        {id: 'name', name: 'Name'},
    ];
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    const search = query => act(async () => source.setFilter({filter: {query}}));
    const all = () => host.querySelector('input[aria-label="Select all rows"]');
    const checked = () => source.getSelection().selection.map(row => row.id);
    try {
        await act(async () => root.render(<BasicTable container={container} context={context} columns={columns}/>));
        await search('North');
        expect(host.querySelectorAll('td[data-col="name"]')).toHaveLength(1);
        await act(async () => all().click());
        expect(all().checked).toBe(true);
        expect(checked()).toEqual([1, 4]);
        await search('North');
        expect(checked()).toEqual([1, 4]);
        await search('East');
        expect(all().checked).toBe(false);
        expect(checked()).toEqual(selectionRetention ? [1, 4] : []);
        await search('South');
        expect(all()?.disabled ?? true).toBe(true);
    } finally {
        await act(async () => root.unmount());
        root = null;
        owner.dispose();
    }
});

// Synthetic server pages use the same window action for the header and the
// toolbar. The action owns the full matching set and discards stale responses.
it.each(['baseline', 'design-system-2'])('delegates a server header check to the declared action in %s', async themeId => {
    const records = [{id: 1}, {id: 2}, {id: 3}, {id: 4}];
    const pending = [];
    const selectMatches = vi.fn(async ({context}) => {
        const request = Promise.withResolvers();
        const {input, windowForm} = context.signals;
        const scope = input.peek();
        pending.push(request);
        windowForm.value = {selecting: true};
        try {
            const rows = await request.promise;
            if (input.peek() !== scope) return false;
            context.handlers.dataSource.setSelected({selection: rows});
        } catch (error) {
            windowForm.value = {failure: error.message};
            return false;
        } finally {
            windowForm.value = {...windowForm.peek(), selecting: false};
        }
    });
    const owner = Context('header-scope-' + themeId, {
        actions: {import: () => ({selectMatches})},
        dataSource: {records: {
            autoFetch: false, cardinality: 'collection', selectionMode: 'multi', selectionRetention: 'pages',
            uniqueKey: [{field: 'id'}], filterMode: 'server', paginationMode: 'server', paging: {enabled: true, size: 2},
        }},
    }, 'records', {});
    owner.init();
    const context = owner.Context('records');
    const source = context.handlers.dataSource;
    source.setCollection(records.slice(0, 2));
    context.signals.control.value = {loaded: true};
    context.signals.collectionInfo.value = {totalCount: 4, pageCount: 2};
    const columns = [
        {id: 'check', type: 'checkbox', multiSelect: true,
            selectionDisabledWhen: {source: 'windowForm', field: 'selecting', equals: true},
            on: [{event: 'onSelectAll', handler: 'selectMatches'}]},
        {id: 'id', name: 'ID'},
    ];
    const container = {id: 'records', fetchData: false, table: {presentation: 'list-page'}};
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    const header = () => host.querySelector('input[aria-label="Select all rows"]');
    const click = () => act(async () => header().click());
    const selection = () => source.getSelection().selection;
    try {
        await act(async () => root.render(<ForgeThemeProvider themeId={themeId}>
            <BasicTable container={container} context={context} columns={columns}/>
        </ForgeThemeProvider>));
        await act(async () => source.setSelected({selection: records.slice(0, 2)}));
        expect(header().checked).toBe(false);
        await click();
        expect(selectMatches).toHaveBeenCalledTimes(1);
        expect(selectMatches.mock.calls[0][0].context).toBe(context);
        expect(header().disabled).toBe(true);
        expect(host.querySelectorAll('input[aria-label="Row selection unavailable"]:disabled')).toHaveLength(2);
        await click();
        expect(selectMatches).toHaveBeenCalledTimes(1);
        await act(async () => pending[0].reject(new Error('Unavailable')));
        expect(context.signals.windowForm.peek().failure).toBe('Unavailable');
        expect(selection()).toEqual(records.slice(0, 2));
        expect(header().checked).toBe(false);
        await click();
        await act(async () => {
            context.signals.input.value = {...context.signals.input.peek(), filter: {name: 'updated'}};
            source.resetSelection();
            pending[1].resolve(records);
        });
        expect(selection()).toEqual([]);
        await act(async () => { context.signals.control.value = {loaded: true, stale: true}; });
        expect(header().disabled).toBe(true);
        await click();
        expect(selectMatches).toHaveBeenCalledTimes(2);
        await act(async () => { context.signals.control.value = {loaded: true}; });
        await click();
        await act(async () => pending[2].resolve(records));
        expect(selection()).toEqual(records);
        expect(header().checked).toBe(true);
        await click();
        expect(selection()).toEqual([]);
        expect(selectMatches).toHaveBeenCalledTimes(3);
    } finally {
        await act(async () => root.unmount());
        root = null;
        owner.dispose();
    }
});

it('uses the compound record key for single selection when client paging and filtering move rows', async () => {
    const metadata = {
        actions: {import: () => ({})},
        dataSource: {records: {
            autoFetch: false,
            cardinality: 'collection',
            selectionMode: 'single',
            uniqueKey: [{field: 'group'}, {field: 'id'}],
            filterMode: 'client',
            filterSet: [{name: 'records', default: true, template: [
                {id: 'name', field: 'name', operator: 'contains'},
                {id: 'group', field: 'group', operator: 'contains'},
            ]}],
            paginationMode: 'client',
            paging: {enabled: true, size: 2},
        }},
    };
    const owner = Context('native-paged-single-selection-test', metadata, 'records', {});
    owner.init();
    const context = owner.Context('records');
    const source = context.handlers.dataSource;
    source.setCollection([
        {group: 'A', id: 1, name: 'Shared'},
        {group: 'B', id: 1, name: 'Shared'},
        {group: 'C', id: 2, name: 'Other'},
        {group: 'D', id: 1, name: 'Shared'},
    ]);
    context.signals.control.value = {loaded: true};
    const container = {id: 'records', fetchData: false, table: {toolbar: {items: []}}};
    const columns = [{id: 'group', name: 'Group'}, {id: 'name', name: 'Name'}];
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const visibleGroups = () => [...host.querySelectorAll('tbody td[data-col="group"]')].map(cell => cell.textContent);
    const selectedGroups = () => [...host.querySelectorAll('tbody tr.selected-row td[data-col="group"]')].map(cell => cell.textContent);
    const clickName = index => act(async () => host.querySelectorAll('tbody td[data-col="name"]')[index].click());
    try {
        await act(async () => root.render(<BasicTable container={container} context={context} columns={columns}/>));
        await act(async () => source.setPage(2));
        expect(visibleGroups()).toEqual(['C', 'D']);
        await clickName(1);
        expect(selectedGroups()).toEqual(['D']);

        await act(async () => source.setFilter({filter: {name: 'Shared'}}));
        expect(visibleGroups()).toEqual(['A', 'B']);
        await clickName(1);
        expect(selectedGroups()).toEqual(['B']);
        expect(source.getSelection().selected).toMatchObject({group: 'B', id: 1});

        await act(async () => source.setFilter({filter: {group: 'B'}}));
        expect(visibleGroups()).toEqual(['B']);
        expect(selectedGroups()).toEqual(['B']);
        await clickName(0);
        expect(selectedGroups()).toEqual([]);
        expect(source.getSelection().selected).toBeNull();

        const syntheticRow = {group: 'B', id: 1, name: 'Shared'};
        await act(async () => {
            source.toggleSelection({row: syntheticRow, rowIndex: -1});
            source.toggleSelection({row: {...syntheticRow}, rowIndex: -1});
        });
        expect(source.getSelection().selected).toBe(syntheticRow);
    } finally {
        await act(async () => root.unmount());
        root = null;
        owner.dispose();
    }
});

it.each([
    ['keyless', {selectionMode: 'single'}, undefined],
    ['read-only', {selectionMode: 'none', uniqueKey: [{field: 'group'}]}, undefined],
    ['multi-select', {selectionMode: 'multi', uniqueKey: [{field: 'group'}]}, [{group: 'A'}, {group: 'B'}]],
])('preserves %s selection behavior when rows share a visible index', (label, configuration, expectedSelection) => {
    const metadata = {
        actions: {import: () => ({})},
        dataSource: {records: {autoFetch: false, ...configuration}},
    };
    const owner = Context(`native-selection-compatibility-${label}`, metadata, 'records', {});
    owner.init();
    try {
        const source = owner.Context('records').handlers.dataSource;
        source.toggleSelection({row: {group: 'A'}, rowIndex: 0});
        source.toggleSelection({row: {group: 'B'}, rowIndex: 0});
        if (expectedSelection) {
            expect(source.getSelection().selection).toEqual(expectedSelection);
        } else {
            expect(source.getSelection().selected).toBeNull();
        }
    } finally {
        owner.dispose();
    }
});

it.each(['baseline', 'design-system-2'])('updates table height when its enclosing panel scrolls (%s)', async theme => {
    const owner = Context(`table-scrolling-${theme}`, {
        actions: {import: () => ({})},
        dataSource: {records: {autoFetch: false, cardinality: 'collection'}},
    }, 'records', {});
    owner.init();
    const context = owner.Context('records');
    context.handlers.dataSource.setCollection([{id: 1}]);
    context.signals.control.value = {loaded: true};
    host = document.createElement('div');
    host.style.overflowY = 'auto';
    Object.defineProperty(host, 'clientHeight', {value: 600});
    document.body.append(host);
    root = createRoot(host);
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    try {
        await act(async () => root.render(
            <ForgeThemeProvider themeId={theme}>
                <ForgeThemeBoundary>
                    <BasicTable container={{id: 'records', fetchData: false, table: {}}} context={context}
                        columns={[{id: 'id', name: 'ID'}]}/>
                </ForgeThemeBoundary>
            </ForgeThemeProvider>,
        ));
        const table = host.querySelector('.basic-table-wrapper');
        const rows = host.querySelector('.basic-table-scroll');
        const height = () => table.style.getPropertyValue('--forge-table-available-height');
        const measure = vi.spyOn(host, 'getBoundingClientRect');
        const tablePosition = vi.spyOn(table, 'getBoundingClientRect').mockReturnValue({top: 550});
        await act(async () => {
            window.dispatchEvent(new Event('resize'));
            await nextFrame();
        });
        expect(height()).toBe('160px');

        measure.mockClear();
        tablePosition.mockReturnValue({top: 300});
        await act(async () => {
            host.dispatchEvent(new Event('scroll'));
            host.dispatchEvent(new Event('scroll'));
            await nextFrame();
        });
        expect(height()).toBe('300px');
        expect(measure).toHaveBeenCalledTimes(1);

        measure.mockClear();
        await act(async () => {
            rows.dispatchEvent(new Event('scroll'));
            await nextFrame();
        });
        expect(measure).not.toHaveBeenCalled();
        expect(height()).toBe('300px');
    } finally {
        await act(async () => root.unmount());
        root = null;
        owner.dispose();
    }
});



it.each([['baseline', 'light'], ['design-system-2', 'dark'], ['partner-review', 'light']])(
    'reads summary values from the scoped native metrics in %s %s',
    async (theme, mode) => {
        const metadata = {
            actions: {import: () => ({})},
            dataSource: {
                records: {autoFetch: false, cardinality: 'collection', uniqueKey: [{field: 'id'}]},
                bounds: {autoFetch: false, cardinality: 'collection'},
            },
        };
        const owner = Context('bound-table-summary-test', metadata, 'records', {});
        owner.init();
        const context = owner.Context('records');
        const bounds = owner.Context('bounds');
        context.handlers.dataSource.setCollection([{id: 1, name: 'Sample record'}]);
        context.signals.control.value = {loaded: true};
        bounds.signals.metrics.value = {bounds: {start: '2027-01-04', end: '2027-01-09'}};
        const columns = [
            {id: 'name', name: 'Name', sticky: 'left'},
            {id: 'start', name: 'Start', format: 'date', cellProperties: {summary: {field: 'bounds.start', dataSourceRef: 'bounds'}}},
            {id: 'end', name: 'End', format: 'date', cellProperties: {summary: {field: 'bounds.end', dataSourceRef: 'bounds'}}},
        ];
        const container = {id: 'records', fetchData: false, table: {presentation: 'list-page', toolbar: {items: []}}};
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        const render = async visibleColumns => act(async () => root.render(
            <ForgeThemeProvider themeId={theme} componentSystem="shared" mode={mode}><ForgeThemeBoundary>
                <BasicTable container={container} context={context} columns={visibleColumns}/>
            </ForgeThemeBoundary></ForgeThemeProvider>));
        const cell = id => host.querySelector(`[data-summary-column="${id}"]`);
        const label = () => host.querySelector('tfoot [role="status"]').textContent;
        try {
            await render(columns);
            expect(label()).toContain('Summary: 1');
            expect(cell('start').textContent).toBe('Jan 4, 2027');
            expect(cell('end').textContent).toBe('Jan 9, 2027');
            await render(columns.filter(column => column.id !== 'name'));
            expect(cell('start').textContent).toContain('Jan 4, 2027');
            expect(label()).toContain('Summary: 1');
            await act(async () => { bounds.signals.metrics.value = {bounds: {start: '2027-02-04'}}; });
            expect(cell('start').textContent).toContain('Feb 4, 2027');
            expect(cell('end').textContent).toBe('');
        } finally {
            await act(async () => root.unmount());
            root = null;
            owner.dispose();
        }
    }
);

it.each([['design-system-2', 'light'], ['partner-review', 'dark']])(
    'keeps the summary aligned with frozen and scrolling tracks in %s %s',
    async (theme, mode) => {
        const metadata = {actions: {import: () => ({})}, dataSource: {
            records: {autoFetch: false, cardinality: 'collection', selectionMode: 'multi', uniqueKey: [{field: 'id'}]},
        }};
        const owner = Context(`frozen-table-summary-${theme}`, metadata, 'records', {});
        owner.init();
        const context = owner.Context('records');
        context.handlers.dataSource.setCollection([{id: 1, name: 'Sample record', units: 12, amount: 24}]);
        context.signals.control.value = {loaded: true};
        context.signals.metrics.value = {totals: {amount: 24}};
        const columns = [
            {id: '__select__', type: 'checkbox', multiSelect: true, width: 42},
            {id: 'id', name: 'ID', sticky: 'left', width: 72},
            {id: 'name', name: 'Name', sticky: 'left', width: 180},
            {id: 'units', name: 'Units', sticky: 'left', width: 100, align: 'right', cellProperties: {summary: {field: 'totals.units'}}},
            {id: 'notes', name: 'Notes', width: 360},
            {id: 'amount', name: 'Amount', width: 120, align: 'right', cellProperties: {summary: {field: 'totals.amount'}}},
        ];
        const container = {id: 'records', fetchData: false, table: {presentation: 'list-page', toolbar: {items: []}}};
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
        const render = async visibleColumns => act(async () => root.render(
            <ForgeThemeProvider themeId={theme} componentSystem="shared" mode={mode}><ForgeThemeBoundary>
                <BasicTable container={container} context={context} columns={visibleColumns}/>
            </ForgeThemeBoundary></ForgeThemeProvider>));
        const heading = id => host.querySelector(`thead [data-column-id="${id}"]`);
        const footer = id => host.querySelector(`tfoot [data-summary-column="${id}"]`);
        const summaryLabel = () => host.querySelector('tfoot [role="status"]').closest('td');
        const labelLimit = () => host.querySelector('tfoot [role="status"]').style.maxInlineSize;
        const trackCount = () => [...host.querySelectorAll('tfoot td')].reduce((count, cell) => count + cell.colSpan, 0);
        const resize = width => act(async () => {
            Object.defineProperty(host.querySelector('.basic-table-wrapper'), 'clientWidth', {value: width, configurable: true});
            window.dispatchEvent(new Event('resize'));
            await new Promise(resolve => requestAnimationFrame(resolve));
        });
        try {
            await render(columns);
            await resize(600);

            expect(heading('__select__').classList.contains('is-sticky-left')).toBe(false);
            expect(heading('id').classList.contains('is-sticky-left')).toBe(true);
            expect(summaryLabel().previousElementSibling).toBe(footer('__select__'));
            expect(summaryLabel().colSpan).toBe(3);
            expect(summaryLabel().classList.contains('is-sticky-edge')).toBe(true);
            expect(summaryLabel().style.left).toBe(heading('id').style.left);
            expect(footer('amount').textContent).toBe('24');
            expect(footer('amount').style.left).toBe('');
            expect(trackCount()).toBe(columns.length);

            await act(async () => { context.signals.metrics.value = {totals: {units: 0, amount: 24}}; });
            expect(summaryLabel().colSpan).toBe(2);
            expect(summaryLabel().classList.contains('is-sticky-edge')).toBe(false);
            expect(footer('units').textContent).toBe('0');
            expect(footer('units').classList.contains('is-sticky-edge')).toBe(true);
            expect(footer('units').style.left).toBe(heading('units').style.left);
            expect(footer('units').style.left).toBe('252px');
            expect(labelLimit()).toBe('252px');
            expect(trackCount()).toBe(columns.length);

            await render(columns.filter(column => column.id !== 'name'));
            expect(summaryLabel().colSpan).toBe(1);
            expect(footer('units').style.left).toBe(heading('units').style.left);
            expect(footer('units').style.left).toBe('72px');
            expect(labelLimit()).toBe('72px');
            expect(trackCount()).toBe(columns.length - 1);

            await resize(1200);
            expect(summaryLabel().classList.contains('is-sticky-left')).toBe(false);
            expect(labelLimit()).toBe('');
            expect(footer('units').style.left).toBe('');
        } finally {
            await act(async () => root.unmount());
            root = null;
            owner.dispose();
        }
    }
);
