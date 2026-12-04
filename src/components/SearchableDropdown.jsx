import React from 'react';
import {MenuItem} from '@blueprintjs/core';
import {Select} from '@blueprintjs/select';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import {anchoredPopoverProps} from './anchoredPopoverProps.js';
import './popover.css';

function matchOption(query, option, _index, exact) {
    const needle = query.trim().toLowerCase();
    const fields = [option.label, option.value].map(value => String(value ?? '').toLowerCase());
    return fields.some(value => exact ? value === needle : value.includes(needle));
}

/** Native searchable selection. A controlled query can use producer-filtered options. */
export default function SearchableDropdown({
    label, items, value, onChange, disabled, inline = false, children,
    searchLabel = 'Search options', searchPlaceholder = 'Search options…',
    query, onQueryChange, onOpenChange, statusText,
}) {
    const selected = items.find(option => option.value === value);
    const inlineLabel = selected?.label || (typeof children === 'string' && children) || label;
    const suppressEditorKey = event => event.stopPropagation();
    return <Select items={items} itemsEqual="value" initialActiveItem={selected} itemDisabled="disabled"
        disabled={disabled} fill={!inline} resetOnClose query={query} onQueryChange={onQueryChange}
        itemPredicate={query === undefined ? matchOption : undefined}
        menuProps={{'aria-label': label}}
        inputProps={{type: 'search', 'aria-label': searchLabel, placeholder: searchPlaceholder,
            leftIcon: <Icon name="lucide:search" className="bp6-icon"/>}}
        noResults={<MenuItem disabled roleStructure="listoption" text={statusText || 'No matching options'}/>}
        popoverTargetProps={inline ? {className: 'forge-searchable-dropdown-inline', onKeyDown: suppressEditorKey, onKeyUp: suppressEditorKey} : undefined}
        popoverProps={anchoredPopoverProps({minimal: true, captureDismiss: true, matchTargetWidth: !inline,
            targetTagName: inline ? 'span' : undefined,
            popoverClassName: `forge-dropdown-menu forge-searchable-dropdown${inline ? ' forge-searchable-dropdown-panel' : ''}`,
            onOpening: () => onOpenChange?.(true), onClosing: () => onOpenChange?.(false)})}
        itemRenderer={(option, {handleClick, handleFocus, id, modifiers, ref}) =>
            <MenuItem key={option.value} ref={ref} id={id} roleStructure="listoption"
                icon={option.icon} label={option.detail}
                active={modifiers.active} disabled={modifiers.disabled} selected={option.value === value}
                onClick={handleClick} onFocus={handleFocus}
                text={option.description ? <span className="forge-searchable-dropdown-option">
                    <span>{option.label}</span><span>{option.description}</span>
                </span> : option.label}/>}
        onItemSelect={onChange}>
        {inline ? <Button variant="ghost" size="compact" className="forge-searchable-dropdown-trigger"
            aria-label={inlineLabel === label ? label : `${label}, ${inlineLabel}`} disabled={disabled}>
            <span className="forge-searchable-dropdown-value">{inlineLabel}</span>
            <Icon name="lucide:chevron-down"/>
        </Button> : children}
    </Select>;
}
