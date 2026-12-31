import {useForgeTheme, usesSharedDesignSystem} from '../../ThemeBoundary.jsx';
import UnifiedIcon from '../../Icon.jsx';
import Popover from '../../Popover.jsx';
import NativeControlTarget from '../../../runtime/NativeControlTarget.jsx';
import RegisteredPopover from '../../RegisteredPopover.jsx';
import {DropdownOptionText} from '../../DropdownMenu.jsx';
import WidgetRenderer from '../../../runtime/WidgetRenderer.jsx';
import {isSelectWithOptionsSource} from '../../../runtime/optionsFetch.js';
import {isSegmentedToolbarItem} from '../tableToolbarLayout.js';
import {useTableActionDrawer} from '../TableActionDrawer.jsx';
import AnchoredSubmenu from '../../AnchoredSubmenu.jsx';
import {validateWidgetControlValue} from '../../../core/ui/controlActions.js';
import {actionIconOnly, actionAccessibleName} from './actionPresentation.js';
import {useWorkspacePresentation, workspaceToolbarItem} from '../../../core/context/WorkspacePresentation.jsx';

import React, {useMemo} from 'react';
import ForgeButton from '../../Button.jsx';
import ForgeIcon from '../../Icon.jsx';
import {Button, Checkbox, Menu, MenuItem, Switch, Tooltip} from '@blueprintjs/core';
import { useSignals } from '@preact/signals-react/runtime';
import QuickFilterInputs from './QuickFilterInputs.jsx';
import QuickFilterToggle from './QuickFilterToggle.jsx';
import QuickSearch from './QuickSearch.jsx';
import RefreshAction from './RefreshAction.jsx';
import PaginationBar from './PaginationBar.jsx';
import "./Toolbar.css";
import { useControlEvents, useToolbarControlEvents } from '../../../hooks/event.js';
import { DateRangePresetInput } from '../../../packs/blueprint/index.jsx';
import {toolbarDateRangePresetField} from '../../../packs/blueprint/dateRangePreset.js';
import {dispatchToolbarSelectChange, toolbarSelectLabel} from './toolbarSelect.js';
import {resolveSelector, setSelector} from '../../../utils/selector.js';
import {evaluatePlainVisibleWhen,trackVisibleWhen} from '../../visibleWhen.js';
import {toolbarBooleanField, toolbarBooleanValue, updateToolbarBoolean} from './toolbarBoolean.js';
import {downloadTableExport, tableExportColumns, tableExportFormats, tableExportRows} from './tableExport.js';
import {readTableExportFiltered, readTableExportSelection} from './tableExportSelection.js';
import {editableCollectionRows} from '../../primitives/editableCollectionModel.js';
import {formatDataSourceError} from '../../../utils/dataSourceError.js';
import DisabledActionShell from '../../DisabledActionShell.jsx';
import {anchoredPopoverProps, menuTriggerMinWidthModifier} from '../../anchoredPopoverProps.js';

