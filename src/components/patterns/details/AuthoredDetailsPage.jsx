import React from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {ScopedChildContainer} from '../../Container.jsx';
import {isDataSourceBindingContainer} from '../../containerSemantics.js';
import {isContainerVisible, resolveChildContext, trackContainerVisibility} from '../../visibleWhen.js';
import {registerContainerRenderer} from '../../../runtime/containerRendererRegistry.js';
import {DetailsListCard} from './DetailsListCard.jsx';
import {DetailsOverview, DetailsPagePattern} from './DetailsPagePattern.jsx';
import {DetailsSummarySurface, DetailsSummaryCard, DetailsMetricList} from './DetailsSummaryCard.jsx';
import {AuthoredDetailsBreadcrumbs, DetailsActionSlot, readDetailsSlot, visibleDetailsSlot} from './authoredDetailsSlots.jsx';
import {WorkspacePresentationProvider, useWorkspacePresentation} from '../../../core/context/WorkspacePresentation.jsx';
import {resolveDynamicDataSourceRef} from '../../../runtime/dataSourceRef.js';
import {tableStatusTone} from '../../table/basic/tableCellBadge.js';
import EmptyState from '../../EmptyState.jsx';

const breadcrumbsRole = 'details-breadcrumbs';
const periodRole = 'details-period';

function breadcrumbContainer(region) {
    const items = region.items?.map((item, index, entries) => {
        if (index === 0 && item.type === 'button' && item.hideLabel) {
            return {...item, properties: {variant: item.variant ?? 'ghost', size: 'compact', ...item.properties}};
        }
        if (index === entries.length - 1 && item.type === 'label') {
            return {...item, properties: {'aria-current': 'page', ...item.properties}};
        }
        return item;
    });
    return {...region, role: undefined, items};
}

function DetailsRegion({region, context, isActive, dataSourceFetchMode, dataSourceRef}) {
    useSignals();
    const reference = region.dataSourceRef || dataSourceRef;
    const regionContext = context.metadata?.dataSource?.[reference]
        ? resolveChildContext(context, reference) : context;
    trackContainerVisibility(region, regionContext);
    const visible = !isDataSourceBindingContainer(region) && isContainerVisible(region, regionContext);
    const structuredBreadcrumbs = region.role === breadcrumbsRole
        && region.containers?.some(child => child.role === 'details-breadcrumb-current');
    const child = structuredBreadcrumbs ? {...region, role: undefined, kind: 'details.breadcrumbs'}
        : region.role === breadcrumbsRole ? breadcrumbContainer(region)
        : region.role === periodRole ? {...region, role: undefined} : region;
    const Region = region.role === breadcrumbsRole && !structuredBreadcrumbs ? 'nav' : 'div';
    return <Region className={region.role === breadcrumbsRole
        ? 'forge-details-authored-breadcrumbs' : 'forge-details-authored-region'}
        aria-label={Region === 'nav' ? 'Breadcrumbs' : undefined} hidden={!visible}>
        <ScopedChildContainer container={child}
            context={context} dataSourceRef={reference} isActive={isActive}
            dataSourceFetchMode={dataSourceFetchMode} sizingMode={region.sizingMode || 'content'}/>
    </Region>;
}

function renderRegion(region, scope) {
    return <DetailsRegion key={region.id} region={region} {...scope}/>;
}

function AuthoredDetailsPage({container, ...scope}) {
    const regions = container.containers ?? [];
    const breadcrumbs = regions.find(region => region.role === breadcrumbsRole);
    const period = regions.find(region => region.role === periodRole);
    const header = breadcrumbs || period ? {
        breadcrumbs: breadcrumbs && renderRegion(breadcrumbs, scope),
        period: period && renderRegion(period, scope),
    } : undefined;
    return <DetailsPagePattern header={header} className={container.className} data-forge-authored-details-page="">
        {regions.filter(region => region !== breadcrumbs && region !== period)
            .map(region => renderRegion(region, scope))}
    </DetailsPagePattern>;
}

function AuthoredDetailsOverview({container, ...scope}) {
    return <DetailsOverview hasDelivery={container.appearance !== 'records'}>
        {(container.containers ?? []).map(region => renderRegion(region, scope))}
    </DetailsOverview>;
}

