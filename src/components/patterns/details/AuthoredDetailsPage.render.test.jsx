import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it, vi} from 'vitest';
import {signal} from '@preact/signals-react';
import Container from '../../Container.jsx';
import '../../WindowContent.jsx';
import {DetailsGlanceCard} from './DetailsMetricCards.jsx';
import {DetailsSummaryCard} from './DetailsSummaryCard.jsx';
import {indexGlanceChartRows} from './AuthoredDetailsPage.jsx';
import {registerContainerRenderer} from '../../../runtime/containerRendererRegistry.js';
import {ForgeThemeProvider} from '../../ThemeBoundary.jsx';
import '../../../packs/blueprint/index.jsx';
import {AuthoredDetailsBreadcrumbs} from './authoredDetailsSlots.jsx';
import {MissingDataSourceReferenceError} from '../../../core/context/dataSourceReference.js';
import {getOperationRegistryEpoch, invokeRegisteredControlAction, listRegisteredControlActions} from '../../../core/ui/controlActions.js';
import {DetailsBreadcrumbs} from './DetailsPageHeader.jsx';

const rendered = [];
registerContainerRenderer('fixture.detailsContent', ({container, context, isActive, dataSourceFetchMode}) => {
    rendered.push({container, context, isActive, dataSourceFetchMode});
    return <span>{container.title}</span>;
});

it.each([['design-system-2', 'light'], ['contrast-brand', 'dark']])(
    'composes the authored detail window and preserves scoped native children for %s in %s', (themeId, mode) => {
        rendered.length = 0;
        const identity = {windowId: 'record-window', dataSourceRef: 'records'};
        const metadata = {dataSource: {records: {}, related: {}}};
        const signals = {message: {value: []}, windowForm: signal({view: 'related'}),
            control: {value: {loading: true}}};
        const relatedActions = {select: () => {}};
        const related = {
            identity: {...identity, dataSourceRef: 'related'}, metadata, signals,
            handlers: relatedActions, authorization: {allowed: true},
        };
        const context = {
            identity, metadata, signals, handlers: {}, authorization: {allowed: false},
            Context: ref => ref === 'related' ? related : context,
        };
        const native = (id, title, props = {}) => ({id, title, kind: 'fixture.detailsContent', ...props});
        const child = native('rows', 'Authorized rows', {dataSourceRef: 'related'});
        const root = {id: 'details', kind: 'details.page', containers: [
            native('period', 'Month', {role: 'details-period'}),
            native('lineage', 'Record breadcrumb', {role: 'details-breadcrumbs'}),
            {id: 'summary', title: 'Record summary', kind: 'details.summary',
                dataSourceRefSelector: 'view', dataSourceRefs: {related: 'related'},
                containers: [native('identity', 'Example record')]},
            {id: 'gated', kind: 'details.card',
                permissionBoundary: {visibleWhen: {source: 'authorization', field: 'allowed', equals: true}},
                containers: [native('private-card', 'Restricted card content')]},
            {id: 'pending', kind: 'details.card',
                dataStateBoundary: {dataSourceRefs: ['related'], loadingMessage: 'Loading related records'},
                containers: [native('loading-card', 'Related list content')]},

            {id: 'overview', kind: 'details.overview', containers: [
                {id: 'related', kind: 'details.card', title: 'Related records', appearance: 'related', containers: [child]},
                native('invisible', 'Restricted details', {
                    visibleWhen: {source: 'authorization', field: 'allowed', equals: true},
                }),
                native('missing', 'Unavailable details', {dataSourceRef: 'missing'}),
                native('hidden', 'Conditionally hidden details', {
                    hiddenWhen: {source: 'windowForm', field: 'view', equals: 'related'},
                }),
            ]},
        ]};
        const html = renderToStaticMarkup(<ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared">
            <Container container={root} context={context} isActive={false} dataSourceFetchMode="once"/>
        </ForgeThemeProvider>);

        expect(html).toContain('data-forge-authored-details-page');
        expect(html).toContain('forge-details-sticky-toolbar');
        expect(html).toContain('forge-details-summary');
        expect(html).toContain('forge-details-overview');
        expect(html).toContain('forge-details-orders');
        expect(html.indexOf('Record breadcrumb')).toBeLessThan(html.indexOf('Month'));
        expect(html.indexOf('Month')).toBeLessThan(html.indexOf('Example record'));
        expect(html).not.toContain('Restricted details');
        expect(html).not.toContain('Unavailable details');
        expect(html).not.toContain('Restricted card content');
        expect(html).toContain('Loading related records');
        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelector('nav[aria-label="Breadcrumbs"]')?.textContent).toBe('Record breadcrumb');
        const hidden = Array.from(doc.querySelectorAll('span')).find(element => element.textContent === 'Conditionally hidden details');
        expect(hidden?.closest('[hidden]')).toBeTruthy();
        expect(rendered.find(entry => entry.container.id === 'identity')?.context).toBe(related);
        expect(rendered.filter(entry => entry.container === child)).toEqual([
            {container: child, context: related, isActive: false, dataSourceFetchMode: 'once'},
        ]);
    },
);

