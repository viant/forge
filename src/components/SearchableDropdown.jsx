import React from 'react';
import {InputGroup, MenuItem, mergeRefs} from '@blueprintjs/core';
import {QueryList} from '@blueprintjs/select';
import Select from './Select.jsx';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import Popover from './Popover.jsx';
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
    query, onQueryChange, onOpenChange, statusText, variant, selectedOption, inputProps,
}) {
    const selected = selectedOption ?? items.find(option => option.value === value);
    const inlineLabel = selected?.label || (typeof children === 'string' && children) || label;
    const suppressEditorKey = event => event.stopPropagation();
    const options = {
        items, itemsEqual: 'value', initialActiveItem: selected, itemDisabled: 'disabled',
        disabled, query, onQueryChange, resetOnClose: true, onItemSelect: onChange,
        itemPredicate: query === undefined ? matchOption : undefined,
        menuProps: {'aria-label': label},
        noResults: <MenuItem disabled roleStructure="listoption" text={statusText || 'No matching options'}/>,
        itemRenderer: (option, {handleClick, handleFocus, id, modifiers, ref}) =>
            <MenuItem key={option.value} ref={ref} id={id} roleStructure="listoption"
                icon={typeof (option.icon) === "string" && (option.icon) ? <Icon name={option.icon} className="bp6-icon"/> : (option.icon)} label={option.detail}
                active={modifiers.active} disabled={modifiers.disabled} selected={option.value === value}
                onClick={handleClick} onFocus={handleFocus}
                text={option.description ? <span className="forge-searchable-dropdown-option">
                    <span>{option.label}</span><span>{option.description}</span>
                </span> : option.label}/>,
    };
    const popover = anchoredPopoverProps({minimal: true, captureDismiss: true, matchTargetWidth: !inline,
        targetTagName: inline ? 'span' : undefined,
        popoverClassName: `forge-dropdown-menu forge-searchable-dropdown${inline ? ' forge-searchable-dropdown-panel' : ''}`,
        onOpening: () => onOpenChange?.(true), onClosing: () => onOpenChange?.(false)});

    if (variant === 'input') {
        return <SearchableInput options={options} selected={selected} inputProps={inputProps} placeholder={searchPlaceholder}
            popoverClassName="forge-dropdown-menu forge-searchable-dropdown forge-searchable-dropdown-input-panel"
            onOpenChange={onOpenChange}/>;
    }

    return <Select {...options} fill={!inline}
        inputProps={{type: 'search', 'aria-label': searchLabel, placeholder: searchPlaceholder,
            leftIcon: <Icon name="lucide:search" className="bp6-icon"/>}}
        popoverTargetProps={inline ? {className: 'forge-searchable-dropdown-inline', onKeyDown: suppressEditorKey, onKeyUp: suppressEditorKey} : undefined}
        popoverProps={popover}>
        {inline ? <Button variant="ghost" size="compact" className="forge-searchable-dropdown-trigger"
            aria-label={inlineLabel === label ? label : `${label}, ${inlineLabel}`} disabled={disabled}>
            <span className="forge-searchable-dropdown-value">{inlineLabel}</span>
            <Icon name="lucide:chevron-down"/>
        </Button> : children}
    </Select>;
}

function SearchableInput({options, selected, inputProps = {}, placeholder, popoverClassName, onOpenChange}) {
    const listId = React.useId();
    const fieldRef = React.useRef(null);
    const [draft, setDraft] = React.useState(null);
    const query = options.query ?? draft ?? '';
    const open = !options.disabled && draft !== null && query.trim() !== '';
    const reset = () => {
        setDraft(null);
        if (query) options.onQueryChange?.('');
    };

    return <QueryList {...options} query={query} listId={listId} menuProps={{...options.menuProps, id: listId}}
        onQueryChange={(next, event) => {
            // QueryList also notifies when its controlled query is synchronized.
            if (!event) return;
            setDraft(next);
            options.onQueryChange?.(next, event);
        }}
        onItemSelect={(option, event) => {
            fieldRef.current?.blur();
            options.onItemSelect?.(option, event);
        }}
        renderer={list => <Popover minimal fill matchTargetWidth captureDismiss autoFocus={false} enforceFocus={false}
            isOpen={open} openOnTargetFocus={false} shouldReturnFocusOnClose={false}
            popoverClassName={popoverClassName}
            onOpening={() => onOpenChange?.(true)} onClosing={() => onOpenChange?.(false)}
            content={<div onMouseDown={event => {
                if (event.target.closest('[role=option]')) event.preventDefault();
            }}>{list.itemList}</div>}
            renderTarget={({ref, isOpen, className, ...target}) =>
                <InputGroup {...target} {...inputProps} fill inputRef={mergeRefs(ref, fieldRef, inputProps.inputRef)}
                    className={[className, inputProps.className].filter(Boolean).join(' ')}
                    autoComplete="off" disabled={options.disabled} placeholder={inputProps.placeholder ?? placeholder}
                    value={draft === null ? selected?.label || '' : query}
                    role="combobox" aria-label={options.menuProps['aria-label']} aria-autocomplete="list"
                    aria-haspopup="listbox" aria-controls={listId} aria-expanded={open}
                    aria-activedescendant={open ? list.activeItemId : undefined}
                    onChange={list.handleQueryChange}
                    onBlur={event => {
                        reset();
                        inputProps.onBlur?.(event);
                    }}
                    onKeyDown={event => {
                        if (open && !event.nativeEvent.isComposing) {
                            if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                reset();
                            } else {
                                if (event.key === 'Enter') event.preventDefault();
                                list.handleKeyDown(event);
                            }
                        }
                        inputProps.onKeyDown?.(event);
                    }}
                    onKeyUp={event => {
                        if (open) list.handleKeyUp(event);
                        inputProps.onKeyUp?.(event);
                    }}/>}/>}
    />;
}
