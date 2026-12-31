// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {Context} from '../../core/context/Context.jsx';
import {injectActions} from '../../actions/action.js';
import sharedHooks from '../../../testdata/table-source-binding/hooks.json';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {ForgeThemeProvider, ForgeThemeBoundary} from '../ThemeBoundary.jsx';
import Basic from './Basic.jsx';
import EditableTextCell from './basic/EditableTextCell.jsx';
import '../../packs/blueprint/index.jsx';

let host, root, owner, fixtureSequence=0;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); owner?.dispose(); host.remove(); });

it.each([['light','design-system-2',1280],['dark','synthetic',390],['light','synthetic',390],['dark','design-system-2',1280]])
('keeps activation separate from a committed cell edit in %s %s at %i',async(mode,themeId,width)=>{
    const save=vi.fn(), open=vi.fn();
    const render=(props={})=>act(async()=>root.render(
        <SettingProvider endpoints={{}} connectorConfig={{}}>
          <ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared">
            <ForgeThemeBoundary><EditableTextCell value="Original" label="Record name" commitOnBlur
              onClick={open} onChange={save} operationControlId="row1" required {...props}/>
            </ForgeThemeBoundary>
          </ForgeThemeProvider>
        </SettingProvider>));
    const input=()=>host.querySelector('input');
    const start=async()=>{
        await act(async()=>host.querySelector('[aria-label="Edit Record name"]').click());
        expect(document.activeElement).toBe(input());
    };
    const type=async value=>act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),value);
        input().dispatchEvent(new Event('input',{bubbles:true}));
    });
    const key=async(key,composing=false)=>act(async()=>{
        input().dispatchEvent(new KeyboardEvent('keydown',{key,isComposing:composing,bubbles:true,cancelable:true}));
    });
    vi.stubGlobal('innerWidth',width);
    try {
        await render();
        await act(async()=>host.querySelector('.forge-table-link').click());
        expect(open).toHaveBeenCalledTimes(1);
        await start(); await type('A'); await type('Edited');
        await key('Enter',true);
        expect(save).not.toHaveBeenCalled();
        await key('Enter');
        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0].target.value).toBe('Edited');
        await start(); await type('Discard'); await key('Escape');
        expect(host.textContent).toContain('Original');
        await start(); await type('Original'); await act(async()=>input().blur());
        await start(); await type(''); await key('Enter');
        expect(input().getAttribute('aria-invalid')).toBe('true');
        await type('After blur'); await act(async()=>input().blur());
        expect(save).toHaveBeenCalledTimes(2);
        expect(save.mock.calls[1][0].target.value).toBe('After blur');
        await start(); await type('Stale'); await render({operationControlId:'row2',value:'Different'});
        expect(save).toHaveBeenCalledTimes(2);
        await start(); await type('Revoked');
        await render({operationControlId:'row2',value:'Different',readOnly:true});
        expect(input()).toBeNull();
        expect(save).toHaveBeenCalledTimes(2);
        await render({readOnly:true});
        expect(host.querySelector('[aria-label="Edit Record name"]')).toBeNull();
        await act(async()=>host.querySelector('.forge-table-link').click());
        expect(open).toHaveBeenCalledTimes(2);
        await render({disabled:true});
        expect(host.querySelector('button')).toBeNull();
    } finally {
        vi.unstubAllGlobals();
    }
});

