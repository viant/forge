// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {it,expect,vi} from 'vitest';
import {SettingProvider} from '../../core/context/Setting.jsx';
import WindowContent from '../WindowContent.jsx';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {removeSignalsForKey} from '../../core/store/signals.js';
import '../../packs/blueprint/index.jsx';

let serial=0;
async function fixture(themeId='design-system-2',mode='light',{withExport=false,hiddenExport=false,withAuxMenu=false,reviewOnly=false,commonDefinition=false,authoredCreations=false,authoredSecondary=false,menuItems}={}){
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const windowId=`operation-toolbar-${++serial}`,host=document.createElement('div');document.body.append(host);
 const root=createRoot(host),create=vi.fn(),upload=vi.fn(),save=vi.fn(),dialog=vi.fn();
 const operations=[
  {id:'save',label:'Save names',handler:'example.save',disabledWhen:{any:[{source:'windowForm',field:'changes',equals:0},{source:'windowForm',field:'invalid',equals:true}]}},
  {id:'reset',label:'Reset names',dialogId:'resetDialog',disabledWhen:{source:'windowForm',field:'changes',equals:0}},
  {id:'new',label:'New record',handler:'example.create',visibleWhen:{source:'windowForm',field:'canCreate',equals:true}},
  {id:'upload',label:'Upload entries',handler:'example.upload',requiresSelection:true,selection:{min:1,max:1,every:{source:'row',field:'writable',equals:true}}},
  {id:'archive',label:'Archive',dialogId:'archiveDialog',requiresSelection:true,selection:{min:1,max:100},visibleWhen:{source:'windowForm',field:'canArchive',equals:true}},
 ];
 const metadata={
  dataSource:{rows:{id:'rows',autoFetch:false,service:{uri:'/unused'},selectionMode:'multi',uniqueKey:[{field:'id'}],selectors:{data:'data'}}},
  namespace:'example',actions:{code:'({create:args=>context.services.example.create(args),upload:args=>context.services.example.upload(args),save:args=>context.services.example.save(args),hidden:()=>false})'},
  view:{content:{id:'root',containers:[{id:'records',title:'Records',dataSourceRef:'rows',fetchData:false,editableCollection:{operations},table:{
   columns:[{id:'id',name:'ID'},{id:'name',name:'Name'}],toolbar:{items:withExport?[{id:'export',type:'tableExport',label:'Export',properties:{formats:['csv','xlsx'],filename:'records'},...(hiddenExport?{on:[{event:'onVisible',handler:'example.hidden'}]}:{})},...(withAuxMenu?[{id:'inspect',type:'menu',label:'Inspect',menuItems:[{id:'details',label:'Details',disabled:true}]}]:[])]:[]},
   targetOverrides:{'theme:design-system-2':{presentation:'list-page',operationToolbar:{
    primary:'new',menu:{label:'Actions',operations:['upload','archive'],menuItems},
    editReview:{apply:'save',revert:'reset',countField:'changes',rowCountField:'changedRows',phaseField:'savePhase'},
   }}},
  }}]}},
 };
 if(reviewOnly){
  const table=metadata.view.content.containers[0];
  table.editableCollection.operations=operations.filter(operation=>['save','reset'].includes(operation.id));
  delete table.table.targetOverrides['theme:design-system-2'].operationToolbar.primary;
  delete table.table.targetOverrides['theme:design-system-2'].operationToolbar.menu;
 }
 if(authoredCreations){
  const container=metadata.view.content.containers[0];
  container.editableCollection.operations=operations.filter(operation=>operation.id!=='new');
  delete container.table.targetOverrides['theme:design-system-2'].operationToolbar.primary;
  container.table.toolbar.items.unshift(
   {id:'createSingle',label:'New record',align:'left',intent:'primary',on:[{event:'onClick',handler:'example.create'}]},
   {id:'createGrouped',label:'New grouped record',align:'left',disabled:true,on:[{event:'onClick',handler:'example.create'}]},
  );
 }
 if(authoredSecondary)metadata.view.content.containers[0].table.toolbar.items.unshift({id:'createGrouped',label:'New grouped record',align:'left',disabled:true,on:[{event:'onClick',handler:'example.create'}]});
 if(commonDefinition){const table=metadata.view.content.containers[0].table;Object.assign(table,table.targetOverrides['theme:design-system-2']);delete table.targetOverrides;}
 const settle=async fn=>act(async()=>{fn?.();for(let i=0;i<30;i++)await Promise.resolve()});
 await settle(()=>root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}} services={{example:{create,upload,save},dataConnectorTransport:async()=>({data:[]})}}><ForgeThemeProvider themeId={themeId} componentSystem={authoredCreations||authoredSecondary?'shared':undefined} mode={mode}><WindowContent window={{windowId,windowKey:'fixture'}} selectedMetadata={metadata}/></ForgeThemeProvider></SettingProvider>));
 expect(getWindowContext(windowId),host.innerHTML).toBeTruthy();
 const context=getWindowContext(windowId).Context('rows');
 await settle(()=>{context.signals.windowForm.value={canCreate:true,canArchive:true,changes:0,changedRows:0};context.signals.control.value={loaded:true};context.signals.collection.value=[{id:1,name:'First',writable:true},{id:2,name:'Protected',writable:false}];});
 context.handlers.window.openDialog=dialog;
 const button=text=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===text);
 const click=async node=>{expect(node).toBeTruthy();await settle(()=>node.dispatchEvent(new MouseEvent('click',{bubbles:true})));};
 const item=text=>[...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent.trim()===text);
 const select=async rows=>settle(()=>{context.signals.selection.value={selected:rows[0],selection:rows};});
 return {host,context,create,upload,save,dialog,button,item,click,select,settle,close:async()=>{await settle(()=>root.unmount());host.remove();removeSignalsForKey(windowId);}};
}

