// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {it,expect,vi} from 'vitest';
import {SettingProvider} from '../../core/context/Setting.jsx';
import WindowContent from '../WindowContent.jsx';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {removeSignalsForKey} from '../../core/store/signals.js';
import '../../packs/blueprint/index.jsx';

let serial=0;
async function fixture(themeId='design-system-2',mode='light',{viewer=false,withExport=false,hiddenExport=false,withAuxMenu=false,reviewOnly=false,commonDefinition=false,authoredCreations=false,authoredSecondary=false,leadingSelect=false,menuDisabledWhen,menuItems,withFieldDrawer=false,compactActions=false,failFirstWrite=false,preparedEdit=false,readPrepared,withMutation=false,withResponsiveGrid=false}={}){
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const windowId=`operation-toolbar-${++serial}`,host=document.createElement('div');document.body.append(host);
 const root=createRoot(host),create=vi.fn(),upload=vi.fn(),save=vi.fn(),dialog=vi.fn(),prepare=vi.fn(),writes=[],reads=[],refreshes=[];
 const operations=[
  {id:'save',label:'Save names',handler:'example.save',disabledWhen:{any:[{source:'windowForm',field:'changes',equals:0},{source:'windowForm',field:'invalid',equals:true}]}},
  {id:'reset',label:'Reset names',dialogId:'resetDialog',disabledWhen:{source:'windowForm',field:'changes',equals:0}},
  {id:'new',label:'New record',handler:'example.create',visibleWhen:{source:'windowForm',field:'canCreate',equals:true},
   disabledWhen:{source:'windowForm',field:'createPending',equals:true}},
  {id:'upload',label:'Upload entries',handler:'example.upload',requiresSelection:true,selection:{min:1,max:1,every:{source:'row',field:'writable',equals:true}}},
  {id:'archive',label:'Archive',dialogId:'archiveDialog',requiresSelection:true,selection:{min:1,max:100},visibleWhen:{source:'windowForm',field:'canArchive',equals:true}},
 ];
 const metadata={
  dataSource:{rows:{id:'rows',autoFetch:false,service:{uri:'/unused'},selectionMode:'multi',uniqueKey:[{field:'id'}],selectors:{data:'data'}}},
  namespace:'example',actions:{code:`({create:args=>context.services.example.create(args),upload:args=>context.services.example.upload(args),save:args=>context.services.example.save(args),hidden:()=>false,
    prepare:args=>{context.services.example.prepare(args);return {value:args.rows[0].name};},
    openField:({context}, event)=>context.handlers.window.openDialog({context,execution:{args:['fieldEditor']}})})`},
  view:{content:{id:'root',containers:[{id:'records',title:'Records',dataSourceRef:'rows',fetchData:false,editableCollection:{operations},table:{
   columns:[{id:'id',name:'ID'},{id:'name',name:'Name'}],toolbar:{items:withExport?[{id:'export',type:'tableExport',label:'Export',properties:{formats:['csv','xlsx'],filename:'records'},...(hiddenExport?{on:[{event:'onVisible',handler:'example.hidden'}]}:{})},...(withAuxMenu?[{id:'inspect',type:'menu',label:'Inspect',menuItems:[{id:'details',label:'Details',disabled:true}]}]:[])]:[]},
   targetOverrides:{'theme:design-system-2':{presentation:'list-page',operationToolbar:{
    primary:'new',menu:{label:'Actions',operations:['upload','archive'],menuItems,...(menuDisabledWhen && {disabledWhen:menuDisabledWhen})},
    editReview:{apply:'save',revert:'reset',countField:'changes',rowCountField:'changedRows',phaseField:'savePhase'},
   }}},
  }}]}},
 };
 if(withMutation){
  metadata.dataSource.writer={id:'writer',autoFetch:false,service:{uri:'/fixture/writer'},selectors:{data:'data'}};
  metadata.dataSource.refreshRows={id:'refreshRows',autoFetch:false,service:{uri:'/fixture/refresh'},selectors:{data:'data'}};
  const mutation={dataSourceRef:'writer',validateWhen:{source:'windowForm',field:'canWrite',equals:true},
   invalidMessage:'Record changes are locked.',
   confirmSelection:{action:'Remove',singularLabel:'record',pluralLabel:'records',labelField:'name',identityField:'id'},
   refresh:[{dataSourceRef:'refreshRows',bypassCache:true}]};
  operations.find(operation=>operation.id==='upload').mutation=mutation;
  operations.push(
   {id:'remove',label:'Remove selected',intent:'danger',tooltip:'Select one writable record.',mutation,
    visibleWhen:{source:'windowForm',field:'canRemove',equals:true},requiresSelection:true,
    selection:{min:1,max:1,every:{source:'row',field:'writable',equals:true}}},
   {id:'inline',label:'Inline mutation',tooltip:'Inline mutation needs review.',mutation,
    disabledWhen:{source:'windowForm',field:'canRunInline',notEquals:true}},
  );
  metadata.view.content.containers[0].table.targetOverrides['theme:design-system-2'].operationToolbar.menu.operations.push('remove');
 }
 if(withResponsiveGrid){
  metadata.view.content.containers[0].responsiveDataGrid={
   breakpoints:{phone:{rowLayout:'table',columns:['id','name']}},
  };
 }
 if(withFieldDrawer){
  metadata.dataSource.draft={id:'draft',autoFetch:false,service:{uri:'/unused'}};
  metadata.dialogs=[{id:'fieldEditor',title:'Native field editor',dataSourceRef:'draft',fetchOnOpen:false,
   content:{id:'fieldBody',layout:{kind:'grid',columns:1,labels:{mode:'top'}},items:[{id:'draftValue',dataField:'value',scope:'form',type:'text',label:'New value',required:true}]},
   actions:[{id:'cancel',label:'Cancel',close:true},
    {id:'apply',label:'Apply',intent:'primary',close:true,on:[{event:'onClick',handler:'example.save'}]}]}];
  if(withFieldDrawer==='cancelDrawer'){
   metadata.dialogs[0].properties={drawerDismissAction:'cancel'};
  }
  if(withFieldDrawer==='draft'){
   metadata.dataSource.writer={id:'writer',autoFetch:false,replayPendingFetchOnRestore:false,service:{uri:'/unused'},selectors:{data:'data'}};
   metadata.dialogs[0].actions.pop();
   metadata.dialogs[0].content.containers=[{id:'fieldWriter',dataSourceRef:'draft',
    draftForm:{saveLabel:'Save records',submit:{commandId:'save-record',dataSourceRef:'writer'}}}];
  }
 }
 if(preparedEdit){
  metadata.dataSource.reader={id:'reader',autoFetch:false,service:{uri:'/fixture/selected-records'},selectors:{data:'data'}};
  operations.push({id:'edit',label:'Bulk Edit',dialogId:'fieldEditor',requiresSelection:true,
   selection:{max:1,every:{source:'row',field:'writable',equals:true}},
   prepareSelection:{dataSourceRef:'reader',idsParameter:'Ids',identityField:'id',prepare:'example.prepare'}});
  const menu=metadata.view.content.containers[0].table.targetOverrides['theme:design-system-2'].operationToolbar.menu;
  menu.operations.push('edit');
  menu.drawerLabels={edit:'Record settings'};
 }
 if(reviewOnly){
  const table=metadata.view.content.containers[0];
  table.editableCollection.operations=operations.filter(operation=>['save','reset'].includes(operation.id));
  delete table.table.targetOverrides['theme:design-system-2'].operationToolbar.primary;
  delete table.table.targetOverrides['theme:design-system-2'].operationToolbar.menu;
 }
 if(compactActions)delete metadata.view.content.containers[0].table.targetOverrides['theme:design-system-2'].presentation;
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
 if(leadingSelect){
  metadata.dataSource.directory={id:'directory',autoFetch:false,service:{uri:'/fixture/directory'}};
  metadata.view.content.containers[0].table.toolbar.items.push({
   id:'account',label:'Account',align:'left',placement:'before-primary',type:'select',scope:'windowForm',
   optionsDataSourceRef:'directory',optionsFetchMode:'onFocus',properties:{placeholder:'Select an account',filterable:true},
  });
 }
 if(viewer){
  metadata.authorizationSnapshot={schemaVersion:2,account:{id:1},principal:{subject:'reader',roles:['viewer'],features:[]}};
  const restricted={source:'authorization',field:'principal.roles',contains:'viewer'};
  operations.find(op=>op.id==='upload').selection.disabledWhen=restricted;
  operations.find(op=>op.id==='archive').disabledWhen=restricted;
 }
 if(commonDefinition){const table=metadata.view.content.containers[0].table;Object.assign(table,table.targetOverrides['theme:design-system-2']);delete table.targetOverrides;}
 const settle=async fn=>act(async()=>{fn?.();for(let i=0;i<30;i++)await Promise.resolve()});
 await settle(()=>root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}} services={{example:{create,upload,save,prepare},dataConnectorTransport:async request=>{
 if(request.dataSourceRef==='reader'){
  reads.push(request);
  return readPrepared?.() ?? {data:[{id:1,name:'First'}]};
 }
 if(request.dataSourceRef==='writer'){
  writes.push(request);
  if(failFirstWrite&&writes.length===1)throw new Error('The sample update failed.');
  return {data:[{id:1}]};
 }
 if(request.dataSourceRef==='refreshRows'){
  refreshes.push(request);
  return {data:[{id:1}]};
 }return {data:[]};}}}><ForgeThemeProvider themeId={themeId} componentSystem={authoredCreations||authoredSecondary?'shared':undefined} mode={mode}><WindowContent window={{windowId,windowKey:'fixture'}} selectedMetadata={metadata}/></ForgeThemeProvider></SettingProvider>));
 expect(getWindowContext(windowId),host.innerHTML).toBeTruthy();
 const context=getWindowContext(windowId).Context('rows');
 await settle(()=>{context.signals.windowForm.value={canCreate:true,canArchive:true,canRemove:true,canWrite:true,changes:0,changedRows:0};context.signals.control.value={loaded:true};context.signals.collection.value=[{id:1,name:'First',writable:true},{id:2,name:'Protected',writable:false}];});
 if(!withFieldDrawer)context.handlers.window.openDialog=dialog;
 const button=text=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===text);
 const click=async node=>{expect(node).toBeTruthy();await settle(()=>node.dispatchEvent(new MouseEvent('click',{bubbles:true})));};
 const item=text=>[...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent.trim()===text);
 const select=async rows=>settle(()=>{context.signals.selection.value={selected:rows[0],selection:rows};});
 return {host,context,create,upload,save,prepare,writes,reads,refreshes,dialog,button,item,click,select,settle,close:async()=>{await settle(()=>root.unmount());host.remove();removeSignalsForKey(windowId);}};
}