async function fixture(mode = 'light', themeId = 'design-system-2', options = {}) {
    const rows = [{id: 1, name: 'Zulu', group: 'A', email: 'one@example.com', editable: true}, {id: 2, name: 'Alpha', group: 'B', email: 'two@example.com', editable: false}];
    const filters = [{name: 'records', default: true, template: [{id: 'group', field: 'group', label: 'Group', operator: 'in', options: [{value: 'A', label: 'Group A'}, {value: 'B', label: 'Group B'}]}, {id: 'name', field: 'name', label: 'Name', operator: 'contains'}]}];
    owner = Context(`list-interaction-test-${++fixtureSequence}`, {dataSource: {records: {autoFetch: false, selectionMode: 'none', sortMode: 'client', filterMode: 'client', uniqueKey: [{field: 'id'}], filterSet: filters}}, actions: {import: () => ({})}}, 'records');
    owner.init();
    const context = owner.Context('records');
    context.handlers.dataSource.setCollection(rows);
    context.signals.control.value = {loaded: true};
    const saved = vi.fn(async () => null);
    const services = {tablePreferences: {get: async () => options.preferences || null, set: saved}};
    const columns = [{id: 'starred', name: '', icon: 'lucide:star', tooltip: 'Starred', width: 48, sticky: 'left'}, {id: 'id', name: 'ID', width: 100, sticky: 'left', sortable: true}, {id: 'name', name: 'Name', width: 200, sticky: 'left', sortable: true}, {id: 'hidden', name: 'Hidden', visible: false}, {id: 'group', name: 'Group', width: 120, sortable: true}, {id: 'email', name: 'Email', width: 230, type: 'editableText', readOnlyWhen: {source: 'row', field: 'editable', equals: false}}];
    columns.push(...(options.columns || []));
    const render = (theme, presentation = options.presentation || 'list-page') => root.render(<SettingProvider endpoints={{}} connectorConfig={{}} services={services}><ForgeThemeProvider themeId={theme} mode={mode} componentSystem="shared"><ForgeThemeBoundary><Basic context={context} container={{id: 'interaction-records', title: 'Records', fetchData: false, table: {presentation, fillRemainingWidth: options.fillRemainingWidth, toolbar: {items: options.toolbarItems || []}}}} columns={columns}/></ForgeThemeBoundary></ForgeThemeProvider></SettingProvider>);
    await act(async () => render(themeId));
    const order = () => [...host.querySelectorAll('thead th[data-column-id]')].map(node => node.dataset.columnId);
    const drag = async (from, to) => act(async () => {
        const dataTransfer = {effectAllowed: '', dropEffect: '', setData: vi.fn()};
        for (const [type, id] of [['dragstart', from], ['dragover', to], ['drop', to], ['dragend', from]]) {
            const event = new Event(type, {bubbles: true, cancelable: true});
            Object.defineProperty(event, 'dataTransfer', {value: dataTransfer});
            host.querySelector(`th[data-column-id="${id}"]`).dispatchEvent(event);
        }
    });
    return {context, saved, order, drag, render};
}

it.each(['light', 'dark'])('reorders headers through existing preferences and preserves hidden/frozen columns (%s)', async mode => {
    const f = await fixture(mode);
    await f.drag('group', 'email');
    expect(f.order()).toEqual(['starred', 'id', 'name', 'email', 'group']);
    const preferences = f.saved.mock.calls.at(-1)[1];
    expect(preferences.columns.map(column => column.id)).toEqual(['starred', 'id', 'name', 'hidden', 'email', 'group']);
    expect(preferences.columns.find(column => column.id === 'hidden').visible).toBe(false);
    await f.drag('name', 'group');
    await f.drag('starred', 'id');
    expect(f.order()).toEqual(['starred', 'id', 'name', 'email', 'group']);
    expect(f.saved).toHaveBeenCalledTimes(1);
    const email = host.querySelector('th[data-column-id="email"]');
    expect(email.querySelector('.forge-table-header-content').tabIndex).toBe(0);
    await act(async () => email.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true})));
    expect(f.order()).toEqual(['starred', 'id', 'name', 'group', 'email']);
});

it('measures the current table after switching presentation instead of observing a detached wrapper', async () => {
    const observers = [];
    globalThis.ResizeObserver = class {
        constructor() { this.elements = []; this.disconnected = false; observers.push(this); }
        observe(element) { this.elements.push(element); }
        unobserve() {}
        disconnect() { this.disconnected = true; }
    };
    const f = await fixture('light', 'design-system-2', {presentation: 'table'});
    const previous = host.querySelector('.basic-table-wrapper');
    await act(async () => f.render('design-system-2', 'list-page'));
    const current = host.querySelector('.basic-table-wrapper');
    expect(previous.isConnected).toBe(false);
    expect(current).not.toBe(previous);
    expect(observers.some(observer => observer.elements.includes(previous) && observer.disconnected)).toBe(true);
    expect(observers.some(observer => observer.elements.includes(current) && !observer.disconnected)).toBe(true);
});

it.each([['light','design-system-2'],['dark','synthetic']])(
    'counts a search once and clears the applied filters through the table in %s %s', async (mode,theme) => {
        const f = await fixture(mode, theme, {toolbarItems:[
            {id:'filterList', label:'Filter view', icon:'filter', properties:{clearAppliedFilters:true}},
            {id:'search', type:'quickSearch', appearance:'field', properties:{
                placeholder:'Find records', visibleFields:{queryParameter:'term', parameter:'fields', columns:['name']},
            }},
        ]});
        await act(async()=>{f.context.signals.input.value = {...f.context.signals.input.peek(),
            page:3, filter:{group:['A','B'], term:'Zulu', fields:['name']}};});
        const submit = vi.spyOn(f.context.handlers.dataSource,'setFilter');
        await act(async()=>host.querySelector('button[aria-label="Filter view"]').click());
        const clear = [...document.querySelectorAll('button')].find(node=>node.textContent==='Clear Applied Filters (2)');
        expect(clear).toBeTruthy();
        expect(submit).not.toHaveBeenCalled();
        await act(async()=>clear.click());
        expect(submit).toHaveBeenCalledTimes(1);
        expect(submit.mock.calls[0][0]).toMatchObject({filter:{},reset:true});
        expect(f.context.signals.input.peek()).toMatchObject({page:1});
        expect(f.context.signals.input.peek().filter).toEqual({});
        expect(host.querySelector('input[aria-label="Find records"]').value).toBe('');
    });

