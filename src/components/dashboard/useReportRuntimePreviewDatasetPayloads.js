import React from "react";
import {reportDatasetReadContextIdentity} from "./reportBuilderConcurrentRead.js";
import {scheduleReportDataset} from './reportDatasetScheduler.js';

import { isDeferredCacheHitEnvelope } from "../../reporting/dataEnvelopeModel.js";
import {
  isReportDatasetMCPSource,
  normalizeReportDatasetCapabilities,
  normalizeReportDatasetSource,
} from "../../reporting/reportDatasetSourceModel.js";
import { resolveReportBuilderDatasetPreviewFetcher } from "./reportBuilderDataSourceFetch.js";
import {
  buildReportRuntimePreviewFreshnessError,
  resolveReportRuntimePreviewFreshnessRecovery,
} from "./reportRuntimePreviewFreshnessRecovery.js";

function normalizeString(value = "") {
  return String(value || "").trim();
}

function cloneValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function canContinueDatasetPayloadLifecycle(shouldContinue = null) {
  return typeof shouldContinue !== "function" || shouldContinue() === true;
}

function buildDatasetDiagnostic({
  code = "",
  message = "",
  suggestedFix = "",
} = {}) {
  return {
    code: normalizeString(code) || "runtimePreviewDatasetFetchFailed",
    severity: "error",
    message: normalizeString(message) || "Runtime preview dataset fetch failed.",
    ...(normalizeString(suggestedFix) ? { suggestedFix: normalizeString(suggestedFix) } : {}),
  };
}

function buildUnavailableDatasetPayload(dataset = {}) {
  const label = normalizeString(dataset?.label || dataset?.id || dataset?.dataSourceRef || "Dataset") || "Dataset";
  return {
    rows: [],
    hasMore: false,
    diagnostics: [
      buildDatasetDiagnostic({
        code: "runtimePreviewDatasetUnavailable",
        message: `${label} could not be fetched for runtime preview because its data source handler is unavailable.`,
        suggestedFix: "Configure this data source in the current window or rebind the authored block to an available source.",
      }),
    ],
  };
}

function buildFailedDatasetPayload(dataset = {}, error = null) {
  const label = normalizeString(dataset?.label || dataset?.id || dataset?.dataSourceRef || "Dataset") || "Dataset";
  const errorText = normalizeString(error?.message || error);
  return {
    rows: [],
    hasMore: false,
    diagnostics: [
      buildDatasetDiagnostic({
        code: "runtimePreviewDatasetFetchFailed",
        message: errorText
          ? `${label} could not be fetched for runtime preview. ${errorText}`
          : `${label} could not be fetched for runtime preview.`,
      }),
    ],
  };
}

