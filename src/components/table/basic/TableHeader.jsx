import {TableHead} from '../Table.jsx';
import UnifiedIcon from '../../Icon.jsx';
import {iconColumnAlignment} from './buttonIcon.js';
import {isRowSelectionDisabled} from '../rowSelection.js';
import React from "react";
import {Tooltip, Position} from '@blueprintjs/core';
import {useForgeTheme, usesSharedDesignSystem} from '../../ThemeBoundary.jsx';

const identity = row => row;

const TableHeader = ({ context, filteredRows, columnHandlers,
                       fillerWidth = 0, columns, sortConfig, onColumnReorder, columnReorderRegions = {} }) => {
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    const dragging = React.useRef(null);
    const [dropTarget, setDropTarget] = React.useState(null);
    const reorderable = column => sharedDesignSystem && !!onColumnReorder && !column.multiSelect && !!(column.displayName || column.name);
    const region = column => columnReorderRegions[column.id] ?? String(column.sticky || '').toLowerCase();
    const sameRegion = (left, right) => region(left) === region(right);
    const finishDrag = () => {dragging.current = null; setDropTarget(null);};
    const { onSort, sortColumnId, sortDirection, disabled = false } = sortConfig;
    const handlers = context?.handlers || {};
    const dataSourceConfig = context?.dataSource || {};
    const dataSourceHandlers = handlers.dataSource || {};
    const setAllSelection = typeof dataSourceHandlers.setAllSelection === "function"
        ? dataSourceHandlers.setAllSelection
        : () => {};
    const resetSelection = typeof dataSourceHandlers.resetSelection === "function"
        ? dataSourceHandlers.resetSelection
        : () => {};
    const getSelection = typeof dataSourceHandlers.getSelection === "function"
        ? dataSourceHandlers.getSelection
        : () => ({ selected: null, selection: [] });
    const peekCollection = typeof dataSourceHandlers.peekCollection === "function"
        ? dataSourceHandlers.peekCollection
        : () => [];
    const selectionMode = dataSourceConfig.selectionMode || "single";

    const selection = getSelection();
    const collection = filteredRows ?? peekCollection() ?? [];
    const selectionColumn = selectionMode === 'multi' && columns.find(col => col?.multiSelect === true);
    const guard = selectionColumn?.selectionDisabledWhen;
    // A client-side search may narrow the server result. Keep that selection local.
    const selectMatches = selectionColumn && filteredRows == null && columnHandlers?.[selectionColumn.id]?.onSelectAll;
    const retained = dataSourceConfig.selectionRetention === 'pages' || dataSourceConfig.selectionRetention === 'filters'
        || dataSourceConfig.selectionPreserveAcrossPages === true;
    const scoped = selectionMode === 'multi' && (guard || filteredRows != null);
    const selectable = items => guard ? items.filter(row => !isRowSelectionDisabled(guard, row, context)) : items;
    const selectedItems = selection.selection || [];
    const eligible = selectable(collection);
    const total = selectMatches ? Number(dataSourceHandlers.getCollectionInfo?.()?.totalCount) : undefined;
    const control = selectMatches && context.signals?.control?.value;
    const selectAllDisabled = selectMatches
        ? !!(disabled || control?.loading || control?.inactive || control?.stale || control?.error
            || !eligible.length || eligible.length !== collection.length || !Number.isSafeInteger(total) || total < collection.length)
        : scoped && (!eligible.length || typeof dataSourceHandlers.setSelected !== 'function');

    // Equal counts can describe entirely different pages. Index a retained selection
    // only when it could cover the visible keys, and reuse it across page renders.
    const keyed = !!(scoped || selectMatches || (selectionColumn && retained));
    const key = dataSourceHandlers.getUniqueKeyValue || identity;
    const checkKeys = keyed && eligible.length > 0 && selectedItems.length >= eligible.length
        && (!selectMatches || selectedItems.length === total);
    const selectedKeys = React.useMemo(() => checkKeys ? new Set(selectedItems.map(key)) : null, [checkKeys, selectedItems, key]);
    const selectedAll = keyed
        ? !!selectedKeys && (!selectMatches || selectedKeys.size === total) && eligible.every(row => selectedKeys.has(key(row)))
        : selectionMode === 'multi' && selectedItems.length > 0 && selectedItems.length === collection.length;

    const handleSort = (col) => {
        if (col.sortable && !disabled) {
            onSort(col.id);
        }
    };

    const handleHeaderCheckboxClick = (event) => {
        const checked = event.target.checked;
        if (checked && selectMatches) {
            const rows = peekCollection() ?? [];
            if (!selectAllDisabled && rows.length && selectable(rows).length === rows.length) {
                return selectMatches.execute({event, context, column: selectionColumn});
            }
        } else if (checked && scoped) {
            // Recheck row eligibility within the same matches used to render the table.
            dataSourceHandlers.setSelected({selection: selectable(filteredRows ?? peekCollection() ?? [])});
        } else if (checked) {
            setAllSelection();
        } else {
            resetSelection();
        }
    };

    const renderHeaderContent = (col) => {
        const { multiSelect, displayName, name } = col;
        const iconAlign = iconColumnAlignment(col);

        // Create the header content with checkbox if needed
        const content = (
            <>
                {multiSelect && selectionMode === "multi" ? (
                    <input
                        type="checkbox"
                        aria-label="Select all rows"
                        checked={selectedAll}
                        disabled={selectAllDisabled}
                        onChange={handleHeaderCheckboxClick}
                    />
                ) : null}
                {(!multiSelect || !sharedDesignSystem) && <span className="forge-table-header-label">{sharedDesignSystem && !multiSelect && !(displayName || name) && col.icon ? <UnifiedIcon name={col.icon} aria-hidden="true"/> : displayName || name}</span>}
                {col.sortable && (!sharedDesignSystem || sortColumnId === col.id) && (
                    <UnifiedIcon
                        className="forge-table-sort-indicator"
                        name={
                            sortColumnId === col.id
                                ? sortDirection === "asc"
                                    ? "chevron-up"
                                    : "chevron-down"
                                : "double-caret-vertical"
                        }

                        style={{ marginLeft: 4 }}
                    />
                )}
            </>
        );

        // If tooltip is provided, wrap the content in a Tooltip component
        if (col.tooltip && !sharedDesignSystem) {
            return (
                <Tooltip content={col.tooltip} position={Position.TOP}>
                    <span className="forge-table-header-content">{content}</span>
                </Tooltip>
            );
        }

        return <span className="forge-table-header-content" style={iconAlign ? {justifyContent: iconAlign === 'right' ? 'flex-end' : iconAlign === 'left' ? 'flex-start' : 'center'} : undefined} tabIndex={sharedDesignSystem && multiSelect ? -1 : reorderable(col) && !col.sortable && !disabled ? 0 : undefined}>{content}</span>;
    };

    return (
        <TableHead columns={columns}
            trailing={fillerWidth > 0 ? <th className="forge-table-trailing-space" aria-hidden="true" style={{width:fillerWidth}}/> : null}
            renderCell={col => {
                const { id, sortable, minWidth, align } = col;
//                console.log('col =>',col)
                const style = {
                    cursor: sortable && !disabled ? "pointer" : "default",
                    textAlign: iconColumnAlignment(col) || align || "left",
                    ...(minWidth && { width: minWidth }),
                    ...(String(col?.sticky || '').toLowerCase() === 'left' ? {left: col.stickyOffset || 0} : {}),
                };
                const hint = [col.multiSelect ? 'Select all rows' : col.displayName || col.name, col.tooltip].filter(Boolean).join(' — ') || undefined;
                const control = sortable ? <button type="button" disabled={disabled} className="forge-table-header-sort" aria-label={`Sort by ${col.displayName || col.name || (sharedDesignSystem && col.tooltip) || col.id}`} onClick={() => handleSort(col)}>{renderHeaderContent(col)}</button> : renderHeaderContent(col);
                return (
                    <th key={id} data-column-id={id} data-forge-cell-kind={col.multiSelect ? 'selection' : col.type} className={`${String(col?.sticky || '').toLowerCase() === 'left' ? 'is-sticky-left' : ''}${col?.stickyEdge ? ' is-sticky-edge' : ''}${dropTarget === id ? ' is-column-drop-target' : ''}`} style={style} title={sharedDesignSystem ? undefined : hint} aria-sort={sortable ? sortColumnId === id ? sortDirection === 'asc' ? 'ascending' : 'descending' : 'none' : undefined}
                        aria-keyshortcuts={reorderable(col) && !disabled ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                        draggable={sharedDesignSystem && onColumnReorder ? reorderable(col) && !disabled : undefined}
                        onDragStart={event => {if (!reorderable(col) || disabled) return; dragging.current = col; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(id));}}
                        onDragOver={event => {if (!dragging.current || !reorderable(col) || !sameRegion(dragging.current, col)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropTarget(id);}}
                        onDrop={event => {if (!dragging.current || !reorderable(col) || !sameRegion(dragging.current, col)) return; event.preventDefault(); if (dragging.current.id !== id) onColumnReorder(dragging.current.id, id); finishDrag();}}
                        onDragEnd={finishDrag}
                        onKeyDown={event => {if (!event.altKey || !['ArrowLeft','ArrowRight'].includes(event.key) || !reorderable(col) || disabled) return; event.preventDefault(); const group = columns.filter(entry => reorderable(entry) && sameRegion(entry, col)); const index = group.findIndex(entry => entry.id === id); const next = group[index + (event.key === 'ArrowLeft' ? -1 : 1)]; if (next) onColumnReorder(id, next.id);}}>
                        {control}
                    </th>
                );
            }}
        />
    );
};

export default TableHeader;
