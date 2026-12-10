import React, {useId, useMemo, useState} from 'react';
import {Callout, Tab, Tabs} from '@blueprintjs/core';
import Icon from '../Icon.jsx';
import {signal} from '@preact/signals-react';
import AccessibleSection from '../AccessibleSection.jsx';
import Button from '../Button.jsx';
import Chart from '../Chart.jsx';
import {DocumentPresentationContext} from '../documentPresentation.js';
import EmptyState from '../EmptyState.jsx';
import SoftSkeleton from '../SoftSkeleton.jsx';
import ProgressBar from '../control/ProgressBar.jsx';
import DashboardTableContent from '../dashboard/DashboardTableContent.jsx';
import ReportRuntime from '../dashboard/ReportRuntime.jsx';
import StatusChip from '../StatusChip.jsx';
import Typography, {typographyProps} from '../Typography.jsx';
import {DateRangePresetInput} from '../../packs/blueprint/index.jsx';
import {resolveDateRangePreset} from '../../packs/blueprint/dateRangePreset.js';
import {formatDisplayValue} from '../../utils/formatValue.js';
import './sampleDashboard.css';

// Independently invented catalog data. No product reader, customer record,
// account permission or live save is used by this composition example.
const dailyPlan = 160000;
const snapshotDate = new Date('2026-11-30T12:00:00Z');
const dailyAmounts = [151, 158, 163, 154, 123, 118, 159, 166, 169, 171, 155, 130, 125, 160, 172, 176, 113, 141, 132, 138, 189, 174, 170, 168, 152, 135, 129, 162, 170, 98];
export const dashboardDays = dailyAmounts.map((amount, index) => ({
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
    spend: amount * 1000,
    total: amount * 1000,
    plan: dailyPlan,
}));
const initialRange = {start: '2026-11-01', end: '2026-11-30'};
// The same admitted preset configuration as the Date Range Input specimen.
// This snapshot stays deterministic; a product supplies its own source date.
const presets = [
    ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'],
    ['month_to_date', 'Month to date'], ['current_month', 'Month'],
    ['last_month', 'Last Month'], ['quarter_to_date', 'Quarter to date'],
    ['year_to_date', 'Year to date'], ['year', 'Year'],
    ['lifetime', 'Lifetime'], ['custom', 'Custom'],
].map(([value, label]) => ({value, label}));
const groups = [
    {label: 'Critical', detail: 'Under 70% of plan', count: 9, tone: 'danger'},
    {label: 'Behind', detail: '70–90% of plan', count: 18, tone: 'warning'},
    {label: 'On track', detail: '90–110% of plan', count: 86, tone: 'success'},
    {label: 'Ahead', detail: 'Over 110% of plan', count: 11, tone: 'info'},
];
export const dashboardCampaigns = [
    {id: 'sample-1', name: 'Winter discovery', advertiser: 'Cedar studio', pacing: .59, gap: -38700, cause: 'Deal floors are above the clearing price.', action: 'Review deals'},
    {id: 'sample-2', name: 'Weekend stories', advertiser: 'Harbor collective', pacing: .64, gap: -29400, cause: 'The audience is too narrow for the remaining budget.', action: 'Review audience'},
    {id: 'sample-3', name: 'New season', advertiser: 'Meadow goods', pacing: .67, gap: -21800, cause: 'Two creative assets need a format correction.', action: 'Review creatives'},
    {id: 'sample-4', name: 'Neighborhood launch', advertiser: 'Birch kitchen', pacing: .75, gap: -16300, cause: 'The frequency cap has been reached for many households.', action: 'Review frequency'},
    {id: 'sample-5', name: 'Always exploring', advertiser: 'Fieldwork travel', pacing: .81, gap: -12700, cause: 'The average bid is below the clearing price.', action: 'Review bid'},
];
const campaignScopes = [{value: 'attention', label: 'Behind Plan'}, {value: 'critical', label: 'Critical'}];
const columns = [
    {key: 'name', label: 'Campaign', minWidth: 160, flex: true},
    {key: 'pacing', label: 'Pacing', format: 'percentFraction', width: 100},
    {key: 'gap', label: 'Gap to plan', format: 'currency', align: 'right', width: 112},
    {key: 'cause', label: 'Likely cause', minWidth: 210, flex: true},
    {key: 'action', label: 'Next step', width: 184},
];
const goalMetrics = [
    {id: 'cpa', label: 'Average CPA', value: 20.8, format: 'currency2', goal: '$23.00', comparison: '10% better than goal', count: 24, total: 34, tone: 'success'},
    {id: 'roas', label: 'Average ROAS', value: '3.7×', goal: '3.4×', comparison: '9% better than goal', count: 22, total: 34, tone: 'success'},
    {id: 'conversion', label: 'Conversion rate', value: .028, format: 'percentFraction', goal: '3.1%', comparison: '10% below goal', count: 16, total: 34, tone: 'danger'},
];
const attentionItems = [
    {id: 'creatives', value: '3 rejected', label: 'Creatives', description: 'Two more expire within 7 days. Five campaigns are affected.', action: 'Review creatives'},
    {id: 'deals', value: '14 deals', label: 'No spend in 7 days', description: 'Four of these deals are not receiving bid requests.', action: 'Review deals'},
    {id: 'pixels', value: '2 pixels', label: 'Not firing', description: 'Three campaigns need events to optimize for conversions.', action: 'Review events'},
    {id: 'flights', value: '5 flights', label: 'End within 7 days', description: 'Two still have more than 15% of their budget to spend.', action: 'Review flights'},
];
const money = value => `${value < 0 ? '−' : ''}$${formatDisplayValue(Math.abs(value), 'compactNumber')}`;
const percent = value => `${Math.round(value * 100)}%`;

