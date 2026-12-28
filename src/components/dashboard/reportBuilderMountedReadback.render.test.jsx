// @vitest-environment jsdom
import React, {act} from 'react';
import {signal} from '@preact/signals-react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {invokeReportWindowAction} from '../../core/ui/reportActions.js';
import {createSectionFilterBuilderFixture} from '../../demos/theme/reportSectionFiltersFixture.js';
import {getScopeParamValue} from '../../reporting/scopeStateModel.js';
import '../../packs/blueprint/index.jsx';
import TargetingChoiceList from '../TargetingChoiceList.jsx';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import ReportBuilder from './ReportBuilder.jsx';
import {ReportSidebarScopeField} from './ReportBuilderSidebar.jsx';

let host, root, display;

beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    display = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{width: 1}]);
});

afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    display.mockRestore();
    window.localStorage.clear();
});

it('reads the mounted interactive table and its materialized rows', async () => {
    const {container, context} = createSectionFilterBuilderFixture();
    const windowId = 'reading-window';
    context.identity = {windowId, dataSourceRef: 'readings'};
    context.signals.windowForm.value = {
        sectionFilters: {
            selectedMeasures: ['amount'],
            selectedDimensions: ['category'],
            viewMode: 'table',
        },
    };
    container.reportBuilder.staticFilters = [];
    container.reportBuilder.dimensions = [{id: 'category', label: 'Category', default: true}];
    container.parameters = {mode: 'result'};
    container.reportBuilder.request = {autoFetch: false};
    const shown = [{category: 'Visible sample', amount: 5}];
    context.signals.collection.value = shown;
    const reads = vi.fn(async () => ({rows: [
        {category: 'Preview alpha', amount: 2},
        {category: 'Preview beta', amount: 3},
    ], hasMore: false}));
    context.handlers.dataSource.fetchRecords = reads;

    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    const fetchCollection = vi.fn(() => {
        context.signals.collection.value = [...shown];
    });
    const dispose = context.signals.input.subscribe(input => {
        if (input.fetch) fetchCollection();
    });
    try {
        let receipt;
        await act(async () => {
            receipt = await invokeReportWindowAction(windowId, 'run');
        });
        expect(receipt.ok).toBe(true);
        expect(reads).toHaveBeenCalled();
        expect(fetchCollection).toHaveBeenCalledTimes(1);
        const previewReadCount = reads.mock.calls.length;
        const current = await invokeReportWindowAction(windowId, 'getCurrent', {include: {state: true, visible: true}});
        expect(host.querySelector('.forge-report-builder__table')?.textContent).toContain('Visible sample');
        expect(current.materialization).toMatchObject({
            status: 'completed',
            fresh: true,
            datasets: [{id: 'primary', rowCount: 1, fresh: true, dataSourceRef: 'readings'}],
        });
        expect(current.visible?.blocks).toEqual([{id: 'table', text: expect.stringContaining('Visible sample')}]);
        expect(current.visible.blocks[0].text).not.toContain('Preview');
        host.hidden = true;
        const hidden = await invokeReportWindowAction(windowId, 'getCurrent', {include: {visible: true}});
        expect(hidden.visible).toBeUndefined();
        expect(fetchCollection).toHaveBeenCalledTimes(1);
        expect(reads).toHaveBeenCalledTimes(previewReadCount);
    } finally {
        dispose();
    }
});

