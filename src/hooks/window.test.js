import assert from 'node:assert/strict';

import {readFileSync} from 'node:fs';
import {signal} from '@preact/signals-react';
import {buildWorkspaceNavigationTrail, failWindowResult, useDialogHandlers, useWindowHandlers} from './window.js';
import {setWindowContext, clearWindowContext} from '../core/context/registry.js';
import {activeWindows, getMetadataSignal, getBusSignal, getDashboardFilterSignal, getDashboardSelectionSignal, getDialogSignal, getInputSignal, removeWindow} from '../core/store/signals.js';
import {getOperationRevision, assertOperationTarget} from '../core/ui/operationRevision.js';
import {mirrorQuickFilterDraft} from '../components/table/basic/QuickFilterHelpers.js';

const windowId = 'W_test_dashboard';
const dashboardId = 'demoDashboard';
const dashboardKey = `${windowId}:${dashboardId}`;

setWindowContext(windowId, {
  identity: {
    windowId,
    dataSourceRef: 'perf',
  },
  metadata: {
    dataSource: {
      advertisers: {},
    },
    view: {
      content: {
        id: dashboardId,
        title: 'Demo Dashboard',
        kind: 'dashboard',
        containers: [
          {
            kind: 'dashboard.filters',
            items: [
              {
                id: 'dateRange',
                field: 'dateRange',
                options: [
                  {label: '30D', value: '30d'},
                  {label: '90D', value: '90d', default: true},
                ],
              },
              {
                id: 'region',
                field: 'region',
                multiple: true,
                options: [
                  {label: 'NA', value: 'NA', default: true},
                  {label: 'EMEA', value: 'EMEA'},
                ],
              },
            ],
          },
          {id: 'summary', kind: 'dashboard.summary'},
          {id: 'trend', kind: 'dashboard.timeline'},
        ],
      },
    },
  },
  Context() {
    return this;
  },
});

const handlers = useWindowHandlers(windowId);

assert.equal(handlers.selectTab({tabId: 'flights', containerId: 'primary'}), true);
assert.deepEqual(getBusSignal(windowId).peek().at(-1), {
  type: 'selectTab',
  tabId: 'flights',
  containerId: 'primary',
});
assert.equal(handlers.selectTab({}), false);
console.log('selectTab ✓ publishes a window-scoped tab-selection message');

handlers.setDashboardFilter({parameters: {dashboardId, patch: {dateRange: '30d', region: ['EMEA']}}});
handlers.setDashboardSelection({parameters: {dashboardId, dimension: 'country', entityKey: 'GB'}});

const state = handlers.getDashboardState({parameters: {dashboardId}});
assert.equal(state.ok, true);
assert.equal(state.dashboardKey, dashboardKey);
assert.equal(state.filters.dateRange, '30d');
assert.deepEqual(state.filters.region, ['EMEA']);
assert.equal(state.selection.entityKey, 'GB');
assert.equal(state.blockIds.includes('summary'), true);

handlers.resetDashboardState({parameters: {dashboardId}});
assert.equal(getDashboardFilterSignal(dashboardKey).peek().dateRange, '90d');
assert.deepEqual(getDashboardFilterSignal(dashboardKey).peek().region, ['NA']);
assert.equal(getDashboardSelectionSignal(dashboardKey).peek().entityKey, null);

const dialogPromise = handlers.openDialog({
  execution: {
    args: ['adOrderPicker', { awaitResult: true, multiple: true }],
  },
  parameters: {
    'filters.adOrderId': '1232',
  },
  context: {
    identity: {
      dataSourceRef: 'perf',
    },
  },
});
assert.equal(typeof dialogPromise?.then, 'function');
const dialogSignal = getDialogSignal(`${windowId}DialogadOrderPicker`).peek();
const dialogHandlers = useDialogHandlers(windowId, 'adOrderPicker');
assert.equal(dialogSignal.open, true);
assert.equal(dialogSignal.focusRequest, 1);
assert.deepEqual(dialogSignal.args, {
  'filters.adOrderId': '1232',
});
assert.deepEqual(dialogSignal.props.parameters, {
  'filters.adOrderId': '1232',
});
assert.deepEqual(dialogHandlers.callerProps().parameters, {
  'filters.adOrderId': '1232',
});
assert.equal(dialogHandlers.callerProps().multiple, true);
console.log('openDialog ✓ preserves explicit caller parameters in dialog props');