it('shows the native empty state when At a glance has no configured metrics', () => {
    const getRows = vi.fn();
    const html = renderToStaticMarkup(<DetailsGlanceCard metricOptions={[]} getRows={getRows}/>);
    expect(html).toContain('No metrics available');
    expect(getRows).not.toHaveBeenCalled();
});

it.each([true, false])('only exposes a bound chart metric picker when its parent is visible (%s)', allowed => {
    rendered.length = 0;
    const metadata = {dataSource: {record: {}, trend: {}}};
    const signals = {collection: signal([{first: 1, second: 2, third: 3}]),
        windowForm: signal({allowed}), message: signal([]), control: signal({loaded: true})};
    const context = {identity: {windowId: 'glance-record', dataSourceRef: 'record'}, metadata, signals, handlers: {}};
    const trend = {...context, identity: {...context.identity, dataSourceRef: 'trend'}};
    context.Context = trend.Context = ref => ref === 'trend' ? trend : context;
    const chart = {id: 'chart', kind: 'fixture.detailsContent', role: 'details-glance-chart',
        title: 'Trend', chart: {showControls: false, series: {values: [
            {value: 'first', label: 'First', format: 'number'},
            {value: 'second', label: 'Second', format: 'number'},
            {value: 'third', label: 'Third', format: 'number'},
        ]}}};
    const root = {id: 'glance', kind: 'details.glance', title: 'At a glance', containers: [
        {id: 'bound', dataSourceRef: 'trend', containers: [chart],
            visibleWhen: {source: 'windowForm', field: 'allowed', equals: true}},
    ]};
    const html = renderToStaticMarkup(<ForgeThemeProvider themeId="contrast-brand" mode="dark" componentSystem="shared">
        <Container container={root} context={context}/>
    </ForgeThemeProvider>);
    expect(html.includes('Customize chart metrics')).toBe(allowed);
    const result = rendered.find(({container}) => container.id === 'chart');
    if (allowed) {
        expect(result?.context).toBe(trend);
        expect(result?.container.chart.showControls).toBe(false);
        expect(result?.container.chart.allowTableSwitch).toBeUndefined();
        expect(result?.container.chart.series.values.map(({value, axis}) => [value, axis]))
            .toEqual([['first', 'left'], ['second', 'right']]);
    } else {
        expect(result).toBeUndefined();
    }
});

it('indexes three authored series with nested or numeric-string points without changing source rows', () => {
    const rows = [{period: 'Monday', total: '0', nested: {score: '4'}, ratio: 2},
        {period: 'Tuesday', total: '10', nested: {score: '6'}, ratio: 0},
        {period: 'Wednesday', total: '15', nested: {score: ''}, ratio: 3}];
    const result = indexGlanceChartRows(rows, [{value: 'total'}, {value: 'nested.score'}, {value: 'ratio'}]);
    expect(result.map(row => [row.total, row['nested.score'], row.ratio])).toEqual([
        [0, 100, 100], [100, 150, 0], [150, null, 150],
    ]);
    expect(result[0]).toMatchObject({period: 'Monday', nested: {score: '4'}});
    expect(rows[1].total).toBe('10');
});

