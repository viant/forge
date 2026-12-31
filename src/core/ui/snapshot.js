import {listRegisteredControlActions} from './controlActions.js';
import {getOperationRevision} from './operationRevision.js';
import {buildSemanticUIContext} from './semanticContext.js';
import {getSensitiveStateFields, isSensitiveControl} from './sensitiveFields.js';
import {snapshotWindowResourceLocator} from '../../runtime/windowResourceLocator.js';
import {
  activeWindows,
  selectedTabId,
  selectedWindowId,
  getMetadataSignal,
  getInputSignal,
  getControlSignal,
  getFormSignal,
  getViewSignal,
  findViewSignal,
  containsSnapshotSerializationMarker,
  getSelectionSignal,
  getCollectionSignal,
  getCollectionInfoSignal,
  getMetricsSignal,
  getFormStatusSignal,
  getDialogSignal,
  findDialogSignal,
} from '../store/signals.js';

import { enableFocusTracking, getFocusedControlMeta } from './registry.js';

function toJSONValue(value, options, seen, depth) {
  const {
    maxDepth = 6,
    maxArray = 100,
    maxKeys = 200,
    maxString = 20000,
  } = options || {};

  if (depth > maxDepth) return '[MaxDepth]';
  if (value === null || value === undefined) return value;

  const type = typeof value;
  if (type === 'string') return value.length > maxString ? `${value.slice(0, maxString)}…` : value;
  if (type === 'number' || type === 'boolean') return value;
  if (type === 'bigint') return `${value}n`;
  if (type === 'function') return '[Function]';
  if (type === 'symbol') return value.toString();

  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }

  if (type !== 'object') return String(value);

  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    const truncated = value.length > maxArray;
    const items = value.slice(0, maxArray).map((v) => toJSONValue(v, options, seen, depth + 1));
    return truncated ? { items, truncated: true, total: value.length } : items;
  }

  const out = {};
  const keys = Object.keys(value);
  const truncated = keys.length > maxKeys;
  const limit = truncated ? keys.slice(0, maxKeys) : keys;
  for (const key of limit) {
    if (key === 'localStateOwner' || options?.sensitiveFields?.has(key.toLowerCase())) continue;
    out[key] = toJSONValue(value[key], options, seen, depth + 1);
  }
  if (truncated) {
    out.truncated = true;
    out.totalKeys = keys.length;
  }
  return out;
}

function safeJSON(value, options) {
  return toJSONValue(value, options, new WeakSet(), 0);
}

function toSerializableDefinition(value, seen = new WeakSet(), sensitiveFields) {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'function' || type === 'symbol' || type === 'undefined') {
    return undefined;
  }
  if (type !== 'object') return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    const items = value.map(entry => toSerializableDefinition(entry, seen, sensitiveFields)).filter(entry => entry !== undefined);
    seen.delete(value);
    return items;
  }
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'localStateOwner' || sensitiveFields?.has(key.toLowerCase())) continue;
    const next = toSerializableDefinition(entry, seen, sensitiveFields);
    if (next !== undefined) {
      result[key] = next;
    }
  }
  seen.delete(value);
  return result;
}

