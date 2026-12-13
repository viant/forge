import React, {useId} from 'react';
import {Tab, TabPanel, Tabs} from '@blueprintjs/core';
import BasicTable from '../../table/Basic.jsx';
import {hasContainerClass} from '../../containerClasses.js';
import {DetailsCardTitle, DetailsSegmentedTabs} from './DetailsPagePattern.jsx';

export function DetailsListCard({title, controls, children, overview = false, className}) {
    const headingId = useId();
    const settingsSection = hasContainerClass({className}, 'forge-details-editor-section');
    const heading = title && <DetailsCardTitle id={headingId} typeRole={settingsSection ? 'section' : 'heading'}>{title}</DetailsCardTitle>;
    return <section className={['forge-details-card', overview && 'forge-details-orders', className].filter(Boolean).join(' ')}
        aria-labelledby={title && headingId}>
        {settingsSection && !controls ? heading : (title || controls) && <header className="forge-details-card-heading">
            {heading}
            {controls}
        </header>}
        {children}
    </section>;
}

export function DetailsSegmentedListCard({title, label, options, value, onChange, children}) {
    const id = useId();
    return <DetailsListCard title={title} overview controls={<DetailsSegmentedTabs
        id={id} label={label} options={options} value={value} onChange={onChange}/>}>
        <TabPanel parentId={id} id={value} selectedTabId={value} panel={children}/>
    </DetailsListCard>;
}

export function DetailsEmbeddedTable(props) {
    return <div className="forge-list-page--embedded forge-details-list-table">
        <BasicTable {...props} sizingMode="content"/>
    </div>;
}

export function DetailsContainedTabs({views}) {
    const id = useId();
    return <Tabs id={id} className="forge-form-panel-tabs forge-form-panel-tabs--contained forge-details-list-tabs"
        defaultSelectedTabId={views[0]?.id} animate={false} renderActiveTabPanelOnly>
        {views.map(({id, title, content}) => <Tab key={id} id={id} title={title} panel={content}
            panelClassName="forge-details-list-tab-panel"/>)}
    </Tabs>;
}