it.each([
 ['baseline','light',false,true],['design-system-2','dark',false,false],
 ['sample-brand','light',true,true],['sample-brand','dark',true,false],
])('uses the authored Actions selection rule (%s, %s, phone: %s, export: %s)',async(theme,mode,phone,withExport)=>{
 const originalObserver=globalThis.ResizeObserver;
 if(phone)globalThis.ResizeObserver=class {
  constructor(report){this.report=report;}
  observe(target){if(target.classList.contains('forge-responsive-grid'))this.report([{contentRect:{width:390}}]);}
  unobserve(){}
  disconnect(){}
 };
 let f;
 try{
  f=await fixture(theme,mode,{commonDefinition:true,withResponsiveGrid:phone,withExport,
   menuDisabledWhen:{source:'selection',field:'selection',empty:true},
   menuItems:[{id:'extra',label:'Additional action',on:[{event:'onClick',handler:'example.upload'}]}]});
  if(phone)expect(f.host.querySelector('.forge-responsive-grid--phone')).toBeTruthy();
  const trigger=()=>f.button('Actions');
  const rows=f.context.signals.collection.peek();
  expect(trigger().disabled).toBe(true);
  expect(f.button('New record').disabled).toBe(false);
  await f.click(trigger());
  expect(f.item('Archive')).toBeUndefined();
  for(const selection of [rows.slice(0,1),rows]){
   await f.select(selection);
   expect(trigger().disabled).toBe(false);
   if(selection.length===1)await f.click(trigger());
   await vi.waitFor(()=>expect(f.item('Archive')).toBeTruthy());
   expect(f.item('Upload entries').getAttribute('aria-disabled')==='true').toBe(selection.length>1);
   expect(!!document.querySelector('.forge-toolbar-export-submenu')).toBe(withExport);
  }
  await f.select([]);
  expect(trigger().disabled).toBe(true);
  await vi.waitFor(()=>expect(f.item('Archive')).toBeUndefined());
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
 }finally{await f?.close();globalThis.ResizeObserver=originalObserver;}
});