function Metric({id, label, value, format, suffix, description, comparison, loading = false}) {
    if (loading) return <div aria-label={`${label} loading`}><Typography typeRole="label">{label}</Typography><SoftSkeleton lines={1} height={32}/></div>;
    const block = {id, kind: 'kpiBlock', title: label, content: {
        valueLabel: label, value, valueFormat: format, suffix, description, rowCount: value == null ? 0 : 1,
        ...(comparison ? {secondaryField: 'change', secondaryValue: comparison.value,
            secondaryFormat: comparison.format || 'percentFraction', secondaryLabel: comparison.label, secondaryTrend: true} : {}),
    }};
    return <ReportRuntime reportSpec={{viewer: {appearance: 'document'}, blocks: [block]}}
        reportFill={{blocks: [block], datasets: [], diagnostics: []}} presentationMode="report"/>;
}

function Panel({title, subtitle, children, actions, rightElement, className = ''}) {
    return <AccessibleSection title={title ? <Typography typeRole="heading">{title}</Typography> : undefined}
        subtitle={subtitle ? <Typography typeRole="small" className="catalog-dashboard-muted">{subtitle}</Typography> : undefined}
        appearance="document" collapsible={false}
        actions={actions} rightElement={rightElement} className={`catalog-dashboard-panel ${className}`}>
        {children}
    </AccessibleSection>;
}