it('applies a reset only to the state reviewed in the shared confirmation', async () => {
    const {container, context} = createSectionFilterBuilderFixture();
    const initial = context.signals.windowForm.peek().sectionFilters;
    const save = vi.fn();
    container.reportBuilder.request = {autoFetch: false};
    window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters', JSON.stringify('design'));
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    const openReset = async () => {
        const actions = host.querySelector('button[aria-label="Report actions"]');
        expect(actions).not.toBeNull();
        await act(async () => actions.click());
        const reset = [...document.querySelectorAll('.forge-report-builder__chart-menu [role="menuitem"]')]
            .find(item => item.textContent.trim() === 'Reset to blank...');
        expect(reset).toBeDefined();
        await act(async () => reset.click());
    };
    const choose = async label => {
        const button = [...document.querySelectorAll('[role="alertdialog"] button')]
            .find(item => item.textContent.trim() === label && !item.disabled);
        expect(button).toBeDefined();
        await act(async () => button.click());
    };

    const dispose = context.signals.windowForm.subscribe(save);
    try {
        save.mockClear();
        await openReset();
        await choose('Cancel');
        expect(save).not.toHaveBeenCalled();

        await openReset();
        const newBlock = {id: 'new-note', kind: 'markdownBlock', markdown: 'A newer authored note'};
        await act(async () => {
            const current = context.signals.windowForm.peek();
            context.signals.windowForm.value = {
                ...current,
                sectionFilters: {...current.sectionFilters, reportDocumentBlocks: [...initial.reportDocumentBlocks, newBlock]},
            };
        });
        save.mockClear();
        await choose('Reset report');
        expect(save).not.toHaveBeenCalled();
        expect(context.signals.windowForm.peek().sectionFilters.reportDocumentBlocks).toContainEqual(newBlock);

        await openReset();
        save.mockClear();
        await choose('Reset report');
        expect(save).toHaveBeenCalledTimes(1);
        expect(context.signals.windowForm.peek().sectionFilters.reportDocumentBlocks ?? []).toEqual([]);
    } finally {
        dispose();
    }
});

it('removes only the confirmed data source and preserves the other sources', async () => {
    const {container, context} = createSectionFilterBuilderFixture();
    const makeSource = (id, label) => ({
        id,
        label,
        dataSourceRef: `static_csv_${id}`,
        rows: [{amount: 5}],
        columns: [{key: 'amount', label: 'Amount', kind: 'measure'}],
    });
    const sources = [makeSource('first_source', 'First source'), makeSource('second_source', 'Second source')];
    context.signals.windowForm.value = {
        sectionFilters: {...context.signals.windowForm.peek().sectionFilters, reportStaticDatasets: sources},
    };
    window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters', JSON.stringify('design'));
    container.reportBuilder.request = {autoFetch: false};
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    const panel = host.querySelector('[aria-label="Report data sources"]');
    expect(panel).not.toBeNull();
    const openCatalog = [...panel.querySelectorAll('button')].find(button => button.textContent.trim() === 'Add data source');
    if (openCatalog) await act(async () => openCatalog.click());
    const preview = panel.querySelector('button[aria-label="Preview First source"]');
    expect(preview, panel.textContent).not.toBeNull();
    await act(async () => preview.click());
    const remove = [...host.querySelectorAll('#forge-report-builder-source-inspector button')]
        .find(button => button.textContent.trim() === 'Remove');
    expect(remove).toBeDefined();
    const choose = async label => {
        const button = [...document.querySelectorAll('[role="alertdialog"] button')]
            .find(item => item.textContent.trim() === label && !item.disabled);
        expect(button).toBeDefined();
        await act(async () => button.click());
    };
    const savedIds = () => context.signals.windowForm.peek().sectionFilters.reportStaticDatasets.map(source => source.id);
    const save = vi.fn();
    const dispose = context.signals.windowForm.subscribe(save);
    try {
        save.mockClear();
        await act(async () => remove.click());
        await choose('Cancel');
        expect(save).not.toHaveBeenCalled();
        expect(savedIds()).toEqual(['first_source', 'second_source']);

        await act(async () => remove.click());
        await choose('Remove');
        expect(save).toHaveBeenCalledTimes(1);
        expect(savedIds()).toEqual(['second_source']);
    } finally {
        dispose();
    }
});

