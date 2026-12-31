// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {Context} from '../../../core/context/Context.jsx';
import {SettingProvider} from '../../../core/context/Setting.jsx';
import {ForgeThemeProvider,ForgeThemeBoundary} from '../../ThemeBoundary.jsx';
import Toolbar from './Toolbar.jsx';
import '../../../packs/blueprint/index.jsx';

let root,host,owner,sequence=0;
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
globalThis.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
afterEach(async()=>{if(root)await act(async()=>root.unmount());owner?.dispose();host?.remove();root=host=owner=null;vi.restoreAllMocks();});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const action=label=>[...document.querySelectorAll('button,.bp6-menu-item')].find(e=>e.textContent===label);
async function mount(mode='light',theme='design-system-2',items,leftContent,toolbarClass='forge-list-page__actions',fixture={}){
 const archive=vi.fn(),period=vi.fn();
 owner=Context(`toolbar-export-${++sequence}`,{dataSource:{rows:{autoFetch:false,selectionMode:'multi',uniqueKey:[{field:'id'}],...fixture.dataSource},...fixture.sources},actions:{import:()=>({example:{archive,period,hidden:()=>false}})}},'rows');owner.init();
 const context=owner.Context('rows'),rows=[{id:1,name:'One'},{id:2,name:'Two'}];context.handlers.dataSource.setCollection(rows);context.signals.control.value={loaded:true,inactive:false};
 const toolbarItems=items||[{id:'actions',type:'menu',label:'Actions',hideLabel:false,enableWhenSelection:true,menuItems:[{id:'archive',label:'Archive',on:[{event:'onClick',handler:'example.archive'}]}]},{id:'export',type:'tableExport',label:'Export',properties:{formats:['csv','xlsx'],filename:'records',scope:'page'}}];
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 await act(async()=>root.render(<SettingProvider endpoints={{}} connectorConfig={{}} services={{}}><ForgeThemeProvider themeId={theme} componentSystem={theme==='sample-brand'?'shared':undefined} mode={mode}><ForgeThemeBoundary><Toolbar context={context} className={toolbarClass} toolbarItems={toolbarItems} leftContent={leftContent} exportRows={rows} exportPageRows={rows.slice(0,1)} exportColumns={fixture.columns || [{id:'id',name:'Record ID'},{id:'name',name:'Name'}]}/></ForgeThemeBoundary></ForgeThemeProvider></SettingProvider>));
 return {context,rows,archive,period};
}
async function openExport(){
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 const submenu=document.querySelector('.forge-toolbar-export-submenu');expect(submenu).not.toBeNull();
 await act(async()=>{submenu.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await pause(220);});
 expect(action('CSV')).toBeTruthy();expect(action('XLSX')).toBeTruthy();
}
it.each([['light','design-system-2'],['dark','design-system-2'],['dark','sample-brand']])(
 'reuses the live select and describes gated actions in %s under %s',async (mode,theme)=>{
  const {context,archive}=await mount(mode,theme,[
   {id:'owner',label:'Owner',type:'select',align:'left',scope:'windowForm',dataField:'owner',
    optionsDataSourceRef:'owners',optionValueField:'id',optionLabelField:'name',properties:{filterable:true,inputProps:{'aria-label':'Search owners'}}},
   {id:'create',label:'Create',type:'menu',align:'left',disabledWhen:{source:'windowForm',field:'owner',empty:true},
    menuItems:[{id:'draft',label:'Draft item',properties:{description:'Start with an editable draft.'},on:[{event:'onClick',handler:'example.archive'}]}]},
  ],undefined,'forge-list-page__actions',{sources:{owners:{autoFetch:false,selectionMode:'single',uniqueKey:[{field:'id'}]}}});
  await act(async()=>owner.Context('owners').handlers.dataSource.setCollection([{id:1,name:'Alpha owner'}]));
  const create=host.querySelector('button[aria-label=Create]');
  const select=host.querySelector('button[aria-label=Owner]');
  expect(create.disabled).toBe(true);
  expect(select.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await act(async()=>select.click());
  expect(document.querySelector('[aria-label="Search owners"]')).not.toBeNull();
  await act(async()=>action('Alpha owner').click());
  expect(String(context.signals.windowForm.peek().owner)).toBe('1');
  expect(create.disabled).toBe(false);
  await act(async()=>create.click());
  const option=document.querySelector('[role="menuitem"][aria-label="Draft item"]');
  const description=document.getElementById(option.getAttribute('aria-describedby'));
  expect(option.contains(description)).toBe(true);
  expect(description.textContent).toBe('Start with an editable draft.');
  await act(async()=>option.click());
  expect(archive).toHaveBeenCalledOnce();
 });
it('keeps a scoped live select disabled while its toolbar owner is inactive',async()=>{
 const {context}=await mount('light','design-system-2',[
  {id:'owner',label:'Owner',type:'select',align:'left',dataSourceRef:'field',
   optionsDataSourceRef:'owners',properties:{filterable:true}},
 ],undefined,'forge-list-page__actions',{sources:{field:{autoFetch:false},owners:{autoFetch:false}}});
 const button=host.querySelector('button[aria-label=Owner]');
 await act(async()=>{
  owner.Context('field').signals.control.value={loaded:true,inactive:false};
  context.signals.control.value={loaded:true,inactive:true};
 });
 expect(button.disabled).toBe(true);
 await act(async()=>button.click());
 expect(document.querySelector('[role=searchbox]')).toBeNull();
 await act(async()=>{context.signals.control.value={loaded:true,inactive:false};});
 expect(button.disabled).toBe(false);
});
it('reactively binds trusted menu actions to loaded window rows without fetching', async () => {
 const {context,archive} = await mount('light','baseline',[{id:'add',type:'menu',label:'Add',
  menuItems:[{id:'group',label:'Group',
   menuItems:[{id:'all',label:'All',menuPriority:-2},{id:'fixed',label:'Alpha 10'}],
   menuItemsFrom:{field:'choices.rows',on:[{event:'onClick',handler:'example.archive',args:['scope']}]}}]}]);
 const fetch = vi.spyOn(context.handlers.dataSource,'fetchCollection');
 await act(async()=>host.querySelector('button[aria-label=Add]').click());
 await act(async()=>document.querySelector('[role="menuitem"][aria-label="Group"] .bp6-menu-item').click());
 await act(async()=>{context.signals.windowForm.value = {choices:{rows:[
  {id:'native',label:'Zebra',priority:-1,tooltip:'Named option',icon:'people'},
  {id:'fixed',label:'Duplicate'}, {id:'missingLabel'}, {id:'dynamic',label:'alpha 2',value:'accepted-owner',
   on:[{event:'onClick',handler:'example.hidden'}]},
 ]}};});
 const menu = document.querySelector('[aria-label="Group menu"]');
 expect([...menu.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent)).toEqual(['All','Zebra','alpha 2','Alpha 10']);
 expect(action('Zebra').getAttribute('title')).toBe('Named option');
 await act(async()=>action('alpha 2').click());
 expect(archive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
  execution:expect.objectContaining({args:['scope','dynamic','accepted-owner']}),
 }));
 expect(fetch).not.toHaveBeenCalled();
});
it.each(['light','dark'])('keeps Actions available, gates Archive by native selection and exports after menu dismissal (%s)',async mode=>{
 const {context,rows,archive}=await mount(mode);
 expect(host.querySelector('button[aria-label=Actions]').disabled).toBe(false);
 expect(host.querySelector('.forge-toolbar-table-export')).toBeNull();
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 expect(action('Archive').getAttribute('aria-disabled')).toBe('true');
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 await act(async()=>context.handlers.dataSource.toggleSelection({row:rows[0],rowIndex:0}));
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 expect(action('Archive').getAttribute('aria-disabled')).not.toBe('true');
 expect(archive).not.toHaveBeenCalled();
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 const payloads=[],downloads=[];
 const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
 URL.createObjectURL=vi.fn(blob=>{payloads.push(blob);return 'blob:local-export';});URL.revokeObjectURL=vi.fn();
 vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(){downloads.push(this.download);});
 try{for(const format of ['CSV','XLSX']){await openExport();await act(async()=>{action(format).dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));await pause(340);});expect(host.querySelector('[aria-haspopup]')?.getAttribute('aria-expanded')).toBe('false');}
 expect(downloads).toEqual(['records.csv','records.xlsx']);expect(payloads).toHaveLength(2);
 const csv=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsText(payloads[0]);});
 expect(csv).toContain('Record ID');expect(csv).toContain('One');expect(csv).not.toContain('Two');
 }finally{URL.createObjectURL=create;URL.revokeObjectURL=revoke;}
});
it('keeps separate export and visible, disabled row actions in Baseline',async()=>{
 await mount('light','baseline');
 const trigger=host.querySelector('button[aria-label=Actions]');
 expect(trigger.disabled).toBe(false);expect(host.querySelector('.forge-toolbar-table-export button').disabled).toBe(false);
 await act(async()=>trigger.click());
 expect(action('Archive').getAttribute('aria-disabled')).toBe('true');
});

