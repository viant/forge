import React from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {ScopedChildContainer} from '../../Container.jsx';
import {isDataSourceBindingContainer} from '../../containerSemantics.js';
import {isContainerVisible, resolveChildContext, trackContainerVisibility} from '../../visibleWhen.js';
import {registerContainerRenderer} from '../../../runtime/containerRendererRegistry.js';
import {DetailsListCard} from './DetailsListCard.jsx';
import {DetailsOverview, DetailsPagePattern} from './DetailsPagePattern.jsx';
import {DetailsSummarySurface} from './DetailsSummaryCard.jsx';

const breadcrumbsRole = 'details-breadcrumbs';
const periodRole = 'details-period';

function DetailsRegion({region, context, isActive, dataSourceFetchMode, dataSourceRef}) {
    useSignals();
    const reference = region.dataSourceRef || dataSourceRef;
    const regionContext = context.metadata?.dataSource?.[reference]
        ? resolveChildContext(context, reference) : context;
    trackContainerVisibility(region, regionContext);
    const visible = !isDataSourceBindingContainer(region) && isContainerVisible(region, regionContext);
    const isHeaderSlot = region.role === breadcrumbsRole || region.role === periodRole;
    return <div className="forge-details-authored-region" hidden={!visible}>
        <ScopedChildContainer container={isHeaderSlot ? {...region, role: undefined} : region}
            context={context} dataSourceRef={reference} isActive={isActive}
            dataSourceFetchMode={dataSourceFetchMode} sizingMode={region.sizingMode || 'content'}/>
    </div>;
}

function renderRegion(region, scope) {
    return <DetailsRegion key={region.id} region={region} {...scope}/>;
}

function AuthoredDetailsPage({container, ...scope}) {
    const regions = container.containers ?? [];
    const breadcrumbs = regions.find(region => region.role === breadcrumbsRole);
    const period = regions.find(region => region.role === periodRole);
    const header = breadcrumbs || period ? {
        breadcrumbs: breadcrumbs && renderRegion(breadcrumbs, scope),
        period: period && renderRegion(period, scope),
    } : undefined;
    return <DetailsPagePattern header={header} className={container.className} data-forge-authored-details-page="">
        {regions.filter(region => region !== breadcrumbs && region !== period)
            .map(region => renderRegion(region, scope))}
    </DetailsPagePattern>;
}

function AuthoredDetailsOverview({container, ...scope}) {
    return <DetailsOverview hasDelivery={container.appearance !== 'records'}>
        {(container.containers ?? []).map(region => renderRegion(region, scope))}
    </DetailsOverview>;
}

function AuthoredDetailsSummary({container, ...scope}) {
    return <DetailsSummarySurface label={container.title}>
        {(container.containers ?? []).map(region => renderRegion(region, scope))}
    </DetailsSummarySurface>;
}

function AuthoredDetailsCard({container, ...scope}) {
    return <DetailsListCard title={container.title} className={container.className} overview={container.appearance === 'related'}>
        {(container.containers ?? []).map(region => renderRegion(region, scope))}
    </DetailsListCard>;
}

registerContainerRenderer('details.page', AuthoredDetailsPage, {nativeBoundaries: true});
registerContainerRenderer('details.overview', AuthoredDetailsOverview, {nativeBoundaries: true});
registerContainerRenderer('details.summary', AuthoredDetailsSummary, {nativeBoundaries: true});
registerContainerRenderer('details.card', AuthoredDetailsCard, {nativeBoundaries: true});
