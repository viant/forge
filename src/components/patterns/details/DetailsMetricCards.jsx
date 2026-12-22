import React, {useId, useState} from 'react';
import {TabPanel} from '@blueprintjs/core';
import Button from '../../Button.jsx';
import Chart from '../../Chart.jsx';
import DropdownMenu from '../../DropdownMenu.jsx';
import EmptyState from '../../EmptyState.jsx';
import Typography from '../../Typography.jsx';
import {getWidget} from '../../../runtime/widgetRegistry.jsx';
import {DetailsCardTitle, DetailsSegmentedTabs} from './DetailsPagePattern.jsx';
import {DetailsMetricList} from './DetailsSummaryCard.jsx';

export function DetailsChartMetricPicker({metricOptions, selected, onChange, maxMetrics = 5}) {
    const Checkbox = getWidget('checkbox');
    return <DropdownMenu placement="bottom-end" popupKind="dialog" content={<div role="dialog" aria-label="Chart metrics"
        className="forge-details-metric-options">
        <Typography typeRole="small" role="status" className="forge-details-menu-label">{selected.length} of {maxMetrics} metrics selected</Typography>
        {metricOptions.map(({value, label}) => {
            const checked = selected.includes(value);
            return <Checkbox key={value} label={label} value={checked}
                disabled={checked ? selected.length === 1 : selected.length >= maxMetrics}
                onChange={next => onChange(next ? [...selected, value] : selected.filter(item => item !== value))}/>;
        })}
    </div>}>
        <Button variant="ghost" icon="lucide:sliders-horizontal" hideLabel aria-label="Customize chart metrics"/>
    </DropdownMenu>;
}

export function DetailsGlanceCard({getRows, metricOptions = [], initialMetrics = metricOptions.slice(0, 2).map(option => option.value), maxMetrics = 5, emptyContent, chartId}) {
    const intervalTabsId = useId();
    const [granularity, setGranularity] = useState('Daily');
    const [selected, setSelected] = useState(initialMetrics);
    const selectedSeries = metricOptions.filter(option => selected.includes(option.value));
    const series = selectedSeries.length ? selectedSeries : metricOptions.slice(0, Math.min(2, maxMetrics));
    const visibleMetrics = series.map(option => option.value);
    if (emptyContent || !series.length) return <section className="forge-details-card forge-details-glance">
        <header className="forge-details-card-heading"><DetailsCardTitle>At a glance</DetailsCardTitle></header>
        {emptyContent ?? <EmptyState icon="lucide:chart-no-axes-combined" title="No metrics available"/>}
    </section>;
    const chartRows = getRows(granularity);
    // The shared chart supports independent Y axes. Combine more than two
    // units on an indexed scale, so one metric cannot flatten the other lines.
    const indexed = series.length > 2;
    const rows = indexed ? chartRows.map(row => ({...row, ...Object.fromEntries(series.map(({value}) => [value, chartRows[0][value] ? Math.round(row[value] / chartRows[0][value] * 100) : null]))})) : chartRows;
    const axisFor = ({format}) => ({format, domain: ['dataMin', 'dataMax']});
    const plot = <Chart embedded showControls={false} showTooltipInspector={false} context={{signals: {collection: {value: rows}, control: {value: {loaded: true}}}}}
        container={{id: chartId ?? intervalTabsId, chart: {
            type: 'line', appearance: 'document', lineCurve: 'monotone', height: 200, xAxis: {dataKey: 'period'},
            axes: indexed ? {left: {label: 'Index', domain: ['dataMin', 'dataMax']}}
                : {left: axisFor(series[0]), ...(series[1] && {right: axisFor(series[1])})},
            series: {values: series.map(({value, label, format, color}, index) => ({
                value, label, format: indexed ? 'number' : format, axis: !indexed && index === 1 ? 'right' : 'left',
                color,
            }))},
        }}}/>;
    return <section className="forge-details-card forge-details-glance">
        <header className="forge-details-card-heading"><DetailsCardTitle>At a glance</DetailsCardTitle>
            <div className="forge-details-controls">
                <DetailsSegmentedTabs id={intervalTabsId} label="Chart interval" value={granularity}
                    options={['Daily', 'Hourly']} onChange={setGranularity}/>
                <DetailsChartMetricPicker metricOptions={metricOptions} selected={visibleMetrics} onChange={setSelected} maxMetrics={maxMetrics}/>
            </div>
        </header>
        {/* Keep one chart mounted so its legend selection survives interval changes. */}
        <TabPanel parentId={intervalTabsId}
            id={granularity} selectedTabId={granularity} panel={plot}/>
    </section>;
}

export function DetailsKpiCard({emptyContent, metrics, categories = ['All', 'Performance', 'Attention']}) {
    const id = useId();
    const [filter, setFilter] = useState(categories[0]);
    if (emptyContent || categories.length < 2) return <section className="forge-details-card forge-details-kpis">
        <header className="forge-details-card-heading"><DetailsCardTitle>KPIs</DetailsCardTitle></header>
        {emptyContent || <DetailsMetricList lifetimeRole="caption" metrics={metrics}/>}
    </section>;
    return <section className="forge-details-card forge-details-kpis">
        <header className="forge-details-card-heading"><DetailsCardTitle>KPIs</DetailsCardTitle>
            <DetailsSegmentedTabs id={id} label="KPI category" value={filter}
                options={categories} onChange={setFilter}/>
        </header>
        <TabPanel parentId={id} id={filter} selectedTabId={filter}
            panel={<DetailsMetricList lifetimeRole="caption" metrics={metrics.filter(metric => filter === categories[0] || metric[3] === filter)}/>}/>
    </section>;
}
