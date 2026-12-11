import React from 'react';
import ChartSkeleton from '../../ChartSkeleton.jsx';
import SoftSkeleton, {SoftBlock} from '../../SoftSkeleton.jsx';
import Table, {TableHead} from '../../table/Table.jsx';
import TableBackfill from '../../table/basic/TableBackfill.jsx';
import {DetailsOverview} from './DetailsPagePattern.jsx';

const loadingContext = {signals: {control: {value: {loading: true}}}};

export function DetailsPageSkeleton({label = 'Loading details…', columns, hasDelivery}) {
    const skeletonColumns = columns.slice(0, 4);
    return <div data-forge-data-state="loading">
        <span className="forge-details-sr-only" role="status">{label}</span>
        <div aria-hidden="true">
            <section className="forge-details-card forge-details-summary">
                <header>
                    <SoftSkeleton lines={1} height={28} style={{width: 'min(100%, 25rem)'}}/>
                    <SoftSkeleton lines={1} height={14} style={{width: 'min(75%, 20rem)'}}/>
                </header>
                {hasDelivery ? <div className="forge-details-summary-body">
                    <div className="forge-details-pacing">
                        <SoftBlock height={86} className="forge-details-skeleton-gauge"/>
                        <SoftSkeleton lines={1} style={{width: 'min(55%, 9rem)'}}/>
                    </div>
                    <div className="forge-details-summary-metrics">
                        <div className="forge-details-metrics">
                            {Array.from({length: 5}, (_, index) => <SoftSkeleton key={index} lines={1} style={{width: '65%'}}/>)}
                        </div>
                        <div className="forge-details-reach">
                            <SoftSkeleton lines={1} style={{width: 'min(100%, 24rem)'}}/>
                        </div>
                    </div>
                </div> : <div className="forge-details-metrics forge-details-record-metrics">
                    <SoftSkeleton lines={1} height={28} style={{width: '70%'}}/>
                    <SoftSkeleton lines={1} height={28} style={{width: '70%'}}/>
                </div>}
            </section>
            <div className="forge-details-sticky-tabs">
                <div className="forge-section-tab-rail forge-details-skeleton-tabs">
                    {Array.from({length: 4}, (_, index) => <SoftSkeleton key={index} lines={1}/>)}
                </div>
            </div>
            <DetailsOverview hasDelivery={hasDelivery}>
                {hasDelivery && <><section className="forge-details-card forge-details-glance">
                    <div className="forge-details-card-heading"><SoftSkeleton lines={1} style={{width: '40%'}}/></div>
                    <ChartSkeleton type="line" height={200} seriesCount={2}/>
                </section>
                <section className="forge-details-card forge-details-kpis">
                    <div className="forge-details-card-heading"><SoftSkeleton lines={1} style={{width: '32%'}}/></div>
                    <div className="forge-details-metrics">
                        {Array.from({length: 3}, (_, index) => <SoftSkeleton key={index} lines={1} style={{width: '75%'}}/>)}
                    </div>
                </section></>}
                <section className="forge-details-card forge-details-properties">
                    <div className="forge-details-card-heading"><SoftSkeleton lines={1} style={{width: '65%'}}/></div>
                    <div className="forge-details-editor-sections">
                        {Array.from({length: 3}, (_, index) => <SoftSkeleton key={index} lines={1}/>)}
                    </div>
                </section>
                <section className="forge-details-card forge-details-orders">
                    <div className="forge-details-card-heading"><SoftSkeleton lines={1} style={{width: '32%'}}/></div>
                    <div className="forge-details-card-heading">
                        <SoftSkeleton lines={1} height={32} style={{width: 'min(45%, 10rem)'}}/>
                        <SoftSkeleton lines={1} height={32} style={{width: 'min(45%, 14rem)'}}/>
                    </div>
                    <div className="basic-table-wrapper forge-details-skeleton-table">
                        <Table heading={<TableHead columns={skeletonColumns}
                            renderCell={() => <th><SoftSkeleton lines={1} height={10}/></th>}/>}
                            body={<tbody><TableBackfill context={loadingContext} rowCount={2}
                                skeletonColumns={skeletonColumns}/></tbody>}/>
                    </div>
                </section>
            </DetailsOverview>
        </div>
    </div>;
}