// Keep the diagnostic snapshot and its semantic projection intact. A reload
// must not replay onOpen with empty input when caller arguments were omitted.
export function snapshotForRestore(snapshot) {
  if (!Array.isArray(snapshot?.windows)) return snapshot;
  let liveWindows;
  return {...snapshot, windows: snapshot.windows.map(win => {
    let dialogs;
    for (let index = 0; index < win?.dialogs?.length; index++) {
      const dialog = win.dialogs[index];
      if (!dialog?.open || dialog.args !== undefined) continue;
      const args = findDialogSignal(`${win.windowId}Dialog${dialog.id}`)?.peek()?.args;
      if (args && Object.keys(args).length) {
        dialogs ||= win.dialogs.slice();
        dialogs[index] = {...dialog, open: false};
      }
    }
    if (dialogs) win = {...win, dialogs};
    if (!win?.windowKey?.startsWith('report://')) return win;
    const sensitiveFields = getSensitiveStateFields(getMetadataSignal(win.windowId).peek());
    const inputs = {};
    const summary = win.viewState?.report;
    if (summary?.resourceUri === win.windowKey) {
      const report = findViewSignal(win.windowId)?.peek()?.report;
      if (report?.resourceUri === win.windowKey) {
        const incompleteView = containsSnapshotSerializationMarker(win.viewState);
        for (const key of ['parameters', 'draftParameters']) {
          if (report[key] && (incompleteView || !summary[key] || containsSnapshotSerializationMarker(summary[key], true))) {
            inputs[key] = toSerializableDefinition(report[key], new WeakSet(), sensitiveFields);
          }
        }
      }
    }
    // Launch parameters belong to the window and exist before its report loads.
    if (containsSnapshotSerializationMarker(win.parameters, true)) {
      if (!liveWindows) liveWindows = new Map((activeWindows.peek() || []).map(w => [w.windowId, w]));
      const live = liveWindows.get(win.windowId);
      if (live?.windowKey === win.windowKey && live.parameters) {
        inputs.launchParameters = toSerializableDefinition(live.parameters, new WeakSet(), sensitiveFields);
      }
    }
    return Object.keys(inputs).length ? {...win, reportRestoreInputs: {resourceUri: win.windowKey, ...inputs}} : win;
  })};
}

export function serializeInlineMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return null;
  return toSerializableDefinition(metadata);
}

function compactReportBuilderField(option = {}) {
  const key = String(option?.key || option?.value || '').trim();
  if (!key) return null;
  return {
    key,
    label: String(option?.label || key).trim(),
    kind: String(option?.kind || '').trim() || null,
    format: String(option?.format || '').trim() || null,
    required: option?.required === true || undefined,
    multiple: option?.multiple === true || undefined,
    paramPath: String(option?.paramPath || '').trim() || null,
    startParamPath: String(option?.startParamPath || '').trim() || null,
    endParamPath: String(option?.endParamPath || '').trim() || null,
  };
}

function uniqueReportBuilderFields(options = []) {
  const seen = new Set();
  return (Array.isArray(options) ? options : [])
    .map(compactReportBuilderField)
    .filter((field) => {
      if (!field || seen.has(field.key)) return false;
      seen.add(field.key);
      return true;
    })
    .slice(0, 100);
}

function compactReportBuilderDataSource(source = {}) {
  const id = String(source?.id || '').trim();
  if (!id) return null;
  const fields = uniqueReportBuilderFields([
    ...(Array.isArray(source?.columnOptions) ? source.columnOptions : []),
    ...(Array.isArray(source?.chartFieldOptions) ? source.chartFieldOptions : []),
    ...(Array.isArray(source?.valueFieldOptions) ? source.valueFieldOptions : []),
    ...(Array.isArray(source?.secondaryFieldOptions) ? source.secondaryFieldOptions : []),
  ]);
  return {
    id,
    dataSourceRef: String(source?.dataSourceRef || '').trim() || null,
    label: String(source?.label || id).trim(),
    description: String(source?.description || '').trim() || null,
    kindLabel: String(source?.kindLabel || '').trim() || null,
    capabilities: source?.capabilities && typeof source.capabilities === 'object'
      ? safeJSON(source.capabilities, { maxDepth: 2, maxKeys: 30, maxString: 500 })
      : undefined,
    scope: source?.scope && typeof source.scope === 'object'
      ? safeJSON(source.scope, { maxDepth: 4, maxKeys: 30, maxString: 500 })
      : undefined,
    fields,
    scopeParams: uniqueReportBuilderFields(source?.scopeParamOptions),
  };
}

