import React, {useLayoutEffect, useRef, useState} from 'react';
import ScrollArea from './ScrollArea.jsx';
import {comparisonBarLayout, sharedChartDomain} from './chartAppearance.js';
import {readChartDataValue} from './chartData.js';
import {resolveCategoryColor} from './chartTheme.js';

export default function ComparisonBars({rows, series, categoryKey, colors, categoryFormatter, formatter, colorForValue, onSelect, onInspect, viewportRows, fillAvailableHeight, label}) {
    const listRef = useRef(null);
    const [viewportHeight, setViewportHeight] = useState(undefined);
    const scrollable = Number.isSafeInteger(viewportRows) && viewportRows > 0 && rows.length > viewportRows;
    const domain = sharedChartDomain(rows, [series]);

    useLayoutEffect(() => {
        if (!scrollable) return;
        const list = listRef.current;
        const visibleRows = Array.from(list.children).slice(0, viewportRows);
        const first = visibleRows[0];
        const last = visibleRows.at(-1);
        const measure = () => {
            const height = Math.ceil(last.getBoundingClientRect().bottom - first.getBoundingClientRect().top);
            if (height > 0) setViewportHeight(height);
        };

        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(list);
        visibleRows.forEach(row => observer.observe(row));
        return () => observer.disconnect();
    }, [rows, scrollable, viewportRows]);

    const comparisons = <ul ref={listRef} className="forge-chart-comparisons">
        {rows.map((row, index) => {
            const category = readChartDataValue(row, categoryKey);
            const identity = String(category ?? '');
            const label = categoryFormatter ? categoryFormatter(category) : identity;
            const value = readChartDataValue(row, series.value);
            const bar = comparisonBarLayout(value, domain);
            const content = <>
                <span className="forge-chart-comparison-label">{label}</span>
                <span className="forge-chart-comparison-track" aria-hidden="true">
                    {bar && <span style={{left: `${bar.left}%`, width: `${bar.width}%`, background: resolveCategoryColor(colors, identity, colorForValue?.(value) || series.color)}}/>}
                </span>
                <span className="forge-chart-comparison-value">{bar ? formatter(value) : 'Unavailable'}</span>
            </>;
            return <li key={`${identity}-${index}`}>
                {onSelect||onInspect ? <button type="button" onMouseEnter={()=>onInspect?.(row)} onFocus={()=>onInspect?.(row)} onClick={() => {onInspect?.(row);onSelect?.(row);}}>{content}</button> : <div>{content}</div>}
            </li>;
        })}
    </ul>;

    if (!scrollable) return comparisons;
    const measuredSize = viewportHeight == null ? "auto" : `${viewportHeight}px`;
    const blockSize = fillAvailableHeight
        ? `var(--forge-comparison-viewport-size, ${measuredSize})`
        : viewportHeight;
    return (
        <div className="forge-chart-comparison-window">
            <ScrollArea className="forge-chart-comparison-viewport" role="region" tabIndex={0}
                aria-label={`${label || 'Chart rows'}, ${rows.length} rows`} style={{blockSize}}>
                {comparisons}
            </ScrollArea>
        </div>
    );
}