const busyResult = await handlers.openDialog({
  execution: { args: ['adOrderPicker', { awaitResult: true }] },
  context: { identity: { dataSourceRef: 'perf', controlId: 'second-control' } },
});
assert.deepEqual(busyResult, {
  status: 'busy',
  canceled: true,
  reason: 'dialog_already_open',
});
assert.equal(getDialogSignal(`${windowId}DialogadOrderPicker`).peek().focusRequest, 2);

dialogHandlers.commit({ payload: { id: 'order-1' } });
assert.deepEqual(await dialogPromise, { id: 'order-1' });

const canceledPromise = handlers.openDialog({
  execution: { args: ['adOrderPicker', { awaitResult: true }] },
  context: { identity: { dataSourceRef: 'perf', controlId: 'cancel-control' } },
});
dialogHandlers.close();
assert.deepEqual(await canceledPromise, {
  status: 'canceled',
  canceled: true,
  reason: 'closed',
});
console.log('openDialog ✓ preserves the first owner and settles busy/canceled invocations');

handlers.openWindow({
  execution: {
    args: ['metrics/report', 'Performance Metrics', '', true],
  },
  parameters: {
    prefill: {
      advertiserId: 123,
      dealId: 778899,
    },
  },
  context: {
    identity: {
      dataSourceRef: 'perf',
    },
  },
});
const openedWindow = activeWindows.peek().find((entry) => entry.windowKey === 'metrics/report');
assert.equal(openedWindow.windowTitle, 'Performance Metrics');
assert.deepEqual(openedWindow.parameters, {
  prefill: {
    advertiserId: 123,
    dealId: 778899,
  },
});
console.log('openWindow ✓ preserves explicit prefill parameters for windowForm seeding');

activeWindows.value = [{
  windowId,
  windowKey: 'order',
  windowTitle: 'Order Summary',
  parentKey: 'chat/new',
  presentation: 'hosted',
  region: 'chat.top',
  conversationId: 'conv-123',
  workspaceSharePct: 72,
  workspaceMinHeight: 500,
  inTab: true,
  parameters: {
    AdOrderId: [123],
  },
}];

const filterInput = getInputSignal(`${windowId}DSadvertisers`);
mirrorQuickFilterDraft(
  [{field: 'Id'}],
  {Id: '101705'},
  ({filter}) => {
    filterInput.value = {...filterInput.peek(), filter};
  },
);

handlers.openTarget({
  target: {
    kind: 'window',
    windowKey: 'campaign',
    windowTitle: 'Campaign',
    inTab: true,
    parameters: {
      CampaignId: [456],
    },
  },
  context: {
    identity: {
      dataSourceRef: 'perf',
    },
  },
});
const targetWindow = activeWindows.peek().find((entry) => entry.windowKey === 'campaign');
assert.equal(targetWindow.windowTitle, 'Campaign');
assert.deepEqual(targetWindow.parameters, {
  CampaignId: [456],
});
assert.equal(targetWindow.presentation, 'hosted');
assert.equal(targetWindow.region, 'chat.top');
assert.equal(targetWindow.conversationId, 'conv-123');
assert.equal(targetWindow.parentKey, 'chat/new');
assert.equal(targetWindow.navigationTrail.length, 1);
assert.equal(targetWindow.navigationTrail[0].windowKey, 'order');
assert.equal(targetWindow.navigationTrail[0].windowTitle, 'Order Summary');
assert.deepEqual(targetWindow.navigationTrail[0].dataSourceState.advertisers.input.filter, {Id: '101705'});
console.log('openTarget ✓ opens a window from a resolved target contract');

