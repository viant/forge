import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it} from 'vitest';
import {ForgeThemeProvider, ForgeThemeBoundary} from '../ThemeBoundary.jsx';
import BasicTable from './Basic.jsx';
import {Context} from '../../core/context/Context.jsx';
import '../../packs/blueprint/index.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root, host;
afterEach(async () => {if (root) await act(async () => root.unmount()); host?.remove(); root = null; host = null;});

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

