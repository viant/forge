import React, {useRef, useState} from 'react';
import {Breadcrumb, Breadcrumbs, Menu, MenuItem, ResizeSensor} from '@blueprintjs/core';
import Button from '../../Button.jsx';
import DropdownMenu from '../../DropdownMenu.jsx';
import Icon from '../../Icon.jsx';
import './detailsPage.css';

function BreadcrumbOverflow({items}) {
    const menu = useRef(null);
    const focusOnOpen = useRef(false);
    const focusFirstItem = () => menu.current?.querySelector('[role="menuitem"]')?.focus();

    return <DropdownMenu interactionKind="hover" placement="bottom-start" openOnTargetFocus={false}
        autoFocus={false} enforceFocus={false} hoverCloseDelay={180}
        onOpened={() => {
            if (focusOnOpen.current) focusFirstItem();
            focusOnOpen.current = false;
        }}
        content={<Menu ulRef={menu} aria-label="Parent pages">
            {items.map(item => <MenuItem key={item.key} href={item.href} onClick={item.onClick}
                tagName={item.onClick && !item.href ? 'button' : undefined} disabled={!item.href && !item.onClick} text={item.text}/>)}
        </Menu>}
        renderTarget={({isOpen, onMouseEnter, ...target}) => <Button {...target} variant="ghost" size="compact"
            icon="lucide:ellipsis" hideLabel aria-label="Show parent pages" aria-expanded={isOpen}
            onMouseEnter={onMouseEnter} onClick={event => {
                if (event.detail === 0 && isOpen) focusFirstItem();
                else {
                    focusOnOpen.current = event.detail === 0;
                    onMouseEnter(event);
                }
            }}/>}/>
}

export function DetailsBreadcrumbs({homeHref, parents = [], current, compactCollapseCount = 0}) {
    const [availableSpace, setAvailableSpace] = useState('wide');
    const labelItem = ({label, name, href, onClick}) => ({
        key: label, href, onClick,
        text: <span className="forge-details-crumb"><small>{label}</small><span title={name}>{name}</span></span>,
    });
    const parentItems = parents.map(labelItem);
    const hiddenCount = availableSpace === 'narrow' ? parentItems.length
        : availableSpace === 'compact' ? Math.min(compactCollapseCount, parentItems.length) : 0;
    const hiddenParents = parentItems.slice(0, hiddenCount);
    const items = [
        {href: homeHref, className: 'forge-details-home', text: <><Icon name="lucide:house"/></>},
        ...(hiddenCount ? [{className: 'forge-details-crumb-overflow'}] : []),
        ...parentItems.slice(hiddenCount),
        labelItem({...current, href: undefined}),
    ];
    const separator = <Icon name="lucide:chevron-right" className="forge-details-crumb-separator"/>;
    return <ResizeSensor onResize={([entry]) => {
        const root = entry.target.ownerDocument.documentElement;
        const rem = parseFloat(getComputedStyle(root).fontSize);
        const width = entry.contentRect.width / rem;
        setAvailableSpace(width <= 34 ? 'narrow' : width <= 56 ? 'compact' : 'wide');
    }}>
        <nav aria-label="Breadcrumbs" className="forge-details-breadcrumbs"><Breadcrumbs items={items} minVisibleItems={items.length}
            breadcrumbRenderer={item => {
                if (item.className === 'forge-details-home') return <a href={item.href}
                    className="bp6-breadcrumb forge-button forge-button--icon-only forge-details-home"
                    data-forge-variant="ghost" data-forge-size="compact" aria-label="Home">{item.text}</a>;
                if (item.className === 'forge-details-crumb-overflow') return <span className={item.className}>
                    {separator}<BreadcrumbOverflow key={hiddenCount} items={hiddenParents}/>
                </span>;
                const {key, ...breadcrumb} = item;
                return <>{separator}{breadcrumb.onClick && !breadcrumb.href
                    ? <button type="button" className="bp6-breadcrumb forge-details-crumb-action" onClick={breadcrumb.onClick}>{breadcrumb.text}</button>
                    : <Breadcrumb {...breadcrumb}/>}</>;
            }}
            currentBreadcrumbRenderer={item => <>{separator}<span className="bp6-breadcrumb bp6-breadcrumb-current" aria-current="page">{item.text}</span></>}/>
        </nav>
    </ResizeSensor>;
}

export function DetailsPageHeader({breadcrumbs, period, onHeightChange}) {
    const toolbar = <div className="forge-details-toolbar forge-details-sticky-toolbar">
        {breadcrumbs}
        {period && <div className="forge-details-period">{period}</div>}
    </div>;
    return onHeightChange ? <ResizeSensor onResize={([entry]) => {
        onHeightChange(entry.target.getBoundingClientRect().height);
    }}>{toolbar}</ResizeSensor> : toolbar;
}