activeWindows.value = [{
  windowId: 'line_7289845__conv-123',
  windowKey: 'line',
  windowTitle: 'OLV_BAU_AUS_Lotame F1 Fans_OM',
  parentKey: 'chat/new',
  presentation: 'hosted',
  region: 'chat.top',
  conversationId: 'conv-123',
  workspaceSharePct: 72,
  workspaceMinHeight: 500,
  inTab: true,
  parameters: {
    AudienceId: [7289845],
    AdOrderId: [2660900],
    CampaignId: [551549],
  },
}];

const hostedHandlers = useWindowHandlers('line_7289845__conv-123');

hostedHandlers.openTarget({
  target: {
    kind: 'window',
    windowKey: 'order',
    windowTitle: '2660900',
    inTab: true,
    parameters: {
      AdOrderId: [2660900],
      CampaignId: [551549],
    },
  },
  context: {
    identity: {
      dataSourceRef: 'line_header_lookup',
    },
  },
});
assert.equal(activeWindows.peek().length, 1);
assert.equal(activeWindows.peek()[0].windowKey, 'order');
assert.deepEqual(activeWindows.peek()[0].parameters, {
  AdOrderId: [2660900],
  CampaignId: [551549],
});
assert.equal(activeWindows.peek()[0].conversationId, 'conv-123');
assert.equal(activeWindows.peek()[0].parentKey, 'chat/new');
assert.equal(activeWindows.peek()[0].workspaceSharePct, 72);
assert.equal(activeWindows.peek()[0].workspaceMinHeight, undefined);
assert.equal(activeWindows.peek()[0].navigationTrail.length, 1);
assert.equal(activeWindows.peek()[0].navigationTrail[0].windowKey, 'line');
console.log('openTarget ✓ replaces the current hosted workspace region for drillback navigation');

{
  const previous = activeWindows.peek();
  activeWindows.value = [{windowId:'catalog',windowKey:'reports',windowTitle:'Reports',parentKey:'chat/new',presentation:'hosted',region:'chat.top',conversationId:'',inTab:true,parameters:{}}];
  const reportResource = {uri:'report://example/forecast',kind:'working',contentFingerprint:'approved',authorityBinding:'caller'};
  useWindowHandlers('catalog').openTarget({target:{kind:'window',windowKey:'forecastingCubeBuilder',windowTitle:'Forecast',presentation:'hosted',region:'chat.top',replaceHostedRegion:true,parameters:{reportResource,executeOnOpen:false}},context:{}});
  const opened = activeWindows.peek().find(window=>window.windowKey==='forecastingCubeBuilder');
  assert.equal(opened?.parentKey,'chat/new','report builder must remain renderable under the root host, not nest under the replaced catalog');
  assert.deepEqual(opened.parameters.reportResource,reportResource);
  assert.equal(opened.parameters.executeOnOpen,false);
  activeWindows.value = previous;
}
console.log('openTarget ✓ preserves the host root and report pin without an active conversation');

const ownerA = useWindowHandlers('W_owner_a');
const ownerB = useWindowHandlers('W_owner_b');
const ownerAPromise = ownerA.openDialog({ execution: { args: ['sharedPicker', { awaitResult: true }] } });
const ownerBPromise = ownerB.openDialog({ execution: { args: ['sharedPicker', { awaitResult: true }] } });
assert.equal(getDialogSignal('W_owner_aDialogsharedPicker').peek().open, true);
assert.equal(getDialogSignal('W_owner_bDialogsharedPicker').peek().open, true);
useDialogHandlers('W_owner_a', 'sharedPicker').commit({ payload: { owner: 'a' } });
useDialogHandlers('W_owner_b', 'sharedPicker').commit({ payload: { owner: 'b' } });
assert.deepEqual(await ownerAPromise, { owner: 'a' });
assert.deepEqual(await ownerBPromise, { owner: 'b' });

