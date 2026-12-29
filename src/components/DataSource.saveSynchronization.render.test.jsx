import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';
import {executeCommand, getCommandState} from './primitives/commandExecutor.js';
import '../packs/blueprint/index.jsx';

let index = 0;
async function mount(configure) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const windowId = `saved-projection-${++index}`, host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let row = {id: 7, name: 'Original', channels: ['DISPLAY']};
    const transport = vi.fn(async request => {
        if (request.dataSourceRef === 'writer') {
            row = {...row, name: 'Normalized'};
            return {data: [{id: 7}]};
        }
        return {data: [row]};
    });
    const metadata = {
        dataSource: {
            record: {id: 'record', service: {uri: 'mcp://fixture/record'}, uniqueKey: [{field: 'id'}], selectors: {data: 'data'}, selectionMode: 'single'},
            writer: {id: 'writer', service: {uri: 'mcp://fixture/write'}, autoFetch: false},
            properties: {id: 'properties', dataSourceRef: 'record', uniqueKey: [{field: 'id'}], selectors: {metrics: '.'}, selectionMode: 'single'},
            defaults: {id: 'defaults', dataSourceRef: 'record', uniqueKey: [{field: 'id'}], selectors: {metrics: '.'}, selectionMode: 'single'},
        },
        view: {dataSourceRef: 'properties', content: {id: 'root', containers: [
            {id: 'propertiesPanel', dataSourceRef: 'properties', fetchData: true,
                draftForm: {dataSourceRef: 'properties', submit: {dataSourceRef: 'writer', refresh: [{dataSourceRef: 'properties', bypassCache: true}]}}},
            {id: 'defaultsPanel', dataSourceRef: 'defaults', fetchData: true},
            {id: 'writerPanel', dataSourceRef: 'writer', fetchData: false},
        ]}},
    };
    configure?.(metadata);
    const settle = async fn => act(async () => {fn?.(); for (let n = 0; n < 60; n++) await Promise.resolve();});
    await settle(() => root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}} services={{dataConnectorTransport: transport}}><WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/></SettingProvider>));
    const context = getWindowContext(windowId), properties = context.Context('properties'), defaults = context.Context('defaults');
    const edit = (target, patch) => settle(() => target.handlers.dataSource.setEditedFormData({values: {...target.signals.form.peek(), ...patch}}));
    const command = {dataSourceRef: 'writer', synchronizeForm: true, refresh: [{dataSourceRef: 'properties', bypassCache: true}]};
    return {context, properties, defaults, command, transport, settle, edit, host, setRow: value => {row = value;},
        close: async () => {await settle(() => root.unmount()); host.remove(); removeSignalsForKey(windowId);}};
}

it.each([[undefined, 'Save'], ['edit-review', 'Apply changes']])(
    'DraftForm %s save accepts normalized readback and keeps the sibling draft dirty', async (appearance, label) => {
    const v = await mount(metadata => {metadata.view.content.containers[0].appearance = appearance;});
    try {
        await v.edit(v.properties, {name: ' submitted '});
        await v.edit(v.defaults, {channels: ['VIDEO']});
        const save = [...v.host.querySelectorAll('button')].find(button => button.textContent === label);
        expect(save).toBeDefined();
        await v.settle(() => save.click());
        expect(v.properties.signals.form.peek().name).toBe('Normalized');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(false);
        expect(v.defaults.signals.form.peek().channels).toEqual(['VIDEO']);
        expect(v.defaults.signals.formStatus.peek().dirty).toBe(true);
        expect(v.transport.mock.calls.filter(([request]) => request.dataSourceRef === 'writer')).toHaveLength(1);
    } finally {await v.close();}
});

