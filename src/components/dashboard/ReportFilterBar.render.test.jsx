// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import ReportFilterBar from './ReportFilterBar.jsx';

it('loads choices lazily, reuses an unchanged scope, and ignores a late old-scope response', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host);
    let complete;
    const load=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}))
        .mockResolvedValue([{value:0,label:'Zero'},{value:false,label:'False'}]);
    const change=vi.fn();
    const controls=[{id:'items',label:'Items',kind:'choice',dataSourceId:'choices',inputs:{scope:'scope'},multiple:true}];
    const render=async scope=>act(async()=>root.render(<ReportFilterBar controls={controls} values={{scope}} onChange={change} loadChoices={load}/>));
    document.body.append(host);
    try {
        await render(1);expect(load).not.toHaveBeenCalled();
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        expect(load).toHaveBeenCalledTimes(1);
        await render(2);
        expect(load).toHaveBeenCalledTimes(2);
        expect(load.mock.calls[0][2].signal.aborted).toBe(true);
        await act(async()=>complete([{value:99,label:'Stale'}]));
        expect(host.textContent).not.toContain('Stale');
        await act(async()=>document.querySelector('.forge-report-filter-choice-panel input[type=checkbox]').click());
        expect(change).toHaveBeenCalledWith('items',[0]);
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        expect(load).toHaveBeenCalledTimes(2);
    } finally {await act(async()=>root.unmount());host.remove();}
});

it('keeps Apply disabled while busy and exposes a retryable choice failure', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host);
    const load=vi.fn().mockRejectedValueOnce(new Error('Choice service unavailable')).mockResolvedValue([]);
    document.body.append(host);
    try {
        await act(async()=>root.render(<ReportFilterBar controls={[{id:'items',label:'Items',kind:'choice',dataSourceId:'choices'}]} values={{}} onChange={()=>{}} loadChoices={load} busy/>));
        expect(host.querySelector('button[type=submit]').disabled).toBe(true);
        expect(host.querySelector('.forge-report-filter-choice-trigger').disabled).toBe(true);
        await act(async()=>root.render(<ReportFilterBar controls={[{id:'items',label:'Items',kind:'choice',dataSourceId:'choices'}]} values={{}} onChange={()=>{}} loadChoices={load}/>));
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        expect(document.querySelector('.forge-report-filter-choice-panel [role=alert]').textContent).toBe('Choice service unavailable');
        await act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Retry choices').click());
        expect(load).toHaveBeenCalledTimes(2);
        expect(document.querySelector('.forge-report-filter-choice-panel [role=alert]')).toBeNull();
    } finally {await act(async()=>root.unmount());host.remove();}
});

it('supports above and both side placements without changing controlled values', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host),change=vi.fn();
    document.body.append(host);
    try {
        for(const [placement,expected] of [['top','top'],['left','left'],['right','right'],['rail-right','right'],['above','top']]) {
            await act(async()=>root.render(<ReportFilterBar placement={placement} controls={[{id:'search',label:'Search',kind:'text'}]} values={{search:'retained'}} onChange={change}/>));
            expect(host.querySelector('form').dataset.filterPlacement).toBe(expected);
            expect(host.querySelector('input').value).toBe('retained');
        }
        expect(change).not.toHaveBeenCalled();
    } finally {await act(async()=>root.unmount());host.remove();}
});

it('distinguishes optional All and None while preserving legacy, required, async and accessible states', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host),change=vi.fn();
    const control={id:'items',label:'Available items',kind:'choice',dataSourceId:'choices',emptySelection:'none'};
    let fail;
    const load=vi.fn().mockImplementationOnce(()=>new Promise((_resolve,reject)=>{fail=reject;}))
        .mockResolvedValue([{value:1,label:'One'}]);
    const render=async(values,entry=control)=>act(async()=>root.render(<ReportFilterBar controls={[entry]} values={values} onChange={change} loadChoices={load}/>));
    document.body.append(host);
    try {
        for(const values of [{},{items:undefined},{items:null}]) {
            await render(values);
            expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(All)');
        }
        await render({items:[]});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(None)');
        expect(host.querySelector('.forge-report-filter-choice-trigger').getAttribute('aria-label')).toBe('Available items');
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('Loading choices…');
        await act(async()=>fail(new Error('Unavailable')));
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('Choices unavailable');
        await act(async()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry choices').click());
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(None)');
        expect(change).not.toHaveBeenCalled();
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        await act(async()=>{host.querySelector('.forge-report-filter-choice-trigger').click();});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(None)');
        expect(load).toHaveBeenCalledTimes(2);
        await render({items:[1]});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('1 selected');
        await render({items:[]},{...control,emptySelection:undefined});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('Choose available items');
        for(const values of [{},{items:undefined},{items:null}]) {
            await render(values,{...control,required:true});
            expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('Choose available items');
        }
        await render({items:[]},{...control,required:true});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(None)');
        await render({});
        expect(host.querySelector('.forge-report-filter-choice-trigger').textContent).toBe('(All)');
        expect(host.querySelector('.forge-report-filter-choice-trigger').getAttribute('aria-label')).toBe('Available items');
    } finally {await act(async()=>root.unmount());host.remove();}
});

