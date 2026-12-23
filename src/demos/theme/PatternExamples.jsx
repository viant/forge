import React, {useId, useMemo, useState} from 'react';
import Button from '../../components/Button.jsx';
import ComparisonBars from '../../components/ComparisonBars.jsx';
import SelectControl from '../../components/SelectControl.jsx';
import StatusChip from '../../components/StatusChip.jsx';
import Typography from '../../components/Typography.jsx';
import WidgetRenderer from '../../runtime/WidgetRenderer.jsx';
import {DateRangePresetInput} from '../../packs/blueprint/index.jsx';
import ReportRuntime from '../../components/dashboard/ReportRuntime.jsx';
import ReportOutputActions from '../../components/dashboard/ReportOutputActions.jsx';
import ReportPrintPreview from '../../components/dashboard/ReportPrintPreview.jsx';
import {useReportOutput} from '../../components/dashboard/useReportOutput.js';
import ReportFilterBar from '../../components/dashboard/ReportFilterBar.jsx';
import {compileInlineReport} from '../../reporting/inlineReportCompiler.js';
import {DetailsPagePattern, DetailsSummaryCard} from '../../components/patterns/index.js';
import './patternExamples.css';

// Independently authored, synthetic examples. These compositions use the native
// fields, report renderer and chart recipe; they never contact a product API.
const initialBrief = {
    name: 'Component library review',
    owner: 'design',
    summary: 'Review shared components for clarity, consistency and accessibility.',
};
const reviewRange = {start: '2026-11-02', end: '2026-11-13'};

export function DocumentFormExample({variant = 'Default', thumbnail = false}) {
    const id = useId();
    const fields = useState({...initialBrief});
    const [range, setRange] = useState(reviewRange);
    const [preset, setPreset] = useState('review');
    const [saved, setSaved] = useState(false);
    const sectioned = variant === 'With sections';
    const field = (name, label, extra = {}) => <WidgetRenderer state={fields} item={{
        id: `${id}-${name}`, name, dataField: name, scope: 'local', widget: 'text', label,
        ...extra, properties: {typographyRole: 'body', required: extra.required, ...extra.properties},
    }}/>;
    const details = <div className="catalog-pattern-fields">
        {field('name', 'Document name', {required: true})}
        <label className="catalog-field-label" htmlFor={`${id}-owner`}>
            <Typography typeRole="label" className="catalog-pattern-field-label">Owner</Typography>
            <SelectControl id={`${id}-owner`} value={fields[0].owner}
                onChange={event => fields[1](current => ({...current, owner: event.target.value}))}>
                <option value="design">Design team</option>
                <option value="engineering">Engineering team</option>
                <option value="research">Research team</option>
            </SelectControl>
        </label>
    </div>;
    return <div className="catalog-pattern-example" data-pattern-variant={variant}>
        <form className="catalog-pattern-sheet catalog-pattern-form" aria-label="Project brief example"
            onChange={() => setSaved(false)} onSubmit={event => {event.preventDefault(); setSaved(true);}}
            onReset={() => {fields[1]({...initialBrief}); setRange(reviewRange); setPreset('review'); setSaved(false);}}>
            <header className="catalog-pattern-header">
                <div><Typography as="h2" typeRole="title">Project brief</Typography>
                    {!thumbnail && <Typography as="p" typeRole="body">Keep the purpose, ownership and review dates together.</Typography>}
                </div>
                <StatusChip tone="neutral">Draft</StatusChip>
            </header>
            {sectioned ? <section className="catalog-pattern-section" aria-label="General information">
                <Typography as="h3" typeRole="section">General information</Typography>{details}
            </section> : details}
            {!thumbnail && <>
                <section className="catalog-pattern-section" aria-label="Review schedule">
                    {sectioned && <Typography as="h3" typeRole="section">Review schedule</Typography>}
                    <DateRangePresetInput item={{id: `${id}-period`, label: 'Review period'}} value={preset} range={range}
                        options={[{value: 'review', label: 'Review period', range: reviewRange}, {value: 'custom', label: 'Custom dates'}]}
                        customApplyEnabled onPresetRequest={option => {setPreset(option.value); if (option.range) setRange(option.range); setSaved(false); return true;}}
                        onRangeChange={next => {setPreset('custom'); setRange(next); setSaved(false);}}/>
                </section>
                <section className="catalog-pattern-section" aria-label="Document notes">
                    {sectioned && <Typography as="h3" typeRole="section">Notes</Typography>}
                    {field('summary', 'Summary', {widget: 'textarea', helperText: 'Explain the scope and expected outcome.',
                        properties: {typographyRole: 'body', rows: 3, className: 'forge-textarea--fixed'}})}
                </section>
                <footer className="catalog-pattern-actions">
                    <Typography typeRole="small" role="status">{saved ? 'Example saved locally.' : 'Example changes stay in this preview.'}</Typography>
                    <div className="catalog-row"><Button variant="ghost" type="reset">Reset</Button><Button variant="primary" type="submit">Save changes</Button></div>
                </footer>
            </>}
        </form>
    </div>;
}