it('renders persistent single-choice filters with the shared field recipe', async () => {
    const {container, context} = createSectionFilterBuilderFixture();
    const field = container.reportBuilder.staticFilters.find(item => item.id === 'quality');
    const onChange = vi.fn();
    await act(async () => root.render(<ForgeThemeProvider themeId="fixture-theme" componentSystem="shared">
        <ReportSidebarScopeField id={field.id} label={field.label} choices={field.options} value={field.value}
            presentation={{appearance: 'select'}} context={context} onChange={onChange}/>
    </ForgeThemeProvider>));

    const trigger = host.querySelector('button#quality');
    expect(trigger?.getAttribute('data-forge-part')).toBe('input');
    expect(trigger?.getAttribute('data-forge-type')).toBe('body');
    await act(async () => trigger.click());
    const option = await vi.waitFor(() => {
        const list = document.querySelector('[role="listbox"][aria-labelledby]');
        expect(document.getElementById(list?.getAttribute('aria-labelledby'))?.textContent).toBe('Quality level');
        const next = [...list.querySelectorAll('[role="option"]')].find(item => item.textContent === 'Second quality');
        const choice = next?.querySelector('a');
        expect(choice).toBeTruthy();
        return choice;
    });
    await act(async () => option.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
});

function sectionReport(readDetail) {
    const {container, context} = createSectionFilterBuilderFixture();
    const initial = context.signals.windowForm.peek().sectionFilters;
    const reportDocumentBlocks = [
        {id: 'tabs', kind: 'tabGroupBlock', sectionIds: ['overview', 'detail'], defaultSectionId: 'overview', includeUnlistedSections: false},
        {id: 'overview', kind: 'sectionBlock', title: 'Overview', blockIds: ['total']},
        {id: 'total', kind: 'kpiBlock', datasetRef: 'primary', title: 'Report total', valueField: 'amount'},
        {id: 'detail', kind: 'sectionBlock', title: 'Detail', blockIds: ['detailTotal']},
        {id: 'detailTotal', kind: 'kpiBlock', datasetRef: 'detailReadings', title: 'Section total', valueField: 'amount'},
    ];
    context.signals.windowForm.value = {sectionFilters: {...initial, reportDocumentBlocks}};
    context.identity = {windowId: 'shared-report', dataSourceRef: 'readings'};
    context.dataSource = {selectors: {data: 'rows'}};
    context.handlers.dataSource.fetchRecords = vi.fn(async () => ({rows: [{amount: 43}]}));
    const detail = {
        dataSource: context.dataSource,
        handlers: {dataSource: {fetchRecords: readDetail}},
    };
    context.Context = ref => ref === 'detailReadings' ? detail : context;
    container.parameters = {executeOnOpen: true};
    container.table = {presentation: 'list-page'};
    Object.assign(container.reportBuilder, {
        filterPresentation: 'pinned-left',
        filterSidebar: {controls: [{id: 'mode', appearance: 'options'}], summaryBlockIds: ['total']},
        resultContract: {rowPath: 'rows'},
        dataSources: [{id: 'detailReadings', dataSourceRef: 'detailReadings', request: {filters: {}},
            resultContract: {rowPath: 'rows'}, columnOptions: [{key: 'amount', kind: 'measure'}]}],
    });
    return {container, context};
}

async function requestSectionWorkbook() {
    await act(async () => host.querySelector('.forge-list-page__actions button.forge-dropdown-trigger').click());
    await act(async () => document.querySelector('[role="menuitem"][aria-label="Export"] .bp6-menu-item').click());
    const xlsx = [...document.querySelectorAll('ul[aria-label="Export formats"] .bp6-menu-item')]
        .find(item => item.textContent.trim() === 'XLSX');
    await act(async () => xlsx.click());
}

it('commits the configured calendar bounds when picking a report date preset', async () => {
    const {container, context} = sectionReport(vi.fn().mockResolvedValue({rows: []}));
    container.reportBuilder.staticFilters = container.reportBuilder.staticFilters.map(filter =>
        filter.id === 'period' ? {...filter, label: 'Date range', presentation: 'inlineToolbar'} : filter);
    const resolve = vi.fn(() => ({start: '2026-01-30', end: '2026-01-30'}));
    container.reportBuilder.hooks = {resolveDateRangePreset: 'example.resolve'};
    context.lookupHandler = name => name === 'example.resolve' ? resolve : undefined;
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    await act(async () => host.querySelector('button[title^="Date range:"]').click());
    const yesterday = [...document.querySelectorAll('button,[role="option"]')].find(node => node.textContent.trim() === 'Yesterday');
    expect(yesterday).toBeTruthy();
    await act(async () => yesterday.click());
    expect(resolve).toHaveBeenCalledOnce();
    expect(resolve.mock.calls[0][0]).toMatchObject({preset: 'yesterday', filter: {id: 'period'}});
    expect(context.signals.windowForm.peek().sectionFilters.scopeParams.period).toEqual({
        appliedPreset: 'yesterday', start: '2026-01-30', end: '2026-01-30',
    });
    expect(host.querySelector('button[title^="Yesterday:"]').title).toMatch(/Jan 30, 2026/);
    await act(async () => host.querySelector('button[title^="Yesterday:"]').click());
    const apply = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === 'Apply dates');
    expect(apply).toBeTruthy();
    await act(async () => apply.click());
    expect(context.signals.windowForm.peek().sectionFilters.scopeParams.period).toEqual({
        preset: 'custom', start: '2026-01-30', end: '2026-01-30',
    });
});