it('keeps Actions available with export and no menu rule when nothing is selected',async()=>{
 const f=await fixture('sample-brand','dark',{withExport:true,commonDefinition:true});
 try{
  expect(f.button('Actions').disabled).toBe(false);
  await f.click(f.button('Actions'));
  await vi.waitFor(()=>expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy());
  expect(f.item('Upload entries').getAttribute('aria-disabled')).toBe('true');
 }finally{await f.close();}
});

it.each([
 ['design-system-2','light',false],['design-system-2','dark',false],
 ['design-system-2','light',true],['design-system-2','dark',true],['sample-brand','dark',true],
])('runs the existing mutation lifecycle from Actions (%s, %s, phone: %s)', async (theme, mode, phone) => {
  const originalObserver=globalThis.ResizeObserver;
  if(phone) globalThis.ResizeObserver=class {
   constructor(report){this.report=report;}
   observe(target){
    if(target.classList.contains('forge-responsive-grid')) this.report([{contentRect:{width:390}}]);
   }
   unobserve(){}
   disconnect(){}
  };
  let f;
  const first={id:1,name:'First',writable:true};
  const update=patch=>f.settle(()=>{
   f.context.signals.windowForm.value={...f.context.signals.windowForm.value,...patch};
  });
  const remove=()=>f.item('Remove selected');
  const helpStops=()=>[...f.host.querySelectorAll('.forge-disabled-action-shell[tabindex="0"]')]
   .map(node=>node.getAttribute('aria-label'));
  const confirmation=()=>[...document.querySelectorAll('[role="alertdialog"]')].find(node=>node.textContent.includes('Remove 1 record: First (1)?'));
  const openConfirmation=async(keyboard=false)=>{
   await f.click(f.button('Actions'));
   if(keyboard) await f.settle(()=>remove().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
   else await f.click(remove());
   await vi.waitFor(()=>expect(remove()).toBeUndefined());
   expect(confirmation()).toBeTruthy();
   expect(f.button('Actions')).toBeTruthy();
  };
  try {
   f=await fixture(theme,mode,{commonDefinition:true,withMutation:true,failFirstWrite:true,withResponsiveGrid:phone});
   if(phone) expect(f.host.querySelector('.forge-responsive-grid--phone')).toBeTruthy();
   expect(f.button('Inline mutation')).toBeTruthy();
   expect(f.button('Remove selected')).toBeUndefined();
   expect(helpStops()).toEqual(['Inline mutation. Inline mutation needs review.']);
   await f.click(f.button('Actions'));
   expect(f.item('Inline mutation')).toBeUndefined();
   expect(remove().getAttribute('aria-haspopup')).toBe('dialog');
   expect(remove().getAttribute('aria-disabled')).toBe('true');
   expect(remove().getAttribute('title')).toBe('Select one writable record.');
   expect(remove().getAttribute('aria-description')).toBe('Select one writable record.');
   await f.select([{id:2,writable:false}]);
   expect(remove().getAttribute('aria-disabled')).toBe('true');
   expect(remove().getAttribute('aria-description')).toBe('Select one writable record.');
   await f.select([first]);
   await update({canWrite:false});
   expect(remove().getAttribute('aria-disabled')).toBe('true');
   expect(remove().getAttribute('aria-description')).toBe('Record changes are locked.');
   await f.settle(()=>remove().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true,cancelable:true})));
   await vi.waitFor(()=>expect(remove()).toBeUndefined());
   expect(helpStops()).toEqual(['Inline mutation. Record changes are locked.']);
   await f.click(f.button('Actions'));
   await update({canRemove:false});
   expect(remove()).toBeUndefined();
   await update({canWrite:true,canRemove:true});
   await f.click(f.item('Upload entries'));
   expect(f.upload).toHaveBeenCalledOnce();
   expect(f.writes).toHaveLength(0);
   await vi.waitFor(()=>expect(remove()).toBeUndefined());

   await openConfirmation();
   await f.click(f.button('Cancel'));
   await vi.waitFor(()=>expect(confirmation()).toBeUndefined());
   expect(f.writes).toHaveLength(0);

   await openConfirmation(true);
   await f.click(f.button('Remove selected'));
   await vi.waitFor(()=>expect(f.writes).toHaveLength(1));
   await vi.waitFor(()=>expect(f.host.textContent).toContain('The sample update failed.'));
   expect(f.refreshes).toHaveLength(0);
   await vi.waitFor(()=>expect(confirmation()).toBeUndefined());

   await openConfirmation();
   await f.click(f.button('Remove selected'));
   await vi.waitFor(()=>expect(f.refreshes).toHaveLength(1));
   expect(f.writes).toHaveLength(2);
   expect(f.writes[1].options.inputParameters).toMatchObject({selectedRows:[first],operationId:'remove'});
   await vi.waitFor(()=>expect(f.button('Remove selected')).toBeUndefined());
  } finally {
   await f?.close();
   globalThis.ResizeObserver=originalObserver;
  }
 });