const categories = [
    {area: 'Components', reviewed: 84, coverage: .91, findings: 3},
    {area: 'Patterns', reviewed: 24, coverage: .8, findings: 3},
    {area: 'Foundations', reviewed: 16, coverage: .94, findings: 2},
];
const reportSource = {
    title: 'Library quality review',
    subtitle: 'November 2–13, 2026 · Illustrative review data',
    viewer: {appearance: 'document', allowChartTableSwitch: true},
    blocks: [
        {id: 'sections', kind: 'tabGroupBlock', sectionIds: ['overview', 'records'], defaultSectionId: 'overview'},
        {id: 'overview', kind: 'sectionBlock', title: 'Overview'},
        {id: 'findings', kind: 'markdownBlock', title: 'Summary', markdown: 'The review covered **124 items** across components, patterns and foundations. Eight findings remain open.\n\nPatterns account for three findings across 24 reviewed items and have the lowest example coverage at **80%**. Prioritize those examples in the next review.'},
        {id: 'reviewed', kind: 'kpiBlock', title: 'Reviewed items', datasetRef: 'summary', valueField: 'reviewed', valueFormat: 'number'},
        {id: 'coverage', kind: 'kpiBlock', title: 'Example coverage', datasetRef: 'summary', valueField: 'coverage', valueFormat: 'percentFraction'},
        {id: 'open', kind: 'kpiBlock', title: 'Open findings', datasetRef: 'summary', valueField: 'findings', valueFormat: 'number'},
        {id: 'metrics', kind: 'compositeBlock', childBlockIds: ['reviewed', 'coverage', 'open']},
        {id: 'distribution', kind: 'chartBlock', title: 'Reviewed items by area', datasetRef: 'areas', chartSpec: {appearance: 'document', type: 'horizontal_bar', xField: 'area', yFields: ['reviewed']}},
        {id: 'recommendation', kind: 'markdownBlock', title: 'Recommended next step', markdown: 'Complete the missing pattern examples, then repeat the review in both color modes.\n\n**Scope:** These sample values describe documentation coverage. They do not measure production accessibility or product quality.'},
        {id: 'records', kind: 'sectionBlock', title: 'Records'},
        {id: 'record-context', kind: 'markdownBlock', title: 'Supporting records', markdown: 'The three areas below make up the 124 reviewed items. Coverage is the share with a documented example; open findings remain separate from coverage.'},
        {id: 'area-records', kind: 'tableBlock', title: 'Review by area', datasetRef: 'areas', columns: [
            {key: 'area', label: 'Area', minWidth: 150, flex: true},
            {key: 'reviewed', label: 'Reviewed', format: 'number', align: 'right', width: 100},
            {key: 'coverage', label: 'Coverage', format: 'percentFraction', align: 'right', width: 110},
            {key: 'findings', label: 'Open findings', format: 'number', align: 'right', width: 120},
        ]},
    ],
};

const inlineReportSource = {
    title: 'Library review summary',
    viewer: reportSource.viewer,
    blocks: [
        ...reportSource.blocks.filter(block => ['reviewed', 'distribution', 'area-records'].includes(block.id)),
        {id: 'review-warning', kind: 'calloutBlock', tone: 'warning', icon: 'lucide:triangle-alert',
            title: 'Some review results are preliminary',
            body: 'Coverage may change as the remaining examples are reviewed.'},
    ],
};