const teardownPromise = ownerA.openDialog({ execution: { args: ['sharedPicker', { awaitResult: true }] } });
ownerA.closeWindow();
assert.deepEqual(await teardownPromise, {
  status: 'canceled',
  canceled: true,
  reason: 'owner_destroyed',
});
console.log('openDialog ✓ isolates owners and cancels pending work on owner teardown');

{
  const previous=activeWindows.peek();
  activeWindows.value=[{windowId:'await-parent',windowKey:'parent',inTab:true,parameters:{}}];
  const parent=useWindowHandlers('await-parent');
  const cancelled=parent.openTarget({target:{kind:'window',windowKey:'await-child',awaitResult:true,inTab:true,replaceHostedRegion:false},context:{identity:{windowId:'await-parent'}}});
  const child=activeWindows.peek().find(entry=>entry.windowKey==='await-child');
  assert.ok(child);
  removeWindow(child.windowId);
  assert.deepEqual(await cancelled,{status:'canceled',canceled:true,reason:'window_closed'});
  const committed=parent.openTarget({target:{kind:'window',windowKey:'await-child',awaitResult:true,inTab:true,replaceHostedRegion:false},context:{identity:{windowId:'await-parent'}}});
  const next=activeWindows.peek().find(entry=>entry.windowKey==='await-child');
  useWindowHandlers(next.windowId).commit({payload:{id:7}});
  assert.deepEqual(await committed,{id:7},'removal must not overwrite an accepted commit receipt');
  const removed=parent.openTarget({target:{kind:'window',windowKey:'await-cleanup',awaitResult:true,inTab:true,replaceHostedRegion:false},context:{identity:{windowId:'await-parent'}}});
  activeWindows.value=[];
  assert.deepEqual(await removed,{status:'canceled',canceled:true,reason:'window_closed'});
  activeWindows.value=previous;
}
console.log('openTarget ✓ settles direct removal and session cleanup without replacing commit results');

