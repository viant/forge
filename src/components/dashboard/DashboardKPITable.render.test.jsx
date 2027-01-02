// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it} from 'vitest';
import {DashboardBlock} from './DashboardBlocks.jsx';

it('uses declared formats for direct KPI columns and defaults for unformatted columns', async () => {
    const container = {
        kind: 'dashboard.kpiTable',
        dashboard: {
            kpiTable: {
                columns: [
                    'records',
                    {field: 'reviewed', label: 'Reviewed'},
                    {key: 'completionRate', label: 'Completion', format: 'percent'},
                    {id: 'progress', format: 'percentFraction'},
                ],
                rows: [{records: 12, reviewed: 25, completionRate: 25, progress: 0.25}],
            },
        },
    };
    const table = document.createElement('div');
    const root = createRoot(table);
    const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    try {
        await act(async () => root.render(
            <DashboardBlock container={container} context={{locale: 'en-US', signals: {}}}/>,
        ));
        expect(Array.from(table.querySelectorAll('th'), (cell) => cell.textContent)).toEqual([
            'Records', 'Reviewed', 'Completion', 'Progress',
        ]);
        expect(Array.from(table.querySelectorAll('td'), (cell) => cell.textContent)).toEqual([
            '12', '25', '25.0%', '25.0%',
        ]);
    } finally {
        await act(async () => root.unmount());
        globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
});
