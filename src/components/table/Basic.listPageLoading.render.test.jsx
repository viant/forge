// @vitest-environment jsdom
// Independently authored records and transport; exercises native paging/signals.
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from '../WindowContent.jsx';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {removeSignalsForKey} from '../../core/store/signals.js';
import '../../packs/blueprint/index.jsx';

const settle = async fn => act(async () => {fn?.(); for (let i=0;i<60;i++) await Promise.resolve();});
const data = Array.from({length:25}, (_,index)=>({id:index+1,name:`Record ${index+1}`}));

async function fixture(mode='page',theme='design-system-2',options={}) {
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 globalThis.ResizeObserver=class {observe(){} unobserve(){} disconnect(){}};
 const windowId=`list-loading-${mode}-${theme}`,host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const pending=[];
 const transport=vi.fn(request=>new Promise((resolve,reject)=>pending.push({request,resolve,reject})));
 const metadata={dataSource:{rows:{id:'rows',service:{uri:'mcp://fixture/records'},autoFetch:false,selectionMode:'multi',uniqueKey:[{field:'id'}],selectors:{data:'data',dataInfo:'info'},filterMode:'server',paginationMode:'server',paging:{enabled:true,mode,size:10,parameters:{page:mode==='offset'?'Offset':'Page',size:'Limit'},...(mode==='cursor'?{parameters:{page:'Cursor',size:'Limit'},dataInfoSelectors:{nextCursor:'nextCursor',hasMore:'hasMore'}}:{})}}},view:{content:{id:'records',title:'Records',dataSourceRef:'rows',fetchData:false,table:{presentation:'list-page',columns:[{id:'id',name:'ID',width:100},{id:'name',name:'Name',width:260}],toolbar:{items:[{id:'search',type:'quickSearch',appearance:'field',properties:{field:'name',label:'Search records'}}]}}}}};
 const table=metadata.view.content.table;
 if (options.emptyState) {
  table.emptyState=options.emptyState;
  table.columns[1].sortable=true;
 }
 const render=nextTheme=>root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}} services={{dataConnectorTransport:transport,tablePreferences:{get:async()=>null}}}><ForgeThemeProvider themeId={nextTheme} mode={options.mode} componentSystem="shared"><WindowContent window={{windowId,windowKey:'fixture'}} selectedMetadata={metadata}/></ForgeThemeProvider></SettingProvider>);
 await settle(()=>render(theme));
 const context=getWindowContext(windowId).Context('rows');
 const complete=async(records,info={})=>{const task=pending.shift();expect(task).toBeTruthy();await settle(()=>task.resolve({data:records,info}));return task.request;};
 const cleanup=async()=>{await settle(()=>root.unmount());host.remove();removeSignalsForKey(windowId);};
 return {host,context,transport,pending,complete,render,cleanup};
}

it.each([['design-system-2','light',1440],['another-brand','dark',390]])(
 'keeps one native header and the empty action across empty, filtered and populated rows (%s, %s, %i)',
 async(theme,mode,width)=>{
  vi.stubGlobal('innerWidth',width);
  const emptyState={keepHeaders:true,title:'No records yet',filtered:{title:'No matching records',
   action:{id:'reset',label:'Clear filters',on:[{event:'onClick',handler:'dataSource.setFilter'}]}}};
  const f=await fixture('page',theme,{mode,emptyState});
  try {
   const {host,context}=f;
   const header=()=>host.querySelector('thead button[aria-label="Sort by Name"]');
   await settle(()=>context.handlers.dataSource.fetchCollection());
   const scroll=host.querySelector('.basic-table-scroll');
   const sort=header();
   expect(sort).toBeTruthy();
   expect(host.querySelector('.forge-table-empty-state')).toBeNull();
   await f.complete([]);
   expect(header()).toBe(sort);
   expect(host.querySelectorAll('thead')).toHaveLength(1);
   expect(host.querySelector('.basic-table-scroll')).toBe(scroll);
   expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
   const cell=host.querySelector('tbody .table-state-cell');
   expect(cell.colSpan).toBe(host.querySelectorAll('thead th').length);
   expect(cell.querySelector('[role="status"] .forge-table-empty-state')).toBeTruthy();
   expect(host.querySelectorAll('tbody td[data-col]')).toHaveLength(0);
   expect(host.querySelector('[aria-label="Select all rows"]')?.disabled).toBe(true);
   expect(host.textContent).not.toContain('No data.');
   expect(host.textContent).toContain('No records yet');
   await settle(()=>context.handlers.dataSource.setFilter({filter:{name:'absent'}}));
   expect(host.querySelector('.forge-table-empty-state')).toBeNull();
   await f.complete([]);
   expect(header()).toBe(sort);
   expect(host.textContent).toContain('No matching records');
   expect(host.textContent).not.toContain('No records yet');
   const clear=host.querySelector('.forge-table-empty-state button');
   expect(clear.closest('.empty-row')).toBeNull();
   expect(clear.textContent).toContain('Clear filters');
   await settle(()=>clear.click());
   await f.complete(data.slice(0,1));
   expect(header()).toBe(sort);
   expect(host.querySelector('.forge-table-empty-state')).toBeNull();
   expect(host.querySelectorAll('td[data-col="id"]')).toHaveLength(1);
   expect(f.transport).toHaveBeenCalledTimes(3);
  } finally {await f.cleanup();vi.unstubAllGlobals();}
 });