it.each(['light', 'dark'])('removes only the chosen applied filter using the native filter path (%s)', async mode => {
    const f = await fixture(mode);
    await act(async () => {f.context.signals.input.value = {...f.context.signals.input.peek(), filter: {group: ['A'], name: 'Zulu'}};});
    expect(host.querySelector('.forge-list-page__filters').textContent).toContain('Group: Group A');
    expect(host.querySelectorAll('.forge-list-page__filters .forge-removable-chip')).toHaveLength(2);
    await act(async () => host.querySelector('button[aria-label="Remove Group filter"]').click());
    expect(f.context.signals.input.peek().filter).toEqual({name: 'Zulu'});
    expect(host.querySelector('.forge-list-page__filters').textContent).toContain('Name: Zulu');
    expect(host.querySelector('button[aria-label="Remove Group filter"]')).toBeNull();
    await act(async () => host.querySelector('button[aria-label="Remove Name filter"]').click());
    expect(host.querySelector('.forge-list-page__filters')).toBeNull();
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
});

it.each(['light','dark'])('summarizes multiple choices per category without discarding their native values (%s)',async mode=>{
    const f=await fixture(mode);
    await act(async()=>{f.context.signals.input.value={...f.context.signals.input.peek(),filter:{group:['A','B'],name:'Alpha'}};});
    expect(host.querySelector('.forge-list-page__filters').textContent).toContain('Group: 2 Selected');
    expect(host.querySelector('.forge-list-page__filters').textContent).not.toContain('Group A, Group B');
    expect(f.context.signals.input.peek().filter.group).toEqual(['A','B']);
    await act(async()=>host.querySelector('button[aria-label="Remove Group filter"]').click());
    expect(f.context.signals.input.peek().filter).toEqual({name:'Alpha'});
});

it('keeps sorting, icon-only headers and inline read-only restrictions independent', async () => {
    await fixture();
    expect(host.querySelector('th[data-column-id="starred"] svg')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Edit Email 1"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Edit Email 2"]')).toBeNull();
    await act(async()=>host.querySelector('button[aria-label="Edit Email 1"]').click());
    expect(host.querySelector('input[aria-label="Email 1"]').readOnly).toBe(false);
    expect(host.querySelector('input[aria-label="Email 2"]')).toBeNull();
    const names = () => [...host.querySelectorAll('td[data-col="name"]')].map(node => node.textContent.trim());
    await act(async () => host.querySelector('button[aria-label="Sort by Name"]').click());
    expect(names()).toEqual(['Alpha', 'Zulu']);
    await act(async () => host.querySelector('button[aria-label="Sort by Name"]').click());
    expect(names()).toEqual(['Zulu', 'Alpha']);
});

it('keeps declared presentation and filter state when switching brand', async () => {
    const f = await fixture();
    await act(async () => {f.context.signals.input.value = {...f.context.signals.input.peek(), filter: {group: ['A']}};});
    await act(async () => f.render('another-brand'));
    expect(host.querySelector('.forge-list-page')).not.toBeNull();
    expect(host.querySelector('[draggable="true"]')).not.toBeNull();
    expect(host.querySelector('.forge-list-page__filter-chip')).not.toBeNull();
    expect(host.querySelector('th[data-column-id="starred"] svg')).not.toBeNull();
});