it.each(['light', 'dark'])('shows the authored empty metric guidance without blank metric rows (%s)', mode => {
    const context = {identity: {windowId: 'empty-metrics', dataSourceRef: 'totals'}, metadata: {dataSource: {totals: {}}},
        signals: {metrics: signal({}), message: signal([]), control: signal({loaded: true})}, handlers: {}};
    context.Context = () => context;
    const html = renderToStaticMarkup(<ForgeThemeProvider themeId="design-system-2" componentSystem="shared" mode={mode}>
        <Container context={context} container={{id: 'metrics', kind: 'details.metrics', title: 'No KPIs yet',
            subtitle: 'Performance metrics will appear when delivery is reported for this period.', containers: [{
                id: 'clicks', title: 'Clicks', role: 'details-summary-metric', containers: [{
                    id: 'currentClicks', role: 'details-metric-current', items: [{id: 'clickValue', type: 'label', scope: 'metrics', dataField: 'clicks'}],
                }],
            }]}}/>
    </ForgeThemeProvider>);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('.forge-empty-state__title')?.textContent).toBe('No KPIs yet');
    expect(html).toContain('Performance metrics will appear when delivery is reported');
    expect(doc.querySelector('.forge-details-metric-value')).toBeNull();
});

it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['contrast-brand', 'dark']])(
    'uses native saved values in structured summary and Lifetime slots (%s, %s)', (themeId, mode) => {
        const metadata = {dataSource: {record: {}, totals: {}}};
        const signals = {message: signal([]), form: signal({name: 'Unsaved draft'}),
            collection: signal([{id: 0, name: 'Saved record', status: 'Active'}]),
            metrics: signal({current: 0, lifetime: 12.5,
                progress: {percent: 75, timePercent: 50, status: 'Budget pacing', budget: 'Budget used', day: '50% of schedule elapsed'}}),
            windowForm: signal({currency: 'EUR'}),
            control: signal({loaded: true})};
        const context = {identity: {windowId: 'summary-slots', dataSourceRef: 'record'}, metadata, signals,
            handlers: {dataSource: {getFormData: () => signals.form.value}}, Context: () => context};
        const value = (id, role, field, extra = {}) => ({id, role, fetchData: false,
            items: [{id: id + 'Value', type: 'label', scope: 'collection', dataField: field, ...extra}]});
        const metricValue = (id, role, field) => ({id, role, items: [{id: id + 'Value', type: 'label',
            scope: 'metrics', dataField: field, format: 'currency2',
            properties: {currencyField: 'currency', currencySource: 'windowForm'}}]});
        const root = {id: 'summary', kind: 'details.summary', title: 'Record summary', containers: [
            value('savedName', 'details-summary-name', 'name'),
            value('recordId', 'details-summary-identifier', 'id', {format: 'raw'}),
            value('status', 'details-summary-status', 'status'),
            {id: 'progress', role: 'details-summary-pacing', items: [
                {id: 'progressValue', type: 'label', scope: 'metrics', dataField: 'progress'},
            ]},
            {id: 'metric', role: 'details-summary-metric', title: 'Amount', dataSourceRef: 'totals', containers: [
                metricValue('current', 'details-metric-current', 'current'),
                metricValue('lifetime', 'details-metric-lifetime', 'lifetime'),
            ]},
            {id: 'hiddenMetric', role: 'details-summary-metric', title: 'Hidden value',
                visibleWhen: {source: 'windowForm', field: 'privateMetric', equals: true}, containers: []},
            {id: 'fallback', role: 'details-summary-metric', title: 'Lifetime fallback', containers: [
                metricValue('missingCurrent', 'details-metric-current', 'missing'),
                metricValue('fallbackLifetime', 'details-metric-lifetime', 'lifetime'),
            ]},
            {id: 'zero', role: 'details-summary-metric', title: 'Zero current', containers: [
                metricValue('zeroCurrent', 'details-metric-current', 'current'),
                {...metricValue('hiddenLifetime', 'details-metric-lifetime', 'lifetime'),
                    visibleWhen: {source: 'windowForm', field: 'privateMetric', equals: true}},
            ]},
        ]};
        const html = renderToStaticMarkup(<ForgeThemeProvider themeId={themeId} componentSystem="shared" mode={mode}>
            <Container container={root} context={context}/>
        </ForgeThemeProvider>);
        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelector('h2')?.textContent).toBe('Saved record');
        expect(doc.querySelector('[data-forge-status="success"]')?.textContent).toBe('Active');
        expect(doc.querySelector('figure[aria-label="Budget and pacing"]')?.textContent).toContain('75%');
        expect(doc.querySelector('figure')?.textContent).toContain('50% of schedule elapsed');
        expect(doc.querySelector('.forge-details-identity')?.textContent).toContain('0');
        expect(doc.querySelector('dt')?.textContent).toBe('Amount');
        expect(doc.querySelector('.forge-details-metric-value')?.textContent).toBe('€0.00');
        expect(doc.querySelector('.forge-details-lifetime')?.textContent).toBe('Lifetime €12.50');
        expect(html).not.toContain('Unsaved draft');
        expect(html).not.toContain('Hidden value');
        expect([...doc.querySelectorAll('.forge-details-metric-value')].map(node => node.textContent))
            .toEqual(['€0.00', '€12.50', '€0.00']);
        expect([...doc.querySelectorAll('.forge-details-lifetime')].map(node => node.textContent))
            .toEqual(['Lifetime €12.50', 'Lifetime']);
    },
);

