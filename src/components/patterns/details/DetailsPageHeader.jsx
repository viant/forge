import React, {useRef, useState} from 'react';
import {Boundary, Breadcrumb, Breadcrumbs, Menu, MenuItem, OverflowList, ResizeSensor} from '@blueprintjs/core';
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
            {items.map(item => {
                const control = <MenuItem key={item.key} href={item.href} target={item.target} rel={item.rel} onClick={item.onClick}
                    tagName={item.onClick && !item.href ? 'button' : undefined}
                    disabled={item.disabled || (!item.href && !item.onClick)} text={item.text}/>;
                return <React.Fragment key={item.key}>{item.wrap ? item.wrap(control) : control}</React.Fragment>;
            })}
        </Menu>}
        renderTarget={({isOpen, onMouseEnter, ...target}) => <Button {...target} variant="ghost" size="compact"
            icon="lucide:ellipsis" hideLabel aria-label="Show parent pages" aria-haspopup="menu" aria-expanded={isOpen}
            onMouseEnter={onMouseEnter} onClick={event => {
                if (event.detail === 0 && isOpen) focusFirstItem();
                else {
                    focusOnOpen.current = event.detail === 0;
                    onMouseEnter(event);
                }
            }}/>}/>
}

export function DetailsBreadcrumbs({
    homeHref, homeAction, showHome = true, parents = [], current, compactCollapseCount = 0, fit = false,
}) {
    const [availableSpace, setAvailableSpace] = useState('wide');
    const labelItem = ({key, label, name, href, onClick, disabled, target, rel, wrap}) => ({
        key: key || label, href, onClick, disabled, target, rel, wrap,
        text: <span className="forge-details-crumb"><small>{label}</small><span title={typeof name === 'string' ? name : undefined}>{name}</span></span>,
    });
    const parentItems = parents.map(labelItem);
    const hiddenCount = availableSpace === 'narrow' ? parentItems.length
        : availableSpace === 'compact' ? Math.min(compactCollapseCount, parentItems.length) : 0;
    const hiddenParents = parentItems.slice(0, hiddenCount);
    const homeItem = {href: homeHref, ...homeAction, className: 'forge-details-home', text: <Icon name="lucide:house"/>};
    const currentItem = current && {...labelItem({...current, href: undefined}), isCurrent: true};
    const separator = <Icon name="lucide:chevron-right" className="forge-details-crumb-separator"/>;
    // OverflowList briefly renders the previous items during reconciliation.
    // Use the authored role on both passes so an unchanged current control
    // stays mounted even when Blueprint's last-item reference changes.
    const renderBreadcrumb = item => {
        if (item.isCurrent) return <>{separator}<span className="bp6-breadcrumb bp6-breadcrumb-current"
            aria-current="page">{item.text}</span></>;
        if (item.className === 'forge-details-home') {
            const control = item.onClick ? <Button variant="ghost" size="compact"
                icon="lucide:house" hideLabel aria-label="Home" className="bp6-breadcrumb forge-details-home"
                onClick={item.onClick} disabled={item.disabled}/> : <a href={item.disabled ? undefined : item.href}
                target={item.target} rel={item.rel} aria-disabled={item.disabled || undefined}
                className="bp6-breadcrumb forge-button forge-button--icon-only forge-details-home"
                data-forge-variant="ghost" data-forge-size="compact" aria-label="Home">{item.text}</a>;
            return item.wrap ? item.wrap(control) : control;
        }
        if (item.className === 'forge-details-crumb-overflow') return <span className={item.className}>
            {separator}<BreadcrumbOverflow key={hiddenCount} items={hiddenParents}/>
        </span>;
        const {key, isCurrent, ...breadcrumb} = item;
        const control = breadcrumb.onClick && !breadcrumb.href
            ? <button type="button" className="bp6-breadcrumb forge-details-crumb-action" disabled={breadcrumb.disabled} onClick={breadcrumb.onClick}>{breadcrumb.text}</button>
            : <Breadcrumb {...breadcrumb} wrap={undefined}/>;
        return <>{separator}{item.wrap ? item.wrap(control) : control}</>;
    };

    if (fit) {
        const trail = currentItem ? [...parentItems, currentItem] : parentItems;
        return <nav aria-label="Breadcrumbs" className="forge-details-breadcrumbs forge-details-breadcrumbs--fit"
            data-forge-has-home={showHome ? "" : undefined}>
            {showHome && renderBreadcrumb(homeItem)}
            <OverflowList className="bp6-breadcrumbs" tagName="ol" collapseFrom={Boundary.START}
                items={trail} minVisibleItems={currentItem ? 1 : 0}
                overflowRenderer={hidden => <li className="forge-details-crumb-overflow">
                    {separator}<BreadcrumbOverflow items={hidden}/>
                </li>}
                visibleItemRenderer={item => <li key={item.key}
                    className={item.isCurrent ? 'forge-details-crumb-current-item' : 'forge-details-crumb-parent-item'}>
                    {renderBreadcrumb(item)}
                </li>}/>
        </nav>;
    }

    const items = [
        ...(showHome ? [homeItem] : []),
        ...(hiddenCount ? [{className: 'forge-details-crumb-overflow'}] : []),
        ...parentItems.slice(hiddenCount),
        ...(currentItem ? [currentItem] : []),
    ];
    return <ResizeSensor onResize={([entry]) => {
        const root = entry.target.ownerDocument.documentElement;
        const rem = parseFloat(getComputedStyle(root).fontSize);
        const width = entry.contentRect.width / rem;
        setAvailableSpace(width <= 34 ? 'narrow' : width <= 56 ? 'compact' : 'wide');
    }}>
        <nav aria-label="Breadcrumbs" className="forge-details-breadcrumbs"><Breadcrumbs items={items} minVisibleItems={items.length}
            breadcrumbRenderer={renderBreadcrumb}/>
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
