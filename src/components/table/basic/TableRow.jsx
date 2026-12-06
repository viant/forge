import React from "react";
import {TableRow as GridRow} from '../Table.jsx';
import TableCell from "./TableCell.jsx";
import {isRowSelectionDisabled} from '../rowSelection.js';

/* ------------------------------------------------------------------
 * TableRow - Renders a single row from preparedData[rowIndex]
 * ------------------------------------------------------------------ */

const TableRow = ({
                      context,
                       fillerWidth = 0,
                       fixedRowHeight,
                      rowData,
                      rowStyle,
                      rowClassName,
                      rowSelection,
                      columns,
                      columnsHandlers,
                      onRowClick,
                      enforceColumnSize,
                      onShowFullContent,
                  }) => {

    const selectionColumn = columns.find((column) => column?.multiSelect === true);
    const rowSelectionDisabled = isRowSelectionDisabled(selectionColumn?.selectionDisabledWhen, rowSelection.row, context);

    const handleRowClick = (event) => {
        if (rowSelectionDisabled) return false;
        return onRowClick({ event, ...rowSelection });
    };

    const dataSource = context?.handlers?.dataSource || {};
    const isSelected = typeof dataSource.isSelected === "function"
        ? dataSource.isSelected
        : () => false;

    const selected = !!isSelected({ ...rowSelection });

    const renderCell = (col, colIndex) => {
        const cell = rowData[colIndex];
        const cellSelection = { ...rowSelection, colIndex, col };
        return (
            <TableCell
                fixedRowHeight={fixedRowHeight}
                context={context}
                key={cell.id}
                cell={cell}
                rowStyle={rowStyle}
                rowClassName={rowClassName}
                cellSelection={cellSelection}
                isSelected={selected}
                columnHandlers={columnsHandlers[col.id]}
                onRowClick={onRowClick}
                enforceColumnSize={enforceColumnSize}
                onShowFullContent={onShowFullContent}
                rowSelectionDisabled={rowSelectionDisabled}
            />
        );
    };

    return (
        <GridRow
            columns={columns}
            renderCell={renderCell}
            onClick={handleRowClick}
            className={[selected ? "selected-row" : "row", rowClassName].filter(Boolean).join(" ")}
            style={rowStyle}
            data-selection-disabled={rowSelectionDisabled || undefined}
            trailing={fillerWidth > 0 ? <td className="forge-table-trailing-space" aria-hidden="true" onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onMouseDown={event=>event.stopPropagation()}/> : null}
        />
    );
};

export default TableRow;