it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['sample-brand', 'dark']])(
 'uses the native Export chevron for a producer-owned task (%s, %s)', async (theme, mode) => {
  const f = await fixture(theme, mode, {withExport: true, commonDefinition: true, authoredSecondary: true, menuItems: [{
   id: 'scheduledExport', label: 'Scheduled export', appearance: 'export',
   menuItems: [{id: 'scheduledCsv', label: 'Schedule CSV', on: [{event: 'onClick', handler: 'example.save'}]}],
  }]});
  try {
   await f.click(f.button('Actions'));
   const authored = document.querySelector('[role="menuitem"][aria-label="Scheduled export"]');
   expect(authored).toBeTruthy();
   const authoredChevron = authored.querySelector('.bp6-menu-item-label svg');
   const nativeChevron = [...document.querySelectorAll('.forge-toolbar-export-submenu .bp6-menu-item-label svg')]
    .find(chevron => chevron !== authoredChevron);
   expect(authoredChevron.closest('.forge-toolbar-export-submenu')).toBeTruthy();
   expect(nativeChevron).toBeTruthy();
   expect(authoredChevron.outerHTML).toBe(nativeChevron.outerHTML);
   await f.settle(() => authored.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})));
   await f.click(f.item('Schedule CSV'));
   expect(f.save).toHaveBeenCalledTimes(1);
  } finally {
   await f.close();
  }
 });