function getReportBuilderAuthoringCatalog(content = {}, windowForm = {}) {
  const dashboard = content?.dashboard && typeof content.dashboard === 'object'
    ? content.dashboard
    : {};
  const variants = dashboard?.reportBuilders && typeof dashboard.reportBuilders === 'object'
    ? dashboard.reportBuilders
    : {};
  const requestedRef = String(windowForm?.reportBuilderRef || '').trim();
  const defaultRef = String(dashboard?.reportBuilderRef || content?.reportBuilderRef || '').trim();
  const builderRef = requestedRef || defaultRef;
  const variant = builderRef && variants[builderRef] && typeof variants[builderRef] === 'object'
    ? variants[builderRef]
    : null;
  const config = variant?.reportBuilder
    || dashboard?.reportBuilder
    || content?.reportBuilder
    || null;
  if (!config || typeof config !== 'object') return undefined;

  const dataSources = (Array.isArray(config?.dataSources) ? config.dataSources : [])
    .map(compactReportBuilderDataSource)
    .filter(Boolean)
    .slice(0, 50);
  return {
    builderRef: builderRef || null,
    label: String(variant?.label || config?.label || content?.title || builderRef || '').trim() || null,
    authoringContract: 'Use dataSources[].id as report block datasetRef. dataSources[].dataSourceRef is the underlying execution source. Dataset scope mode inherit follows the active report filters; relativeDateRange overrides them with its declared window.',
    dataSources,
  };
}

function getWindowMetadataSummary(windowId, options) {
  try {
    const meta = getMetadataSignal(windowId).peek();
    if (!meta) return { loaded: false };

    const dataSourceRefs = Object.keys(meta.dataSource || {});
    const dialogs = Array.isArray(meta.dialogs) ? meta.dialogs : [];

    const view = meta.view || {};
    const content = view.content || {};
    const windowForm = getFormSignal(`${windowId}:windowForm`).peek() || {};
    const reportBuilder = getReportBuilderAuthoringCatalog(content, windowForm);
    const tabs = [];
    const controls = [];
    const collectTabs = (node, inheritedDataSourceRef = view.dataSourceRef || null) => {
      if (!node || typeof node !== 'object') return;
      const selectedRef = node.dataSourceRefSelector ? node.dataSourceRefs?.[windowForm[node.dataSourceRefSelector]] : null;
      const dataSourceRef = selectedRef || node.dataSourceRef || inheritedDataSourceRef;
      const items = [...(Array.isArray(node.items) ? node.items : []), ...(Array.isArray(node.table?.toolbar?.items) ? node.table.toolbar.items : [])];
      const containers = Array.isArray(node.containers) ? node.containers : [];
      for (const item of items) {
        const controlId = String(item?.id || '').trim();
        if (!controlId) continue;
        controls.push({
          id: controlId,
          label: String(item?.properties?.label || item?.label || controlId).trim(),
          type: String(item?.type || item?.widget || '').trim() || null,
          scope: String(item?.scope || (item?.type === 'quickSearch' ? 'filter' : '')).trim() || null,
          dataSourceRef,
          bindingPath: String(item?.bindingPath || item?.path || '').trim() || null,
          ...(isSensitiveControl(item) ? {sensitive: true} : {}),
          dataField: String(item?.dataField || (item?.type === 'quickSearch' ? item?.properties?.field : '') || '').trim() || null,
          options: Array.isArray(item?.options)
            ? item.options.map((option) => ({
                value: option?.value ?? null,
                label: String(option?.label || option?.value || '').trim() || null,
              }))
            : undefined,
        });
      }
      if (node.tabs && containers.length > 0) {
        for (const tab of containers) {
          const tabId = String(tab?.id || '').trim();
          if (!tabId) continue;
          tabs.push({
            containerId: String(node?.id || '').trim() || null,
            tabId,
            title: String(tab?.title || tabId).trim(),
          });
        }
      }
      for (const child of containers) {
        collectTabs(child, dataSourceRef);
      }
    };
    collectTabs(content);
    const liveTabs = listRegisteredControlActions({windowId}).filter(control=>control.type==='tabs' && Array.isArray(control.tabs));
    const liveContainers = new Set(liveTabs.map(control=>control.controlId));
    for(let i=tabs.length-1;i>=0;i--)if(liveContainers.has(tabs[i].containerId))tabs.splice(i,1);
    for(const control of liveTabs)if(control.visible && !control.disabled)for(const tab of control.tabs)tabs.push({containerId:control.controlId,...tab});

    return {
      loaded: true,
      namespace: meta.namespace || null,
      ns: meta.ns || [],
      dataSourceRefs,
      dialogs: dialogs.map((d) => ({ id: d.id, title: d.title })),
      view: {
        dataSourceRef: view.dataSourceRef || null,
        contentType: content.type || null,
        contentId: content.id || null,
        tabs,
        controls,
      },
      reportBuilder,
      raw: options?.includeMetadata ? safeJSON(meta, options) : undefined,
    };
  } catch (e) {
    return { loaded: false, error: String(e?.message || e) };
  }
}

