// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {invokeReportWindowAction} from '../../core/ui/reportActions.js';
import {createSectionFilterBuilderFixture} from '../../demos/theme/reportSectionFiltersFixture.js';
import ReportBuilder from './ReportBuilder.jsx';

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
