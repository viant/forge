import React, {act, StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
vi.mock('../RegisteredPopover.jsx',()=>({default:({children,renderContent})=><>{children}{renderContent(()=>{})}</>}));
vi.mock('@blueprintjs/core', () => ({
    Button: ({children, onClick, disabled}) => <button onClick={onClick} disabled={disabled}>{children}</button>,
    Callout: ({children, title}) => <section role="status">{title}{children}</section>,
    Spinner: () => <span/>,
    Tooltip: ({children}) => children,
    Menu: ({children}) => <div>{children}</div>,
    MenuItem: ({children,text,onClick,disabled,'aria-label':label}) => children?<div>{text}{children}</div>:<button onClick={onClick} disabled={disabled}>{label||text}</button>,
    HTMLSelect: props => <select {...props}/>,
}));
vi.mock('./ReportRuntime.jsx', () => ({default: ({reportRootRef,reportSpec,reportFill,onChartMetricSelectionChange,sectionNavigation,selectedSectionId,onSectionChange,sectionLoading,datasetPages,onDatasetPageChange}) => <div ref={reportRootRef} data-forge-report-active-section="dashboard"><div data-report-runtime-block-id="metric">Visible KPI</div>
    {(sectionNavigation || (reportSpec.blocks || []).filter(block=>block.kind==='sectionBlock').map(block=>({id:block.id,label:block.title}))).map(section=><button key={section.id} onClick={()=>onSectionChange(section.id)}>{section.label}</button>)}
    {sectionLoading ? <p>Loading section…</p> : <output data-selected-section={selectedSectionId}>{reportSpec.title}</output>}
    {Object.entries(datasetPages || {}).map(([datasetId,page]) => <button key={datasetId} onClick={()=>onDatasetPageChange({datasetId,offset:10025})}>Evidence offset {page.offset}</button>)}
    {Object.keys(datasetPages || {}).length > 0 && <span>{reportFill.datasets[0].rows[0].name}</span>}
    {onChartMetricSelectionChange&&<button onClick={()=>onChartMetricSelectionChange({blockId:'trend',selection:{primaryField:'count',secondaryField:'rate'}})}>Choose metrics</button>}</div>}));
vi.mock('./ReportPrintPreview.jsx', () => ({default: ({loading}) => <aside>{loading?'Preparing print preview':'Print'}</aside>}));
import ReportResourceRuntime from './ReportResourceRuntime.jsx';

const pin = {uri:'report://workspace/example', kind:'stamped', revision:2,
    contentFingerprint:'a'.repeat(64), authorityBinding:'selected-principal'};
const result = (resource=pin, title='Server report') => ({resource, reportSpec:{title}, reportFill:{}});
const printedResult = (resource=pin, title='Fresh print') => ({...result(resource), reportPrint:{kind:'reportPrint', title, pages:[{number:1,elements:[]}],pageGeometry:{width:612,height:792}}});
const button = (view,label) => [...view.host.querySelectorAll('button')].find(item=>(item.getAttribute('aria-label')||item.textContent)===label);
const deferred = () => {let resolve, reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject};};
it('explains missing required inputs without exposing upstream details',async()=>{
    const failure=Object.assign(new Error('private-token https://internal/source'),{data:{diagnostics:[{code:'missing_report_parameter',message:'private-token'}]}});
    const publish=vi.fn();
    const view=await mount(vi.fn().mockRejectedValue(failure),{executeOnOpen:true},{},publish);
    try {
        expect(view.host.textContent).toContain('Enter all required report inputs');
        expect(view.host.textContent).toContain('both a start and an end date');
        expect(view.host.textContent).not.toContain('private-token');
        expect(view.host.textContent).not.toContain('internal/source');
        expect(publish.mock.calls.at(-1)[0].status).toBe('error');
        expect(publish.mock.calls.at(-1)[0].error).not.toContain('private-token');
    } finally {await view.close();}
});
async function mount(runReport, parameters={}, storeServices={}, onViewStateChange, actionContext={}) {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'), root=createRoot(host);
    const handlers={reportStore:{runReport,...storeServices}, reportRuns:{capabilities:{browserSnapshots:false},begin:vi.fn(),complete:vi.fn()},dataSource:{fetchCollection:vi.fn()}};
    const render = async (changes={}) => {parameters={...parameters,...changes};await act(async()=>root.render(
        <StrictMode><ReportResourceRuntime reportDefinition={parameters.reportDefinition} onViewStateChange={onViewStateChange} container={{parameters:{reportResource:pin,reportCapabilities:{run:true},...parameters}}} context={{handlers,...actionContext}}/></StrictMode>));};
    await render();
    return {host,handlers,render,close:()=>act(async()=>root.unmount())};
}
it('auto-opens once under StrictMode, preserves scope and server materialization, and allows manual rerun',async()=>{
    const pending=deferred();const run=vi.fn(()=>pending.promise);
    const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[42]}});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0]).toEqual({resource:{uri:pin.uri,revision:2},resolvedResource:pin,parameters:{advertiserIds:[42]},fillOnly:true});
        await act(async()=>pending.resolve(result()));
        expect(view.host.querySelector('output').textContent).toBe('Server report');
        await view.render();expect(run).toHaveBeenCalledTimes(1);
        run.mockResolvedValueOnce(result(pin,'Rerun'));
        await act(async()=>view.host.querySelector('button').click());
        expect(run).toHaveBeenCalledTimes(2);
        expect(view.host.querySelector('output').textContent).toBe('Rerun');
        expect(view.handlers.reportRuns.begin).not.toHaveBeenCalled();
        expect(view.handlers.reportRuns.complete).not.toHaveBeenCalled();
        expect(view.handlers.dataSource.fetchCollection).not.toHaveBeenCalled();
    } finally {await view.close();}
});
it('does not execute an ordinary open, and does not execute without capability',async()=>{
    const run=vi.fn(()=>Promise.resolve(result()));const view=await mount(run);
    try {
        expect(run).not.toHaveBeenCalled();
        await view.render({executeOnOpen:true,reportCapabilities:{run:false}});
        expect(run).not.toHaveBeenCalled();
        expect(view.host.textContent).toContain('This report could not be run. Please try again.');
    } finally {await view.close();}
});
it('rejects authority mismatch and surfaces producer denial without materializing data',async()=>{
    const run=vi.fn().mockResolvedValueOnce(result({...pin,authorityBinding:'other-principal'}));
    const view=await mount(run,{executeOnOpen:true});
    try {
        expect(view.host.querySelector('output')).toBeNull();
        expect(view.host.textContent).toContain('This report could not be run. Please try again.');
        run.mockRejectedValueOnce(new Error('automatic MCP protocol attempts failed: private transport details'));
        await act(async()=>view.host.querySelector('button').click());
        expect(view.host.textContent).toContain('This report could not be run. Please try again.');
        expect(view.host.textContent).not.toContain('automatic MCP protocol');
        expect(view.handlers.reportRuns.begin).not.toHaveBeenCalled();
        expect(view.handlers.dataSource.fetchCollection).not.toHaveBeenCalled();
    } finally {await view.close();}
});
it('discards stale selection results and ignores settlement after close',async()=>{
    const first=deferred(), second=deferred();const run=vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[1]}});
    try {
        await view.render({prefill:{advertiserIds:[2]}});expect(run).toHaveBeenCalledTimes(2);
        await act(async()=>second.resolve(result(pin,'Current selection')));
        await act(async()=>first.resolve(result(pin,'Stale selection')));
        expect(view.host.querySelector('output').textContent).toBe('Current selection');
    } finally {await view.close();}
    const closing=deferred();const closed=await mount(()=>closing.promise,{executeOnOpen:true});
    await closed.close();await act(async()=>closing.resolve(result()));
    expect(closed.host.childNodes.length).toBe(0);
});

