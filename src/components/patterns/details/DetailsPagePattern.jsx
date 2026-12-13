import React, {useCallback, useId, useRef} from 'react';
import {Tab, Tabs} from '@blueprintjs/core';
import SectionTabRail from '../../SectionTabRail.jsx';
import Typography from '../../Typography.jsx';
import {DetailsPageHeader} from './DetailsPageHeader.jsx';
import '../recordPageInsets.css';
import './detailsPage.css';

export function DetailsPagePattern({header, children, className = '', ...attributes}) {
    const pageRef = useRef(null);
    const onHeightChange = useCallback(height => {
        pageRef.current?.style.setProperty('--forge-details-toolbar-height', `${height}px`);
    }, []);
    return <div className={`forge-details-page ${className}`.trim()} ref={pageRef} {...attributes}>
        {header && <DetailsPageHeader {...header} onHeightChange={onHeightChange}/>}
        {children}
    </div>;
}

export function DetailsOverview({hasDelivery = true, children}) {
    return <div className={`forge-details-overview${hasDelivery ? '' : ' forge-details-overview--records'}`}>
        {children}
    </div>;
}

export function DetailsSections({items, active, onChange, label, notification, children}) {
    const id = useId().replace(/[^A-Za-z0-9_-]/g, '-');
    const panelId = `${id}-panel`;
    const index = items.findIndex(tab => tab.id === active);
    return <>
        <div className="forge-details-sticky-tabs">
            <SectionTabRail idPrefix={id} panelId={panelId} items={items} ariaLabel={label}
                selectedId={active} onChange={onChange}/>
        </div>
        {notification}
        <div id={panelId} role="tabpanel" aria-labelledby={`${id}-tab-${index}`} tabIndex={0}>{children}</div>
    </>;
}

export function DetailsCardTitle({children, id, typeRole = 'heading'}) {
    return <Typography as="h3" typeRole={typeRole} id={id}>{children}</Typography>;
}

export function DetailsSegmentedTabs({id, label, value, options, onChange}) {
    return <div role="group" aria-label={label}>
        <Tabs id={id} className="forge-segmented-tabs" animate={false}
            selectedTabId={value} onChange={onChange}>
            {options.map(option => <Tab key={option} id={option} title={option}/>)}
        </Tabs>
    </div>;
}
