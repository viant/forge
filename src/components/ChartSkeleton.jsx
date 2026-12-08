import React, {useId} from 'react';
import {Sector} from 'recharts';
import './soft-loading.css';
import {buildHeatmap, heatmapSvg} from './categoricalHeatmap.js';
import {useForgeTheme, usesSharedDesignSystem} from './ThemeBoundary.jsx';

const trend = 'M44 139 C68 132 80 111 105 110 S145 131 173 116 S215 80 245 82 S291 102 317 77 S363 47 382 56 S419 52 448 36';
const columnHeights = [50, 83, 70, 113, 96, 134];
const declaredSeriesCount = chart => chart.series?.values?.length || chart.yFields?.length || 1;

function marksForChart(type, chart, seriesCount, loading) {
    const stacked = chart.stacked || chart.series?.values?.some(series => series.stackId);
    switch (type) {
    case 'line':
        return <path d={trend} className="soft-skeleton-chart-stroke" />;
    case 'area':
        return <><path d={`${trend} L448 164 H44 Z`} /><path d={trend} className="soft-skeleton-chart-stroke" /></>;
    case 'bar':
    case 'combo':
    case 'composed':
        return <>{columnHeights.map((height, index) => {
            const x = 58 + index * 66;
            if (stacked) {
                const count = Math.min(seriesCount, 4);
                const weights = Array.from({length:count}, (_, segment) => 3 + ((index + segment * 2) % 4));
                const total = weights.reduce((sum, weight) => sum + weight, 0);
                const gap = 3;
                const contentHeight = height - gap * (count - 1);
                let top = 164 - height;
                return <g key={x}>
                    <rect x={x + 6} y="24" width="16" height="140" rx="5" opacity=".28" />
                    {weights.map((weight, segment) => {
                        const segmentHeight = contentHeight * weight / total;
                        const y = top;
                        top += segmentHeight + gap;
                        return <rect key={segment} x={x + 6} y={y} width="16" height={segmentHeight}
                            rx="4" opacity={1 - segment * .10} />;
                    })}
                </g>;
            }
            return <g key={x}>
                <rect x={x} y={164-height} width="27" height={height} rx="4" />
                {seriesCount > 1 && type === 'bar' && <rect x={x+30} y={164-height*.7} width="21" height={height*.7} rx="4" opacity=".62" />}
            </g>;
        })}
        {type !== 'bar' && <path d={trend} className="soft-skeleton-chart-stroke" />}</>;
    case 'horizontal_bar':
    case 'funnel_bar':
        return [310,245,175].map((width,index) => <g key={width}>
            <rect x="20" y={36+index*48} width="56" height="8" rx="3" opacity=".65" />
            <rect x="96" y={30+index*48} width={width} height={seriesCount > 1 ? 10 : 18} rx="4" />
            {seriesCount > 1 && <rect x="96" y={43+index*48} width={width*.7} height="9" rx="3" opacity=".62" />}
        </g>);
    case 'pie':
    case 'donut': {
        const donut = type === 'donut';
        const angles = donut ? [90, -108, -216, -270] : [90, -60, -168, -230, -270];
        return <>
            {angles.slice(1).map((end, index) => <Sector key={end} cx={240} cy={100}
                innerRadius={donut ? 52 : 34} outerRadius={75}
                startAngle={angles[index] - 2} endAngle={end + 2}
                cornerRadius={4} fill="currentColor" opacity={1 - index * .13} />)}
            {loading && donut && chart.center && <>
                <rect x="214" y="87" width="52" height="11" rx="4" />
                <rect x="219" y="107" width="42" height="6" rx="3" opacity=".64" />
            </>}
        </>;
    }
    case 'radial_bar':
        return [39,58,77].map((radius,index) => <g key={radius}>
            <circle cx="240" cy="100" r={radius} fill="none" stroke="currentColor" strokeWidth="13" opacity=".33" />
            <circle cx="240" cy="100" r={radius} pathLength="100" fill="none" stroke="currentColor" strokeWidth="13"
                strokeDasharray={`${76-index*15} 100`} strokeLinecap="round" transform="rotate(-90 240 100)" />
        </g>);
    case 'radar':
        return <>
            {[.35,.65,1].map(scale => <polygon key={scale} points="240,24 306,62 306,138 240,176 174,138 174,62"
                transform={`translate(240 100) scale(${scale}) translate(-240 -100)`}
                className="forge-chart-value-guide" fill="none" />)}
            <polygon points="240,37 286,74 294,131 240,154 195,126 190,71" opacity=".52" />
            <polygon points="240,37 286,74 294,131 240,154 195,126 190,71" className="soft-skeleton-chart-stroke" />
        </>;
    case 'heatmap': {
        const columns = Math.min(8, chart.heatmap?.columnCategories?.length || 7);
        const rows = Math.min(7, chart.heatmap?.rowCategories?.length || 5);
        const width = Math.min(49, Math.floor(350 / columns));
        const height = Math.min(24, Math.floor(150 / rows));
        return Array.from({length:rows}, (_, row) => <g key={row}>
            <rect x="26" y={26+row*height} width="24" height="7" rx="3" opacity=".65" />
            {Array.from({length:columns}, (_, column) => <rect key={column}
                x={64+column*width} y={18+row*height} width={width-4} height={height-4} rx="4"
                opacity={.42+((row+column*2)%4)*.18} />)}
        </g>);
    }
    case 'category-range': {
        const vertical = chart.categoryRange?.orientation === 'vertical';
        return [70,100,56,84].map((length,index) => <g key={length}>
            <rect x={vertical ? 84+index*96 : 122+index*34} y={vertical ? 151-length : 28+index*36}
                width={vertical ? 16 : length+54} height={vertical ? length : 13} rx="4" />
            <rect x={vertical ? 77+index*96 : 132+index*34} y={vertical ? 163-length : 24+index*36}
                width={vertical ? 30 : 3} height={vertical ? 3 : 21} rx="1" opacity=".58" />
        </g>);
    }
    case 'two-set-overlap':
        return <><circle cx="203" cy="100" r="64" opacity=".82" /><circle cx="277" cy="100" r="64" opacity=".60" /></>;
    case 'routing-impact':
        return <>{[36,75,124,158].map((y,index) => <g key={y}>
            <path d={`M72 ${y} C198 ${y} 260 ${166-index*38} 407 ${166-index*38}`}
                fill="none" stroke="currentColor" strokeWidth="11" opacity=".52" />
            <rect x="60" y={y-10} width="12" height="20" rx="4" />
            <rect x="407" y={156-index*38} width="12" height="20" rx="4" />
        </g>)}</>;
    case 'stage-allocation':
        return [76,160,244,328].map((x,index) => <g key={x}>
            <rect x={x} y="24" width="55" height="8" rx="3" opacity=".65" />
            {[40,76,114].map((y,row) => <rect key={y} x={x} y={y} width="55" height={30-index*2}
                rx="4" opacity={.55+row*.20} />)}
        </g>);
    case 'table':
        return [34,65,96,127,158].map(y => <g key={y}>
            <line x1="32" x2="448" y1={y+15} y2={y+15} className="forge-chart-value-guide" />
            {[42,187,328].map((x,i) => <rect key={x} x={x} y={y-7} width={94-i*18} height="9" rx="3" />)}
        </g>);
    default:
        return <path d={trend} className="soft-skeleton-chart-stroke" />;
    }
}