it('reruns opted-in presentation choices and keeps scope parameters unchanged',async()=>{
 const chosen={...result(),reportSpec:{title:'Chosen report',blocks:[{id:'trend',chartSpec:{metricSelection:{primaryField:'count',secondaryField:'rate'}}}]}};
 const run=vi.fn().mockResolvedValueOnce(result()).mockResolvedValueOnce(chosen);
 const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[42]},reportCapabilities:{run:true,export:true,chartMetricSelection:true}});
 try{
  const button=[...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Choose metrics');
  await act(async()=>button.click());
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1][0]).toEqual({resource:{uri:pin.uri,revision:2},resolvedResource:pin,parameters:{advertiserIds:[42]},chartMetricSelections:{trend:{primaryField:'count',secondaryField:'rate'}},fillOnly:true});
  expect([...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Print Preview').disabled).toBe(false);
 }finally{await view.close();}
});
it('blocks stale print/export after local selection when the host has not opted in',async()=>{
 const run=vi.fn().mockResolvedValue(result());
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
 try{
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Choose metrics').click());
  expect(run).toHaveBeenCalledTimes(1);
  expect(view.host.textContent).toContain('Chart selections cannot be exported');
  for(const label of ['Print Preview','Export PDF','Export CSV','Export XLSX'])expect([...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)===label).disabled).toBe(true);
  await act(async()=>view.host.querySelector('button').click());
  expect(run).toHaveBeenCalledTimes(2);
  expect(view.host.textContent).not.toContain('Chart selections cannot be exported');
 }finally{await view.close();}
});

it('metric changes cancel a pending export before stale artifact retrieval',async()=>{
 const run=vi.fn().mockResolvedValue(result());
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
 const status=deferred(),getArtifact=vi.fn();
 view.handlers.reportExport={submitResource:vi.fn().mockResolvedValue({jobId:'pending'}),getStatus:vi.fn(()=>status.promise),getArtifact};
 try{
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Export PDF').click());
  expect(view.handlers.reportExport.getStatus).toHaveBeenCalledTimes(1);
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Choose metrics').click());
  await act(async()=>status.resolve({status:'succeeded',artifactId:'stale'}));
  expect(getArtifact).not.toHaveBeenCalled();
  expect(view.host.textContent).not.toContain('Preparing PDF export');
  expect(view.host.textContent).toContain('Chart selections cannot be exported');
 }finally{await view.close();}
});

it('reruns metric choices after an explicitly started report without executeOnOpen',async()=>{
 const choice={primaryField:'count',secondaryField:'rate'};
 const chosen={...result(),reportSpec:{title:'Selected metrics',blocks:[{id:'trend',chartSpec:{metricSelection:choice}}]}};
 const run=vi.fn().mockResolvedValueOnce(result()).mockResolvedValueOnce(chosen);
 const view=await mount(run,{reportCapabilities:{run:true,export:true,chartMetricSelection:true}});
 try{
  expect(run).not.toHaveBeenCalled();
  await act(async()=>view.host.querySelector('button').click());
  await act(async()=>[...view.host.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent)==='Choose metrics').click());
  expect(run).toHaveBeenCalledTimes(2);
  expect(view.host.querySelector('output').textContent).toBe('Selected metrics');
 }finally{await view.close();}
});


it('renders a fill-only run, then shows the preparing preview on an explicit action and restores the report on close',async()=>{
 const print=deferred();
 const run=vi.fn().mockResolvedValueOnce(result()).mockReturnValueOnce(print.promise);
 const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[42],from:'2026-08-01'},reportCapabilities:{run:true,export:true}});
 try{
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][0].fillOnly).toBe(true);
  expect(view.host.querySelector('output').textContent).toBe('Server report');
  expect(view.host.querySelector('aside')).toBeNull();
  await act(async()=>button(view,'Print Preview').click());
  expect(run).toHaveBeenCalledTimes(2);
  expect(run.mock.calls[1][0]).toEqual({resource:{uri:pin.uri,revision:2},resolvedResource:pin,parameters:{advertiserIds:[42],from:'2026-08-01'}});
  expect(view.host.querySelector('aside').textContent).toBe('Preparing print preview');
  expect(view.host.querySelector('output')).toBeNull();
  expect(button(view,'Run report').disabled).toBe(false);
  await act(async()=>print.resolve(printedResult()));
  expect(view.host.querySelector('aside').textContent).toBe('Print');
  expect(view.host.querySelector('output')).toBeNull();
  await act(async()=>button(view,'Close Print Preview').click());
  expect(view.host.querySelector('output').textContent).toBe('Server report');
  expect(run).toHaveBeenCalledTimes(2);
 }finally{await view.close();}
});

it('uses the completed run snapshot for lazy Print, including exact selected metrics and scope',async()=>{
 const choice={primaryField:'count',secondaryField:'rate'};
 const chosen={...result(),reportSpec:{title:'Chosen',blocks:[{id:'trend',chartSpec:{metricSelection:choice}}]}};
 const print={...printedResult(),reportSpec:chosen.reportSpec};
 const run=vi.fn().mockResolvedValueOnce(result()).mockResolvedValueOnce(chosen).mockResolvedValueOnce(print);
 const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[42]},reportCapabilities:{run:true,export:true,chartMetricSelection:true}});
 try{
  await act(async()=>button(view,'Choose metrics').click());
  expect(run.mock.calls[1][0].fillOnly).toBe(true);
  await act(async()=>button(view,'Print Preview').click());
  expect(run.mock.calls[2][0]).toEqual({resource:{uri:pin.uri,revision:2},resolvedResource:pin,parameters:{advertiserIds:[42]},chartMetricSelections:{trend:choice}});
  expect(view.host.querySelector('aside')).not.toBeNull();
 }finally{await view.close();}
});

it.each([
 ['missing full print',()=>Promise.resolve(result()),'did not return the selected report run'],
 ['invalid print shape',()=>Promise.resolve({...result(),reportPrint:{kind:'reportPrint',pages:null,pageGeometry:{}}}),'canonical print layout'],
 ['different authority',()=>Promise.resolve(printedResult({...pin,authorityBinding:'foreign'})),'did not return the selected report run'],
 ['producer failure',()=>Promise.reject(new Error('Producer denied print')),'Producer denied print'],
])('keeps the screen report available after %s',async(_name,prepare,message)=>{
 const run=vi.fn().mockResolvedValueOnce(result()).mockImplementationOnce(prepare);
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
 try{
  await act(async()=>button(view,'Print Preview').click());
  expect(view.host.textContent).toContain(message);
  expect(view.host.textContent).not.toContain('Preparing print preview.');
  expect(view.host.querySelector('aside')).toBeNull();
  expect(view.host.querySelector('output').textContent).toBe('Server report');
  expect(button(view,'Run report').disabled).toBe(false);
 }finally{await view.close();}
});

