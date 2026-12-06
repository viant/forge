import {buildTableHierarchy,hierarchyRows,tableHeaderGroups,qualifiedTableColumnLabel,interactiveTableColumns} from '../../reporting/reportTableAnalytics.js';
import Button from '../Button.jsx';
import EmptyState from '../EmptyState.jsx';
import SoftSkeleton from '../SoftSkeleton.jsx';
import TableBackfill from '../table/basic/TableBackfill.jsx';
import {downloadTableExport} from '../table/basic/tableExport.js';
import React, { useEffect, useMemo, useState } from "react";
import { useSignalEffect } from "@preact/signals-react";
import { Icon } from "@blueprintjs/core";

import { useDataSourceState } from "../../hooks/useDataSourceState.js";
import { resolveKey } from "../../utils/selector.js";
import {formatDataSourceError} from '../../utils/dataSourceError.js';
import { resolveTableLink } from "../../utils/tableLink.js";
import { getDashboardFilterSignal, getDashboardSelectionSignal } from "../../core/store/signals.js";
import { matchingRules, mergeClassNames, mergeStyles, normalizeRuleList } from "../table/formattingRules.js";
import { applyDashboardFiltersToCollection, applyDashboardSelectionToCollection, publishDashboardSelection } from "./dashboardUtils.js";
import {
    resolveDashboardRowActionIdentity,
    resolveDashboardRowActionKey,
    resolveDashboardRowActionPresentation,
    resolveDashboardRowActionVisibleLabel,
} from "./dashboardRowActionPresentation.js";
import { resolveDashboardTableColumnValue } from "./dashboardTableValue.js";
import { buildTableRuntimeColumns } from "./tableCellVisuals.js";
import { withFrozenIdentifierColumn } from "./tableFrozenIdentifier.js";
import { renderDashboardTableCell as renderLegacyDashboardTableCell, titleizeDashboardKey } from "./dashboardVisualUtils.jsx";
import { clampPresentationText, normalizePresentationClampConfig, normalizePresentationText } from "../../utils/presentationText.js";
import "./documentTable.css";
import Table, {TableHead, TableRow, TableRowLabel} from "../table/Table.jsx";
import {documentTableLayout} from "./documentTable.js";
import { buildDashboardTableLayout, resolveDashboardTableColumnMinWidth } from "./dashboardTableLayout.js";
import Typography from '../Typography.jsx';
import {isTableNumericColumn} from "../table/basic/tableNumericFormat.js";
import {isTableStatusColumn} from '../table/basic/tableCellBadge.js';
import ForgeIcon from '../Icon.jsx';
import { compareDashboardTableValues } from "./dashboardTableSort.js";

const DEFAULT_SUBTITLE_STYLE = {
    fontSize: 'var(--forge-dashboard-table-small-size, 12px)',
    lineHeight: 'var(--forge-dashboard-table-small-line-height, normal)',
    color: 'var(--forge-dashboard-table-muted-text, #5f6b7c)',
    margin: 0,
};

const documentCellValueType = (column, value) => (
    !['date', 'dateTime', 'wallClockDate', 'wallClockHour'].includes(column.format)
    && (column.kind === 'measure' || isTableNumericColumn(column, value)) ? 'number' : undefined
);

const categoricalRowClassField = (key = "") => /(?:status|type|category|scope)$/i.test(String(key).trim());
const rowClassToken = (value = "") => String(value)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const categoricalRowClassNames = (row = {}, columns = []) => (Array.isArray(columns) ? columns : [])
    .filter((column) => categoricalRowClassField(column?.key))
    .map((column) => {
        const field = rowClassToken(column.key);
        const value = rowClassToken(resolveKey(row, column.key) || "unknown");
        return field && value ? `forge-table-row--${field}--${value}` : "";
    })
    .filter(Boolean);

function useSignalSnapshot(signalValue, fallbackValue) {
    const [value, setValue] = useState(() => signalValue?.peek?.() ?? signalValue?.value ?? fallbackValue);

    useSignalEffect(() => {
        setValue(signalValue?.value ?? fallbackValue);
    });

    return value;
}

