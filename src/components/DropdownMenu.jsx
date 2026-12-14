import React from 'react';
import {Button as BlueprintButton} from '@blueprintjs/core';
import Popover from './Popover.jsx';
import Button from './Button.jsx';
import {typographyProps} from './Typography.jsx';
import './selectControl.css';
import {useForgeTheme, usesSharedDesignSystem} from './ThemeBoundary.jsx';

export function DropdownOptionText({label, description, descriptionId}) {
    if (!description) return label;
    return <span className="forge-dropdown-option-copy">
        <span>{label}</span><span id={descriptionId}>{description}</span>
    </span>;
}

/** An anchored action menu. Popover owns focus and placement; menu content owns options. */
export default function DropdownMenu({triggerStyle, children, ...props}) {
    const themed = usesSharedDesignSystem(useForgeTheme());
    const buttonTarget = [Button, BlueprintButton, 'button'].includes(children?.type);
    const styled = triggerStyle === 'dropdown' && children?.type === Button && !children.props.hideLabel
        && [undefined, 'secondary'].includes(children.props.variant);
    const trigger = styled ? React.cloneElement(children, {
        variant: undefined,
        className: [children.props.className, 'forge-dropdown-trigger'].filter(Boolean).join(' '),
        ...typographyProps('label'),
    }) : children;
    return <Popover {...props} children={trigger}
        targetProps={themed && buttonTarget ? {onKeyDown:undefined,...props.targetProps} : props.targetProps} menu/>;
}