it.each([['baseline','light'],['sample-brand','dark']])('shares nested menu actions with operations and export (%s, %s)', async (theme, mode) => {
 const menuItems = [{
  id: 'bulk', label: 'Edit fields', className: 'forge-toolbar-submenu--text-only', icon: 'edit', requiresSelection: true,
  on: [{event: 'onOpen', handler: 'example.create'}],
  menuItems: [
   {id: 'name', label: 'Name', icon: 'edit', on: [{event: 'onClick', handler: 'example.save', args: ['name']}]},
   {id: 'hidden', label: 'Hidden field', on: [{event: 'onVisible', handler: 'example.hidden'}]},
  ],
 }];
 const f = await fixture(theme, mode, {menuItems, withExport: true, commonDefinition: true, authoredSecondary: true});
 try {
  const controls = [...f.host.querySelector('.forge-list-page__actions .toolbar-left').querySelectorAll('button')];
  expect(controls.map(button => button.textContent.trim())).toEqual(['New record', 'New grouped record', 'Actions']);
  await f.click(f.button('Actions'));
  const menu = document.querySelector('[aria-label="Actions menu"]');
  expect([...menu.querySelectorAll('[role="menuitem"] .bp6-fill')].map(label => label.textContent.trim()))
   .toEqual(['Archive', 'Edit fields', 'Export', 'Upload entries']);
  const branch = () => document.querySelector('[role="menuitem"][aria-label="Edit fields"]');
  expect(branch().getAttribute('aria-disabled')).toBe('true');
  expect(branch().querySelector('.forge-toolbar-submenu--text-only')).toBeTruthy();
  expect(branch().querySelector('.bp6-menu-item-icon')).toBeNull();
  expect(f.item('Archive')).toBeTruthy();
  expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy();
  expect(f.create).not.toHaveBeenCalled();
  await f.select([{id: 1, writable: true}]);
  await f.settle(() => branch().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})));
  expect(f.create).toHaveBeenCalledTimes(1);
  expect(f.item('Hidden field')).toBeUndefined();
  expect(f.item('Name').querySelector('.bp6-menu-item-icon')).toBeNull();
  await f.click(f.item('Name'));
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(f.save.mock.calls[0][0].execution.args).toEqual(['name']);
  await vi.waitFor(() => expect(branch()).toBeNull());
  await f.click(f.button('Actions'));
  await f.click(branch().querySelector('a'));
  expect(f.create).toHaveBeenCalledTimes(2);
 } finally { await f.close(); }
});

