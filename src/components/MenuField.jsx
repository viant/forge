import React from 'react';
import {Button as BlueprintButton, MenuItem} from '@blueprintjs/core';
import {Select} from '@blueprintjs/select';
import Icon from './Icon.jsx';
import {typographyProps} from './Typography.jsx';
import {anchoredPopoverProps} from './anchoredPopoverProps.js';
import './popover.css';

/** Groups labelled fields inside an anchored panel. Dropdown option / With fields. */
export function MenuFields({className, children, ...props}) {
    return <div {...props} className={['forge-menu-fields', className].filter(Boolean).join(' ')}>{children}</div>;
}

/**
 * One labelled choice inside a panel. The caption uses the Small role above a shared
 * field trigger; the choices reuse the same native option row as every dropdown menu.
 * Blueprint Select without a filter has no default focus target, so the open list
 * focuses itself: Escape closes the list first and then returns to its trigger.
 */
export default function MenuField({label, items, value, onChange, disabled}) {
    const selectedValue = String(value ?? '');
    const selected = items.find(item => item.value === selectedValue) || items[0];
    return <label className="forge-menu-field">
        <span {...typographyProps('small')}>{label}</span>
        <Select items={items} itemsEqual="value" initialActiveItem={selected}
            filterable={false} fill disabled={disabled} itemDisabled="disabled" menuProps={{'aria-label': label}}
            popoverContentProps={{tabIndex: -1, 'data-forge-menu-field-choices': ''}}
            popoverProps={anchoredPopoverProps({minimal: true, captureDismiss: true, matchTargetWidth: true,
                popoverClassName: 'forge-dropdown-menu',
                onOpened: panel => panel.querySelector('[data-forge-menu-field-choices]')?.focus({preventScroll: true})})}
            itemRenderer={(item, {handleClick, handleFocus, id, modifiers, ref}) => <MenuItem key={item.value}
                ref={ref} id={id} text={item.label} active={modifiers.active} disabled={item.disabled}
                roleStructure="listoption" selected={item.value === selectedValue} onClick={handleClick} onFocus={handleFocus}/>}
            onItemSelect={item => onChange?.(item.value)}>
            <BlueprintButton className="forge-button forge-dropdown-trigger" data-forge-part="input" {...typographyProps('body')}
                fill alignText="left" aria-label={label} text={selected?.label || 'Default'}
                rightIcon={<Icon name="lucide:chevron-down"/>} disabled={disabled}/>
        </Select>
    </label>;
}