it.each(['parameters','resource'])('discards a pending Print after %s changes',async(change)=>{
 const print=deferred();const nextPin=change==='resource'?{...pin,revision:3,contentFingerprint:'b'.repeat(64)}:pin;
 const run=vi.fn().mockResolvedValueOnce(result()).mockReturnValueOnce(print.promise).mockResolvedValueOnce(result(nextPin,'New selection'));
 const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[1]},reportCapabilities:{run:true,export:true}});
 try{
  await act(async()=>button(view,'Print Preview').click());
  await view.render(change==='resource'?{reportResource:nextPin}:{prefill:{advertiserIds:[2]}});
  expect(run).toHaveBeenCalledTimes(3);
  expect(run.mock.calls[1][0].parameters).toEqual({advertiserIds:[1]});
  expect(run.mock.calls[1][0].resolvedResource).toEqual(pin);
  await act(async()=>print.resolve(printedResult()));
  expect(view.host.querySelector('aside')).toBeNull();
  expect(view.host.querySelector('output').textContent).toBe('New selection');
 }finally{await view.close();}
});

it('invalidates a pending Print when an immediately completed rerun keeps the same scope',async()=>{
 const print=deferred();const run=vi.fn().mockResolvedValueOnce(result()).mockReturnValueOnce(print.promise).mockResolvedValueOnce(result(pin,'New execution'));
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
 try{
  await act(async()=>button(view,'Print Preview').click());
  await act(async()=>button(view,'Run report').click());
  expect(run).toHaveBeenCalledTimes(3);
  expect(run.mock.calls[2][0].fillOnly).toBe(true);
  await act(async()=>print.resolve(printedResult()));
  expect(view.host.querySelector('aside')).toBeNull();
  expect(view.host.querySelector('output').textContent).toBe('New execution');
 }finally{await view.close();}
});

it('ignores Print settlement after the report view closes',async()=>{
 const print=deferred();const run=vi.fn().mockResolvedValueOnce(result()).mockReturnValueOnce(print.promise);
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
 await act(async()=>button(view,'Print Preview').click());
 await view.close();
 await act(async()=>print.resolve(printedResult()));
 expect(view.host.childNodes.length).toBe(0);
});

it('keeps explicit export requests full and independent of the fill-only screen run',async()=>{
 const run=vi.fn().mockResolvedValue(result());
 const view=await mount(run,{executeOnOpen:true,prefill:{advertiserIds:[42]},reportCapabilities:{run:true,export:true}});
 const submitResource=vi.fn().mockResolvedValue({jobId:'export'});
 view.handlers.reportExport={submitResource,getStatus:vi.fn().mockResolvedValue({status:'failed',error:'Expected export stop'})};
 try{
  for(const format of ['pdf','csv','xlsx']){
   await act(async()=>button(view,`Export ${format.toUpperCase()}`).click());
   expect(submitResource.mock.lastCall[0]).toEqual({resource:{uri:pin.uri,revision:2},resolvedResource:pin,parameters:{advertiserIds:[42]},format});
  }
  expect(run).toHaveBeenCalledTimes(1);
  expect(view.host.querySelector('output').textContent).toBe('Server report');
 }finally{await view.close();}
});

it('runs once per explicit host apply trigger while keeping the duplicate run control hidden',async()=>{
 const run=vi.fn().mockResolvedValue(result());
 const view=await mount(run,{executeOnOpen:false,showRunControl:false,runTrigger:0});
 try{
  expect(run).not.toHaveBeenCalled();
  expect(view.host.textContent).not.toContain('Run report');
  await view.render({executeOnOpen:true,showRunControl:false,runTrigger:1});
  expect(run).toHaveBeenCalledTimes(1);
  await view.render({executeOnOpen:true,showRunControl:false,runTrigger:1});
  expect(run).toHaveBeenCalledTimes(1);
  await view.render({executeOnOpen:true,showRunControl:false,runTrigger:2});
  expect(run).toHaveBeenCalledTimes(2);
 }finally{await view.close();}
});

it('shows real datasource progress on the shared StrictMode execution and discards stale callbacks',async()=>{
    const first=deferred(), second=deferred();
    const run=vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view=await mount(run,{executeOnOpen:true});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        const notify=run.mock.calls[0][1].onProgress;
        await act(async()=>notify({kind:'reportExecution',phase:'started',total:3,completed:0,datasetId:'sample',datasetLabel:'Sample dataset',tabs:[{id:'overview',label:'Overview'}]}));
        expect(view.host.textContent).toContain('Loading Sample dataset (Overview). 0 of 3 loaded.');
        await act(async()=>notify({kind:'reportExecution',phase:'completed',total:3,completed:1,datasetLabel:'Sample dataset'}));
        expect(view.host.textContent).toContain('Loaded Sample dataset. 1 of 3 loaded.');
        await view.render({prefill:{sampleIds:[2]}});
        await act(async()=>notify({kind:'reportExecution',phase:'completed',total:3,completed:2,datasetLabel:'Stale dataset'}));
        expect(view.host.textContent).not.toContain('Stale dataset');
        await act(async()=>second.resolve(result()));
        expect(view.host.querySelector('output').textContent).toBe('Server report');
        await act(async()=>first.resolve(result(pin,'Stale report')));
        expect(view.host.querySelector('output').textContent).toBe('Server report');
    } finally {await view.close();}
    const late=deferred(), closedRun=vi.fn(()=>late.promise), closed=await mount(closedRun,{executeOnOpen:true});
    const notify=closedRun.mock.calls[0][1].onProgress;
    await closed.close();
    await act(async()=>{notify({kind:'reportExecution',phase:'started',total:1,completed:0,datasetLabel:'Late'});late.resolve(result());});
    expect(closed.host.childNodes.length).toBe(0);
});

const sectionSnapshot = () => ({kind:'reportSectionReady',resource:pin,sectionId:'overview',sections:[{id:'overview',label:'Overview'},{id:'detail',label:'Detail'}],reportSpec:{title:'Initial section',datasets:[{id:'sample'}],blocks:[{id:'overview',kind:'sectionBlock',blockIds:['sampleTable']},{id:'sampleTable',kind:'tableBlock',datasetRef:'sample'}]},reportFill:{datasets:[{id:'sample',rows:[{amount:10}]}],blocks:[]}});

it('runs only the active section and replaces one evidence page even past ten thousand rows',async()=>{
    const blocks=[
        {id:'tabs',kind:'tabGroupBlock',sectionIds:['overview','evidence'],defaultSectionId:'overview',includeUnlistedSections:false},
        {id:'overview',kind:'sectionBlock',title:'Overview',blockIds:['metric']},
        {id:'metric',kind:'kpiBlock',datasetRef:'summary'},
        {id:'evidence',kind:'sectionBlock',title:'Evidence',blockIds:['records']},
        {id:'records',kind:'tableBlock',datasetRef:'primary'},
    ];
    const sectionDefinition={
        reportDocument:{blocks},
        builderDefinition:{dataSourceRef:'rows',reportBuilder:{dataSources:[{id:'summary',dataSourceRef:'rows'}]}},
        dataSources:{rows:{paging:{enabled:true,mode:'offset',size:25}}},
    };
    const sections=[{id:'overview',label:'Overview'},{id:'evidence',label:'Evidence'}];
    const run=vi.fn(async request=>{
        const evidence=request.sectionId==='evidence';
        const id=evidence?'primary':'summary';
        const offset=request.datasetPageOffsets?.[id] ?? 0;
        return {resource:pin,sections,reportSpec:{title:evidence?'Evidence page':'Overview totals',blocks},
            reportFill:{datasets:[{id,rows:[{name:`Record at offset ${offset}`}]}]}};
    });
    const view=await mount(run,{reportDefinition:sectionDefinition,executeOnOpen:true});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0]).toMatchObject({sectionId:'overview',fillOnly:true,datasetPageOffsets:{primary:0}});
        expect(run.mock.calls[0][0]).not.toHaveProperty('datasetFetchMode');
        await act(async()=>button(view,'Evidence').click());
        expect(run.mock.calls[1][0]).toMatchObject({
            sectionId:'evidence',fillOnly:true,datasetPageOffsets:{primary:0},
        });
        expect(view.host.textContent).toContain('Record at offset 0');
        await act(async()=>button(view,'Evidence offset 0').click());
        expect(run.mock.calls[2][0]).toMatchObject({sectionId:'evidence',datasetPageOffsets:{primary:10025}});
        expect(view.host.textContent).toContain('Record at offset 10025');
        expect(view.host.textContent).not.toContain('Record at offset 0');
        await act(async()=>button(view,'Overview').click());
        expect(run.mock.calls[3][0].datasetPageOffsets).toEqual({primary:0});
        expect(view.host.textContent).not.toContain('Record at offset 10025');
    } finally {await view.close();}
});