export async function fetchReportRuntimePreviewDatasetPayloadResult({
  builderContext = null,
  datasets = [],
  requestKind = "runtimePreviewDataset",
  fetcherOptions = null,
  shouldContinue = null,
  onProgress = null,
  signal = null,
} = {}) {
  const normalizedDatasets = (Array.isArray(datasets) ? datasets : [])
    .map((dataset) => (
      dataset && typeof dataset === "object" && !Array.isArray(dataset)
        ? dataset
        : null
    ))
    .filter(Boolean)
    .map((dataset) => ({
      id: normalizeString(dataset?.id),
      dataSourceRef: normalizeString(dataset?.dataSourceRef),
      request: dataset?.request && typeof dataset.request === "object" && !Array.isArray(dataset.request)
        ? cloneValue(dataset.request)
        : null,
      resultContract: dataset?.resultContract && typeof dataset.resultContract === "object" && !Array.isArray(dataset.resultContract)
        ? cloneValue(dataset.resultContract)
        : null,
      source: normalizeReportDatasetSource(dataset?.source),
      capabilities: normalizeReportDatasetCapabilities(dataset?.capabilities),
      label: normalizeString(dataset?.label || dataset?.id || dataset?.dataSourceRef),
    }))
    .filter((dataset) => dataset.id && dataset.request && (dataset.dataSourceRef || isReportDatasetMCPSource(dataset.source)));
  if (normalizedDatasets.length === 0) {
    return {
      cancelled: false,
      payloads: {},
      freshDatasetIds: [],
      freshnessFailedDatasetIds: [],
      error: null,
    };
  }
  const progress = {total: normalizedDatasets.length, completed: 0, running: 0, failed: 0, activeLabel: ""};
  const activeLabels = new Map();
  const publishProgress = () => {
    if (!signal?.aborted && canContinueDatasetPayloadLifecycle(shouldContinue)) onProgress?.({...progress});
  };
  publishProgress();
  const group = Symbol('report datasets');
  const entries = await Promise.all(
    normalizedDatasets.map((dataset) => scheduleReportDataset(async () => {
      if (!canContinueDatasetPayloadLifecycle(shouldContinue)) return [dataset.id, null, false, null, true];
      const activeKey = Symbol(dataset.id);
      progress.running++;
      activeLabels.set(activeKey, dataset.label || dataset.id);
      progress.activeLabel = activeLabels.values().next().value || "";
      publishProgress();
      try {
        const resolvedFetcher = resolveReportBuilderDatasetPreviewFetcher(
          builderContext,
          dataset,
          fetcherOptions && typeof fetcherOptions === "object" && !Array.isArray(fetcherOptions)
            ? fetcherOptions
            : {},
        );
        if (!resolvedFetcher?.fetcher || typeof resolvedFetcher?.resolveResult !== "function") {
          progress.failed++;
          return [dataset.id, buildUnavailableDatasetPayload(dataset), true];
        }
        const fetchDatasetBody = () => resolvedFetcher.fetcher({
          parameters: dataset.request,
          requestKind,
          ...(signal ? {signal} : {}),
        });
        let body = await fetchDatasetBody();
        let recoveryPlan = resolveReportRuntimePreviewFreshnessRecovery({
          deferred: isDeferredCacheHitEnvelope(body),
          requestKey: dataset.id,
        });
        if (recoveryPlan.action === "retry") {
          if (!canContinueDatasetPayloadLifecycle(shouldContinue)) {
            return [dataset.id, null, false, null, true];
          }
          body = await fetchDatasetBody();
          recoveryPlan = resolveReportRuntimePreviewFreshnessRecovery({
            deferred: isDeferredCacheHitEnvelope(body),
            requestKey: dataset.id,
            recoveryState: recoveryPlan.recoveryState,
          });
        }
        if (recoveryPlan.action === "fail") {
          throw buildReportRuntimePreviewFreshnessError({
            requestKey: dataset.id,
            scope: `runtime preview dataset ${dataset.label || dataset.id}`,
          });
        }
        const resolvedPayload = resolvedFetcher.resolveResult(body);
        return [dataset.id, {
          rows: Array.isArray(resolvedPayload?.rows) ? resolvedPayload.rows : [],
          hasMore: resolvedPayload?.hasMore === true,
          diagnostics: [],
        }, !isDeferredCacheHitEnvelope(body)];
      } catch (error) {
        progress.failed++;
        const freshnessError = error?.code === "runtimePreviewFreshnessUnavailable" ? error : null;
        return [
          dataset.id,
          buildFailedDatasetPayload(dataset, error),
          !freshnessError,
          freshnessError,
          false,
        ];
      } finally {
        progress.running--;
        progress.completed++;
        activeLabels.delete(activeKey);
        progress.activeLabel = activeLabels.values().next().value || "";
        publishProgress();
      }
    }, {signal,group}).catch(error => {
      if (signal?.aborted || !canContinueDatasetPayloadLifecycle(shouldContinue)) return [dataset.id,null,false,null,true];
      throw error;
    })),
  );
  const cancelled = entries.some(([, , , , entryCancelled]) => entryCancelled === true);
  if (cancelled) {
    return {
      cancelled: true,
      payloads: {},
      freshDatasetIds: [],
      freshnessFailedDatasetIds: [],
      error: null,
    };
  }
  return {
    cancelled: false,
    payloads: Object.fromEntries(entries.map(([datasetId, payload]) => [datasetId, payload])),
    freshDatasetIds: entries
      .filter(([, payload, fresh]) => fresh === true
        && !(payload?.diagnostics || []).some(diagnostic => diagnostic?.severity === "error"))
      .map(([datasetId]) => datasetId),
    freshnessFailedDatasetIds: entries
      .filter(([, , , freshnessError]) => !!freshnessError)
      .map(([datasetId]) => datasetId),
    error: entries.map(([, , , error]) => error).find(Boolean)
      || entries.flatMap(([, payload]) => payload?.diagnostics || [])
        .find(diagnostic => diagnostic?.severity === "error")
      || null,
  };
}

export async function fetchReportRuntimePreviewDatasetPayloads(options = {}) {
  const result = await fetchReportRuntimePreviewDatasetPayloadResult(options);
  return result.payloads;
}

export function buildIdleReportRuntimePreviewDatasetPayloadState() {
  return {
    requestKey: "",
    freshResultRequestKey: "",
    freshDatasetIds: [],
    loading: false,
    payloads: {},
    error: null,
  };
}

