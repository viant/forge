import SharedIcon from '../../Icon.jsx';
import ForgeButton from '../../Button.jsx';
import SelectControl from '../../SelectControl.jsx';
import Typography from '../../Typography.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../../ThemeBoundary.jsx';
import NativeControlTarget from '../../../runtime/NativeControlTarget.jsx';
// src/components/table/basic/PaginationBar.jsx

import React, {useState} from "react";
import {Button, HTMLSelect} from "@blueprintjs/core";
import {useSignals} from "@preact/signals-react/runtime";
import {canNavigateNext, compactPaginationStatusLabel, paginationStatusLabel, resolvePaginationState} from "./PaginationState.js";

const buttonProperties = {
    'pagination.first': {label: "First Page", icon: "double-chevron-left", sharedIcon: "lucide:chevrons-left"},
    'pagination.previous': {label: "Previous Page", icon: "chevron-left", sharedIcon: "lucide:chevron-left"},
    'pagination.next': {label: "Next Page", icon: "chevron-right", sharedIcon: "lucide:chevron-right"},
    'pagination.last': {label: "Last Page", icon: "double-chevron-right", sharedIcon: "lucide:chevrons-right"},
};

const PaginationBar = ({
                           context,
                           disabled = false,
                           showBoundaryButtons = true,
                           pagingEnabled = true,
                           pageSize = 0,
                           pageSizeOptions = [],
                           children,
                       }) => {
    useSignals();
    const shared = usesSharedDesignSystem(useForgeTheme());
    const [fallbackPage, setFallbackPage] = useState(1);
    const {dataSource} = context.handlers;
    const inactive = dataSource.isInactive();
    const busy = context.signals?.control?.value?.loading === true;
    const collection = context.signals?.collection?.value;
    const state = resolvePaginationState({
        info: dataSource.getCollectionInfo(),
        inputPage: dataSource.getPage?.(),
        fallbackPage,
        inactive,
        loading: busy,
        loadedRowCount: Array.isArray(collection) ? collection.length : 0,
    });
    const {currentPage, totalPages, initialLoading, hasMoreExplicit, hasMore} = state;

    const goToPage = page => {
        setFallbackPage(page);
        return dataSource.setPage(page);
    };

    const renderActionButton = (actionKey, page, unavailable) => {
        const {label, icon, sharedIcon} = buttonProperties[actionKey];
        const onClick = () => goToPage(page);
        const blocked = disabled || unavailable;
        const props = {onClick, disabled: blocked, 'aria-label': label};
        return <NativeControlTarget context={context} item={{id: actionKey, type: 'button', label}}
            disabled={blocked} actions={{click: onClick}}>
            {shared
                ? <ForgeButton {...props} variant="ghost" size="compact" icon={sharedIcon} hideLabel/>
                : <Button {...props} icon={<SharedIcon name={icon}/>} minimal small
                    title={actionKey === 'pagination.last' && totalPages == null ? 'Last page unavailable' : label}/>}
        </NativeControlTarget>;
    };

    const canGoPrevious = pagingEnabled && !busy && !inactive && currentPage > 1;
    const canGoNext = pagingEnabled && !busy && canNavigateNext({...state, inactive});
    const canGoLast = pagingEnabled && !busy && !inactive && (!hasMoreExplicit || hasMore === true) && totalPages != null && currentPage < totalPages;
    const statusLabel = paginationStatusLabel({initialLoading, currentPage, totalPages});
    const compactLabel = compactPaginationStatusLabel({initialLoading, currentPage, totalPages});
    const sizeOptions = Array.from(new Set((Array.isArray(pageSizeOptions) ? pageSizeOptions : [])
        .map(Number).filter(size => Number.isSafeInteger(size) && size > 0)));
    if (sizeOptions.length > 1 && Number.isSafeInteger(pageSize) && pageSize > 0 && !sizeOptions.includes(pageSize)) sizeOptions.unshift(pageSize);
    const sizesDisabled = disabled || busy || inactive;
    const setPageSize = value => dataSource.setPageSize?.(value);
    const sizeProps = {'aria-label': 'Rows per page', value: pageSize, disabled: sizesDisabled,
        onChange: event => setPageSize(Number(event.target.value))};

    return (
        <div className="pagination-bar" aria-busy={initialLoading || undefined}>
            <div>
                {showBoundaryButtons ? renderActionButton("pagination.first", 1, !canGoPrevious) : null}
                {renderActionButton("pagination.previous", currentPage - 1, !canGoPrevious)}
                {shared && pagingEnabled
                    ? <Typography className="forge-pagination-count" typeRole="small" role="status" aria-live="polite"
                        aria-label={statusLabel}>{compactLabel}</Typography>
                    : <span className="forge-pagination-announcement" role="status" aria-live="polite">
                        {pagingEnabled ? statusLabel : 'All loaded rows'}</span>}
                {children}
                {pagingEnabled && sizeOptions.length > 1 ? (
                    <label className={shared ? 'forge-pagination-size' : undefined}
                        style={shared ? undefined : {display: 'inline-flex', alignItems: 'center', gap: 6, marginInline: 8}}>
                        Rows per page
                        <NativeControlTarget context={context} item={{id: 'pagination.pageSize', type: 'select', label: 'Rows per page'}}
                            disabled={sizesDisabled} value={pageSize} options={sizeOptions.map(value => ({value, label: String(value)}))}
                            validate={value => sizeOptions.includes(value) ? null : 'Page size unavailable'}
                            actions={{setValue: ({value}) => setPageSize(value)}}>
                            {shared
                                ? <SelectControl {...sizeProps}>{sizeOptions.map(size => <option key={size} value={size}>{size}</option>)}</SelectControl>
                                : <HTMLSelect {...sizeProps} options={sizeOptions.map(size => ({value: size, label: String(size)}))}/>}
                        </NativeControlTarget>
                    </label>
                ) : null}
                {renderActionButton("pagination.next", currentPage + 1, !canGoNext)}
                {showBoundaryButtons ? renderActionButton("pagination.last", totalPages, !canGoLast) : null}
            </div>
        </div>
    );
};

export default PaginationBar;
