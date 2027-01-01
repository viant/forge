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
const dailyPlan = 1600;
const snapshotDate = new Date('2027-01-27T12:00:00Z');
const dailyAmounts = [151, 158, 163, 154, 123, 118, 159, 166, 169, 171, 155, 130, 125, 160, 172, 176, 113, 141, 132, 138, 189, 174, 170, 168, 152, 135, 129];
export const dashboardDays = dailyAmounts.map((amount, index) => ({
    date: `2027-01-${String(index + 1).padStart(2, '0')}`,
    completed: amount * 10,
    total: amount * 10,
    plan: dailyPlan,
}));
const initialRange = {start: '2027-01-01', end: '2027-01-27'};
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
    {label: 'Behind', detail: '70% to under 90% of plan', count: 18, tone: 'warning'},
    {label: 'On track', detail: '90–110% of plan', count: 86, tone: 'success'},
    {label: 'Ahead', detail: 'Over 110% of plan', count: 11, tone: 'info'},
];
export const dashboardProjects = [
    {id: 'sample-1', name: 'Guide update', workspace: 'Documentation', progress: .59, gap: -387, cause: 'Three chapters still need a reviewer.', action: 'Review owners'},
    {id: 'sample-2', name: 'Template library', workspace: 'Design', progress: .64, gap: -294, cause: 'The team is waiting for layout approval.', action: 'Review layouts'},
    {id: 'sample-3', name: 'Data cleanup', workspace: 'Operations', progress: .67, gap: -218, cause: 'Two files need a format correction.', action: 'Review files'},
    {id: 'sample-4', name: 'Team onboarding', workspace: 'Training', progress: .75, gap: -163, cause: 'Two workshops moved to next month.', action: 'Review dates'},
    {id: 'sample-5', name: 'Access review', workspace: 'Administration', progress: .81, gap: -127, cause: 'Several roles still need an owner.', action: 'Review roles'},
];
const projectScopes = [{value: 'attention', label: 'Behind Plan'}, {value: 'critical', label: 'Critical'}];
const columns = [
    {key: 'name', label: 'Project', minWidth: 160, flex: true},
    {key: 'progress', label: 'Progress', format: 'percentFraction', width: 100},
    {key: 'gap', label: 'Gap to plan', format: 'number', align: 'right', width: 112},
    {key: 'cause', label: 'Likely cause', minWidth: 210, flex: true},
    {key: 'action', label: 'Next step', width: 184},
];
const goalMetrics = [
    {id: 'reviewTime', label: 'Review time', value: '20.8 h', goal: '23 h', comparison: '10% less time than goal', count: 24, total: 34, tone: 'success'},
    {id: 'dailyTasks', label: 'Daily tasks per project', value: 25, format: 'number', goal: '23', comparison: '9% above goal', count: 22, total: 34, tone: 'success'},
    {id: 'onTime', label: 'On-time completion', value: .81, format: 'percentFraction', goal: '90%', comparison: '10% below goal', count: 16, total: 34, tone: 'danger'},
];
const attentionItems = [
    {id: 'approvals', value: '3 overdue', label: 'Approvals', description: 'Five projects are waiting for these decisions.', action: 'Review approvals'},
    {id: 'idle', value: '14 tasks', label: 'No updates in 7 days', description: 'Four of these tasks still need an owner.', action: 'Review tasks'},
    {id: 'blocked', value: '2 teams', label: 'Blocked teams', description: 'Both teams need access to shared files.', action: 'Review access'},
    {id: 'due', value: '5 projects', label: 'Due within 7 days', description: 'Two still have more than 15% of their tasks open.', action: 'Review deadlines'},
];
const taskCount = value => formatDisplayValue(value, 'number');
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
    const [preset, setPreset] = useState('month_to_date');
    const [scope, setScope] = useState('attention');
    const [notice, setNotice] = useState('');
    const [recovered, setRecovered] = useState(false);
    const effectiveState = recovered ? 'Default' : state;
    const loading = effectiveState === 'Loading';
    const unavailable = effectiveState === 'Error';
    const empty = effectiveState === 'Empty';
    const days = useMemo(() => dashboardDays.filter(row => row.date >= range.start && row.date <= range.end), [range]);
    const ready = !loading && !unavailable && !empty && days.length > 0;
    const completed = days.reduce((sum, row) => sum + row.total, 0);
    const plan = days.reduce((sum, row) => sum + row.plan, 0);
    const progress = plan ? completed / plan : 0;
    const visibleRows = scope === 'critical' ? dashboardProjects.filter(row => row.progress < .7) : dashboardProjects;
    const tableContext = useMemo(() => ({signals: {
        collection: signal(ready ? visibleRows : []),
        control: signal({loading, error: unavailable ? 'Projects could not load. Try again.' : null}),
        selection: signal(null),
    }}), [ready, scope, loading, unavailable]);
    const chartContext = useMemo(() => ({signals: {
        collection: signal(ready ? days : []),
        control: signal({loading, error: unavailable ? 'Daily task totals could not load. Try again.' : null}),
        selection: signal(null), input: signal({}),
    }}), [ready, days, loading, unavailable]);
    const chart = useMemo(() => ({
        appearance: 'document', type: 'composed', height: 280, animation: false,
        showControls: false, showLegend: true,
        xAxis: {dataKey: 'date', tickFormat: 'MMM d', valueMode: 'civil'},
        yAxis: {format: 'number', domain: [0, 2000]},
        series: {values: [
            {value: 'completed', name: 'Completed tasks', type: 'bar', format: 'number'},
            {value: 'plan', name: 'Planned tasks', type: 'line', format: 'number'},
        ]},
    }), []);
    const inspect = row => setNotice(`${row.name}: ${percent(row.progress)} of plan. ${row.cause} ${row.action} is a sample action; no live record was opened.`);
    const focusProjects = nextScope => {
        setScope(nextScope);
        const projects = document.getElementById(`${id}-projects`);
        projects?.querySelector(`[role="tab"][data-tab-id="${nextScope}"]`)?.focus({preventScroll: true});
        projects?.scrollIntoView({behavior: 'auto', block: 'nearest'});
    };
    if (thumbnail && loading) return <div className="catalog-dashboard-thumbnail catalog-full" aria-label="Dashboard loading"><Typography typeRole="label">Loading overview</Typography><SoftSkeleton lines={3}/></div>;
    if (thumbnail && !ready) return <EmptyState icon={unavailable ? 'lucide:circle-alert' : 'lucide:chart-no-axes-combined'}
        title={unavailable ? 'Dashboard could not load' : 'No activity for this period'}
        description={unavailable ? 'Try again to load the overview.' : 'Choose another reporting period.'}/>;
    if (thumbnail) return <div className="catalog-dashboard-thumbnail catalog-full">
        <Typography as="strong" typeRole="label">Today at a glance</Typography>
        <div className="catalog-dashboard-metrics">
            <Metric id={`${id}-thumb-completed`} label="Tasks completed" value={taskCount(completed)}/>
            <Metric id={`${id}-thumb-progress`} label="Progress vs. plan" value={percent(progress)}/>
        </div>
        <StatusChip tone="warning">27 projects need attention</StatusChip>
        <Typography typeRole="small">Shared charts, metrics, tables and actions</Typography>
    </div>;
    return <div className="catalog-dashboard-example" data-dashboard-state={effectiveState}>
        <section className="catalog-dashboard-pattern" aria-label="Dashboard pattern example">
            <header className="catalog-dashboard-header">
                <div><Typography as="h2" typeRole="display" id={`${id}-glance`}>Today at a glance</Typography>
                    <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Sample project portfolio · January 2027</Typography></div>
                <div className="catalog-dashboard-period"><DateRangePresetInput item={{id: `${id}-period`, label: 'Reporting period'}} value={preset} range={range}
                    options={presets} customApplyEnabled
                    onPresetRequest={option => {const next = resolveDateRangePreset(option.value, snapshotDate, initialRange.start); setPreset(option.value); if (next) setRange({start: next.start, end: next.end}); return true;}}
                    onRangeChange={next => {setPreset('custom'); setRange(next);}}/></div>
            </header>
            <section className="catalog-dashboard-intro" aria-labelledby={`${id}-glance`}>
                <div><Typography as="p" typeRole="body" className="catalog-dashboard-muted">
                        {ready ? `9 projects are critically behind plan. Teams completed ${taskCount(completed)} tasks against a plan of ${taskCount(plan)} for this period.` : 'Review task progress and the projects that need attention.'}
                    </Typography></div>
                <Button variant="primary" disabled={!ready} onClick={() => focusProjects('critical')}>Review critical projects</Button>
            </section>
            {!ready && !loading && <EmptyState icon={unavailable ? 'lucide:circle-alert' : 'lucide:chart-no-axes-combined'}
                title={unavailable ? 'Dashboard could not load' : 'No activity for this period'}
                description={unavailable ? 'Try again to load the overview and project details.' : 'Choose another reporting period to see activity.'}
                actionLabel={unavailable ? 'Try again' : 'Show sample activity'} onAction={() => {setRecovered(true); if (!unavailable) {setRange(initialRange); setPreset('month_to_date');}}}/>}
            {ready || loading ? <>
                <section className="catalog-dashboard-summary" aria-label="Workspace metrics">
                    <div className="catalog-dashboard-metrics" aria-busy={loading}>
                        {[
                            ['completed', 'Tasks completed', taskCount(completed)], ['progress', 'Progress vs. plan', percent(progress)],
                            ['planned', 'Tasks planned', taskCount(plan)],
                            ['average', 'Daily average', taskCount(days.length ? Math.round(completed / days.length) : 0)], ['active', 'Active projects', 124], ['attention', 'Need attention', 27],
                        ].map(([key, label, value]) => <Metric key={key} id={`${id}-${key}`} label={label} value={value} loading={loading}/>)}
                    </div>
                </section>
                <div className="catalog-dashboard-grid">
                    <Panel className="catalog-dashboard-wide catalog-dashboard-chart">
                        <DocumentPresentationContext.Provider value={true}>
                            <Chart container={{id: `${id}-completed-chart`, title: 'Daily task totals', chart}} context={chartContext}
                                embedded showControls={false} allowTableSwitch onDatumSelect={selection => setNotice(`${selection.category ?? selection.row?.date ?? 'Daily task totals'} selected. Use the chart data table to inspect the exact values.`)}/>
                        </DocumentPresentationContext.Provider>
                        <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Across all projects, teams plan to complete {taskCount(dailyPlan)} tasks per day. January 27 includes partial activity.</Typography>
                    </Panel>
                    <Panel title="Progress to goal" subtitle="124 active projects · tasks completed vs. plan"
                        actions={<Button variant="link" disabled={loading} onClick={() => focusProjects('attention')}>Review projects behind plan (27)</Button>}>
                        <div className="catalog-dashboard-progress">
                            {loading ? <SoftSkeleton lines={1} height={32}/> : <Typography as="p" typeRole="display">{percent(progress)}</Typography>}
                            <Typography as="p" typeRole="body" className="catalog-dashboard-muted">of plan</Typography>
                        </div>
                        {loading ? <SoftSkeleton lines={1} height={8}/> : <ProgressBar value={Math.round(progress * 100)} label="Tasks completed against plan" text={`${taskCount(completed)} vs. ${taskCount(plan)}`} progress={{appearance: 'inline'}}/>}
                        <dl className="catalog-dashboard-status-list">{groups.map(group => <div key={group.label}>
                            <dt><StatusChip tone={group.tone}>{group.label}</StatusChip><Typography typeRole="small" className="catalog-dashboard-muted">{group.detail}</Typography></dt>
                            <Typography as="dd" typeRole="label">{loading ? '—' : group.count}</Typography>
                        </div>)}</dl>
                    </Panel>
                    <div id={`${id}-projects`} className="catalog-dashboard-wide catalog-dashboard-projects">
                        <Panel title="Projects behind plan" subtitle={scope === 'critical' ? '3 sample projects shown · 9 critically behind plan' : '5 sample projects shown from 27 below 90%'}>
                            <Tabs id={`${id}-project-scope`} className="forge-segmented-tabs catalog-dashboard-project-tabs"
                                selectedTabId={scope} onChange={setScope} animate={false}>
                                {projectScopes.map(option => <Tab key={option.value} id={option.value} title={option.label} disabled={loading} panel={
                            <DashboardTableContent container={{id: `${id}-project-table-${option.value}`, columns, tablePresentation: {variant: 'document'}}}
                                context={tableContext} renderCellContent={({value, row, column}) => {
                                    if (column.key === 'name') return <div className="catalog-dashboard-identity"><Typography typeRole="label">{value}</Typography><Typography typeRole="small" className="catalog-dashboard-muted">{row.workspace}</Typography></div>;
                                    if (column.key === 'gap') return <Typography typeRole="body" data-forge-value-type="number" style={{color: value < 0 ? 'var(--forge-status-danger-foreground)' : value > 0 ? 'var(--forge-status-success-foreground)' : undefined}}>{taskCount(value)}</Typography>;
                                    if (column.key === 'progress') return <StatusChip tone={value < .7 ? 'danger' : 'warning'}>{percent(value)}</StatusChip>;
                                    if (column.key === 'action') return <Button variant="link" onClick={() => inspect(row)}>{value}</Button>;
                                    return undefined;
                                }}/>
                                }/>)}
                            </Tabs>
                        </Panel>
                    </div>
                    <Panel title="Performance vs. goal" subtitle="34 projects with goals · selected period"
                        actions={<Button variant="link" disabled={loading} onClick={() => setNotice('Sample goal review: 18 projects are below their on-time completion goal. No live records were changed.')}>Review projects off goal</Button>}>
                        <div className="catalog-dashboard-goals">{goalMetrics.map(metric => <section key={metric.id} aria-label={metric.label}>
                            <div className="catalog-dashboard-goal-heading"><Typography typeRole="label">{metric.label}</Typography><Typography typeRole="small" className="catalog-dashboard-muted">Goal {metric.goal}</Typography></div>
                            {loading ? <SoftSkeleton lines={3}/> : <>
                                <div className="catalog-dashboard-goal-value"><Typography typeRole="metric">{formatDisplayValue(metric.value, metric.format)}</Typography><Typography typeRole="small" style={{color: `var(--forge-status-${metric.tone}-foreground)`}}>{metric.comparison}</Typography></div>
                                <ProgressBar value={metric.count} maxValue={metric.total} label={`${metric.label}: projects meeting goal`}
                                    text={`${metric.count} of ${metric.total}`} progress={{appearance: 'inline'}}/>
                                <Typography typeRole="small" className="catalog-dashboard-muted">Projects meeting goal</Typography>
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
                <Panel title="Workspace signals" rightElement={<Typography typeRole="small" className="catalog-dashboard-muted">Selected period vs. previous period</Typography>}>
                    <div className="catalog-dashboard-metrics catalog-dashboard-metrics--signals">{[
                        ['early', 'Tasks finished early', .36, .03], ['assigned', 'Tasks with owners', .72, .02],
                        ['shared', 'Cross-team projects', .29, .05], ['reviewed', 'Tasks reviewed', .46, .04],
                    ].map(([key, label, value, change]) => <Metric key={key} id={`${id}-signal-${key}`} label={label} value={value} loading={loading}
                        format="percentFraction" comparison={{value: Math.round(change * 100), format: 'number', label: 'Percentage points'}}/>)}</div>
                </Panel>
            </> : null}
            {notice && <Callout {...typographyProps('body')} data-forge-status="info" icon={<Icon name="lucide:info" className="bp6-icon"/>} className="catalog-dashboard-notice" role="status" aria-live="polite">{notice}</Callout>}
            <Typography as="p" typeRole="small" className="catalog-dashboard-muted">Illustrative January 2027 data for design review. Project names, workspaces and figures are invented. Actions stay within this example.</Typography>
        </section>
    </div>;
}
