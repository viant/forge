import assert from 'node:assert/strict';

import {
  activeWindows,
  getControlSignal,
  getDialogSignal,
  selectedTabId,
  selectedWindowId,
  getFormSignal,
  getMetadataSignal,
  getInputSignal,
  getViewSignal,
  restoreWindowsFromSnapshot,
} from '../store/signals.js';

import { buildUISnapshot, snapshotForRestore } from './snapshot.js';

// A caller-bound form cannot replay its opening action without the original
// arguments. An independent dialog in the same window can still be resumed.
{
  const windowId = 'workspace';
  activeWindows.value = [{windowId, windowKey: 'example'}];
  getMetadataSignal(windowId).value = {dialogs: [{id: 'create'}, {id: 'help'}]};
  const form = () => getDialogSignal(windowId + 'Dialogcreate');
  const help = () => getDialogSignal(windowId + 'Dialoghelp');
  const args = {parentId: 92};
  form().value = {open: true, args};
  help().value = {open: true, args: {}};
  const current = buildUISnapshot();
  const captured = snapshotForRestore(buildUISnapshot({includeDialogArgs: true}));
  const restore = snapshotForRestore(current);
  assert.equal(current.windows[0].dialogs[0].open, true);
  assert.equal(current.windows[0].semanticContext.dialogs[0].open, true);
  assert.equal(form().peek().open, true);
  assert.equal(restore.windows[0].dialogs[0].args, undefined);
  restoreWindowsFromSnapshot(JSON.parse(JSON.stringify(restore)));
  assert.equal(form().peek().open, false);
  assert.equal(help().peek().open, true);
  restoreWindowsFromSnapshot(JSON.parse(JSON.stringify(captured)));
  assert.equal(form().peek().open, true);
  assert.deepEqual(form().peek().args, args);
}

function resetSignals() {
  activeWindows.value = [];
  selectedTabId.value = null;
  selectedWindowId.value = null;
}

resetSignals();

activeWindows.value = [
  {
    windowId: 'W1',
    windowKey: 'files',
    windowTitle: 'Files',
    presentation: 'hosted',
    region: 'chat.top',
    workspaceSharePct: 72,
    workspaceMinHeight: 500,
    navigation: { label: 'Reports', icon: 'chart' },
    navigationTrail: [{ windowId: 'list', windowKey: 'advertiserList', windowTitle: 'Advertisers' }],
    workspaceCollapsed: true,
    parentKey: 'root',
    inTab: true,
    inlineMetadataExplicit: true,
  },
];
selectedTabId.value = 'W1';
selectedWindowId.value = 'W1';

