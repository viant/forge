import React, {act, useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import TableViewPresets from './TableViewPresets.jsx';
import {useTableViews} from './useTableViews.js';
import SettingsDialog from './SettingsDialog.jsx';
import WindowContent from '../WindowContent.jsx';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {activeWindows, getFormSignal, removeSignalsForKey} from '../../core/store/signals.js';
import {registerContainerRenderer} from '../../runtime/containerRendererRegistry.js';

let host, root;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {await act(async () => root.unmount()); host.remove();});
const baseColumns = [{id: 'a', name: 'Attribute', visible: true}, {id: 'b', name: 'Reach', visible: true}];
const preferences = {version: 1, columns: [{id: 'b', visible: false}, {id: 'a', visible: true}], density: 'compact'};

const publishedColumns = [
    {id: 'a', name: 'Attribute', visible: true, nonExcludable: false},
    {id: 'b', name: 'Reach', visible: false, nonExcludable: false},
];
const windowViews = {key: 'grid', actions: {list: 'views.list'}};
registerContainerRenderer('test.published-saved-views', function PublishedViews({context}) {
    const [open, setOpen] = useState(false);
    const scopedContext = useMemo(() => ({
        identity: context.identity,
        lookupHandler: () => async ({key}) => {
            const reader = context.Context('views').handlers.dataSource;
            return (await reader.fetchRecords({parameters: {key}})).data;
        },
    }), [context]);
    const model = useTableViews({context: scopedContext, config: windowViews, active: open});
    const columns = useMemo(() => publishedColumns.map(column => ({...column})), [context]);
    return <>
        <button onClick={() => setOpen(true)}>Customize</button>
        <SettingsDialog isOpen={open} onClose={() => setOpen(false)} presentation="drawer"
            columns={columns} savedViews={model}/>
    </>;
});