it('opens a saved report from the window launch when the nested builder opts in', async () => {
    const {container, context} = sectionReport(vi.fn().mockResolvedValue({rows: []}));
    delete container.parameters;
    container.reportBuilder.inheritHostedParameters = true;
    const reportId = 'report://workspace/saved-example';
    context.windowState = {parameters: {sourceKind: 'report', sourceId: reportId}};
    const getReport = vi.fn(() => new Promise(() => {}));
    context.handlers.reportStore = {getReport};
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    expect(getReport).toHaveBeenCalledExactlyOnceWith({reportId});
    expect(context.handlers.dataSource.fetchRecords).not.toHaveBeenCalled();
});

it.each(['explicit retry', 'changed scope', 'late failure'])('retains a workbook read error only for the requesting view (%s)', async scenario => {
    const detail = Promise.withResolvers();
    const readDetail = vi.fn().mockReturnValueOnce(detail.promise).mockResolvedValue({rows: [{amount: 24}]});
    const {container, context} = sectionReport(readDetail);
    const submitRequest = vi.fn().mockResolvedValue({jobId: 'job', status: 'succeeded', artifactId: 'result.xlsx', format: 'xlsx'});
    context.handlers.reportExport = {submitRequest, getStatus: vi.fn(), getArtifact: vi.fn()};
    const changeScope = async () => {
        const mode = [...host.querySelectorAll('label')].find(label => label.textContent.includes('First mode'));
        await act(async () => mode.querySelector('input').click());
    };
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    await requestSectionWorkbook();
    expect(readDetail).toHaveBeenCalledTimes(1);
    if (scenario === 'late failure') await changeScope();
    await act(async () => detail.reject(new Error('Detail source unavailable, data: [private row]')));
    expect(submitRequest).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain('private row');
    if (scenario !== 'late failure') {
        expect(host.textContent).toContain('XLSX export failed');
        expect(host.textContent).toContain('Detail source unavailable');
        expect(host.textContent).not.toContain('Loading section');
        expect(readDetail).toHaveBeenCalledTimes(1);
    }
    if (scenario === 'changed scope') await changeScope();
    if (scenario === 'explicit retry') await requestSectionWorkbook();
    expect(host.textContent).not.toContain('XLSX export failed');
    expect(host.textContent).not.toContain('Detail source unavailable');
    expect(readDetail).toHaveBeenCalledTimes(scenario === 'explicit retry' ? 2 : 1);
    expect(submitRequest).toHaveBeenCalledTimes(scenario === 'explicit retry' ? 1 : 0);
});