it.each(['complete', 'missing', 'denied', 'scope changed'])('reads all checked IDs before writing the file (%s)', async result => {
 const exportItem = {id:'export', type:'tableExport', label:'Export', properties:{
  preferSelection:true, formats:['csv'], filename:'records', scope:'page',
  selectionRead:{dataSourceRef:'rows', idsParameter:'ids', identityField:'id', scopeFields:{parentId:'parentId'},
   parameters:[{name:'parentId', in:'windowForm', location:'parentId'}]},
 }};
 const {context,rows} = await mount('light','design-system-2',[exportItem]);
 await act(async () => {
  context.signals.windowForm.value = {parentId: 7};
  context.signals.selection.value = {selection:[{id:3,name:'Old name'},rows[0]]};
 });
 const loaded = [{id:1,parentId:7,name:'One'},{id:3,parentId:7,name:'Refreshed'}];
 const reader = vi.spyOn(context.handlers.dataSource,'fetchRecords').mockImplementation(async () => {
  if (result === 'denied') throw Object.assign(new Error('Denied'), {status:403});
  if (result === 'scope changed') context.signals.windowForm.value = {parentId: 8};
  return {data: result === 'missing' ? loaded.slice(0,1) : loaded};
 });
 const [create,revoke] = [URL.createObjectURL,URL.revokeObjectURL];
 const payloads = [];
 URL.createObjectURL = vi.fn(blob => {payloads.push(blob);return 'blob:checked-export';});
 URL.revokeObjectURL = vi.fn();
 vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => {});
 try {
  await act(async () => host.querySelector('button[aria-label=Export]').click());
  await act(async () => {
   action('CSV').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
   await pause(340);
  });
  expect(reader, host.querySelector('.forge-toolbar-export-error')?.textContent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
   parameters:{parentId:7,ids:[3,1]},cache:{bypassCache:true},
  }));
  if (result === 'complete') {
   expect(payloads).toHaveLength(1);
   const content = await new Promise((resolve,reject) => {
    const file = new FileReader();
    file.onload = () => resolve(file.result);
    file.onerror = reject;
    file.readAsText(payloads[0]);
   });
   expect(content).toBe('"Record ID","Name"\n"3","Refreshed"\n"1","One"');
  } else {
   expect(payloads).toHaveLength(0);
   expect(host.querySelector('.forge-toolbar-export-error')).not.toBeNull();
  }
 } finally {
  URL.createObjectURL = create;
  URL.revokeObjectURL = revoke;
 }
});