it.each([
    ['ordinary default', {}, undefined, 'overview'],
    ['ordinary explicit', {exampleMode:false}, undefined, 'overview'],
    ['matching rule', {exampleMode:true}, undefined, undefined],
    ['invalid parameter type', {exampleMode:'true'}, undefined, undefined],
    ['run override takes precedence', {exampleMode:true}, {exampleMode:false}, 'overview'],
])('uses section execution only when the authored rule is inactive for %s',async(_label,prefill,runOverride,expectedSection)=>{
    const blocks=[
        {id:'tabs',kind:'tabGroupBlock',sectionIds:['overview','detail'],defaultSectionId:'overview',includeUnlistedSections:false},
        {id:'overview',kind:'sectionBlock',blockIds:['metric']},
        {id:'metric',kind:'kpiBlock',datasetRef:'summary'},
        {id:'detail',kind:'sectionBlock',blockIds:['records']},
        {id:'records',kind:'tableBlock',datasetRef:'primary'},
    ];
    const reportDefinition={
        metadata:{sectionSelection:{parameter:'exampleMode',value:true,sectionId:'overview'}},
        reportDocument:{blocks},
        builderDefinition:{dataSourceRef:'rows',reportBuilder:{dataSources:[{id:'summary',dataSourceRef:'summary'}]}},
    };
    const run=vi.fn(async()=>result());
    const view=await mount(run,{reportDefinition,prefill,runOverride,executeOnOpen:true});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0].sectionId).toBe(expectedSection);
        expect(run.mock.calls[0][0].parameters).toEqual(runOverride ?? prefill);
    } finally {await view.close();}
});

it('shows one ready section while pending tab clicks stay within the same StrictMode request',async()=>{
    const pending=deferred(),run=vi.fn(()=>pending.promise);
    const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true}});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        await act(async()=>run.mock.calls[0][1].onUpdate(sectionSnapshot()));
        expect(view.host.querySelector('output')?.textContent).toBe('Initial section');
        expect(button(view,'Print Preview')?.disabled).toBe(true);
        await act(async()=>button(view,'Detail').click());
        expect(view.host.textContent).toContain('Loading section…');
        expect(view.host.querySelector('output')).toBeNull();
        expect(run).toHaveBeenCalledTimes(1);
        await act(async()=>button(view,'Overview').click());
        expect(view.host.querySelector('output')?.textContent).toBe('Initial section');
        await act(async()=>button(view,'Detail').click());
        await act(async()=>pending.resolve(result(pin,'Complete report')));
        expect(view.host.querySelector('output')?.textContent).toBe('Complete report');
        expect(view.host.querySelector('output')?.getAttribute('data-selected-section')).toBe('detail');
        expect(view.host.textContent).not.toContain('Loading section…');
        expect(run).toHaveBeenCalledTimes(1);
        run.mockResolvedValueOnce(result());
        await act(async()=>button(view,'Run report').click());
        expect(run.mock.calls[1][0].prioritySectionId).toBe('detail');
    } finally {await view.close();}
});
it('removes provisional sections on terminal failure and ignores snapshots from a stale parameter scope',async()=>{
    const first=deferred(),second=deferred(),run=vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view=await mount(run,{executeOnOpen:true});
    try {
        const update=run.mock.calls[0][1].onUpdate;
        await act(async()=>update(sectionSnapshot()));
        expect(view.host.querySelector('output')).not.toBeNull();
        await view.render({prefill:{sampleIds:[2]}});
        expect(view.host.querySelector('output')).toBeNull();
        await act(async()=>run.mock.calls[1][1].onUpdate(sectionSnapshot()));
        await act(async()=>second.reject(Object.assign(new Error('sample denial'),{status:403})));
        expect(view.host.querySelector('output')).toBeNull();
        expect(view.host.textContent).toContain('Report unavailable');
        await act(async()=>first.resolve(result(pin,'Stale completion')));
        expect(view.host.querySelector('output')).toBeNull();
        expect(()=>update(sectionSnapshot())).not.toThrow();
    } finally {await view.close();}
});
it('rejects section snapshots that substitute authority or contain missing datasets',async()=>{
    const pending=deferred(),run=vi.fn(()=>pending.promise),view=await mount(run,{executeOnOpen:true});
    try {
        const snapshot=sectionSnapshot();snapshot.resource={...pin,authorityBinding:'different-principal'};
        expect(()=>run.mock.calls[0][1].onUpdate(snapshot)).toThrow();
        expect(view.host.querySelector('output')).toBeNull();
        await act(async()=>pending.resolve(result()));
    } finally {await view.close();}
    const next=deferred(),nextRun=vi.fn(()=>next.promise),missing=await mount(nextRun,{executeOnOpen:true});
    try {
        const snapshot=sectionSnapshot();snapshot.reportFill.datasets=[];
        expect(()=>nextRun.mock.calls[0][1].onUpdate(snapshot)).toThrow('Invalid report section snapshot');
        expect(missing.host.querySelector('output')).toBeNull();
        await act(async()=>next.resolve(result()));
    } finally {await missing.close();}
});

it('rejects malformed navigation label and ID types before rendering a snapshot',async()=>{
    const pending=deferred(),run=vi.fn(()=>pending.promise),view=await mount(run,{executeOnOpen:true});
    try {
        for(const label of [undefined,null,7,{text:'Invalid label'}]) {
            const snapshot=sectionSnapshot();snapshot.sections[1].label=label;
            expect(()=>run.mock.calls[0][1].onUpdate(snapshot)).toThrow('Invalid report section snapshot');
        }
        for(const id of [null,7,{}]) {
            const snapshot=sectionSnapshot();snapshot.sections[1].id=id;
            expect(()=>run.mock.calls[0][1].onUpdate(snapshot)).toThrow('Invalid report section snapshot');
        }
        expect(view.host.querySelector('output')).toBeNull();
        await act(async()=>pending.resolve(result()));
    } finally {await view.close();}
});

const clockStart=Date.parse('2026-01-01T00:00:00Z');
const timedPin=(until=clockStart+300_000)=>({...pin,providerIdentity:'sample-owner',validUntil:new Date(until).toISOString()});