it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['contrast-brand', 'dark']])(
    'keeps breadcrumb action, passive display and ancestor scopes distinct (%s, %s)', async (themeId, mode) => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const host = document.createElement('div'); document.body.append(host);
        const root = createRoot(host), open = vi.fn();
        const windowForm = signal({showHome: false, parentAllowed: true, routeSource: 'record'});
        const metadata = {dataSource: {record: {}, parent: {}}};
        const contexts = {};
        const Context = ref => {
            if (!contexts[ref]) throw new MissingDataSourceReferenceError(ref, {windowId: 'crumbs'});
            return contexts[ref];
        };
        const createContext = (ref, row) => ({identity: {windowId: 'crumbs', dataSourceRef: ref}, metadata,
            signals: {collection: signal([row]), metrics: signal(row), form: signal(row), message: signal([]),
                windowForm, control: signal({loaded: true}), authorization: signal({allowed: true})}, Context,
            handlers: {dataSource: {getFormData: () => row}},
            lookupHandler: name => name === 'fixture.available' ? () => ({disabled: false}) : open});
        contexts.record = createContext('record', {name: 'Saved child', adOrderId: 301, campaignId: 201});
        contexts.parent = createContext('parent', {id: 301, name: 'Saved parent'});
        const container = {containers: [
            {id: 'home', role: 'details-breadcrumb-home', items: [{id: 'homeAction', type: 'button', label: 'Home',
                visibleWhen: {source: 'windowForm', field: 'showHome', equals: true},
                on: [{event: 'onClick', handler: 'fixture.home', args: ['window://example/list', 'Records']}]}]},
            {id: 'leading', role: 'details-breadcrumb-compact', dataSourceRef: 'record',
                permissionBoundary: {visibleWhen: {source: 'authorization', field: 'allowed', equals: true}},
                visibleWhen: {source: 'windowForm', field: 'parentAllowed', equals: true}, containers: [
                    {id: 'parentCrumb', role: 'details-breadcrumb-parent', title: 'Parent', items: [{
                        id: 'parentAction', type: 'button', label: 'Parent', disabled: true,
                        dataSourceRefSelector: 'routeSource', dataSourceRefs: {record: 'record', missing: 'missing'},
                        visibleWhen: {source: 'metrics', field: 'adOrderId', notEmpty: true},
                        on: [{event: 'onProperties', handler: 'fixture.available'},
                            {event: 'onClick', handler: 'fixture.open', args: ['window://example/parent', 'Parent']}],
                    }], containers: [{id: 'parentLabel', role: 'details-breadcrumb-label', dataSourceRef: 'parent',
                        items: [{id: 'parentName', type: 'label', scope: 'collection', dataField: 'name'}]}]},
                ]},
            {id: 'current', role: 'details-breadcrumb-current', title: 'Child', items: [
                {id: 'childName', type: 'label', scope: 'collection', dataField: 'name',
                    mutationCommand: {commandId: 'must-not-render', dataSourceRef: 'writer'}},
            ]},
        ]};
        const flush = async action => act(async () => {action?.(); for (let i = 0; i < 25; i++) await Promise.resolve();});
        try {
            const render = () => root.render(<ForgeThemeProvider themeId={themeId} componentSystem="shared" mode={mode}>
                <AuthoredDetailsBreadcrumbs container={container} context={contexts.record}/>
            </ForgeThemeProvider>);
            await flush(render);
            const revision = getOperationRegistryEpoch('crumbs');
            const current = host.querySelector('[aria-current="page"]');
            expect(current).not.toBeNull();
            await flush(render);
            expect(getOperationRegistryEpoch('crumbs')).toBe(revision);
            expect(host.querySelector('[aria-current="page"]')).toBe(current);
            expect(host.querySelector('[aria-label="Home"]')).toBeNull();
            expect(host.textContent).toContain('Saved parent');
            expect(host.textContent).toContain('Saved child');
            expect(host.querySelector('[data-command-phase]')).toBeNull();
            const parent = [...host.querySelectorAll('button')].find(node => node.textContent.includes('Saved parent'));
            expect(parent?.disabled).toBe(false);
            await flush(() => parent.click());
            expect(open).toHaveBeenCalledTimes(1);
            expect(open.mock.calls[0][0].context).toBe(contexts.record);
            expect(open.mock.calls[0][0].execution.args).toEqual(['window://example/parent', 'Parent']);
            open.mockImplementationOnce(() => {throw new Error('native strict failure');});
            await expect(invokeRegisteredControlAction({windowId: 'crumbs', controlId: 'parentAction'}, 'click'))
                .rejects.toThrow('native strict failure');
            expect(open).toHaveBeenCalledTimes(2);
            await flush(() => {
                windowForm.value = {...windowForm.value, parentAllowed: false};
                parent.click();
            });
            expect(open).toHaveBeenCalledTimes(2);
            expect(host.textContent).not.toContain('Saved parent');
            await flush(() => {windowForm.value = {...windowForm.value, parentAllowed: true, routeSource: 'missing'};});
            expect(host.textContent).not.toContain('Saved parent');
            await flush(() => {windowForm.value = {...windowForm.value, routeSource: 'record', showHome: true};});
            const home = host.querySelector('[aria-label="Home"]');
            expect(home?.tagName).toBe('BUTTON');
            await flush(() => home.click());
            expect(open.mock.calls.at(-1)[0].execution.args).toEqual(['window://example/list', 'Records']);
        } finally {await flush(() => root.unmount());host.remove();}
    },
);

