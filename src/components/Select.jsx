import React, {useState} from 'react';
import {Menu} from '@blueprintjs/core';
import {getCreateNewItem, renderFilteredItems, MultiSelect as BlueprintMultiSelect, Select as BlueprintSelect} from '@blueprintjs/select';
import SoftSkeleton from './SoftSkeleton.jsx';
import './select.css';

// Reuse QueryList's native rendering slot, refs, filtering and create-item order.
// Keep the same Menu mounted when the producer's existing request state changes.
function renderNativeMenu(props, list) {
    const loading = props.optionsFetchStatus === 'loading';
    const createItem = list.renderCreateItem();
    const content = renderFilteredItems(list, loading || createItem != null ? null : props.noResults,
        loading && !list.filteredItems.length ? undefined : props.initialContent);
    if (!loading && content == null && createItem == null) return null;
    const createFirst = props.createNewItemPosition === 'first';
    const loadingMore = loading && list.filteredItems.length > 0;
    return <>
        <Menu role="listbox" {...list.menuProps} ulRef={list.itemsParentRef}
            aria-busy={loading ? true : list.menuProps?.['aria-busy']}>
            {createFirst && createItem}
            {content}
            {!createFirst && createItem}
            {loading && !loadingMore && [72, 88, 60].map((width, index) =>
                <li key={`loading-${index}`} className="forge-select-loading-row" role="presentation" aria-hidden="true">
                    <SoftSkeleton lines={1} height={12} style={{width: `${width}%`}}/>
                </li>)}
        </Menu>
        {loadingMore && <div className="forge-select-loading-row forge-select-loading-more" aria-hidden="true">
            <SoftSkeleton lines={1} height={12} style={{width: '72%'}}/>
        </div>}
        {loading && <span className="bp6-visually-hidden" role="status">Loading options…</span>}
    </>;
}

/** Shared navigation for the existing native Select/QueryList implementation. */
function useNativeSelectNavigation(props, focusChoices = false) {
    const [active, setActive] = useState(props.initialActiveItem ?? null);
    const [opening, setOpening] = useState(false);
    const [navigating, setNavigating] = useState(false);
    const controlled = props.activeItem !== undefined;
    const popover = props.popoverProps || {};
    return {
        itemListRenderer: props.itemListRenderer ?? (list => renderNativeMenu(props, list)),
        activeItem: controlled ? props.activeItem : active,
        resetOnClose: props.resetOnClose ?? true,
        resetOnQuery: props.resetOnQuery ?? false,
        // Native keyboard/query interactions still scroll. Passive item refreshes do not.
        scrollToActiveItem: props.scrollToActiveItem ?? opening,
        onActiveItemChange: (item, isCreateNewItem) => {
            if (!controlled) setActive(isCreateNewItem ? getCreateNewItem() : item);
            props.onActiveItemChange?.(item, isCreateNewItem);
        },
        onKeyDown: event => {
            if (!event.nativeEvent?.isComposing && ['ArrowDown', 'ArrowUp'].includes(event.key)) setNavigating(true);
            props.onKeyDown?.(event);
        },
        onQueryChange: (query, event) => {
            if (event) setNavigating(true);
            props.onQueryChange?.(query, event);
        },
        itemRenderer: (item, state) => props.itemRenderer(item, {
            ...state,
            modifiers: {...state.modifiers, active: state.modifiers.active && navigating},
        }),
        popoverProps: {
            ...popover,
            onOpening: node => {
                setOpening(true);
                // Reuse Blueprint's existing focus-modality owner; install no listener.
                setNavigating(!node.closest('.bp6-focus-disabled'));
                if (!controlled && props.initialActiveItem !== undefined) setActive(props.initialActiveItem);
                // Without a filter input, Escape on the trigger reaches an enclosing dialog.
                // Focus QueryList as soon as it opens, before the transition completes.
                if (focusChoices) node.querySelector('[data-forge-select-choices]')?.focus({preventScroll: true});
                popover.onOpening?.(node);
            },
            onOpened: node => {
                setOpening(false);
                popover.onOpened?.(node);
            },
            onClosing: node => {
                setOpening(false);
                popover.onClosing?.(node);
            },
        },
    };
}

const Select = React.forwardRef(function Select(props, ref) {
    const focusChoices = props.filterable === false && !props.disabled && props.popoverProps?.autoFocus !== false
        && props.popoverContentProps?.tabIndex === undefined;
    const navigation = useNativeSelectNavigation(props, focusChoices);
    const {optionsFetchStatus: _optionsFetchStatus, ...nativeProps} = props;
    if (focusChoices) {
        nativeProps.popoverContentProps = {...props.popoverContentProps, tabIndex: -1, 'data-forge-select-choices': ''};
    }
    return <BlueprintSelect {...nativeProps} {...navigation} ref={ref}/>;
});

export const MultiSelect = React.forwardRef(function MultiSelect(props, ref) {
    const {resetOnClose: _resetOnClose, ...navigation} = useNativeSelectNavigation(props);
    const {optionsFetchStatus: _optionsFetchStatus, ...nativeProps} = props;
    return <BlueprintMultiSelect {...nativeProps} {...navigation} ref={ref}/>;
});

export default Select;