export function buildPendingReportRuntimePreviewDatasetPayloadState({
  requestKey = "",
  currentState = null,
} = {}) {
  const currentPayloads = currentState?.payloads
    && typeof currentState.payloads === "object"
    && !Array.isArray(currentState.payloads)
    ? cloneValue(currentState.payloads)
    : {};
  return {
    requestKey: normalizeString(requestKey),
    freshResultRequestKey: "",
    freshDatasetIds: [],
    loading: true,
    payloads: currentPayloads,
    error: null,
  };
}

export function buildResolvedReportRuntimePreviewDatasetPayloadState({
  requestKey = "",
  payloads = {},
  freshDatasetIds = [],
  freshnessFailedDatasetIds = [],
  currentState = null,
  error = null,
} = {}) {
  const normalizedRequestKey = normalizeString(requestKey);
  const incomingPayloads = payloads && typeof payloads === "object" && !Array.isArray(payloads)
    ? payloads
    : {};
  const currentPayloads = currentState?.payloads
    && typeof currentState.payloads === "object"
    && !Array.isArray(currentState.payloads)
    ? currentState.payloads
    : {};
  const freshnessFailedDatasetIdSet = new Set(
    (Array.isArray(freshnessFailedDatasetIds) ? freshnessFailedDatasetIds : [])
      .map(normalizeString)
      .filter(Boolean),
  );
  const normalizedPayloads = Object.fromEntries(
    Object.entries(incomingPayloads).map(([datasetId, payload]) => {
      const normalizedDatasetId = normalizeString(datasetId);
      const currentPayload = currentPayloads?.[normalizedDatasetId];
      if (freshnessFailedDatasetIdSet.has(normalizedDatasetId)
        && currentPayload
        && typeof currentPayload === "object"
        && !Array.isArray(currentPayload)) {
        return [normalizedDatasetId, {
          ...cloneValue(currentPayload),
          diagnostics: Array.isArray(payload?.diagnostics)
            ? cloneValue(payload.diagnostics)
            : [],
        }];
      }
      return [normalizedDatasetId, cloneValue(payload)];
    }),
  );
  const datasetIds = Object.keys(normalizedPayloads).map(normalizeString).filter(Boolean);
  const freshDatasetIdSet = new Set(
    (Array.isArray(freshDatasetIds) ? freshDatasetIds : [])
      .map(normalizeString)
      .filter((datasetId) => datasetIds.includes(datasetId)),
  );
  const allDatasetResultsFresh = datasetIds.length > 0
    && datasetIds.every((datasetId) => freshDatasetIdSet.has(datasetId));
  return {
    requestKey: normalizedRequestKey,
    freshResultRequestKey: allDatasetResultsFresh ? normalizedRequestKey : "",
    freshDatasetIds: datasetIds.filter((datasetId) => freshDatasetIdSet.has(datasetId)),
    loading: false,
    payloads: normalizedPayloads,
    error,
  };
}

export async function executeReportRuntimePreviewDatasetPayloadFetchLifecycle({
  builderContext = null,
  datasets = [],
  requestKind = "runtimePreviewDataset",
  requestKey = "",
  fetcherOptions = null,
  getCurrentState = null,
  shouldContinue = null,
  applyState = null,
  onProgress = null,
  signal = null,
} = {}) {
  const result = await fetchReportRuntimePreviewDatasetPayloadResult({
    builderContext,
    datasets,
    requestKind,
    fetcherOptions,
    shouldContinue,
    onProgress,
    signal,
  });
  if (result.cancelled || !canContinueDatasetPayloadLifecycle(shouldContinue)) {
    return { cancelled: true, nextState: null };
  }
  const currentState = typeof getCurrentState === "function" ? getCurrentState() : null;
  const nextState = buildResolvedReportRuntimePreviewDatasetPayloadState({
    requestKey,
    payloads: result.payloads,
    freshDatasetIds: result.freshDatasetIds,
    freshnessFailedDatasetIds: result.freshnessFailedDatasetIds,
    currentState,
    error: result.error || null,
  });
  if (!canContinueDatasetPayloadLifecycle(shouldContinue)) {
    return { cancelled: true, nextState: null };
  }
  if (typeof applyState === "function") {
    applyState(nextState);
  }
  return { cancelled: false, nextState };
}

