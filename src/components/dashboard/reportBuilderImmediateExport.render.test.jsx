import React,{act,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {snapshotWindowBuilderParameters} from '../../reporting/windowBuilderExportState.js';
import {useReportBuilderExportExecution} from './useReportBuilderExportExecution.js';
import {workbookDownloadTitle} from './reportBuilderExportLifecycle.js';

const request={version:1,kind:'reportExportRequest',source:{from:'draft',artifactKind:'dashboard.reportBuilder',artifactRef:'dashboard.reportBuilder://fixture',title:'Synthetic window'},target:{format:'pdf'}};
const selection={version:1,containerId:'fixture',state:{selectedMeasures:['count']}};
const artifact=()=>({kind:'immediateReportExport',format:'pdf',contentType:'application/pdf',filename:'fixture.pdf',data:btoa('%PDF-source-contract')});
const deferred=()=>{let resolve;return{promise:new Promise(r=>resolve=r),resolve:value=>resolve(value)}};
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks()});
async function mount(handler, options = {}){
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 URL.createObjectURL=vi.fn(()=> 'blob:window-export');URL.revokeObjectURL=vi.fn();
 const click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 const host=document.createElement('div'),root=createRoot(host);
 let current={handler,selection, ...options};
 let latest;
 const Harness=props=>{
  const [feedback,setFeedback]=React.useState(null);
  const output=useReportBuilderExportExecution({request:props.request || request,builderSelection:props.selection,windowParameters:props.parameters,tablePresentations:props.tables,reportExportHandler:props.handler,setFeedback});
  latest=output;
  return <><button onClick={()=>void output.submit(props.submitOptions)}>Export</button><output>{output.submitting?'Preparing':feedback?.message || ''}</output></>;
 };
 const render=async change=>{current={...current,...change};await act(async()=>root.render(<StrictMode><Harness {...current}/></StrictMode>));};
 await render();
 return{host,click,render,latest:()=>latest,submit:()=>act(async()=>host.querySelector('button').click()),close:()=>act(async()=>root.unmount())};
}
it('downloads immediate bytes without creating a durable job or polling history',async()=>{
 const getStatus=vi.fn(),getArtifact=vi.fn(),handler={exportCurrent:vi.fn(async()=>artifact()),getStatus,getArtifact};
 const v=await mount(handler);
 try{
  await v.submit();expect(v.click).toHaveBeenCalledOnce();expect(handler.exportCurrent.mock.calls[0][0]).toEqual({builder:selection,format:'pdf'});
  expect(v.latest().job).toBe(null);expect(v.latest().artifact).toBe(null);expect(getStatus).not.toHaveBeenCalled();expect(getArtifact).not.toHaveBeenCalled();
  expect(v.host.textContent).toContain('Downloaded PDF');
 }finally{await v.close()}
});
it('aborts changed builder state and suppresses its late download, then allows retry',async()=>{
 const pending=deferred(),handler={exportCurrent:vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(artifact())};
 const v=await mount(handler);
 try{
  await v.submit();const signal=handler.exportCurrent.mock.calls[0][1].signal;
  await v.render({selection:{...selection,state:{selectedMeasures:['other']}}});expect(signal.aborted).toBe(true);expect(v.latest().submitting).toBe(false);
  await act(async()=>pending.resolve(artifact()));expect(v.click).not.toHaveBeenCalled();
  await v.submit();expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});
it('unmount and host replacement discard pending artifacts',async()=>{
 for(const change of ['host','unmount']){
  const pending=deferred(),handler={exportCurrent:vi.fn(()=>pending.promise)},v=await mount(handler);
  await v.submit();const signal=handler.exportCurrent.mock.calls[0][1].signal;
  if(change==='host')await v.render({handler:{exportCurrent:vi.fn(async()=>artifact())}});else await v.close();
  expect(signal.aborted).toBe(true);await act(async()=>pending.resolve(artifact()));expect(v.click).not.toHaveBeenCalled();
  if(change==='host')await v.close();
 }
});
it('a replacement submission cancels the first and only releases the current artifact',async()=>{
 const first=deferred(),second=deferred(),handler={exportCurrent:vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)},v=await mount(handler);
 try{
  await v.submit();const firstSignal=handler.exportCurrent.mock.calls[0][1].signal;
  await v.submit();expect(firstSignal.aborted).toBe(true);
  await act(async()=>second.resolve(artifact()));expect(v.click).toHaveBeenCalledOnce();
  await act(async()=>first.resolve(artifact()));expect(v.click).toHaveBeenCalledOnce();expect(v.latest().submitting).toBe(false);
 }finally{await v.close()}
});
it('a live project switch aborts the previous scope and snapshots the current declared parameters',async()=>{
 const pending=deferred(),handler={exportCurrent:vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(artifact())},v=await mount(handler);
 try{
  await v.render({parameters:()=>({ProjectId:[19],Trial:false})});await v.submit();
  const first=handler.exportCurrent.mock.calls[0];expect(first[0].parameters.ProjectId).toEqual([19]);
  await v.render({parameters:()=>({ProjectId:[42],Trial:false})});expect(first[1].signal.aborted).toBe(true);
  await act(async()=>pending.resolve(artifact()));expect(v.click).not.toHaveBeenCalled();
  await v.submit();expect(handler.exportCurrent.mock.calls[1][0].parameters).toEqual({ProjectId:[42],Trial:false});expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});
it('submits sparse parameters from a wide window and rejects excess values before dispatch',async()=>{
 const metadata={parameters:Array.from({length:210},(_,i)=>({name:'key'+i}))};
 const handler={exportCurrent:vi.fn(async()=>artifact())},v=await mount(handler);
 try{
  const form=Object.fromEntries(metadata.parameters.slice(0,129).map(({name})=>[name,true]));
  await v.render({parameters:()=>snapshotWindowBuilderParameters(metadata,form)});
  await v.submit();
  expect(handler.exportCurrent).not.toHaveBeenCalled();
  expect(v.host.textContent).toContain('128 supplied parameters');
  expect(v.click).not.toHaveBeenCalled();
  await v.render({parameters:()=>snapshotWindowBuilderParameters(metadata,{key209:false,other:42})});
  await v.submit();
  expect(handler.exportCurrent).toHaveBeenCalledOnce();
  expect(handler.exportCurrent.mock.calls[0][0].parameters).toEqual({key209:false});
  expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});
it('rejects malformed current results and clears pending status for retry',async()=>{
 const handler={exportCurrent:vi.fn().mockResolvedValueOnce({jobId:'not-a-current-artifact'}).mockResolvedValueOnce({...artifact(),contentType:'text/html'}).mockResolvedValue(artifact())};
 const v=await mount(handler);
 try{
  await v.submit();expect(v.host.textContent).toContain('downloadable report');expect(v.latest().submitting).toBe(false);expect(v.click).not.toHaveBeenCalled();
  await v.submit();expect(v.host.textContent).toContain('media type');expect(v.click).not.toHaveBeenCalled();
  await v.submit();expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});
it('snapshots only table presentation and cancels a result superseded by a local filter change',async()=>{
 const pending=deferred(),handler={exportCurrent:vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(artifact())},v=await mount(handler);
 try{
  await v.render({tables:{details:{filter:'East',sort:{key:'count',direction:'desc'}}}});await v.submit();
  const first=handler.exportCurrent.mock.calls[0];expect(first[0].tablePresentations).toEqual({details:{filter:'East',sort:{key:'count',direction:'desc'}}});
  await v.render({tables:{details:{filter:'West',sort:null}}});expect(first[1].signal.aborted).toBe(true);
  await act(async()=>pending.resolve(artifact()));expect(v.click).not.toHaveBeenCalled();
  await v.submit();expect(handler.exportCurrent.mock.calls[1][0].tablePresentations).toEqual({details:{filter:'West',sort:null}});expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});

const xlsx = {...request, target:{format:'xlsx'}};
const optedIn = {request:xlsx, submitOptions:{workbookTitle:'North/West_2026-12-01_to_2026-12-02'}};
const pendingJob = {jobId:'job-1',status:'running',format:'xlsx'};
const complete = {...pendingJob,status:'succeeded',artifactId:'file-1'};
const workbook = {artifactId:'file-1',jobId:'job-1',format:'xlsx',
 contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes:new Uint8Array([80,75,3,4])};
function queued() {
 return {submitRequest:vi.fn(async()=>pendingJob),getStatus:vi.fn(async()=>complete),getArtifact:vi.fn(async()=>workbook)};
}
const advance=ms=>act(async()=>vi.advanceTimersByTimeAsync(ms));

it('uses the selected title and applied civil dates without including unrelated form data',()=>{
 // Synthetic workbook and form values cover fallback, selection and filename sanitization.
 const options={title:'Projects',titleField:'projectName',includeDateRange:true};
 const range={from:'2026-12-26',to:'2026-12-28'};
 expect(workbookDownloadTitle(options,{folderId:9},range)).toBe('Projects_2026-12-26_to_2026-12-28');
 expect(workbookDownloadTitle(options,{projectName:'Draft/Notes.xlsx'},{...range,to:range.from})).toBe('Draft-Notes_2026-12-26');
 expect(workbookDownloadTitle(undefined,{},range)).toBe('');
});

it.each([{jobId:'other'},{format:'pdf'},{artifactId:''}])('rejects unrelated or incomplete workbook status %o',async change=>{
 vi.useFakeTimers();
 const h=queued();
 h.getStatus.mockResolvedValue({...complete,...change});
 const v=await mount(h,optedIn);
 try {
  await v.submit();
  await advance(5000);
  expect(h.getStatus).toHaveBeenCalledOnce();
  expect(h.getArtifact).not.toHaveBeenCalled();
  expect(v.click).not.toHaveBeenCalled();
  expect(v.host.textContent).toContain('Unexpected workbook status');
 }finally{await v.close()}
});

it('rejects a mismatched artifact and retries the same workbook without a new job',async()=>{
 const h=queued();
 h.submitRequest.mockResolvedValue(complete);
 h.getArtifact.mockResolvedValueOnce({...workbook,jobId:'other'});
 const v=await mount(h,optedIn);
 try {
  await v.submit();
  expect(v.click).not.toHaveBeenCalled();
  await act(async()=>{await v.latest().downloadArtifact()});
  expect(h.submitRequest).toHaveBeenCalledOnce();
  expect(v.click).toHaveBeenCalledOnce();
  expect(v.click.mock.instances[0].download).toBe('North-West_2026-12-01_to_2026-12-02.xlsx');
 }finally{await v.close()}
});

it.each(['queued','already complete','manual'])('downloads one requested workbook only (%s)',async mode=>{
 vi.useFakeTimers();
 const h=queued();
 if(mode==='already complete') h.submitRequest.mockResolvedValue(complete);
 const v=await mount(h,mode==='manual'?{request:xlsx}:optedIn);
 try {
  await v.submit();
  await advance(2000);
  await v.render({});
  await advance(10000);
  expect(h.submitRequest).toHaveBeenCalledOnce();
  expect(h.getStatus).toHaveBeenCalledTimes(mode==='already complete'?0:1);
  // The existing completion event preloads the artifact even for manual export.
  expect(h.getArtifact).toHaveBeenCalledOnce();
  expect(v.click).toHaveBeenCalledTimes(mode==='manual'?0:1);
  if(mode!=='manual') expect(v.click.mock.instances[0].download).toBe('North-West_2026-12-01_to_2026-12-02.xlsx');
 }finally{await v.close()}
});

it('ignores late workbook bytes after a change of selection',async()=>{
 const h=queued(),file=deferred();
 h.submitRequest.mockResolvedValue(complete);
 h.getArtifact.mockReturnValue(file.promise);
 const v=await mount(h,optedIn);
 try{
  await v.submit();
  expect(h.getArtifact).toHaveBeenCalledOnce();
  await v.render({selection:{...selection,state:{selectedMeasures:['other']}}});
  await act(async()=>file.resolve(workbook));
  expect(v.click).not.toHaveBeenCalled();
 }finally{await v.close()}
});

it('stops polling a stalled workbook and allows an explicit retry',async()=>{
 vi.useFakeTimers();
 const h=queued();
 h.getStatus.mockResolvedValue(pendingJob);
 const v=await mount(h,optedIn);
 try{
  await v.submit();
  await advance(122000);
  expect(v.host.textContent).toMatch(/retry/i);
  const count=h.getStatus.mock.calls.length;
  await advance(5000);
  expect(h.getStatus).toHaveBeenCalledTimes(count);
  expect(v.latest().jobSummary?.canRefresh).not.toBe(true);
  expect(v.click).not.toHaveBeenCalled();
  h.submitRequest.mockResolvedValue(complete);
  await v.submit();
  expect(v.click).toHaveBeenCalledOnce();
 }finally{await v.close()}
});