{
  const previous = activeWindows.peek();
  const id = 'return-parent', ref = 'books', deliveries = [];
  const target = JSON.parse(readFileSync(new URL('../../testdata/table-source-binding/window-result.json', import.meta.url)));
  const metadata = getMetadataSignal(id);
  metadata.value = {dataSource:{books:{}}};
  const windowForm = signal({OwnerId:7}), authorization = signal({principal:{subject:'member'}});
  const selection = signal({selection:[{id:1}]});
  const actions = {Library:{returned:args => deliveries.push(args)}};
  const context = {
    identity:{windowId:id, dataSourceRef:ref}, signals:{windowForm, authorization, selection}, actions,
    lookupHandler:name => name.split('.').reduce((owner, field) => owner?.[field], actions),
    Context() { return context; }
  };
  activeWindows.value = [{windowId:id, windowKey:'books', presentation:'hosted', region:'chat.top', inTab:true}];
  setWindowContext(id, context);
  const parent = useWindowHandlers(id);
  const open = (spec = target) => {
    assert.equal(parent.openTarget({context, target:spec}), true);
    const child = activeWindows.peek().at(-1);
    assert.equal(child.windowKey, 'chapter');
    assert.ok(activeWindows.peek().some(w => w.windowId === id));
    return child.windowId;
  };
  const commit = (child, value = 42) => useWindowHandlers(child).commit({payload:{value}});
  try {
    for (const invalid of [
      {awaitResult:true}, {outbound:[]}, {onResult:'constructor.constructor'}, {onResult:'Library.unknown'},
      {parameters:{OwnerId:8}}, {reviewedScope:[]}, {onResult:''}, {onResult:[]}
    ]) assert.equal(parent.openTarget({context, target:{...target,...invalid}}), false);
    assert.equal(activeWindows.peek().length, 1);
    const first = open(), second = open();
    assert.notEqual(first, second);
    windowForm.value = {OwnerId:7, unrelated:true};
    commit(second);
    commit(second);
    removeWindow(first);
    assert.deepEqual(deliveries.map(item => item.result), [
      {status:'committed',payload:{value:42}},
      {status:'canceled',canceled:true,reason:'window_closed'}
    ]);
    assert.ok(deliveries.every(item => item.context === context));
    const failed = open();
    failWindowResult(failed);
    failWindowResult(failed);
    assert.deepEqual(deliveries[2].result, {status:'canceled',canceled:true,reason:'load_failed'});
    for (const [source, next] of [[windowForm,{OwnerId:9}], [selection,{selection:[{id:2}]}], [authorization,{principal:{subject:'someone'}}], [metadata,{}]]) {
      const child = open(), before = source.peek();
      source.value = next;
      source.value = before;
      commit(child);
    }
    assert.equal(deliveries.length, 3);
    const edited = signal({dirty:false}), unrelated = signal({dirty:false});
    const sources = {books: context, draft: {identity:{dataSourceRef:'draft'}, signals:{formStatus:edited}},
        extra: {identity:{dataSourceRef:'extra'}, signals:{formStatus:unrelated}}};
    context.Context = source => sources[source];
    const scope = {source:'formStatus', dataSourceRef:'draft', field:'dirty', parameter:'edited'};
    const review = {...target, parameters:{...target.parameters, edited:false}, reviewedScope:[...target.reviewedScope, scope]};
    const stays = open(review);
    unrelated.value = {dirty:true};
    edited.value = {dirty:false, version:1};
    commit(stays);
    assert.equal(deliveries.length, 4);
    const changed = open(review);
    edited.value = {dirty:true};
    assert.equal(parent.openTarget({context, target:review}), false);
    edited.value = {dirty:false};
    commit(changed);
    assert.equal(deliveries.length, 4);
    for (const invalid of [{field:'version'}, {dataSourceRef:'missing'}, {dataSourceRef:''}]) {
      assert.equal(parent.openTarget({context, target:{...review, reviewedScope:[{...scope,...invalid}]}}), false);
    }

    for (const changedDuringRead of [false, true]) {
      let resume, ready, admitted;
      const refresh = new Promise(done => { resume = done; });
      const returned = new Promise(done => { ready = done; });
      actions.Library.afterRefresh = async ({current}) => {
        await refresh;
        admitted = current();
        ready();
      };
      const child = open({...review, onResult:'Library.afterRefresh'});
      commit(child);
      const status = changedDuringRead ? edited : unrelated;
      status.value = {dirty:true};
      status.value = {dirty:false};
      resume();
      await returned;
      assert.equal(admitted,!changedDuringRead);
    }
    const pending = open();
    assert.equal(useWindowHandlers(pending).commit({windowId:id,payload:{value:1}}), false);
    assert.equal(useWindowHandlers(pending).closeWindow({windowID:id}), false);
    assert.ok(activeWindows.peek().some(window => window.windowId === pending));
    removeWindow(id);
    commit(pending);
    assert.equal(deliveries.length, 4);
  } finally {
    clearWindowContext(id);
    activeWindows.value = previous;
  }
}
console.log('openTarget ✓ correlates named returns with a single current parent presentation');

let disposeCount = 0;
setWindowContext('W_dispose', {dispose() { disposeCount += 1; }});
activeWindows.value = [{windowId: 'W_dispose', windowKey: 'advertiser', inTab: true}];
removeWindow('W_dispose');
assert.equal(disposeCount, 1);
assert.equal(activeWindows.peek().some((entry) => entry.windowId === 'W_dispose'), false);
console.log('removeWindow ✓ synchronously disposes the cached window context');

clearWindowContext(windowId);


