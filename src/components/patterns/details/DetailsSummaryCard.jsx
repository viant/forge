import React from 'react';
import Typography from '../../Typography.jsx';
import StatusChip from '../../StatusChip.jsx';
import './detailsPage.css';

export function DetailsMetricList({metrics = [], comparison = false, lifetimeRole = 'small'}) {
    return <dl className="forge-details-metrics">{metrics.map(([label, value, lifetime, change]) => <div key={label}>
        <Typography as="dt" typeRole="small" className="forge-details-metric-label">{label}</Typography>
        <dd className="forge-details-metric-value">
            <Typography as="strong" typeRole="title">{value ?? lifetime}</Typography>
            {comparison && change && <Typography typeRole="small" className={change === 'Stable' ? 'forge-details-muted' : 'forge-details-metric-favorable'}>{change}</Typography>}
        </dd>
        {lifetime != null && <Typography as="dd" typeRole={lifetimeRole} className="forge-details-lifetime">
            Lifetime{value != null && <>{' '}<b>{lifetime}</b></>}
        </Typography>}
    </div>)}</dl>;
}

function PacingGraphic({pacing}) {
    const unavailable = Boolean(pacing.unavailableReason);
    const time = unavailable ? 0 : Math.max(0, Math.min(100, pacing.timePercent));
    const used = unavailable ? 0 : Math.max(0, Math.min(100, pacing.percent * time / 100));
    const className = unavailable ? 'forge-details-pacing forge-details-pacing--unavailable' : 'forge-details-pacing';
    const percent = unavailable ? '—' : Math.round(pacing.percent) + '%';
    return <figure className={className} aria-label="Budget and pacing">
        <div className="forge-details-gauge" aria-hidden="true">
            <span className="forge-details-arc forge-details-arc--budget" style={{'--arc-fill-angle': `${used * 2.7}deg`}}>
                <i className="forge-details-arc-cap"/><i className="forge-details-arc-cap forge-details-arc-cap--tip"/>
            </span>
            <span className="forge-details-arc forge-details-arc--time" style={{'--arc-fill-angle': `${time * 2.7}deg`}}>
                <i className="forge-details-arc-cap"/><i className="forge-details-arc-cap forge-details-arc-cap--tip"/>
            </span>
            <Typography as="strong" typeRole="title">{percent}</Typography>
        </div>
        <figcaption>
            <div className="forge-details-pacing-status">
                {!unavailable && <span className="forge-details-sr-only">{percent} pacing. </span>}{pacing.status}
            </div>
            {unavailable ? <Typography as="div" typeRole="small">{pacing.unavailableReason}</Typography> : <>
                <div className="forge-details-pacing-budget">{pacing.budget}</div>
                <div className="forge-details-pacing-time">{pacing.day}</div>
            </>}
        </figcaption>
    </figure>;
}

export function DetailsSummarySurface({label, children}) {
    return <section className="forge-details-card forge-details-summary" aria-label={label}>
        {children}
    </section>;
}

export function DetailsSummaryCard({label, name, nameAction, identifier, status, statusTone, description,
    pacing, metrics, comparison = false, reach, emptyContent, children}) {
    const heading = <Typography as="h2" typeRole="display">{name}</Typography>;
    return <DetailsSummarySurface label={label}>
        <header>
            <div className="forge-details-identity">
                {nameAction ? <div className="forge-details-identity-name">{heading}
                    <div className="forge-details-identity-action">{nameAction}</div>
                </div> : heading}
                {identifier != null && <Typography typeRole="code" className="forge-details-muted">{identifier}</Typography>}
                {status && <StatusChip tone={statusTone}>{status}</StatusChip>}
            </div>
            {description && <Typography as="p" typeRole="body" className="forge-details-duration">{description}</Typography>}
        </header>
        {emptyContent ?? (pacing ? <div className="forge-details-summary-body">
            <PacingGraphic pacing={pacing}/>
            <div className="forge-details-summary-metrics">
                <DetailsMetricList metrics={metrics} comparison={comparison}/>
                {reach && <div className="forge-details-reach"><Typography typeRole="small">{reach.label}</Typography>
                    <dl aria-label={reach.label}>{reach.values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                </div>}
            </div>
        </div> : metrics && <div className="forge-details-record-metrics"><DetailsMetricList metrics={metrics}/></div>)}
        {children}
    </DetailsSummarySurface>;
}