it('refreshes near-expiry metadata once across StrictMode before starting a new run, and retains the fresh action pin',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(clockStart+3_000),renewed=timedPin(),metadata=deferred();
    const getReport=vi.fn(()=>metadata.promise),run=vi.fn(request=>Promise.resolve(result(request.resolvedResource)));
    const view=await mount(run,{reportResource:initial,executeOnOpen:true,prefill:{sampleIds:[7]}},{getReport});
    try {
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).not.toHaveBeenCalled();
        expect(getReport.mock.calls[0][0]).toEqual({resource:{uri:initial.uri,revision:initial.revision},resolvedResource:initial,refreshMetadata:true});
        expect(view.host.textContent).toContain('Refreshing report details.');
        await act(async()=>metadata.resolve({resource:renewed}));
        expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0].resolvedResource).toEqual(renewed);
        expect(run.mock.calls[0][0].parameters).toEqual({sampleIds:[7]});
        expect(view.host.querySelector('output')).not.toBeNull();
        await act(async()=>button(view,'Run report').click());
        expect(run).toHaveBeenCalledTimes(2);expect(getReport).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});
it('keeps fresh metadata cached and refreshes expired metadata before an explicit rerun without replaying a failed dispatch',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(),renewed=timedPin(clockStart+700_000);
    const getReport=vi.fn().mockResolvedValue({resource:renewed});
    const run=vi.fn().mockResolvedValueOnce(result(initial)).mockRejectedValueOnce(new Error('sample dispatch failure'));
    const view=await mount(run,{reportResource:initial,executeOnOpen:true},{getReport});
    try {
        expect(getReport).not.toHaveBeenCalled();
        vi.setSystemTime(clockStart+301_000);
        await act(async()=>button(view,'Run report').click());
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(2);
        expect(run.mock.calls[1][0].resolvedResource).toEqual(renewed);
        await view.render();
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(2);
        expect(view.host.textContent).toContain('This report could not be run.');
    } finally {await view.close();vi.useRealTimers();}
});
it('refreshes expired Print against its new pin and preserves captured parameters while metadata refresh is visible',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(),renewed=timedPin(clockStart+700_000),metadata=deferred();
    const getReport=vi.fn(()=>metadata.promise);
    const run=vi.fn(request=>Promise.resolve(request.fillOnly?result(request.resolvedResource):printedResult(request.resolvedResource)));
    const view=await mount(run,{reportResource:initial,executeOnOpen:true,prefill:{sampleIds:[7]},reportCapabilities:{run:true,export:true}},{getReport});
    try {
        expect(getReport).not.toHaveBeenCalled();
        vi.setSystemTime(clockStart+301_000);
        await act(async()=>button(view,'Print Preview').click());
        expect(view.host.textContent).toContain('Refreshing report details.');
        expect(run).toHaveBeenCalledTimes(1);expect(getReport).toHaveBeenCalledTimes(1);
        await act(async()=>metadata.resolve({resource:renewed}));
        expect(run).toHaveBeenCalledTimes(2);
        expect(run.mock.calls[1][0]).toEqual({resource:{uri:initial.uri,revision:initial.revision},resolvedResource:renewed,parameters:{sampleIds:[7]}});
        expect(view.host.querySelector('aside')).not.toBeNull();
        expect(view.host.textContent).not.toContain('Refreshing report details.');
    } finally {await view.close();vi.useRealTimers();}
});
it('refreshes expired Export once and retains the selected table, format and parameters',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(),renewed=timedPin(clockStart+700_000),metadata=deferred();
    const getReport=vi.fn(()=>metadata.promise);
    const run=vi.fn().mockResolvedValue({...result(initial),reportSpec:{title:'Sample',blocks:[{id:'sampleTable',kind:'tableBlock',title:'Sample table'}]}});
    const view=await mount(run,{reportResource:initial,executeOnOpen:true,prefill:{sampleIds:[7]},reportCapabilities:{run:true,export:true,tableBlockSelection:true}},{getReport});
    const submitResource=vi.fn().mockResolvedValue({jobId:'sample-job'});
    view.handlers.reportExport={submitResource,getStatus:vi.fn().mockResolvedValue({status:'failed',error:'Sample export stop'})};
    try {
        vi.setSystemTime(clockStart+301_000);
        await act(async()=>button(view,'Export CSV').click());
        expect(getReport).toHaveBeenCalledTimes(1);expect(submitResource).not.toHaveBeenCalled();
        expect(view.host.textContent).toContain('Refreshing report details.');
        await act(async()=>metadata.resolve({resource:renewed}));
        expect(submitResource).toHaveBeenCalledExactlyOnceWith({resource:{uri:initial.uri,revision:initial.revision},resolvedResource:renewed,parameters:{sampleIds:[7]},format:'csv',tableBlockId:'sampleTable'});
        expect(run).toHaveBeenCalledTimes(1);expect(getReport).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});
it('explains definition or authority changes before dispatch and never retries metadata refresh',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(clockStart-1),changed={...timedPin(),authorityBinding:'different-binding'};
    const getReport=vi.fn().mockResolvedValue({resource:changed}),run=vi.fn();
    const view=await mount(run,{reportResource:initial,executeOnOpen:true},{getReport});
    try {
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).not.toHaveBeenCalled();
        expect(view.host.textContent).toContain('This report changed while it was open. Refresh or reopen it');
        await view.render();expect(getReport).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});
it('does not dispatch after a metadata refresh settles for a closed report',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const metadata=deferred(),getReport=vi.fn(()=>metadata.promise),run=vi.fn();
    const view=await mount(run,{reportResource:timedPin(clockStart-1),executeOnOpen:true},{getReport});
    await view.close();await act(async()=>metadata.resolve({resource:timedPin()}));
    expect(run).not.toHaveBeenCalled();expect(getReport).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
});

it('uses fresh action metadata for Run, Print and Export without any metadata reads',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(),getReport=vi.fn();
    const run=vi.fn(request=>Promise.resolve(request.fillOnly?result(request.resolvedResource):printedResult(request.resolvedResource)));
    const view=await mount(run,{reportResource:initial,executeOnOpen:true,reportCapabilities:{run:true,export:true}},{getReport});
    view.handlers.reportExport={submitResource:vi.fn().mockResolvedValue({jobId:'sample'}),getStatus:vi.fn().mockResolvedValue({status:'failed',error:'Sample stop'})};
    try {
        await act(async()=>button(view,'Run report').click());
        await act(async()=>button(view,'Print Preview').click());
        await act(async()=>button(view,'Close Print Preview').click());
        await act(async()=>button(view,'Export PDF').click());
        expect(getReport).not.toHaveBeenCalled();expect(run).toHaveBeenCalledTimes(3);
        expect(view.handlers.reportExport.submitResource).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});
it('never refreshes or replays an already dispatched run when its cached metadata ages during execution',async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(),pending=deferred(),getReport=vi.fn(),run=vi.fn(()=>pending.promise);
    const view=await mount(run,{reportResource:initial,executeOnOpen:true},{getReport});
    try {
        expect(run).toHaveBeenCalledTimes(1);
        vi.setSystemTime(clockStart+301_000);
        await act(async()=>run.mock.calls[0][1].onProgress({kind:'reportExecution',phase:'completed',total:2,completed:1,datasetLabel:'Sample'}));
        expect(getReport).not.toHaveBeenCalled();expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0].resolvedResource.validUntil).toBe(initial.validUntil);
        await act(async()=>pending.reject(new Error('sample original execution failed')));
        expect(getReport).not.toHaveBeenCalled();expect(run).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});

