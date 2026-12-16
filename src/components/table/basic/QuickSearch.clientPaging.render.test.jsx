// @vitest-environment jsdom
import React,{act}from'react';
import{createRoot}from'react-dom/client';
import{afterEach,beforeEach,expect,it,vi}from'vitest';
import WindowContent from'../../WindowContent.jsx';
import{SettingProvider}from'../../../core/context/Setting.jsx';
import{getWindowContext}from'../../../core/context/registry.js';
import{removeSignalsForKey}from'../../../core/store/signals.js';
import{signal}from'@preact/signals-react';
import QuickSearch,{updateQuickSearch}from'./QuickSearch.jsx';
import'../../../packs/blueprint/index.jsx';

beforeEach(() => {
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
 vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

it('searches the loaded visible columns and provides all matching rows to an action without a new request', async () => {
 const windowId = 'visible-column-quick-search';
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host);
 const rows = [
  {id: 101, name: 'Red and blue', note: 'ordinary'},
  {id: 202, name: 'Other', note: 'Red before Blue'},
  {id: 303, name: 'Blue', note: 'Red'},
  {id: 404, name: 'Red', note: 'Blue'},
 ];
 const transport = vi.fn(async () => ({data: rows, meta: {cnt: rows.length, pageCnt: 1}}));
 const metadata = {
  dataSource: {rows: {id: 'rows', service: {uri: 'mcp://fixture/rows'}, uniqueKey: [{field: 'id'}],
   selectors: {data: 'data', dataInfo: 'meta'}, filterMode: 'client', paginationMode: 'client', paging: {enabled: true, size: 1}}},
  namespace: 'fixture',
  actions: {code: `({capture: ({context, filteredRows}) => {
   context.handlers.dataSource.setFormField({item: {dataField: 'captured'}, value: filteredRows.map(row => row.id)});
  }})`},
  view: {content: {id: 'items', dataSourceRef: 'rows', fetchData: true, table: {
   selectionEnabled: false,
   columns: [{id: 'name', name: 'Name'}, {id: 'note', name: 'Description'}],
   toolbar: {items: [
    {id: 'search', type: 'quickSearch', appearance: 'field', properties: {
     field: 'Search', label: 'Search rows', searchVisibleColumns: true, alwaysSearchFields: ['id'],
    }},
    {id: 'capture', type: 'button', label: 'Capture rows', properties: {includeFilteredRows: true},
     on: [{event: 'onClick', handler: 'fixture.capture'}]},
   ]},
  }}},
 };
 const settle = async callback => act(async () => { callback(); for (let index = 0; index < 40; index++) await Promise.resolve(); });
 const visibleNames = () => [...host.querySelectorAll('td[data-col="name"]')].map(cell => cell.textContent.trim());
 try {
  await settle(() => root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
   services={{dataConnectorTransport: transport}}><WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/></SettingProvider>));
  await vi.waitFor(async () => {
   await settle(() => {});
   expect(transport).toHaveBeenCalledTimes(1);
  });
  const context = getWindowContext(windowId).Context('rows');
  expect(host.querySelector('input[placeholder="Search rows"]')).not.toBeNull();
  await settle(() => updateQuickSearch(context, 'Search', 'red blue'));
  expect(visibleNames()).toEqual(['Red and blue']);
  await settle(() => [...host.querySelectorAll('button')].find(button => button.textContent.trim() === 'Capture rows').click());
  expect(context.signals.form.peek().captured).toEqual([101, 202]);
  await settle(() => updateQuickSearch(context, 'Search', '202'));
  expect(visibleNames()).toEqual(['Other']);
  const clear = host.querySelector('button[aria-label="Clear search"]');
  expect(clear?.querySelector('.lucide-x')).not.toBeNull();
  await settle(() => clear.click());
  expect(visibleNames()).toEqual(['Red and blue']);
  expect(host.querySelector('button[aria-label="Clear search"]')).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('input[placeholder="Search rows"]'));
  expect(transport).toHaveBeenCalledTimes(1);
 } finally {
  await settle(() => root.unmount());
  host.remove();
  removeSignalsForKey(windowId);
 }
});

