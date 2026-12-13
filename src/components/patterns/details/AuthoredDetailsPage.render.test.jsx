import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it, vi} from 'vitest';
import {signal} from '@preact/signals-react';
import Container from '../../Container.jsx';
import '../../WindowContent.jsx';
import {DetailsGlanceCard} from './DetailsMetricCards.jsx';
import {registerContainerRenderer} from '../../../runtime/containerRendererRegistry.js';
import {ForgeThemeProvider} from '../../ThemeBoundary.jsx';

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