it.each([30_000,59_000])('dispatches once after accepting a new server grant with %ims remaining',async(remaining)=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(clockStart-1),short=timedPin(clockStart+remaining);
    const getReport=vi.fn().mockResolvedValue({resource:short});
    const run=vi.fn(request=>Promise.resolve(result(request.resolvedResource)));
    const view=await mount(run,{reportResource:initial,executeOnOpen:true},{getReport});
    try {
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(1);
        expect(run.mock.calls[0][0].resolvedResource).toEqual(short);
        expect(view.host.querySelector('output')?.textContent).toBe('Server report');
        await view.render();expect(getReport).toHaveBeenCalledTimes(1);expect(run).toHaveBeenCalledTimes(1);
    } finally {await view.close();vi.useRealTimers();}
});
it.each(['expired','malformed'])('rejects an %s fresh response before dispatch without retrying metadata',async(condition)=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(clockStart);
    const initial=timedPin(clockStart-1),invalid={...initial,validUntil:condition==='expired'?initial.validUntil:'invalid'};
    const getReport=vi.fn().mockResolvedValue({resource:invalid}),run=vi.fn();
    const view=await mount(run,{reportResource:initial,executeOnOpen:true},{getReport});
    try {
        expect(getReport).toHaveBeenCalledTimes(1);expect(run).not.toHaveBeenCalled();
        expect(view.host.textContent).toContain('Report details are expired or invalid.');
        await view.render();expect(getReport).toHaveBeenCalledTimes(1);expect(run).not.toHaveBeenCalled();
    } finally {await view.close();vi.useRealTimers();}
});

it('publishes current report view context without copying report rows',async()=>{
 const states=[];const run=vi.fn(async()=>({...result(),reportSpec:{title:'Current report',blocks:[{kind:'tabGroupBlock',defaultSectionId:'summary'},{kind:'sectionBlock',id:'summary',title:'Summary'},{kind:'sectionBlock',id:'detail',title:'Detail'}]},reportFill:{datasets:[{rows:[{privateField:'not context'}]}]}}));
 const view=await mount(run,{executeOnOpen:true},{},value=>states.push(value));
 try {expect(states.at(-1)).toMatchObject({title:'Current report',status:'ready',activeSectionId:'summary'});await act(async()=>button(view,'Detail').click());expect(states.at(-1).activeSectionId).toBe('detail');expect(run).toHaveBeenCalledOnce();expect(JSON.stringify(states)).not.toContain('privateField');}finally{await view.close();}
});

it.each([{status:400}, {status:422}, {data:{statusCode:400}}, {details:{statusCode:422}}])('shows input guidance for producer validation status %j without raw payload', async statusFields => {
    const failure = Object.assign(new Error('PRIVATE_UPSTREAM_PAYLOAD'), {...statusFields, responseEnvelope:{error:'PRIVATE_UPSTREAM_PAYLOAD'}});
    const view = await mount(vi.fn().mockRejectedValue(failure), {executeOnOpen:true});
    try {
        expect(view.host.textContent).toContain('The data source rejected the report inputs.');
        expect(view.host.textContent).toContain('Check the selected values and required fields');
        expect(view.host.textContent).not.toContain('PRIVATE_UPSTREAM_PAYLOAD');
        expect(view.host.querySelector('output')).toBeNull();
    } finally { await view.close(); }
});

it('keeps authorization failures separate from producer input hints', async () => {
    const failure=Object.assign(new Error('PRIVATE_UPSTREAM_PAYLOAD'), {status:403,data:{statusCode:400}});
    const view=await mount(vi.fn().mockRejectedValue(failure),{executeOnOpen:true});
    try {
        expect(view.host.textContent).toContain('This report could not be run. Please try again.');
        expect(view.host.textContent).not.toContain('Check the selected values');
        expect(view.host.textContent).not.toContain('PRIVATE_UPSTREAM_PAYLOAD');
    } finally {await view.close();}
});

it('shows the producer input validation message without exposing transport details',async()=>{
 const failure=Object.assign(new Error('private transport detail'),{status:400,responseEnvelope:{diagnostics:[{code:'report_input_validation',path:'to',message:'End date cannot be in the future.'}]}});
 const view=await mount(vi.fn().mockRejectedValue(failure),{executeOnOpen:true});
 try {
  expect(view.host.textContent).toContain('End date cannot be in the future.');
  expect(view.host.textContent).not.toContain('private transport detail');
  expect(view.host.querySelector('output')).toBeNull();
 } finally {await view.close();}
});

it('registers current predefined report state and normal Run without claiming a durable run action',async()=>{
 const {activeWindows,getViewSignal}=await import('../../core/store/signals.js');
 const {buildUISnapshot}=await import('../../core/ui/snapshot.js');
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const {invokeRegisteredControlAction}=await import('../../core/ui/controlActions.js');
 const layout=vi.spyOn(HTMLElement.prototype,'getClientRects').mockReturnValue([{width:100,height:20}]);
 const windowId='predefined-example';activeWindows.value=[{windowId,windowKey:'report://example/summary',conversationId:'example-chat'}];
 const runner=vi.fn(async()=>({...result(),reportFill:{datasets:[{rows:[{count:7}]}]}}));
 const publish=vi.fn(value=>{getViewSignal(windowId).value={report:value};});
 const actionContext={identity:{windowId},windowState:{windowId,windowForm:{from:'2026-10-02',to:'2026-11-01'}}};
 const view=await mount(runner,{prefill:{from:'2026-10-01',to:'2026-11-01'}},{},publish,actionContext);
 document.body.append(view.host);
 try{
  const current=await invokeReportWindowAction(windowId,'getCurrent');
  expect(current.request.parameters.from).toBe('2026-10-01');expect(current.draftParameters.from).toBe('2026-10-02');
  expect(current.hasCompletedRun).toBe(false);expect(current.canSave).toBe(false);expect(runner).not.toHaveBeenCalled();
  expect(publish.mock.calls.at(-1)[0]).toMatchObject({parameters:current.request.parameters,draftParameters:current.draftParameters,canRun:true,canSave:false,hasCompletedRun:false,runControlId:'report-run'});
  await expect(invokeReportWindowAction(windowId,'run')).rejects.toThrow(/unavailable/);
  await act(async()=>invokeRegisteredControlAction({windowId,controlId:'report-run'},'click'));
  expect(runner).toHaveBeenCalledTimes(1);
  expect((await invokeReportWindowAction(windowId,'getCurrent')).hasCompletedRun).toBe(true);
  const completed=await invokeReportWindowAction(windowId,'getCurrent');
  expect(completed.reportFill.datasets[0].rows).toEqual([{count:7}]);
  completed.reportFill.datasets[0].rows[0].count=99;
  expect((await invokeReportWindowAction(windowId,'getCurrent')).reportFill.datasets[0].rows[0].count).toBe(7);
  expect(publish.mock.calls.at(-1)[0]).toMatchObject({status:'ready',hasCompletedRun:true,parameters:{from:'2026-10-01'},draftParameters:{from:'2026-10-02'}});
  expect(publish.mock.calls.at(-1)[0]).not.toHaveProperty('reportFill');
  const observed=buildUISnapshot().windows[0].semanticContext.report;
  expect(observed).toMatchObject({windowId,hasCompletedRun:true,status:'ready',parameters:{from:'2026-10-01'},draftParameters:{from:'2026-10-02'}});
  expect(observed.reportFill).toBeUndefined();expect(JSON.stringify(observed)).not.toContain('rows');
  actionContext.windowState.windowForm={from:'2026-10-04',to:'2026-11-01'};
  await view.render();
  const draft=buildUISnapshot().windows[0].semanticContext.report;
  expect(draft.draftParameters.from).toBe('2026-10-04');expect(draft.parameters.from).toBe('2026-10-01');
  expect(observed.draftParameters.from).toBe('2026-10-02');expect(runner).toHaveBeenCalledTimes(1);
  await view.render({prefill:{from:'2026-10-03',to:'2026-11-01'}});
  const changed=await invokeReportWindowAction(windowId,'getCurrent');
  expect(changed.hasCompletedRun).toBe(false);
  expect(changed.reportFill).toBeUndefined();
  expect(buildUISnapshot().windows[0].semanticContext.report.hasCompletedRun).toBe(false);
  expect(runner).toHaveBeenCalledTimes(1);
 }finally{await view.close();view.host.remove();activeWindows.value=[];layout.mockRestore();}
 await expect(invokeReportWindowAction(windowId,'getCurrent')).rejects.toThrow(/not found/);
});