// A completed view may explicitly return to a target without a back link to it.
assert.deepEqual(buildWorkspaceNavigationTrail({windowId:'completed',navigationTrail:[{windowId:'before'}]},{navigationTrail:[]}),[]);
const explicitTrail=[{windowId:'origin',parameters:{RecordId:[7]}}];
const copiedTrail=buildWorkspaceNavigationTrail({windowId:'completed'},{navigationTrail:explicitTrail});
copiedTrail[0].parameters.RecordId[0]=9;
assert.equal(explicitTrail[0].parameters.RecordId[0],7,'explicit navigation must be detached from caller state');
console.log('explicit window navigation trail can replace automatic history without sharing mutable state ✓');

setWindowContext('published-list', {
  metadata: {resource: {uri: 'window://example/list'}},
  Context() {return this;},
});
const publishedHandlers = useWindowHandlers('published-list');
publishedHandlers.openWindow({execution: {args: ['detail', 'Detail']}, parameters: {RecordId: [7]}});
const publishedDetail = activeWindows.peek().find(entry => entry.windowKey === 'window://example/detail');
assert.ok(publishedDetail, 'a published window resolves relative destinations in its own namespace');
assert.deepEqual(publishedDetail.parameters, {RecordId: [7]});
publishedHandlers.openWindow({execution: {args: ['window://other/detail', 'Other']}});
assert.ok(activeWindows.peek().some(entry => entry.windowKey === 'window://other/detail'));
removeWindow(publishedDetail.windowId);
clearWindowContext('published-list');
console.log('openWindow ✓ resolves published relative links without altering parameters or explicit destinations');

const navigationOwnerId='bound-navigation-owner';
const sourceDelivery={uri:'window://workspace/source',providerIdentity:'trusted-owner',kind:'stamped',revision:'source-only-revision',contentFingerprint:'source-fingerprint',authorityBinding:'actor-workspace'};
setWindowContext(navigationOwnerId,{metadata:{resource:sourceDelivery},Context(){return this;}});
activeWindows.value=[{windowId:navigationOwnerId,windowKey:sourceDelivery.uri,windowScopeId:'held-owner'}];
const navigationHandlers=useWindowHandlers(navigationOwnerId);
const created=()=>activeWindows.peek().at(-1);
navigationHandlers.openWindow({execution:{args:['destination','Destination']},parameters:{RecordUid:['record-42']}});
assert.equal(created().windowKey,'window://workspace/destination');
assert.equal(created().providerIdentity,'trusted-owner');
assert.equal(created().resourceRef,undefined,'source revision must not pin destination');
assert.deepEqual(created().parameters,{RecordUid:['record-42']});
const {windowMetadataEndpoint}=await import('../components/windowMetadataEndpoint.js');
const destinationEndpoint=new URL(windowMetadataEndpoint('/window',created().windowKey,created()),'http://fixture.local');
assert.equal(destinationEndpoint.searchParams.get('providerIdentity'),'trusted-owner');
assert.equal(destinationEndpoint.searchParams.has('resourceRef'),false);
assert.equal(decodeURIComponent(destinationEndpoint.pathname),'/window/window://workspace/destination');
navigationHandlers.openWindow({execution:{args:['window://foreign/destination','Foreign']}});
assert.equal(created().providerIdentity,undefined,'foreign namespace keeps unscoped discovery');
navigationHandlers.openWindow({execution:{args:['window://workspace/explicit','Explicit','',true,{providerIdentity:'explicit-owner',resourceRef:{uri:'window://workspace/explicit',revision:'target-only-revision'}}]}});
assert.equal(created().providerIdentity,'explicit-owner');assert.deepEqual(created().resourceRef,{uri:'window://workspace/explicit',revision:'target-only-revision'});
navigationHandlers.openWindow({execution:{args:['window://workspace/resource-ref','Explicit target ref','',true,{resourceRef:{uri:'window://workspace/resource-ref'}}]}});
assert.equal(created().providerIdentity,undefined,'explicit target locator cannot acquire another source owner');
navigationHandlers.openWindow({execution:{args:['window://workspace/no-inherited-owner','Explicit empty owner','',true,{providerIdentity:''}]}});
assert.equal(created().providerIdentity,'','an explicit empty owner retains existing fallback');
setWindowContext(navigationOwnerId,{metadata:{resource:{...sourceDelivery,providerIdentity:'updated-owner',authorityBinding:'updated-actor'}},Context(){return this;}});
navigationHandlers.openWindow({execution:{args:['updated','Updated']}});
assert.equal(created().providerIdentity,'updated-owner','navigation reads current source metadata, not a captured old owner');
setWindowContext(navigationOwnerId,{metadata:{resource:{uri:sourceDelivery.uri,providerIdentity:'bare-owner'}},Context(){return this;}});
navigationHandlers.openWindow({execution:{args:['unbound','Unbound']}});
assert.equal(created().providerIdentity,undefined,'bare metadata is not a delivered source identity');
setWindowContext(navigationOwnerId,{metadata:{resource:sourceDelivery},Context(){return this;}});
activeWindows.value=[];
assert.equal(navigationHandlers.openWindow({execution:{args:['disposed','Disposed']}}),undefined,'disposed scoped source cannot navigate');
clearWindowContext(navigationOwnerId);
console.log('openWindow ✓ carries same-namespace current delivered owner without copying source revision');