it.each(['succeeded', 'failed', 'queued', 'changed scope'])('handles a delayed section workbook response (%s)', async scenario => {
    const changed = scenario === 'changed scope';
    const status = changed ? 'succeeded' : scenario;
    const readDetail = vi.fn().mockResolvedValue({rows: [{amount: 24}]});
    const {container, context} = sectionReport(readDetail);
    const receipt = Promise.withResolvers();
    const submitRequest = vi.fn(() => receipt.promise);
    const completed = {jobId: 'job', status: 'succeeded', artifactId: 'result.xlsx', format: 'xlsx'};
    const getStatus = vi.fn().mockResolvedValue(completed);
    context.handlers.reportExport = {submitRequest, getStatus, getArtifact: vi.fn()};
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    expect(readDetail).not.toHaveBeenCalled();
    await requestSectionWorkbook();
    expect(submitRequest).toHaveBeenCalledTimes(1);
    const {request} = submitRequest.mock.calls[0][0];
    expect(request.reportFill.datasets.map(d => d.id)).toEqual(['primary', 'detailReadings']);
    if (changed) {
        const mode = [...host.querySelectorAll('label')].find(label => label.textContent.includes('First mode'));
        await act(async () => mode.querySelector('input').click());
    }
    await act(async () => receipt.resolve({jobId: 'job', status, format: 'xlsx', artifactRef: request.source.artifactRef,
        ...(status === 'succeeded' && {artifactId: 'result.xlsx'}),
        ...(status === 'failed' && {error: 'Export service failed'})}));
    const ready = () => [...host.querySelectorAll('button')].some(b => b.textContent.trim() === 'Download XLSX' && !b.disabled);
    if (status === 'queued') {
        await act(async () => {
            await vi.waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1), {timeout: 4000});
        });
    }
    if (status === 'failed') expect(host.textContent).toContain('Export service failed');
    expect(ready()).toBe(!changed && status !== 'failed');
    expect(getStatus).toHaveBeenCalledTimes(status === 'queued' ? 1 : 0);
    expect(submitRequest).toHaveBeenCalledTimes(1);
    expect(readDetail).toHaveBeenCalledTimes(1);
});

it('keeps the same report totals mounted during a section read and clears them when scope changes', async () => {
    let failSection;
    const reading = new Promise((_, reject) => { failSection = reject; });
    const {container, context} = sectionReport(vi.fn().mockReturnValueOnce(reading).mockResolvedValue({rows: [{amount: 24}]}));
    const totals = () => host.querySelector('[aria-label="Report totals"]');
    const tab = label => [...host.querySelectorAll('[role="tab"]')].find(item => item.textContent === label);
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    expect(totals()?.textContent).toContain('43');
    const original = totals();

    await act(async () => tab('Detail').click());
    expect(totals()).toBe(original);
    expect(host.textContent).toContain('Loading section');
    expect(host.textContent).not.toContain('Section total');
    await act(async () => failSection(new Error('Detail source unavailable')));
    expect(totals()).toBe(original);
    expect(host.textContent).toContain('Detail source unavailable');
    expect(host.textContent).not.toContain('Section total');

    await act(async () => tab('Overview').click());
    await act(async () => tab('Detail').click());
    expect(totals()).toBe(original);
    expect(totals().textContent).toContain('43');
    expect(host.textContent).toContain('Section total');

    let completeScope;
    context.handlers.dataSource.fetchRecords.mockImplementation(() => new Promise(resolve => { completeScope = resolve; }));
    const mode = [...host.querySelectorAll('label')].find(label => label.textContent.includes('First mode'));
    expect(mode).toBeTruthy();
    await act(async () => mode.querySelector('input').click());
    expect(totals()).toBeNull();
    await act(async () => completeScope({rows: [{amount: 82}]}));
    expect(totals()?.textContent).toContain('82');
});