it('exports the completed applied date selection while window-form dates are dirty and disables output for a newly applied run',async()=>{
 const applied={from:'2026-01-01',to:'2026-01-07',periodMode:'completed'};
 const pending=deferred(), run=vi.fn().mockResolvedValueOnce(result()).mockReturnValueOnce(pending.promise);
 const actionContext={windowState:{windowForm:{...applied}}};
 const view=await mount(run,{executeOnOpen:true,prefill:applied,reportCapabilities:{run:true,export:true}}, {},undefined,actionContext);
 const submitResource=vi.fn().mockResolvedValue({jobId:'sample-export'});
 view.handlers.reportExport={submitResource,getStatus:vi.fn().mockResolvedValue({status:'failed',error:'Synthetic export stop'})};
 try {
  actionContext.windowState.windowForm={...applied,periodMode:'custom'};
  await view.render();
  await act(async()=>button(view,'Export PDF').click());
  expect(submitResource.mock.calls[0][0].parameters).toEqual(applied);
  await view.render({prefill:{...applied,periodMode:'custom'}});
  expect(run).toHaveBeenCalledTimes(2);
  expect(button(view,'Export PDF').disabled).toBe(true);
  expect(submitResource).toHaveBeenCalledTimes(1);
  await act(async()=>pending.resolve(result()));
  await act(async()=>button(view,'Export PDF').click());
  expect(submitResource.mock.calls[1][0].parameters).toEqual({...applied,periodMode:'custom'});
 } finally {await view.close();}
});

it('keeps the completed fill and scope after native authority renewal and exports with the current pin',async()=>{
    const renewed={...pin,authorityBinding:'readmitted-principal'};
    const run=vi.fn().mockResolvedValue(result());
    const publish=vi.fn();
    const view=await mount(run,{executeOnOpen:true,prefill:{sampleIds:[7]},reportCapabilities:{run:true,export:true}}, {},publish);
    const submitResource=vi.fn().mockResolvedValue({jobId:'example-job'});
    view.handlers.reportExport={submitResource,getStatus:vi.fn().mockResolvedValue({status:'failed',error:'Example export stop'})};
    try {
        expect(view.host.querySelector('output').textContent).toBe('Server report');
        await view.render({reportResource:renewed});
        expect(run).toHaveBeenCalledTimes(1);
        expect(view.host.querySelector('output').textContent).toBe('Server report');
        expect(publish.mock.calls.at(-1)[0].hasCompletedRun).toBe(true);
        expect(publish.mock.calls.at(-1)[0].parameters).toEqual({sampleIds:[7]});
        await act(async()=>button(view,'Export CSV').click());
        expect(submitResource).toHaveBeenCalledExactlyOnceWith({resource:{uri:pin.uri,revision:pin.revision},resolvedResource:renewed,parameters:{sampleIds:[7]},format:'csv'});
        expect(run).toHaveBeenCalledTimes(1);
        run.mockResolvedValueOnce(result(renewed,'New run'));
        await act(async()=>button(view,'Run report').click());
        expect(run).toHaveBeenCalledTimes(2);
        expect(run.mock.calls[1][0].resolvedResource).toEqual(renewed);
        expect(view.host.querySelector('output').textContent).toBe('New run');
    } finally {await view.close();}
});

it('reads visible content only from the completed mounted window without executing again', async () => {
    const {invokeReportWindowAction} = await import('../../core/ui/reportActions.js');
    const pending = deferred();
    const run = vi.fn(() => pending.promise);
    const view = await mount(run, {executeOnOpen:true}, {}, undefined, {identity:{windowId:'visible-test'}});
    document.body.append(view.host);
    const read = () => invokeReportWindowAction('visible-test','getCurrent',{include:{visible:true}});
    try {
        expect((await read()).visible).toBeUndefined();
        await act(async () => pending.resolve(result()));
        for (const element of view.host.querySelectorAll('[data-forge-report-active-section], [data-report-runtime-block-id]')) {
            element.checkVisibility = () => true;
        }
        const projected = await read();
        expect(projected.visible.blocks).toEqual([{id:'metric',text:'Visible KPI'}]);
        expect(projected.hasCompletedRun).toBe(true);
        expect(projected.reportFill).toBeUndefined();
        expect(run).toHaveBeenCalledTimes(1);
        const full = await invokeReportWindowAction('visible-test','getCurrent',{});
        expect(full.reportFill).toBeDefined();
        expect(full.visible).toBeUndefined();
    } finally {
        await view.close();
        view.host.remove();
    }
    await expect(read()).rejects.toThrow('report surface not found');
});

it('uses the completed report title for a queued XLSX fallback without extra report reads',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-11T03:00:00Z'));
 const create=URL.createObjectURL,revoke=URL.revokeObjectURL;URL.createObjectURL=vi.fn(()=> 'blob:report-export');URL.revokeObjectURL=vi.fn();
 const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 const run=vi.fn().mockResolvedValue(result(pin,'Performance Overview'));
 const view=await mount(run,{executeOnOpen:true,reportCapabilities:{run:true,export:true,workbookExport:true}});
 const submitResource=vi.fn().mockResolvedValue({jobId:'xlsx-export'}),getStatus=vi.fn().mockResolvedValue({status:'succeeded',artifactId:'xlsx-artifact'}),getArtifact=vi.fn().mockResolvedValue({jobId:'xlsx-export',artifactId:'xlsx-artifact',artifactRef:pin.uri,format:'xlsx',data:btoa('synthetic transport bytes')});
 view.handlers.reportExport={submitResource,getStatus,getArtifact};
 try{
  await act(async()=>button(view,'Export XLSX').click());
  expect(click.mock.contexts[0].download).toBe('Performance Overview_2026-11-11.xlsx');
  expect(run).toHaveBeenCalledOnce();expect(submitResource).toHaveBeenCalledOnce();expect(getStatus).toHaveBeenCalledOnce();expect(getArtifact).toHaveBeenCalledOnce();
 }finally{await view.close();URL.createObjectURL=create;URL.revokeObjectURL=revoke;click.mockRestore();vi.useRealTimers()}
});