it.each(['server','client'])('search and clear with %s filtering and client pagination retain the fetch decision',async filterMode=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const windowId='search-client-pages-'+filterMode,host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const rows=Array.from({length:31},(_,i)=>({id:i+1,name:`Item-${String(i+1).padStart(2,'0')}`}));
 const requests=[];
 const transport=vi.fn(async request=>{requests.push(request.options);const term=request.options?.inputParameters?.Search||request.options?.filter?.Search;return{data:term?rows.filter(row=>row.name.includes(term)):rows,meta:{cnt:term?1:31,pageCnt:1}}});
 const metadata={dataSource:{rows:{id:'rows',service:{uri:'mcp://fixture/rows'},uniqueKey:[{field:'id'}],selectionMode:'none',selectors:{data:'data',dataInfo:'meta'},filterMode,paginationMode:'client',paging:{enabled:true,size:10},filterSet:[{name:'quick',default:true,template:[{id:'Search',field:'name',label:'Item search',operator:filterMode==='server'?'producer':'contains'}]}]}},view:{content:{id:'items',dataSourceRef:'rows',fetchData:true,table:{selectionEnabled:false,toolbar:{items:[]},columns:[{id:'id',name:'ID'},{id:'name',name:'Name'}]}}}};
 const settle=async fn=>act(async()=>{fn?.();for(let i=0;i<40;i++)await Promise.resolve()});
 const ids=()=>[...host.querySelectorAll('td[data-col="id"]')].map(e=>e.textContent.trim()).filter(Boolean);
 try{
 await settle(()=>root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}} services={{dataConnectorTransport:transport}}><WindowContent window={{windowId,windowKey:'fixture'}} selectedMetadata={metadata}/></SettingProvider>));
 const context=getWindowContext(windowId).Context('rows');
 expect(transport).toHaveBeenCalledTimes(1);
 await settle(()=>context.handlers.dataSource.setPage(3));expect(ids()).toEqual(rows.slice(20,30).map(row=>String(row.id)));
 await settle(()=>updateQuickSearch(context,'Search','Item-21'));
 expect(context.handlers.dataSource.getPage()).toBe(1);
 expect(ids(),JSON.stringify(requests)).toEqual(['21']);
 expect(transport).toHaveBeenCalledTimes(filterMode==='server'?2:1);
 await settle(()=>updateQuickSearch(context,'Search',''));
 expect(context.handlers.dataSource.getPage()).toBe(1);
 expect(ids()).toEqual(rows.slice(0,10).map(row=>String(row.id)));
 expect(transport).toHaveBeenCalledTimes(filterMode==='server'?3:1);
 await settle();expect(transport).toHaveBeenCalledTimes(filterMode==='server'?3:1);
 }finally{await settle(()=>root.unmount());host.remove();removeSignalsForKey(windowId)}
});

it('refreshes an active producer search when its displayed fields change', async () => {
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host);
 const input = signal({filter: {Search: '100% North', Status: 'Active'}, page: 3});
 const setFilter = vi.fn(({filter}) => {
  input.value = {...input.peek(), filter, page: 1};
 });
 const context = {signals: {input}, handlers: {dataSource: {setFilter}}};
 const item = {id: 'search', properties: {field: 'Name', label: 'Search records', visibleFields: {
  queryParameter: 'Search', parameter: 'SearchFields', columns: ['name', 'contact', 'city']
 }}};
 const render = columns => act(async () => root.render(<QuickSearch context={context} item={item} columns={columns}/>));
 try {
  await render([{id: 'name'}, {id: 'contact'}, {id: 'city', visible: false}]);
  expect(input.peek()).toEqual({page: 1, filter: {Search: '100% North', Status: 'Active', SearchFields: ['name', 'contact']}});
  await render([{id: 'name'}, {id: 'city'}]);
  expect(input.peek().filter.SearchFields).toEqual(['name', 'city']);
  expect(setFilter).toHaveBeenCalledTimes(2);
  await act(async () => host.querySelector('[aria-label="Close quick search"]').click());
  expect(input.peek().filter).toEqual({Status: 'Active'});
  expect(setFilter).toHaveBeenCalledTimes(3);
 } finally {
  await act(async () => root.unmount());
  host.remove();
 }
});