it.each([['baseline','light'],['sample-brand','dark']])('shares nested menu actions with operations and export (%s, %s)', async (theme, mode) => {
 const menuItems = [{
  id: 'bulk', label: 'Edit fields', requiresSelection: true,
  on: [{event: 'onOpen', handler: 'example.create'}],
  menuItems: [
   {id: 'name', label: 'Name', on: [{event: 'onClick', handler: 'example.save', args: ['name']}]},
   {id: 'hidden', label: 'Hidden field', on: [{event: 'onVisible', handler: 'example.hidden'}]},
  ],
 }];
 const f = await fixture(theme, mode, {menuItems, withExport: true, commonDefinition: true, authoredSecondary: true});
 try {
  const controls = [...f.host.querySelector('.forge-list-page__actions .toolbar-left').querySelectorAll('button')];
  expect(controls.map(button => button.textContent.trim())).toEqual(['New record', 'New grouped record', 'Actions']);
  await f.click(f.button('Actions'));
  const branch = () => document.querySelector('[role="menuitem"][aria-label="Edit fields"]');
  expect(branch().getAttribute('aria-disabled')).toBe('true');
  expect(f.item('Archive')).toBeTruthy();
  expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy();
  expect(f.create).not.toHaveBeenCalled();
  await f.select([{id: 1, writable: true}]);
  await f.settle(() => branch().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})));
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.item('Hidden field')).toBeUndefined();
  await f.click(f.item('Name'));
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(f.save.mock.calls[0][0].execution.args).toEqual(['name']);
  await vi.waitFor(() => expect(branch()).toBeNull());
  await f.click(f.button('Actions'));
  await f.click(branch().querySelector('a'));
  expect(f.create).toHaveBeenCalledTimes(2);
 } finally { await f.close(); }
});