function sanitizeTestID(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function toolbarItemTestID(item) {
    const explicit =
        item?.testID ??
        item?.testId ??
        item?.dataTestID ??
        item?.dataTestId;
    if (explicit) return String(explicit);
    const itemID = sanitizeTestID(item?.id);
    return itemID ? `toolbar-btn-${itemID}` : undefined;
}

export function toolbarItemIcon(icon) {
    const normalized = String(icon || '').trim().toLowerCase();
    if (normalized.startsWith('lucide:')) return <ForgeIcon name={normalized}/>;
    if (normalized === 'pdf' || normalized === 'document-pdf') {
        return <span className="forge-toolbar-pdf-icon" aria-hidden="true">PDF</span>;
    }
    return normalized ? <ForgeIcon name={normalized}/> : undefined;
}

export function toolbarItemLabel(item = {}) {
    return actionIconOnly(item) ? null : (item.label || "");
}

export function toolbarDisabledWrapperProps(item = {}, disabled = false) {
    if (!disabled) return {};
    const label = item.ariaLabel || item.tooltip || item.label || item.id;
    return {title: item.tooltip || item.label || item.id, 'aria-label': label, tabIndex: 0};
}

export function toolbarStatusValue(item = {}, form = {}, dirty = false) {
    if (dirty && item.dirtyValue !== undefined) return String(item.dirtyValue ?? '');
    const field = item.dataField || item.field || item.bind || item.id;
    const value = field && form?.[field] !== undefined ? form[field] : item.value;
    return value == null ? '' : String(value);
}

export function toolbarStatusShouldRender(item = {}, value = '') {
    return item?.properties?.hideWhenEmpty !== true || String(value || '').trim() !== '';
}

export function toolbarStatusAppearance(item = {}, form = {}) {
    const properties = item?.properties || {};
    const field = properties.appearanceField || item.appearanceField;
    const appearanceMap = properties.appearanceMap || item.appearanceMap || {};
    const state = field ? resolveSelector(form, field) : undefined;
    const candidate = appearanceMap?.[state] || item.appearance || item.intent || 'muted';
    const normalized = String(candidate || 'muted').trim().toLowerCase();
    return ['success', 'danger', 'error', 'warning', 'muted'].includes(normalized) ? normalized : 'muted';
}

export function clearToolbarStatusValue(signal, field, expectedValue) {
    if (!signal || !field) return false;
    const current = signal.peek?.() || signal.value || {};
    if (String(resolveSelector(current, field) ?? '') !== String(expectedValue ?? '')) return false;
    signal.value = setSelector(current, field, '');
    return true;
}

function toolbarItemVisibility(item, ctx, dynamicVisible) {
    // An explicit hide rule takes precedence over a list's disabled placeholder.
    if (item.hiddenWhen && evaluatePlainVisibleWhen(item.hiddenWhen, ctx)) return 'hidden';
    if (dynamicVisible === false || (item.visibleWhen && !evaluatePlainVisibleWhen(item.visibleWhen, ctx))) return 'unavailable';
    return 'visible';
}

export function toolbarItemShouldRender(item = {}, context, dynamicVisible = true) {
    if (dynamicVisible === false) return false;
    const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
    return toolbarItemVisibility(item, ctx, dynamicVisible) === 'visible';
}

export function toolbarItemShouldDisable(item = {}, context, dynamicReadonly = false) {
    const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
    return item.disabled === true
        || item.enabled === false
        || item.readOnly === true
        || dynamicReadonly === true
        || (item.disabledWhen ? evaluatePlainVisibleWhen(item.disabledWhen, ctx) : false)
        || (item.readOnlyWhen ? evaluatePlainVisibleWhen(item.readOnlyWhen, ctx) : false);
}

export function toolbarHasSelection(selectionState = {}) {
    const selectedRows = Array.isArray(selectionState?.selection) ? selectionState.selection : [];
    return selectedRows.length > 0 || !!selectionState?.selected;
}

export function collectionCountParts(info = {}, rows = [], item = {}) {
    const loadedRows = Array.isArray(rows) ? rows.length : 0;
    const candidate = Number(info?.totalCount ?? info?.recordCount ?? info?.cnt);
    const count = Number.isSafeInteger(candidate) && candidate >= 0 && !(candidate === 0 && loadedRows > 0) ? candidate : loadedRows;
    const properties = item?.properties || {};
    const label = count === 1 ? properties.singularLabel || 'item' : properties.pluralLabel || 'items';
    return {count:count.toLocaleString('en-US'),label};
}

export function collectionCountValue(info = {}, rows = [], item = {}) {
    const {count,label}=collectionCountParts(info,rows,item);
    return `${count} ${label}`;
}

function CollectionCountStatus({item, context, align}) {
    useSignals();
    const sharedDesignSystem=usesSharedDesignSystem(useForgeTheme());
    const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
    const rows = ctx?.signals?.collection?.value || [];
    const info = ctx?.handlers?.dataSource?.getCollectionInfo?.() || {};
    const parts=collectionCountParts(info,rows,item);
    const value = sharedDesignSystem ? <><span data-forge-value-type="number">{parts.count}</span> {parts.label}</> : collectionCountValue(info, rows, item);
    const spanStyle = align === 'right' ? {marginLeft: 10} : {marginRight: 10};
    return <span className="forge-toolbar-status is-muted" style={{...spanStyle, ...(item.style || {})}} role="status" aria-live="polite">{value}</span>;
}

function ToolbarStatus({item, context, align}) {
    useSignals();
    const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
    const form = item.scope === 'windowForm'
        ? (ctx?.handlers?.dataSource?.peekWindowFormData?.() || ctx?.signals?.windowForm?.value || {})
        : (ctx?.handlers?.dataSource?.peekFormData?.() || ctx?.signals?.form?.value || {});
    const isDirty = ctx?.signals?.formStatus?.value?.dirty === true;
    const value = toolbarStatusValue(item, form, isDirty);
    const appearance = toolbarStatusAppearance(item, form);
    const field = item.dataField || item.field || item.bind || item.id;
    const dismissAfterMs = Math.max(0, Number(item?.properties?.dismissAfterMs || 0) || 0);
    React.useEffect(() => {
        if (!dismissAfterMs || !String(value || '').trim()) return undefined;
        const signal = item.scope === 'windowForm' ? ctx?.signals?.windowForm : ctx?.signals?.form;
        const timer = setTimeout(() => clearToolbarStatusValue(signal, field, value), dismissAfterMs);
        return () => clearTimeout(timer);
    }, [ctx, dismissAfterMs, field, item.scope, value]);
    if (!toolbarStatusShouldRender(item, value)) return null;
    const spanStyle = align === 'right' ? {marginLeft: 10} : {marginRight: 10};
    return (
        <span
            className={`forge-toolbar-status is-${appearance}${item.className ? ` ${item.className}` : ''}`}
            style={{...spanStyle, ...(item.style || {})}}
            role="status"
            aria-live={item?.properties?.['aria-live'] || item?.ariaLive || 'polite'}
        >
            {item.label ? <strong>{item.label}:</strong> : null}
            {value}
        </span>
    );
}

// Keep export work mounted outside either popover. Closing a menu must not
// cancel the existing deferred download or discard its error announcement.
function TableExportOwner({context, item, disabled = false, rows = [], columns = [], children}) {
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    item = workspaceToolbarItem(item, useWorkspacePresentation());
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const busyRef = React.useRef(false);
    const mountedRef = React.useRef(true);
    const timerRef = React.useRef(null);
    const completionRef = React.useRef(null);
    const requestRef = React.useRef(null);
    const properties = item.properties || {};
    const hasSelection = () => properties.preferSelection === true
        && (properties.selectionRead || properties.filteredRead)
        && editableCollectionRows(context.signals?.selection?.value || {}).length > 0;
    const checked = hasSelection();
    const read = checked ? properties.selectionRead : properties.filteredRead;
    const visibleColumns = tableExportColumns(columns);
    const currentRef = React.useRef(null);
    currentRef.current = {disabled, visibleColumns};
    React.useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            requestRef.current?.abort();
            if (timerRef.current != null) clearTimeout(timerRef.current);
            timerRef.current = null;
            busyRef.current = false;
            completionRef.current?.({status:'cancelled'});completionRef.current=null;
        };
    }, []);
    const formats = tableExportFormats(properties.formats);
    const exportDisabled = disabled || busy || (!read && rows.length === 0) || visibleColumns.length === 0;
    const runExport = (format,strict=false) => {
        if (busyRef.current || exportDisabled) return false;
        busyRef.current = true;
        setBusy(true);
        setError('');
        return new Promise((resolve,reject)=>{completionRef.current=resolve;timerRef.current = setTimeout(async () => {
            timerRef.current = null;
            try {
                const limits = {maxRows: properties.maxRows, maxCells: properties.maxCells, maxBytes: properties.maxBytes};
                let data = rows;
                if (read) {
                    const request = new AbortController();
                    requestRef.current = request;
                    const eligible = () => {
                        const latest = currentRef.current;
                        return mountedRef.current && !latest.disabled && toolbarItemShouldRender(item, context)
                            && !toolbarItemShouldDisable(item, context) && (checked || !hasSelection())
                            && latest.visibleColumns.length === visibleColumns.length
                            && latest.visibleColumns.every((column, index) => column.id === visibleColumns[index].id);
                    };
                    const readExport = checked ? readTableExportSelection : readTableExportFiltered;
                    data = await readExport({
                        context, spec: read, columns: visibleColumns, limits, signal: request.signal, eligible,
                    });
                    if (!data) throw new Error(checked
                        ? 'Selection or access changed. Select the records again to export.'
                        : 'Filters or access changed. Run the export again.');
                }
                downloadTableExport({
                    rows: data,
                    columns: visibleColumns,
                    format,
                    filename: properties.filename || item.id || 'table-export',
                    limits,
                });
                resolve({status:'download_requested'});
            } catch (cause) {
                if (mountedRef.current) setError(formatDataSourceError(cause) || 'Export could not be created.');
                if(strict)reject(cause);else resolve({status:'failed'});
            } finally {
                requestRef.current?.abort();
                requestRef.current = null;
                completionRef.current=null;busyRef.current = false;
                if (mountedRef.current) setBusy(false);
            }
        }, 0);});
    };
    return children({item, formats, exportDisabled, busy, error, runExport, sharedDesignSystem});
}