async function mountPagedSelection(configuration = {}) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const windowId = `paged-selection-${++index}`, host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const alpha = {group: 'A', id: 1, name: 'Alpha'};
    const beta = {group: 'B', id: 1, name: 'Beta'};
    const firstPage = [{group: 'C', id: 2, name: 'Other'}, beta];
    const secondPage = [{group: 'D', id: 3, name: 'Other'}, alpha];
    const rows = {
        id: 'rows', service: {uri: 'mcp://fixture/rows'}, selectionMode: 'single', autoSelect: false,
        uniqueKey: [{field: 'group'}, {field: 'id'}], selectors: {data: 'data', dataInfo: 'info'},
        filterMode: 'server', paginationMode: 'server',
        parameters: [{name: 'Name', in: 'filter', location: 'Name', required: false}],
        paging: {enabled: true, mode: 'offset', size: 2, parameters: {page: 'Offset', size: 'Limit'}},
        filterSet: [{name: 'search', default: true, template: [{id: 'Name', field: 'name', operator: 'producer'}]}],
        ...configuration,
    };
    const metadata = {dataSource: {rows}, view: {content: {id: 'table', dataSourceRef: 'rows', fetchData: true,
        table: {columns: [{id: 'group', name: 'Group'}, {id: 'name', name: 'Name'}]}}}};
    const transport = vi.fn(async ({options: {inputParameters}}) => ({
        data: inputParameters.Offset === 2 ? secondPage : firstPage, info: {pageCount: 2},
    }));
    const settle = async action => act(async () => {action?.(); for (let n = 0; n < 60; n++) await Promise.resolve();});
    await settle(() => root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}} services={{dataConnectorTransport: transport}}><WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/></SettingProvider>));
    const context = getWindowContext(windowId).Context('rows');
    const source = context.handlers.dataSource;
    const replace = (next, filter) => {
        transport.mockResolvedValueOnce({data: next, info: {pageCount: 1}});
        return settle(() => source.setFilter({filter: {Name: filter}}));
    };
    const clickName = index => settle(() => host.querySelectorAll('tbody td[data-col="name"]')[index].click());
    const close = async () => {await settle(() => root.unmount()); host.remove(); removeSignalsForKey(windowId);};
    return {context, source, alpha, beta, transport, settle, replace, clickName, close};
}

it('reconciles a server page replacement by compound key and keeps a retained record draft', async () => {
    const v = await mountPagedSelection();
    const {source, context, alpha, beta} = v;
    try {
        await v.settle(() => source.setPage(2));
        expect(v.transport.mock.calls.map(([request]) => request.options.inputParameters.Offset)).toEqual([0, 2]);
        await v.clickName(1);
        expect(source.getSelection()).toEqual({selected: alpha, rowIndex: 1});
        const normalized = {...alpha, name: 'Read back'};
        await v.replace([normalized, beta], 'both');
        expect(source.getSelection()).toEqual({selected: normalized, rowIndex: 0});
        expect(context.signals.form.peek()).toEqual(normalized);
        expect(v.transport.mock.lastCall[0].options.inputParameters).toMatchObject({Offset: 0, Name: 'both'});

        const draft = {...normalized, name: 'Draft'};
        await v.settle(() => source.setEditedFormData({values: draft}));
        const refreshed = {...normalized, name: 'New server value'};
        await v.replace([beta, refreshed], 'reordered');
        expect(source.getSelection()).toEqual({selected: refreshed, rowIndex: 1});
        expect(context.signals.form.peek()).toEqual(draft);
        expect(source.isFormDirty()).toBe(true);

        const saved = {...refreshed, name: 'Saved draft'};
        v.transport.mockResolvedValueOnce({data: [beta, saved], info: {pageCount: 1}});
        await v.settle(() => source.fetchCollection({formSynchronization: {expectedForm: draft}}));
        expect(source.getSelection()).toEqual({selected: saved, rowIndex: 1});
        expect(context.signals.form.peek()).toEqual(saved);
        expect(source.isFormDirty()).toBe(false);

        await v.replace([beta], 'beta');
        expect(source.getSelection()).toEqual({selected: null, rowIndex: -1});
        expect(context.signals.form.peek()).toEqual({});
        expect(source.isFormDirty()).toBe(false);
        await v.clickName(0);
        expect(source.getSelection()).toEqual({selected: beta, rowIndex: 0});
    } finally {await v.close();}
});

it('retains positional fallback for a keyless datasource and keyed multi-selection on a server replacement', async () => {
    const keyless = await mountPagedSelection({uniqueKey: []});
    try {
        await keyless.clickName(1);
        await keyless.replace([keyless.beta, keyless.alpha], 'reordered');
        expect(keyless.source.getSelection()).toEqual({selected: keyless.alpha, rowIndex: 1});
    } finally {await keyless.close();}

    const multi = await mountPagedSelection({selectionMode: 'multi'});
    try {
        await multi.clickName(0);
        await multi.clickName(1);
        const refreshed = {...multi.beta, name: 'Refreshed'};
        await multi.replace([refreshed], 'beta');
        expect(multi.source.getSelection()).toEqual({selection: [refreshed]});
    } finally {await multi.close();}
});

