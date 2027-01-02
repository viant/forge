import React, {act} from 'react';
import {JSDOM} from 'jsdom';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import WindowContent, {compileWindowAuthorizationMetadata} from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {registerContainerRenderer} from '../runtime/containerRendererRegistry.js';
import {activeWindows,getCollectionSignal, getMetadataSignal, getFormSignal, getInputSignal, getSelectionSignal, removeSignalsForKey} from '../core/store/signals.js';
import {createDataConnector} from '../hooks/dataconnector.js';
import {registerControlActions} from '../core/ui/controlActions.js';
import {refreshWorkspace} from '../core/ui/workspaceRefresh.js';
import {runUICommand} from '../core/ui/commands.js';
import QuickFilterInputs from './table/basic/QuickFilterInputs.jsx';

let latestRendererContext;
registerContainerRenderer('test.authorized', ({context}) => {
  latestRendererContext=context;
  return <div data-authorized-renderer>{context.identity.windowId}</div>;
});
registerContainerRenderer('test.dataset-denial', ({context}) => (
  <div data-dataset-denial-renderer>
    <QuickFilterInputs context={context}/>
    <div role="alert">{context.signals.control.value.error?.message || ''}</div>
  </div>
));
const windowId = 'mounted-authorized';
const target = {actorRef: 'actor-a', platform: 'web', formFactor: 'desktop'};
const dom = new JSDOM('<!doctype html><html><body></body></html>', {url:'http://localhost/'});
Object.assign(globalThis, {window:dom.window, document:dom.window.document, HTMLElement:dom.window.HTMLElement, Element:dom.window.Element, MutationObserver:dom.window.MutationObserver});
let root, element;
async function flush() { await act(async () => { for (let i=0;i<12;i++) await Promise.resolve(); }); }
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-10T12:00:00Z'));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  element = document.createElement('div'); document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount()); element.remove();
  removeSignalsForKey(windowId); vi.useRealTimers();
});
function mount(services, window = {windowId, windowKey: 'mcp://opaque/window'}, options = {}) {
  return act(async () => root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:"/window"}}}} services={services} targetContext={target}><WindowContent window={window} {...options}/></SettingProvider>));
}
function definition(withRows = false) {
  return {authorization: {scope: 'window'}, authorizationSnapshot: {authorizationVersion:'v1', expiresAt:'2026-10-10T12:00:10Z', principal:{id:'actor-a'}},
    dataSource: withRows ? {rows:{service:{uri:'mcp://opaque/rows'}, selectionMode:'none'}} : {},
    view:{content:{id:'authorized-root',kind:'test.authorized', ...(withRows ? {dataSourceRef:'rows'} : {})}}};
}

it.each([
  ['the resource URI', {resourceRef:{uri:'window://sample/other', revision:1}}],
  ['the resource revision', {resourceRef:{uri:'window://sample/record', revision:2}}],
  ['the provider', {providerIdentity:'other-provider'}],
])('requires fresh admission for a host layout when %s changes', async (_label, change) => {
  const renderLayout = vi.fn(({metadata}) => <div data-host-layout>{metadata.view.content.id}</div>);
  const denied = Object.assign(new Error('denied'), {status:403,scope:'window',code:'resource_denied'});
  const services = {
    dataConnectorTransport: async () => ({data:definition()}),
    applyPermission: vi.fn().mockRejectedValueOnce(denied).mockResolvedValueOnce(definition()),
  };
  await mount(services, undefined, {renderLayout});
  await flush();
  expect(renderLayout).not.toHaveBeenCalled();
  expect(element.textContent).toContain('Access denied');

  const window = {windowId, windowKey:'mcp://opaque/record',
    providerIdentity:'original-provider', resourceRef:{uri:'window://sample/record', revision:1}};
  await mount(services, window, {renderLayout});
  await flush();
  expect(element.querySelector('[data-host-layout]')?.textContent).toBe('authorized-root');

  let rejectRefresh;
  services.applyPermission.mockImplementationOnce(() => new Promise((_, reject) => {
    rejectRefresh = reject;
  }));
  renderLayout.mockClear();
  await mount(services, {...window, ...change}, {renderLayout});
  await flush();
  expect(element.querySelector('[data-host-layout]')).toBeNull();
  expect(renderLayout).not.toHaveBeenCalled();
  await act(async () => rejectRefresh(denied));
  await flush();
  expect(element.textContent).toContain('Access denied');
  expect(renderLayout).not.toHaveBeenCalled();
});