// A dialog retains inputs and options, never the caller's live runtime graph.
// Native operation snapshots must remain readable after large views are opened.
{
  const id='dialog-runtime-state', previous=activeWindows.peek();
  const runtime={};let node=runtime;for(let i=0;i<5000;i++){node.child={};node=node.child;}
  const context={identity:{windowId:id,dataSourceRef:'records'},runtime,Context(){return this;}};
  try {
    activeWindows.value=[{windowId:id,windowKey:'window://example/list',parameters:{}}];
    getMetadataSignal(id).value={dataSource:{},dialogs:[{id:'picker'}]};
    setWindowContext(id,context);
    const handlers=useWindowHandlers(id);
    handlers.openDialog({context,execution:{args:['picker',{multiple:false}]},parameters:{parentId:42}});
    const state=getDialogSignal(id+'Dialogpicker');
    const revision=getOperationRevision(id);
    assert.ok(Number.isInteger(revision));
    assert.deepEqual(state.peek().args,{parentId:42});
    assert.equal(state.peek().props.multiple,false);
    assert.equal(state.peek().props.context,context);
    assert.equal(Object.keys(state.peek().props).includes('context'),false);
    state.value={...state.peek(),args:{parentId:43}};
    assert.notEqual(getOperationRevision(id),revision);
    assert.throws(()=>assertOperationTarget({windowId:id,expectedRevision:revision}),/stale/);
    handlers.closeDialog({dialogId:'picker'});
    assert.ok(Number.isInteger(getOperationRevision(id)));
  }finally{clearWindowContext(id);activeWindows.value=previous;}
}
console.log('openDialog ✓ excludes runtime context while preserving inputs and stale-operation checks');

{
  const previous=activeWindows.peek(), id='linked-picker-owner';
  const context={identity:{windowId:id,dataSourceRef:'records'}, Context(){return this;}};
  const target={kind:'window',windowKey:'record',inTab:true,parameters:{id:17}};
  const picker=getDialogSignal(id+'Dialogpicker');
  const other=getDialogSignal(id+'Dialogother');
  try {
    activeWindows.value=[{windowId:id,windowKey:'directory',windowScopeId:'picker-scope',parameters:{}}];
    setWindowContext(id,context);
    const handlers=useWindowHandlers(id);
    picker.value={open:true};
    other.value={open:true};
    handlers.openTarget({target,context});
    assert.equal(picker.peek().open,true);
    handlers.openTarget({target:{...target,closeDialogOnOpen:'picker'},context});
    assert.equal(picker.peek().open,false);
    assert.equal(other.peek().open,true);
    picker.value={open:true};
    activeWindows.value=[];
    handlers.openTarget({target:{...target,closeDialogOnOpen:'picker'},context});
    assert.equal(picker.peek().open,true);
    assert.equal(activeWindows.peek().length,0);
  } finally {
    clearWindowContext(id);
    activeWindows.value=previous;
  }
}