it('writer failure and cancelled confirmation retain the initiating draft', async () => {
    const v = await mount();
    try {
        await v.edit(v.properties, {name: 'Keep me'});
        v.transport.mockRejectedValueOnce(new Error('Write failed'));
        let result;
        await v.settle(() => {result = executeCommand(v.properties, v.command);});
        expect((await result).status).toBe('failed');
        expect(v.properties.signals.form.peek().name).toBe('Keep me');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(true);
        await v.settle(() => {result = executeCommand(v.properties, {...v.command, confirm: 'Continue?'}, {}, {confirm: async () => false});});
        expect((await result).status).toBe('cancelled');
        expect(v.properties.signals.form.peek().name).toBe('Keep me');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(true);
        expect(v.transport).toHaveBeenCalledTimes(2);
    } finally {await v.close();}
});

it('programmatic edits during writer and readback waits survive synchronization', async () => {
    const v = await mount();
    try {
        await v.edit(v.properties, {name: 'Submitted'});
        let finishWrite, finishRead, result;
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finishWrite = resolve;}));
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finishRead = resolve;}));
        await v.settle(() => {result = executeCommand(v.properties, v.command);});
        await v.edit(v.properties, {name: 'Newer draft'});
        await v.settle(() => finishWrite({data: [{id: 7}]}));
        await v.edit(v.properties, {name: 'Newest draft'});
        await v.settle(() => finishRead({data: [{id: 7, name: 'Normalized', channels: ['DISPLAY']}]}));
        expect((await result).status).toBe('succeeded');
        expect(v.properties.signals.collection.peek()[0].name).toBe('Normalized');
        expect(v.properties.signals.form.peek().name).toBe('Newest draft');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(true);
    } finally {await v.close();}
});

it('simultaneous explicit local refreshes share one parent dispatch and settle every caller', async () => {
    const v = await mount();
    try {
        let finish, first, second;
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
        await v.settle(() => {
            first = v.properties.handlers.dataSource.fetchCollection({cache: {bypassCache: true}, invocationId: 'first'});
            second = v.defaults.handlers.dataSource.fetchCollection({cache: {bypassCache: true}, invocationId: 'second'});
        });
        expect(v.transport).toHaveBeenCalledTimes(2);
        await v.settle(() => finish({data: [{id: 7, name: 'Refreshed', channels: ['CTV']}]}));
        await expect(Promise.all([first, second])).resolves.toHaveLength(2);
        expect(v.transport).toHaveBeenCalledTimes(2);
        expect(v.properties.signals.control.peek().loading).toBe(false);
        expect(v.defaults.signals.control.peek().loading).toBe(false);
    } finally {await v.close();}
});

it('a second local caller joining an in-flight parent read does not queue another read', async () => {
    const v = await mount();
    try {
        let finish, first, second;
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
        await v.settle(() => {first = v.properties.handlers.dataSource.fetchCollection({cache: {bypassCache: true}, invocationId: 'started'});});
        await v.settle(() => {second = v.defaults.handlers.dataSource.fetchCollection({cache: {bypassCache: true}, invocationId: 'joining'});});
        await v.settle(() => finish({data: [{id: 7, name: 'Joined', channels: ['CTV']}]}));
        await expect(Promise.all([first, second])).resolves.toHaveLength(2);
        expect(v.transport).toHaveBeenCalledTimes(2);
    } finally {await v.close();}
});