it.each(['light','dark'])('groups the original guarded operations only in DS2 (%s)',async mode=>{
 const f=await fixture('design-system-2',mode);
 try{
  expect(f.button('New record').classList.contains('bp6-intent-primary')).toBe(true);
  expect(f.button('New record').classList.contains('forge-toolbar-action')).toBe(true);
  expect(f.button('Actions').classList.contains('forge-toolbar-action')).toBe(true);
  expect(f.button('Actions').classList.contains('forge-dropdown-trigger')).toBe(true);
  expect(f.button('Actions').disabled).toBe(true);
  expect(f.button('Save names')).toBeUndefined();expect(f.button('Reset names')).toBeUndefined();
  expect(f.button('Upload entries')).toBeUndefined();expect(f.button('Archive')).toBeUndefined();
  await f.click(f.button('New record'));expect(f.create).toHaveBeenCalledTimes(1);
  await f.select([{id:1,name:'First',writable:true}]);await f.click(f.button('Actions'));
  expect(f.item('Upload entries').getAttribute('aria-disabled')).not.toBe('true');
  await f.click(f.item('Upload entries'));
  expect(f.upload).toHaveBeenCalledTimes(1);expect(f.upload.mock.calls[0][0].parameters.selectedRows).toEqual([{id:1,name:'First',writable:true}]);
  await f.click(f.button('Actions'));await f.click(f.item('Archive'));
  expect(f.dialog.mock.calls.at(-1)[0]).toMatchObject({execution:{args:['archiveDialog',{awaitResult:false}]},parameters:{operationId:'archive',selectedRows:[{id:1,name:'First',writable:true}]}});
 }finally{await f.close();}
});

it('retains single-row writability, multi-selection limits and producer visibility',async()=>{
 const f=await fixture();
 try{
  await f.select([{id:2,writable:false}]);await f.click(f.button('Actions'));
  expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');
  await f.click(f.item('Upload entries'));expect(f.upload).not.toHaveBeenCalled();
  await f.select([{id:1,writable:true},{id:2,writable:true}]);
  expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');
  expect(f.item('Archive').getAttribute('aria-disabled')).not.toBe('true');
  await f.select(Array.from({length:101},(_,id)=>({id,writable:true})));
  expect(f.item('Archive').getAttribute('aria-disabled')).toBe('true');
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,canArchive:false,canCreate:false};});
  expect(f.item('Archive')).toBeUndefined();expect(f.button('New record').disabled).toBe(true);
 }finally{await f.close();}
});

it('uses Apply/Revert for pending edits and preserves original validation and confirmation',async()=>{
 const f=await fixture();
 try{
  expect(f.button('Apply changes')).toBeUndefined();
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:1,changedRows:1,invalid:true};});
  expect(f.host.textContent).toContain('1 unsaved change');
  expect(f.button('Apply changes').disabled).toBe(true);expect(f.button('Save names')).toBeUndefined();
  await f.click(f.button('Revert all'));expect(f.dialog.mock.calls.at(-1)[0].execution.args[0]).toBe('resetDialog');
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,invalid:false};});
  await f.click(f.button('Apply changes'));expect(f.save).toHaveBeenCalledTimes(1);
 }finally{await f.close();}
});

it('leaves the prior operation bar unchanged in Baseline',async()=>{
 const f=await fixture('baseline');
 try{
  for(const label of ['Save names','Reset names','New record','Upload entries','Archive'])expect(f.button(label)).toBeTruthy();
  expect(f.button('Actions')).toBeUndefined();expect(f.button('Apply changes')).toBeUndefined();
 }finally{await f.close();}
});

