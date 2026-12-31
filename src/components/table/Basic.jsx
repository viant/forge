import {useRegisteredControlActions} from '../../runtime/useRegisteredControlActions.js';
import {isLiveControlVisible} from '../../core/ui/controlActions.js';
import {isRowSelectionDisabled} from './rowSelection.js';
import {useSetting} from '../../core/context/Setting.jsx';
import {applyTableColumnPreferences,sanitizeTablePreferences} from '../../core/preferences/tablePreferences.js';
import {useTablePreferences} from './useTablePreferences.js';
import {useTableViews} from './useTableViews.js';
import {isSegmentedToolbarItem, isTablePaginationItem, tablePrimaryToolbarItems} from './tableToolbarLayout.js';
import { getViewSignal } from '../../core/store/signals.js';
import React, { useState, useEffect, useRef, useMemo } from "react";
import { Spinner, Tag } from "@blueprintjs/core";
import RemovableChip from '../RemovableChip.jsx';
import {formatTableNumber} from './basic/tableNumericFormat.js';
import {metricColumnRules, tableCellPolicy} from './basic/tableCellPolicy.js';
import { useColumnsHandlers, tableHandlers, useToolbarControlEvents } from "../../hooks/event.js";
import { useDataSourceState } from "../../hooks/useDataSourceState.js";
import TableBody from "./basic/TableBody.jsx";
import TableHeader from "./basic/TableHeader.jsx";
import TableSummary from "./basic/TableSummary.jsx";
import FilterDialog from "./FilterDialog.jsx";
import SettingsDialog from "./SettingsDialog.jsx";
import "./Basic.css";
import Table from "./Table.jsx";
import Toolbar, {toolbarItemShouldDisable, toolbarItemShouldRender} from "./basic/Toolbar.jsx";
import TableEmptyState from "./basic/TableEmptyState.jsx";
import FullContentDialog from "./FullContentDialog.jsx";
import {matchingRules, mergeClassNames, mergeStyles, normalizeRuleList} from "./formattingRules.js";
import {resolveTableCellText, resolveTableLink} from "../../utils/tableLink.js";
import {resolveKey, resolveSelector} from "../../utils/selector.js";
import {formatDisplayValue} from "../../utils/formatValue.js";
import {filterEmptyStateToolbarItems, resolveTableEmptyState, shouldRenderTableEmptyState} from "./tableEmptyState.js";
import {tableAvailableHeight, tableTrailingSpace, tableSurfaceWidth, tableRowSlots, preserveDeclaredColumnWidths, scrollableTableWidth, tableBackfillCount, withStickyColumnOffsets, tableContentWidth} from './tableSizing.js';
import {evaluatePlainVisibleWhen, resolveChildContext, trackVisibleWhen} from '../visibleWhen.js';
import {resolveClientPagination, usesClientPaginationInfo} from './clientPagination.js';
import {requestServerTableSort} from './serverSort.js';
import {useSignals} from '@preact/signals-react/runtime';
import {useTableColumnTimeZones, withBoundColumnTimeZones} from './columnFormatting.js';
import {applyClientFilters, buildVisibleColumnSearchIndex, searchVisibleColumns, visibleColumnQuickSearch} from './clientFilters.js';
import {resetPaginationScroll} from './paginationScroll.js';
import {quickSearchField} from './basic/QuickSearch.jsx';
import PaginationBar from './basic/PaginationBar.jsx';
import {canNavigateNext, resolvePaginationState} from './basic/PaginationState.js';
import Button from '../Button.jsx';
import {shouldInitializeEmptyTable} from './tableInitialization.js';
import {tableLoadingMode} from './tableLoadingState.js';
import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import ListPagePattern from '../patterns/ListPagePattern.jsx';
import ScrollArea from '../ScrollArea.jsx';
import {resolveTableThemeOverrides} from './tableThemeOverrides.js';
import {collectionCountParts} from './basic/Toolbar.jsx';

const defaultCellWidth = 30; // Adjust as needed


function stableColumnsSignature(columns = []) {
    return JSON.stringify(
        (Array.isArray(columns) ? columns : []).map((col) => ({
            id: col?.id,
            visible: col?.visible,
            hiddenInThemes: col?.hiddenInThemes,
            align: col?.align,
            tooltip: col?.tooltip,
            displayName: col?.displayName,
            width: col?.width,
            sticky: col?.sticky,
            widthPct: col?.widthPct,
            minWidth: col?.minWidth,
            type: col?.type,
            sortable: col?.sortable,
            icon: col?.icon,
            on: col?.on,
            numericFormat: col?.numericFormat,
            readOnlyWhen: col?.readOnlyWhen,
            disabledWhen: col?.disabledWhen,
            format: col?.format,
	        timeZone: col?.timeZone,
	        timeZoneSelector: col?.timeZoneSelector,
            link: col?.link,
	        badge: col?.badge,
	        badges: col?.badges,
            valueMap: col?.valueMap,
            cellProperties: col?.cellProperties,
            visibleWhen: col?.visibleWhen,
            hiddenWhen: col?.hiddenWhen,
            multiSelect: col?.multiSelect,
            nonExcludable: col?.nonExcludable,
            selectionDisabledWhen: col?.selectionDisabledWhen,
        }))
    );
}

function convertWidthsToPct(columns, tableWidth) {
    const total = columns.reduce((acc, col) => acc + (col.width || defaultCellWidth), 0) || 1;

    const converted = columns.map((col) => {
        const colWidth = col.width || defaultCellWidth;
        const fraction = colWidth / total;
        const pct = fraction * 100;
        const widthPct = pct.toFixed(2) + "%";
        const px = fraction * tableWidth;
        const minWidth = px.toFixed(0) + "px";
        return { ...col, widthPct, minWidth };
    });

    return converted;
}

export function resolveTableColumnsForSelection(columns = [], context = null, selectionEnabled = true) {
    const baseColumns = Array.isArray(columns) ? columns : [];
    if (selectionEnabled === false) {
        return baseColumns.filter((col) => col?.multiSelect !== true);
    }
    const selectionMode = String(context?.dataSource?.selectionMode || "").trim().toLowerCase();
    if (selectionMode !== "multi") {
        return baseColumns;
    }
    const hasSelectionColumn = baseColumns.some((col) => col?.multiSelect === true);
    if (hasSelectionColumn) {
        return baseColumns;
    }
    return [
        {
            id: "__select__",
            name: "",
            displayName: "",
            type: "checkbox",
            width: 42,
            align: "center",
            multiSelect: true,
            sortable: false,
            visible: true,
            ...(baseColumns.some((col) => String(col?.sticky || '').toLowerCase() === 'left') ? {sticky: 'left'} : {}),
            nonExcludable: true,
            enforceColumnSize: false,
            cellProperties: {
                disabled: false,
            },
        },
        ...baseColumns,
    ];
}