it('a failed normalized readback settles with a warning and preserves drafts for retry', async () => {
    const v = await mount();
    try {
        await v.edit(v.properties, {name: 'Submitted'});
        await v.edit(v.defaults, {channels: ['VIDEO']});
        v.transport.mockResolvedValueOnce({data: [{id: 7}]}).mockRejectedValueOnce(new Error('Temporary read failure'));
        const save = [...v.host.querySelectorAll('button')].find(button => button.textContent === 'Save');
        await v.settle(() => save.click());
        const outcome = getCommandState(v.properties, {commandId: 'propertiesPanel:submit'});
        expect(outcome.phase).toBe('succeeded');
        expect(outcome.warnings).toHaveLength(1);
        expect(v.properties.signals.form.peek().name).toBe('Submitted');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(true);
        expect(v.defaults.signals.form.peek().channels).toEqual(['VIDEO']);
        expect(v.defaults.signals.formStatus.peek().dirty).toBe(true);
        expect(v.properties.signals.input.peek().formSynchronization).toBeNull();
    } finally {await v.close();}
});

it('coalescing is scoped to resolved read arguments and never absorbs a direct writer dispatch', async () => {
    const {useDataSourceHandlers} = await import('../hooks/dataSource.js');
    const {signal} = await import('@preact/signals-react');
    const {settleDataSourceRequest} = await import('./dataSourceRequestLifecycle.js');
    const input = signal({parameters: {Id: [7]}, sort: [{columnId: 'name', direction: 'asc'}]});
    const signals = {input, control: signal({}), form: signal({}), selection: signal({}), collection: signal([]), collectionInfo: signal({}), formStatus: signal({dirty: false, version: 0})};
    const identity = {windowId: `read-identity-${++index}`, dataSourceId: `read-source-${index}`, dataSourceRef: 'rows'};
    const handlers = useDataSourceHandlers(identity, signals, {rows: {}}, {});
    const first = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    const join = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    expect(join).toBe(first);
    input.value = {...input.peek(), parameters: {Id: [8]}};
    const differentArgs = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    expect(differentArgs).not.toBe(first);
    await expect(first).rejects.toMatchObject({code: 'request_superseded'});
    settleDataSourceRequest(identity.dataSourceId, input.peek().invocationId, null, []);
    await expect(differentArgs).resolves.toEqual([]);
    const sortedRead = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    input.value = {...input.peek(), sort: [{columnId: 'name', direction: 'desc'}]};
    const changedSort = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    expect(changedSort).not.toBe(sortedRead);
    await expect(sortedRead).rejects.toMatchObject({code: 'request_superseded'});
    settleDataSourceRequest(identity.dataSourceId, input.peek().invocationId, null, []);
    await changedSort;
    const actorRead = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    const {clearProtectedWindowState} = await import('../core/store/signals.js');
    clearProtectedWindowState(identity.windowId);
    const newActorRead = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    expect(newActorRead).not.toBe(actorRead);
    await expect(actorRead).rejects.toMatchObject({code: 'request_superseded'});
    settleDataSourceRequest(identity.dataSourceId, input.peek().invocationId, null, []);
    await newActorRead;
    const read = handlers.fetchCollection({sharedRead: true, cache: {bypassCache: true}});
    const write = handlers.fetchCollection({cache: {bypassCache: true}, invocationId: 'direct-writer'});
    expect(write).not.toBe(read);
    expect(input.peek().invocationId).toBe('direct-writer');
    await expect(read).rejects.toMatchObject({code: 'request_superseded'});
    settleDataSourceRequest(identity.dataSourceId, 'direct-writer', null, []);
    await expect(write).resolves.toEqual([]);
});

it('a saved draft becomes clean when normalization returns the unchanged server baseline', async () => {
    const v = await mount();
    try {
        await v.edit(v.properties, {name: ' Original '});
        // The writer normalizes back to the record that was already loaded.
        v.transport.mockResolvedValueOnce({data: [{id: 7}]});
        const save = [...v.host.querySelectorAll('button')].find(button => button.textContent === 'Save');
        await v.settle(() => save.click());
        expect(v.properties.signals.collection.peek()[0].name).toBe('Original');
        expect(v.properties.signals.form.peek().name).toBe('Original');
        expect(v.properties.signals.formStatus.peek().dirty).toBe(false);
    } finally {await v.close();}
});