// Independently authored records exercise the native exporter; no service writes.
it.each(['light','dark'])('exports inside guarded operation Actions without requiring a row selection (%s)',async mode=>{
 const f=await fixture('design-system-2',mode,{withExport:true,withAuxMenu:true});
 const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL,payloads=[],downloads=[];
 URL.createObjectURL=vi.fn(blob=>{payloads.push(blob);return 'blob:local-records'});URL.revokeObjectURL=vi.fn();
 const anchor=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(){downloads.push(this.download)});
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 try{
  expect(f.button('Actions').disabled).toBe(false);expect(f.host.querySelector('.forge-toolbar-table-export')).toBeNull();
  await f.click(f.button('Actions'));
  expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');expect(f.item('Archive').getAttribute('aria-disabled')).toBe('true');
  await f.click(f.item('Archive'));expect(f.dialog).not.toHaveBeenCalled();
  for(const [index,format] of ['CSV','XLSX'].entries()){
   if(index)await f.click(f.button('Actions'));
   const submenu=document.querySelector('.forge-toolbar-export-submenu');expect(submenu).toBeTruthy();
   expect(submenu.querySelector('.bp6-menu-item-icon')).toBeNull();expect(submenu.querySelector('.lucide-chevron-right')).toBeTruthy();
   await act(async()=>{submenu.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await pause(220)});
   expect(f.item(format).querySelector('svg')).toBeNull();await f.click(f.item(format));
   await act(async()=>{await pause(340)});
   expect(f.button('Actions').closest('[aria-haspopup]')?.getAttribute('aria-expanded')).toBe('false');
  }
  expect(downloads).toEqual(['records.csv','records.xlsx']);expect(payloads).toHaveLength(2);
  const csv=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(payloads[0]);});
  expect(csv).toContain('First');expect(csv).toContain('Protected');
  await f.select([{id:1,writable:true}]);await f.click(f.button('Actions'));
  expect(f.item('Upload entries').getAttribute('aria-disabled')).not.toBe('true');
  await f.select([{id:2,writable:false}]);expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');
 }finally{anchor.mockRestore();URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;await f.close();}
});

it('retains hidden export admission, empty export state and Baseline placement',async()=>{
 let f=await fixture('design-system-2','light',{withExport:true,hiddenExport:true});
 try{expect(f.button('Actions').disabled).toBe(true);expect(f.host.querySelector('.forge-toolbar-table-export')).toBeNull();}finally{await f.close();}
 f=await fixture('design-system-2','light',{withExport:true});
 try{await f.settle(()=>{f.context.signals.collection.value=[]});await f.click(f.button('Actions'));const option=document.querySelector('.forge-toolbar-export-submenu');expect(option,document.body.innerHTML).toBeTruthy();expect(option.getAttribute('aria-disabled') || option.querySelector('[aria-disabled]')?.getAttribute('aria-disabled')).toBe('true');}finally{await f.close();}
 f=await fixture('baseline','dark',{withExport:true});
 try{expect(f.button('Actions')).toBeUndefined();expect(f.host.querySelector('.forge-toolbar-table-export')).toBeTruthy();expect(f.button('Upload entries').disabled).toBe(true);}finally{await f.close();}
});


it.each(['light','dark'])('binds the shared review to producer phases without replacing handlers (%s)',async mode=>{
 const f=await fixture('design-system-2',mode);
 try{
  const region=()=>f.host.querySelector('[data-forge-component="table-edit-review"]');
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:2,changedRows:1};});
  expect(region().textContent).toContain('2 unsaved changes');
  expect(region().textContent).not.toContain(' in 1 row');
  await f.click(f.button('Apply changes'));
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(region().dataset.editPhase).toBe('idle');
  const mounted=region();
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,savePhase:'pending'};});
  expect(region()).toBe(mounted);
  expect(f.button('Revert all').disabled).toBe(true);
  expect(f.button('Apply changes').disabled).toBe(true);
  expect(f.button('Apply changes').getAttribute('aria-busy')).toBe('true');
  expect(f.button('Apply changes').querySelector('.forge-button__busy')).not.toBeNull();
  await f.click(f.button('Apply changes'));await f.click(f.button('Revert all'));
  expect(f.save).toHaveBeenCalledTimes(1);expect(f.dialog).not.toHaveBeenCalled();
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,savePhase:'idle'};});
  expect(region().textContent).not.toContain('Changes Applied Successfully');
  expect(f.button('Apply changes').disabled).toBe(false);
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:0,savePhase:'succeeded'};});
  expect(region()).toBe(mounted);
  expect(region().textContent).toContain('Changes Applied Successfully');
  expect(region().querySelectorAll('button')).toHaveLength(0);
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:1,savePhase:'idle'};});
  expect(region().textContent).toContain('1 unsaved change');
  expect(f.button('Revert all').dataset.forgeVariant).toBe('ghost');
 }finally{await f.close();}
});