it.each(['light','dark'])('keeps the same drawer and backdrop while opening the real editor, going back, and applying (%s)',async mode=>{
 const menuItems=[{id:'bulk',label:'Edit records',appearance:'drawer',requiresSelection:true,
  menuItems:[
   {id:'editLabel',label:'Record label',on:[{event:'onClick',handler:'example.openField'}]},
   {id:'other',label:'Other field',on:[{event:'onClick',handler:'example.openField'}]},
   {id:'locked',label:'Locked field',disabled:true},
   {id:'secret',label:'Secret field',on:[{event:'onVisible',handler:'example.hidden'}]},
  ]}];
 const f=await fixture('sample-brand',mode,{menuItems,commonDefinition:true,withFieldDrawer:true,compactActions:mode==='dark'});
 const waitOverlay=async()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
 const drawer=()=>document.querySelector('.bp6-drawer.forge-list-page-drawer');
 try{
  await f.select([{id:1,writable:true}]);
  await f.click(f.button('Actions'));
  const branch=f.item('Edit records');
  expect(branch.getAttribute('aria-haspopup')).toBe('dialog');
  expect(branch.querySelector('.bp6-submenu-icon')).toBeNull();
  await f.click(branch);
  await waitOverlay();
  const frame=drawer();
  const backdrop=frame.previousElementSibling;
  expect(frame.getAttribute('role')).toBe('dialog');
  expect(backdrop.classList.contains('bp6-overlay-backdrop')).toBe(true);
  const expectSameFrame=()=>{expect(drawer()).toBe(frame);expect(frame.previousElementSibling).toBe(backdrop);};
  expect(frame.textContent).toContain('Available Fields');
  const search=()=>frame.querySelector('input[aria-label="Search fields"]');
  const searchFor=value=>f.settle(()=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search(),value);
   search().dispatchEvent(new Event('input',{bubbles:true}));
  });
  const list=frame.querySelector('[aria-label="Available fields"]');
  expect(search().closest('.forge-drawer-search').nextElementSibling).toBe(list.closest('.forge-drawer-scroll'));
  expect(f.item('Locked field').getAttribute('aria-disabled')).toBe('true');
  await searchFor('sEcReT');
  expect(list.querySelector('[role="status"]').textContent).toBe('No matching fields.');
  expect(f.item('Secret field')).toBeUndefined();
  await searchFor(' ReCoRd ');
  expect(f.item('Other field')).toBeUndefined();
  expectSameFrame();
  await f.click(f.item('Record label'));
  await waitOverlay();
  expectSameFrame();
  expect(drawer().getAttribute('aria-label')).toBe('Record label');
  const value=drawer().querySelector('input[aria-label="New value"]');
  expect(value.getAttribute('aria-required')).toBe('true');
  expect(value.labels[0].textContent).toBe('New value');
  await f.click(drawer().querySelector('button[aria-label="Back to available fields"]'));
  await waitOverlay();
  expect(drawer().textContent).toContain('Available Fields');
  expectSameFrame();
  expect(f.save).not.toHaveBeenCalled();
  expect(search().value).toBe('');
  expect(f.item('Other field')).toBeTruthy();
  await f.click(f.item('Record label'));
  await waitOverlay();
  await f.click(f.button('Apply'));
  await waitOverlay();
  expectSameFrame();
  expect(f.save).toHaveBeenCalledOnce();
  expect(drawer().textContent).toContain('Available Fields');
 }finally{await f.close();}
});

it.each(['batched','immediate'])('dismisses the field chooser on explicit Cancel without writing or clearing selection (%s)',async mode=>{
 const menuItems=[{id:'bulk',label:'Edit records',appearance:'drawer',requiresSelection:true,
  menuItems:[{id:'editLabel',label:'Record label',on:[{event:'onClick',handler:'example.openField'}]}]}];
 const f=await fixture('sample-brand','dark',{menuItems,commonDefinition:true,withFieldDrawer:'cancelDrawer'});
 const drawer=()=>document.querySelector('.forge-list-page-drawer');
 try{
  await f.select([{id:1,writable:true}]);
  await f.click(f.button('Actions'));
  await f.click(f.item('Edit records'));
  await f.click(f.item('Record label'));
  await vi.waitFor(()=>expect(drawer()?.querySelector('input[aria-label="New value"]')).toBeTruthy());
  if(mode==='immediate'){
   // A discrete browser event can commit the editor's close before the next microtask.
   await act(async()=>flushSync(()=>f.button('Cancel').click()));
  }else await f.click(f.button('Cancel'));
  await vi.waitFor(()=>expect(drawer()).toBeNull());
  expect(f.save).not.toHaveBeenCalled();
  await f.click(f.button('Actions'));
  expect(f.item('Edit records').getAttribute('aria-disabled')).not.toBe('true');
 }finally{await f.close();}
});

it.each(['light','dark'])('opens a chooser before preparing a guarded collection operation (%s)',async mode=>{
 const f=await fixture('sample-brand',mode,{commonDefinition:true,withFieldDrawer:true,preparedEdit:true});
 const first={id:1,writable:true}, protectedRow={id:2,writable:false};
 const frame=()=>document.querySelector('[role="dialog"].forge-list-page-drawer');
 try{
  await f.click(f.button('Actions'));
  expect(f.item('Bulk Edit').getAttribute('aria-haspopup')).toBe('dialog');
  expect(f.item('Bulk Edit').getAttribute('aria-disabled')).toBe('true');
  await f.select([first,protectedRow]);
  expect(f.item('Bulk Edit').getAttribute('aria-disabled')).toBe('true');
  await f.select([first]);
  await f.click(f.item('Bulk Edit'));
  const drawer=frame();
  expect(drawer.querySelector('input[aria-label="Search fields"]')).toBeTruthy();
  expect(f.reads).toHaveLength(0);
  expect(f.prepare).not.toHaveBeenCalled();
  expect(drawer.querySelector('input[aria-label="New value"]')).toBeNull();
  await f.select([protectedRow]);
  expect(f.item('Record settings').getAttribute('aria-disabled')).toBe('true');
  await f.click(f.item('Record settings'));
  expect(f.reads).toHaveLength(0);
  await f.select([first]);
  await f.click(f.item('Record settings'));
  await vi.waitFor(()=>expect(drawer.getAttribute('aria-label')).toBe('Record settings'));
  expect(frame()).toBe(drawer);
  expect(f.reads).toHaveLength(1);
  expect(f.prepare).toHaveBeenCalledOnce();
  expect(drawer.querySelector('input[aria-label="New value"]').value).toBe('First');
  await f.click(drawer.querySelector('button[aria-label="Back to available fields"]'));
  expect(frame()).toBe(drawer);
  expect(f.item('Record settings')).toBeTruthy();
  expect(f.reads).toHaveLength(1);
 }finally{await f.close();}
});

