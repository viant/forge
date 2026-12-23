import React, {useState} from 'react';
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
import {hasNonZeroChartSeriesValue, isChartNumericValue, readChartDataValue} from '../../chartData.js';
import {DetailsChartMetricPicker} from './DetailsMetricCards.jsx';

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

function AuthoredDetailsEmptyState({container}) {
    return <DetailsListCard>
        <EmptyState icon="lucide:target" title={container.title} description={container.subtitle}/>
    </DetailsListCard>;
}

function AuthoredDetailsMetrics({container, context}) {
    useSignals();
    const metrics = authoredMetrics(container, context);
    return metrics.length ? <DetailsMetricList metrics={metrics} lifetimeRole="caption"/>
        : <EmptyState icon="lucide:target" title={container.title || 'No metrics yet'}
            description={container.subtitle || 'Metrics will appear when data is available for this period.'}/>;
}

function AuthoredDetailsCard({container, additionalControls, ...scope}) {
    const presentation = useWorkspacePresentation();
    const controls = container.containers?.find(region => region.role === 'details-card-controls');
    const children = (container.containers ?? []).filter(region => region !== controls).map(region => renderRegion(region, scope));
    const authoredControls = controls && renderRegion({...controls, role: undefined,
        className: [controls.className, 'forge-details-card-controls'].filter(Boolean).join(' ')}, scope);
    return <DetailsListCard title={container.title} className={['forge-details-authored-card', container.className].filter(Boolean).join(' ')} overview={container.appearance === 'related'}
        controls={additionalControls ? <div className="forge-details-controls">{authoredControls}{additionalControls}</div> : authoredControls}>
        {controls ? <WorkspacePresentationProvider value={{...presentation, sectionLabel: container.title}}>
            {children}
        </WorkspacePresentationProvider> : children}
    </DetailsListCard>;
}

function glanceChartRegion(region, parentContext) {
    if (!visibleDetailsSlot(region, parentContext)) return null;
    const context = resolveChildContext(parentContext, resolveDynamicDataSourceRef(region, parentContext));
    if (region.role === 'details-glance-chart' && region.chart) return {region, context};
    for (const child of region.containers || []) {
        const result = glanceChartRegion(child, context);
        if (result) return result;
    }
    return null;
}

function withGlanceChart(region, chartRegion, replacement) {
    if (region === chartRegion) return replacement;
    return region.containers?.length
        ? {...region, containers: region.containers.map(child => withGlanceChart(child, chartRegion, replacement))}
        : region;
}

export function indexGlanceChartRows(rows, series) {
    const firstValues = series.map(({value}) => rows.map(row => readChartDataValue(row, value))
        .find(point => isChartNumericValue(point) && Number(point) !== 0));
    return rows.map(row => ({...row, ...Object.fromEntries(series.map(({value}, index) => {
        const point = readChartDataValue(row, value);
        return [value, isChartNumericValue(point) && firstValues[index] !== undefined
            ? 100 * Number(point) / Number(firstValues[index]) : null];
    }))}));
}

function AuthoredDetailsGlance({container, ...scope}) {
    useSignals();
    const [selected, setSelected] = useState(null);
    const target = glanceChartRegion(container, scope.context);
    const chart = target?.region.chart;
    const declared = chart?.series?.values || [];
    if (!declared.length) return <AuthoredDetailsCard container={container} {...scope}/>;

    const rows = target.context?.signals?.collection?.value || [];
    const available = declared.filter(metric => hasNonZeroChartSeriesValue(rows, [metric.value]));
    const defaults = (available.length ? available : declared).slice(0, 2);
    const chosen = available.filter(metric => selected?.includes(metric.value));
    const series = chosen.length ? chosen : defaults;
    const indexed = series.length > 2;
    const collection = indexed ? indexGlanceChartRows(rows, series) : undefined;
    const chartRegion = {...target.region, collection, chart: {
        ...chart,
        yAxis: {...chart.yAxis, format: indexed ? 'number' : series[0].format},
        axes: !indexed && series[1] ? {...chart.axes, right: {...chart.axes?.right, format: series[1].format}} : {},
        series: {...chart.series, values: series.map((metric, index) => ({
            ...metric,
            axis: !indexed && index === 1 ? 'right' : 'left',
            format: indexed ? 'number' : metric.format,
        }))},
    }};
    const controls = available.length > 2 && <DetailsChartMetricPicker metricOptions={available}
        selected={series.map(metric => metric.value)} onChange={setSelected}/>;
    return <AuthoredDetailsCard container={withGlanceChart(container, target.region, chartRegion)}
        additionalControls={controls} {...scope}/>;
}

registerContainerRenderer('details.page', AuthoredDetailsPage, {nativeBoundaries: true});
registerContainerRenderer('details.overview', AuthoredDetailsOverview, {nativeBoundaries: true});
registerContainerRenderer('details.summary', AuthoredDetailsSummary, {nativeBoundaries: true});
registerContainerRenderer('details.card', AuthoredDetailsCard, {nativeBoundaries: true});
registerContainerRenderer('details.glance', AuthoredDetailsGlance, {nativeBoundaries: true});
registerContainerRenderer('details.metrics', AuthoredDetailsMetrics, {nativeBoundaries: true});
registerContainerRenderer('details.empty-state', AuthoredDetailsEmptyState, {nativeBoundaries: true});
registerContainerRenderer('details.breadcrumbs', AuthoredDetailsBreadcrumbs, {nativeBoundaries: true});