it.each(['filtered', 'checked', 'incomplete', 'over limit', 'filters changed'])(
 'exports through the declared datasource and projection (%s)', async result => {
  const parameters = [{name:'term', in:'windowForm', location:'term'}];
  const item = {id:'export', type:'tableExport', label:'Export', properties:{
   preferSelection:true, formats:['csv'], filename:'records', scope:'page', maxRows:3, maxCells:12,
   selectionRead:{dataSourceRef:'rows', idsParameter:'ids', identityField:'id', parameters},
   filteredRead:{dataSourceRef:'rows', parameters},
  }};
  const {context, rows}=await mount('light','design-system-2',[item],undefined,undefined,{
   dataSource:{
    paging:{enabled:true, mode:'offset', parameters:{page:'offset',size:'limit'},dataInfoSelectors:{totalCount:'rowCount'}},
    selectors:{data:'data',dataInfo:'meta'},
   },
   columns:[{id:'id',name:'ID'},{id:'amount',name:'Amount',exportColumns:[
    {id:'lower',name:'Lower amount'},{id:'upper',name:'Upper amount'},
   ]}],
  });
  await act(async()=>{
   context.signals.windowForm.value={term:'active'};
   if(result==='checked') context.signals.selection.value={selection:[rows[0]]};
  });
  const data=[{id:1,lower:1,upper:3},{id:2,lower:2,upper:5},{id:3,lower:4,upper:null}];
  const reader=vi.spyOn(context.handlers.dataSource,'fetchRecords').mockImplementation(async()=>{
   if(result==='filters changed') context.signals.windowForm.value={term:'other'};
   return {data:result==='checked'?data.slice(0,1):result==='incomplete'?data.slice(0,2):data,
    meta:{rowCount:result==='over limit'?4:3}};
  });
  const [create,revoke]=[URL.createObjectURL,URL.revokeObjectURL];
  const payloads=[];
  URL.createObjectURL=vi.fn(blob=>{payloads.push(blob);return 'blob:filtered-export';});
  URL.revokeObjectURL=vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  try {
   await act(async()=>host.querySelector('button[aria-label=Export]').click());
   await act(async()=>action('CSV').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));
   await vi.waitFor(()=>expect(host.querySelector('.forge-toolbar-table-export')?.getAttribute('aria-busy')).toBeNull());
   expect(reader, host.querySelector('.forge-toolbar-export-error')?.textContent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    parameters:result==='checked'?{term:'active',ids:[1]}:{term:'active',offset:0,limit:4},
    cache:{bypassCache:true},
   }));
   if (['filtered','checked'].includes(result)){
    expect(payloads).toHaveLength(1);
    const csv=await new Promise((resolve,reject)=>{
     const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(payloads[0]);
    });
    expect(csv).toBe('"ID","Lower amount","Upper amount"\n"1","1","3"'
     +(result==='filtered'?'\n"2","2","5"\n"3","4",""':''));
   } else {
    expect(payloads).toHaveLength(0);
    expect(host.querySelector('.forge-toolbar-export-error')?.textContent).toMatch(
     result==='incomplete'?/complete filtered result/:result==='over limit'?/row limit/:/Filters or access changed/,
    );
   }
  } finally {
   URL.createObjectURL=create;URL.revokeObjectURL=revoke;
  }
 });