export function AnalyticalReportExample({variant = 'Overview', thumbnail = false}) {
    const source = variant === 'Inline content' ? inlineReportSource : reportSource;
    const compiled = useMemo(() => compileInlineReport({reportId: 'catalog-quality-review', grammar: 'report-document-v1', source,
        dataSources: {summary: {rows: [{reviewed: 124, coverage: .89, findings: 8}]}, areas: {rows: categories}}}), [source]);
    const [section, setSection] = useState(variant === 'Records' ? 'records' : 'overview');
    const [filterDraft,setFilterDraft] = useState(reviewRange);
    const [outputNotice,setOutputNotice] = useState('');
    const printOutput=useReportOutput({scopeKey:'catalog-quality-review',onPrint:async()=>compiled.reportPrint});
    if (thumbnail) return <div className="catalog-stack catalog-full">
        <Typography as="strong" typeRole="label">Library quality review</Typography>
        {variant === 'Records' ? <dl className="catalog-metadata catalog-full">{categories.map(row => <div key={row.area}><dt>{row.area}</dt><dd>{row.reviewed} reviewed</dd></div>)}</dl>
            : <><Typography typeRole="metric">124</Typography><Typography typeRole="small">Reviewed items · 8 open findings</Typography></>}
    </div>;
    return <div className="catalog-pattern-example" data-pattern-variant={variant}>
        <div className="catalog-pattern-sheet catalog-pattern-report forge-report-resource">
            <Typography as="h2" typeRole="title" className="forge-report-resource__title">{source.title}</Typography>
            <ReportOutputActions scopeKey="catalog-quality-review" tableBlocks={compiled.reportSpec.blocks.filter(block=>block.kind==='tableBlock')} reportSpec={compiled.reportSpec} workbookExport
                output={{...printOutput,exportReport:(format,id)=>setOutputNotice(`Example export requested: ${format.toUpperCase()}${id?` (${id})`:''}. No file is generated in this local specimen.`)}}
                toolbarEnd={<ReportFilterBar placement="drawer" controls={[{id:'period',label:'Date range',kind:'dateRange',start:'start',end:'end'}]} values={filterDraft}
                    onChange={(id,value)=>setFilterDraft(previous=>({...previous,[id]:value}))} onApply={()=>setOutputNotice('Example Apply requested. The product host owns report refresh; this preview makes no producer request.')} onReset={()=>setFilterDraft(reviewRange)}/>}/>
            {outputNotice&&<Typography as="p" typeRole="small" role="status">{outputNotice}</Typography>}
            {printOutput.printModel||printOutput.busy==='print'?<ReportPrintPreview reportPrint={printOutput.printModel} loading={printOutput.busy==='print'}/>:<ReportRuntime {...compiled} title={source.title} subtitle={reportSource.subtitle} presentationMode="report"
                selectedSectionId={section} onSectionChange={setSection} suppressFilterBarBlocks/>}
        </div>
    </div>;
}

const comparisonRows = [
    {area: 'Component examples', change: 18},
    {area: 'Patterns with supporting documentation', change: -6},
    {area: 'Foundations', change: 0},
    {area: 'Interaction guidance', change: null},
];
const comparisonSeries = {value: 'change', color: 'var(--forge-chart-series-1)'};
const formatChange = value => `${value > 0 ? '+' : ''}${value} items`;

export function ComparisonLayoutExample({variant = 'Wide', thumbnail = false}) {
    const [selected, setSelected] = useState(null);
    return <div className="catalog-pattern-example" data-pattern-variant={variant}>
        <section className={`catalog-pattern-sheet catalog-pattern-comparison forge-chart-document${variant === 'Narrow' ? ' catalog-pattern-sheet--narrow' : ''}`} aria-label="Documentation comparison">
            <header className="catalog-pattern-header"><div>
                <Typography as="h2" typeRole="title">Documentation changes</Typography>
                {!thumbnail && <Typography as="p" typeRole="body">Change in documented items compared with the previous review.</Typography>}
            </div></header>
            <ComparisonBars rows={thumbnail ? comparisonRows.slice(0, 2) : comparisonRows} series={comparisonSeries} categoryKey="area" formatter={formatChange}
                onSelect={thumbnail ? undefined : setSelected}/>
            {!thumbnail && <footer className="catalog-pattern-comparison-notes">
                <Typography as="p" typeRole="label" role="status">{selected ? `${selected.area}: ${selected.change == null ? 'Unavailable' : formatChange(selected.change)}.` : 'Select a row to inspect its value.'}</Typography>
                <Typography as="p" typeRole="small" className="catalog-muted">Both directions use the same scale. Zero means no change; unavailable means no observation.</Typography>
            </footer>}
        </section>
    </div>;
}

const summaryMetrics = [
    ['Spend', '$1,200', '$3,600'],
    ['Impressions', '132K', '418K'],
    ['Avg. CPM', '$9.09', '$8.61'],
    ['Reach', '38K', '107K'],
    ['Frequency', '3.5', '3.9'],
];
const summaryPacing = {
    'Budget pacing': {percent: 92, timePercent: 65, status: 'Budget pacing',
        budget: '$3,600 of $6,000 budget', day: '65% of schedule elapsed'},
    Unavailable: {status: 'Budget pacing', unavailableReason: 'Pacing data unavailable'},
};

export function DetailsSummaryExample({variant = 'Budget pacing'}) {
    return <DetailsPagePattern>
        <DetailsSummaryCard label="Record summary" name="Sample delivery plan" identifier="1042"
            status="Active" statusTone="success" metrics={summaryMetrics} pacing={summaryPacing[variant]}/>
    </DetailsPagePattern>;
}
