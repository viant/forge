import React, {useRef, useState} from 'react';
import {MenuItem} from '@blueprintjs/core';

// Blueprint owns pointer continuity and placement. Keyboard dismissal returns
// focus to the same native trigger.
export default function AnchoredSubmenu({children, disabled, onClick, popoverProps, submenuProps, openOnClick = false, ...props}) {
    const [open, setOpen] = useState(false);
    const item = useRef(null);
    const focusOnOpen = useRef(false);
    const getTrigger = () => item.current?.querySelector('[role="menuitem"]');
    const focusTrigger = () => getTrigger()?.focus();
    const focusFirst = () => item.current?.querySelector('[role="menu"]')?.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
    const updateOpen = next => {
        if (!next) focusOnOpen.current = false;
        setOpen(next);
    };
    const dismiss = event => {
        if (!['Escape', 'ArrowLeft'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        updateOpen(false);
        focusTrigger();
    };
    const openWithKeyboard = event => {
        if (disabled || !['ArrowRight', 'Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        focusOnOpen.current = true;
        if (open) focusFirst();
        else updateOpen(true);
    };
    return <MenuItem {...props} disabled={disabled} ref={item}
        onClick={openOnClick ? () => updateOpen(true) : onClick}
        submenuProps={{...submenuProps, onKeyDown: dismiss}}
        popoverProps={{
            popoverClassName: 'forge-navigation-submenu', openOnTargetFocus: false, hoverOpenDelay: 0,
            ...popoverProps, isOpen: open && !disabled, onInteraction: next => updateOpen(next && !disabled),
            targetProps: {role: 'menuitem', tabIndex: disabled ? -1 : 0,
                'aria-label': typeof props.text === 'string' ? props.text : undefined,
                'aria-disabled': disabled || undefined, onKeyDown: openWithKeyboard},
            onOpened: () => {
                if (focusOnOpen.current && document.activeElement === getTrigger()) focusFirst();
                focusOnOpen.current = false;
            },
            onClose: event => {if ((event?.key || event?.nativeEvent?.key) === 'Escape') focusTrigger();},
        }}>{children}</MenuItem>;
}