function nativeTargetingFixture() {
    let current;
    const openDialog = vi.fn(({inlineHost}) => new Promise(resolve => {
        let open = true;
        let unregisterApply;
        let unregisterClose;
        const complete = value => {
            open = false;
            unregisterApply?.();
            unregisterClose?.();
            resolve(value);
        };
        unregisterClose = inlineHost.registerClose(() => complete(null), false, () => open);
        current = values => {
            unregisterApply?.();
            unregisterApply = inlineHost.registerApply({enabled: true, invoke: () => complete(values)});
        };
    }));
    return {openDialog, select: values => current(values)};
}

it('uses the native targeting picker and retains saved duplicate and paused rules in the sidebar', async () => {
    const {container, context} = createSectionFilterBuilderFixture();
    const initial = context.signals.windowForm.peek().sectionFilters;
    const filter = {id: 'includeBrowser', label: 'Browser', dialogId: 'existingBrowserPicker',
        multiple: true, manualEntry: false, valueSelector: 'id', labelSelector: 'name', recordSelectors: ['class']};
    const selection = (value, label, group) => ({value, label, group: '', record: {id: value, name: label, class: group}});
    const saved = [
        {id: 'row_1', filterId: filter.id, enabled: true, selections: [selection(1, 'First Chrome', 'one')]},
        {id: 'row_2', filterId: filter.id, enabled: true, selections: [selection(1, 'Second Chrome', 'two')]},
        {id: 'row_3', filterId: filter.id, enabled: false, selections: [selection(3, 'Paused Edge', 'three')]},
    ];
    context.signals.windowForm.value = {sectionFilters: {...initial, dynamicGroups: {include: saved}}};
    const picker = nativeTargetingFixture();
    context.handlers.window = {openDialog: picker.openDialog};
    context.lookupHandler = () => ({state, group, rowId}) => ({
        parameters: {classes: state.dynamicGroups[group.id].find(row => row.id === rowId)?.selections.map(entry => entry.record.class)},
    });
    container.parameters = {executeOnOpen: true};
    container.table = {presentation: 'list-page'};
    Object.assign(container.reportBuilder, {
        filterPresentation: 'pinned-left',
        hooks: {resolveLookup: 'existingLookup'},
        staticFilters: container.reportBuilder.staticFilters.map(entry => entry.id === 'period'
            ? {...entry, presentation: 'inlineToolbar'} : entry),
        dynamicFilterGroups: [{id: 'include', filters: [filter]}],
        dynamicFilterFamilies: [{id: 'device', label: 'Device', includeFilterIds: [filter.id]}],
        request: {autoFetch: false},
    });
    const rows = () => context.signals.windowForm.peek().sectionFilters.dynamicGroups.include;
    const findButton = label => [...document.querySelectorAll('button')].find(button =>
        (button.getAttribute('aria-label') || button.textContent.trim()) === label);
    const click = async label => {
        await vi.waitFor(() => expect(findButton(label), label).toBeTruthy());
        await act(async () => findButton(label).click());
    };
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    expect(host.querySelector('.forge-report-sidebar')).not.toBeNull();
    expect(host.textContent).toContain('Paused Edge');
    await click('Edit Browser');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(1));
    expect(context.handlers.window.openDialog).toHaveBeenCalledWith(expect.objectContaining({
        execution: {args: ['existingBrowserPicker', {awaitResult: true, multiple: true}]},
        parameters: {classes: ['one']},
    }));
    expect(rows()).toEqual(saved);
    await act(async () => picker.select([{id: 2, name: 'Firefox', class: 'four'}]));
    await click('Apply Targeting');
    expect(rows()).toEqual([
        {...saved[0], selections: [...saved[0].selections, selection(2, 'Firefox', 'four')]},
        saved[1],
        saved[2],
    ]);
    await click('Edit Browser');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(2));
    await act(async () => picker.select([{id: 1, name: 'Refreshed Chrome family', class: 'five'}]));
    await click('Apply Targeting');
    expect(rows()).toEqual([
        {...saved[0], selections: [selection(2, 'Firefox', 'four'), selection(1, 'Refreshed Chrome family', 'five')]},
        saved[1],
        saved[2],
    ]);
    await click('Edit Browser');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(3));
    expect(context.handlers.window.openDialog).toHaveBeenLastCalledWith(expect.objectContaining({
        parameters: {classes: ['four', 'five']},
    }));
    await click('Cancel');
    await click('Resume Browser include rule');
    expect(rows()[2]).toEqual({...saved[2], enabled: true});
    await click('Pause Browser targeting');
    expect(rows().every(row => !row.enabled)).toBe(true);
    await click('Reset all');
    expect(rows()).toEqual([]);
    expect(getScopeParamValue(context.signals.windowForm.peek().sectionFilters, 'period')).toEqual(initial.staticFilters.period);
});