it.each(['design-system-2','sample-brand','baseline'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('uses the shared dropdown trigger for an ungrouped list-page menu only in the shared component system (%s/%s)',async (theme,mode)=>{
 const {archive}=await mount(mode,theme,[{id:'recordTools',type:'menu',label:'Record tools',menuItems:[
  {id:'available',label:'Archive',on:[{event:'onClick',handler:'example.archive'}]},
  {id:'unavailable',label:'Unavailable',disabled:true},
 ]}]);
 const trigger=host.querySelector('button[aria-label="Record tools"]');
 expect(trigger.classList.contains('forge-dropdown-trigger')).toBe(theme!=='baseline');
 await act(async()=>trigger.click());
 expect(action('Unavailable').getAttribute('aria-disabled')).toBe('true');
 await act(async()=>action('Archive').click());
 expect(archive).toHaveBeenCalledOnce();
 expect(trigger.getAttribute('aria-expanded')).toBe('false');
});
it.each(['light','dark'])('applies the Actions defaults to newly authored options outside the list page (%s)',async mode=>{
 const {context,rows,archive}=await mount(mode,'sample-brand',[{id:'sectionActions',type:'menu',label:'Actions',menuItems:[
  {id:'reviewRecord',label:'Review record',icon:'edit',enableWhenSelection:true,on:[{event:'onClick',handler:'example.archive'}]},
  {id:'retryCheck',label:'Retry check',icon:'refresh',disabledWhen:{source:'windowForm',field:'checking',equals:true}},
  {id:'openGuide',label:'Open guide',icon:'document'},
  {id:'publishDraft',label:'Publish draft',icon:'upload',readOnly:true},
  {id:'restricted',label:'Restricted',icon:'edit',on:[{event:'onVisible',handler:'example.hidden'}]},
 ]}],undefined,'');
 const trigger=host.querySelector('button[aria-label=Actions]');
 const actionState=label=>action(label).getAttribute('aria-disabled')==='true';
 await act(async()=>{context.signals.windowForm.value={checking:true};});
 expect(trigger.classList.contains('forge-dropdown-trigger')).toBe(true);
 await act(async()=>trigger.click());
 expect(actionState('Review record')).toBe(true);
 expect(actionState('Retry check')).toBe(true);
 expect(actionState('Open guide')).toBe(false);
 expect(actionState('Publish draft')).toBe(true);
 for (const label of ['Review record','Retry check','Open guide','Publish draft']) {
  expect(action(label).querySelector('.bp6-menu-item-icon')).toBeNull();
 }
 expect(action('Restricted')).toBeUndefined();
 await act(async()=>context.handlers.dataSource.toggleSelection({row:rows[0],rowIndex:0}));
 expect(actionState('Review record')).toBe(false);
 expect(actionState('Retry check')).toBe(true);
 await act(async()=>{context.signals.windowForm.value={checking:false};});
 expect(actionState('Retry check')).toBe(false);
 expect(actionState('Publish draft')).toBe(true);
 await act(async()=>context.handlers.dataSource.resetSelection());
 expect(actionState('Review record')).toBe(true);
 await act(async()=>action('Review record').click());
 expect(archive).not.toHaveBeenCalled();
 await act(async()=>context.handlers.dataSource.toggleSelection({row:rows[0],rowIndex:0}));
 await act(async()=>action('Review record').click());
 expect(archive).toHaveBeenCalledTimes(1);
});
it('preserves text menu triggers outside the list-page action bar',async()=>{
 await mount('light','design-system-2',[{id:'recordTools',type:'menu',label:'Record tools',menuItems:[{id:'details',label:'Details'}]}],undefined,'');
 expect(host.querySelector('button[aria-label="Record tools"]').classList.contains('forge-dropdown-trigger')).toBe(false);
});
it.each(['light','dark'])('commits the heading period and invokes its original producer action once (%s)',async mode=>{
 const {context,period}=await mount(mode,'design-system-2',[{id:'period',type:'dateRangePreset',label:'Date range',dataField:'periodView',value:'month',properties:{customApplyEnabled:true},options:[{value:'month',label:'Month'},{value:'today',label:'Today'}],on:[{event:'onChange',handler:'example.period'}]}]);
 await act(async()=>host.querySelector('button').click());await act(async()=>action('Today').click());
 expect(context.signals.windowForm.peek().periodView).toBe('today');expect(period).toHaveBeenCalledTimes(1);expect(context.signals.windowForm.peek().customDateStart).toBe(context.signals.windowForm.peek().customDateEnd);
});

it('keeps a producer-hidden export out of the combined Actions menu',async()=>{
 await mount('light','design-system-2',[{id:'actions',type:'menu',label:'Actions',enableWhenSelection:true,menuItems:[]},{id:'export',type:'tableExport',label:'Export',on:[{event:'onVisible',handler:'example.hidden'}]}]);
 expect(host.querySelector('button[aria-label=Actions]').disabled).toBe(true);
 expect(host.querySelector('.forge-toolbar-table-export')).toBeNull();
});

it('keeps producer priorities when dynamic Actions share the menu with Export',async()=>{
 const {context}=await mount('light','design-system-2',[
  {id:'actions',type:'menu',label:'Actions',menuItems:[{id:'beta',label:'Beta'}],
   menuItemsFrom:{field:'choices',on:[{event:'onClick',handler:'example.archive'}]}},
  {id:'export',type:'tableExport',label:'Export',properties:{formats:['csv'],scope:'page'}},
 ]);
 await act(async()=>{context.signals.windowForm.value={choices:[
  {id:'zebra',label:'Zebra',priority:-1},{id:'alpha',label:'Alpha'},
 ]};});
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 const menu=document.querySelector('[aria-label="Actions menu"]');
 expect([...menu.querySelectorAll('[role="menuitem"] .bp6-fill')].map(label=>label.textContent.trim()))
  .toEqual(['Zebra','Alpha','Beta','Export']);
});

// Independent metadata composition probe: keep the producer's existing menu ID.
it.each(['light','dark'])('adopts an existing named Actions owner without replacing its guarded options (%s)',async mode=>{
 await mount(mode,'design-system-2',[{id:'recordActions',type:'menu',className:'forge-list-page-actions-menu',label:'Actions',enableWhenSelection:true,menuItems:[
  {id:'rename',label:'Rename'}, {id:'archiveUnavailable',label:'Archive unavailable',disabled:true},
 ]},{id:'recordExport',type:'tableExport',label:'Export',properties:{formats:['csv','xlsx'],scope:'page'}}]);
 expect(host.querySelector('button[aria-label=Actions]').disabled).toBe(false);expect(host.querySelector('.forge-toolbar-table-export')).toBeNull();
 await act(async()=>host.querySelector('button[aria-label=Actions]').click());
 const menu=document.querySelector('[aria-label="Actions menu"]');
 expect([...menu.querySelectorAll('[role="menuitem"] .bp6-fill')].map(label=>label.textContent.trim()))
  .toEqual(['Archive unavailable','Export','Rename']);
 expect(action('Archive unavailable').getAttribute('aria-disabled')).toBe('true');
 const submenu=document.querySelector('.forge-toolbar-export-submenu');expect(submenu).toBeTruthy();await act(async()=>{submenu.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await pause(220);});expect(action('CSV')).toBeTruthy();expect(action('XLSX')).toBeTruthy();
});

// Independently authored records exercise Blueprint's actual hover lifecycle.
it.each(['light','dark'])('keeps Export open while crossing the anchored panel gap (%s)',async mode=>{
 await mount(mode);await openExport();
 const option=document.querySelector('.forge-toolbar-export-submenu');
 const target=option.closest('.bp6-popover-target');
 const isOpen=()=>target.classList.contains('bp6-popover-open');expect(isOpen()).toBe(true);
 await act(async()=>{option.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body}));await pause(80);});
 expect(isOpen()).toBe(true);
 const csv=action('CSV');
 await act(async()=>{csv.dispatchEvent(new MouseEvent('mouseover',{bubbles:true,relatedTarget:document.body}));await pause(340);});
 expect(isOpen()).toBe(true);
 await act(async()=>{csv.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body}));await pause(340);});
 expect(isOpen()).toBe(false);
});