function getDialogStates(windowId, metaSummary, options) {
  const dialogs = metaSummary?.dialogs || [];
  if (!dialogs.length) return [];

  return dialogs.map((d) => {
    const id = `${windowId}Dialog${d.id}`;
    const state = getDialogSignal(id).peek() || {};
    return {
      id: d.id,
      open: !!state.open,
      args: options?.includeDialogArgs ? safeJSON(state.args, options) : undefined,
    };
  });
}

function getDataSourceSnapshot(windowId, dataSourceRef, options) {
  const dataSourceId = `${windowId}DS${dataSourceRef}`;

  const identityKeys = getMetadataSignal(windowId).peek()?.dataSource?.[dataSourceRef]?.uniqueKey;
  const inputSnapshot = getInputSignal(dataSourceId).peek() || {};
  const controlSnapshot = getControlSignal(dataSourceId).peek() || {};
  const form = getFormSignal(dataSourceId).peek() || {};
  const selection = getSelectionSignal(dataSourceId, {}).peek();
  const collection = getCollectionSignal(dataSourceId).peek() || [];
  const collectionInfo = getCollectionInfoSignal(dataSourceId).peek() || {};
  const metrics = getMetricsSignal(dataSourceId).peek() || {};
  const formStatus = getFormStatusSignal(dataSourceId).peek() || {};
  const input = {
    ...inputSnapshot,
    fetch: false,
    refresh: false,
  };
  const control = {
    ...controlSnapshot,
    loading: false,
  };

  return {
    dataSourceRef,
    dataSourceId,
    identityFields: (Array.isArray(identityKeys) ? identityKeys : []).map(key => key?.field).filter(Boolean).slice(0, 8),
    input: safeJSON(input, options),
    filter: safeJSON(input.filter || {}, options),
    control: safeJSON(control, options),
    form: safeJSON(form, options),
    selection: safeJSON(selection, options),
    collection: options?.includeCollection ? safeJSON(collection, options) : undefined,
    collectionInfo: safeJSON(collectionInfo, options),
    metrics: safeJSON(metrics, options),
    formStatus: safeJSON(formStatus, options),
  };
}

function getInlineMetadataSnapshot(windowId, options) {
  if (!options?.includeInlineMetadata) return undefined;
  const meta = getMetadataSignal(windowId).peek();
  if (!meta || typeof meta !== 'object') return undefined;
  return serializeInlineMetadata(meta);
}