export default function DashboardTableContent({
    container,
    context,
    locale = 'en-US',
    formatValue = null,
    renderCellContent = null,
    subtitleStyle = DEFAULT_SUBTITLE_STYLE,
    onPresentationStateChange = null,
    initialPresentationState = null,
    remoteSort = false,
    onSortChange = null,
    canSortColumn = null,
}) {
    const renderDashboardTableCell = (cell, row, column, cellLocale, cellContext) =>
        renderLegacyDashboardTableCell(cell, row, column, cellLocale, cellContext, formatValue);
    const {collection, loading, error, selection} = useDataSourceState(context);
    const summaryRow = !loading && !error ? container.dashboard?.table?.summaryRow : null;
    const summaryLabel = container.dashboard?.table?.summaryLabel;
    const hierarchy=container.dashboard?.table?.hierarchy || container.hierarchy;
    const columnGroups=container.dashboard?.table?.columnGroups || container.columnGroups || [];
    const [expandedKeys,setExpandedKeys]=useState(()=>new Set(initialPresentationState?.expandedKeys || hierarchy?.defaultExpandedKeys || []));
    const hierarchyResult=useMemo(()=>{
        if(!hierarchy)return {};
        try{return {model:buildTableHierarchy(collection || [],container.dashboard?.table?.analyticsMaterialized ? {...hierarchy,totals:{mode:'producer'}} : hierarchy)};}catch(error){return {error:error.message};}
    },[collection,hierarchy,container.dashboard?.table?.analyticsMaterialized]);
    const hierarchyModel=hierarchyResult.model;
    const dashboardFilterSignal = context?.dashboardKey ? getDashboardFilterSignal(context.dashboardKey) : null;
    const dashboardSelectionSignal = context?.dashboardKey ? getDashboardSelectionSignal(context.dashboardKey) : null;
    const dashboardFilters = useSignalSnapshot(dashboardFilterSignal, {});
    const dashboardSelection = useSignalSnapshot(dashboardSelectionSignal, {});
    const limit = container.dashboard?.table?.limit || container.limit || Number.MAX_SAFE_INTEGER;
    const [quickFilter, setQuickFilter] = useState(() => initialPresentationState?.filter || "");
    const quickFilterEnabled = container.dashboard?.table?.quickFilter === true || container.quickFilter === true;
    const density = container.dashboard?.table?.density || container.density || "comfortable";
    const rowActions = container.dashboard?.table?.rowActions || container.rowActions || [];
    const rowActionDisplayMode = container.dashboard?.table?.rowActionDisplay || container.rowActionDisplay || "compact";
    const mobileCards = !hierarchy && container?.mobileCards?.enabled === true && rowActions.length === 0
        ? container.mobileCards
        : null;
    const mobileFieldKeys = Array.isArray(mobileCards?.fields) ? mobileCards.fields : [];
    const multiSelect = String(context?.dataSource?.selectionMode || container.selectionMode || '').trim().toLowerCase() === 'multi';
    const selectedRows = multiSelect && Array.isArray(selection?.selection) ? selection.selection : [];
    const uniqueFields = (Array.isArray(context?.dataSource?.uniqueKey) ? context.dataSource.uniqueKey : [])
        .map((entry) => String(entry?.field || entry || '').trim())
        .filter(Boolean);
    const rowIdentity = (row) => hierarchy ? row[hierarchy.keyField] : uniqueFields.length > 0
        ? uniqueFields.map((field) => JSON.stringify(resolveKey(row, field) ?? null)).join('|')
        : row;
    const selectedIdentities = new Set(selectedRows.map(rowIdentity));
    const rowSelected = (row) => selectedIdentities.has(rowIdentity(row));
    const selectionHandlers = context?.handlers?.dataSource || {};
    const formattingRules = useMemo(
        () => normalizeRuleList(container.dashboard?.table?.formattingRules || container.dashboard?.table?.formatting || container.formattingRules || []),
        [container.dashboard?.table?.formattingRules, container.dashboard?.table?.formatting, container.formattingRules]
    );

    const documentTable = container.tablePresentation?.variant === 'document';
    if (container.tablePresentation?.variant && !documentTable) throw new Error(`Unsupported table variant: ${container.tablePresentation.variant}`);
    const declaredColumns=container.dashboard?.table?.columns || container.columns || [];
    const rawColumns=useMemo(()=>interactiveTableColumns(declaredColumns,hierarchy),[declaredColumns,hierarchy]);
    const normalizedColumns = useMemo(() => rawColumns.map((col) => {
        if (typeof col === 'string') col = {key: col};
        const key = String(col?.key || col?.field || col?.id || '').trim();
        const label = col?.label || titleizeDashboardKey(key);
        const statusPresentation = col?.statusPresentation ??
            (documentTable && !isTableStatusColumn({...col, label}) ? 'text' : undefined);
        return {
            key,
            sourceKey: String(col?.sourceKey || key).trim() || key,
            displayKey: String(col?.displayKey || '').trim(),
            displayValueMap: col?.displayValueMap && typeof col.displayValueMap === 'object' && !Array.isArray(col.displayValueMap)
                ? col.displayValueMap
                : undefined,
            displayIconMap: col?.displayIconMap && typeof col.displayIconMap === 'object' && !Array.isArray(col.displayIconMap)
                ? col.displayIconMap
                : undefined,
            label,
            format: col?.format,
            align: col?.align,
            type: col?.type,
            kind: col?.kind,
            link: col?.link,
            cellVisual: col?.cellVisual,
            frozen: col?.frozen === true,
            width: col?.width,
            minWidth: col?.minWidth,
            flex: col?.flex,
            exportable: col?.exportable,
            statusPresentation,
            labelClamp: normalizePresentationClampConfig(col?.labelClamp || container.dashboard?.table?.labelClamp || container.labelClamp),
        };
    }).filter((col) => !!col.key), [rawColumns, documentTable]);

    const filteredCollection = useMemo(() => {
        const afterFilters = applyDashboardFiltersToCollection(collection || [], container.filterBindings, dashboardFilters);
        return applyDashboardSelectionToCollection(afterFilters, container.selectionBindings, dashboardSelection);
    }, [collection, container.filterBindings, container.selectionBindings, dashboardFilters, dashboardSelection]);

    const quickFilteredCollection = useMemo(() => {
        const query = quickFilter.trim().toLowerCase();
        if (!query) return filteredCollection;
        return filteredCollection.filter((row) => normalizedColumns.some((col) => {
            const value = resolveDashboardTableColumnValue(row, col, { preferDisplay: true });
            const link = resolveTableLink({row, column: col, value});
            const candidate = link ? link.text : value;
            return String(candidate ?? '').toLowerCase().includes(query);
        }));
    }, [filteredCollection, normalizedColumns, quickFilter]);
    const runtimeColumns = useMemo(
        () => buildTableRuntimeColumns(normalizedColumns, quickFilteredCollection),
        [normalizedColumns, quickFilteredCollection],
    );
    const displayColumns = useMemo(() => documentTable || hierarchy || columnGroups.length>0 || container.dashboard?.table?.pivot || container.pivot ? runtimeColumns.map(column => ({...column, frozen: false})) : withFrozenIdentifierColumn(runtimeColumns), [runtimeColumns, documentTable, hierarchy, columnGroups, container.dashboard?.table?.pivot, container.pivot]);
    // Read-only records keep the same data/formatting path. Interactive tables retain their actions and selection.
    const recordTitleColumn = documentTable && !hierarchy && !multiSelect && rowActions.length === 0
        ? displayColumns.find(column => column.key === container.tablePresentation?.recordTitleField) : null;
    const mobileTitleColumn = mobileCards
        ? displayColumns.find((column) => column.key === mobileCards.titleField)
        : null;
    const mobileMetaColumn = mobileCards?.metaField
        ? displayColumns.find((column) => column.key === mobileCards.metaField)
        : null;
    const mobileCardColumns = mobileCards
        ? mobileFieldKeys.map((key) => displayColumns.find((column) => column.key === key)).filter(Boolean)
        : [];
    const tableLayout = useMemo(() => {
        const options = {multiSelect, hasRowActions: rowActions.length > 0, rows: filteredCollection};
        const contentLayout = documentTableLayout(displayColumns, options);
        return documentTable || contentLayout.intrinsic ? contentLayout : buildDashboardTableLayout(displayColumns, options);
    }, [displayColumns, multiSelect, rowActions.length, documentTable, filteredCollection]);

    const [sortError, setSortError] = useState('');
    const [exportError, setExportError] = useState('');
    const [sortKey, setSortKey] = useState(() => initialPresentationState?.sort?.key || null);
    const [sortDir, setSortDir] = useState(() => initialPresentationState?.sort?.direction === 'desc' ? 'desc' : 'asc');
    const [page, setPage] = useState(1);
    const pagingEnabled = context?.dataSource?.paging?.enabled === true || container?.paging?.enabled === true;
    const pageSize = Math.max(1, Number(container?.paging?.size || context?.dataSource?.paging?.size || 20));

    const compareRows=(a,b)=>{
        const column=runtimeColumns.find(col=>col.key===sortKey);
        const value=row=>{const raw=resolveDashboardTableColumnValue(row,column,{preferDisplay:true});return resolveTableLink({row,column,value:raw})?.text ?? raw;};
        return compareDashboardTableValues(value(a),value(b),column,sortDir);
    };
    const matchedKeys=hierarchyModel && (container.dashboard?.table?.forceHierarchyExpansion || quickFilter.trim() || quickFilteredCollection.length!==(collection||[]).length)
        ? new Set(quickFilteredCollection.map(row=>row[hierarchy.keyField])) : null;
    const legacySortedRows=useMemo(()=>(sortKey && !remoteSort?[...quickFilteredCollection].sort(compareRows):quickFilteredCollection).slice(0,limit),[quickFilteredCollection,sortKey,sortDir,runtimeColumns,limit,remoteSort]);
    const allSortedRows = hierarchyModel
        ? hierarchyRows(hierarchyModel,{matchedKeys,compare:sortKey && !remoteSort?compareRows:null}).nodes.map(node=>node.row)
        : legacySortedRows;
    const hierarchicalView=hierarchyModel ? hierarchyRows(hierarchyModel,{matchedKeys,compare:sortKey && !remoteSort?compareRows:null,expandedKeys,page,pageSize:pagingEnabled?pageSize:Infinity,rootLimit:container.dashboard?.table?.hierarchyRootLimit ?? container.hierarchyRootLimit ?? Infinity}) : null;
    const pageCount=hierarchicalView?.pageCount ?? (pagingEnabled?Math.max(1,Math.ceil(allSortedRows.length/pageSize)):1);
    const currentPage=Math.min(page,pageCount);
    const sortLabel=sortKey?(displayColumns.find(column=>column.key===sortKey)?.label||sortKey):'';
    const sortedRows=remoteSort && (loading || error) ? [] : hierarchicalView ? hierarchicalView.nodes.map(node=>node.row) : pagingEnabled ? allSortedRows.slice((currentPage-1)*pageSize,currentPage*pageSize) : allSortedRows;
    useEffect(() => { setPage(1); }, [quickFilter, sortKey, sortDir, pageSize, pagingEnabled, container?.paging?.resetKey]);
    useEffect(() => {
        onPresentationStateChange?.({
            rowCount: allSortedRows.length,
            ...(hierarchy?{expandedKeys:Array.from(expandedKeys),rootCount:hierarchicalView?.rootCount,visibleRootCount:hierarchicalView?.visibleRootCount,visibleRowCount:sortedRows.length}:{}),
            filter: quickFilter.trim(),
            sort: sortKey ? {
                key: sortKey,
                label: sortLabel,
                direction: sortDir,
            } : null,
        });
    }, [allSortedRows.length, onPresentationStateChange, quickFilter, sortDir, sortKey, sortLabel, expandedKeys, hierarchy, hierarchicalView?.rootCount, hierarchicalView?.visibleRootCount, sortedRows.length]);
    const allSelected = multiSelect && sortedRows.length > 0 && sortedRows.every(rowSelected);
    const partiallySelected = multiSelect && !allSelected && sortedRows.some(rowSelected);
    const selectionLabelField = String(container?.selectionLabelField || displayColumns[0]?.key || '').trim();
    const selectionLabelFields = Array.isArray(container?.selectionLabelFields) && container.selectionLabelFields.length
        ? container.selectionLabelFields : [selectionLabelField];
    const selectionRowLabel = (row,index) => selectionLabelFields.map(field => resolveKey(row,field))
        .filter(value => value !== undefined && value !== null && value !== '').join(' · ') || `row ${index + 1}`;

    const handleSort = (key) => {
        if (loading || error || (remoteSort && !onSortChange) || canSortColumn?.(runtimeColumns.find(column => column.key === key)) === false) return;
        try {
            onSortChange?.({key, direction: sortKey === key && sortDir === 'asc' ? 'desc' : 'asc'});
            setSortError('');
        } catch (failure) { setSortError(failure.message || 'Report sorting is unavailable.'); return; }
        if (sortKey === key) {
            setSortDir((prev) => prev === 'asc' ? 'desc' : 'asc');
        } else {
            setSortKey(key);
            setSortDir('asc');
        }
    };

    const handleRowAction = (action, row, rowIndex) => {
        if (action?.publishSelection !== false) {
            publishDashboardSelection({
                context,
                dimension: action.dimension || action.field || normalizedColumns[0]?.key,
                entityKey: action.field ? resolveKey(row, action.field) : resolveKey(row, normalizedColumns[0]?.key),
                selected: row,
                sourceBlockId: container.id,
            });
        }
        if (typeof action?.onExecute === 'function') {
            action.onExecute({action, context, item: row, rowIndex});
        }
        if (action.handler && typeof context?.lookupHandler === 'function') {
            const fn = context.lookupHandler(action.handler);
            if (typeof fn === 'function') {
                fn({execution: action, context, item: row, rowIndex});
            }
        }
    };

    const hasActions = rowActions.length > 0;
    const columnTracks = (
        <colgroup>
            {multiSelect ? <col style={{width: `${tableLayout.selectionWidth}px`}} /> : null}
            {tableLayout.columnWidths.map((width, index) => (
                <col key={displayColumns[index]?.key || index} style={width ? {width} : undefined} />
            ))}
            {hasActions ? <col style={{width: `${tableLayout.actionsWidth}px`}} /> : null}
        </colgroup>
    );
    if (documentTable && error) {
        return <div className="forge-document-table-empty" role="alert">
            <EmptyState tone="danger" icon="lucide:circle-alert"
                title="Unable to load table" description={formatDataSourceError(error)} />
        </div>;
    }
    if (documentTable && loading) {
        const skeletonColumns = [
            ...(multiSelect ? [{multiSelect: true}] : []),
            ...displayColumns.map(column => ({name: column.label})),
            ...(hasActions ? [{}] : []),
        ];
        if (skeletonColumns.length === 0) skeletonColumns.push({name: 'Column'});
        return <>
            <span className="bp6-visually-hidden" role="status">Loading table…</span>
            <div className="forge-dashboard-table-wrap forge-document-table-wrap" aria-hidden="true" aria-busy="true">
                <Table className="forge-dashboard-table forge-document-table" style={{minWidth: `${tableLayout.minWidth}px`}}
                    columnTracks={columnTracks}
                    heading={<TableHead className="table-skeleton-row" columns={skeletonColumns} renderCell={column => (
                        <th><SoftSkeleton lines={1} height={10} style={{width: column.name ? '55%' : 18, maxWidth: '100%'}} /></th>
                    )}/>}
                    body={<tbody><TableBackfill context={context} rowCount={4} skeletonColumns={skeletonColumns} /></tbody>}
                />
            </div>
        </>;
    }

    const showEmpty = !loading && !error && sortedRows.length === 0;
    const showDocumentEmpty = documentTable && showEmpty && !summaryRow;
    const exportColumns = displayColumns.filter(column => column.exportable !== false);
    const showDownload = documentTable && !multiSelect && !remoteSort && exportColumns.length > 0
        && (allSortedRows.length > 0 || Boolean(summaryRow));
    const downloadCsv = () => {
        try {
            const rows = summaryRow ? [...allSortedRows, summaryRow] : allSortedRows;
            downloadTableExport({
                filename: container.title || container.id || 'table',
                columns: exportColumns.map((column, index) => ({
                    id: String(index), exportLabel: qualifiedTableColumnLabel(column, columnGroups),
                })),
                rows: rows.map(row => Object.fromEntries(exportColumns.map((column, index) => {
                    const value = resolveDashboardTableColumnValue(row, column, {preferDisplay:true});
                    const link = resolveTableLink({row, column, value});
                    return [String(index), link?.text ?? value];
                }))),
            });
            setExportError('');
        } catch (cause) {
            setExportError(cause?.message || 'CSV could not be downloaded. Try again.');
        }
    };
    const toggleRow = key => setExpandedKeys(current => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
    });
    if(hierarchyResult.error)return <Typography as="p" typeRole="body" role="alert">{hierarchyResult.error}</Typography>;
    return (
        <>
            {hierarchy?<Typography as="p" typeRole="metadata">{hierarchy.totals.mode==='sum-leaves'?'Parent totals sum the complete admitted leaf rows.':'Parent totals are supplied by the producer.'} Filtering retains the original totals and ancestor context.</Typography>:null}
            {sortError ? <div role="alert">{sortError}</div> : null}
            {loading ? <div role="status" style={subtitleStyle}>Loading…</div> : null}
            {error ? <div role="alert" style={{...subtitleStyle, color: 'var(--forge-status-danger-foreground, #a82a2a)'}}>{formatDataSourceError(error)}</div> : null}
            {showEmpty && !showDocumentEmpty ? <div role="status" style={subtitleStyle}>{summaryRow ? 'No detail rows.' : 'No data.'}</div> : null}
            {quickFilterEnabled || showDownload ? (
                <div className="forge-dashboard-table-tools" data-document-download={showDownload || undefined}>
                    {quickFilterEnabled ? <input
                        type="search"
                        className="forge-dashboard-search"
                        value={quickFilter}
                        placeholder="Quick filter rows..."
                        aria-label="Filter table rows"
                        onChange={(event) => setQuickFilter(event.target.value)}
                    /> : null}
                    {showDownload ? <Button variant="secondary" size="compact" onClick={downloadCsv}>
                        Download CSV
                    </Button> : null}
                </div>
            ) : null}
            {showDocumentEmpty ? <div className="forge-document-table-empty" role="status">
                <EmptyState icon="lucide:table"
                    title={quickFilter.trim() ? 'No matching rows' : 'No rows to display'}
                    description={quickFilter.trim() ? 'Try a different search.' : 'No rows are available for the current selection.'}/>
            </div> : null}
            {sortedRows.length > 0 || summaryRow ? (
                <>
                {recordTitleColumn ? <div className="forge-document-record-list">
                    {sortedRows.map(row => <details key={uniqueFields.length ? rowIdentity(row) : JSON.stringify(row)}>
                        <Typography as="summary" typeRole="body"><ForgeIcon name="lucide:chevron-right"/><div>{renderDashboardTableCell(resolveDashboardTableColumnValue(row,recordTitleColumn,{preferDisplay:true}),row,recordTitleColumn,locale,context)}</div></Typography>
                        <dl>{displayColumns.filter(column => column !== recordTitleColumn).map(column => <div key={column.key}>
                            <Typography as="dt" typeRole="metadata">{column.label || column.key}</Typography>
                            <Typography as="dd" typeRole="body">{renderDashboardTableCell(resolveDashboardTableColumnValue(row,column,{preferDisplay:true}),row,column,locale,context)}</Typography>
                        </div>)}</dl>
                    </details>)}
                </div> : <>
                <div
                    className={`forge-dashboard-table-wrap${documentTable ? ' forge-document-table-wrap' : ''}${mobileCards ? ' forge-dashboard-table-wrap--mobile-cards' : ''}`}
                    role={tableLayout.horizontallyScrollable ? "region" : undefined}
                    aria-label={tableLayout.horizontallyScrollable ? "Scrollable data table" : undefined}
                    tabIndex={tableLayout.horizontallyScrollable ? 0 : undefined}
                    data-horizontal-scroll={tableLayout.horizontallyScrollable ? "true" : "false"}
                >
                    <Table className={[
                        "forge-dashboard-table",
                        documentTable ? "forge-document-table" : "forge-dashboard-table--frozen-identifier",
                        tableLayout.intrinsic ? "forge-document-table--intrinsic" : "",
                        density === "compact" ? "forge-dashboard-table--compact" : "",
                        rowActions.length > 0 ? "forge-dashboard-table--has-actions" : "",
                    ].filter(Boolean).join(" ")} style={{minWidth: `${tableLayout.minWidth}px`}} columnTracks={columnTracks}
                        heading={<TableHead
                            columns={displayColumns}
                            groups={columnGroups.length ? tableHeaderGroups(displayColumns, columnGroups) : undefined}
                            groupLeading={multiSelect ? <th data-forge-cell-kind="selection"/> : null}
                            groupTrailing={hasActions ? <th className="forge-dashboard-table__actions-head"/> : null}
                            leading={multiSelect ? (
                                <th data-forge-cell-kind="selection" style={{width: 42, textAlign: 'center'}}>
                                    <label className="forge-table-selection-target"><input
                                        type="checkbox"
                                        disabled={container.readOnly === true}
                                        aria-label="Select all rows"
                                        aria-checked={partiallySelected ? 'mixed' : undefined}
                                        ref={node => { if (node) node.indeterminate = partiallySelected; }}
                                        checked={allSelected}
                                        onChange={(event) => event.target.checked
                                            ? selectionHandlers.setAllSelection?.()
                                            : selectionHandlers.resetSelection?.()}
                                    /></label>
                                </th>
                            ) : null}
                            renderCell={(col, index) => {
                                const fullLabel=qualifiedTableColumnLabel(col,columnGroups);
                                const active = sortKey === col.key;
                                const arrow = active ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '';
                                return (
                                    <th
                                        key={col.key}
                                        className={col.frozen ? 'forge-table-frozen-identifier' : undefined}
                                        aria-sort={active ? sortDir === 'asc' ? 'ascending' : 'descending' : 'none'}
                                        data-column-align={documentTable ? col.align : undefined}
                                        style={{textAlign: col.align || 'left', minInlineSize: tableLayout.intrinsic && col.frozen
                                            ? `min(${tableLayout.intrinsicMinimums[index]}px, 40cqw)`
                                            : tableLayout.intrinsicMinimums?.[index], color: active ? 'var(--forge-dashboard-table-link, #2367d1)' : undefined, ...(col.frozen ? {'--forge-frozen-column-width': `${col.resolvedCompactWidth}px`, '--forge-frozen-left': multiSelect ? '42px' : '0px'} : {})}}
                                    >
                                        <button type="button" className="forge-dashboard-table__sort-button" title={fullLabel} aria-label={`Sort by ${fullLabel}`} disabled={loading || !!error || (remoteSort && !onSortChange) || canSortColumn?.(col) === false} onClick={() => handleSort(col.key)}><span className="forge-dashboard-table__header-label">{col.label || col.key}</span>{documentTable
                                            ? active && <ForgeIcon className="forge-document-table-sort-icon" name={sortDir === 'asc' ? 'lucide:arrow-up' : 'lucide:arrow-down'} />
                                            : <span aria-hidden="true">{arrow}</span>}</button>
                                    </th>
                                );
                            }}
                            trailing={hasActions ? (
                                <th className="forge-dashboard-table__actions-head" style={{textAlign: 'right'}}>
                                    <span className="forge-dashboard-table__actions-head-inner">
                                        <span className="forge-dashboard-table__actions-head-icon" aria-hidden="true">
                                            <Icon icon="widget-button" size={12} />
                                        </span>
                                        <span>Actions</span>
                                    </span>
                                </th>
                            ) : null}
                        />}
                        body={<tbody>
                        {sortedRows.map((row, index) => {
                            const rowRules = matchingRules(row, formattingRules, "row");
                            const rowStyle = mergeStyles(rowRules);
                            const rowClassName = [
                                mergeClassNames(rowRules),
                                ...categoricalRowClassNames(row, displayColumns),
                            ].filter(Boolean).join(" ");
                            return (
                                <TableRow key={hierarchy ? row[hierarchy.keyField] : index}
                                    data-hierarchy-key={hierarchy ? row[hierarchy.keyField] : undefined}
                                    data-hierarchy-level={hierarchyModel?.nodes.get(row[hierarchy?.keyField])?.depth}
                                    className={rowClassName} style={rowStyle}
                                    columns={displayColumns}
                                    leading={multiSelect ? (
                                        <td data-forge-cell-kind="selection" style={{textAlign: 'center'}}>
                                            <label className="forge-table-selection-target"><input
                                                type="checkbox"
                                                disabled={container.readOnly === true}
                                                aria-label={`Select ${selectionRowLabel(row,index)}`}
                                                checked={rowSelected(row)}
                                                onChange={() => selectionHandlers.toggleSelection?.({row:hierarchy?(collection||[]).find(source=>source[hierarchy.keyField]===row[hierarchy.keyField]):row, rowIndex: index})}
                                            /></label>
                                        </td>
                                    ) : null}
                                    renderCell={(col, ci) => {
                                        const cellRules = matchingRules(row, formattingRules, "cell", col.key);
                                        const authoredWidth = col.width == null ? 0 : resolveDashboardTableColumnMinWidth(col, ci);
                                        // Authored narrow columns share the existing 48px floor; reserve
                                        // their content space proportionally instead of consuming 20px.
                                        const compactPadding = !documentTable && density === 'compact' && authoredWidth >= 48 && authoredWidth < 112
                                            ? Math.max(3, authoredWidth * 0.05) : undefined;
                                        const cellStyle = {...(compactPadding === undefined ? {} : {paddingInline: compactPadding}), ...rowStyle, ...mergeStyles(cellRules), textAlign: col.align || 'left'};
                                        const cellClassName = [rowClassName, mergeClassNames(cellRules)].filter(Boolean).join(" ");
                                        const value = resolveDashboardTableColumnValue(row, col, { preferDisplay: true });
                                        const presentationValue = typeof value === 'string' ? normalizePresentationText(value) : value;
                                        const clampedText = typeof presentationValue === 'string' && col.labelClamp
                                            ? clampPresentationText(presentationValue, col.labelClamp)
                                            : null;
                                        const customContent = renderCellContent?.({value, row, column: col});
                                        const renderedCell = customContent === undefined
                                            ? renderDashboardTableCell(clampedText?.truncated ? clampedText.lines.join(' ') : presentationValue,
                                                row, col, locale, context)
                                            : customContent;
                                        return (
                                            <td key={`${index}-${ci}`} data-forge-value-type={documentTable ? documentCellValueType(col, value) : undefined} className={[cellClassName, col.frozen ? 'forge-table-frozen-identifier' : ''].filter(Boolean).join(' ')} style={{...cellStyle, ...(col.frozen ? {'--forge-frozen-column-width': `${col.resolvedCompactWidth}px`, '--forge-frozen-left': multiSelect ? '42px' : '0px'} : {})}}>
                                                {hierarchy && col.key === hierarchy.labelField ? <TableRowLabel
                                                    label={String(row[hierarchy.labelField] ?? row[hierarchy.keyField])}
                                                    depth={hierarchyModel?.nodes.get(row[hierarchy.keyField])?.depth || 0}
                                                    expandable={!!hierarchyModel?.nodes.get(row[hierarchy.keyField])?.children.length}
                                                    expanded={!!matchedKeys || expandedKeys.has(row[hierarchy.keyField])}
                                                    disabled={!!matchedKeys} onToggle={() => toggleRow(row[hierarchy.keyField])}>
                                                    {renderedCell}
                                                </TableRowLabel> : clampedText ? (
                                                    <span
                                                        className="forge-dashboard-table-cell-label-clamp"
                                                        title={clampedText.fullText}
                                                        style={{
                                                            display: '-webkit-box',
                                                            WebkitBoxOrient: 'vertical',
                                                            WebkitLineClamp: clampedText.lines.length,
                                                            overflow: 'hidden',
                                                        }}
                                                    >
                                                        {renderedCell}
                                                    </span>
                                                ) : renderedCell}
                                            </td>
                                        );
                                    }}
                                    trailing={hasActions ? (
                                        <td className="forge-dashboard-table__actions-cell" style={{textAlign: 'right'}}>
                                            <div
                                                className={[
                                                    "forge-dashboard-row-actions",
                                                    rowActionDisplayMode === "compact" ? "forge-dashboard-row-actions--compact" : "",
                                                ].filter(Boolean).join(" ")}
                                            >
                                                {rowActions.map((action, actionIndex) => {
                                                    const presentation = resolveDashboardRowActionPresentation(action);
                                                    const label = action?.label == null
                                                        ? (action?.id == null ? 'Action' : String(action.id).trim() || 'Action')
                                                        : (String(action.label).trim() || 'Action');
                                                    const visibleLabel = resolveDashboardRowActionVisibleLabel(action, {
                                                        displayMode: rowActionDisplayMode,
                                                    });
                                                    const iconOnly = !visibleLabel;
                                                    return (
                                                    <button
                                                        key={resolveDashboardRowActionKey(action, actionIndex)}
                                                        type="button"
                                                        className={[
                                                            'forge-dashboard-row-action',
                                                            rowActionDisplayMode === 'compact' ? 'forge-dashboard-row-action--compact' : '',
                                                            iconOnly ? 'forge-dashboard-row-action--icon-only' : '',
                                                            presentation.className,
                                                        ].filter(Boolean).join(' ')}
                                                        data-testid="report-runtime-row-action"
                                                        data-action-id={resolveDashboardRowActionIdentity(action)}
                                                        data-action-kind={presentation.kind}
                                                        data-action-display={rowActionDisplayMode}
                                                        aria-label={label}
                                                        title={label}
                                                        onClick={() => handleRowAction(action, row, index)}
                                                    >
                                                        <span className="forge-dashboard-row-action__icon" aria-hidden="true">
                                                            <Icon icon={presentation.icon} size={12} />
                                                        </span>
                                                        {visibleLabel ? (
                                                            <span
                                                                className="forge-dashboard-row-action__label"
                                                            >
                                                                {visibleLabel}
                                                            </span>
                                                        ) : null}
                                                        <span className="forge-dashboard-row-action__sr-label">
                                                            {label}
                                                        </span>
                                                    </button>
                                                );
                                                })}
                                            </div>
                                        </td>
                                    ) : null}
                                />
                            );
                        })}
                        </tbody>}
                        summary={summaryRow ? <tfoot className="forge-dashboard-table-summary"><TableRow>
                            {multiSelect ? <td data-forge-cell-kind="selection"/> : null}
                            {displayColumns.map(column => {
                                const isSummaryLabel = summaryLabel !== undefined && column.key === runtimeColumns[0]?.key;
                                const value = resolveDashboardTableColumnValue(summaryRow,column,{preferDisplay:true});
                                return <td key={column.key} style={{textAlign:column.align || 'left'}}
                                    data-forge-value-type={documentTable && !isSummaryLabel ? documentCellValueType(column, value) : undefined}>
                                    {isSummaryLabel ? <span style={{whiteSpace:'pre-wrap'}}>{summaryLabel}</span>
                                        : renderDashboardTableCell(value,summaryRow,column,locale,context)}
                                </td>;
                            })}
                            {rowActions.length > 0 ? <td className="forge-dashboard-table__actions-cell"/> : null}
                        </TableRow></tfoot> : null}
                    />
                </div>
                {mobileCards ? (
                    <div className="forge-dashboard-table-cards">
                        {sortedRows.map((row, index) => {
                            const titleValue = resolveDashboardTableColumnValue(row, mobileTitleColumn, {preferDisplay: true});
                            const titleLabel = String(titleValue ?? `Row ${index + 1}`);
                            return (
                                <section className="forge-dashboard-table-card" key={`mobile-${index}`}>
                                    <header className="forge-dashboard-table-card__header">
                                        {multiSelect ? (
                                            <label className="forge-dashboard-table-card__title">
                                                <label className="forge-table-selection-target"><input
                                                    type="checkbox"
                                                    disabled={container.readOnly === true}
                                                    aria-label={`Select ${titleLabel}`}
                                                    checked={rowSelected(row)}
                                                    onChange={() => selectionHandlers.toggleSelection?.({row, rowIndex: index})}
                                                /></label>
                                                <strong>{renderDashboardTableCell(titleValue, row, mobileTitleColumn, locale, context)}</strong>
                                            </label>
                                        ) : (
                                            <span className="forge-dashboard-table-card__title">
                                                <strong>{renderDashboardTableCell(titleValue, row, mobileTitleColumn, locale, context)}</strong>
                                            </span>
                                        )}
                                        {mobileMetaColumn ? (
                                            <span className="forge-dashboard-table-card__meta">
                                                {mobileCards.metaLabel ? `${mobileCards.metaLabel}: ` : ''}
                                                {renderDashboardTableCell(
                                                    resolveDashboardTableColumnValue(row, mobileMetaColumn, {preferDisplay: true}),
                                                    row,
                                                    mobileMetaColumn,
                                                    locale,
                                                    context,
                                                )}
                                            </span>
                                        ) : null}
                                    </header>
                                    {mobileCardColumns.length > 0 ? (
                                        <dl className="forge-dashboard-table-card__fields">
                                            {mobileCardColumns.map((column) => (
                                                <div className="forge-dashboard-table-card__field" key={column.key}>
                                                    <dt>{column.label || column.key}</dt>
                                                    <dd>{renderDashboardTableCell(
                                                        resolveDashboardTableColumnValue(row, column, {preferDisplay: true}),
                                                        row,
                                                        column,
                                                        locale,
                                                        context,
                                                    )}</dd>
                                                </div>
                                            ))}
                                        </dl>
                                    ) : null}
                                </section>
                            );
                        })}
                    </div>
                ) : null}
                </>}
                {summaryRow && (mobileCards || recordTitleColumn) ? <dl className={`forge-dashboard-table-summary-card${mobileCards ? ' forge-dashboard-table-cards' : ''}`}>
                    {displayColumns.map(column => <div key={column.key}><dt>{column.label || column.key}</dt><dd>{summaryLabel !== undefined && column.key===runtimeColumns[0]?.key ? <span style={{whiteSpace:'pre-wrap'}}>{summaryLabel}</span> : renderDashboardTableCell(resolveDashboardTableColumnValue(summaryRow,column,{preferDisplay:true}),summaryRow,column,locale,context)}</dd></div>)}
                </dl> : null}
                </>
            ) : null}
            {showDownload && exportError ? <Typography as="p" typeRole="body" role="alert">{exportError}</Typography> : null}
            {pagingEnabled && pageCount > 1 ? (
                <div className="forge-dashboard-table-pager">
                    <button type="button" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button>
                    <span>{hierarchicalView ? `Root groups ${(currentPage-1)*pageSize+1}–${Math.min(currentPage*pageSize,hierarchicalView.rootCount)} of ${hierarchicalView.rootCount}` : container?.paging?.rangeLabel === 'complete'
                        ? `Rows ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, allSortedRows.length)} of ${allSortedRows.length}`
                        : `Page ${currentPage} of ${pageCount}`}</span>
                    <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</button>
                </div>
            ) : null}
        </>
    );
}