getMetadataSignal('W1').value = {
  namespace: 'Demo',
  ns: ['demo'],
  actions: {
    code: '(() => ({ ping: () => true }))()',
    import: () => ({ demo: { ping: () => true } }),
  },
  dataSource: { fs: { selectionMode: 'single' } },
  view: {
    dataSourceRef: 'fs',
    content: {
      id: 'c1',
      type: 'container',
      dashboard: {
        reportBuilderRef: 'performance',
        reportBuilders: {
          performance: {
            label: 'Performance Reports',
            reportBuilder: {
              dataSources: [
                {
                  id: 'delivery_last_7_days',
                  dataSourceRef: 'metrics_ad_cube_report',
                  label: 'Delivery · Last 7 Days',
                  description: 'Trailing seven-day delivery.',
                  kindLabel: 'relative window',
                  capabilities: { preview: true, export: true },
                  scope: {
                    mode: 'override',
                    relativeDateRange: {
                      preset: 'last7Days',
                      startParamPath: 'filters.From',
                      endParamPath: 'filters.To',
                    },
                  },
                  columnOptions: [
                    { key: 'eventDate', label: 'Date', kind: 'dimension' },
                    { key: 'totalSpend', label: 'Spend', kind: 'measure', format: 'currency' },
                  ],
                  valueFieldOptions: [
                    { value: 'totalSpend', label: 'Spend', format: 'currency' },
                  ],
                  scopeParamOptions: [
                    {
                      value: 'orderIds',
                      label: 'Ad Order',
                      kind: 'multiSelect',
                      multiple: true,
                      paramPath: 'filters.orderIds',
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      tabs: { defaultSelectedTabId: 'deliveryTab' },
      containers: [
        { id: 'deliveryTab', title: 'Delivery' },
        { id: 'kpiTab', title: 'KPIs' },
      ],
    },
  },
  dialogs: [{ id: 'pick', title: 'Pick' }],
};

getInputSignal('W1DSfs').value = { filter: { uri: '/tmp' }, fetch: true, refresh: true };
getControlSignal('W1DSfs').value = { loading: true, error: null };
getFormSignal('W1:windowForm').value = { granularity: 'day', reportBuilderRef: 'performance' };
getViewSignal('W1').value = { tabs: { c1: 'kpiTab' } };

const snap = buildUISnapshot({ includeCollection: false, includeInlineMetadata: true });

assert.equal(snap.conversationId, null);
assert.equal(snap.selected.windowId, 'W1');
assert.equal(snap.windows.length, 1);
assert.equal(snap.windows[0].metadata.loaded, true);
assert.deepEqual(snap.windows[0].dataSources.fs.filter, { uri: '/tmp' });
assert.equal(snap.windows[0].dataSources.fs.input.fetch, false);
assert.equal(snap.windows[0].dataSources.fs.input.refresh, false);
assert.equal(snap.windows[0].dataSources.fs.control.loading, false);
assert.equal(snap.windows[0].dialogs[0].id, 'pick');
assert.equal(snap.windows[0].windowForm.granularity, 'day');
assert.equal(snap.windows[0].viewState.tabs.c1, 'kpiTab');
assert.deepEqual(snap.windows[0].semanticContext.tabs, [{containerId:'c1',tabId:'kpiTab'}]);
assert.equal(snap.windows[0].semanticContext.version, 1);
assert.equal(typeof snap.windows[0].semanticContext.revision, 'number');
assert.equal(snap.windows[0].presentation, 'hosted');
assert.equal(snap.windows[0].region, 'chat.top');
assert.equal(snap.windows[0].workspaceSharePct, 72);
assert.equal(snap.windows[0].workspaceMinHeight, 500);
assert.deepEqual(snap.windows[0].navigation, { label: 'Reports', icon: 'chart' });
assert.deepEqual(snap.windows[0].navigationTrail, [{ windowId: 'list', windowKey: 'advertiserList', windowTitle: 'Advertisers' }]);
assert.equal(snap.windows[0].workspaceCollapsed, true);
assert.equal(snap.windows[0].parentKey, 'root');
assert.equal(snap.windows[0].inlineMetadataExplicit, true);
assert.equal(snap.windows[0].inlineMetadata.namespace, 'Demo');
assert.equal(snap.windows[0].inlineMetadata.actions.code, '(() => ({ ping: () => true }))()');
assert.equal('import' in snap.windows[0].inlineMetadata.actions, false);
assert.deepEqual(snap.windows[0].metadata.view.tabs, [
  { containerId: 'c1', tabId: 'deliveryTab', title: 'Delivery' },
  { containerId: 'c1', tabId: 'kpiTab', title: 'KPIs' },
]);
assert.deepEqual(snap.windows[0].metadata.view.controls, []);
assert.equal(snap.windows[0].metadata.reportBuilder.builderRef, 'performance');
assert.equal(
  snap.windows[0].metadata.reportBuilder.authoringContract,
  'Use dataSources[].id as report block datasetRef. dataSources[].dataSourceRef is the underlying execution source. Dataset scope mode inherit follows the active report filters; relativeDateRange overrides them with its declared window.',
);
assert.deepEqual(snap.windows[0].metadata.reportBuilder.dataSources, [
  {
    id: 'delivery_last_7_days',
    dataSourceRef: 'metrics_ad_cube_report',
    label: 'Delivery · Last 7 Days',
    description: 'Trailing seven-day delivery.',
    kindLabel: 'relative window',
    capabilities: { preview: true, export: true },
    scope: {
      mode: 'override',
      relativeDateRange: {
        preset: 'last7Days',
        startParamPath: 'filters.From',
        endParamPath: 'filters.To',
      },
    },
    fields: [
      {
        key: 'eventDate',
        label: 'Date',
        kind: 'dimension',
        format: null,
        required: undefined,
        multiple: undefined,
        paramPath: null,
        startParamPath: null,
        endParamPath: null,
      },
      {
        key: 'totalSpend',
        label: 'Spend',
        kind: 'measure',
        format: 'currency',
        required: undefined,
        multiple: undefined,
        paramPath: null,
        startParamPath: null,
        endParamPath: null,
      },
    ],
    scopeParams: [
      {
        key: 'orderIds',
        label: 'Ad Order',
        kind: 'multiSelect',
        format: null,
        required: undefined,
        multiple: true,
        paramPath: 'filters.orderIds',
        startParamPath: null,
        endParamPath: null,
      },
    ],
  },
]);

activeWindows.value = [{windowId: 'W2', windowKey: 'advertiser', windowTitle: 'Advertiser', inTab: true}];
getMetadataSignal('W2').value = {
  authorizationSnapshot: {resources: {'95420': {id: 95420}}},
  view: {content: {id: 'protected'}},
};
const registeredSnapshot = buildUISnapshot({includeInlineMetadata: true});
assert.equal(registeredSnapshot.windows[0].inlineMetadata, undefined, 'registered windows must refetch metadata and authorization after restore');
assert.equal(registeredSnapshot.windows[0].inlineMetadataExplicit, false);

resetSignals();

activeWindows.value = [{windowId: 'W1', windowKey: 'list'}];
getMetadataSignal('W1').value = {
  dataSource: { all: {}, starred: {} },
  view: {content: {containers: [{
    id: 'list', dataSourceRefSelector: 'mode', dataSourceRefs: {all: 'all', starred: 'starred'},
    table: {toolbar: {items: [{id: 'nameSearch', type: 'quickSearch', properties: {field: 'Name', label: 'Advertiser contains'}}]}},
  }]}},
};
getFormSignal('W1:windowForm').value = {mode: 'starred'};
const browse = buildUISnapshot({includeMetadata: true});
assert.deepEqual(browse.windows[0].metadata.view.controls, [{
  id: 'nameSearch', label: 'Advertiser contains', type: 'quickSearch', scope: 'filter',
  dataSourceRef: 'starred', bindingPath: null, dataField: 'Name', options: undefined,
}]);
console.log('Toolbar quick searches expose their active datasource and filter field');

{
  const windowId = 'report-filter-roundtrip', windowKey = 'report://example/orders';
  const applied = Array.from({length: 120}, (_,i) => i + 1);
  const draft = Array.from({length: 137}, (_,i) => i + 500);
  activeWindows.value = [{windowId, windowKey, parameters: {ids: applied}}];
  const shared = {nested:['[MaxDepth]'], valueOf:'user filter'};
  getViewSignal(windowId).value = {report:{
    resourceUri:windowKey, filterFingerprint:'scope-v1',
    parameters:{ids:applied}, draftParameters:{ids:draft, first:shared, second:shared, localStateOwner:'private'},
  }};
  const diagnostic = buildUISnapshot();
  const win = diagnostic.windows[0];
  assert.equal(win.viewState.report.parameters.ids.items.length,100);
  assert.equal(win.viewState.report.draftParameters.ids.items.length,100);
  assert.equal(win.reportRestoreInputs,undefined);
  const transport = JSON.parse(JSON.stringify(snapshotForRestore(diagnostic)));
  assert.deepEqual(transport.windows[0].viewState,JSON.parse(JSON.stringify(win.viewState)));
  assert.ok(!JSON.stringify(transport).includes('"localStateOwner"'));
  restoreWindowsFromSnapshot(transport);
  const restored = getViewSignal(windowId).peek().report;
  assert.equal(restored.filterFingerprint,'scope-v1');
  assert.deepEqual(restored.parameters,{ids:applied});
  assert.deepEqual(restored.draftParameters,{ids:draft,first:shared,second:shared});
  assert.deepEqual(activeWindows.peek()[0].parameters,{ids:applied});
}

{
  const windowId = 'loading-report';
  const windowKey = 'report://example/upcoming';
  const ids = Array.from({length: 126}, (_, i) => 100 + i);
  activeWindows.value = [{windowId, windowKey, parameters: {ids}}];
  const diagnostic = buildUISnapshot();
  assert.equal(diagnostic.windows[0].parameters.ids.items.length, 100);
  const saved = JSON.parse(JSON.stringify(snapshotForRestore(diagnostic)));
  restoreWindowsFromSnapshot(saved);
  assert.deepEqual(activeWindows.peek()[0].parameters.ids, ids,
    'launch selections survive reload while the report definition is loading');

  // An older snapshot can arrive after a replacement reused the same slot.
  activeWindows.value = [{windowId, windowKey: 'report://example/replacement', parameters: {ids: [9]}}];
  assert.equal(snapshotForRestore(diagnostic).windows[0].reportRestoreInputs, undefined);
}

{
  const windowId = 'sensitive-draft';
  const draftId = `${windowId}DSdraft`;
  const draftValue = 'synthetic-draft-value';
  const requestValue = 'synthetic-request-value';
  activeWindows.value = [{windowId, windowKey: 'fixture'}];
  getMetadataSignal(windowId).value = {
    dataSource: {draft: {}},
    view: {content: {id: 'fixture'}},
    dialogs: [{id: 'create', content: {items: [{
      id: 'credential', type: 'password', dataField: 'security.initialPassword',
    }]}}],
  };
  getFormSignal(draftId).value = {security: {initialPassword: draftValue, username: 'fixture-user'}};
  getInputSignal(draftId).value = {parameters: {data: [{InitialPassword: requestValue, username: 'fixture-user'}]}};
  const window = buildUISnapshot().windows[0];
  assert.deepEqual(window.dataSources.draft.form, {security: {username: 'fixture-user'}});
  assert.deepEqual(window.dataSources.draft.input.parameters, {data: [{username: 'fixture-user'}]});
  assert.equal(getFormSignal(draftId).peek().security.initialPassword, draftValue);
  assert.equal(getInputSignal(draftId).peek().parameters.data[0].InitialPassword, requestValue);
}

{
  const windowId = 'sensitive-report';
  const windowKey = 'report://example/sensitive';
  const ids = Array.from({length: 120}, (_, i) => i + 1);
  const parameters = {ids, accessValue: 'synthetic-report-credential'};
  activeWindows.value = [{windowId, windowKey, parameters}];
  getMetadataSignal(windowId).value = {view: {content: {items: [{id: 'accessValue', sensitive: true}]}}};
  getViewSignal(windowId).value = {report: {resourceUri: windowKey, parameters}};
  const window = snapshotForRestore(buildUISnapshot()).windows[0];
  assert.deepEqual(window.reportRestoreInputs.parameters, {ids});
  assert.deepEqual(window.reportRestoreInputs.launchParameters, {ids});
}