it.each(['light','dark'])('preserves the native toolbar exporter for review-only adoption (%s)',async mode=>{
 const f=await fixture('design-system-2',mode,{withExport:true,reviewOnly:true});
 try{
  expect(f.host.querySelector('.forge-toolbar-table-export')).not.toBeNull();
  expect(f.button('New record')).toBeUndefined();
  await f.settle(()=>{f.context.signals.windowForm.value={changes:1};});
  expect(f.host.querySelectorAll('[data-forge-component="table-edit-review"]')).toHaveLength(1);
  expect(f.button('Apply changes')).toBeTruthy();
  expect(f.host.querySelector('.forge-toolbar-table-export')).not.toBeNull();
 }finally{await f.close();}
});

it.each(['first-brand','second-brand','baseline',''].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('honors base operation metadata independently of %s in %s',async(theme,mode)=>{
 const f=await fixture(theme,mode,{commonDefinition:true});
 try{
  expect(f.button('Actions')).toBeTruthy();expect(f.button('Actions').disabled).toBe(true);
  await f.select([{id:2,writable:false}]);await f.click(f.button('Actions'));
  expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');
  await f.click(f.item('Upload entries'));expect(f.upload).not.toHaveBeenCalled();
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:1,savePhase:'pending'};});
  const review=()=>f.host.querySelector('[data-forge-component="table-edit-review"]');
  expect(review()).toBeTruthy();expect(f.button('Revert all').disabled).toBe(true);
  expect(f.button('Apply changes').getAttribute('aria-busy')).toBe('true');
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,changes:0,savePhase:'succeeded'};});
  expect(review().textContent).toContain('Changes Applied Successfully');expect(review().querySelectorAll('button')).toHaveLength(0);
 }finally{await f.close();}
});


// Independently authored creation commands share the native operation menu.
it.each(['design-system-2','sample-brand'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('places authored creation controls before native Actions (%s/%s)',async(theme,mode)=>{
 const f=await fixture(theme,mode,{withExport:true,commonDefinition:true,authoredCreations:true});
 try{
  const controls=[...f.host.querySelector('.forge-list-page__actions .toolbar-left').querySelectorAll('button')];
  expect(controls.map(button=>button.textContent.trim())).toEqual(['New record','New grouped record','Actions']);
  expect(f.button('New grouped record').disabled).toBe(true);
  await f.click(f.button('New record'));expect(f.create).toHaveBeenCalledTimes(1);
  await f.click(f.button('New grouped record'));expect(f.create).toHaveBeenCalledTimes(1);
  await f.click(f.button('Actions'));
  expect(f.item('Archive').getAttribute('aria-disabled')).toBe('true');
  expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy();
  await f.select([{id:1,name:'First',writable:true}]);
  expect(f.item('Archive').getAttribute('aria-disabled')).not.toBe('true');
  expect(f.dialog).not.toHaveBeenCalled();
 }finally{await f.close();}
});


it.each(['design-system-2','sample-brand'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('preserves native primary creation before authored secondary and Actions (%s/%s)',async(theme,mode)=>{
 const f=await fixture(theme,mode,{withExport:true,commonDefinition:true,authoredSecondary:true});
 try{
  const controls=[...f.host.querySelector('.forge-list-page__actions .toolbar-left').querySelectorAll('button')];
  expect(controls.map(button=>button.textContent.trim())).toEqual(['New record','New grouped record','Actions']);
  expect(f.button('New grouped record').disabled).toBe(true);
  await f.click(f.button('New record'));expect(f.create).toHaveBeenCalledTimes(1);
  await f.click(f.button('Actions'));expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy();
  expect(f.item('Archive').getAttribute('aria-disabled')).toBe('true');
 }finally{await f.close();}
});