it.each(['light', 'dark'])('keeps the last admitted breadcrumb actionable and native link registration unchanged (%s)', async mode => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host), authored = vi.fn(), openTarget = vi.fn();
    const row = {name: 'Saved parent'};
    const context = {identity: {windowId: 'link-crumbs', dataSourceRef: 'record'}, metadata: {dataSource: {record: {}}},
        signals: {collection: signal([row]), form: signal(row), metrics: signal(row), windowForm: signal({}),
            message: signal([]), control: signal({loaded: true})},
        handlers: {dataSource: {getFormData: () => row}, window: {openTarget}},
        lookupHandler: name => name === 'fixture.linkProps' ? () => ({onClick: authored}) : authored};
    context.Context = () => context;
    const link = (id, extra = {}) => ({id, role: 'details-breadcrumb-parent', title: 'Parent', items: [{
        id: id + 'Action', type: 'link', scope: 'collection', dataField: 'name',
        link: {kind: 'window', windowKey: 'window://example/parent', windowTitle: 'Parent'}, ...extra,
    }]});
    const hiddenCurrent = {id: 'current', role: 'details-breadcrumb-current', title: 'Child',
        visibleWhen: {source: 'windowForm', field: 'canReadChild', equals: true},
        items: [{id: 'child', type: 'label', scope: 'collection', dataField: 'name'}]};
    const flush = async action => act(async () => {action?.(); for (let i = 0; i < 25; i++) await Promise.resolve();});
    const render = container => root.render(<ForgeThemeProvider themeId="design-system-2" componentSystem="shared" mode={mode}>
        <AuthoredDetailsBreadcrumbs container={container} context={context}/>
    </ForgeThemeProvider>);
    try {
        await flush(() => render({containers: [link('parent'), hiddenCurrent]}));
        expect(host.querySelector('[aria-current]')).toBeNull();
        const parent = [...host.querySelectorAll('button')].find(node => node.textContent.includes('Saved parent'));
        expect(parent).toBeTruthy();
        await flush(() => parent.click());
        expect(openTarget).toHaveBeenCalledTimes(1);
        expect(listRegisteredControlActions({windowId: 'link-crumbs'}).find(entry => entry.controlId === 'parentAction')
            .supportedActions).not.toContain('click');
        await flush(() => render({containers: [link('override', {on: [{event: 'onProperties', handler: 'fixture.linkProps'}]}), hiddenCurrent]}));
        await flush(() => [...host.querySelectorAll('button')].find(node => node.textContent.includes('Saved parent')).click());
        expect(authored).toHaveBeenCalledTimes(1);
        expect(openTarget).toHaveBeenCalledTimes(1);
        await invokeRegisteredControlAction({windowId: 'link-crumbs', controlId: 'overrideAction'}, 'click');
        expect(authored).toHaveBeenCalledTimes(2);
        await flush(() => render({containers: [link('readonly', {readOnly: true,
            on: [{event: 'onProperties', handler: 'fixture.linkProps'}]}), hiddenCurrent]}));
        await expect(invokeRegisteredControlAction({windowId: 'link-crumbs', controlId: 'readonlyAction'}, 'click'))
            .rejects.toThrow('control is disabled or read-only');
        await flush(() => [...host.querySelectorAll('button')].find(node => node.textContent.includes('Saved parent')).click());
        expect(authored).toHaveBeenCalledTimes(3);
        await flush(() => render({containers: [{id: 'home', role: 'details-breadcrumb-home', items: [
            {id: 'homeAction', type: 'button', on: [{event: 'onClick', handler: 'fixture.home'}]},
        ]}, hiddenCurrent]}));
        expect(host.querySelector('[aria-label="Home"]')?.tagName).toBe('BUTTON');
        expect(host.querySelector('[aria-current]')).toBeNull();
        await flush(() => host.querySelector('[aria-label="Home"]').click());
        expect(authored).toHaveBeenCalledTimes(4);
    } finally {await flush(() => root.unmount());host.remove();}
});