it.each([
    [{data: []}, 'succeeded', 2],
    [{entries: []}, 'succeeded', 2],
    [{message: 'received'}, 'indeterminate', 1],
    [{data: {}}, 'indeterminate', 1],
    [{rows: null, cache: {hit: true}}, 'indeterminate', 1],
])('orders writers only after an explicit invocation record array (%j)', async (reply, status, expectedCalls) => {
    const v = await mount();
    try {
        v.transport.mockResolvedValueOnce(reply).mockResolvedValueOnce({data: [{id: 7}]});
        const command = {commandId: 'final', dataSourceRef: 'writer',
            before: [{command: {commandId: 'stage', dataSourceRef: 'writer'}}]};
        let completion;
        await v.settle(() => {completion = executeCommand(v.properties, command);});
        expect((await completion).status).toBe(status);
        expect(v.transport.mock.calls.filter(([request]) => request.dataSourceRef === 'writer')).toHaveLength(expectedCalls);
    } finally {await v.close();}
});

it.each([[true, 0], [false, 1], [undefined, 1]])('qualifies cleanup receipt %s through the mounted datasource', async (removed, warningCount) => {
    const v = await mount();
    try {
        const primary = Object.assign(new Error('Save conflict'), {status: 409});
        v.transport.mockResolvedValueOnce({data: [{id: 11}]}).mockRejectedValueOnce(primary)
            .mockResolvedValueOnce({data: removed === undefined ? [] : [{removed}]});
        const command = {commandId: 'final', dataSourceRef: 'writer', before: [{
            command: {commandId: 'stage', dataSourceRef: 'writer'},
            cleanup: {commandId: 'remove', dataSourceRef: 'writer', receiptWhen: {source: 'collection', field: '0.removed', equals: true}},
        }]};
        let completion;
        await v.settle(() => {completion = executeCommand(v.properties, command);});
        const result = await completion;
        expect(result.status).toBe('failed');
        expect(result.error.message).toContain('Save conflict');
        expect(result.warnings).toHaveLength(warningCount);
        expect(v.transport.mock.calls.filter(([request]) => request.dataSourceRef === 'writer')).toHaveLength(3);
    } finally {await v.close();}
});

it.each(['unchanged', 'text edit', 'replacement', 'identical replacement', 'single identical replacement'])(
    'refreshes a save after clearing submitted files with %s', async change => {
    const v = await mount(metadata => {
        metadata.view.content.containers[0].draftForm.submit.clearFormFields = ['file', 'files'];
    });
    try {
        const file = {name: 'attachment'};
        await v.edit(v.properties, {name: 'Submitted', file, files: change === 'single identical replacement' ? [] : [{name: 'other'}]});
        let finish;
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
        const save = [...v.host.querySelectorAll('button')].find(button => button.textContent === 'Save');
        await v.settle(() => save.click());
        if (change === 'text edit') await v.edit(v.properties, {name: 'Newer'});
        if (change === 'replacement') await v.edit(v.properties, {file: {name: 'different'}});
        if (change.endsWith('identical replacement')) await v.edit(v.properties, {file: {...file}});
        v.setRow({id: 7, name: 'Normalized', location: '/stored'});
        await v.settle(() => finish({data: [{id: 7}]}));
        expect(v.transport.mock.calls.map(([request]) => request.dataSourceRef)).toEqual(['record', 'writer', 'record']);
        expect(v.properties.signals.formStatus.peek().dirty).toBe(change !== 'unchanged');
        if (change === 'unchanged') {
            expect(v.properties.signals.form.peek()).toMatchObject({name: 'Normalized', location: '/stored'});
            expect(v.host.textContent).toContain('No unsaved changes');
        } else {
            expect(v.properties.signals.form.peek()).toMatchObject({
                name: change === 'text edit' ? 'Newer' : 'Submitted', files: [],
                file: change === 'text edit' ? null : {name: change === 'replacement' ? 'different' : 'attachment'},
            });
        }
    } finally {await v.close();}
});

it('clears a confirmed submission through its source form owner while retaining newer and sibling edits', async () => {
    const v = await mount();
    try {
        await v.edit(v.defaults, {file: {name: 'sibling'}});
        await v.edit(v.properties, {file: {name: 'original'}, files: [{name: 'many'}]});
        let finish, completion;
        v.transport.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
        const command = {dataSourceRef: 'writer', clearFormFields: ['file', 'files', 'absent']};
        await v.settle(() => {completion = executeCommand(v.properties, command);});
        await v.edit(v.properties, {file: {name: 'newer'}});
        await v.settle(() => finish({data: [{id: 7}]}));
        expect((await completion).status).toBe('succeeded');
        expect(v.properties.signals.form.peek()).toMatchObject({file: {name: 'newer'}, files: []});
        expect(v.properties.signals.form.peek()).not.toHaveProperty('absent');
        expect(v.defaults.signals.form.peek().file).toEqual({name: 'sibling'});
        expect(v.transport.mock.calls.map(([request]) => request.dataSourceRef)).toEqual(['record', 'writer']);
    } finally {await v.close();}
});

