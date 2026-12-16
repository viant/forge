import React from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {isTableNumericColumn} from './tableNumericFormat.js';

// Table cells own column alignment and horizontal scrolling; no parallel grid
// or scroll-position listener is needed for producer-supplied summary values.
export default function TableSummary({columns, rows, info, label, renderCell, fillerWidth = 0, ready}) {
    useSignals();
    const values = columns.map(column => ready ? renderCell({column, rows, info}) : null);
    const firstValue = values.findIndex(value => value != null && value !== false);
    const frozen = columns.findIndex(column => String(column.sticky || '').toLowerCase() !== 'left');
    const frozenCount = frozen < 0 ? columns.length : frozen;
    const labelSpan = firstValue < 0 ? Math.max(1, frozenCount || columns.length) : firstValue;
    const stickyLabel = labelSpan > 0 && labelSpan <= frozenCount;
    const status = <span role="status" aria-live="polite">{label}</span>;
    return <tfoot className="forge-table-summary"><tr>
        {labelSpan > 0 && <td colSpan={labelSpan} className={stickyLabel ? 'is-sticky-left' : undefined}
            style={stickyLabel ? {left: 0} : undefined}>{status}</td>}
        {columns.slice(labelSpan).map((column, index) => <td key={column.id} data-summary-column={column.id}
            data-forge-value-type={isTableNumericColumn(column) ? 'number' : undefined} data-type={column.type}
            data-align={column.align || 'left'} style={{textAlign: column.align || 'left'}}>
            {labelSpan === 0 && index === 0 && status}
            {values[index + labelSpan]}
        </td>)}
        {fillerWidth > 0 ? <td aria-hidden="true"/> : null}
    </tr></tfoot>;
}