it.each(['admitted', 'denied', 'changed', 'superseded', 'transient'])('explicitly re-admits a stale saved-view read: %s', async outcome => {
    const windowId = 'published-saved-views';
    const uri = 'window://sample/records';
    const hash = 'a'.repeat(64);
    const resource = {uri, providerIdentity: 'example-local', kind: 'published', revision: '1',
        contentFingerprint: hash, authorityBinding: 'scope-a'};
    const mounted = {windowId, windowKey: uri, providerIdentity: resource.providerIdentity, resourceRef: {uri, revision: '1'}};
    const definition = {
        resource,
        dataSource: {views: {service: {URL: '/v1/api/datasources/views/fetch?cohort=1', method: 'POST'}, autoFetch: false}},
        view: {content: {id: 'records', kind: 'test.published-saved-views', fetchData: false}},
    };
    const headers = {'X-Artifact-Hash': hash, ETag: '"' + hash + '.cohort-v2"'};
    let owner = 'old-credential', metadataGets = 0, reads = 0;
    const unexpected = vi.fn();
    const recover = vi.fn(({rebind}) => rebind());
    vi.stubGlobal('fetch', vi.fn(async (url, request) => {
        if (String(url).includes('/datasources/views/')) {
            reads++;
            if (metadataGets === 1) return Response.json({code: 'window_binding_required', scope: 'window'}, {status: 403});
            return Response.json({data: [{id: 7, name: 'Saved view', preferences}]});
        }
        if (request.method !== 'GET') return unexpected(url, request);
        if (++metadataGets > 1 && outcome === 'denied') {
            return Response.json({message: 'Access denied', code: 'resource_denied', scope: 'window'}, {status: 403});
        }
        if (metadataGets === 2 && outcome === 'transient') {
            return Response.json({message: 'Service unavailable'}, {status: 503});
        }
        const data = metadataGets > 1 && outcome === 'changed'
            ? {...definition, resource: {...resource, authorityBinding: 'scope-b'}}
            : definition;
        if (metadataGets > 1 && outcome === 'superseded') {
            const form = getFormSignal(windowId + ':windowForm');
            form.value = {...form.peek(), concurrentDraft: 'Keep this edit ' + metadataGets};
        }
        return Response.json({data}, {headers});
    }));
    const services = {windowModelCacheScope: () => owner, workspaceRefresh: {loadMetadata: ({load}) => load()},
        recoverWindowBinding: recover,
        prepareDataConnectorRequest: ({headers: current}) => ({headers: {...current, 'Mcp-Session-Id': 'active-bridge'}})};
    const findButton = name => [...document.querySelectorAll('button')].find(item => item.textContent.trim() === name);
    const click = async name => {
        expect(findButton(name), name).toBeDefined();
        await act(async () => findButton(name).click());
    };
    const reach = () => [...document.querySelectorAll('label')].find(item => item.textContent.trim() === 'Reach')?.querySelector('input');
    try {
        activeWindows.value = [mounted];
        await act(async () => root.render(<SettingProvider endpoints={{}}
            connectorConfig={{window: {service: {uri: '/window'}}}} services={services}>
            <WindowContent window={mounted}/>
        </SettingProvider>));
        expect(metadataGets).toBe(1);
        expect(reads).toBe(0);
        owner = 'renewed-credential';
        await click('Customize');
        expect(document.body.textContent).toContain('The window session changed. Reopen this window.');
        await click('All columns');
        expect(reach()?.checked).toBe(true);
        expect(metadataGets).toBe(1);
        expect(reads).toBe(1);
        expect(recover).not.toHaveBeenCalled();
        const retry = findButton('Retry saved views');
        expect(retry).toBeDefined();
        await act(async () => { retry.click(); retry.click(); });
        expect(metadataGets).toBe(2);
        expect(reads).toBe(outcome === 'admitted' ? 2 : 1);
        expect([...document.querySelectorAll('option')].some(option => option.textContent === 'Saved view'))
            .toBe(outcome === 'admitted');
        if (outcome !== 'admitted') {
            await click('Retry saved views');
            expect(metadataGets).toBe(3);
            expect(reads).toBe(outcome === 'transient' ? 2 : 1);
            if (outcome === 'superseded') {
                expect(getFormSignal(windowId + ':windowForm').peek().concurrentDraft).toBe('Keep this edit 3');
            }
            expect([...document.querySelectorAll('option')].some(option => option.textContent === 'Saved view'))
                .toBe(outcome === 'transient');
        }
        expect(reach()?.checked).toBe(true);
        expect(recover).not.toHaveBeenCalled();
        expect(unexpected).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.render(null));
        activeWindows.value = [];
        removeSignalsForKey(windowId);
        vi.unstubAllGlobals();
    }
});
function Harness({adapter, context, actions, viewKey = 'grid', active = true}) {
    const model = useTableViews({adapter, context, config: {key: viewKey, actions}, active});
    const [columns, setColumns] = useState(baseColumns);
    return <><TableViewPresets model={model} columns={columns} baseColumns={baseColumns} density="normal"
        onApply={setColumns}/><output>{JSON.stringify(columns)}</output></>;
}
const button = name => [...host.querySelectorAll('button')].find(element => element.textContent === name);
async function change(element, value) {
    await act(async () => {
        const prototype = element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true}));
    });
}

it('loads named views, applies order/visibility, updates, creates and deletes through the host adapter', async () => {
    let rows = [{id: 7, name: 'Existing', preferences}];
    const adapter = {
        list: vi.fn(async () => rows),
        save: vi.fn(async (_, input) => {rows = [{...input, id: input.id ?? 8}];}),
        remove: vi.fn(async () => {rows = [];}),
    };
    await act(async () => root.render(<Harness adapter={adapter}/>));
    expect(adapter.list).toHaveBeenCalledWith('grid');
    expect(button('Add selection as preset').disabled).toBe(true);
    await change(host.querySelector('select'), '7');
    expect(JSON.parse(host.querySelector('output').textContent).map(column => [column.id, column.visible])).toEqual([['b', false], ['a', true]]);
    expect(host.querySelector('input').value).toBe('Existing');
    await change(host.querySelector('input'), 'Renamed');
    await act(async () => button('Update view').click());
    expect(adapter.save.mock.calls[0][0]).toBe('grid');
    expect(adapter.save.mock.calls[0][1]).toMatchObject({id: 7, name: 'Renamed', preferences: {columns: [{id: 'b', visible: false}, {id: 'a', visible: true}]}});
    await act(async () => button('Delete view').click());
    expect(adapter.remove).toHaveBeenCalledWith('grid', 7);
    expect(host.querySelector('input').value).toBe('');
    await act(async () => button('All columns').click());
    expect(JSON.parse(host.querySelector('output').textContent).every(column => column.visible)).toBe(true);
    await change(host.querySelector('input'), 'New');
    await act(async () => button('Add selection as preset').click());
    expect(adapter.save.mock.calls.at(-1)[1]).toMatchObject({name: 'New'});
    expect(adapter.save.mock.calls.at(-1)[1]).not.toHaveProperty('id');
});