it.each([false, true])('keeps an admitted parent link with no current entry (fit: %s)', fit => {
    // Blueprint applies its current renderer to the last item even when the
    // authored current record is absent; the shared renderer retains its role.
    const html = renderToStaticMarkup(<DetailsBreadcrumbs showHome={false} fit={fit}
        parents={[{label: 'Parent', name: 'Saved parent', href: '/parent'}]}/>);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('a[href="/parent"]')).toBeTruthy();
    expect(doc.querySelector('[aria-current]')).toBeNull();
});

it('renders authored empty guidance in a shared Details card', () => {
    const container = {id: 'empty', kind: 'details.empty-state',
        title: 'No selections yet', subtitle: 'Choose values to see them here.'};
    const context = {identity: {windowId: 'empty-details'}, metadata: {}, signals: {}, handlers: {}};
    const html = renderToStaticMarkup(<Container container={container} context={context}/>);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const card = doc.querySelector('.forge-details-card');
    expect(card?.querySelector('.forge-empty-state__title')?.textContent).toBe(container.title);
    expect(card?.textContent).toContain(container.subtitle);
});

it('preserves the pacing illustration when an authored summary has no pacing value', () => {
    const html = renderToStaticMarkup(<DetailsSummaryCard label="Record summary" name="Sample record"
        metrics={[['Spend', '$0']]} pacing={{status: 'Budget pacing', unavailableReason: 'Pacing data unavailable'}}/>);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const gauge = doc.querySelector('figure[aria-label="Budget and pacing"]');
    expect(gauge?.classList.contains('forge-details-pacing--unavailable')).toBe(true);
    expect(gauge?.querySelector('.forge-details-gauge strong')?.textContent).toBe('—');
    expect(gauge?.textContent).toContain('Pacing data unavailable');
    expect(gauge?.textContent).not.toContain('0%');
    expect(doc.querySelector('.forge-details-summary-metrics')?.textContent).toContain('$0');
});