it.each([
    [{data: [{outcome: 'accepted'}]}, 'succeeded', 1],
    [{data: [{outcome: 'rejected', message: 'Invalid source'}]}, 'failed', 0],
    [{data: [{outcome: 'pending'}]}, 'indeterminate', 0],
    [{data: [{}]}, 'indeterminate', 0],
    [{rows: null, cache: {hit: true}}, 'indeterminate', 0],
])('checks the writer response before refreshing its mounted owner (%j)', async (reply, status, refreshes) => {
    const v = await mount();
    try {
        const priorRequests = v.transport.mock.calls.length;
        v.transport.mockResolvedValueOnce(reply);
        const command = {
            commandId: 'apply', dataSourceRef: 'writer',
            receiptWhen: {source: 'collection', field: '0.outcome', equals: 'accepted'},
            rejectedWhen: {source: 'collection', field: '0.outcome', equals: 'rejected'},
            refresh: [{dataSourceRef: 'record', bypassCache: true}],
        };
        let completion;
        await v.settle(() => {completion = executeCommand(v.properties, command);});
        const result = await completion;
        expect(result.status).toBe(status);
        if (status === 'failed') expect(result.error.message).toBe('Invalid source');
        const requests = v.transport.mock.calls.slice(priorRequests);
        expect(requests.filter(([r]) => r.dataSourceRef === 'writer')).toHaveLength(1);
        expect(requests.filter(([r]) => r.dataSourceRef === 'record')).toHaveLength(refreshes);
    } finally {await v.close();}
});

it.each([
    [[{id: 8}, {id: 7}], 'succeeded'],
    [[{id: 8}, {id: 9}], 'indeterminate'],
    [[{id: 7}, {id: 8}, false], 'indeterminate'],
])('checks the identities in the mounted writer response before refreshing (%j)', async (data, status) => {
    const v = await mount();
    try {
        const start = v.transport.mock.calls.length;
        v.transport.mockResolvedValueOnce({data});
        const command = {dataSourceRef: 'writer', receiptIdentity: {submittedRows: 'items', field: 'id'},
            refresh: [{dataSourceRef: 'record', bypassCache: true}]};
        let result;
        await v.settle(() => {result = executeCommand(v.properties, command, {items: [{id: 7}, {id: 8}]});});
        expect((await result).status).toBe(status);
        const calls = v.transport.mock.calls.slice(start).map(([request]) => request.dataSourceRef);
        expect(calls).toEqual(status === 'succeeded' ? ['writer', 'record'] : ['writer']);
    } finally {await v.close();}
});

it.each([[8, 9, 'succeeded'], [9, 8, 'indeterminate']])('checks returned ID %s before a display hook rewrites it to %s', async (received, displayed, status) => {
    const v = await mount(metadata => {
        metadata.namespace = 'Probe';
        metadata.actions = {code: `(() => ({ project({collection}) {collection[0].id = ${displayed}; return collection;} }))()`};
        metadata.dataSource.writer.on = [{event: 'onFetch', handler: 'Probe.project'}];
    });
    try {
        v.transport.mockResolvedValueOnce({data: [{id: received}]});
        const command = {dataSourceRef: 'writer', receiptIdentity: {submittedRows: 'items', field: 'id'},
            resultState: {verifiedID: ['0.id']}};
        let completion;
        await v.settle(() => {completion = executeCommand(v.properties, command, {items: [{id: 8}]});});
        expect((await completion).status).toBe(status);
        expect(v.context.Context('writer').signals.collection.peek()[0].id).toBe(displayed);
        expect(v.properties.signals.windowForm.peek().verifiedID).toBe(status === 'succeeded' ? 8 : undefined);
    } finally {await v.close();}
});
