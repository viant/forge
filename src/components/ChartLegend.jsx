import React from 'react';
import './chartLegend.css';

export function chartLegendPlaceholders(chart = {}, known = []) {
    if (chart.showLegend === false || chart.layout === 'small-multiples') return [];
    const {type} = chart;
    if (type === 'heatmap') {
        if (chart.heatmap?.legend === false) return [];
        const stopCount = chart.heatmap?.colorScale?.colors?.length || 2;
        return Array.from({length:stopCount + 1}, (_, index) => ({
            key:index, label:index === stopCount ? chart.heatmap?.noData?.label || 'No data' : '00', numeric:index < stopCount,
        }));
    }
    if (type === 'category-range') {
        return (chart.categoryRange?.series || []).map((series, index) => ({key:index,label:`${series.label} (${series.kind})`}));
    }
    if (['pie','donut','radial_bar'].includes(type)) {
        const categories = known.length > 0 && type !== 'radial_bar'
            ? known : Object.keys(chart.series?.categoryColors || {}).map(label=>({key:label,label}));
        return categories.length ? categories : Array.from({length:type === 'pie' ? 4 : 3}, (_, key) => ({key}));
    }
    if (['two-set-overlap','routing-impact','stage-allocation'].includes(type)) return [];
    const series = known.length ? known : (chart.series?.values || chart.yFields || []).map((entry,index) => ({
        key:index, label:typeof entry === 'string' ? entry : entry.label || entry.name || entry.value,
    }));
    return series.length > 1 ? series : [];
}

export default function ChartLegend({entries, label = 'Chart legend', pending = false}) {
    if (!entries?.length) return null;
    return <div className="forge-chart-document-legend" role={pending ? undefined : 'group'}
        aria-label={pending ? undefined : label} aria-hidden={pending || undefined}
        data-chart-legend={pending ? 'loading' : 'ready'}>
        {entries.map(({key, label: entryLabel, color, numeric}, index) => (
            <span className="forge-chart-legend-label" key={key ?? index}>
                <span className="forge-chart-legend-marker" aria-hidden="true" style={pending ? undefined : {backgroundColor:color}} />
                {pending ? (
                    <span className="forge-chart-legend-placeholder"
                        style={entryLabel ? undefined : {inlineSize:`${7 + index % 2}ch`}}>
                        <span className="forge-chart-legend-text" data-forge-value-type={numeric ? 'number' : undefined}>{entryLabel}</span>
                    </span>
                ) : <span className="forge-chart-legend-text" data-forge-value-type={numeric ? 'number' : undefined}>{entryLabel}</span>}
            </span>
        ))}
    </div>;
}