function tableExportMenuItems({context, item, formats, busy, runExport, showIcons}, close) {
    return formats.map(format => <NativeControlTarget key={format} context={context} item={{id:`${item.id}:${format}`,type:'button',label:format.toUpperCase()}} disabled={busy} actions={{click:()=>{close();return runExport(format,true);}}}><MenuItem
        text={format.toUpperCase()}
        icon={showIcons ? <UnifiedIcon name={format === 'xlsx' ? 'th' : 'document'}/> : undefined}
        disabled={busy}
        onClick={() => {close();return runExport(format);}}
    /></NativeControlTarget>);
}

function toolbarSubmenuPopover() {
    const props = anchoredPopoverProps({placement: 'right-start', popoverClassName: 'forge-dropdown-menu',
        modifiersCustom: [menuTriggerMinWidthModifier]});
    props.modifiers.flip.options = {...props.modifiers.flip.options,
        altAxis: false, fallbackPlacements: ['left-start', 'bottom-start', 'top-start']};
    return {...props, usePortal: false, enforceFocus: false, autoFocus: false, hoverCloseDelay: 300};
}

function toolbarMenuState(item, context, stateEvents, hasSelection, guarded, disabled) {
    if (guarded) {
        const guardContext = item.dataSourceRef ? context.Context(item.dataSourceRef) : context;
        for (const condition of [item.visibleWhen, item.hiddenWhen, item.disabledWhen, item.readOnlyWhen]) {
            trackVisibleWhen(condition, guardContext);
        }
    }
    const eventVisible = stateEvents?.onVisible?.() ?? true;
    const visible = eventVisible && (!guarded || toolbarItemShouldRender(item, context, eventVisible));
    if (!visible) return {visible, unavailable: true};
    const readOnly = stateEvents?.onReadonly?.() ?? false;
    const needsSelection = item.enableWhenSelection === true || item.requiresSelection === true;
    const unavailable = disabled || item.disabled === true || readOnly || (needsSelection && !hasSelection)
        || (guarded && toolbarItemShouldDisable(item, context, readOnly));
    return {visible, unavailable};
}

function ToolbarDrawerFields({branch, context, owner, choose, pending, requireSelection, query}) {
    useSignals();
    const hasSelection = toolbarHasSelection(context.signals?.selection?.value || {});
    const branchEvents = useToolbarControlEvents(context, [branch])[branch.id];
    const {visible, unavailable} = toolbarMenuState(branch, context, branchEvents?.stateEvents, hasSelection,
        true, pending || (requireSelection && !hasSelection));
    return <DrawerFieldMenu context={context} items={visible ? branch.menuItems : []} source={visible ? branch.menuItemsFrom : null} owner={owner}
        hasSelection={hasSelection} disabled={unavailable} enforceGuards choose={choose} query={query}/>;
}

export function DrawerFieldMenu({query, ...props}) {
    return <Menu className="forge-drawer-options" aria-label="Available fields">
        <ToolbarMenuItems {...props} textOnly searchTerm={query.trim().toLowerCase()}/>
    </Menu>;
}

function exportSubmenuAppearance(className) {
    return {
        className: ['forge-toolbar-export-submenu', className].filter(Boolean).join(' '),
        labelElement: <UnifiedIcon name="lucide:chevron-right"/>,
    };
}

const emptyMenuItems = [];
const menuLabelOrder = new Intl.Collator(undefined, {sensitivity: 'base', numeric: true});
const compareMenuItems = (a, b) => (Number(a.menuPriority) || 0) - (Number(b.menuPriority) || 0)
    || menuLabelOrder.compare(a.label || a.id, b.label || b.id);

function bindMenuItems(items, source, rows) {
    if (!source) return items;
    const ids = new Set(items.map(item => item.id));
    const bound = [...items];
    for (const row of Array.isArray(rows) ? rows : []) {
        if (typeof row?.id !== 'string' || !row.id.trim() || ids.has(row.id) ||
            typeof row.label !== 'string' || !row.label.trim()) continue;
        ids.add(row.id);
        const args = [row.id, typeof row.value === 'string' ? row.value : row.id];
        bound.push({id: row.id, label: row.label, icon: typeof row.icon === 'string' ? row.icon : undefined,
            tooltip: typeof row.tooltip === 'string' ? row.tooltip : undefined,
            menuPriority: Number.isSafeInteger(row.priority) ? row.priority : 0, disabled: row.disabled === true,
            on: source.on?.map(event => ({...event, args: [...(event.args || []), ...args]}))});
    }
    return bound.sort(compareMenuItems);
}

function hasToolbarMenuItems(item) {
    return item.menuItems?.length > 0 || !!item.menuItemsFrom;
}

