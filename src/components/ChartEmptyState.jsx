import React from 'react';
import {NonIdealState} from '@blueprintjs/core';
import Icon from './Icon.jsx';
import Typography from './Typography.jsx';
import {ChartSilhouette} from './ChartSkeleton.jsx';
import './chartEmptyState.css';

export default function ChartEmptyState({
    chart,
    description = 'No values are available for the current selection.',
    minHeight,
    className = '',
    children,
}) {
    return <div className={`forge-chart-empty ${className}`.trim()} style={{minHeight}}>
        {chart ? <div className="forge-chart-empty-plot" role="status">
            <ChartSilhouette chart={chart} />
            <Typography as="p" typeRole="body">{description}</Typography>
        </div> : <div role="status">
            <NonIdealState
                className="forge-empty-state"
                icon={<Icon name="lucide:chart-no-axes-combined" />}
                title="No chart data"
                description={description}
            />
        </div>}
        {children}
    </div>;
}