it.each(['Close','Escape'])('discards prepared editor results after %s dismisses the field chooser',async dismissal=>{
 const record={id:1,name:'First',writable:true};
 let finishRead;
 const readPrepared=()=>new Promise(resolve=>{finishRead=resolve;});
 const f=await fixture('sample-brand','dark',{commonDefinition:true,withFieldDrawer:true,preparedEdit:true,readPrepared});
 const frame=()=>document.querySelector('[role="dialog"].forge-list-page-drawer');
 try{
  await f.select([record]);
  await f.click(f.button('Actions'));
  await f.click(f.item('Bulk Edit'));
  await f.click(f.item('Record settings'));
  expect(f.reads).toHaveLength(1);
  expect(frame().textContent).toContain('Opening field editor');
  if(dismissal==='Close') await f.click(frame().querySelector('[aria-label="Close"]'));
  else await f.settle(()=>frame().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true})));
  await vi.waitFor(()=>expect(frame()).toBeNull());
  await f.settle(()=>finishRead({data:[record]}));
  expect(f.prepare).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
 }finally{await f.close();}
});

it('uses the same drawer feedback for an authored Apply failure and keeps the draft',async()=>{
 const menuItems=[{id:'bulk',label:'Edit records',appearance:'drawer',requiresSelection:true,
  menuItems:[{id:'editLabel',label:'Record label',on:[{event:'onClick',handler:'example.openField'}]}]}];
 const f=await fixture('sample-brand','dark',{menuItems,commonDefinition:true,withFieldDrawer:true});
 const drawer=()=>document.querySelector('.forge-list-page-drawer');
 try{
  await f.select([{id:1,writable:true}]);
  await f.click(f.button('Actions'));
  await f.click(f.item('Edit records'));
  await f.click(f.item('Record label'));
  const frame=drawer();
  const draft=getWindowContext(f.context.identity.windowId).Context('draft');
  await f.settle(()=>draft.handlers.dataSource.setEditedFormData({values:{value:'Updated'}}));
  f.save.mockResolvedValueOnce({status:'failed',error:new Error('The sample write failed.')});
  const apply=()=>[...frame.querySelectorAll('button')].find(button=>button.textContent==='Apply');
  await f.click(apply());
  await vi.waitFor(()=>expect(frame.querySelector('.forge-list-page-drawer__feedback [role="alert"]')?.textContent).toContain('The sample write failed.'));
  expect(drawer()).toBe(frame);
  expect(frame.getAttribute('aria-label')).toBe('Record label');
  expect(draft.handlers.dataSource.getFormData().value).toBe('Updated');
  expect(f.save).toHaveBeenCalledOnce();
  await f.click(apply());
  await vi.waitFor(()=>expect(frame.textContent).toContain('Available Fields'));
  expect(drawer()).toBe(frame);
  expect(f.save).toHaveBeenCalledTimes(2);
 }finally{await f.close();}
});