export function ToolbarMenuItems({context, items = emptyMenuItems, source, owner, close, hasSelection, enforceGuards, disabled,
    textOnly, choose, requireSelection, returnFocus, searchTerm, invokeField,
    alphabetical = false, additionalItems = emptyMenuItems, exportState}) {
    useSignals();
    const descriptionPrefix = React.useId();
    const drawer = useTableActionDrawer();
    const rows = source?.field ? resolveSelector(context.signals?.windowForm?.value, source.field) : undefined;
    const menuItems = useMemo(() => bindMenuItems(items, source, rows), [items, source, rows]);
    const menuEvents = useToolbarControlEvents(context, menuItems);
    const options = menuItems.map((item, index) => {
        const {events, stateEvents} = menuEvents[item.id] ?? {};
        const hasChildren = hasToolbarMenuItems(item);
        const {visible, unavailable} = toolbarMenuState(item, context, stateEvents, hasSelection,
            enforceGuards || !!source || hasChildren, disabled);
        if (!visible) return null;
        const label = item.label || item.id;
        if (searchTerm && !String(label).toLowerCase().includes(searchTerm)) return null;
        const icon = !textOnly && item.icon ? <UnifiedIcon name={item.icon}/> : undefined;
        const id = `${owner}:${item.id}`;
        const nativeItem = {...item, id, type: 'button'};
        const description = item.properties?.description;
        const descriptionId = description ? `${descriptionPrefix}-${index}` : undefined;
        const text = description ? <DropdownOptionText label={label} description={description} descriptionId={descriptionId}/> : label;
        if (hasChildren && drawer && item.appearance === 'drawer' && !choose) {
            const open = () => {
                if (unavailable) return false;
                events?.onOpen?.();
                close?.();
                drawer.open({title: label, returnFocus,
                    renderFields: (selectField, pending, query) => <ToolbarDrawerFields branch={item}
                        context={context} owner={id} choose={selectField} pending={pending} requireSelection={requireSelection} query={query}/>});
                return true;
            };
            return <NativeControlTarget key={id} context={context} item={nativeItem} disabled={unavailable} actions={{click:open}}>
                <MenuItem tagName="button" text={label} icon={icon} disabled={unavailable} aria-haspopup="dialog"
                    title={item.tooltip || label} shouldDismissPopover={false} onClick={open}/>
            </NativeControlTarget>;
        }
        if (hasChildren) {
            const popoverProps = toolbarSubmenuPopover();
            if (events?.onOpen) popoverProps.onOpening = events.onOpen;
            const appearance = item.appearance === 'export' ? exportSubmenuAppearance(item.className) : {className: item.className};
            return <AnchoredSubmenu key={id} text={label} icon={icon} {...appearance} title={item.tooltip || label}
                openOnClick disabled={unavailable} popoverProps={popoverProps}
                submenuProps={{className: 'forge-toolbar-select-menu', 'aria-label': `${label} menu`}}>
                <ToolbarMenuItems context={context} items={item.menuItems} source={item.menuItemsFrom} owner={id} close={close}
                    hasSelection={hasSelection} enforceGuards disabled={unavailable} textOnly={textOnly}
                    choose={choose} requireSelection={requireSelection} returnFocus={returnFocus}/>
            </AnchoredSubmenu>;
        }

        const click = (event, handler) => {
            if (unavailable) return false;
            if (choose) return choose(label, isCurrent => invokeField ? invokeField(isCurrent) : handler?.(event));
            const result = handler?.(event);
            close?.();
            return result;
        };
        return <NativeControlTarget key={id} context={context} item={nativeItem}
            disabled={unavailable} actions={{click: ({event}) => click(event, events?.onClick?.operate || events?.onClick)}}>
            <MenuItem tagName={choose ? 'button' : undefined} text={text} icon={icon} disabled={unavailable} title={item.tooltip || label}
                aria-label={description ? label : undefined} aria-describedby={descriptionId}
                labelElement={choose ? <UnifiedIcon name="lucide:chevron-right"/> : undefined}
                shouldDismissPopover={!choose} onClick={event => click(event, events?.onClick)}/>
        </NativeControlTarget>;
    });
    if (searchTerm !== undefined && !options.some(Boolean)) return <li role="presentation" className="forge-drawer-option">
        <span role="status">{searchTerm ? 'No matching fields.' : 'No fields are available.'}</span>
    </li>;
    if (!alphabetical && !additionalItems.length && !exportState) return options;
    const entries = options.flatMap((element, index) => {
        const item = menuItems[index];
        return element ? [{label: item.label || item.id, menuPriority: source ? item.menuPriority : undefined, element}] : [];
    });
    entries.push(...additionalItems);
    if (exportState) {
        entries.push({
            label: exportState.item.label || 'Export',
            element: <TableExportSubmenu key={`export:${exportState.item.id}`}
                context={context} exportState={exportState} close={close}/>,
        });
    }
    if (alphabetical) entries.sort(compareMenuItems);
    return entries.map(({element}) => element);
}

// Both authored Actions menus and editable operation menus use the same exporter.
function TableExportSubmenu({context, exportState, close}) {
    const popoverProps = toolbarSubmenuPopover();
    return <MenuItem {...exportSubmenuAppearance()} text={exportState.item.label || 'Export'}
        disabled={exportState.exportDisabled}
        popoverProps={{...popoverProps,
            targetProps:{role:'menuitem',tabIndex:0,'aria-disabled':exportState.exportDisabled || undefined}}}
        submenuProps={{className:'forge-toolbar-select-menu','aria-label':`${exportState.item.label || 'Export'} formats`}}>
        {tableExportMenuItems({context, ...exportState}, close)}
    </MenuItem>;
}

export function TableExportControl({context, item, align, disabled = false, rows = [], columns = [], outlined = false}) {
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    return <TableExportOwner context={context} item={item} disabled={disabled} rows={rows} columns={columns}>{({item, formats, exportDisabled, busy, error, runExport}) => (
        <span key={`table-export-${item.id}-${align}`} className={`forge-toolbar-table-export ${align === 'right' ? 'is-aligned-right' : 'is-aligned-left'}`} aria-busy={busy || undefined}>
            <RegisteredPopover context={context} item={item} disabled={exportDisabled} renderContent={close=>(
                    <Menu className="forge-toolbar-select-menu" aria-label={`${item.label || 'Export'} formats`}>
                        {tableExportMenuItems({context, item, formats, busy, runExport, showIcons: !sharedDesignSystem}, close)}
                    </Menu>
                )}>
                <Button
                    type="button"
                    icon={sharedDesignSystem ? undefined : toolbarItemIcon(item.icon || 'export')}
                    rightIcon={sharedDesignSystem ? <UnifiedIcon name="lucide:chevron-down"/> : (actionIconOnly({...item, icon: item.icon || 'export'}) ? undefined : <UnifiedIcon name="caret-down"/>)}
                    className={['forge-toolbar-action', !sharedDesignSystem && actionIconOnly(item) ? 'is-icon-only' : '', outlined && 'forge-button forge-dropdown-trigger', item.className].filter(Boolean).join(' ')}
                    loading={busy}
                    disabled={exportDisabled}
                    aria-label={item.ariaLabel || item.tooltip || item.label || 'Export'}
                    title={sharedDesignSystem ? undefined : item.tooltip || item.label || 'Export'}
                >
                    {sharedDesignSystem ? item.label || 'Export' : toolbarItemLabel({...item, icon: item.icon || 'export'}) || ''}
                </Button>
            </RegisteredPopover>
            {error ? <span className="forge-toolbar-export-error" role="alert">{error}</span> : null}
        </span>
    )}</TableExportOwner>;
}

