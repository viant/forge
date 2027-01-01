import React from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {isTableNumericColumn} from './tableNumericFormat.js';

// Table cells own column alignment and horizontal scrolling; no parallel grid
// or scroll-position listener is needed for producer-supplied summary values.
export default function TableSummary({columns, rows, info, label, renderCell, fillerWidth = 0, ready}) {
    useSignals();
    const values = columns.map(column => ready ? renderCell({column, rows, info}) : null);
    // Leading utility columns can scroll before the first frozen track.
    const firstFrozen = columns.findIndex(column => column.stickyOffset != null);
    const labelStart = Math.max(firstFrozen, 0);
    const nextTrack = columns.findIndex((column, index) => index >= labelStart && (
        (firstFrozen >= 0 && column.stickyOffset == null) || (values[index] != null && values[index] !== false)
    ));
    const labelEnd = nextTrack === -1 ? columns.length : nextTrack;
    // A stretched table cell can extend under the next pinned column.
    const nextOffset = columns[Math.max(labelStart + 1, labelEnd)]?.stickyOffset;
    const labelWidth = nextOffset != null ? nextOffset - columns[labelStart].stickyOffset : null;
    const status = <span role="status" aria-live="polite"
        style={labelWidth > 0 ? {maxInlineSize: labelWidth} : undefined}>{label}</span>;
    return <tfoot className="forge-table-summary"><tr>
        {!columns.length && <td>{status}</td>}
        {columns.map((column, index) => {
            if (index > labelStart && index < labelEnd) return null;
            const containsLabel = index === labelStart;
            const span = containsLabel ? labelEnd - labelStart : 0;
            const edgeColumn = span > 0 ? columns[labelEnd - 1] : column;
            const sticky = column.stickyOffset != null;
            const className = sticky ? `is-sticky-left${edgeColumn.stickyEdge ? ' is-sticky-edge' : ''}` : undefined;
            const position = sticky ? {left: column.stickyOffset} : undefined;
            if (span > 0) return <td key={column.id} colSpan={span} className={className} style={position}>{status}</td>;
            const align = column.align || 'left';
            return <td key={column.id} className={className} data-summary-column={column.id}
                data-forge-value-type={isTableNumericColumn(column) ? 'number' : undefined} data-type={column.type}
                data-align={align} style={{...position, textAlign: align}}>
                {containsLabel && status}
                {values[index]}
            </td>;
        })}
        {fillerWidth > 0 ? <td aria-hidden="true"/> : null}
    </tr></tfoot>;
}