export function resolveFreshReportRuntimePreviewPrimaryDatasetPayload({
  state = null,
  expectedRequestKey = "",
  primaryDatasetId = "",
} = {}) {
  const normalizedExpectedRequestKey = normalizeString(expectedRequestKey);
  const normalizedPrimaryDatasetId = normalizeString(primaryDatasetId);
  if (!normalizedExpectedRequestKey
    || !normalizedPrimaryDatasetId
    || normalizeString(state?.requestKey) !== normalizedExpectedRequestKey
    || !(Array.isArray(state?.freshDatasetIds)
      && state.freshDatasetIds.map(normalizeString).includes(normalizedPrimaryDatasetId))) {
    return null;
  }
  const payload = state?.payloads?.[normalizedPrimaryDatasetId];
  return payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload
    : null;
}

export function resolveReportRuntimePreviewDatasetResultFreshness({
  state = null,
  expectedRequestKey = "",
  datasetIds = [],
  fallbackFreshDatasetIds = [],
} = {}) {
  const normalizedExpectedRequestKey = normalizeString(expectedRequestKey);
  const requiredDatasetIds = (Array.isArray(datasetIds) ? datasetIds : [])
    .map(normalizeString)
    .filter(Boolean);
  if (!normalizedExpectedRequestKey
    || normalizeString(state?.requestKey) !== normalizedExpectedRequestKey
    || requiredDatasetIds.length === 0) {
    return false;
  }
  const freshDatasetIds = new Set([
    ...(Array.isArray(state?.freshDatasetIds) ? state.freshDatasetIds : []),
    ...(Array.isArray(fallbackFreshDatasetIds) ? fallbackFreshDatasetIds : []),
  ].map(normalizeString).filter(Boolean));
  return requiredDatasetIds.every((datasetId) => freshDatasetIds.has(datasetId));
}

export function shouldStartReportRuntimePreviewDatasetFetch({state, requestKey, activeRequestKey} = {}) {
  return state?.requestKey !== requestKey
    || (state?.loading === true && activeRequestKey !== requestKey);
}