it.each([['design-system-2','light'],['design-system-2','dark'],['sample-brand','light'],['sample-brand','dark']])('uses the common dataField for starred controls (%s/%s)',async(theme,mode)=>{
 const {context,period}=await mount(mode,theme,[{id:'viewControl',dataField:'viewMode',type:'select',scope:'windowForm',appearance:'starred-toggle',ariaLabel:'Starred view',value:'all',options:[{value:'all',label:'All records'},{value:'starred',label:'Starred only'}],on:[{event:'onChange',handler:'example.period'}]}]);
 await act(async()=>{context.signals.windowForm.value={viewMode:'starred',retained:'keep'};});
 const button=host.querySelector('button[aria-label="Starred view"]');
 expect(button.getAttribute('aria-pressed')).toBe('true');
 await act(async()=>button.click());
 expect(context.signals.windowForm.peek()).toEqual({viewMode:'all',retained:'keep'});
 expect(button.getAttribute('aria-pressed')).toBe('false');expect(period).toHaveBeenCalledTimes(1);
 await act(async()=>button.click());
 expect(context.signals.windowForm.peek()).toEqual({viewMode:'starred',retained:'keep'});
 expect(button.getAttribute('aria-pressed')).toBe('true');expect(period).toHaveBeenCalledTimes(2);
});