it('shows Retry for a host layout when the public inline copy has not been admitted', async () => {
  const publicDefinition = id => ({dataSource:{}, view:{content:{id, kind:'test.authorized'}}});
  const error = Object.assign(new Error('Service unavailable'), {status:503});
  const renderLayout = vi.fn(({metadata}) => <div data-host-layout>{metadata.view.content.id}</div>);
  const services = {dataConnectorTransport: vi.fn()
    .mockRejectedValueOnce(error).mockResolvedValueOnce({data:publicDefinition('admitted-root')})};
  const window = {windowId, windowKey:'records', inlineMetadata:publicDefinition('inline-root')};

  await mount(services, window, {renderLayout});
  await flush();
  expect(renderLayout).not.toHaveBeenCalled();
  expect(element.textContent).toContain('Unable to load this window');
  const retry = [...element.querySelectorAll('button')].find(button => button.textContent === 'Try again');
  expect(retry).toBeDefined();
  await act(async () => retry.click());
  await flush();
  expect(element.querySelector('[data-host-layout]')?.textContent).toBe('admitted-root');
  expect(services.dataConnectorTransport).toHaveBeenCalledTimes(2);
});

it('prepares the metadata request with the concrete rendered window instance', async () => {
  const originalFetch = globalThis.fetch;
  const prepared = [];
  const publicMetadata = {dataSource:{},view:{content:{id:'public-root',kind:'test.authorized'}}};
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({data:publicMetadata}), {
    status:200, headers:{'Content-Type':'application/json'},
  }));
  try {
    await mount({prepareDataConnectorRequest: request => {
      prepared.push(request.windowState);
      request.queryParams.set('windowId', request.windowState.windowId);
    }}, {windowId,windowKey:'records',conversationId:'current-conversation',parameters:{RecordId:[321]}});
    await flush();
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatchObject({windowId,windowKey:'records',conversationId:'current-conversation',parameters:{RecordId:[321]}});
    expect(globalThis.fetch.mock.calls[0][0]).toContain(`windowId=${windowId}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it.each([
  ['explicit provider and resource', {providerIdentity:'example-local',resourceRef:{uri:'window://sampleui/orderList'}}],
  ['canonical navigation key', {}],
])('uses one published cohort GET when opening by %s',async(_label,locator)=>{
  const originalFetch=globalThis.fetch;
  const hash='a'.repeat(64);
  const metadata={authorization:{scope:'window'},dataSource:{},view:{content:{id:'published-root',kind:'test.authorized'}}};
  const applyPermission=vi.fn(async()=>{throw new Error('redundant published preflight');});
  globalThis.fetch=vi.fn(async()=>new Response(JSON.stringify({data:metadata}),{
    status:200,headers:{'Content-Type':'application/json','X-Artifact-Hash':hash,ETag:`"${hash}.cohort-v3"`},
  }));
  try{
    await mount({applyPermission},{windowId,windowKey:'window://sampleui/orderList',...locator});
    await flush();
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(applyPermission).not.toHaveBeenCalled();
  }finally{globalThis.fetch=originalFetch;}
});

it('readmits a mounted published window through one refresh GET without legacy permission preflight',async()=>{
  const originalFetch=globalThis.fetch;
  const hash='b'.repeat(64);
  const metadata={authorization:{scope:'window'},dataSource:{},view:{content:{id:'published-root',kind:'test.authorized'}}};
  const applyPermission=vi.fn(async()=>{throw new Error('redundant published preflight');});
  const etag=`"${hash}.cohort-v2"`;
  globalThis.fetch=vi.fn(async(_url,request)=>request?.headers?.['If-None-Match']===etag
    ?new Response(null,{status:304,headers:{'X-Artifact-Hash':hash,ETag:etag}})
    :new Response(JSON.stringify({data:metadata}),{
      status:200,headers:{'Content-Type':'application/json','X-Artifact-Hash':hash,ETag:etag},
    }));
  try{
    activeWindows.value=[{windowId,windowKey:'window://sampleui/orderList'}];
    await mount({applyPermission,windowModelCacheScope:()=> 'verified-owner',workspaceRefresh:{loadMetadata:({load})=>load()}},
      {windowId,windowKey:'window://sampleui/orderList',providerIdentity:'example-local',resourceRef:{uri:'window://sampleui/orderList'}});
    await flush();
    await act(async()=>{await runUICommand({method:'ui.workspace.refresh',params:{windowId,reloadMetadata:true}});});
    expect(globalThis.fetch).toHaveBeenCalledTimes(2); // Initial admission and one fresh readmission.
    expect(globalThis.fetch.mock.calls[1][1].headers['If-None-Match']).toBe(etag);
    expect(applyPermission).not.toHaveBeenCalled();
  }finally{globalThis.fetch=originalFetch;activeWindows.value=[];}
});

it('retains the separate permission preflight for legacy metadata',async()=>{
  const originalFetch=globalThis.fetch;
  const metadata={authorization:{scope:'window'},dataSource:{},view:{content:{id:'legacy-root',kind:'test.authorized'}}};
  const applyPermission=vi.fn(async()=>metadata);
  globalThis.fetch=vi.fn(async()=>new Response(JSON.stringify({data:metadata}),{
    status:200,headers:{'Content-Type':'application/json'},
  }));
  try{
    await mount({applyPermission},{windowId,windowKey:'window://sampleui/orderList',
      providerIdentity:'example-local',resourceRef:{uri:'window://sampleui/orderList'}});
    await flush();
    expect(applyPermission).toHaveBeenCalledTimes(1);
  }finally{globalThis.fetch=originalFetch;}
});

it('updates a floating picker footer when its selection changes', async () => {
  const metadata={dataSource:{rows:{selectionMode:'single',cardinality:'many',autoFetch:false,parameters:[]}},
    view:{content:{id:'picker-root',kind:'test.authorized',dataSourceRef:'rows'}}};
  await mount({dataConnectorTransport:async()=>({data:metadata})},
    {windowId,windowKey:'window://example/picker',inTab:false,isModal:true,footer:{ok:{label:'Select customer'}}});
  await flush();
  const confirm=()=>[...element.querySelectorAll('button')].find(button=>button.textContent==='Select customer');
  expect(confirm().disabled).toBe(true);
  await act(async()=>{latestRendererContext.signals.selection.value={selected:{id:802},rowIndex:1};});
  expect(confirm().disabled).toBe(false);
  await act(async()=>{latestRendererContext.signals.selection.value={selected:null,rowIndex:-1};});
  expect(confirm().disabled).toBe(true);
  await act(async()=>{latestRendererContext.signals.selection.value={selection:[{id:801},{id:802}]};});
  expect(confirm().disabled).toBe(false);
});
describe('mounted protected window absolute lease', () => {
	 it('keeps a successfully opened MCP-managed view mounted after its hint lease', async () => {
	   let metadataRequests=0, permissions=0;
	   const services={authorizationRefresh:{mode:'opening'},applyPermission:async({completeMetadata})=>{permissions++;return completeMetadata;},dataConnectorTransport:async()=>{metadataRequests++;return {data:definition()};}};
	   await mount(services);await flush();
	   const metadata=getMetadataSignal(windowId).peek();
	   expect(latestRendererContext.identity.windowOpenOnly).toBe(true);
	   await act(async()=>vi.advanceTimersByTime(60000));await flush();
	   expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
	   expect(getMetadataSignal(windowId).peek()).toBe(metadata);
	   expect(metadata.authorizationSnapshot.expiresAt).toBe('2026-10-10T12:00:10Z');
	   expect(metadataRequests).toBe(1);expect(permissions).toBe(1);
	 });
	 it('does not mark an unprotected legacy window as opening-admitted', async () => {
	   const publicMetadata={dataSource:{},view:{content:{id:'public-root',kind:'test.authorized'}}};
	   const services={authorizationRefresh:{mode:'opening'},dataConnectorTransport:async()=>({data:publicMetadata})};
	   await mount(services);await flush();
	   expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
	   expect(latestRendererContext.identity.windowOpenOnly).toBe(false);
	 });
  it('admits a fresh view separately while an old request keeps its expired scope', async () => {
    let completeOldRows, grants=0, rowRequests=0;
    const services={applyPermission:async ({completeMetadata}) => completeMetadata,
      dataConnectorTransport:async request => {
        if(request.dataSourceRef==='rows') {
          rowRequests++;
          return rowRequests===1 ? new Promise(resolve => {completeOldRows=resolve;}) : {data:[{id:2,secret:'fresh-authorized-row'}]};
        }
        grants++;
        const metadata=definition(true);
        if(grants>1) metadata.authorizationSnapshot.expiresAt='2026-10-10T12:01:00Z';
        return {data:metadata};
      }};
    await mount(services); await flush();
    expect(completeOldRows).toBeTypeOf('function');
    const oldMetadata=getMetadataSignal(windowId).peek();
    await act(async () => vi.advanceTimersByTime(10000)); await flush();
    await act(async () => root.render(null));
    await mount(services); await flush();
    expect(grants).toBe(2);
    expect(getMetadataSignal(windowId).peek()).not.toBe(oldMetadata);
    expect(oldMetadata.authorizationSnapshot.expiresAt).toBe('2026-10-10T12:00:10Z');
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:2,secret:'fresh-authorized-row'}]);
    await act(async () => completeOldRows({data:[{id:1,secret:'old-expired-row'}]})); await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:2,secret:'fresh-authorized-row'}]);
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
  });

  it.each([
    ['datasource_denied', 'dataset', null],
    ['datasource_denied', 'window', 'Access denied'],
    ['resource_denied', 'window', 'Access denied'],
    ['window_binding_required', 'window', 'Reconnect this window'],
    ['window_binding_required', 'dataset', 'Access denied'],
  ])('handles terminal 403 %s in %s scope', async (code, scope, title) => {
    let denied=false, rowReads=0;
    const failure=Object.assign(new Error('private upstream detail'),{status:403,code,scope});
    const services={applyPermission:async ({completeMetadata})=>completeMetadata,
      dataConnectorTransport:async request => {
        if(request.dataSourceRef!=='rows') return {data:definition(true)};
        rowReads++;
        if(denied) throw failure;
        return {data:[{id:1,secret:'previous-row'}]};
      }};
    await mount(services); await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:1,secret:'previous-row'}]);
    denied=true;
    await act(async () => {
      await expect(getWindowContext(windowId).Context('rows').handlers.dataSource.fetchRecords()).rejects.toBe(failure);
    }); await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([]);
    expect(rowReads).toBe(2);
    if (!title) {
      expect(getMetadataSignal(windowId).peek()).not.toBeNull();
      expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    } else {
      expect(getMetadataSignal(windowId).peek()).toBeNull();
      expect(element.querySelector('[data-authorized-renderer]')).toBeNull();
      const alert = element.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain(title);
      expect(alert?.textContent).not.toContain('private upstream detail');
      if (title === 'Reconnect this window') {
        expect(alert?.textContent).toContain('The window connection is no longer current. Try again to reconnect.');
      }
    }
  });

});

describe('rendered dataset denial retry behavior', () => {
  it('keeps the filter and dataset error visible, stops automatic retries, and allows an explicit filter retry', async () => {
    let rowReads = 0;
    const denial = Object.assign(new Error('Datasource access denied. Adjust the filter or retry.'), {
      status: 403, code: 'datasource_denied', scope: 'dataset',
    });
    const metadata = {
      ...definition(true),
      dataSource: {rows: {
        service: {uri: 'mcp://opaque/rows'}, selectionMode: 'none', autoFetch: true,
        quickFilterSet: 'creativeId',
        filterSet: [{name: 'creativeId', filters: [{field: 'Id', placeholder: 'Creative ID'}]}],
      }},
      view: {content: {id: 'denied-root', kind: 'test.dataset-denial', dataSourceRef: 'rows'}},
    };
    const services = {
      applyPermission: async ({completeMetadata}) => completeMetadata,
      dataConnectorTransport: async request => {
        if (request.dataSourceRef !== 'rows') return {data: metadata};
        rowReads += 1;
        throw denial;
      },
    };
    const testWindow = {windowId, windowKey: 'mcp://opaque/creativeList'};
    await mount(services, testWindow); await flush();
    const rowsContext = getWindowContext(windowId).Context('rows');
    expect(rowReads).toBe(1);
    expect(element.querySelector('[data-dataset-denial-renderer]')).not.toBeNull();
    expect(element.querySelector('[placeholder="Creative ID"]')).not.toBeNull();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Datasource access denied');

    // A deliberate filter change remains a supported retry action.
    await act(async () => rowsContext.handlers.dataSource.setFilter({filter: {Id: 999999999}}));
    await flush();
    expect(rowReads).toBe(2);
    expect(element.querySelector('[placeholder="Creative ID"]')).not.toBeNull();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Datasource access denied');
  });
});

const binding = (instanceId = 'delivery-a') => ({actor:{issuer:'issuer',subject:'actor-a',tenantId:'tenant',accountId:'account'},instanceId,parametersDigest:'digest',token:'signed-server-token'});
const boundWindow = (selectionBinding = binding()) => ({windowId,windowKey:'mcp://opaque/window',parameters:{entityId:'9007199254740993'},selectionBinding});
describe('canonical delivered window uses display hints only', () => {
  it('renders managed metadata with authorization hints, skips host OPEN, and retains owner datasource denial', async () => {
    let permissions=0, rowReads=0, denied=false;
    const ownerMetadata=definition(true);
    ownerMetadata.resource={uri:'window://owner/record',providerIdentity:'owner',kind:'stamped',revision:'5',contentFingerprint:'selected-fingerprint',authorityBinding:'verified-owner'};
    ownerMetadata.authorizationSnapshot.principal.roles=['editor'];
    ownerMetadata.authorization={scope:'resource',resource:{type:'entity',id:{selector:'EntityId.0'}}};
    ownerMetadata.authorizationSnapshot.resources={'42':{id:42,type:'entity',capabilities:{read:false}}};
    ownerMetadata.view.content.containers=[
      {id:'role-visible',visibleWhen:{source:'authorization',field:'principal.roles',contains:'editor'}},
      {id:'role-hidden',visibleWhen:{source:'authorization',field:'principal.roles',contains:'other'}},
    ];
    const ownerDenial=Object.assign(new Error('owner dataset denied'),{status:403,code:'datasource_denied',scope:'dataset'});
    const services={applyPermission:async()=>{permissions++;throw new Error('Redundant host OPEN');},dataConnectorTransport:async request=>{
      if(request.dataSourceRef==='rows') {rowReads++;if(denied)throw ownerDenial;return {data:[{id:42}]};}
      return {data:ownerMetadata};
    }};
    await mount(services,{windowId,windowKey:'window://owner/record',parameters:{EntityId:[42]}});await flush();
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:42}]);
    const held=getMetadataSignal(windowId).peek();
    expect(held.view.content.containers.map(item=>item.id)).toEqual(['role-visible']);
    expect(held.authorizationSnapshot.resource.capabilities.read).toBe(false);
    expect(held.dataSource.rows).toEqual(ownerMetadata.dataSource.rows);
    denied=true;
    await act(async()=>{await expect(getWindowContext(windowId).Context('rows').handlers.dataSource.fetchRecords()).rejects.toBe(ownerDenial);});await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([]);
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(rowReads).toBe(2);expect(permissions).toBe(0);
  });

  it('consumes complete signed direct OPEN metadata without a second metadata lookup',async()=>{
    let metadataRequests=0,permissions=0;
    const services={applyPermission:async()=>{permissions++;throw new Error('repeat permission');},dataConnectorTransport:async request=>{
      if(request.dataSourceRef==='rows') return {data:[{id:1,secret:'direct-admitted'}]};
      metadataRequests++;throw new Error('dynamic metadata lookup unavailable');
    }};
    const inlineMetadata={...definition(true),selectionBinding:binding()};
    const opened={windowId,windowKey:'dynamic-canonical-variant',parameters:{entityId:'9007199254740993'},inlineMetadata};
    await mount(services,opened);await flush();
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:1,secret:'direct-admitted'}]);
    expect(metadataRequests).toBe(0);expect(permissions).toBe(0);
    expect(getMetadataSignal(windowId).peek().selectionBinding).toBe(inlineMetadata.selectionBinding);
  });
  it('uses normalized trusted hints only for widget display and preserves independently authorized sources',()=>{
    const metadata={authorization:{schemaVersion:2,scope:'resource',resource:{type:'entity',id:{selector:'entityId'}}},
      authorizationSnapshot:{schemaVersion:2,expiresAt:'2000-01-01T00:00:00Z',resources:{'9007199254740993':{id:'9007199254740993',capabilities:{read:false,write:false}}}},
      dataSource:{visible:{id:'visible'},hidden:{id:'hidden'}},
      view:{content:{id:'root',items:[{id:'hidden',dataSourceRef:'hidden',visibleWhen:{source:'authorization',field:'resource.capabilities.read',equals:true}},{id:'visible',dataSourceRef:'visible'}]}}};
    const result=compileWindowAuthorizationMetadata(metadata,{entityId:'9007199254740993'},binding());
    expect(result.view.content.items.map(item=>item.id)).toEqual(['visible']);
    expect(result.dataSource).toBe(metadata.dataSource);
    expect(result.authorizationSnapshot.resource).toMatchObject({id:'9007199254740993',type:'entity',capabilities:{read:false,write:false}});
    expect(metadata.view.content.items).toHaveLength(2);
  });
  it('keeps mounted real datasources across hint expiry without permission preflight or renewal', async () => {
    let completeRows, metadataRequests=0, permissions=0;
    const services={applyPermission:async () => {permissions++;throw new Error('Unexpected UI data preflight');},
      dataConnectorTransport:async request => {
        if(request.dataSourceRef==='rows') return new Promise(resolve=>{completeRows=resolve;});
        metadataRequests++;
        const metadata=definition(true);
        metadata.authorization.scope='resource';
        metadata.authorizationSnapshot.resource={capabilities:{read:false,write:false}};
        return {data:metadata};
      }};
    const opened=boundWindow();
    await mount(services,opened);await flush();
    expect(completeRows).toBeTypeOf('function');
    const held=getMetadataSignal(windowId).peek();
    expect(held.selectionBinding).toBe(opened.selectionBinding);
    expect(latestRendererContext.identity.canonicalDelivery).toBe(true);
    const expiry=held.authorizationSnapshot.expiresAt;
    await act(async()=>vi.advanceTimersByTime(11000));await flush();
    await act(async()=>completeRows({data:[{id:1,secret:'after-hint-expiry'}]}));await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:1,secret:'after-hint-expiry'}]);
    expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
    expect(held.authorizationSnapshot.expiresAt).toBe(expiry);
    expect(metadataRequests).toBe(1);expect(permissions).toBe(0);
  });
  for(const change of ['selection','actor']) {
  it(`rejects stale data completion after ${change} changes, including authnil windows`, async()=>{
    let completeOldRows, requests=0;
    const services={dataConnectorTransport:async request=>{
      if(request.dataSourceRef==='rows') {
        requests++;
        return requests===1 ? new Promise(resolve=>{completeOldRows=resolve;}) : {data:[{id:2,secret:'new-delivery'}]};
      }
      const metadata=definition(true);delete metadata.authorization;delete metadata.authorizationSnapshot;
      return {data:metadata};
    }};
    await mount(services,boundWindow());await flush();
    expect(completeOldRows).toBeTypeOf('function');
    const nextBinding=binding(change==='selection' ? 'delivery-b' : 'delivery-a');
    if(change==='actor') nextBinding.actor.subject='actor-b';
    await mount(services,boundWindow(nextBinding));await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:2,secret:'new-delivery'}]);
    await act(async()=>completeOldRows({data:[{id:1,secret:'stale-delivery'}]}));await flush();
    expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:2,secret:'new-delivery'}]);
  });
  }
});

describe('canonical managing MCP denials on authnil window',()=>{
  for(const failure of [
    {status:403,code:'datasource_denied',scope:'dataset'},
    {status:403,message:'resource revision denied'},
    {status:403,code:'resource_denied',scope:'window'},
    {status:401,authRequired:true},
  ]) {
    it(`clears the correct scope for ${failure.code || failure.status}`,async()=>{
      let denied=false;
      const error=Object.assign(new Error('authoritative MCP denial'),failure);
      const services={dataConnectorTransport:async request=>{
        if(request.dataSourceRef!=='rows') {const metadata=definition(true);delete metadata.authorization;delete metadata.authorizationSnapshot;return {data:metadata};}
        if(denied) throw error;
        return {data:[{id:1,secret:'previous-result'}]};
      }};
      await mount(services,boundWindow());await flush();
      expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([{id:1,secret:'previous-result'}]);
      denied=true;
      await act(async()=>{await expect(getWindowContext(windowId).Context('rows').handlers.dataSource.fetchRecords()).rejects.toBe(error);});await flush();
      expect(getCollectionSignal(`${windowId}DSrows`).peek()).toEqual([]);
      if(failure.scope==='dataset' || (failure.status===403 && !failure.scope)) expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
      else {expect(element.querySelector('[data-authorized-renderer]')).toBeNull();expect(getMetadataSignal(windowId).peek()).toBeNull();}
    });
  }
});

it.each([true,false])('passes published navigation to the host only after receipt admission (%s)',async admitted=>{
 const originalFetch=globalThis.fetch;
 const uri='window://example/source';
 const providerIdentity='publisher';
 const routes={detail:{resourceUri:'window://example/details',title:'Details'}};
 const metadata={window:{navigation:routes},dataSource:{},view:{content:{id:'root',kind:'test.authorized'}}};
 const headers={'Content-Type':'application/json'};
 if(admitted){
   const hash='b'.repeat(64);
   headers['X-Artifact-Hash']=hash;headers.ETag=`"${hash}.cohort-v2"`;
 }
 globalThis.fetch=vi.fn(async()=>new Response(JSON.stringify({data:metadata}),{status:200,headers}));
 const createHostWindow=vi.fn((_state,links)=>links?{navigate:()=>true}:null);
 try{
   await mount({createHostWindow},{windowId,windowKey:uri,providerIdentity,resourceRef:{uri},parameters:{navigation:routes}});
   await flush();
   expect(element.querySelector('[data-authorized-renderer]')).not.toBeNull();
   const bound=createHostWindow.mock.calls.filter(([,links])=>links);
   if(admitted)expect(bound.at(-1)?.[1]).toEqual({source:{uri,providerIdentity},routes});
   else expect(bound).toHaveLength(0);
   expect(globalThis.fetch).toHaveBeenCalledTimes(1);
 }finally{globalThis.fetch=originalFetch}
});

// The test publication deliberately has the same ETag and transport across
// account changes. Only the host can distinguish the authenticated owner.
it.each([
  ['same owner', 2, 2],
  ['no host scope API', 2, 2],
  ['empty host scope', 1, 1],
  ['owner acquired after mount', 1, 1],
  ['rotation before readmission', 1, 1],
  ['rotation during conditional load', 2, 1],
  ['logout during conditional load', 2, 1],
  ['rotation after conditional load', 2, 1],
  ['rotation during retry preparation', 2, 1],
])('keeps published replay within the mounted owner scope: %s', async (scenario, expectedLoads, expectedReads) => {
  const originalFetch = globalThis.fetch;
  const hash = 'e'.repeat(64);
  const headers = {'X-Artifact-Hash': hash, ETag: '"' + hash + '.cohort-v2"'};
  const source = {service:{URL:'/v1/api/datasources/items/fetch?cohort=1',method:'POST'},autoFetch:false};
  const metadata = {dataSource:{items:source},view:{content:{id:'records',kind:'test.authorized',fetchData:false}}};
  const mounted = {windowId,windowKey:'window://sample/records',providerIdentity:'example-local'};
  let owner = ['empty host scope', 'owner acquired after mount'].includes(scenario) ? '' : 'owner-a';
  let loads = 0;
  let reads = 0;
  globalThis.fetch = vi.fn(async url => {
    if (String(url).includes('/datasources/items/')) {
      if (++reads === 1) return Response.json({code:'window_binding_required',scope:'window'}, {status:403});
      return Response.json({data:[{id:2}]});
    }
    if (++loads === 1) return Response.json({data:metadata}, {headers});
    if (scenario === 'rotation during conditional load') owner = 'owner-b';
    if (scenario === 'logout during conditional load') owner = '';
    return new Response(null, {status:304, headers});
  });
  try {
    activeWindows.value = [mounted];
    const services = {
      ...(scenario === 'no host scope API' ? {} : {windowModelCacheScope: () => owner}),
      workspaceRefresh: {loadMetadata: async ({load}) => {
        const definition = await load();
        if (scenario === 'rotation after conditional load') owner = 'owner-b';
        return definition;
      }},
    };
    await mount(services, mounted);
    await flush();
    const held = getMetadataSignal(windowId).peek();
    if (['rotation before readmission', 'owner acquired after mount'].includes(scenario)) owner = 'owner-b';
    const connector = createDataConnector(source, {
      windowId, dataSourceRef: 'items',
      recoverWindowBinding: ({rebind}) => rebind(),
      prepareRequest: async request => {
        if (reads === 1 && scenario === 'rotation during retry preparation') owner = 'owner-b';
        return {headers:{...request.headers, 'Mcp-Session-Id':'session-a'}};
      },
    });
    const pending = connector.get({inputParameters:{recordId:7}});
    if (expectedReads === 2) await expect(pending).resolves.toEqual({data:[{id:2}]});
    else await expect(pending).rejects.toMatchObject({code:'request_superseded'});
    expect(loads).toBe(expectedLoads);
    expect(reads).toBe(expectedReads);
    expect(getMetadataSignal(windowId).peek()).toBe(held);
  } finally {
    globalThis.fetch = originalFetch;
    activeWindows.value = [];
  }
}, 15000);

it.each(['same publication','not modified','changed publication','denied','filter','selection','draft','navigation'])(
  'replays only an unchanged published read after sibling initialization: %s',async scenario=>{
  const originalFetch=globalThis.fetch;
  const hash='e'.repeat(64);
  const headers={'Content-Type':'application/json','X-Artifact-Hash':hash,ETag:'"'+hash+'.cohort-v2"'};
  const source={service:{URL:'/v1/api/datasources/items/fetch?cohort=1',method:'POST'},autoFetch:false};
  const metadata={dataSource:{record:{autoFetch:false},dependent:{autoFetch:false},items:source},
    view:{content:{id:'records',kind:'test.authorized',fetchData:false}}};
  const mounted={windowId,windowKey:'window://sample/records',providerIdentity:'example-local',resourceRef:{uri:'window://sample/records'}};
  let started,finish,unregister,reads=0,loads=0;
  const admission=new Promise(resolve=>{started=resolve;});
  const gate=new Promise(resolve=>{finish=resolve;});
  globalThis.fetch=vi.fn(async url=>{
    if(String(url).includes('/datasources/items/')){
      if(++reads===1)return Response.json({code:'window_binding_required',scope:'window'},{status:403});
      return Response.json({data:[{id:2}]});
    }
    if(++loads===2){
      started();
      await gate;
      if(scenario==='not modified')return new Response(null,{status:304,headers});
      if(scenario==='denied')return Response.json({code:'resource_denied',scope:'window'},{status:403});
      if(scenario==='changed publication'){
        const changed='f'.repeat(64);
        return Response.json({data:metadata},{headers:{...headers,'X-Artifact-Hash':changed,ETag:'"'+changed+'.cohort-v2"'}});
      }
    }
    return Response.json({data:metadata},{headers});
  });
  try {
    activeWindows.value=[mounted];
    const services={windowModelCacheScope:()=> 'verified',workspaceRefresh:{loadMetadata:({load})=>load()},
      recoverWindowBinding:({windowId,rebind})=>rebind ? rebind() : refreshWorkspace({windowId,reloadMetadata:true})};
    await mount(services,mounted);
    await flush();
    const held=getMetadataSignal(windowId).peek();
    const connector=createDataConnector(source,{windowId,dataSourceRef:'items',recoverWindowBinding:services.recoverWindowBinding,
      prepareRequest:request=>({headers:{...request.headers,'Mcp-Session-Id':'session-a'}})});
    const done=connector.get({inputParameters:{recordId:7}}).then(value=>({value}),error=>({error}));
    await admission;
    const row={id:7};
    await act(async()=>{
      getCollectionSignal(windowId+'DSrecord').value=[row];
      getSelectionSignal(windowId+'DSrecord').value={rowIndex:0,selected:row};
      getFormSignal(windowId+'DSrecord').value=row;
      getInputSignal(windowId+'DSdependent').value={parameters:{recordId:7}};
      unregister=registerControlActions({windowId,controlId:'details',dataSourceRef:'record'},()=>({visible:true,actions:{}}));
      const items=windowId+'DSitems';
      if(scenario==='filter')getInputSignal(items).value={filter:{name:'other'}};
      if(scenario==='selection')getSelectionSignal(items).value={selected:{id:3}};
      if(scenario==='draft')getFormSignal(items).value={name:'edited'};
      if(scenario==='navigation')activeWindows.value=[{...mounted,parameters:{recordId:8}}];
    });
    let outcome;
    await act(async()=>{finish();outcome=await done;});
    expect(getMetadataSignal(windowId).peek()).toBe(held);
    expect(loads).toBe(2);
    if(scenario==='same publication'||scenario==='not modified'){
      expect(outcome.error).toBeUndefined();
      expect(outcome.value).toEqual({data:[{id:2}]});
      expect(reads).toBe(2);
    }else{
      expect(reads).toBe(1);
      if(scenario==='changed publication')expect(outcome.error.message).toMatch(/published window has changed/);
      else if(scenario==='denied')expect(outcome.error.status).toBe(403);
      else expect(outcome.error.code).toBe('request_superseded');
    }
    expect(getFormSignal(windowId+'DSrecord').peek()).toEqual(row);
    expect(getSelectionSignal(windowId+'DSrecord').peek().selected).toEqual(row);
  } finally {
    finish();unregister?.();globalThis.fetch=originalFetch;activeWindows.value=[];
  }
},15000);