// Synthetic report fixtures: no external records or producer dependencies.
it('waits for the current run and rendered state without executing another run',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const pending=deferred(),runner=vi.fn(()=>pending.promise),windowId='wait-example';
 const view=await mount(runner,{executeOnOpen:true},{},undefined,{identity:{windowId}});
 document.body.append(view.host);
 try {
  const immediate=await invokeReportWindowAction(windowId,'getCurrent',{include:{state:true}});
  expect(immediate.status).toBe('loading');expect(immediate.hasCompletedRun).toBe(false);
  let settled=false;
  const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}}).then(value=>{settled=true;return value;});
  await Promise.resolve();expect(settled).toBe(false);
  await act(async()=>pending.resolve(result()));
  const completed=await waiting;
  expect(completed).toMatchObject({ok:true,status:'ready',hasCompletedRun:true});
  expect(completed.reportSpec).toBeUndefined();expect(completed.reportFill).toBeUndefined();
  for(const element of view.host.querySelectorAll('[data-forge-report-active-section], [data-report-runtime-block-id]')) element.checkVisibility=()=>true;
  const visible=await invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{visible:true}});
  expect(JSON.stringify(visible.visible)).toContain('Visible KPI');
  expect(runner).toHaveBeenCalledTimes(1);
 }finally{await view.close();view.host.remove();}
});

it('returns idle immediately when waiting and never starts a report',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const runner=vi.fn(),windowId='wait-idle';const view=await mount(runner,{}, {},undefined,{identity:{windowId}});
 try {expect(await invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true})).toMatchObject({status:'idle',hasCompletedRun:false});expect(runner).not.toHaveBeenCalled();}finally{await view.close();}
});

it('preserves execution failure in a waiting read',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const pending=deferred(),runner=vi.fn(()=>pending.promise),windowId='wait-failure';const view=await mount(runner,{executeOnOpen:true},{},undefined,{identity:{windowId}});
 try {
  const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}});
  await act(async()=>pending.reject(new Error('private upstream detail')));
  expect(await waiting).toMatchObject({ok:false,status:'error',hasCompletedRun:false});
  expect((await waiting).error).not.toContain('private upstream detail');expect(runner).toHaveBeenCalledOnce();
 }finally{await view.close();}
});

it('times out only the read and allows the same report to finish',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const pending=deferred(),runner=vi.fn(()=>pending.promise),windowId='wait-timeout';const view=await mount(runner,{executeOnOpen:true},{},undefined,{identity:{windowId}});
 try {
  const timed=await invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,timeoutMs:5,include:{state:true}});
  expect(timed).toMatchObject({ok:false,status:'timeout',hasCompletedRun:false});
  await act(async()=>pending.resolve(result()));
  expect(await invokeReportWindowAction(windowId,'getCurrent',{include:{state:true}})).toMatchObject({ok:true,status:'ready',hasCompletedRun:true});
  expect(runner).toHaveBeenCalledOnce();
 }finally{await view.close();}
});

it('settles a waiting read on close even when the producer is still pending',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const pending=deferred(),windowId='wait-close';const view=await mount(vi.fn(()=>pending.promise),{executeOnOpen:true},{},undefined,{identity:{windowId}});
 const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}});
 await view.close();expect(await waiting).toMatchObject({ok:false,status:'closed'});
 pending.resolve(result());
});

it('does not substitute a newer run for the execution a read was waiting on',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const first=deferred(),second=deferred(),runner=vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),windowId='wait-superseded';
 const view=await mount(runner,{executeOnOpen:true,prefill:{period:'first'}},{},undefined,{identity:{windowId}});
 try {
  const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}});
  await view.render({prefill:{period:'second'}});
  expect(await waiting).toMatchObject({ok:false,status:'superseded'});
  const current=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}});
  await act(async()=>second.resolve(result()));
  expect(await current).toMatchObject({status:'ready',request:{parameters:{period:'second'}}});
  await act(async()=>first.resolve(result(pin,'Old report')));
  expect((await invokeReportWindowAction(windowId,'getCurrent')).reportSpec.title).toBe('Server report');
  expect(runner).toHaveBeenCalledTimes(2);
 }finally{await view.close();}
});

it('keeps completion waits isolated between report windows',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const a=deferred(),b=deferred();
 const first=await mount(vi.fn(()=>a.promise),{executeOnOpen:true},{},undefined,{identity:{windowId:'wait-first'}});
 const second=await mount(vi.fn(()=>b.promise),{executeOnOpen:true},{},undefined,{identity:{windowId:'wait-second'}});
 try {
  let secondSettled=false;
  const wa=invokeReportWindowAction('wait-first','getCurrent',{waitForCompletion:true,include:{state:true}});
  const wb=invokeReportWindowAction('wait-second','getCurrent',{waitForCompletion:true,include:{state:true}}).then(value=>{secondSettled=true;return value;});
  await act(async()=>a.resolve(result()));expect((await wa).status).toBe('ready');expect(secondSettled).toBe(false);
  await act(async()=>b.resolve(result()));expect((await wb).status).toBe('ready');
 }finally{await first.close();await second.close();}
});

it('distinguishes a cancelled execution from a waiting-read timeout',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const pending=deferred(),windowId='wait-cancelled';const view=await mount(vi.fn(()=>pending.promise),{executeOnOpen:true},{},undefined,{identity:{windowId}});
 try {
  const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{state:true}});
  await act(async()=>pending.reject(Object.assign(new Error('aborted'),{name:'AbortError'})));
  expect(await waiting).toMatchObject({ok:false,status:'cancelled',hasCompletedRun:false});
 }finally{await view.close();}
});

it('returns newly mounted visible content from the same waiting read',async()=>{
 const {invokeReportWindowAction}=await import('../../core/ui/reportActions.js');
 const original=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'checkVisibility');
 Object.defineProperty(HTMLElement.prototype,'checkVisibility',{configurable:true,value:()=>true});
 const pending=deferred(),windowId='wait-visible';const view=await mount(vi.fn(()=>pending.promise),{executeOnOpen:true},{},undefined,{identity:{windowId}});
 document.body.append(view.host);
 try {
  const waiting=invokeReportWindowAction(windowId,'getCurrent',{waitForCompletion:true,include:{visible:true}});
  await act(async()=>pending.resolve(result()));
  expect(await waiting).toMatchObject({status:'ready',hasCompletedRun:true,visible:{blocks:[{id:'metric',text:'Visible KPI'}]}});
  expect(await waiting).not.toHaveProperty('reportFill');
 }finally{await view.close();view.host.remove();if(original)Object.defineProperty(HTMLElement.prototype,'checkVisibility',original);else delete HTMLElement.prototype.checkVisibility;}
});


it('uses the shared initial empty state and its existing filter-open callback without running',async()=>{
 const run=vi.fn(),open=vi.fn(),host=document.createElement('div'),root=createRoot(host);
 try{
  await act(async()=>root.render(<ReportResourceRuntime filters={<button>Toolbar filters</button>} onOpenFilters={open}
   container={{parameters:{reportResource:pin,reportCapabilities:{run:true},showRunControl:false}}} context={{handlers:{reportStore:{runReport:run}}}}/>));
  expect(host.querySelector('.forge-empty-state__title').textContent).toBe('Apply filters to view this report');
  const action=[...host.querySelectorAll('button')].find(button=>button.textContent==='Filters');
  await act(async()=>action.click());expect(open).toHaveBeenCalledOnce();expect(run).not.toHaveBeenCalled();
 }finally{await act(async()=>root.unmount());}
});
