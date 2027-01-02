import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import TableCell from './TableCell.jsx';
import {ResponsiveCardRows} from '../../primitives/ResponsiveDataGrid.jsx';

function renderStatus(row, col, text) {
    const context = {identity: {windowId: 'status-test', dataSourceRef: 'records'}, handlers: {dataSource: {}}};
    return [
        renderToStaticMarkup(<table><tbody><tr><TableCell context={context} cell={{value: row.state, displayedText: text}} cellSelection={{row, col}}/></tr></tbody></table>),
        renderToStaticMarkup(<ResponsiveCardRows rows={[row]} columns={[col]} context={context}/>),
    ];
}

const column = {id: 'state', name: 'System Status'};
const badge = {field: 'state', valueMap: {APPLIED: 'Applied'}, toneMap: {APPLIED: 'positive'}, replaceValue: true};
for (const appearance of [undefined, 'status']) {
    for (const cell of renderStatus({id: 1, state: 'APPLIED'}, {...column, badge: {...badge, appearance}}, 'APPLIED')) {
        assert.match(cell, /class="forge-status-chip forge-table-status-chip"/);
        assert.match(cell, /data-forge-status="success"/);
        assert.match(cell, />Applied<\/span>/);
        assert.doesNotMatch(cell, /forge-table-cell-badge/);
    }
}
for (const cell of renderStatus({id: 1, state: 'Active', warning: 'Needs inspection'}, {
    ...column,
    badge: {field: 'state', toneMap: {Active: 'info'}, replaceValue: true},
    badges: [{field: 'warning', icon: 'warning-sign', hideLabel: true, tone: 'danger'}],
}, 'Active')) {
    assert.match(cell, /data-forge-status="info"/);
    assert.match(cell, />Active<\/span>/);
    assert.match(cell, /aria-label="Needs inspection"/);
}
for (const cell of renderStatus({id: 1, state: 'OTHER'}, {...column, badge}, 'OTHER')) {
    assert.match(cell, /data-forge-status="neutral"/);
    assert.match(cell, />OTHER<\/span>/);
}
const textColumn = {...column, statusPresentation: 'text', badge: {...badge, appearance: 'status'}};
for (const cell of renderStatus({id: 1, state: 'OTHER'}, textColumn, 'OTHER')) {
    assert.doesNotMatch(cell, /forge-status-chip/);
    assert.match(cell, />OTHER</);
}
for (const cell of renderStatus({id: 1, state: 'APPLIED'}, textColumn, 'APPLIED')) {
    assert.match(cell, /data-forge-status="success"/);
    assert.match(cell, />Applied<\/span>/);
}
for (const cell of renderStatus({id: 1}, {...column, badge}, '—')) {
    assert.doesNotMatch(cell, /forge-status-chip/);
    assert.match(cell, /—/);
}
for (const cell of renderStatus({id: 1, state: 'APPLIED'}, {id: 'state', name: 'Result', badge}, 'APPLIED')) {
    assert.match(cell, /forge-table-cell-badge/);
    assert.doesNotMatch(cell, /forge-status-chip/);
}
console.log('Basic tables and responsive cards use the shared chip for status values.');