export function useReportRuntimePreviewDatasetPayloads({
  enabled = false,
  builderContext = null,
  datasets = [],
  requestKey = "",
  fetcherOptions = null,
  retainResolvedRequests = false,
  retentionScopeKey = "",
} = {}) {
  const [state, setState] = React.useState(buildIdleReportRuntimePreviewDatasetPayloadState);
  const [progress, setProgress] = React.useState(null);
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const mountedRef = React.useRef(true);
  const builderContextRef = React.useRef(builderContext);
  builderContextRef.current = builderContext;
  const datasetsRef = React.useRef(datasets);
  datasetsRef.current = datasets;
  const fetcherOptionsRef = React.useRef(fetcherOptions);
  fetcherOptionsRef.current = fetcherOptions;
  // A mounted tabbed report may revisit a completed section under the same
  // exact request. Keep only a few results within this component's lifetime;
  // manual refresh and scope changes produce different request keys.
  const resolvedRequestsRef = React.useRef(new Map());
  const retainedScopeRef = React.useRef(null);
  const retentionIdentity = JSON.stringify([retentionScopeKey, fetcherOptions?.concurrentRequestScope,
    reportDatasetReadContextIdentity(builderContext), builderContext?.identity?.actorRef]);
  const retentionTransport = builderContext?.handlers?.reportBuilderPreview?.fetchByRef;
  const datasetIdentities = new Map((Array.isArray(datasets) ? datasets : []).map(dataset => [dataset.id, JSON.stringify([
    dataset.id, dataset.dataSourceRef, dataset.request, dataset.resultContract, dataset.source, dataset.capabilities,
  ])]));
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const normalizedRequestKey = normalizeString(requestKey)
    || JSON.stringify(
      (Array.isArray(datasets) ? datasets : [])
        .map((dataset) => ({
          id: normalizeString(dataset?.id),
          dataSourceRef: normalizeString(dataset?.dataSourceRef),
          request: dataset?.request || null,
          resultContract: dataset?.resultContract || null,
          source: dataset?.source || null,
          capabilities: dataset?.capabilities || null,
        })),
    );
  const lifecycleGenerationRef = React.useRef(0);
  const activeRequestKeyRef = React.useRef("");
  const currentRequestKeyRef = React.useRef(normalizedRequestKey);
  currentRequestKeyRef.current = normalizedRequestKey;

  React.useEffect(() => {
    const hasDatasets = Array.isArray(datasetsRef.current) && datasetsRef.current.length > 0;
    if (!enabled || !hasDatasets || !builderContextRef.current || !normalizedRequestKey) {
      lifecycleGenerationRef.current += 1;
      activeRequestKeyRef.current = "";
      if (stateRef.current.loading || Object.keys(stateRef.current.payloads || {}).length > 0 || stateRef.current.requestKey) {
        setState(buildIdleReportRuntimePreviewDatasetPayloadState());
      }
      setProgress(null);
      return undefined;
    }
    const scope = retainedScopeRef.current;
    const scopeChanged = !scope || scope.identity !== retentionIdentity || scope.owner !== builderContextRef.current || scope.transport !== retentionTransport;
    if (scopeChanged) {
      resolvedRequestsRef.current.clear();
      retainedScopeRef.current = {identity: retentionIdentity, owner: builderContextRef.current, transport: retentionTransport};
    }
    let compatible;
    if (retainResolvedRequests) {
      const retained = resolvedRequestsRef.current;
      compatible = [...retained.values()].at(-1);
      const exact = retained.get(normalizedRequestKey);
      // Prefer the newest compatible result. An earlier exact tab entry
      // can predate the completion of other sections in this same run.
      const matched = (retentionScopeKey && [...retained.values()].reverse().find(entry =>
        [...datasetIdentities].every(([id, identity]) => entry.identities.get(id) === identity))) || exact;
      if (matched?.state?.freshResultRequestKey) {
        const previous = {...matched.state, requestKey: normalizedRequestKey, freshResultRequestKey: normalizedRequestKey};
        if (stateRef.current.requestKey !== normalizedRequestKey || stateRef.current.loading) setState(previous);
        setProgress(null);
        return undefined;
      }
    }
    if (!scopeChanged && !shouldStartReportRuntimePreviewDatasetFetch({
      state: stateRef.current,
      requestKey: normalizedRequestKey,
      activeRequestKey: activeRequestKeyRef.current,
    })) {
      return undefined;
    }
    // A newly opened section can share some, but not all, of the
    // previously resolved datasets. The merge below retains the other reads.
    const pendingDatasets = compatible && retentionScopeKey
      ? datasetsRef.current.filter(dataset => compatible.identities.get(dataset.id) !== datasetIdentities.get(dataset.id))
      : datasetsRef.current;
    const requestGeneration = lifecycleGenerationRef.current + 1;
    lifecycleGenerationRef.current = requestGeneration;
    activeRequestKeyRef.current = normalizedRequestKey;
    let cancelled = false;
    const controller = new AbortController();
    const startedAt = Date.now();
    setState(buildPendingReportRuntimePreviewDatasetPayloadState({
      requestKey: normalizedRequestKey,
      currentState: stateRef.current,
    }));
    const shouldContinue = () => !cancelled
      && !controller.signal.aborted
      && mountedRef.current
      && currentRequestKeyRef.current === normalizedRequestKey
      && lifecycleGenerationRef.current === requestGeneration;
    void executeReportRuntimePreviewDatasetPayloadFetchLifecycle({
      builderContext: builderContextRef.current,
      datasets: pendingDatasets,
      fetcherOptions: fetcherOptionsRef.current,
      requestKey: normalizedRequestKey,
      getCurrentState: () => stateRef.current,
      shouldContinue,
      signal: controller.signal,
      onProgress: (next) => {
        if (shouldContinue()) setProgress({...next, startedAt});
      },
      applyState: (nextState) => {
        if (shouldContinue()) {
          if (retainResolvedRequests && nextState?.freshResultRequestKey === normalizedRequestKey && !nextState.error) {
            if (retentionScopeKey && compatible) {
              nextState = {...nextState,
                payloads: {...compatible.state.payloads, ...nextState.payloads},
                freshDatasetIds: [...new Set([...compatible.state.freshDatasetIds, ...nextState.freshDatasetIds])],
              };
            }
            const retained = resolvedRequestsRef.current;
            retained.delete(normalizedRequestKey);
            retained.set(normalizedRequestKey, {state:{...nextState,payloads:cloneValue(nextState.payloads)},
              identities:new Map([...(compatible?.identities || []),...datasetIdentities])});
            if (retained.size > 8) retained.delete(retained.keys().next().value);
          }
          setState(nextState);
        }
      },
    }).catch((error) => {
      if (shouldContinue()) {
        setState(buildResolvedReportRuntimePreviewDatasetPayloadState({
          requestKey: normalizedRequestKey,
          payloads: stateRef.current.payloads,
          currentState: stateRef.current,
          error,
        }));
      }
    }).finally(() => {
      if (lifecycleGenerationRef.current === requestGeneration) {
        activeRequestKeyRef.current = "";
      }
    });
    return () => {
      cancelled = true;
      controller.abort();
      if (lifecycleGenerationRef.current === requestGeneration) {
        activeRequestKeyRef.current = "";
      }
    };
  }, [enabled, normalizedRequestKey, retainResolvedRequests, retentionIdentity, builderContext, retentionTransport]);

  return React.useMemo(() => ({...state, progress: state.loading ? progress : null}), [state, progress]);
}