export function reconcileConfiguredColumns(savedColumns = [], sourceColumns = []) {
    const saved = Array.isArray(savedColumns) ? savedColumns : [];
    const source = Array.isArray(sourceColumns) ? sourceColumns : [];
    if (saved.length === 0) {
        return source;
    }
    const savedById = new Map(
        saved
            .filter((col) => col && col.id)
            .map((col) => [col.id, col]),
    );
    return source.map((column) => {
        const savedColumn = savedById.get(column.id);
        if (!savedColumn) {
            return column;
        }
        return {
            ...column,
            visible: savedColumn.visible ?? column.visible,
            displayName: savedColumn.displayName || column.displayName || column.name,
            width: savedColumn.width ?? column.width,
        };
    });
}

const Basic = ({ toolbarActions, sizingMode = 'fill', context, container, columns, pagination, children, renderRows, renderSummaryCell }) => {
    useSignals();
    const theme = useForgeTheme();
    const themed = useMemo(() => resolveTableThemeOverrides(container.table, columns, theme?.themeId), [container.table, columns, theme?.themeId]);
    container = {...container, table: themed.table};
    columns = themed.columns;
    const sharedDesignSystem = usesSharedDesignSystem(theme);
    const listPage = container.table?.presentation === 'list-page';
    const catalogPresentation = container.table?.presentation === 'catalog';
    trackVisibleWhen(container?.table?.queryDisabledWhen, context);
    const queryDisabled = !!container?.table?.queryDisabledWhen && evaluatePlainVisibleWhen(container.table.queryDisabledWhen, context);
    const {services = {}, connectorConfig = {}} = useSetting();
    const preferenceKey = context.tableSettingKey?.(container.id || 'table') || [context.identity?.windowId,context.identity?.dataSourceRef,container.id || 'table'].filter(Boolean).join(':');
    const tablePreferences = useTablePreferences({services,config:connectorConfig.tablePreferences || {},key:preferenceKey});
    const effectiveDensity = tablePreferences.preferences?.density || container.table?.density;
    const tableRef = useRef(null);
    const scrollRef = useRef(null);

    const [tableWidth, setTableWidth] = useState(0);
    const [availableWidth, setAvailableWidth] = useState(0);
    const [availableHeight, setAvailableHeight] = useState(0);

    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [popupContent, setPopupContent] = useState("");
    const [isFilterOpen, setIsFilterOpen] = useState(false);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const savedViews = useTableViews({adapter: services.tableViews, context, config: container.table?.savedViews, active: isSettingsOpen});
    const [horizontalOverflow, setHorizontalOverflow] = useState({left: false, right: false, cueTop: null});
    const { collection: collectionData, loading, error } = useDataSourceState(context);
    const collection = collectionData; // keep old variable name for compatibility

    const initialSortColumnId = String(container?.table?.defaultSort?.columnId || '').trim() || null;
    const initialSortDirection = String(container?.table?.defaultSort?.direction || '').trim().toLowerCase() === 'desc'
        ? 'desc'
        : 'asc';
    const initialSortRead = useRef(null);
    const [sortColumnId, setSortColumnId] = useState(initialSortColumnId);
    const [sortDirection, setSortDirection] = useState(initialSortDirection);

    // loading & error come from useDataSourceState hook

    const { dataSource, handlers } = context;
    const events = tableHandlers(context, container);
    const onApplySort = dataSource?.sortMapping && String(dataSource.sortMode).toLowerCase() === 'server'
        ? events.onApplySort?.execute : undefined;
    if (container.table?.selectionEnabled !== false) trackVisibleWhen(container.table?.selectionVisibleWhen, context);
    const selectionEnabled = container?.table?.selectionEnabled !== false
        && evaluatePlainVisibleWhen(container?.table?.selectionVisibleWhen, context);
    // Only a window-scoped condition can gate the sort control. A disabled
    // cell in one row must never disable sorting for other rows.
    const hasSortHandler = Boolean(onApplySort);
    const sortRules = useMemo(() => hasSortHandler ? columns.filter(column =>
        column.sortable && column.disabledWhen?.source === 'windowForm') : [], [columns, hasSortHandler]);
    const disabledSorts = sortRules.map(({disabledWhen}) => {
        trackVisibleWhen(disabledWhen, context);
        return evaluatePlainVisibleWhen(disabledWhen, context) ? '1' : '0';
    }).join('');
    const resolvedColumns = useMemo(() => {
        const source = resolveTableColumnsForSelection(columns, context, selectionEnabled);
        if (!disabledSorts.includes('1')) return source;
        const disabled = new Set(sortRules.filter((_, index) => disabledSorts[index] === '1').map(column => column.id));
        return source.map(column => disabled.has(column.id) ? {...column, sortable: false} : column);
    }, [columns, context, selectionEnabled, sortRules, disabledSorts]);
    const columnsHandlers = useMemo(
        () => useColumnsHandlers(context, resolvedColumns),
        [context, resolvedColumns],
    );
    // A pending selection action can change the guard without changing any rows.
    const selectionGuard = useMemo(() => {
        const column = resolvedColumns.find(item => item?.multiSelect === true);
        return columnsHandlers[column?.id]?.onSelectAll && column?.selectionDisabledWhen;
    }, [resolvedColumns, columnsHandlers]);
    trackVisibleWhen(selectionGuard, context);
    const formattingRules = useMemo(
        () => normalizeRuleList(container?.table?.formattingRules || container?.table?.formatting || []),
        [container?.table?.formattingRules, container?.table?.formatting]
    );


    useRegisteredControlActions({windowId:context?.identity?.windowId,dataSourceRef:context?.identity?.dataSourceRef,controlId:container.id || 'table',type:'table'},()=>({
        visible:isLiveControlVisible(tableRef.current),disabled:loading||!!error||!selectionEnabled||queryDisabled,readOnly:false,
        actions:{refresh:()=>context?.handlers?.dataSource?.fetchCollection?.(),applyFilter:({patch})=>{
            const fields=new Set((context?.handlers?.dataSource?.getFilterSets?.() || dataSource?.filterSet || []).flatMap(set=>(set.template || []).map(field=>field.id)));
            if(!patch || typeof patch!=='object' || Array.isArray(patch) || Object.keys(patch).some(field=>!fields.has(field)))throw new Error('filter is not declared by the current UI table');
            return events.onApplyFilter.executeStrict({filter:{...(context?.signals?.input?.peek?.()?.filter || {}),...patch}});
        },selectRows:async({rows=[]})=>{
            const current=context?.handlers?.dataSource?.getSelection?.() || context?.signals?.selection?.peek?.() || {};
            const selected=Array.isArray(current)?current:current.selection || (current.selected?[current.selected]:[]);
            const all=context?.signals?.collection?.peek?.() || [];
            const multi=dataSource?.selectionMode==='multi';
            const key=row=>context?.handlers?.dataSource?.getUniqueKeyValue?.(row) ?? JSON.stringify(row);
            const same=(left,right)=>key(left)===key(right);
            const changes=multi?[...selected.filter(row=>!rows.some(value=>same(row,value))),...rows.filter(row=>!selected.some(value=>same(row,value)))]:rows.filter(row=>!selected.some(value=>same(row,value)));
            const selectionColumn=(columns || []).find(column=>column?.multiSelect===true);
            for(const row of changes) {
                if(!all.includes(row)&&!selected.includes(row))throw new Error('selection row is not in the current or retained UI collection');
                if(isRowSelectionDisabled(selectionColumn?.selectionDisabledWhen,row,context))throw new Error('row selection is disabled');
            }
            for(const row of changes)if(await events.onRowSelect.executeStrict({row,rowIndex:all.indexOf(row),event:{type:'click',preventDefault(){},stopPropagation(){}}})===false)throw new Error('normal row handler rejected selection');
            const observed=context?.signals?.selection?.peek?.() || {};
            const actual=observed.selection || (observed.selected?[observed.selected]:[]);
            if(actual.length!==rows.length || rows.some(row=>!actual.some(value=>same(row,value))))throw new Error('normal row handler did not establish requested selection; inspect current UI before retrying');
        }}
    }),`${loading}:${!!error}:${selectionEnabled}:${queryDisabled}`);

    const handleShowFullContent = (content) => {
        setPopupContent(content);
        setIsDialogOpen(true);
    };

    const initConfiguredColumns = (cols) => {
        return cols.map((col) => ({
            ...col,
            visible: col.visible !== false,
            displayName: col.displayName || col.name,
            nonExcludable: !(col.displayName || col.name) || (listPage && col.nonExcludable === true),
        }));
    };

    // Initialize configuredColumns with nonExcludable property
    const [configuredColumns, setConfiguredColumns] = useState([]);

    // Preferences contain IDs/values only; current metadata remains authoritative
    // for behavior, callbacks and newly added columns.
    useEffect(() => {
        const nextColumns = applyTableColumnPreferences(initConfiguredColumns(resolvedColumns), tablePreferences.preferences);
        const nextSignature = stableColumnsSignature(nextColumns);
        setConfiguredColumns(previous => stableColumnsSignature(previous) === nextSignature ? previous : nextColumns);
    }, [resolvedColumns, tablePreferences.preferences, container.id]);

    // Subscribe during render, even while Customize is open. Preserve the
    // in-progress layout when a metrics refresh leaves visibility unchanged.
    const metricRules = useMemo(() => metricColumnRules(resolvedColumns), [resolvedColumns]);
    const metricVisibility = metricRules.map(rule => tableCellPolicy(rule, undefined, context).visible ? '1' : '0').join('');
    const {availableColumns, availableDefaults} = useMemo(() => {
        const excluded = new Set(metricRules.filter((_, i) => metricVisibility[i] === '0').map(rule => rule.id));
        const available = column => !excluded.has(column.id)
            && (!Array.isArray(column.hiddenInThemes) || !column.hiddenInThemes.includes(theme?.themeId));
        return {
            availableColumns: configuredColumns.filter(available),
            availableDefaults: initConfiguredColumns(resolvedColumns.filter(available)),
        };
    }, [configuredColumns, resolvedColumns, theme?.themeId, listPage, metricRules, metricVisibility]);

    useEffect(() => {
        if (queryDisabled) return;
        const onOpen = container?.table?.defaultSort?.applyOnOpen && !!onApplySort;
        if (onOpen && !tablePreferences.ready) return;
        const opening = onOpen && initialSortRead.current !== tablePreferences.ready;
        const savedSort = tablePreferences.preferences?.sort;
        const known = savedSort && availableDefaults.some(column => column.id === savedSort.columnId && column.sortable);
        const columnId = known ? savedSort.columnId : initialSortColumnId;
        const direction = known ? savedSort.direction : initialSortDirection;
        if (!opening && columnId === sortColumnId && direction === sortDirection) return;
        if (onOpen && !known && !availableDefaults.some(column => column.id === columnId && column.sortable)) return;
        if (columnId && String(dataSource?.sortMode || '').toLowerCase() === 'server') {
            const applied = requestServerTableSort({
                dataSource, handlers, columnId, direction,
                restoring: !opening,
                onApplySort: opening
                    ? order => onApplySort({...order, initialDefault: !known, restoring: true})
                    : onApplySort,
            });
            if (onApplySort && !applied) return;
            if (opening) initialSortRead.current = tablePreferences.ready;
        }
        setSortColumnId(columnId);setSortDirection(direction);
    }, [tablePreferences.ready, tablePreferences.preferences?.sort, initialSortColumnId, initialSortDirection, availableDefaults, queryDisabled]);

    // Ensure non-excludable columns are always visible within the active theme.
    const visibleColumns = useMemo(
        () => availableColumns.filter((col) => col.visible || col.nonExcludable),
        [availableColumns]
    );

    const sizedVisibleColumns = useMemo(() => visibleColumns.map(column => {
        if (column.width || column.minWidth) return column;
        const label = column.displayName || column.name;
        if (!label && ['button','icon','checkbox','switch'].includes(column.type)) {
            return {...column, width:48};
        }
        const width = tableContentWidth(label, collection || [], row => {
            const value = resolveKey(row, column.id);
            if (column.numericFormat && value != null && value !== '') return formatTableNumber(value, column.numericFormat);
            return resolveTableCellText({row, column, value});
        });
        return {...column, width};
    }), [visibleColumns, collection]);
    const [columnsToUse, setColumnsToUse] = useState(sizedVisibleColumns);
    // Fit the data tested against the current pane, preserving the producer's declared tracks.
    const enforceColumnSize = container?.table?.fillRemainingWidth !== true && (container?.table?.enforceColumnSize === true
        || (container?.table?.enforceColumnSize !== false && tableWidth >= scrollableTableWidth(sizedVisibleColumns)));

    useEffect(() => {
        const data = handlers.dataSource.getCollection();
        const control = context?.signals?.control?.peek?.() || context?.signals?.control?.value || {};
        if (shouldInitializeEmptyTable(data, collection, control)) {
            events.onInit.execute({});
        }
    }, []);

    const columnTimeZones = useTableColumnTimeZones(columnsToUse, context);
    const exportColumns = useMemo(() => withBoundColumnTimeZones(columnsToUse, columnTimeZones), [columnsToUse, columnTimeZones]);

    const filterSets = container.table?.filterSets || handlers?.dataSource?.getFilterSets?.()
        || handlers?.dataSource?.getFilterSet?.()
        || [...(dataSource?.filterSet || [])];
    const activeFilterSet = filterSets.find((entry) => entry?.default) || filterSets[0];
    const currentFilter = context?.signals?.input?.value?.filter || {};
    const toolbarItems = container?.table?.toolbar?.items || [];
    const appliedFilters = listPage ? (activeFilterSet?.template || []).filter(field => {
        const value = currentFilter[field.id];
        return value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);
    }) : [];
    let clearAppliedCount;
    if (listPage && isFilterOpen && toolbarItems.some(item =>
        (item.id === 'filterList' || item.id === 'filter') && item.properties?.clearAppliedFilters === true)) {
        // Count the search text once, never its companion column list.
        const quick = toolbarItems.find(item => item.type === 'quickSearch' && item.scope !== 'windowForm' &&
            !item.on?.some(handler => handler.event === 'onChange'));
        const field = quickSearchField(quick, quick?.properties?.visibleFields);
        clearAppliedCount = appliedFilters.length;
        if (field && String(currentFilter[field] ?? '').trim() && !appliedFilters.some(item => item.id === field)) {
            clearAppliedCount++;
        }
    }
    const search = visibleColumnQuickSearch(toolbarItems, dataSource?.filterMode);
    const searchField = search?.field;
    const alwaysSearchFields = search?.alwaysSearchFields;
    const searchIndex = useMemo(
        () => searchField ? buildVisibleColumnSearchIndex(collection || [], exportColumns, alwaysSearchFields) : null,
        [collection, exportColumns, searchField, alwaysSearchFields]
    );
    const clientRows = dataSource?.filterMode === 'client'
        ? applyClientFilters(collection, activeFilterSet, currentFilter, searchField)
        : collection;
    const displayedCollection = searchVisibleColumns(clientRows, searchIndex, currentFilter[searchField], context);
    const pagingEnabled = dataSource?.paging?.enabled || false;
    const pagingSize = Number(context?.signals?.input?.value?.pageSize || dataSource?.paging?.size || 0);
    const clientPagination = pagingEnabled
        && String(dataSource?.paginationMode || '').toLowerCase() === 'client'
        && pagingSize > 0;
    const footerPagers = toolbarItems.filter(item => {
        if (listPage) {
            return clientPagination && isTablePaginationItem(item)
                && ['footer', 'bottom'].includes(String(item.placement || '').toLowerCase());
        }
        return pagingEnabled && pagingSize > 0 && item.type === 'pagination' && item.placement === 'footer';
    });
    const footerPagerEvents = useToolbarControlEvents(context, footerPagers);
    const footerPager = footerPagers.find(item => {
        const guardContext = resolveChildContext(context, item.dataSourceRef);
        [item.visibleWhen, item.hiddenWhen, item.disabledWhen, item.readOnlyWhen]
            .forEach(guard => trackVisibleWhen(guard, guardContext));
        const state = footerPagerEvents[item.id]?.stateEvents;
        return toolbarItemShouldRender(item, context, state?.onVisible?.() ?? true);
    });
    const pagerReadOnly = footerPagerEvents[footerPager?.id]?.stateEvents?.onReadonly?.() ?? false;
    const pageClientRows = clientPagination && (Boolean(footerPager) || !listPage && !footerPagers.length);
    const requestedClientPage = Number(context?.signals?.input?.value?.page || 1);
    const clientPageState = resolveClientPagination(displayedCollection, requestedClientPage, pagingSize, pageClientRows);
    const clientPage = clientPageState.page;
    const pageScrollStateRef = useRef({
        page: requestedClientPage,
        collection,
        pending: false,
    });
    const toolbarContext = useMemo(() => {
        if (!usesClientPaginationInfo({filterMode: dataSource?.filterMode, pagingEnabled, clientPagination})) return context;
        return {
            ...context,
            handlers: {
                ...context.handlers,
                dataSource: {
                    ...context.handlers.dataSource,
                    getCollectionInfo: () => {
                        const sourceRows = context?.signals?.collection?.value || [];
                        const liveRows = searchField ? displayedCollection : dataSource?.filterMode === 'client'
                            ? applyClientFilters(sourceRows, activeFilterSet, context?.signals?.input?.value?.filter || {})
                            : sourceRows;
                        return {
                            pageCount: clientPagination ? Math.max(1, Math.ceil(liveRows.length / pagingSize)) : (liveRows.length ? 1 : 0),
                            recordCount: liveRows.length,
                        };
                    },
                },
            },
        };
    }, [context, dataSource?.filterMode, pagingEnabled, clientPagination, pagingSize, activeFilterSet, searchField, displayedCollection]);

    // A server-sorted page retains producer order, including while its
    // replacement is pending. Client sorting applies only to client sources.
    const sortedCollection = useMemo(() => {
        if (String(dataSource?.sortMode || '').toLowerCase() === 'server' || !sortColumnId || !displayedCollection?.length) {
            return displayedCollection;
        }

        const sortColumn = columnsToUse.find((col) => col.id === sortColumnId) || resolvedColumns.find((col) => col.id === sortColumnId);

        return [...displayedCollection].sort((a, b) => {
            const aRaw = resolveKey(a, sortColumnId);
            const bRaw = resolveKey(b, sortColumnId);
            const aLink = resolveTableLink({row: a, column: sortColumn, value: aRaw});
            const bLink = resolveTableLink({row: b, column: sortColumn, value: bRaw});
            const aVal = aLink ? aLink.text : aRaw;
            const bVal = bLink ? bLink.text : bRaw;

            // Handle null/undefined values
            if (aVal === undefined || aVal === null) return sortDirection === "asc" ? -1 : 1;
            if (bVal === undefined || bVal === null) return sortDirection === "asc" ? 1 : -1;

            // Case insensitive sort for strings
            if (typeof aVal === 'string' && typeof bVal === 'string') {
                return sortDirection === "asc"
                    ? aVal.localeCompare(bVal)
                    : bVal.localeCompare(aVal);
            }

            if (aVal < bVal) return sortDirection === "asc" ? -1 : 1;
            if (aVal > bVal) return sortDirection === "asc" ? 1 : -1;
            return 0;
        });
    }, [displayedCollection, sortColumnId, sortDirection, dataSource?.sortMode]);

    const renderedCollection = useMemo(() => {
        return resolveClientPagination(sortedCollection, clientPage, pagingSize, pageClientRows).rows;
    }, [sortedCollection, pageClientRows, clientPage, pagingSize]);

    useEffect(() => {
        if (!pageClientRows || requestedClientPage === clientPage) return;
        handlers?.dataSource?.setPage?.(clientPage);
    }, [pageClientRows, requestedClientPage, clientPage, handlers]);

    useEffect(() => {
        const state = pageScrollStateRef.current;
        if (listPage && !pageClientRows) {
            if (state.collection !== collection && !context.signals.control?.peek()?.appending) resetPaginationScroll(scrollRef.current, false);
            state.page = requestedClientPage; state.collection = collection; state.pending = false;
            return;
        }
        const pageChanged = state.page !== requestedClientPage;
        const collectionChanged = state.collection !== collection;
        state.page = requestedClientPage;
        state.collection = collection;
        if (pageChanged) state.pending = true;
        if (!state.pending || (!pageChanged && !collectionChanged)) return;
        resetPaginationScroll(
            scrollRef.current,
            container?.table?.pagination?.preserveScrollPosition === true,
        );
        if (clientPagination || collectionChanged) state.pending = false;
    }, [
        listPage,
        pageClientRows,
        requestedClientPage,
        collection,
        clientPagination,
        container?.table?.pagination?.preserveScrollPosition,
    ]);



    useEffect(() => {
        const sizedColumns = enforceColumnSize && tableWidth > 0
            ? convertWidthsToPct(sizedVisibleColumns, tableWidth)
            : preserveDeclaredColumnWidths(sizedVisibleColumns);
        const hasColumnOverflow = tableWidth > 0 && scrollableTableWidth(sizedColumns) > tableWidth + 1;
        // The shared table honors the producer's identity group at every width.
        // Responsive column metadata owns the available narrow-layout columns.
        const nextColumns = withStickyColumnOffsets(hasColumnOverflow ? sizedColumns : sizedColumns.map(column => ({...column, sticky: false})), sharedDesignSystem ? 0 : tableWidth);
        const nextSignature = stableColumnsSignature(nextColumns);
        if (enforceColumnSize && tableWidth > 0) {
            setColumnsToUse((previousColumns) => (
                stableColumnsSignature(previousColumns) === nextSignature
                    ? previousColumns
                    : nextColumns
            ));
            return;
        }
        setColumnsToUse((previousColumns) => (
            stableColumnsSignature(previousColumns) === nextSignature
                ? previousColumns
                : nextColumns
        ));
    }, [enforceColumnSize, tableWidth, sizedVisibleColumns, sharedDesignSystem]);
    const trailingSpace = container.table?.fillRemainingWidth === true ? tableTrailingSpace(columnsToUse,tableWidth) : null;
    const fillerWidth = trailingSpace?.fillerWidth || 0;
    const resolvedTableWidth = enforceColumnSize ? '100%' : `${scrollableTableWidth(columnsToUse, tableWidth)}px`;

    // Added useEffect to update tableWidth when the table's width changes
    useEffect(() => {
        const div = tableRef.current;
        if (!div) return;

        const parent = div.parentElement;
        const panel = div.closest('[role="tabpanel"]');
        const ownerDocument = div.ownerDocument;
        const viewport = window.visualViewport;
        const heightAnchor = div.closest('.forge-list-page') || div;
        const measure = () => {
            setTableWidth(div.clientWidth);
            setAvailableWidth(parent?.clientWidth || 0);
            // Content-sized tab panels cannot define their own remaining height:
            // doing so feeds the table's previous cap back into its next measure.
            const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
            // Reserve the whole list composition, including its heading,
            // actions and summary; only its row viewport should grow/scroll.
            setAvailableHeight(tableAvailableHeight(heightAnchor, bottom));
        };
        let frame = null;
        const scheduleMeasure = () => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                measure();
            });
        };
        const resizeObserver = new ResizeObserver(scheduleMeasure);
        resizeObserver.observe(div);
        if (parent) resizeObserver.observe(parent);
        if (panel) resizeObserver.observe(panel);
        // Header/toolbar reflow can move a table without resizing its own box.
        // Observe the surrounding layout branches so the viewport cap is updated.
        const ancestors = [];
        for (let ancestor = parent; ancestor; ancestor = ancestor.parentElement) {
            resizeObserver.observe(ancestor);
            for (const child of ancestor.children) resizeObserver.observe(child);
            // Listen on ancestors directly so scrolling the table rows does not
            // trigger a layout measurement.
            ancestor.addEventListener('scroll', scheduleMeasure, {passive: true});
            ancestors.push(ancestor);
        }
        measure();
        scheduleMeasure();
        ownerDocument.addEventListener('scroll', scheduleMeasure, {passive: true});
        window.addEventListener('resize', scheduleMeasure);
        viewport?.addEventListener('resize', scheduleMeasure);
        viewport?.addEventListener('scroll', scheduleMeasure, {passive: true});

        return () => {
            if (frame !== null) cancelAnimationFrame(frame);
            for (const ancestor of ancestors) ancestor.removeEventListener('scroll', scheduleMeasure);
            ownerDocument.removeEventListener('scroll', scheduleMeasure);
            window.removeEventListener('resize', scheduleMeasure);
            viewport?.removeEventListener('resize', scheduleMeasure);
            viewport?.removeEventListener('scroll', scheduleMeasure);
            resizeObserver.disconnect();
        };
    }, [listPage]);

    // Use useMemo to compute preparedData from the active server/client page.
    const preparedData = useMemo(() => {
        const newPreparedData = [];
        for (let rowIndex = 0; rowIndex < renderedCollection.length; rowIndex++) {
            const item = renderedCollection[rowIndex];
            const rowArray = [];
            const rowRules = matchingRules(item, formattingRules, "row");
            const rowStyle = mergeStyles(rowRules);
            const rowClassName = mergeClassNames(rowRules);

            for (let colIndex = 0; colIndex < columnsToUse.length; colIndex++) {
                const col = columnsToUse[colIndex];
                const rawValue = resolveKey(item, col.id);
                let displayedText = resolveTableCellText({row: item, column: col, value: rawValue, timeZone: columnTimeZones[colIndex]});
                if (col.numericFormat && rawValue != null && rawValue !== "") {
                    displayedText = formatTableNumber(rawValue, col.numericFormat);
                }
                const cellKey = `${rowIndex}-${col.id}`;
                let align = col.align;
                if (!align && col.numericFormat) {
                    align = "right";
                }
                const cellRules = matchingRules(item, formattingRules, "cell", col.id);
                rowArray.push({
                    id: cellKey,
                    align: align || "left",
                    displayedText: displayedText,
                    value: rawValue,
                    style: mergeStyles(cellRules),
                    className: mergeClassNames(cellRules),
                });
            }
            newPreparedData.push({
                cells: rowArray,
                style: rowStyle,
                className: rowClassName,
            });
        }
        return newPreparedData;
    }, [renderedCollection, columnsToUse, formattingRules, columnTimeZones]);

    const handleOpenFilter = () => setIsFilterOpen(true);
    const handleCloseFilter = () => setIsFilterOpen(false);

    const handleOpenSettings = () => setIsSettingsOpen(true);
    const handleCloseSettings = () => setIsSettingsOpen(false);

    const handleApplyFilters = (args) => {
        if (queryDisabled) return false;
        return events.onApplyFilter.execute(args);
    };

    const savePreferences = (updatedColumns, overrides = {}) => tablePreferences.save(sanitizeTablePreferences({
        version:1,
        ...tablePreferences.preferences,
        columns:updatedColumns,
        ...(sortColumnId ? {sort:{columnId:sortColumnId,direction:sortDirection}} : {}),
        ...overrides,
    }));
    const handleSaveColumnSettings = (updatedColumns, presentation = {}) => {
        const availableIds = new Set(availableColumns.map(column => column.id));
        const excludedColumns = configuredColumns.filter(column => !availableIds.has(column.id));
        const orderedColumns = updatedColumns.filter(column => availableIds.has(column.id));
        let nextIndex = 0;
        const nextColumns = configuredColumns.map(column => availableIds.has(column.id) ? orderedColumns[nextIndex++] : column);
        const nextPresentation = presentation.frozenColumnIds ? {
            ...presentation,
            frozenColumnIds: [...presentation.frozenColumnIds, ...excludedColumns.filter(column => column.sticky === 'left').map(column => column.id)],
        } : presentation;
        setConfiguredColumns(nextColumns);
        savePreferences(nextColumns,nextPresentation);
    };
    const handleColumnReorder = (sourceId, targetId) => {
        const from = configuredColumns.findIndex(column => column.id === sourceId);
        const to = configuredColumns.findIndex(column => column.id === targetId);
        if (from < 0 || to < 0 || from === to) return;
        if (String(configuredColumns[from].sticky || '').toLowerCase() !== String(configuredColumns[to].sticky || '').toLowerCase()) return;
        const next = [...configuredColumns];
        next.splice(to, 0, next.splice(from, 1)[0]);
        handleSaveColumnSettings(next);
    };
    const handleResetSettings = () => {
        tablePreferences.reset();
        setConfiguredColumns(initConfiguredColumns(resolvedColumns));
        setSortColumnId(initialSortColumnId);setSortDirection(initialSortDirection);
    };

    const handleSort = (columnId) => {
        if (queryDisabled) return;
        let newDirection = "asc";
        if (sortColumnId === columnId) {
            newDirection = sortDirection === "asc" ? "desc" : "asc";
        }
        if (
            String(dataSource?.sortMode || '').toLowerCase() === 'server'
            && !requestServerTableSort({dataSource, handlers, columnId, direction: newDirection, onApplySort})
        ) {
            return;
        }
        setSortColumnId(columnId);
        setSortDirection(newDirection);
        savePreferences(configuredColumns,{sort:{columnId,direction:newDirection}});
    };

    const rowSlots = tableRowSlots(listPage ? {...container.table, minRows: 0, rowHeight: 56} : container.table, renderedCollection.length);
    const backfillCount = rowSlots.minRows > 0 && !loading && !error ? Math.max(rowSlots.blanks, renderedCollection.length === 0 ? 1 : 0) : tableBackfillCount(pagingSize, renderedCollection.length, loading);

    const tableTitle = container?.table?.title || "";
    handlers["table"] = {
        openSetting: handleOpenSettings,
    };
    handlers["dataSource"]["openFilter"] = handleOpenFilter;

    const tableDisplayWidth = tableSurfaceWidth(container.table, sizedVisibleColumns, availableWidth);
    const toolbarConfig = container?.table?.toolbar || {};
    const targetingCatalog = catalogPresentation &&
        toolbarConfig.className?.split(/\s+/).includes('forge-targeting-catalog-toolbar');
    const emptyState = container?.table?.emptyState;
    const resolvedEmptyState = resolveTableEmptyState(emptyState, currentFilter);
    const showEmptyState = shouldRenderTableEmptyState({
        emptyState: resolvedEmptyState,
        collection: sortedCollection,
        loading,
        error,
    });
    const replaceTable = showEmptyState && (resolvedEmptyState.keepHeaders !== true || !!renderRows);
    const primaryToolbarItems = filterEmptyStateToolbarItems(
        tablePrimaryToolbarItems(toolbarItems.filter(item => item.placement !== 'header')),
        resolvedEmptyState,
        showEmptyState,
    );
    const loadingMode = tableLoadingMode({loading, error, rowCount: sortedCollection.length});

    const continuousPaging = listPage && pagingEnabled && !clientPagination && !dataSource?.paging?.aggregate;
    const listPageRef = useRef(listPage);
    useEffect(() => {
        if (listPageRef.current && !listPage && context.signals.control?.peek()?.appended) handlers.dataSource.setPage(1);
        listPageRef.current = listPage;
    }, [listPage, context, handlers]);
    const loadNextRows = (retry = false) => {
        const state = context.signals.control?.peek() || {};
        const input = context.signals.input?.peek() || {};
        if (!continuousPaging || queryDisabled || state.loading || state.inactive || input.fetch || input.refresh || state.error && !retry) return;
        const rows = context.signals.collection?.peek() || [];
        const info = context.signals.collectionInfo?.peek() || {};
        const page = resolvePaginationState({info, inputPage: info.currentPage || info.page, loadedRowCount: rows.length});
        if (state.loaded !== true && !retry || !rows.length || !canNavigateNext(page)) return;
        handlers.dataSource.setPage(page.currentPage + 1, {append: true, ...(retry ? {cache: {bypassCache: true}} : {})});
    };
    const appending = listPage && context.signals.control?.value?.appending === true
        && !(context.signals.input?.value?.fetch && !context.signals.input?.value?.appendPage);

    useEffect(() => {
        const scroller = scrollRef.current;
        if (!scroller || replaceTable) {
            setHorizontalOverflow({left: false, right: false, cueTop: null});
            return undefined;
        }
        const windowId = context?.identity?.windowId;
        const viewSignal = windowId ? getViewSignal(windowId) : null;
        const scrollKey = container?.id || 'table';
        let wasVisible = false;
        let remembered = viewSignal?.peek?.()?.tableScroll?.[scrollKey] || { left: 0, top: 0 };
        const rememberScroll = () => {
            if (!scroller.getClientRects().length || !wasVisible) return;
            remembered = { left: scroller.scrollLeft, top: scroller.scrollTop };
            if (viewSignal) {
                const previous = viewSignal.peek() || {};
                const saved = previous.tableScroll?.[scrollKey];
                if (saved?.left !== remembered.left || saved?.top !== remembered.top) {
                    viewSignal.value = { ...previous, tableScroll: { ...previous.tableScroll, [scrollKey]: remembered } };
                }
            }
        };
        const update = () => {
            const visible = scroller.getClientRects().length > 0 && scroller.clientWidth > 0;
            if (visible && !wasVisible) {
                scroller.scrollLeft = remembered.left;
                scroller.scrollTop = remembered.top;
            }
            wasVisible = visible;
            const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
            const wrapperRect = tableRef.current?.getBoundingClientRect?.();
            const scrollRect = scroller.getBoundingClientRect?.();
            const next = {
                left: scroller.scrollLeft > 2,
                right: scroller.scrollLeft < maxLeft - 2,
                cueTop: wrapperRect && scrollRect
                    ? Math.round((scrollRect.top - wrapperRect.top) + scrollRect.height / 2)
                    : null,
            };
            if (continuousPaging && visible && scroller.clientHeight > 0
                && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 112) loadNextRows();
            setHorizontalOverflow((previous) => (
                previous.left === next.left && previous.right === next.right && previous.cueTop === next.cueTop ? previous : next
            ));
        };
        update();
        scroller.addEventListener('scroll', rememberScroll, {passive: true});
        scroller.addEventListener('scroll', update, {passive: true});
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
        observer?.observe(scroller);
        if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild);
        return () => {
            scroller.removeEventListener('scroll', rememberScroll);
            scroller.removeEventListener('scroll', update);
            observer?.disconnect();
        };
    }, [replaceTable, resolvedTableWidth, columnsToUse.length, renderedCollection.length, continuousPaging, loading, error, queryDisabled, context]);

    const scrollTableHorizontally = (direction) => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        scroller.scrollTo({
            left: scroller.scrollLeft + direction * Math.max(240, scroller.clientWidth * 0.72),
            behavior: 'smooth',
        });
    };

    const info = toolbarContext.handlers.dataSource.getCollectionInfo?.() || {};
    const selectedCount=context.signals.selection?.value?.selection?.length || 0;
    const countParts=collectionCountParts(info,sortedCollection,{properties:{pluralLabel:container.title || 'records',singularLabel:container.title || 'record'}});
    const summaryLabel = loading && !appending ? 'Loading rows…' : error && !appending ? 'Rows could not be loaded' : <>Summary: <span data-forge-value-type="number">{countParts.count}</span> {countParts.label}{selectedCount?<>{' · '}<span data-forge-value-type="number">{selectedCount}</span> selected</>:''}</>;
    const hasSummaryBindings = columns.some(column => column.cellProperties?.summary?.field);
    const summaryRenderer = sharedDesignSystem && typeof renderSummaryCell === 'function' ? renderSummaryCell
        : hasSummaryBindings ? ({column}) => {
            const binding = column.cellProperties?.summary;
            if (!binding?.field) return null;
            const summaryContext = resolveChildContext(context, binding.dataSourceRef);
            const value = resolveSelector(summaryContext?.signals?.metrics?.value, binding.field);
            if (value == null || value === '') return null;
            return formatDisplayValue(value, binding.format || column.format || 'raw');
        } : null;
    const columnSummary = summaryRenderer && !renderRows && !showEmptyState;
    const TableScrollArea = sharedDesignSystem ? ScrollArea : 'div';
    const emptyPanel = showEmptyState && <TableEmptyState context={context} config={resolvedEmptyState}/>;
    const footerPagination = footerPager && <PaginationBar context={toolbarContext}
        disabled={queryDisabled || context.signals.control?.value?.inactive
            || toolbarItemShouldDisable(footerPager, context, pagerReadOnly)}
        pageSize={pagingSize} pageSizeOptions={pagination?.pageSizeOptions}/>;
    const nativeToolbar = !listPage && <div
        className={targetingCatalog ? toolbarConfig.className : `basic-table-filterbar${(tablePreferences.preferences?.density || toolbarConfig.density) === 'compact' ? ' is-compact' : ''}${toolbarConfig.className ? ` ${toolbarConfig.className}` : ''}`}
        style={toolbarConfig.style || undefined}
    >
        <Toolbar
            context={toolbarContext}
            queryDisabled={queryDisabled}
            toolbarItems={primaryToolbarItems}
            leftContent={toolbarActions}
            centerContent={!footerPagers.length && (!catalogPresentation || (pagingEnabled && (collection.length >= pagingSize || Number(context?.signals?.input?.value?.page || 1) > 1 || Number(context?.signals?.input?.value?.offset || 0) > 0))) && <PaginationBar context={toolbarContext} disabled={queryDisabled} pagingEnabled={!!pagingEnabled && pagingSize > 0} pageSize={pagingSize} pageSizeOptions={pagination?.pageSizeOptions}/>}
            className={targetingCatalog ? "forge-report-targeting-toolbar" : "has-table-navigation"}
            exportRows={sortedCollection}
            exportPageRows={renderedCollection}
            exportColumns={exportColumns}
            density={tablePreferences.preferences?.density || toolbarConfig.density}
            layout={targetingCatalog ? undefined : toolbarConfig.layout}
        />
    </div>;
    const tableSurface = (
        <div
            className={`basic-table-wrapper${catalogPresentation ? ' is-catalog-presentation' : ''}${!catalogPresentation && container.table?.fullWidth !== true && !container.table?.width ? ' is-content-width' : ''}${rowSlots.rowHeight ? ' has-fixed-row-slots' : ''}${String(effectiveDensity || '').toLowerCase() === 'compact' ? " is-compact-density" : ""}${loadingMode === 'refresh' ? " is-refreshing" : ""}${showEmptyState ? " has-metadata-empty-state" : ""}${horizontalOverflow.left ? " has-table-overflow-left" : ""}${horizontalOverflow.right ? " has-table-overflow-right" : ""}`}
            style={{
                flex: sizingMode === 'fill' && !rowSlots.rowHeight ? '0 1 auto' : '0 0 auto',
                width: catalogPresentation || listPage ? '100%' : tableDisplayWidth,
                boxSizing: "border-box",
                '--forge-table-available-height': availableHeight ? `${availableHeight}px` : undefined,
                '--forge-table-row-height': rowSlots.rowHeight ? `${rowSlots.rowHeight}px` : undefined,
            }}
            ref={tableRef}
        >
            {!targetingCatalog && nativeToolbar}

            {tablePreferences.error ? <div className="forge-table-preference-error" role="alert">Table preferences could not be loaded or saved. Changes may not survive reload.</div> : null}

            {replaceTable ? emptyPanel : (
                <TableScrollArea aria-busy={sharedDesignSystem && loading || undefined} className={`basic-table-scroll${renderRows ? ' has-responsive-cards' : ''}`} ref={scrollRef} tabIndex={0} aria-label="Table data; scroll horizontally for more columns">
                    {renderRows ? renderRows({
                        rows: renderedCollection,
                        columns: columnsToUse,
                        context: toolbarContext,
                        columnHandlers: columnsHandlers,
                        onRowClick: events.onRowSelect.execute,
                    }) : (
                    <Table className="bp6-html-table" style={{width: catalogPresentation ? '100%' : resolvedTableWidth, minWidth: catalogPresentation ? '100%' : resolvedTableWidth, tableLayout: catalogPresentation ? 'auto' : 'fixed'}}
                    caption={tableTitle}
                    columnTracks={trailingSpace ? <colgroup>{trailingSpace.widths.map((width,index)=><col key={columnsToUse[index].id || index} style={{width}}/>)}{fillerWidth>0 ? <col style={{width:fillerWidth}}/> : null}</colgroup> : null}
                    heading={<TableHeader
                        fillerWidth={fillerWidth}
                        context={context}
                        columnHandlers={columnsHandlers}
                        filteredRows={showEmptyState || displayedCollection !== collection ? displayedCollection : undefined}
                        onColumnReorder={listPage && !queryDisabled ? handleColumnReorder : undefined}
                        columnReorderRegions={Object.fromEntries(configuredColumns.map(column => [column.id, String(column.sticky || '').toLowerCase()]))}
                        columns={columnsToUse}
                        sortConfig={{ onSort: handleSort, sortColumnId, sortDirection, disabled: queryDisabled }}
                    />}
                    body={<TableBody
                        emptyPanel={emptyPanel}
                        fillerWidth={fillerWidth}
                        fixedRowHeight={rowSlots.rowHeight}
                        context={context}
                        collection={renderedCollection}
                        preparedData={preparedData}
                        columns={columnsToUse}
                        events={events}
                        columnsHandlers={columnsHandlers}
                        backfillCount={showEmptyState ? 1 : backfillCount}
                        loading={loading}
                        error={error}
                        rowSkeletons={sharedDesignSystem}
                        appending={appending}
                        enforceColumnSize={enforceColumnSize}
                        onShowFullContent={handleShowFullContent}
                    />}
                    summary={columnSummary && <TableSummary columns={columnsToUse} rows={sortedCollection} info={info} label={summaryLabel} renderCell={summaryRenderer} ready={!loading && !error} fillerWidth={fillerWidth}/>}
                    />
                    )}
                </TableScrollArea>
            )}
            {!listPage && footerPagination && <div className="basic-table-footer">
                {footerPagination}
            </div>}

            {!sharedDesignSystem && loadingMode === 'refresh' ? (
                <div className="table-refresh-indicator" role="status" aria-live="polite">
                    <Spinner size={14} />
                    <span>Refreshing rows…</span>
                </div>
            ) : null}

            {/* Dialog for Full Cell Content */}
            <FullContentDialog
                isOpen={isDialogOpen}
                onClose={() => setIsDialogOpen(false)}
                content={popupContent}
            />

            {/* Filter Dialog */}
            <FilterDialog
                presentation={listPage ? 'drawer' : 'dialog'}
                context={context}
                isOpen={isFilterOpen}
                onClose={handleCloseFilter}
                filterSets={filterSets}
                clearAppliedCount={clearAppliedCount}
                queryDisabled={queryDisabled}
                onApplyFilters={handleApplyFilters}
                filter={handlers.dataSource.peekFilter()}
            />

            {/* Settings Dialog */}
            <SettingsDialog
                presentation={listPage ? 'drawer' : 'dialog'}
                isOpen={isSettingsOpen}
                onClose={handleCloseSettings}
                columns={availableColumns}
                baseColumns={availableDefaults}
                savedViews={container.table?.savedViews ? savedViews : undefined}
                density={effectiveDensity === 'compact' ? 'compact' : 'normal'}
                onSaveColumnSettings={handleSaveColumnSettings}
                onResetColumns={handleResetSettings}  // Pass the reset handler
            />
        </div>
    );
    if (!listPage) return targetingCatalog ? <div className="forge-targeting-catalog">
        {nativeToolbar}
        {tableSurface}
    </div> : tableSurface;
    const pageItems = primaryToolbarItems.filter(item => item.placement === 'actions' || (item.type !== 'refresh' && item.id !== 'refresh')).map(item => {
        if (item.intent === 'primary' && item.label && item.hideLabel !== true) return {...item, hideLabel: false, icon: ['add', 'plus', 'lucide:plus'].includes(item.icon) ? undefined : item.icon};
        if (item.appearance === 'starred-toggle' || item.type === 'quickSearch') return {...item, align: 'right'};
        if (['settings','filterList'].includes(item.id)) return {...item, align: 'right', appearance: 'minimal', tooltip: item.id === 'filterList' ? 'Filter view' : item.tooltip, icon: item.id === 'settings' ? 'lucide:sliders-horizontal' : 'lucide:funnel'};
        return item;
    }).sort((left,right)=>{
        const order=item=>item.appearance==='starred-toggle'||isSegmentedToolbarItem(item)?1:item.id==='settings'?2:item.id==='filterList'?3:item.type==='quickSearch'?4:0;
        return order(left)-order(right);
    });
    const headerItems = toolbarItems.filter(item => item.placement === 'header');
    const filterChips = appliedFilters.length ? appliedFilters.map(field => {
        const values = Array.isArray(currentFilter[field.id]) ? currentFilter[field.id] : [currentFilter[field.id]];
        const options = Array.isArray(field.options) ? field.options : [];
        const label = values.length > 1 ? `${values.length} Selected` : options.find(option => String(option.value) === String(values[0]))?.label ?? String(values[0]);
        return <RemovableChip key={field.id} className="forge-list-page__filter-chip"
            category={field.label || field.id} label={label} disabled={queryDisabled}
            removeLabel={`Remove ${field.label || field.id} filter`}
            onRemove={() => {const next = {...currentFilter}; delete next[field.id]; handleApplyFilters({...activeFilterSet, filter: next});}}/>;
    }) : null;
    return <ListPagePattern title={container.title || tableTitle || 'Records'}
        style={availableHeight ? {maxHeight: availableHeight} : undefined}
        filters={filterChips}
        period={headerItems.length ? <Toolbar context={toolbarContext} toolbarItems={headerItems}/> : null}
        actions={<Toolbar context={toolbarContext} toolbarItems={pageItems} leftContent={toolbarActions} className="forge-list-page__actions" exportRows={sortedCollection} exportPageRows={renderedCollection} exportColumns={exportColumns}/>}
        summary={(!columnSummary || footerPager || error && appending) ? <div className="forge-list-page__summary">
            {!columnSummary && <span role="status" aria-live="polite">{summaryLabel}</span>}
            {footerPagination}
            {error && appending && <Button variant="ghost" onClick={() => loadNextRows(true)}>Retry loading rows</Button>}
        </div> : null}>
        {tableSurface}
    </ListPagePattern>;
};

export default Basic;