it('names date endpoints with their range while keeping concise visible captions', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host);
    const label='Observation period for the selected monitoring locations';
    document.body.append(host);
    try {
        await act(async()=>root.render(<ReportFilterBar controls={[{id:'period',label,kind:'dateRange',start:'from',end:'to',required:true}]} values={{from:'2026-10-01',to:'2026-10-31'}} onChange={()=>{}}/>));
        const group=host.querySelector('fieldset');
        expect(group.querySelector('legend').textContent).toBe(label);
        expect([...group.querySelectorAll('label')].map(node=>node.textContent)).toEqual(['From','To']);
        expect([...group.querySelectorAll('input')].map(node=>node.getAttribute('aria-label'))).toEqual([`${label} from`,`${label} to`]);
        expect([...group.querySelectorAll('input')].every(node=>node.required)).toBe(true);
    } finally {await act(async()=>root.unmount());host.remove();}
});

it('uses the shared calendar only in DS2 and preserves civil date values and required state', async () => {
    const {registerPack} = await import('../../packs/blueprint/index.jsx');
    const {ForgeThemeProvider, ForgeThemeBoundary} = await import('../ThemeBoundary.jsx');
    registerPack();
    globalThis.IS_REACT_ACT_ENVIRONMENT=true;
    const host=document.createElement('div'),root=createRoot(host),change=vi.fn();
    document.body.append(host);
    const controls=[{id:'period',label:'Period',kind:'dateRange',start:'from',end:'to',required:true}];
    const render=async(themeId,busy=false)=>act(async()=>root.render(
        <ForgeThemeProvider themeId={themeId} mode="light"><ForgeThemeBoundary windowKey="date-filter-test">
            <ReportFilterBar controls={controls} values={{from:'2026-11-12',to:'2026-11-13'}} onChange={change} busy={busy}/>
        </ForgeThemeBoundary></ForgeThemeProvider>));
    document.body.append(host);
    try {
        await render('baseline');
        expect(host.querySelector('input[aria-label="Period from"]').type).toBe('date');
        await render('design-system-2');
        const input=host.querySelector('input[aria-label="Period from"]');
        expect(input.getAttribute('role')).toBe('combobox');
        expect(input.value).toBe('11/12/2026');
        expect(input.required).toBe(true);
        expect(input.closest('.bp6-input-group').querySelector('svg')).toBeTruthy();
        await act(async()=>{
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'11/14/2026');
            input.dispatchEvent(new Event('input',{bubbles:true}));
            input.dispatchEvent(new Event('change',{bubbles:true}));
        });
        expect(change).toHaveBeenCalledWith('from','2026-11-14');
        await render('design-system-2',true);
        expect(host.querySelector('input[aria-label="Period from"]').disabled).toBe(true);
        await render('baseline');
        expect(host.querySelector('input[aria-label="Period from"]').type).toBe('date');
    } finally {await act(async()=>root.unmount());host.remove();}
});