it('does not read while closed and replaces the session when the host actor adapter changes', async () => {
    let resolveOld;
    const old = {list: vi.fn(() => new Promise(resolve => {resolveOld = resolve;}))};
    const next = {list: vi.fn(async () => [{id: 2, name: 'New actor view', preferences}])};
    await act(async () => root.render(<Harness adapter={old} active={false}/>));
    expect(old.list).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness adapter={old}/>));
    await act(async () => root.render(<Harness adapter={next}/>));
    await act(async () => resolveOld([{id: 1, name: 'Old actor view', preferences}]));
    expect(host.textContent).toContain('New actor view');
    expect(host.textContent).not.toContain('Old actor view');
});

it('shows missing-provider and producer errors with a retry action', async () => {
    await act(async () => root.render(<Harness/>));
    expect(host.querySelector('[role="alert"]').textContent).toContain('provider is unavailable');
    await change(host.querySelector('input'), 'No provider');
    expect(button('Add selection as preset').disabled).toBe(true);
    const adapter = {list: vi.fn().mockRejectedValueOnce(new Error('Producer unavailable')).mockResolvedValue([])};
    await act(async () => root.render(<Harness adapter={adapter}/>));
    expect(host.querySelector('[role="alert"]').textContent).toContain('Producer unavailable');
    await act(async () => button('Retry saved views').click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('keeps authored writes disabled after a failed refresh until the adapter changes', async () => {
    const save = vi.fn();
    const actions = {list: 'views.list', save: 'views.save'};
    const list = vi.fn().mockRejectedValue(Object.assign(new Error('Session changed'), {reason: 'window_owner_changed'}));
    const context = {identity: {windowId: 'stale-view-owner'}, lookupHandler: name => name === actions.list ? list : save};
    await act(async () => root.render(<Harness context={context} actions={actions}/>));
    await change(host.querySelector('input'), 'New selection');
    await act(async () => button('Retry saved views').click());
    expect(button('Add selection as preset').disabled).toBe(true);
    expect(list).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    const next = {...context, lookupHandler: name => name === actions.list ? async () => [] : save};
    await act(async () => root.render(<Harness context={next} actions={actions}/>));
    await change(host.querySelector('input'), 'Refreshed selection');
    expect(button('Add selection as preset').disabled).toBe(false);
});

it('uses authored context actions without a transport-specific host adapter', async () => {
    const list = vi.fn(async () => []), save = vi.fn(async () => {});
    const context = {lookupHandler: name => ({'views.list': list, 'views.save': save})[name]};
    await act(async () => root.render(<Harness context={context} actions={{list: 'views.list', save: 'views.save'}}/>));
    expect(list).toHaveBeenCalledWith({context, key: 'grid'});
    await change(host.querySelector('input'), 'Authored view');
    await act(async () => button('Add selection as preset').click());
    expect(save).toHaveBeenCalledWith({context, key: 'grid', input: expect.objectContaining({name: 'Authored view'})});
    expect(save.mock.calls[0][0].input).not.toHaveProperty('id');
    expect(button('Delete view').disabled).toBe(true);
    await act(async () => root.render(<Harness context={context} actions={{save: 'views.save'}}/>));
    expect(host.querySelector('[role="alert"]').textContent).toContain('provider is unavailable');
    expect(button('Add selection as preset').disabled).toBe(true);
});