it.each(['light','dark'])('uses the common dataField for an ordinary legacy select (%s)',async mode=>{
 const {context,period}=await mount(mode,'baseline',[{id:'viewControl',dataField:'viewMode',type:'select',scope:'windowForm',label:'View',value:'all',options:[{value:'all',label:'All records'},{value:'starred',label:'Starred only'}],on:[{event:'onChange',handler:'example.period'}]}]);
 await act(async()=>{context.signals.windowForm.value={viewMode:'starred',retained:'keep'};});
 expect(host.querySelector('button').textContent).toContain('Starred only');
 await act(async()=>host.querySelector('button').click());
 await act(async()=>action('All records').click());
 expect(context.signals.windowForm.peek()).toEqual({viewMode:'all',retained:'keep'});expect(period).toHaveBeenCalledTimes(1);
});

it.each(['baseline', 'design-system-2', 'sample-brand'].flatMap(theme => ['light', 'dark'].map(mode => [theme, mode])))('opens authored field actions with the same native menu behavior (%s/%s)', async (theme, mode) => {
 const fieldEvent = field => ({event: 'onClick', handler: 'example.archive', args: [field]});
 const {context, rows, archive} = await mount(mode, theme, [
  {id: 'actions', type: 'menu', label: 'Actions', menuItems: [
   {id: 'edit', label: 'Edit fields', requiresSelection: true, menuItems: [
    {id: 'hiddenField', label: 'Hidden field', on: [{event: 'onVisible', handler: 'example.hidden'}]},
    {id: 'blockedField', label: 'Blocked field', disabled: true, on: [fieldEvent('blocked')]},
    {id: 'color', label: 'Color', on: [fieldEvent('color')]},
    {id: 'title', label: 'Title', on: [fieldEvent('title')]},
   ]},
  ]},
 ]);
 const button = host.querySelector('button[aria-label="Actions"]');
 const branch = () => document.querySelector('[role="menuitem"][aria-label="Edit fields"]');
 const keyDown = (element, key) => element.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
 await act(async () => button.click());
 expect(branch().getAttribute('aria-disabled')).toBe('true');
 await act(async () => { keyDown(branch(), 'ArrowRight'); });
 expect(action('Title')).toBeUndefined();
 await act(async () => branch().querySelector('.bp6-menu-item').click());
 expect(action('Title')).toBeUndefined();
 await act(async () => context.handlers.dataSource.toggleSelection({row: rows[0], rowIndex: 0}));
 expect(branch().getAttribute('aria-disabled')).toBeNull();
 await act(async () => branch().querySelector('.bp6-menu-item').click());
 expect(action('Hidden field')).toBeUndefined();
 expect(action('Blocked field').getAttribute('aria-disabled')).toBe('true');
 expect(archive).not.toHaveBeenCalled();
 await act(async () => action('Title').click());
 expect(archive).toHaveBeenCalledTimes(1);
 expect(archive.mock.calls[0][0].execution.args).toEqual(['title']);
 expect(button.getAttribute('aria-expanded')).toBe('false');

 vi.useFakeTimers();
 try {
  await act(async () => button.click());
  const trigger = branch();
  trigger.focus();
  await act(async () => { keyDown(trigger, 'ArrowRight'); });
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(document.activeElement).toBe(action('Color'));
  await act(async () => { keyDown(document.activeElement, 'Escape'); });
  expect(document.activeElement).toBe(trigger);
  // Reopen before the exit transition unmounts the child.
  await act(async () => { keyDown(trigger, 'ArrowRight'); });
  expect(document.activeElement).toBe(action('Color'));
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  expect(document.activeElement).toBe(action('Color'));
 } finally {
  vi.useRealTimers();
 }
 expect(archive).toHaveBeenCalledTimes(1);
});

it.each(['design-system-2','sample-brand'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('preserves ordinary one-argument prefix callbacks (%s/%s)',async(theme,mode)=>{
 const prefix=vi.fn(()=> <button type="button">Prefix action</button>);
 await mount(mode,theme,[{id:'declared',label:'Declared action',align:'left'}],prefix);
 expect([...host.querySelector('.toolbar-left').querySelectorAll('button')].map(button=>button.textContent.trim())).toEqual(['Prefix action','Declared action']);
 expect(prefix).toHaveBeenCalledTimes(1);
});