export default function SampleDashboard({thumbnail = false, state = 'Default'}) {
    const id = useId();
    const [range, setRange] = useState(initialRange);
    const [preset, setPreset] = useState('current_month');
    const [scope, setScope] = useState('attention');
    const [notice, setNotice] = useState('');
    const [recovered, setRecovered] = useState(false);
    const effectiveState = recovered ? 'Default' : state;
    const loading = effectiveState === 'Loading';
    const unavailable = effectiveState === 'Error';
    const empty = effectiveState === 'Empty';
    const days = useMemo(() => dashboardDays.filter(row => row.date >= range.start && row.date <= range.end), [range]);
    const ready = !loading && !unavailable && !empty && days.length > 0;
    const spend = days.reduce((sum, row) => sum + row.total, 0);
    const plan = days.reduce((sum, row) => sum + row.plan, 0);
    const pacing = plan ? spend / plan : 0;
    const visibleRows = scope === 'critical' ? dashboardCampaigns.filter(row => row.pacing < .7) : dashboardCampaigns;
    const tableContext = useMemo(() => ({signals: {
        collection: signal(ready ? visibleRows : []),
        control: signal({loading, error: unavailable ? 'Campaigns could not load. Try again.' : null}),
        selection: signal(null),
    }}), [ready, scope, loading, unavailable]);
    const chartContext = useMemo(() => ({signals: {
        collection: signal(ready ? days : []),
        control: signal({loading, error: unavailable ? 'Daily spend could not load. Try again.' : null}),
        selection: signal(null), input: signal({}),
    }}), [ready, days, loading, unavailable]);
    const chart = useMemo(() => ({
        appearance: 'document', type: 'composed', height: 280, animation: false,
        showControls: false, showLegend: true,
        xAxis: {dataKey: 'date', tickFormat: 'MMM d', valueMode: 'civil'},
        yAxis: {format: 'currency', domain: [0, 200000]},
        series: {values: [
            {value: 'spend', name: 'Daily spend', type: 'bar', format: 'currency'},
            {value: 'plan', name: 'Planned spend', type: 'line', format: 'currency'},
        ]},
    }), []);
    const inspect = row => setNotice(`${row.name}: ${percent(row.pacing)} of plan. ${row.cause} ${row.action} is a sample action; no live record was opened.`);
    const focusCampaigns = nextScope => {
        setScope(nextScope);
        document.getElementById(`${id}-campaigns`)?.scrollIntoView({behavior: 'auto', block: 'nearest'});
    };
    if (thumbnail && loading) return <div className="catalog-dashboard-thumbnail catalog-full" aria-label="Dashboard loading"><Typography typeRole="label">Loading overview</Typography><SoftSkeleton lines={3}/></div>;
    if (thumbnail && !ready) return <EmptyState icon={unavailable ? 'lucide:circle-alert' : 'lucide:chart-no-axes-combined'}
        title={unavailable ? 'Dashboard could not load' : 'No activity for this period'}
        description={unavailable ? 'Try again to load the overview.' : 'Choose another reporting period.'}/>;
    if (thumbnail) return <div className="catalog-dashboard-thumbnail catalog-full">
        <Typography as="strong" typeRole="label">Today at a glance</Typography>
        <div className="catalog-dashboard-metrics">
            <Metric id={`${id}-thumb-spend`} label="Spend" value={money(spend)}/>
            <Metric id={`${id}-thumb-pacing`} label="Pacing to plan" value={percent(pacing)}/>
        </div>
        <StatusChip tone="warning">27 campaigns need attention</StatusChip>
        <Typography typeRole="small">Shared charts, metrics, tables and actions</Typography>
    </div>;
    return <div className="catalog-dashboard-example" data-dashboard-state={effectiveState}>
        <section className="catalog-dashboard-pattern" aria-label="Dashboard pattern example">
            <header className="catalog-dashboard-header">
                <div><Typography as="h2" typeRole="display">Overview</Typography>
                    <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Sample campaign portfolio · November 2026</Typography></div>
                <div className="catalog-dashboard-period"><DateRangePresetInput item={{id: `${id}-period`, label: 'Reporting period'}} value={preset} range={range}
                    options={presets} customApplyEnabled
                    onPresetRequest={option => {const next = resolveDateRangePreset(option.value, snapshotDate, initialRange.start); setPreset(option.value); if (next) setRange({start: next.start, end: next.end}); return true;}}
                    onRangeChange={next => {setPreset('custom'); setRange(next);}}/></div>
            </header>
            <section className="catalog-dashboard-intro" aria-labelledby={`${id}-glance`}>
                <div><Typography as="h3" typeRole="title" id={`${id}-glance`}>Today at a glance</Typography>
                    <Typography as="p" typeRole="body" className="catalog-dashboard-muted">
                        {ready ? `9 campaigns are critically behind plan. Spend is ${money(Math.max(0, plan - spend))} under plan for the selected period.` : 'Review spend, pacing and the campaigns that need attention.'}
                    </Typography></div>
                <Button variant="primary" disabled={!ready} onClick={() => focusCampaigns('critical')}>Review critical campaigns</Button>
            </section>
            {!ready && !loading && <EmptyState icon={unavailable ? 'lucide:circle-alert' : 'lucide:chart-no-axes-combined'}
                title={unavailable ? 'Dashboard could not load' : 'No activity for this period'}
                description={unavailable ? 'Try again to load the overview and campaign details.' : 'Choose another reporting period to see activity.'}
                actionLabel={unavailable ? 'Try again' : 'Show sample activity'} onAction={() => {setRecovered(true); if (!unavailable) {setRange(initialRange); setPreset('current_month');}}}/>}
            {ready || loading ? <>
                <section className="catalog-dashboard-summary" aria-labelledby={`${id}-summary-title`}>
                    <Typography as="h3" typeRole="section" id={`${id}-summary-title`}>{presets.find(option => option.value === preset)?.label || 'Selected dates'} · all campaigns</Typography>
                    <div className="catalog-dashboard-metrics" aria-busy={loading}>
                        {[
                            ['spend', 'Spend', money(spend)], ['pacing', 'Pacing to plan', percent(pacing)],
                            ['impressions', 'Impressions', formatDisplayValue(Math.round(spend / 14.2 * 1000), 'compactNumber')],
                            ['cpm', 'Average CPM', '$14.20'], ['active', 'Active campaigns', 124], ['attention', 'Need attention', 27],
                        ].map(([key, label, value]) => <Metric key={key} id={`${id}-${key}`} label={label} value={value} loading={loading}/>)}
                    </div>
                </section>
                <div className="catalog-dashboard-grid">
                    <Panel className="catalog-dashboard-wide catalog-dashboard-chart">
                        <DocumentPresentationContext.Provider value={true}>
                            <Chart container={{id: `${id}-spend-chart`, title: 'Daily spend', chart}} context={chartContext}
                                embedded showControls={false} allowTableSwitch onDatumSelect={selection => setNotice(`${selection.category ?? selection.row?.date ?? 'Daily spend'} selected. Use the chart data table to inspect the exact values.`)}/>
                        </DocumentPresentationContext.Provider>
                        <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Selected period · all campaigns. Daily plan: {money(dailyPlan)}. The final day includes partial activity. Values are in US dollars.</Typography>
                    </Panel>
                    <Panel title="Pacing to goal" subtitle="124 active campaigns · spend vs. plan to date"
                        actions={<Button variant="link" disabled={loading} onClick={() => focusCampaigns('attention')}>Review campaigns behind plan (27)</Button>}>
                        <div className="catalog-dashboard-pacing">
                            {loading ? <SoftSkeleton lines={1} height={32}/> : <Typography as="p" typeRole="display">{percent(pacing)}</Typography>}
                            <Typography as="p" typeRole="body" className="catalog-dashboard-muted">of planned spend delivered</Typography>
                        </div>
                        {loading ? <SoftSkeleton lines={1} height={8}/> : <ProgressBar value={Math.round(pacing * 100)} label="Planned spend delivered" text={`${money(spend)} of ${money(plan)}`} progress={{appearance: 'inline'}}/>}
                        <dl className="catalog-dashboard-status-list">{groups.map(group => <div key={group.label}>
                            <dt><StatusChip tone={group.tone}>{group.label}</StatusChip><Typography typeRole="small" className="catalog-dashboard-muted">{group.detail}</Typography></dt>
                            <Typography as="dd" typeRole="label">{loading ? '—' : group.count}</Typography>
                        </div>)}</dl>
                    </Panel>
                    <div id={`${id}-campaigns`} className="catalog-dashboard-wide catalog-dashboard-campaigns">
                        <Panel title="Under-delivering campaigns" subtitle={scope === 'critical' ? '3 sample campaigns shown · 9 critically behind plan' : 'Largest gap to plan first · 5 sample campaigns shown from 27 below 90%'}>
                            <Tabs id={`${id}-campaign-scope`} className="forge-segmented-tabs catalog-dashboard-campaign-tabs"
                                selectedTabId={scope} onChange={setScope} animate={false}>
                                {campaignScopes.map(option => <Tab key={option.value} id={option.value} title={option.label} disabled={loading} panel={
                            <DashboardTableContent container={{id: `${id}-campaign-table-${option.value}`, columns, tablePresentation: {variant: 'document'}}}
                                context={tableContext} renderCellContent={({value, row, column}) => {
                                    if (column.key === 'name') return <div className="catalog-dashboard-identity"><Typography typeRole="label">{value}</Typography><Typography typeRole="small" className="catalog-dashboard-muted">{row.advertiser}</Typography></div>;
                                    if (column.key === 'gap') return <Typography typeRole="body" data-forge-value-type="number" style={{color: value < 0 ? 'var(--forge-status-danger-foreground)' : value > 0 ? 'var(--forge-status-success-foreground)' : undefined}}>{money(value)}</Typography>;
                                    if (column.key === 'pacing') return <StatusChip tone={value < .7 ? 'danger' : 'warning'}>{percent(value)}</StatusChip>;
                                    if (column.key === 'action') return <Button variant="link" onClick={() => inspect(row)}>{value}</Button>;
                                    return undefined;
                                }}/>
                                }/>)}
                            </Tabs>
                        </Panel>
                    </div>
                    <Panel title="Performance vs. goal" subtitle="34 campaigns with goals · last-touch attribution"
                        actions={<Button variant="link" disabled={loading} onClick={() => setNotice('Sample goal review: 18 campaigns are below their conversion-rate goal. No live records were changed.')}>Review campaigns off goal</Button>}>
                        <div className="catalog-dashboard-goals">{goalMetrics.map(metric => <section key={metric.id} aria-label={metric.label}>
                            <div className="catalog-dashboard-goal-heading"><Typography typeRole="label">{metric.label}</Typography><Typography typeRole="small" className="catalog-dashboard-muted">Goal {metric.goal}</Typography></div>
                            {loading ? <SoftSkeleton lines={3}/> : <>
                                <div className="catalog-dashboard-goal-value"><Typography typeRole="metric">{formatDisplayValue(metric.value, metric.format)}</Typography><Typography typeRole="small" style={{color: `var(--forge-status-${metric.tone}-foreground)`}}>{metric.comparison}</Typography></div>
                                <ProgressBar value={metric.count} maxValue={metric.total} label={`${metric.label}: campaigns meeting goal`}
                                    text={`${metric.count} of ${metric.total}`} progress={{appearance: 'inline'}}/>
                                <Typography typeRole="small" className="catalog-dashboard-muted">Campaigns meeting goal</Typography>
                            </>}
                        </section>)}</div>
                    </Panel>
                </div>
                <Panel title="Also needs attention" className="catalog-dashboard-attention">
                    <div className="catalog-dashboard-attention-grid">{attentionItems.map(item => <section key={item.id} aria-labelledby={`${id}-attention-${item.id}`}>
                        <Typography as="h4" typeRole="section" id={`${id}-attention-${item.id}`}>{item.label}</Typography>
                        {loading ? <SoftSkeleton lines={3}/> : <><Typography typeRole="metric">{item.value}</Typography><Typography as="p" typeRole="small" className="catalog-dashboard-muted">{item.description}</Typography></>}
                        <Button variant="link" disabled={loading} onClick={() => setNotice(`${item.value}: ${item.description} This example keeps the review local.`)}>{item.action}</Button>
                    </section>)}</div>
                </Panel>
                <Panel title="Portfolio signals" rightElement={<Typography typeRole="small" className="catalog-dashboard-muted">Selected period vs. previous period</Typography>}>
                    <div className="catalog-dashboard-metrics catalog-dashboard-metrics--signals">{[
                        ['reach', 'Direct access share', .36, .03], ['match', 'Household match rate', .72, .02],
                        ['content', 'Content alignment', .29, .05], ['attention', 'Attention rate', .46, .04],
                    ].map(([key, label, value, change]) => <Metric key={key} id={`${id}-signal-${key}`} label={label} value={value} loading={loading}
                        format="percentFraction" comparison={{value: Math.round(change * 100), format: 'number', label: 'Percentage points'}}/>)}</div>
                </Panel>
            </> : null}
            {notice && <Callout {...typographyProps('body')} data-forge-status="info" icon={<Icon name="lucide:info" className="bp6-icon"/>} className="catalog-dashboard-notice" role="status" aria-live="polite">{notice}</Callout>}
            <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Illustrative November 2026 data for design review. Campaign names, advertisers and figures are invented. Actions stay within this example.</Typography>
        </section>
    </div>;
}
