import React from 'react';
import {MenuItem} from '@blueprintjs/core';
import Select from '../../components/Select.jsx';
import Button from '../../components/Button.jsx';
import Icon from '../../components/Icon.jsx';
import {typographyProps} from '../../components/Typography.jsx';
import {dropdownMenuPopoverProps} from '../../components/anchoredPopoverProps.js';
import {isSelectOptionDisabled} from './selectOptionModel.js';

export default function InlineInputSelector({items, code, onSelect, disabled, label, placement, typeRole}) {
    const selected = items.find(item => item.code === code);
    return <Select items={items} itemsEqual="code" initialActiveItem={selected} filterable={false} disabled={disabled}
        onItemSelect={item => {if (!disabled && !isSelectOptionDisabled(item)) onSelect(item);}}
        menuProps={{'aria-label': label}}
        popoverProps={dropdownMenuPopoverProps({placement, popoverClassName: 'forge-inline-input-menu'})}
        itemRenderer={(item, {handleClick, handleFocus, id, modifiers, ref}) =>
            <MenuItem key={item.code} id={id} ref={ref} roleStructure="listoption" {...typographyProps('body')}
                selected={item.code === code} active={modifiers.active} disabled={isSelectOptionDisabled(item)}
                onClick={isSelectOptionDisabled(item) ? undefined : handleClick} onFocus={handleFocus}
                text={`${item.code} ${item.name}`}/>}>
        <Button variant="ghost" size="compact" className="forge-inline-input-selector"
            disabled={disabled} aria-label={code ? `${label}: ${code}` : label}>
            <span className="forge-inline-input-code" data-forge-type={typeRole}>{code || label}</span>
            <Icon name="lucide:chevron-down"/>
        </Button>
    </Select>;
}