function isToolbarActionsMenu(item) {
    return (Array.isArray(item.menuItems) || item.menuItemsFrom) && (item.id === 'actions'
        || String(item.className || '').split(' ').includes('forge-list-page-actions-menu')
        || String(item.label || '').trim().toLowerCase() === 'actions');
}

const Toolbar = ({
                     context,
                     toolbarItems = [],
                     leftContent,
                     centerContent,
                     exportRows = [],
                     exportPageRows = [],
                     exportColumns = [],
                     density = '',
                     queryDisabled = false,
                     layout = '',
                     className = '',
                     style,
}) => {

    useSignals();

    const sharedDesignSystem=usesSharedDesignSystem(useForgeTheme());
    const workspace = useWorkspacePresentation();
    const toolbarEvents = useToolbarControlEvents(context, toolbarItems, exportRows);
    const { signals } = context;
    const { control, formStatus } = signals;
    const disabled = control.value?.inactive || false;
    const formDirty = formStatus?.value?.dirty === true;
    const selection = signals?.selection?.value || {};
    const hasSelection = toolbarHasSelection(selection);
    const rowsForExport = item => tableExportRows({
        filteredSortedRows: exportRows,
        pageRows: exportPageRows,
        scope: item?.properties?.scope,
        selection: item?.properties?.preferSelection === true ? editableCollectionRows(selection) : undefined,
        rowKey: context.handlers?.dataSource?.getUniqueKeyValue,
    });
    const admittedItem = item => toolbarItemShouldRender(item, context, toolbarEvents[item.id]?.stateEvents?.onVisible?.() ?? true);
    const listPageActions = sharedDesignSystem && className.split(' ').includes('forge-list-page__actions');
    const actionsMenu = listPageActions
        ? toolbarItems.find(item => isToolbarActionsMenu(item) && admittedItem(item)) : undefined;
    const externalActions = typeof leftContent === 'function';
    const menuExport = actionsMenu || externalActions ? toolbarItems.find(item => (item.type === 'tableExport' || item.widget === 'tableExport')
        && admittedItem(item)) : undefined;

    const renderToolbarItem = (item, align) => {
        item = workspaceToolbarItem(item, workspace);
        const guardContext=item.dataSourceRef?context.Context(item.dataSourceRef):context;
        [item.visibleWhen,item.hiddenWhen,item.disabledWhen,item.readOnlyWhen].forEach(guard=>trackVisibleWhen(guard,guardContext));
        const {events = {}, stateEvents} = toolbarEvents[item.id] || {};
        const isVisible = stateEvents?.onVisible ? stateEvents.onVisible() : true;
        const visibility = toolbarItemVisibility(item, guardContext || context, isVisible);
        const allowed = visibility === 'visible';
        const unavailablePrimary = visibility === 'unavailable' && listPageActions
            && (item.intent === 'primary' || item.variant === 'primary');
        if (!allowed && !unavailablePrimary) return null;
        if (unavailablePrimary) item = {...item, disabled: true,
            tooltip: item.tooltip || 'This action is unavailable with your current access.'};
        const isReadonly = stateEvents?.onReadonly ? stateEvents.onReadonly() : false;
        if (item.type === 'quickSearch') {
            return <QuickSearch key={item.id} context={context} item={item} columns={exportColumns} disabled={queryDisabled || toolbarItemShouldDisable(item, context) || disabled} onCommit={events.onChange}/>;
        }
        if (item.id === 'refresh' && !item.on?.length) {
            return <RefreshAction key={item.id} context={context} item={item} disabled={toolbarItemShouldDisable(item,context,isReadonly) || disabled}/>;
        }
        if (item.type === 'tableExport' || item.widget === 'tableExport') {
            if (menuExport?.id === item.id) return null;
            const rows = rowsForExport(item);
            return <TableExportControl context={context} key={`table-export-${item.id}-${align}`} item={item} align={align} outlined={listPageActions} disabled={item.disabled === true || disabled || isReadonly} rows={rows} columns={exportColumns}/>;
        }
        if (item.type === 'collectionCount' || item.widget === 'collectionCount') {
            return <CollectionCountStatus key={`collection-count-${item.id}-${align}`} item={item} context={context} align={align}/>;
        }
        if ((item.type === 'menu' || item.widget === 'menu' || item.type === 'dropdown') && (Array.isArray(item.menuItems) || item.menuItemsFrom)) {
            const isActionsMenu = isToolbarActionsMenu(item);
            const gatesOnSelection = item.enableWhenSelection === true && !hasSelection;
            const hasEntries = hasToolbarMenuItems(item) || Boolean(menuExport && actionsMenu?.id === item.id);
            const menuDisabled = toolbarItemShouldDisable(item, context, isReadonly)
                || (gatesOnSelection && (!isActionsMenu || !hasEntries))
                || disabled;
            const useDropdownTrigger = (listPageActions || (sharedDesignSystem && isActionsMenu)) && !actionIconOnly(item);
            const spanStyle = align === 'center'
                ? {margin: '0 10px'}
                : (align === 'right'
                    ? {marginInlineStart: 'var(--forge-toolbar-item-gap, 10px)'}
                    : {marginInlineEnd: 'var(--forge-toolbar-item-gap, 10px)'});
            let actionsTrigger;
            const returnFocus = () => actionsTrigger?.focus();
            const renderMenu = exportState => (
                <span key={`menu-${item.id}-${align}`} style={spanStyle}>
                    <RegisteredPopover context={context} item={item} disabled={menuDisabled} placement="bottom-start" renderContent={close=>(
                            <Menu className="forge-toolbar-select-menu" aria-label={`${item.label || item.id || 'Actions'} menu`}>
                                <ToolbarMenuItems context={context} items={item.menuItems} source={item.menuItemsFrom} owner={item.id}
                                    close={close} hasSelection={hasSelection} enforceGuards={isActionsMenu}
                                    disabled={menuDisabled || gatesOnSelection}
                                    textOnly={isActionsMenu || item.properties?.textOnly === true}
                                    requireSelection={item.enableWhenSelection === true} returnFocus={returnFocus}
                                    alphabetical={isActionsMenu} exportState={exportState}/>
                            </Menu>
                        )}>
                        <Button
                            ref={node => {if (node) actionsTrigger = node;}}
                            type="button"
                            icon={toolbarItemIcon(item.icon)}
                            rightIcon={(sharedDesignSystem ? actionIconOnly(item) : actionIconOnly({...item, icon: item.icon || 'export'})) ? undefined : <UnifiedIcon name={sharedDesignSystem ? 'lucide:chevron-down' : 'caret-down'}/>}
                            className={['forge-toolbar-action', actionIconOnly(item) ? 'is-icon-only' : '',
                                useDropdownTrigger && 'forge-button forge-dropdown-trigger', item.className].filter(Boolean).join(' ')}
                            disabled={menuDisabled}
                            aria-label={actionAccessibleName(item)}
                            title={sharedDesignSystem ? undefined : item.tooltip || item.label || item.id}
                        >
                            {toolbarItemLabel(item)}
                        </Button>
                    </RegisteredPopover>
                    {exportState?.error ? <span className="forge-toolbar-export-error" role="alert">{exportState.error}</span> : null}
                </span>
            );
            if (menuExport && actionsMenu?.id === item.id) {
                const readonly = toolbarEvents[menuExport.id]?.stateEvents?.onReadonly?.() || false;
                return <TableExportOwner key={`actions-export-${item.id}`} context={context} item={menuExport}
                    disabled={toolbarItemShouldDisable(menuExport, context, readonly) || disabled}
                    rows={rowsForExport(menuExport)}
                    columns={exportColumns}>{renderMenu}</TableExportOwner>;
            }
            return renderMenu();
        }
        if (item.type === 'dateRangePreset' || item.widget === 'dateRangePreset') {
            const field = toolbarDateRangePresetField(item, sharedDesignSystem);
            const windowForm = signals?.windowForm?.value || {};
            const value = windowForm[field] ?? item.value ?? '';
            const updateValue = (nextValue, strict = false) => {
                if (!signals?.windowForm) return;
                const previous = signals.windowForm.peek?.() || signals.windowForm.value || {};
                signals.windowForm.value = {...previous, [field]: nextValue};
                if (sharedDesignSystem) {
                    const change = strict && events.onChange?.operate ? events.onChange.operate : events.onChange;
                    return change?.({target:{value:nextValue}});
                }
            };
            updateValue.operate = nextValue => updateValue(nextValue, true);
            return (
                <span key={`date-range-${item.id}-${align}`} style={{minWidth: item.minWidth || 350, marginLeft: align === 'right' ? 10 : 0}}>
                    <DateRangePresetInput
                        value={value}
                        onChange={updateValue}
                        options={item.options || []}
                        context={context}
                        item={item}
                        {...(item.properties || {})}
                    />
                </span>
            );
        }
        if (item.id === 'quickFilter' || item.id === 'quickFilterInputs') {
            return <QuickFilterInputs key={`qfinputs-${align}`} context={context} align={align} />;
        }
        if (item.id === 'quickFilterToggle') {
            return <QuickFilterToggle key={`qftoggle-${align}`} context={context} />;
        }
        if (item.type === 'checkbox' || item.widget === 'checkbox' || item.type === 'switch' || item.widget === 'switch') {
            const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
            const field = toolbarBooleanField(item);
            const targetSignal = item.scope === 'windowForm' ? ctx?.signals?.windowForm : ctx?.signals?.form;
            const form = targetSignal?.value || targetSignal?.peek?.() || {};
            const checked = toolbarBooleanValue(resolveSelector(form, field) ?? item.value);
            const staticReadonly = item.readOnly === true || item.readonly === true || item?.properties?.readOnly === true;
            const ruleReadonly = item.readOnlyWhen ? evaluatePlainVisibleWhen(item.readOnlyWhen, ctx) : false;
            const ruleDisabled = item.disabledWhen ? evaluatePlainVisibleWhen(item.disabledWhen, ctx) : false;
            const booleanReadonly = staticReadonly || ruleReadonly || isReadonly;
            const booleanDisabled = item.disabled === true
                || item.enabled === false
                || disabled
                || ruleDisabled
                || booleanReadonly
                || (stateEvents?.onDisabled ? stateEvents.onDisabled() : false);
            const change = (event,strict=false) => {
                if (booleanDisabled) return;
                return updateToolbarBoolean({
                    signal: targetSignal,
                    field,
                    checked: event.currentTarget.checked,
                    event,
                    onChange: strict ? (events.onChange?.operate || events.onChange) : events.onChange,
                });
            };
            const BooleanControl = item.type === 'switch' || item.widget === 'switch' ? Switch : Checkbox;
            const booleanClassName = item.type === 'switch' || item.widget === 'switch' ? undefined : 'forge-blueprint-checkbox-compat';
            return <span key={`boolean-${item.id}-${align}`} className="forge-toolbar-boolean" style={align === 'right' ? {marginLeft: 10} : {marginRight: 10}}>
                <NativeControlTarget context={ctx} item={item} disabled={booleanDisabled} readOnly={booleanReadonly} value={checked} validate={value=>typeof value==='boolean'?null:'boolean value required'} actions={{setValue:({value})=>change({target:{checked:value},currentTarget:{checked:value}},true)}}><BooleanControl className={booleanClassName} checked={checked} disabled={booleanDisabled} readOnly={booleanReadonly} aria-readonly={booleanReadonly || undefined} label={item.label || undefined} aria-label={actionAccessibleName(item)} title={item.tooltip || item.label || item.id} onChange={change}/></NativeControlTarget>
            </span>;
        }
        if (item.type === 'pagination' || item.id === 'pagination') {
            return (
                <span key={`pagination-${align}`} style={align === 'center' ? { margin: "0 10px" } : (align === 'right' ? { marginLeft: "10px" } : { marginRight: "10px" })}>
                    <PaginationBar context={context} disabled={queryDisabled} pagination={item.pagination || {}} />
                </span>
            );
        }
        if (item.type === 'status' || item.type === 'label') {
            return <ToolbarStatus key={`status-${item.id}-${align}`} item={item} context={context} align={align}/>;
        }
        const isSelect = item.type === 'select' || item.widget === 'select' || Array.isArray(item.options);
        const segmented = isSegmentedToolbarItem(item);
        if (segmented || isSelectWithOptionsSource(item)) {
            const fieldDisabled = segmented
                ? queryDisabled || disabled || toolbarItemShouldDisable(item, context, isReadonly)
                : disabled || item.disabled === true || item.enabled === false;
            const field = {...item, type: segmented ? 'radio' : 'select', wrapper: item.wrapper || 'default',
                hideLabel: item.hideLabel ?? true, disabledWhen: fieldDisabled ? {all: []} : item.disabledWhen,
            };
            const fieldEvents = useControlEvents(guardContext, [field])[field.id];
            return <div key={item.id} className="forge-toolbar-source-select">
                <WidgetRenderer item={field} context={guardContext} {...fieldEvents}/>
            </div>;
        }
        if (isSelect) {
            const suppliedOptions = stateEvents?.onProperties?.()?.options;
            const options = Array.isArray(suppliedOptions) ? suppliedOptions : item.options || [];
            const ctx = item.dataSourceRef ? context?.Context?.(item.dataSourceRef) || context : context;
            const form = item.scope === 'windowForm'
                ? (ctx?.signals?.windowForm?.value || ctx?.handlers?.dataSource?.peekWindowFormData?.() || {})
                : (ctx?.signals?.form?.value || ctx?.handlers?.dataSource?.peekFormData?.() || {});
            const field = item.dataField || item.field || item.bind || item.id;
            const value = (form && field && form[field] !== undefined) ? form[field] : item.value;
            const directChange = (event) => {
                const nextValue = event?.target?.value;
                if (item.scope === 'windowForm' && typeof ctx?.handlers?.dataSource?.setWindowFormField === 'function') {
                    ctx.handlers.dataSource.setWindowFormField({item: {...item, dataField: field}, value: nextValue});
                    return;
                }
                const targetSignal = item.scope === 'windowForm' ? signals?.windowForm : ctx?.signals?.form;
                if (!targetSignal) return;
                const previous = targetSignal.peek?.() || targetSignal.value || {};
                targetSignal.value = {...previous, [field]: nextValue};
            };
            const selectValue=(next,strict=false)=>dispatchToolbarSelectChange({target:{value:next}},directChange,strict?(events.onChange?.operate || events.onChange):events.onChange);
            if (sharedDesignSystem && item.appearance === 'starred-toggle' && options.length === 2) {
                const pressed = String(value ?? '') === String(options[1].value);
                const toggle = () => selectValue(options[pressed ? 0 : 1].value);
                return <span key={`toggle-${item.id}-${align}`}><NativeControlTarget context={ctx} item={{...item, type:'select', dataField:field}} value={value} options={options}
                    disabled={toolbarItemShouldDisable(item,context,isReadonly)||disabled}
                    actions={{click:toggle,setValue:({value:next})=>selectValue(next,true)}}>
                    <ForgeButton variant="ghost" icon="lucide:star" hideLabel aria-label={item.ariaLabel || 'Starred view'} title={sharedDesignSystem ? undefined : item.tooltip || 'Starred view'} aria-pressed={pressed}
                        disabled={toolbarItemShouldDisable(item,context,isReadonly)||disabled} onClick={toggle}/>
                </NativeControlTarget></span>;
            }
            const spanStyle = align === 'center'
                ? { margin: "0 10px", display: 'inline-flex', alignItems: 'center', gap: 6 }
                : (align === 'right' ? { marginLeft: "10px", display: 'inline-flex', alignItems: 'center', gap: 6 } : { marginRight: "10px", display: 'inline-flex', alignItems: 'center', gap: 6 });
            return (
                <span key={`select-${item.id}-${align}`} className={item.className || undefined} style={spanStyle}>
                    {item.label && item.hideLabel !== true ? <span>{item.label}</span> : null}
                    <RegisteredPopover context={ctx} item={{...item, type: 'select', dataField: field}}
                        placement={listPageActions && item.className?.split(/\s+/).includes('forge-toolbar-report-select')
                            ? 'bottom-start' : undefined}
                        disabled={toolbarItemShouldDisable(item, context, isReadonly) || disabled} value={value} options={options}
                        validate={next=>validateWidgetControlValue(next,{item:{type:'select'},props:{options}})} actions={{setValue:({value})=>selectValue(value,true)}} renderContent={close=>(
                            <Menu className="forge-toolbar-select-menu" aria-label={`${item.label || item.id || 'Toolbar'} options`}>
                                {options.map((option) => (
                                    <MenuItem
                                        key={String(option.value)}
                                        text={option.label ?? option.text ?? String(option.value)}
                                        {...(sharedDesignSystem?{selected:String(option.value)===String(value??''),roleStructure:'listoption'}:{active:String(option.value)===String(value??''),icon:String(option.value)===String(value??'')?<UnifiedIcon name="tick"/>:undefined})}
                                        disabled={option.disabled===true}
                                        onClick={() => {const result=selectValue(option.value);close();return result;}}
                                    />
                                ))}
                            </Menu>
                        )}>
                        <Button
                            type="button"
                            rightIcon={<UnifiedIcon name={listPageActions ? 'lucide:chevron-down' : 'caret-down'}/>}
                            disabled={toolbarItemShouldDisable(item, context, isReadonly) || disabled}
                            aria-label={`${item.label || item.id || 'Select'}: ${toolbarSelectLabel(options, value)}`}
                            title={sharedDesignSystem ? undefined : item.tooltip || item.label || item.id}
                            className={['forge-toolbar-select-trigger', listPageActions && 'forge-button forge-dropdown-trigger', item.className].filter(Boolean).join(' ')}
                        >
                            {toolbarSelectLabel(options, value)}
                        </Button>
                    </RegisteredPopover>
                </span>
            );
        }

        const dirtyRefs = Array.isArray(item.enableWhenDirtyDataSourceRefs) ? item.enableWhenDirtyDataSourceRefs : [];
        const hasDirtyRef = dirtyRefs.length === 0 || dirtyRefs.some((ref) => {
            try {
                return context?.Context?.(ref)?.signals?.formStatus?.value?.dirty === true;
            } catch (_) {
                return false;
            }
        });
        const disableDirtyRefs = Array.isArray(item.disableWhenDirtyDataSourceRefs) ? item.disableWhenDirtyDataSourceRefs : [];
        const hasBlockingDirtyRef = disableDirtyRefs.some((ref) => {
            try {
                return context?.Context?.(ref)?.signals?.formStatus?.value?.dirty === true;
            } catch (_) {
                return false;
            }
        });
        const effectiveDisabled = toolbarItemShouldDisable(item, context, isReadonly)
            || (item.enableWhenSelection === true && !hasSelection)
            || !hasDirtyRef
            || hasBlockingDirtyRef
            || (item.enabled !== true && disabled);
        const testID = toolbarItemTestID(item);
        const spanStyle = align === 'center'
            ? { margin: "0 10px" }
            : (align === 'right' ? { marginLeft: "var(--forge-toolbar-item-gap, 10px)" } : { marginRight: "var(--forge-toolbar-item-gap, 10px)" });

        const ActionComponent = item.variant ? ForgeButton : Button;
        const clickAction = events.onClick && (({event}) => (events.onClick.operate || events.onClick)(event));
        const actions = clickAction && {
            click: clickAction,
            // The disabled placeholder can render before the owner's visibility guard resolves.
            ...(allowed && item.properties?.allowOwnedForm === true && {openForm: clickAction}),
        };
        const button = (
                <NativeControlTarget context={guardContext} item={{...item,type:'button'}} disabled={effectiveDisabled} readOnly={isReadonly===true} actions={actions || {}}><ActionComponent
                    key={item.id}
                    icon={toolbarItemIcon(item.icon)}
                    {...events}
                    disabled={effectiveDisabled}
                    intent={item.intent || 'none'}
                    {...(item.variant ? {variant: item.variant, hideLabel: actionIconOnly(item)} : {minimal: item.appearance === 'minimal', outlined: item.appearance === 'outlined'})}
                    data-testid={testID}
                    aria-label={actionAccessibleName(item)}
                    title={sharedDesignSystem ? undefined : item.tooltip || item.label || item.id}
                    className={['forge-toolbar-action', actionIconOnly(item) ? 'is-icon-only' : '', item.className].filter(Boolean).join(' ')}
                    style={item.style}
                >
                    {toolbarItemLabel(item)}
                </ActionComponent></NativeControlTarget>
        );
        return effectiveDisabled && item.tooltip ? (
            <DisabledActionShell key={item.id} reason={item.tooltip} label={item.label || item.id} style={spanStyle}>
                {button}
            </DisabledActionShell>
        ) : <span key={item.id} style={spanStyle}>{button}</span>;
    };

    const renderAlignedItems = (align, collect = (_, control) => control) => {
        return toolbarItems
            .filter((item) => String(item?.placement || '').trim().toLowerCase() !== 'feedback')
            .filter((item) => (align === 'right'
                ? item.align !== 'left' && item.align !== 'center'
                : item.align === align))
            .map((item) => {
                const control = renderToolbarItem(item, align);
                if (!sharedDesignSystem || !control || control.type === DisabledActionShell) return collect(item, control);
                const isField = isSegmentedToolbarItem(item) || ['quickSearch','dateRangePreset','checkbox','switch','pagination','status','label','collectionCount'].includes(item.type || item.widget)
                    || ['quickFilter','quickFilterInputs','quickFilterToggle','pagination','refresh'].includes(item.id);
                const ghostIcon = item.appearance === 'starred-toggle'
                    || (actionIconOnly(item) && (item.variant === 'ghost' || item.appearance === 'minimal'));
                const hint = !isField && ghostIcon && (item.appearance === 'starred-toggle' ? 'Starred view' : item.tooltip || item.ariaLabel || item.label || item.id);
                return collect(item, hint
                    ? <Tooltip key={control.key || item.id} minimal content={hint} position="bottom">{control}</Tooltip>
                    : control);
            });
    };

    const renderToolbar = exportState => {
        const leftItems = renderAlignedItems('left', (item, control) => ({
            beforePrimary: item.placement === 'before-primary',
            control,
        }));
        const leftControls = position => leftItems
            .filter(({beforePrimary}) => position === undefined || beforePrimary === (position === 'before-primary'))
            .map(({control}) => control);
        let leftItemsComposed = false;
        const content = externalActions
            ? leftContent(exportState, position => {
                leftItemsComposed = true;
                return leftControls(position);
            })
            : leftContent;
        return (
        <div
            className={`toolbar-container${density === 'compact' ? ' is-compact' : ''}${layout === 'balanced' || layout === 'responsive' ? ' is-balanced' : ''}${layout === 'responsive' ? ' is-responsive' : ''}${leftContent ? ' has-left-content' : ''}${className ? ` ${className}` : ''}`}
            style={style}
            data-form-dirty={formDirty ? 'true' : 'false'}
        >
            {/* Items aligned to the left */}
            <div className="toolbar-left">
                {content}
                {!leftItemsComposed && leftControls()}
            </div>
            {/* Items aligned to the center */}
            <div className="toolbar-center">
                {React.isValidElement(centerContent) && centerContent.type === PaginationBar
                    ? React.cloneElement(centerContent, {}, renderAlignedItems('center'))
                    : <>{centerContent}{renderAlignedItems('center')}</>}
            </div>
            {/* Items aligned to the right */}
            <div className="toolbar-right">
                {renderAlignedItems('right')}
            </div>
            <div className="toolbar-feedback">
                {toolbarItems
                    .filter((item) => String(item?.placement || '').trim().toLowerCase() === 'feedback')
                    .map((item) => renderToolbarItem(item, 'left'))}
            </div>
        </div>
    );
    };
    if (menuExport && !actionsMenu) {
        const readonly = toolbarEvents[menuExport.id]?.stateEvents?.onReadonly?.() || false;
        return <TableExportOwner context={context} item={menuExport}
            disabled={toolbarItemShouldDisable(menuExport, context, readonly) || disabled}
            rows={rowsForExport(menuExport)}
            columns={exportColumns}>{renderToolbar}</TableExportOwner>;
    }
    return renderToolbar();
};

export default Toolbar;