it('replaces the table by default and never treats an error or denial as an empty result',async()=>{
 const original=await fixture('page','baseline',{emptyState:{title:'No records yet'}});
 try {
  await settle(()=>original.context.handlers.dataSource.fetchCollection());
  await original.complete([]);
  expect(original.host.querySelector('thead')).toBeNull();
  expect(original.host.querySelectorAll('.forge-table-empty-state')).toHaveLength(1);
  expect(original.transport).toHaveBeenCalledTimes(1);
 } finally {await original.cleanup();}
 const f=await fixture('page','another-brand',{emptyState:{title:'No records yet',keepHeaders:true}});
 try {
  for (const error of [Error('Unavailable'),Object.assign(Error('Denied'),{code:'datasource_denied',status:403,scope:'dataset'})]) {
   await settle(()=>f.context.handlers.dataSource.fetchCollection());
   await settle(()=>f.pending.shift().reject(error));
   expect(f.host.querySelector('[role="alert"]')).toBeTruthy();
   expect(f.host.querySelector('.forge-table-empty-state')).toBeNull();
   expect(f.host.textContent).not.toContain('No records yet');
  }
  expect(f.transport).toHaveBeenCalledTimes(2);
 } finally {await f.cleanup();}
});

it.each(['page','offset','cursor'])('appends %s pages through the existing datasource and stops at the native last page',async mode=>{
 const f=await fixture(mode);
 try {
  await settle(()=>f.context.handlers.dataSource.fetchCollection());
  expect(f.host.querySelectorAll('.table-skeleton-row').length).toBeGreaterThan(0);
  expect(f.host.querySelector('.table-refresh-indicator')).toBeNull();
  await f.complete(data.slice(0,10),mode==='cursor'?{nextCursor:'second',hasMore:true}:{});
  const scroll=f.host.querySelector('.basic-table-scroll');
  scroll.getAnimations=()=>[];scroll.animate=()=>({id:''});
  for (const thumb of f.host.querySelectorAll('.forge-scroll-area__thumb')) {
   thumb.getAnimations=()=>[];thumb.animate=()=>({id:''});
  }
  Object.defineProperties(scroll,{clientHeight:{configurable:true,value:200},scrollHeight:{configurable:true,get:()=>f.context.signals.collection.peek().length*56+48},clientWidth:{configurable:true,value:800},getClientRects:{configurable:true,value:()=>[{}]}});
  await settle(()=>scroll.dispatchEvent(new Event('scroll')));
  await settle(()=>{scroll.scrollTop=480;scroll.dispatchEvent(new Event('scroll'));});
  await settle(()=>scroll.dispatchEvent(new Event('scroll')));
  expect(f.pending).toHaveLength(1);
  expect(f.context.signals.control.peek().appending).toBe(true);
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(10);
  expect(f.host.querySelectorAll('.table-skeleton-row')).toHaveLength(3);
  const second=await f.complete(data.slice(10,20),mode==='cursor'?{nextCursor:'third',hasMore:true}:{});
  expect(second.options.inputParameters).toMatchObject(mode==='offset'?{Offset:10,Limit:10}:mode==='page'?{Page:2,Limit:10}:{Cursor:'second',Limit:10});
  expect(f.context.signals.collection.peek()).toEqual(data.slice(0,20));
  expect(scroll.scrollTop).toBe(480);
  await settle(()=>{scroll.scrollTop=1100;scroll.dispatchEvent(new Event('scroll'));});
  await f.complete(data.slice(20),mode==='cursor'?{hasMore:false}:{});
  expect(f.context.signals.collection.peek()).toEqual(data);
  expect(f.host.querySelector('.forge-list-page__summary').textContent).toContain('25 Records');
  expect(f.host.querySelector('[aria-label="Next Page"]')).toBeNull();
  await settle(()=>{scroll.scrollTop=1800;scroll.dispatchEvent(new Event('scroll'));});
  expect(f.pending).toHaveLength(0);
  await settle(()=>f.render('another-brand'));
  expect(f.pending).toHaveLength(0);
  expect(f.context.signals.collection.peek()).toEqual(data);
  expect(f.host.querySelector('.forge-list-page')).not.toBeNull();
  expect(f.host.querySelector('[aria-label="Next Page"]')).toBeNull();
 } finally {await f.cleanup();}
});