it.each(['shared', 'parameters', 'selector', 'value type'])('stages both directions in one drawer with %s', async mode => {
    const {container, context} = createSectionFilterBuilderFixture();
    const initial = context.signals.windowForm.peek().sectionFilters;
    const filter = {label: 'Place', dialogId: 'placePicker', multiple: true, manualEntry: false,
        valueSelector: 'id', labelSelector: 'name', recordSelectors: ['category']};
    const saved = {id: 'row_1', filterId: 'includePlace', enabled: true,
        selections: [{value: 9, label: 'Saved', group: '', record: {id: 9, name: 'Saved', category: 'historic'}}]};
    const alpha = {id: 1, name: 'Alpha', category: 'current'};
    const beta = {id: mode === 'value type' ? '2' : 2, externalId: 22, name: 'Beta', category: 'current'};
    let catalog = 'current';
    context.signals.windowForm.value = {sectionFilters: {...initial, dynamicGroups: {include: [saved], exclude: []}}};
    context.lookupHandler = () => ({group}) => ({
        parameters: {catalog, ...(mode === 'parameters' && {direction: group.id})},
    });
    const picker = nativeTargetingFixture();
    context.handlers.window = {openDialog: picker.openDialog};
    container.parameters = {executeOnOpen: true};
    container.table = {presentation: 'list-page'};
    Object.assign(container.reportBuilder, {
        filterPresentation: 'pinned-left',
        hooks: {resolveLookup: 'existingLookup'},
        staticFilters: container.reportBuilder.staticFilters.map(entry => entry.id === 'period'
            ? {...entry, presentation: 'inlineToolbar'} : entry),
        dynamicFilterGroups: [
            {id: 'include', filters: [{...filter, id: 'includePlace',
                ...(mode === 'value type' && {manualValueType: 'integer'})}]},
            {id: 'exclude', filters: [{...filter, id: 'excludePlace',
                ...(mode === 'selector' && {valueSelector: 'externalId'})}]},
        ],
        dynamicFilterFamilies: [{id: 'places', label: 'Places',
            includeFilterIds: ['includePlace'], excludeFilterIds: ['excludePlace']}],
        request: {autoFetch: false},
    });
    const findControl = label => [...document.querySelectorAll('button, input[type="checkbox"]')]
        .find(element => (element.getAttribute('aria-label') || element.textContent.trim()) === label);
    const click = async label => {
        await vi.waitFor(() => expect(findControl(label), label).toBeTruthy());
        await act(async () => findControl(label).click());
    };
    const draft = () => context.signals.windowForm.peek().sectionFilters.dynamicGroups;
    await act(async () => root.render(<ReportBuilder container={container} context={context}/>));
    await click('Edit Place');
    const originalDrawer = document.querySelector('[role="dialog"]');
    const originalBackdrop = document.querySelector('.bp6-overlay-backdrop');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(1));
    expect(findControl('Choose values')).toBeUndefined();
    expect(findControl('Select')).toBeUndefined();
    expect(findControl('Apply Targeting').disabled).toBe(true);
    await act(async () => picker.select([alpha]));
    await click('Exclude');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(2));
    await act(async () => picker.select([beta]));
    expect(picker.openDialog.mock.calls.map(([input]) => input.parameters)).toEqual(
        mode === 'parameters' ? [{catalog: 'current', direction: 'include'}, {catalog: 'current', direction: 'exclude'}]
            : [{catalog: 'current'}, {catalog: 'current'}],
    );
    for (const [input] of context.handlers.window.openDialog.mock.calls) {
        expect(originalDrawer.contains(input.inlineHost.target)).toBe(true);
    }
    expect(document.querySelector('[role="dialog"]')).toBe(originalDrawer);
    expect(document.querySelector('.bp6-overlay-backdrop')).toBe(originalBackdrop);
    expect(draft()).toEqual({include: [saved], exclude: []});
    await click('Apply Targeting');
    expect(draft().include.map(row => row.selections.map(item => item.value))).toEqual([[9, 1]]);
    const excludedValue = mode === 'value type' ? '2' : mode === 'selector' ? 22 : 2;
    expect(draft().exclude.map(row => row.selections.map(item => item.value))).toEqual([[excludedValue]]);
    await click('Edit Place');
    await vi.waitFor(() => expect(picker.openDialog).toHaveBeenCalledTimes(3));
    const applied = draft();
    await act(async () => picker.select([{id: 5, name: 'Gamma'}]));
    catalog = 'changed';
    await click('Apply Targeting');
    expect(document.querySelector('[role="dialog"]').textContent).toContain('The active filters changed.');
    expect(draft()).toEqual(applied);
    await click('Cancel');
    expect(draft()).toEqual(applied);
});