it('keeps failed edits in the drawer and returns after a confirmed retry',async()=>{
 const menuItems=[{id:'bulk',label:'Edit records',appearance:'drawer',requiresSelection:true,
  menuItems:[{id:'editLabel',label:'Record label',on:[{event:'onClick',handler:'example.openField'}]}]}];
 const f=await fixture('sample-brand','dark',{menuItems,commonDefinition:true,withFieldDrawer:'draft',failFirstWrite:true});
 const drawer=()=>document.querySelector('.forge-list-page-drawer');
 try{
  await f.select([{id:1,writable:true}]);
  await f.click(f.button('Actions'));
  await f.click(f.item('Edit records'));
  await f.click(f.item('Record label'));
  const frame=drawer();
  expect(frame.querySelector('.forge-draft-form--editor')).toBeTruthy();
  const footer=frame.querySelector('.forge-drawer-actions');
  expect([...footer.querySelectorAll('button')].map(button=>button.textContent.trim())).toEqual(['Cancel','Apply']);
  const apply=[...footer.querySelectorAll('button')].find(button=>button.textContent.trim()==='Apply');
  expect(apply.disabled).toBe(true);
  const draft=getWindowContext(f.context.identity.windowId).Context('draft');
  await f.settle(()=>draft.handlers.dataSource.setEditedFormData({values:{value:'Updated'}}));
  expect(apply.disabled).toBe(false);
  await f.click(apply);
  await vi.waitFor(()=>expect(frame.querySelector('.forge-list-page-drawer__feedback [role="alert"]')?.textContent).toContain('The sample update failed.'));
  expect(drawer()).toBe(frame);
  expect(frame.getAttribute('aria-label')).toBe('Record label');
  expect(draft.handlers.dataSource.getFormData().value).toBe('Updated');
  expect(frame.querySelector('.forge-mutation-command__status').textContent).toBe('');
  await f.click(apply);
  await vi.waitFor(()=>expect(frame.textContent).toContain('Changes Applied Successfully'));
  expect(drawer()).toBe(frame);
  expect(frame.textContent).toContain('Available Fields');
  expect(f.writes).toHaveLength(2);
 }finally{await f.close();}
});

it.each(['light','dark'])('groups the original guarded operations only in DS2 (%s)',async mode=>{
 const f=await fixture('design-system-2',mode);
 try{
  expect(f.button('New record').classList.contains('bp6-intent-primary')).toBe(true);
  expect(f.button('New record').classList.contains('forge-toolbar-action')).toBe(true);
  expect(f.button('Actions').classList.contains('forge-toolbar-action')).toBe(true);
  expect(f.button('Actions').classList.contains('forge-dropdown-trigger')).toBe(true);
  expect(f.button('Actions').disabled).toBe(false);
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

it('keeps folded operation and selection guards disabled on an otherwise writable row',async()=>{
 const f=await fixture('design-system-2','light',{viewer:true,withExport:true});
 try{
  await f.select([{id:1,name:'First',writable:true}]);
  await f.click(f.button('Actions'));
  for(const label of ['Upload entries','Archive']){
   const item=f.item(label);
   expect(item?.getAttribute('aria-disabled'),label).toBe('true');
   await f.click(item);
  }
  expect(f.dialog).not.toHaveBeenCalled();
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.writes).toEqual([]);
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
  expect(f.item('Archive')).toBeUndefined();expect(f.button('New record')).toBeUndefined();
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
 try{expect(f.button('Actions').disabled).toBe(false);expect(f.host.querySelector('.forge-toolbar-table-export')).toBeNull();await f.click(f.button('Actions'));expect(f.item('Export')).toBeUndefined();}finally{await f.close();}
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
  expect(f.button('Actions')).toBeTruthy();expect(f.button('Actions').disabled).toBe(false);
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


it.each(['design-system-2','sample-brand'].flatMap(theme=>['light','dark'].flatMap(mode=>[false,true].map(leadingSelect=>[theme,mode,leadingSelect]))))('orders native primary, authored controls and Actions (%s/%s, leading select %s)',async(theme,mode,leadingSelect)=>{
 const f=await fixture(theme,mode,{withExport:true,commonDefinition:true,authoredSecondary:true,leadingSelect});
 try{
  const labels=()=>[...f.host.querySelectorAll('.forge-list-page__actions .toolbar-left button')].map(button=>button.textContent.trim());
  const leading=leadingSelect?['Select an account']:[];
  expect(labels()).toEqual([...leading,'New record','New grouped record','Actions']);
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,createPending:true};});
  expect(f.button('New record').disabled).toBe(true);
  await f.click(f.button('New record'));expect(f.create).not.toHaveBeenCalled();
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,canCreate:false,createPending:false};});
  expect(labels()).toEqual([...leading,'New grouped record','Actions']);
  await f.settle(()=>{f.context.signals.windowForm.value={...f.context.signals.windowForm.value,canCreate:true};});
  expect(labels()).toEqual([...leading,'New record','New grouped record','Actions']);
  expect(f.button('New grouped record').disabled).toBe(true);
  await f.click(f.button('New record'));expect(f.create).toHaveBeenCalledTimes(1);
  await f.click(f.button('Actions'));expect(document.querySelector('.forge-toolbar-export-submenu')).toBeTruthy();
  expect(f.item('Archive').getAttribute('aria-disabled')).toBe('true');
 }finally{await f.close();}
});