it('replaces stale rows with skeletons for search and keeps the field mounted across brands',async()=>{
 const f=await fixture();
 try {
  await settle(()=>f.context.handlers.dataSource.fetchCollection());await f.complete(data.slice(0,10));
  const search=f.host.querySelector('input[type="search"]');
  search.focus();
  await settle(()=>f.context.handlers.dataSource.setFilter({filter:{name:'Record 25'}}));
  expect(f.host.querySelector('input[type="search"]')).toBe(search);
  expect(document.activeElement).toBe(search);
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(0);
  expect(f.host.querySelectorAll('.table-skeleton-row').length).toBeGreaterThan(0);
  expect(f.host.querySelector('.table-refresh-indicator')).toBeNull();
  await f.complete(data.slice(24));
  expect(f.host.querySelectorAll('.table-skeleton-row')).toHaveLength(0);
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(1);
  await settle(()=>f.render('another-brand'));
  await settle(()=>f.context.handlers.dataSource.setFilter({filter:{name:'another'}}));
  expect(f.host.querySelector('.table-refresh-indicator')).toBeNull();
  expect(f.host.querySelector('.table-skeleton-row')).not.toBeNull();
  expect(f.host.querySelector('input[type="search"]')).toBe(search);
  await f.complete([]);
 } finally {await f.cleanup();}
});

it('retains rows after a failed append, retries that page and replaces the collection on a new query',async()=>{
 const f=await fixture();
 try {
  await settle(()=>f.context.handlers.dataSource.fetchCollection());await f.complete(data.slice(0,10));
  await settle(()=>f.context.handlers.dataSource.setPage(2,{append:true}));
  await settle(()=>f.pending.shift().reject(Error('Temporary fixture failure')));
  expect(f.context.signals.collection.peek()).toEqual(data.slice(0,10));
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(10);
  const retry=[...f.host.querySelectorAll('button')].find(button=>button.textContent==='Retry loading rows');
  expect(retry).toBeTruthy();
  await settle(()=>retry.click());await f.complete(data.slice(10,20));
  expect(f.context.signals.collection.peek()).toEqual(data.slice(0,20));
  await settle(()=>f.context.handlers.dataSource.setPage(3,{append:true}));
  await settle(()=>f.context.handlers.dataSource.setFilter({filter:{name:'changed'}}));
  await f.complete(data.slice(20));
  expect(f.context.signals.collection.peek()).toEqual(data.slice(0,20));
  expect(f.pending).toHaveLength(1);
  const request=await f.complete([{id:100,name:'Changed query'}]);
  expect(request.options.inputParameters).toMatchObject({Page:1,Limit:10});
  expect(f.context.signals.collection.peek()).toEqual([{id:100,name:'Changed query'}]);
 } finally {await f.cleanup();}
});

it('keeps the admitted total in the summary while additional pages append',async()=>{
 const f=await fixture();
 try {
  await settle(()=>f.context.handlers.dataSource.fetchCollection());
  await f.complete(data.slice(0,10),{totalCount:25,pageCount:3});
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(10);
  expect(f.host.querySelector('.forge-list-page__summary').textContent).toContain('25 Records');
  await settle(()=>f.context.handlers.dataSource.setPage(2,{append:true}));
  expect(f.host.querySelector('.forge-list-page__summary').textContent).toContain('25 Records');
  expect(f.host.querySelectorAll('.table-skeleton-row')).toHaveLength(3);
  await f.complete(data.slice(10,20),{totalCount:25,pageCount:3});
  expect(f.host.querySelectorAll('td[data-col="id"]')).toHaveLength(20);
  expect(f.host.querySelector('.forge-list-page__summary').textContent).toContain('25 Records');
 } finally {await f.cleanup();}
});