function AuthoredDetailsSummary({container, ...scope}) {
    useSignals();
    const regions = container.containers || [];
    if (regions.some(region => region.role === 'details-summary-name')) {
        const slot = role => regions.find(region => region.role === role && visibleDetailsSlot(region, scope.context));
        const reads = new Map();
        const read = role => {
            if (!reads.has(role)) {
                const region = slot(role);
                reads.set(role, region && readDetailsSlot(region, scope.context));
            }
            return reads.get(role);
        };
        const value = role => {
            const region = slot(role);
            const display = read(role);
            if (!display || (!display.hasValue && role !== 'details-summary-name')) return undefined;
            return <>{role === 'details-summary-identifier' && region.title ? <>{region.title} </> : null}{display.content}</>;
        };
        const action = slot('details-summary-action');
        const metrics = authoredMetrics(container, scope.context);
        return <DetailsSummaryCard label={container.title} name={value('details-summary-name')}
            identifier={value('details-summary-identifier')} status={value('details-summary-status')}
            statusTone={slot('details-summary-status')?.appearance || tableStatusTone(read('details-summary-status')?.value)}
            description={value('details-summary-description')}
            pacing={read('details-summary-pacing')?.rawValue}
            nameAction={action ? <DetailsActionSlot region={action} context={scope.context}/> : undefined}
            metrics={metrics.length ? metrics : undefined}>
            {regions.filter(region => !region.role?.startsWith('details-summary-'))
                .map(region => renderRegion(region, scope))}
        </DetailsSummaryCard>;
    }
    return <DetailsSummarySurface label={container.title}>
        {(container.containers ?? []).map(region => renderRegion(region, scope))}
    </DetailsSummarySurface>;
}

function authoredMetrics(container, context) {
    return (container.containers || []).filter(region => region.role === 'details-summary-metric'
        && visibleDetailsSlot(region, context)).map(region => {
        const metricContext = resolveChildContext(context, resolveDynamicDataSourceRef(region, context));
        const value = role => {
            const child = region.containers?.find(candidate => candidate.role === role && visibleDetailsSlot(candidate, metricContext));
            const display = child && readDetailsSlot(child, metricContext);
            return display?.hasValue ? display.content : undefined;
        };
        return [region.title, value('details-metric-current'), value('details-metric-lifetime')];
    }).filter(([, current, lifetime]) => current != null || lifetime != null);
}

function AuthoredDetailsMetrics({container, context}) {
    useSignals();
    const metrics = authoredMetrics(container, context);
    return metrics.length ? <DetailsMetricList metrics={metrics} lifetimeRole="caption"/>
        : <EmptyState icon="lucide:target" title={container.title || 'No metrics yet'}
            description={container.subtitle || 'Metrics will appear when data is available for this period.'}/>;
}

function AuthoredDetailsCard({container, ...scope}) {
    const presentation = useWorkspacePresentation();
    const controls = container.containers?.find(region => region.role === 'details-card-controls');
    const children = (container.containers ?? []).filter(region => region !== controls).map(region => renderRegion(region, scope));
    return <DetailsListCard title={container.title} className={['forge-details-authored-card', container.className].filter(Boolean).join(' ')} overview={container.appearance === 'related'}
        controls={controls && renderRegion({...controls, role: undefined,
            className: [controls.className, 'forge-details-card-controls'].filter(Boolean).join(' ')}, scope)}>
        {controls ? <WorkspacePresentationProvider value={{...presentation, sectionLabel: container.title}}>
            {children}
        </WorkspacePresentationProvider> : children}
    </DetailsListCard>;
}

registerContainerRenderer('details.page', AuthoredDetailsPage, {nativeBoundaries: true});
registerContainerRenderer('details.overview', AuthoredDetailsOverview, {nativeBoundaries: true});
registerContainerRenderer('details.summary', AuthoredDetailsSummary, {nativeBoundaries: true});
registerContainerRenderer('details.card', AuthoredDetailsCard, {nativeBoundaries: true});
registerContainerRenderer('details.metrics', AuthoredDetailsMetrics, {nativeBoundaries: true});
registerContainerRenderer('details.breadcrumbs', AuthoredDetailsBreadcrumbs, {nativeBoundaries: true});