// Independent inline fixture: one list supplies both the legacy scalar picker
// and a selection-only control that stages rows until its parent is saved.
{
  const {openLookup} = await import('../utils/lookup.js');
  const id = 'multi-lookup-owner';
  const window = useWindowHandlers(id);
  const chooser = useDialogHandlers(id, 'choices');
  const parent = useDialogHandlers(id, 'editor');
  const calls = [];
  const rows = [{id: 2, enabled: false}, {id: 1, amount: 0}];
  const picker = {handlers: {dataSource: {getSelection: () => ({selected: rows[1], selection: rows})}}};
  const item = {
    id: 'pick', type: 'lookup', scope: 'noop', lookup: {dialogId: 'choices', multiple: true},
    on: [{event: 'onLookup', handler: 'Chooser.accept'}],
  };
  let form = {id: 4}, input = {parameters: {scope: 9}}, selection = [], windowForm = {};
  const context = {
    identity: {windowId: id, dataSourceRef: 'draft'},
    authorization: {principal: {subject: 'first'}},
    signals: {form: {peek: () => form}, input: {peek: () => input},
      selection: {peek: () => selection}, windowForm: {peek: () => windowForm}},
    handlers: {window, dialog: parent, dataSource: {setFormData() { assert.fail('unexpected form write'); }}},
    lookupHandler: name => {assert.equal(name, 'Chooser.accept'); return args => calls.push(args.records);},
    Context() { return this; },
  };
  setWindowContext(id, context);
  const open = () => openLookup({item, context, adapter: {set() { assert.fail('unexpected adapter write'); }}});
  const edit = () => window.openDialog({execution: {args: ['editor']}, context});
  edit();
  const pending = open();
  assert.equal(chooser.callerProps().multiple, true);
  assert.equal(await open(), null, 'a busy presentation does not own the existing selection');
  chooser.commit({context: picker});
  assert.deepEqual(await pending, {records: rows});
  assert.deepEqual(calls, [rows]);
  const single = open();
  chooser.commit({payload: {selected: rows[1], selection: [rows[0]]}});
  assert.deepEqual(await single, {records: [rows[0]]});
  assert.equal(calls.length, 2);

  for (const payload of [null, {}, [], new Array(1), {selection: []}, {selected: rows[0]}, {selection: [rows[0], null]},
      {selection: [{}]}, {selection: [rows[0]], canceled: true}]) {
    const next = open();
    chooser.commit({context: picker, payload});
    assert.equal(await next, null);
  }
  for (const replace of [
    () => { form = {id: 5}; },
    () => { selection = rows; },
    () => { windowForm = {account: 2}; },
    () => { input = {parameters: {scope: 10}}; },
    () => { input = {...input, filter: {id: 9}}; },
    () => { context.authorization = {principal: {subject: 'second'}}; },
    () => { parent.close(); edit(); },
    () => { getMetadataSignal(id).value = {revision: 'replacement'}; },
  ]) {
    const next = open();
    replace();
    chooser.commit({context: picker});
    assert.equal(await next, null);
  }
  const original = context.authorization;
  let activeActor = original;
  context.signals.authorization = {peek: () => activeActor};
  const revoked = open();
  activeActor = null;
  chooser.commit({context: picker});
  assert.equal(await revoked, null, 'a cleared live actor overrides the original snapshot');
  activeActor = original;
  const cancelled = open();
  chooser.close();
  assert.equal(await cancelled, null);
  assert.equal(calls.length, 2);
  parent.close();
  clearWindowContext(id);
}