function deriveSnapshotConversationId(windows = [], selectedId = '') {
  const selectedWindowIdValue = String(selectedId || '').trim();
  const selectedWindow = windows.find((win) => String(win?.windowId || '').trim() === selectedWindowIdValue);
  const selectedConversationId = String(selectedWindow?.conversationId || '').trim();
  if (selectedConversationId) return selectedConversationId;

  const hostedWindow = windows.find((win) =>
    String(win?.conversationId || '').trim()
    && String(win?.presentation || '').trim().toLowerCase() === 'hosted'
    && String(win?.region || '').trim().toLowerCase() === 'chat.top'
  );
  const hostedConversationId = String(hostedWindow?.conversationId || '').trim();
  if (hostedConversationId) return hostedConversationId;

  const firstConversationWindow = windows.find((win) => String(win?.conversationId || '').trim());
  const firstConversationId = String(firstConversationWindow?.conversationId || '').trim();
  return firstConversationId || null;
}

/**
 * Build a JSON-safe snapshot of the current Forge UI state.
 *
 * This is intentionally "semantic" (window + data-source + dialog state),
 * not DOM-based, so it remains stable across UI refactors.
 */
export function buildUISnapshot(options = {}) {
  const windows = activeWindows.peek() || [];
  const selectedWindowIdValue = selectedWindowId.peek() || null;
  const selectedTabIdValue = selectedTabId.peek() || null;
  let focused = null;
  try {
    enableFocusTracking();
    focused = getFocusedControlMeta();
  } catch (_) {}

  const snapshot = {
    ts: Date.now(),
    conversationId: deriveSnapshotConversationId(windows, selectedWindowIdValue),
    selected: {
      windowId: selectedWindowIdValue,
      tabId: selectedTabIdValue,
    },
    focusedControl: focused || null,
    windows: windows.map((w) => {
      const metaSummary = getWindowMetadataSummary(w.windowId, options);
      const stateOptions = {...options, sensitiveFields: getSensitiveStateFields(getMetadataSignal(w.windowId).peek())};
      const dialogStates = getDialogStates(w.windowId, metaSummary, stateOptions);

      const dataSourceRefs = metaSummary.loaded ? metaSummary.dataSourceRefs : [];
      const dataSources = {};
      for (const ref of dataSourceRefs) {
        dataSources[ref] = getDataSourceSnapshot(w.windowId, ref, stateOptions);
      }

      const state = {
        windowId: w.windowId,
        windowKey: w.windowKey,
        ...snapshotWindowResourceLocator(w),
        windowTitle: w.windowTitle,
        conversationId: w.conversationId || null,
        presentation: w.presentation || null,
        region: w.region || null,
        workspaceSharePct: w.workspaceSharePct ?? null,
        workspaceMinHeight: w.workspaceMinHeight ?? null,
        workspaceObject: safeJSON(w.workspaceObject || null, stateOptions),
        navigation: safeJSON(w.navigation || null, stateOptions),
        navigationTrail: safeJSON(w.navigationTrail || null, stateOptions),
        mcpUI: safeJSON(w.mcpUI || null, stateOptions),
        workspaceCollapsed: w.workspaceCollapsed === true,
        parentKey: w.parentKey,
        parameters: safeJSON(w.parameters, stateOptions),
        windowForm: safeJSON(getFormSignal(`${w.windowId}:windowForm`).peek() || {}, stateOptions),
        viewState: safeJSON(getViewSignal(w.windowId).peek() || {}, stateOptions),
        inTab: w.inTab !== false,
        isModal: !!w.isModal,
        isMinimized: !!w.isMinimized,
        zIndex: w.zIndex ?? null,
        position: { x: w.x ?? null, y: w.y ?? null },
        size: w.size ? safeJSON(w.size, options) : undefined,
        inlineMetadata: w.inlineMetadataExplicit === true ? getInlineMetadataSnapshot(w.windowId, options) : undefined,
        inlineMetadataExplicit: w.inlineMetadataExplicit === true,
        metadata: metaSummary,
        dialogs: dialogStates,
        dataSources,
      };
      state.semanticContext = buildSemanticUIContext(state, {focusedDataSourceRef: focused?.windowId === w.windowId ? focused.dataSourceRef : metaSummary.view?.dataSourceRef});
      state.operationRevision = getOperationRevision(w.windowId);
      return state;
    }),
  };

  return snapshot;
}