export function ChartSilhouette({chart = {}, type = chart.type || 'line', seriesCount = declaredSeriesCount(chart), shimmer = false}) {
    const id = useId();
    const marksId = `${id}-marks`;
    const maskId = `${marksId}-mask`;
    const shineId = `${marksId}-shine`;
    const round = ['pie', 'donut', 'radar', 'radial_bar', 'two-set-overlap'].includes(type);
    const horizontal = type === 'horizontal_bar' || type === 'funnel_bar';
    const hasGuides = ['line', 'area', 'bar', 'combo', 'composed'].includes(type);
    let viewBox = '0 0 480 200';
    if (shimmer && (type === 'pie' || type === 'donut')) viewBox = '80 0 320 200';
    // Center the horizontal marks, which extend from x=20 to x=406.
    if (!shimmer && horizontal) viewBox = '-27 0 480 200';
    return <svg viewBox={viewBox} data-chart-silhouette={type}
        preserveAspectRatio={!shimmer || round ? 'xMidYMid meet' : 'none'} aria-hidden="true" focusable="false">
        {hasGuides && [24,59,94,129,164].map(y => <line key={y} x1="36" x2="448" y1={y} y2={y}
            className="forge-chart-value-guide" />)}
        {horizontal && [96,181,266,351,436].map(x => <line key={x} x1={x} x2={x} y1="16" y2="166"
            className="forge-chart-value-guide" />)}
        <g id={shimmer ? marksId : undefined} fill="currentColor">{marksForChart(type, chart, seriesCount, shimmer)}</g>
        {shimmer && <>
            <defs>
                <mask id={maskId} className="soft-skeleton-chart-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="480" height="200">
                    <use href={`#${marksId}`} />
                </mask>
                <linearGradient id={shineId}>
                    <stop offset="0" stopColor="transparent" />
                    <stop offset=".5" className="soft-skeleton-chart-highlight" />
                    <stop offset="1" stopColor="transparent" />
                </linearGradient>
            </defs>
            <g mask={`url(#${maskId})`}>
                <rect className="soft-skeleton-chart-shimmer" width="160" height="200" fill={`url(#${shineId})`} />
            </g>
        </>}
    </svg>;
}

export default function ChartSkeleton({chart = {}, type = chart.type || 'line', height, width, seriesCount = declaredSeriesCount(chart)}) {
    const shared = usesSharedDesignSystem(useForgeTheme());
    let contentWidth;
    if (type === 'heatmap' && chart.heatmap) {
        try {
            const matrix = buildHeatmap(chart.heatmap, []);
            const layout = heatmapSvg(matrix, width || 680, {interactive:true,compact:shared && !matrix.config.cellLabels,showLegend:false});
            height = layout.height;
            contentWidth = `${layout.width}px`;
        } catch {
            // Keep showing loading while the owning renderer waits to validate incoming data.
        }
    }
    const smallMultiples = chart.layout === 'small-multiples' && type !== 'table';
    const plots = smallMultiples ? Math.min(seriesCount, 4) : 1;
    return <div className="soft-skeleton-chart" data-chart-skeleton={type}
        role="status" aria-busy="true" aria-label={type === 'table' ? 'Loading chart data' : 'Loading chart'}
        style={{
            '--forge-chart-skeleton-height': typeof height === 'number' ? `${height}px` : height,
            '--forge-chart-skeleton-width': contentWidth,
        }}>
        {Array.from({length:plots}, (_, index) => (
            <ChartSilhouette key={index} chart={chart} type={type} seriesCount={seriesCount} shimmer />
        ))}
    </div>;
}