it.each([['design-system-2','light'],['design-system-2','dark'],['sample-brand','light'],['sample-brand','dark']])('reuses one native report drawer, controlled edits and footer callbacks (%s/%s)',async(themeId,mode)=>{
 const {ForgeThemeProvider,ForgeThemeBoundary}=await import('../ThemeBoundary.jsx');
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),apply=vi.fn(),reset=vi.fn();
 function Example({disabled=false}){
  const [values,setValues]=React.useState({name:'Original'});
  return <ForgeThemeProvider themeId={themeId} componentSystem={themeId==='sample-brand'?'shared':undefined} mode={mode}><ForgeThemeBoundary>
   <ReportFilterBar placement="drawer" controls={[{id:'name',label:'Name contains',kind:'text'}]} values={values}
    onChange={(key,value)=>setValues(previous=>({...previous,[key]:value}))} onApply={()=>apply(values)}
    onReset={()=>{reset();setValues({name:'Original'});}} applyDisabled={disabled}/>
  </ForgeThemeBoundary></ForgeThemeProvider>;
 }
 const pause=()=>new Promise(resolve=>setTimeout(resolve,220));
 const trigger=()=>host.querySelector('button[aria-label="Filters"]');
 const dialog=()=>document.querySelector('.forge-report-filter-drawer');
 try{
  await act(async()=>root.render(<Example/>));
  expect(dialog()).toBeNull();trigger().focus();
  await act(async()=>{trigger().click();await pause();});
  const shell=dialog(),footer=shell.querySelector('.forge-drawer-actions');
  const input=()=>shell.querySelector('input[aria-label="Name contains"]');
  const accessible=shell.querySelector('[role="dialog"][aria-labelledby]');expect(document.getElementById(accessible.getAttribute('aria-labelledby')).textContent).toBe('Filters');expect(footer).toBeTruthy();
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),'Edited');input().dispatchEvent(new Event('input',{bubbles:true}));});
  expect(dialog()).toBe(shell);expect(apply).not.toHaveBeenCalled();
  await act(async()=>[...footer.querySelectorAll('button')].find(button=>button.textContent==='Reset').click());
  expect(reset).toHaveBeenCalledOnce();expect(input().value).toBe('Original');expect(dialog()).toBe(shell);expect(apply).not.toHaveBeenCalled();
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input(),'Applied');input().dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>shell.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(apply).toHaveBeenCalledExactlyOnceWith({name:'Applied'});
  await act(pause);expect(dialog()).toBeNull();expect(document.activeElement).toBe(trigger());
  await act(async()=>{trigger().click();await pause();});
  expect(dialog().querySelector('input').value).toBe('Applied');
  await act(async()=>dialog().querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,which:27,bubbles:true})));
  await act(pause);expect(dialog()).toBeNull();
  await act(async()=>root.render(<Example disabled/>));
  await act(async()=>{trigger().click();await pause();});
  const applyButton=[...dialog().querySelectorAll('button')].find(button=>button.textContent==='Apply');
  expect(applyButton.disabled).toBe(true);expect(apply).toHaveBeenCalledTimes(1);
 }finally{await act(async()=>root.unmount());host.remove();}
});


it('forwards the native controlled drawer state from two existing filter entry points',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div'),root=createRoot(host);document.body.append(host);const changed=vi.fn();
 const render=opened=>act(async()=>root.render(<ReportFilterBar placement="drawer" isOpen={opened} onOpenChange={changed} controls={[{id:'query',kind:'text',label:'Query'}]} values={{query:'Retained'}} onChange={()=>{}}/>));
 try{
  await render(false);await act(async()=>host.querySelector('[aria-label="Filters"]').click());expect(changed).toHaveBeenCalledWith(true);
  expect(document.querySelector('.forge-report-filter-drawer')).toBeNull();
  await render(true);expect(document.querySelector('.forge-report-filter-drawer input').value).toBe('Retained');
  await act(async()=>document.querySelector('[aria-label="Close filters"]').click());expect(changed).toHaveBeenLastCalledWith(false);
 }finally{await act(async()=>root.unmount());host.remove();}
});


it('returns focus to the stable Filters icon when Apply removes the empty-state opener',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 function Example(){
  const [open,setOpen]=React.useState(false),[loaded,setLoaded]=React.useState(false);
  return <>{!loaded&&<button onClick={()=>setOpen(true)}>Open empty-state filters</button>}
   <ReportFilterBar placement="drawer" isOpen={open} onOpenChange={setOpen}
    controls={[{id:'name',label:'Name',kind:'text'}]} values={{name:''}} onChange={()=>{}}
    onApply={()=>setLoaded(true)}/></>;
 }
 const pause=()=>new Promise(resolve=>setTimeout(resolve,240));
 try{
  await act(async()=>root.render(<Example/>));
  const opener=host.querySelector('button');opener.focus();
  await act(async()=>opener.click());
  await act(async()=>pause());
  await act(async()=>document.querySelector('.forge-report-filter-drawer button[type="submit"]').click());
  await act(async()=>pause());
  expect(opener.isConnected).toBe(false);
  expect(document.activeElement).toBe(host.querySelector('button[aria-label="Filters"]'));
 }finally{await act(async()=>root.unmount());host.remove();}
});