it.each(['light', 'dark'])('excludes theme-hidden columns from layout and Customize without losing other-theme preferences (%s)', async mode => {
    const f = await fixture(mode, 'design-system-2', {
        columns: [{id: 'details', name: 'Details', width: 80, hiddenInThemes: ['design-system-2']}],
        fillRemainingWidth: true,
        toolbarItems: [{id: 'settings', label: 'Customize', on: [{event: 'onClick', handler: 'table.openSetting'}]}],
        preferences: {version: 1, columns: [{id: 'details', visible: true, width: 96}], frozenColumnIds: ['details']},
    });
    const columnCount = () => host.querySelectorAll('colgroup col').length;
    expect(f.order()).not.toContain('details');
    expect(host.querySelector('td[data-col="details"]')).toBeNull();
    expect(columnCount()).toBe(f.order().length);
    await act(async () => host.querySelector('[data-testid="toolbar-btn-settings"]').click());
    const dialog = document.querySelector('.forge-table-settings');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).not.toContain('Details');
    const allColumns = [...dialog.querySelectorAll('[role="option"]')].find(node => node.textContent === 'All Columns');
    await act(async () => allColumns.querySelector('a').click());
    expect(dialog.textContent).not.toContain('Details');
    const apply = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Apply');
    expect(apply.disabled).toBe(false);
    await act(async () => apply.click());
    expect(f.order()).not.toContain('details');
    expect(f.saved.mock.calls.at(-1)[1].columns.find(column => column.id === 'details')).toMatchObject({visible: true, width: 96});
    expect(f.saved.mock.calls.at(-1)[1].frozenColumnIds).toContain('details');
    await act(async () => f.render('baseline'));
    expect(f.order()).toContain('details');
    expect(host.querySelector('td[data-col="details"]')).not.toBeNull();
    expect(host.querySelector('th[data-column-id="details"]').style.width).toBe('96px');
    await act(async () => f.render('design-system-2'));
    expect(f.order()).not.toContain('details');
    expect(columnCount()).toBe(f.order().length);
});


it.each([['light', 'design-system-2'], ['dark', 'synthetic']])(
    'uses the native segmented view before Customize with %s %s appearance',
    async (mode, themeId) => {
        const {context} = await fixture(mode, themeId, {toolbarItems: [
            {id: 'settings', label: 'Customize view', icon: 'settings', hideLabel: true, align: 'right'},
            {id: 'view', label: 'Record view', type: 'radio', appearance: 'segmented',
                scope: 'windowForm', align: 'right', value: 'all',
                options: [{value: 'open', label: 'Open'}, {value: 'closed', label: 'Closed'}, {value: 'all', label: 'All'}],
                disabledWhen: {source: 'windowForm', field: 'locked', equals: true}},
        ]});
        const toolbar = host.querySelector('.forge-list-page__actions');
        const control = toolbar.querySelector('[role="group"][aria-label="Record view"]');
        const options = [...control.querySelectorAll('button')];
        const customize = toolbar.querySelector('button[aria-label="Customize view"]');
        expect(control.compareDocumentPosition(customize) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(options.map(option => option.textContent)).toEqual(['Open', 'Closed', 'All']);
        expect(options[2].getAttribute('aria-pressed')).toBe('true');
        await act(async () => options[0].click());
        expect(context.signals.windowForm.peek().view).toBe('open');
        expect(options[0].getAttribute('aria-pressed')).toBe('true');
        await act(async () => {
            context.signals.windowForm.value = {view: 'open', locked: true};
        });
        expect(options.every(option => option.disabled)).toBe(true);
    },
);

it('projects the shared native hook fixture with the declared alias and a single batched read', async () => {
    const metadata = structuredClone(sharedHooks);
    injectActions(metadata);
    const container = metadata.view.content.containers[0];
    const source = metadata.view.content.dataSourceRef;
    owner = Context(`table-hook-test-${++fixtureSequence}`, metadata, source);
    owner.init();
    const context = owner.Context(source);
    const reader = context.Context('soundings');
    const get = vi.spyOn(reader.connector, 'get').mockResolvedValue({
        rows: [{code: 'b', level: 9}, {code: 'a', level: 0}],
    });
    const rows = [{code: 'a'}, {code: 'b'}];
    context.handlers.dataSource.setCollection(rows);
    context.signals.control.value = {loaded: true};
    context.signals.windowForm.value = {unit: 'm'};
    const event = metadata.dataSource[source].on.find(item => item.event === 'onSuccess');
    await act(async () => {
        expect(context.lookupHandler(event.handler)({context, collection: rows})).toBe(true);
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0].inputParameters).toEqual({Codes: ['a', 'b']});
    expect(context.signals.collection.peek()).toEqual([{code: 'a', level: 0}, {code: 'b', level: 9}]);
    await act(async () => root.render(
        <SettingProvider endpoints={{}} connectorConfig={{}}>
            <Basic context={context} container={container} columns={container.table.columns}/>
        </SettingProvider>
    ));
    expect(host.textContent).toContain('tideBoard/stations/0/m');
    expect(host.textContent).toContain('tideBoard/stations/9/m');
    expect(get).toHaveBeenCalledTimes(1);
    expect(rows).toEqual([{code: 'a'}, {code: 'b'}]);
});
