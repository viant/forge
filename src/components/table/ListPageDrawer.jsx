import React, {useId, useLayoutEffect, useRef} from 'react';
import {DialogBody, DialogFooter, Drawer} from '@blueprintjs/core';
import Button from '../Button.jsx';
import Icon from '../Icon.jsx';
import {typographyProps} from '../Typography.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import './ListPageDrawer.css';

export const listPageDrawerSizes = Object.freeze({
    compact: 'min(360px, 100vw)',
    medium: 'min(520px, 100vw)',
    wide: 'min(560px, 100vw)',
});

export function ListPageDrawerTitle({title, onBack, backLabel, backDisabled}) {
    if (!onBack) return title;
    return <span className="forge-drawer-heading">
        <Button variant="ghost" size="compact" icon="lucide:chevron-left" hideLabel
            aria-label={backLabel} disabled={backDisabled} onClick={onBack}/>
        <span>{title}</span>
    </span>;
}

export function ListPageDrawerSearch({label, value, onChange, inputRef}) {
    return <TextInput {...typographyProps('body')} inputRef={inputRef}
        className="forge-drawer-search" type="search" data-forge-part="input"
        placeholder="Search" aria-label={label}
        leftIcon={<Icon name="lucide:search" className="bp6-icon"/>}
        value={value} onChange={onChange}/>;
}

export function ListPageDrawerBody({className, ...props}) {
    return <DialogBody {...props} className={['forge-drawer-body',className].filter(Boolean).join(' ')}/>;
}

export function ListPageDrawerFooter({className, ...props}) {
    return <DialogFooter {...props} className={['forge-drawer-actions',className].filter(Boolean).join(' ')}/>;
}

export default function ListPageDrawer({title, accessibleTitle, className, children, onOpening, ...props}) {
    const titleId = useId();
    const drawerElement = useRef(null);
    const updateName = element => {
        if (!element) return;
        if (accessibleTitle) {
            element.setAttribute('aria-label', accessibleTitle);
            element.removeAttribute('aria-labelledby');
        } else {
            element.setAttribute('aria-labelledby', titleId);
            element.removeAttribute('aria-label');
        }
    };
    useLayoutEffect(() => {
        updateName(drawerElement.current);
    }, [accessibleTitle, titleId]);
    return <Drawer position="right" size={listPageDrawerSizes.compact} transitionDuration={200}
        shouldReturnFocusOnClose {...props}
        title={<span id={titleId}>{title}</span>}
        className={['forge-drawer forge-list-page-drawer',className].filter(Boolean).join(' ')}
        onOpening={element => {
            // Blueprint 6 does not forward dialog attributes to the drawer element.
            element?.setAttribute('role','dialog');
            element?.setAttribute('aria-modal','true');
            drawerElement.current = element;
            updateName(element);
            onOpening?.(element);
        }}>
        {children}
    </Drawer>;
}