it('cycles the shared row through check, cross and clear and skips ineligible directions', async () => {
    const draft = signal(new Map());
    const rows = [
        {id: 'flat', label: 'Exchange', allowed: {include: true, exclude: true}},
        {id: 'limited', label: 'Include-only category', allowed: {include: true, exclude: false}},
    ];
    const targeting = {
        allowed: ['include', 'exclude'],
        single: {},
        draft,
        mode: (row, values) => values.get(row.id),
        retained: () => [],
        change(choices, side) {
            draft.value = new Map([...draft.value, ...choices.map(row => [row.id, side])]);
        },
    };
    const find = label => [...host.querySelectorAll('[role="checkbox"]')].find(button => button.getAttribute('aria-label') === label);
    const click = async label => {
        expect(find(label)).toBeTruthy();
        await act(async () => find(label).click());
    };
    const bulk = () => [...host.querySelectorAll('[aria-label="Targeting choices"] button')];
    await act(async () => root.render(<TargetingChoiceList choices={targeting} rows={[]}/>));
    expect(bulk().map(button => [button.textContent, button.disabled])).toEqual([
        ['Clear all', true], ['Target all', true], ['Exclude all', true],
    ]);
    await act(async () => root.render(<TargetingChoiceList choices={{...targeting, allowed: ['include']}} rows={[rows[1]]}/>));
    expect(bulk().map(button => button.disabled)).toEqual([true, false, true]);
    await act(async () => root.render(<TargetingChoiceList choices={targeting} rows={rows}/>));
    await click('Target Exchange');
    expect(bulk()[0].disabled).toBe(false);
    expect(find('Exclude Exchange').getAttribute('aria-checked')).toBe('true');
    await click('Exclude Exchange');
    expect(find('Clear Exchange').getAttribute('aria-checked')).toBe('mixed');
    await click('Clear Exchange');
    expect(find('Target Exchange').getAttribute('aria-checked')).toBe('false');
    await click('Target Include-only category');
    expect(find('Exclude Include-only category')).toBeUndefined();
    await click('Clear Include-only category');
    expect(find('Target Include-only category').getAttribute('aria-checked')).toBe('false');
});
