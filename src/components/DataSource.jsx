import {admitParentRead, prepareParentReaders, recordParentRead} from '../runtime/parentPreparation.js';
// DataSource.jsx
import React, {useEffect, useState} from "react";
import {recordWindowPerfPhase} from '../runtime/windowPerfPhases.js';
import {getLogger} from "../utils/logger.js";
import {batch} from '@preact/signals-react';
import {useSignals} from '@preact/signals-react/runtime';
import { extractData, isDeferredCacheHitEnvelope } from "./dataSourceExtract.js";
import {collectPagedCollection} from "./pagedCollectionAggregate.js";
import { beginDataSourceFetch, consumeDataSourceFetchRequest, reconcileRestoredPendingFetch, recoverInterruptedFetchOnMount, resolveFetchPage, shouldReplayPendingFetchOnMount, snapshotFilter, suppressRepeatedFailedFetch, withFetchedPageInfo, snapshotFetchedPageResult } from "./dataSourceFetchState.js";
import {filterSelectionScope, pageSelectionPolicy, reconcileMultiSelection, reconcileSingleSelection} from "./dataSourceSelection.js";
import {applyFetchTransform} from "./dataSourceTransform.js";
import {hasResolvedDependencies} from "./dataSourceDependencies.js";
import {isLocalCollectionBinding} from './dataSourceFetchState.js';
import {bindingFinalizationAction, dataSourceRequestId, isCurrentBindingGeneration} from "./primitives/bindingGeneration.js";
import {resourceModelRefForDataSource, unmarshalResourceCollection} from "./primitives/resourceModel.js";
import {admitReviewedWriter, reviewedWriterInput, requestedResultMode, settleDataSourceRequest, settleUnmountedDataSourceResponse} from './dataSourceRequestLifecycle.js';
import {isProtectedUpstreamDenial, isDataSourceLocalDenial} from './dataSourceAuthorization.js';
import {shouldDispatchSelectionEvent} from './selectionEventModel.js';
import {reconcileFetchForMetadataReadiness} from './dataSourceMetadataReadiness.js';
import {
    findSelectionSignal,
    protectedWindowEpoch,
    protectedDataSourceEpoch,
    clearDeniedDataSourceState,
    denyProtectedWindow,

} from "../core/index.js";

import {
    dataSourceEvents,
} from "../hooks/index.js";

import {useRef} from "react";
import {createCursorPagingSession, cursorPagingAssociation, markCompletedCursorAssociation, withPagingSize} from "../hooks/paging.js";


export {hasResolvedDependencies};

function snapshotIdentityRows(rows) {
    if (!Array.isArray(rows)) return undefined;
    return typeof structuredClone === 'function' ? structuredClone(rows) : JSON.parse(JSON.stringify(rows));
}

// Helper function to get a node by nodePath in a tree structure
function getNodeByPath(nodes, path, selfReference) {
    let node = null;
    let children = nodes;

    for (const index of path) {
        node = children[index];
        if (!node) {
            return null;
        }
        children = node[selfReference] || [];
    }
    return node;
}

function safeUniqueKey(getUniqueKeyValue, value) {
    try {
        const resolved = getUniqueKeyValue(value);
        return resolved == null ? '' : String(resolved);
    } catch (_) {
        return '';
    }
}

function stableSnapshotSignature(value) {
    try {
        return JSON.stringify(value ?? null);
    } catch (_) {
        return '';
    }
}

/**
 * DataSource props:
 *  - context
 */
export default function DataSource({context, hasScheduledFetch}) {
    useSignals();
    const log = getLogger('ds');
    try { log.debug('[mount]', { ds: context?.identity?.dataSourceRef }); } catch (_) {}
    const prevFilterRef = useRef({});
    const selectionPageRef = useRef(null);
    const cursorSessionRef = useRef(null);
    const prevQuerySig = useRef('');
    const lastResolvedParametersRef = useRef({});
    const mountedRef = useRef(true);
    const initialFetchObservationRef = useRef(true);

    const {dataSource, signals, connector, handlers, identity} = context
    const {paging, selectors} = dataSource;
    const pagingEnabled = !!paging?.enabled;
    const {input, collection, selection, collectionInfo, metrics, form, control} = signals
    const {getUniqueKeyValue, setSelected, setLoading, setError, setInactive} = handlers.dataSource
    const events = dataSourceEvents(context, dataSource);
    const notifyFetchError = (error, phase) => {
        try {
            if (events.onError && events.onError.isDefined()) {
                log.debug(`[${phase}] onError:execute`, {ds: context?.identity?.dataSourceRef});
                events.onError.execute({error});
            }
        } catch (_) {
        }
    };
    const resourceModelRef = resourceModelRefForDataSource(context, dataSource.resourceModelRef);
    const parentReader = prepareParentReaders(context.metadata)?.has(identity.dataSourceRef);
    const selectionMode = dataSource.selectionMode || 'single';
    const keyedSingleSelection = selectionMode === 'single' && !dataSource.selfReference && !!dataSource.uniqueKey?.length;
    useEffect(() => {
        recordWindowPerfPhase('datasource-mounted',context?.identity?.windowId);
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    // Ensure the upstream selection signal is always initialised with an
    // object so that downstream code can safely access `.selected` without
    // additional null-checks.
    const upstreamRef = dataSource.dataSourceRef;
    const upstreamContext = upstreamRef && context.metadata?.dataSource?.[upstreamRef]
        ? context.Context?.(upstreamRef) : null;
    const upstream = upstreamContext?.signals?.selection || (upstreamRef
        ? findSelectionSignal(identity.getDataSourceId(upstreamRef)) : null);
    const upstreamSnapshot = upstream?.value;
    const upstreamControl = upstreamContext?.signals?.control?.value;
    const projectionRef = useRef(null);
    const cloneProjection = value => value == null ? value
        : typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value));

    const handleUpstream = () => {
        const requestId = dataSourceRequestId(input.peek());
        const parentControl = upstreamContext?.signals?.control?.peek?.() || {};
        if (parentControl.loading || (parentControl.stale && !parentControl.error) || (!upstream?.peek?.()?.selected && !parentControl.loaded && !parentControl.error && !parentControl.inactive)) {
            if (!control.peek()?.loading) setLoading(true);
            return;
        }
        try {
            if (parentControl.error) throw parentControl.error;
            const payload = cloneProjection(upstream?.peek?.()?.selected);
            let {records, info, stats} = payload
                ? extractData(selectors, paging, payload)
                : {records: [], info: {}, stats: {}};
            records = unmarshalResourceCollection(records, context, resourceModelRef);
            records = applyFetchTransform(events, records);
            const currentCollection = Array.isArray(collection.peek()) ? collection.peek() : [];
            const currentSelection = selection.peek() || {};
            const parentIdentity = safeUniqueKey(upstreamContext?.handlers?.dataSource?.getUniqueKeyValue, payload);
            const parentChanged = projectionRef.current?.parentIdentity != null && projectionRef.current.parentIdentity !== parentIdentity;
            const selectedKey = safeUniqueKey(getUniqueKeyValue, currentSelection.selected);
            const retainedIndex = !parentChanged && currentSelection.selected
                ? records.findIndex(row => safeUniqueKey(getUniqueKeyValue, row) === selectedKey) : -1;
            const newDraft = projectionRef.current?.parentIdentity != null && !parentChanged
                && !currentSelection.selected && signals.formStatus?.peek?.()?.dirty === true;
            const nextRowIndex = retainedIndex >= 0 ? retainedIndex
                : (!newDraft && dataSource.autoSelect !== false && records.length ? 0 : -1);
            const nextSelected = nextRowIndex >= 0 ? records[nextRowIndex] : null;
            const signature = stableSnapshotSignature(records);
            const collectionChanged = stableSnapshotSignature(currentCollection) !== signature;
            const selectionChanged = parentChanged || Number(currentSelection.rowIndex ?? -1) !== nextRowIndex
                || safeUniqueKey(getUniqueKeyValue, currentSelection.selected) !== safeUniqueKey(getUniqueKeyValue, nextSelected);
            // Only the initiating successful save can accept normalized values.
            // Edits made after submission and drafts in sibling views survive.
            const synchronization = input.peek()?.formSynchronization;
            const acceptSavedForm = !selectionChanged && synchronization
                && stableSnapshotSignature(form.peek()) === stableSnapshotSignature(synchronization.expectedForm);
            const keepDraft = !selectionChanged && !acceptSavedForm && signals.formStatus?.peek?.()?.dirty === true;
            const draft = keepDraft ? cloneProjection(form.peek()) : null;
            if (collectionChanged) collection.value = records;
            if (stableSnapshotSignature(metrics.peek()) !== stableSnapshotSignature(stats)) metrics.value = stats;
            if (stableSnapshotSignature(collectionInfo.peek()) !== stableSnapshotSignature(info)) collectionInfo.value = info;
            if (selectionChanged || collectionChanged || acceptSavedForm) {
                setSelected({selected: nextSelected, rowIndex: nextRowIndex});
                // Advance the baseline while retaining another tab's draft.
                if (keepDraft) handlers.dataSource.setEditedFormData({values: draft});
            }
            const previous = control.peek() || {};
            if (previous.loaded !== !parentControl.inactive || previous.loading || previous.error || previous.stale !== false || previous.inactive !== !!parentControl.inactive) {
                control.value = {...previous, loaded: !parentControl.inactive, loading: false, error: null, stale: false, inactive: !!parentControl.inactive};
            }
            const notify = !parentControl.inactive && (projectionRef.current?.signature !== signature || projectionRef.current?.error || projectionRef.current?.inactive);
            projectionRef.current = {signature, parentIdentity, inactive: !!parentControl.inactive};
            flagReadDone();
            if (notify && events.onSuccess?.isDefined?.()) events.onSuccess.execute({collection: records, payload});
            settleDataSourceRequest(identity.dataSourceId, requestId, null, records, records);
        } catch (err) {
            const retainDraft = signals.formStatus?.peek?.()?.dirty === true
                && !isDataSourceLocalDenial(err, context) && !isProtectedUpstreamDenial(context, err);
            if (!retainDraft) {
                if ((collection.peek() || []).length) collection.value = [];
                if (selection.peek()?.selected || Number(selection.peek()?.rowIndex ?? -1) !== -1) setSelected({selected: null, rowIndex: -1});
            }
            const previous = control.peek() || {};
            if (previous.error !== err || previous.loading || previous.loaded) control.value = {...previous, loaded: false, loading: false, error: err};
            if (projectionRef.current?.error !== err) notifyFetchError(err, "projection");
            projectionRef.current = {...projectionRef.current, error: err};
            flagReadDone();
            settleDataSourceRequest(identity.dataSourceId, requestId, err);
        }
    };
    useEffect(() => {
        if (upstream) handleUpstream();
    }, [upstreamSnapshot, upstreamControl]);

    const fetchUpstream = cache => {
        if (cache?.bypassCache === true && upstreamContext?.handlers?.dataSource?.fetchCollection) {
            if (!control.peek()?.loading) setLoading(true);
            const completion = upstreamContext.handlers.dataSource.fetchCollection({cache, sharedRead: true});
            // Parent signal updates own propagation. Consume an optional rejected
            // completion here; its error also reaches every dependent context.
            completion?.catch?.(() => {});
        } else handleUpstream();
    };

    const inputValue = input.value || {};
    const controlValue = control.value || {};

    // Log input signal changes to help diagnose missing fetch triggers
    useEffect(() => {
        try {
            log.debug('[input changed]', { ds: context?.identity?.dataSourceRef, input: inputValue });
        } catch (_) {}
    }, [context?.identity?.dataSourceRef, inputValue, log]);

    // Watch for input.fetch or input.refresh
    useEffect(() => {
        const inputVal = inputValue || {};
        const {fetch, refresh = false} = inputVal;
        const loadingNow = !!(controlValue || {}).loading;
        const initialFetchObservation = initialFetchObservationRef.current;
        initialFetchObservationRef.current = false;
        try { log.debug('[watch] flags', { ds: context?.identity?.dataSourceRef, fetch, refresh, loading: loadingNow, input: inputVal }); } catch(_) {}
        const deferredForMetadata = reconcileFetchForMetadataReadiness(context, inputVal, controlValue);
        if (deferredForMetadata) {
            input.value = deferredForMetadata.input;
            if (deferredForMetadata.control !== controlValue) control.value = deferredForMetadata.control;
            try { log.debug('[watch] suppress fetch until current target metadata is ready', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
            return;
        }
        const restored = reconcileRestoredPendingFetch(dataSource, inputVal, controlValue);
        if (restored) {
            input.value = restored.input;
            if (restored.control !== controlValue) control.value = restored.control;
            try { log.debug('[watch] reconcile restored pending fetch', { ds: context?.identity?.dataSourceRef, replay: restored.input.fetch }); } catch(_) {}
            return;
        }
        const fetchScheduled = initialFetchObservation && loadingNow && hasScheduledFetch?.() === true;
        const recovered = recoverInterruptedFetchOnMount(dataSource, inputVal, controlValue, initialFetchObservation, fetchScheduled);
        if (recovered) {
            input.value = recovered.input;
            control.value = recovered.control;
            try { log.debug('[watch] recovered interrupted mount fetch', { ds: context?.identity?.dataSourceRef, replay: recovered.input.fetch }); } catch(_) {}
            return;
        }
        if (!fetch && !refresh) {
            try { log.debug('[watch] skip (no flags)', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
            return;
        }
        if (initialFetchObservation && fetch && !shouldReplayPendingFetchOnMount(dataSource, fetch)) {
            input.value = {
                ...input.peek(),
                fetch: false,
                refresh: false,
            };
            try { log.debug('[watch] suppress restored pending fetch', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
            return;
        }
        if (loadingNow) {
            try { log.debug('[watch] defer (loading)', { ds: context?.identity?.dataSourceRef, fetch, refresh }); } catch(_) {}
            return;
        }

        if (refresh) {
            const consumed = consumeDataSourceFetchRequest(input.peek(), "refresh");
            if (!consumed) return;
            input.value = consumed;
            if (dataSource.dataSourceRef) {
                try { log.debug('[watch] refresh: upstream branch', { ds: context?.identity?.dataSourceRef, upstream: dataSource.dataSourceRef }); } catch(_) {}
                fetchUpstream(inputVal.cache)
                return
            }
            try { log.debug('[watch] refresh: direct branch', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
            if (isLocalCollectionBinding(dataSource, context.services)) {
                void doFetchRecords();
                return;
            }
            void refreshRecords().finally(() => {
                flagReadDone();
            });
            return;
        }
        if (dataSource.dataSourceRef) {
            const consumed = consumeDataSourceFetchRequest(input.peek(), "fetch");
            if (!consumed) return;
            input.value = consumed;
            if (consumed.reviewedRequest) {
                settleDataSourceRequest(identity.dataSourceId, dataSourceRequestId(consumed),
                    new Error('A reviewed writer requires a direct datasource transport.'));
                return;
            }
            try { log.debug('[watch] fetch: upstream branch', { ds: context?.identity?.dataSourceRef, upstream: dataSource.dataSourceRef }); } catch(_) {}
            fetchUpstream(inputVal.cache)
            return
        }

        try { log.debug('[watch] fetch: direct branch', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
        const consumed = consumeDataSourceFetchRequest(input.peek(), "fetch");
        if (!consumed) return;
        input.value = consumed;
        void doFetchRecords(inputVal.appendPage === true).finally(() => {
            try { log.debug('[watch] fetch flag consumed', { ds: context?.identity?.dataSourceRef }); } catch(_) {}
        });
        return;
    }, [context?.identity?.dataSourceRef, inputValue, controlValue, dataSource, log]);

    // Fire onSelection (alias onItemSelect) when DS selection changes
    const prevSelectionKey = useRef('');
    useEffect(() => {
        try {
            const sel = selection.value || {};
            let key = 'none';
            if (dataSource.selfReference) {
                if (selectionMode === 'multi') {
                    const arr = (sel.selection || []).map(it => (it?.nodePath || []).join('/'));
                    key = `m:${arr.join('|')}`;
                } else {
                    key = `s:${(sel.nodePath || []).join('/')}`;
                }
            } else {
                if (selectionMode === 'multi') {
                    const arr = (sel.selection || []).map(rec => {
                        try { return String(getUniqueKeyValue(rec)); } catch(_) { return ''; }
                    });
                    key = `m:${arr.join('|')}`;
                } else {
                    const uid = sel && sel.selected ? (() => { try { return String(getUniqueKeyValue(sel.selected)); } catch(_) { return ''; } })() : '';
                    key = `s:${uid}#${sel.rowIndex ?? -1}`;
                }
            }
            if (key === prevSelectionKey.current) {
                return;
            }
            prevSelectionKey.current = key;

            // Only fire when there is a meaningful selection
            const hasMeaningfulSelection = shouldDispatchSelectionEvent(selectionMode, sel, {selfReference: dataSource.selfReference});
            if (!hasMeaningfulSelection) return;

            // Execute custom selection handlers if present
            if (events.onItemSelect && events.onItemSelect.isDefined()) {
                if (selectionMode === 'multi') {
                    events.onItemSelect.execute({ selection: sel.selection || [] });
                } else if (dataSource.selfReference) {
                    events.onItemSelect.execute({ selected: sel.selected || null, nodePath: sel.nodePath || null });
                } else {
                    events.onItemSelect.execute({ selected: sel.selected || null, rowIndex: sel.rowIndex ?? -1 });
                }
            }
        } catch (_) { /* ignore */ }
    }, [selection.value, selectionMode, dataSource.selfReference, events, getUniqueKeyValue]);


    function flagReadDone() {
        input.value = {
            ...input.peek(),
            fetch: false,
            refresh: false,
            invocationId: null,
            formSynchronization: null,
        };
    }


    async function refreshRecords() {
        const authorizationEpoch = protectedWindowEpoch(identity?.windowId);
        const datasetEpoch = protectedDataSourceEpoch(identity?.dataSourceId);
        const authorizationIsCurrent = () => protectedWindowEpoch(identity?.windowId) === authorizationEpoch && protectedDataSourceEpoch(identity?.dataSourceId) === datasetEpoch;
        const inputVal = input.value || {};
        let {refreshFilter, parameters} = inputVal || {};
        const hasDeps = hasResolvedDependencies(dataSource.parameters, parameters, refreshFilter, dataSource.requiredAnyParameters)
        if (!hasDeps) {
            const preservedParameters = lastResolvedParametersRef.current || {};
            if (dataSource?.preserveParametersOnMissingDependencies === true && Object.keys(preservedParameters).length > 0) {
                input.value = {
                    ...input.peek(),
                    parameters: {
                        ...((input.peek() || {}).parameters || {}),
                        ...preservedParameters,
                    },
                    fetch: false,
                    refresh: false,
                };
                setInactive(false);
            } else {
                flagReadDone()
                setInactive(true);
            }
            setLoading(false);
            return;
        } else {
            setInactive(false);
            lastResolvedParametersRef.current = { ...(parameters || {}) };
        }


        const finalFilter = {...refreshFilter};
        control.value = beginDataSourceFetch(control.peek());
        setLoading(true);
        try {
            const payload = await connector.get({
                filter: finalFilter
            })
            if (!mountedRef.current || !authorizationIsCurrent()) return;
            control.value = {...control.peek(), loaded: true, error: null, stale: false};


            let {records} = extractData(selectors, paging, payload);

            records = unmarshalResourceCollection(records, context, resourceModelRef);
            records = applyFetchTransform(events, records);

            if (records.length > 0) {
                const uid = getUniqueKeyValue(records[0]);
                let selectedIndex = selection.peek()?.rowIndex || -1
                const snapshot = collection.peek()
                if (selectedIndex >= 0 && selectedIndex < snapshot.length) {
                    if (getUniqueKeyValue(snapshot[selectedIndex]) !== uid) {
                        selectedIndex = -1
                    }
                }


                // Updated code: recursively match and update the record
                function updateRecordInSnapshot(snapshot, uid, newRecord) {
                    for (let i = 0; i < snapshot.length; i++) {


                        if (getUniqueKeyValue(snapshot[i]) === uid) {
                            if (dataSource.selfReference) {
                                snapshot[i] = {...snapshot[i], ...newRecord};
                            } else {
                                snapshot[i] = newRecord;
                            }
                            return true;
                        }
                        if (dataSource.selfReference && snapshot[i][dataSource.selfReference]) {
                            const updatedChild = updateRecordInSnapshot(
                                snapshot[i][dataSource.selfReference],
                                uid,
                                newRecord
                            );
                            if (updatedChild) {
                                return true;
                            }
                        }
                    }
                    return false;
                }

                const updated = updateRecordInSnapshot(snapshot, uid, records[0]);
                if (updated) {
                    collection.value = [...snapshot]
                    if (selectedIndex >= 0) {
                        setSelected({selected: records[0], rowIndex: selectedIndex})
                    }
                }
            }

            // Fire DS-level onSuccess if defined
            try {
                if (events.onSuccess && events.onSuccess.isDefined()) {
                    log.debug('[refreshRecords] onSuccess:execute', {ds: context?.identity?.dataSourceRef});
                    events.onSuccess.execute({
                        collection: Array.isArray(collection.peek()) ? collection.peek() : [],
                        payload
                    });
                }
            } catch (_) {
            }
        } catch (err) {
            if (!mountedRef.current || !authorizationIsCurrent()) return;
            if (isDataSourceLocalDenial(err, context)) {
                clearDeniedDataSourceState(identity.dataSourceId, err);
                notifyFetchError(err, 'refreshRecords');
                return;
            }
            if (isProtectedUpstreamDenial(context, err)) {
                denyProtectedWindow(identity.windowId, Number(err.status), err);
                return;
            }
            setError(err);
            notifyFetchError(err, 'refreshRecords');
        } finally {
            if (mountedRef.current && authorizationIsCurrent()) setLoading(false);
        }
    }


    /**
     * doFetchRecords
     *  - Merges child filter with collectDependencies
     *  - Calls connector.getRecords
     *  - Then calls postFetchHook
     */
    async function doFetchRecords(appendRequested = false) {
        const authorizationEpoch = protectedWindowEpoch(identity?.windowId);
        const datasetEpoch = protectedDataSourceEpoch(identity?.dataSourceId);
        const authorizationIsCurrent = () => protectedWindowEpoch(identity?.windowId) === authorizationEpoch && protectedDataSourceEpoch(identity?.dataSourceId) === datasetEpoch;
        try {
            log.debug('[doFetchRecords] start', {ds: context?.identity?.dataSourceRef, ts: Date.now()});
        } catch (_) {
        }
        const sharedInput = input.value || {};
        const reviewedInput = sharedInput.reviewedRequest && reviewedWriterInput(identity.dataSourceId, dataSourceRequestId(sharedInput));
        if (sharedInput.reviewedRequest && !reviewedInput) return;
        const inputVal = reviewedInput || sharedInput;
        let {page, filter = {}, parameters, sort = [], cache = null, invocationId = null, bindingGeneration = null} = inputVal || {};
        const retainedFilterScope = selectionMode === 'multi' && dataSource.selectionRetention === 'filters'
            ? filterSelectionScope(parameters) : null;
        const retainedFilterScopeIsCurrent = () => retainedFilterScope === null || selectionPageRef.current?.scope === retainedFilterScope;
        const requestPaging = withPagingSize(paging, inputVal.pageSize);
        const parentRead = parentReader && !pagingEnabled && !appendRequested && !dataSource.dataSourceRef &&
            !resourceModelRef && !events.onFetch.isDefined() && Number(page || 1) === 1 &&
            !Object.keys(filter || {}).length && !sort?.length ? admitParentRead(context, parameters) : null;

        const requestId = dataSourceRequestId(inputVal);
        const requestDataSourceId = context?.identity?.dataSourceId;
        const resultMode = requestedResultMode(requestDataSourceId, requestId);
        const orderedRecords = resultMode === 'orderedRecords' || resultMode === 'identityRecords';
        let receivedResponse = false;
        const hasDeps = hasResolvedDependencies(dataSource.parameters, parameters, filter, dataSource.requiredAnyParameters);
        if (!hasDeps) {
            const preservedParameters = lastResolvedParametersRef.current || {};
            if (dataSource?.preserveParametersOnMissingDependencies === true && Object.keys(preservedParameters).length > 0) {
                input.value = {
                    ...input.peek(),
                    parameters: {
                        ...((input.peek() || {}).parameters || {}),
                        ...preservedParameters,
                    },
                    fetch: false,
                    refresh: false,
                };
                setInactive(false);
            } else {
                settleDataSourceRequest(requestDataSourceId, requestId, new Error('Datasource dependencies are not resolved.'));
                setSelected({selected: null, rowIndex: -1});
                collection.value = [];
                flagReadDone();
                setInactive(true);
            }
            setLoading(false);
            return;
        }
        setInactive(false);
        if (retainedFilterScope !== null) {
            const selectionScopeChanged = selectionPageRef.current && !retainedFilterScopeIsCurrent();
            selectionPageRef.current = {scope: retainedFilterScope};
            if (selectionScopeChanged) setSelected({selection: []});
        }
        lastResolvedParametersRef.current = { ...(parameters || {}) };

        // ------------------------------------------------------------------
        // Compute the request signature (captures everything that influences
        // the result). If unchanged, we keep existing collection; otherwise
        // we optimistically clear.
        // ------------------------------------------------------------------
        let requestSig = JSON.stringify({filter, parameters, page, pageSize: requestPaging?.size, sort});
        const previousFailure = control.peek() || {};
        if (suppressRepeatedFailedFetch(previousFailure, requestSig, cache)) {
            flagReadDone();
            setLoading(false);
            settleDataSourceRequest(requestDataSourceId, requestId, previousFailure.error);
            return;
        }
        // const queryChanged = requestSig !== prevQuerySig.current;
        // if (queryChanged) {
        //     setSelected({selected: null, rowIndex: -1});
        //     collection.value = [];
        // } else {
        //     // No meaningful change → skip network call
        //     return Promise.resolve();
        // }

        if (pagingEnabled) {
            page = page || 1;
        }

        // A continuous list refresh always starts from its first page. Other
        // callers retain the existing replacement-page contract.
        if (!appendRequested && control.peek()?.appended === true) page = 1;
        let append = false;
        control.value = {...beginDataSourceFetch(control.peek()), appending: false};
        setLoading(true);
        try {
            page = resolveFetchPage({
                page,
                filter,
                previousFilter: prevFilterRef.current,
                pagingEnabled,
            });
            const cursorMode = pagingEnabled && String(paging?.mode || '').trim().toLowerCase() === 'cursor';
            if (cursorMode && !cursorSessionRef.current) cursorSessionRef.current = createCursorPagingSession();
            if (!cursorMode) cursorSessionRef.current = null;
            const cursorRequest = cursorMode ? cursorSessionRef.current.begin(page, cursorPagingAssociation(context, {filter, parameters, sort})) : null;
            if (cursorRequest) page = cursorRequest.page;
            requestSig = JSON.stringify({filter, parameters, page, pageSize: requestPaging?.size, sort});
            const previousRequest = prevQuerySig.current ? JSON.parse(prevQuerySig.current) : null;
            append = appendRequested && pagingEnabled && !requestPaging?.aggregate
                && pageSelectionPolicy(prevQuerySig.current, requestSig).retainMissing
                && Number(page) === Number(previousRequest?.page || 1) + 1;
            if (appendRequested && !append) {
                // A filter/parameter/size change must never append another query.
                page = 1;
                requestSig = JSON.stringify({filter, parameters, page, pageSize: requestPaging?.size, sort});
            }
            control.value = {...control.peek(), appending: append};
            prevFilterRef.current = snapshotFilter(filter);

            // 2) Merge into filter
            const finalFilter = {...filter};
            const currentSelection = {...selection.peek()};

            // 3) Perform GET
            const aggregate = requestPaging?.aggregate === true;
            if (aggregate && (!pagingEnabled || cursorMode)) {
                throw new Error('Aggregated paging requires bounded page or offset requests.');
            }
            const fetchPage = requestedPage => connector.get({
                filter: finalFilter,
                page: requestedPage,
                pageSize: requestPaging?.size,
                ...(cursorRequest ? {cursor: cursorRequest.cursor} : {}),
                inputParameters: {...(parameters || {}), ...(sort?.length ? {sort} : {})},
                cache,
                invocationId,
                ...(inputVal.reviewedRequest ? {admitWriter: () => admitReviewedWriter(requestDataSourceId, requestId)} : {}),
            });
            const collected = aggregate ? await collectPagedCollection({
                pageSize: Number(requestPaging.size),
                maxPages: Number(requestPaging.maxPages),
                fetchPage,
                extractPage: payload => extractData(selectors, requestPaging, payload),
                keyForRow: getUniqueKeyValue,
                shouldContinue: () => authorizationIsCurrent() && mountedRef.current
                    && isCurrentBindingGeneration(input.peek()?.bindingGeneration, bindingGeneration),
            }) : null;
            if (aggregate) page = 1;
            // Only a bound view may initialize an inline collection. An explicit
            // request/receipt or a writer must always go through its transport.
            const local = !requestId && !inputVal.reviewedRequest && isLocalCollectionBinding(dataSource, context.services);
            const payload = aggregate ? collected.payload : local ? {rows: []} : await fetchPage(page);
            // A reviewed writer cannot acknowledge rows returned with a transport error.
            if (reviewedInput && payload?.error) throw payload.error;
            receivedResponse = true;
            if (!authorizationIsCurrent()) return;
            if (!retainedFilterScopeIsCurrent()) {
                settleDataSourceRequest(requestDataSourceId, requestId,
                    Object.assign(new Error('Datasource scope changed.'), {code: 'request_superseded'}));
                return;
            }
            if (append && stableSnapshotSignature(snapshotFilter({filter, parameters, sort})) !== stableSnapshotSignature(snapshotFilter({filter: input.peek()?.filter || {}, parameters: input.peek()?.parameters, sort: input.peek()?.sort || []}))) {
                settleDataSourceRequest(requestDataSourceId, requestId, null, payload);
                return;
            }
            const mounted = mountedRef.current;
            if (!mounted || !isCurrentBindingGeneration(input.peek()?.bindingGeneration, bindingGeneration)) {
                if (!mounted || resultMode === 'identityRecords') {
                    // Retained writers can acknowledge only through the original raw response.
                    // Detached consumers cannot run resource models or row hooks.
                    const validAcknowledgement = !resourceModelRef && !events.onFetch?.isDefined?.() && !isDeferredCacheHitEnvelope(payload);
                    settleUnmountedDataSourceResponse(requestDataSourceId, requestId, payload, validAcknowledgement, () => {
                        const selected = aggregate ? collected : extractData(selectors, requestPaging, payload, true, true);
                        return snapshotIdentityRows(selected.selectedRows);
                    });
                } else settleDataSourceRequest(requestDataSourceId, requestId, null, payload);
                if (mounted) {
                    try { log.debug('[doFetchRecords] ignored stale binding generation', {ds: context?.identity?.dataSourceRef, bindingGeneration}); } catch (_) {}
                }
                return;
            }
            try {
                log.debug('[doFetchRecords] response', {
                    ds: context?.identity?.dataSourceRef,
                    keys: payload ? Object.keys(payload) : [],
                    type: typeof payload
                });
            } catch (_) {
            }

            let {records, info, stats, selectedRows} = aggregate
                ? collected
                : extractData(selectors, requestPaging, payload, orderedRecords, resultMode === 'identityRecords');
            // Preserve producer evidence before resource mapping, hooks or pagination change the displayed rows.
            const identityRows = resultMode === 'identityRecords' ? snapshotIdentityRows(selectedRows) : undefined;
            if (orderedRecords && isDeferredCacheHitEnvelope(payload)) throw new Error('Writer returned a deferred cache envelope.');
            if (cursorRequest) {
                info = cursorSessionRef.current.finish(cursorRequest, info);
                if (!info) return;
            }
            const deferredCacheHit = !aggregate && isDeferredCacheHitEnvelope(payload);
            if (deferredCacheHit && records.length === 0) {
                const previousRecords = Array.isArray(collection.peek()) ? collection.peek() : [];
                if (previousRecords.length > 0) {
                    records = previousRecords;
                    info = collectionInfo.peek() || info;
                    stats = metrics.peek() || stats;
                }
            }
            const fetchedPageResult = snapshotFetchedPageResult(records, requestPaging);
            records = unmarshalResourceCollection(records, context, resourceModelRef);
            if (events.onFetch.isDefined()) {
                try {
                    log.debug('[doFetchRecords] onFetch:before', {
                        ds: context?.identity?.dataSourceRef,
                        size: records.length
                    });
                } catch (_) {
                }
                records = applyFetchTransform(events, records);
                try {
                    log.debug('[doFetchRecords] onFetch:after', {
                        ds: context?.identity?.dataSourceRef,
                        size: Array.isArray(records) ? records.length : 0
                    });
                } catch (_) {
                }
            }
            const previousPageRecords = collection.peek() || [];
            if (append) {
                // Reuse the datasource's optional identity contract. Unkeyed
                // records remain valid; overlapping keyed rows update in place.
                const combined = [...previousPageRecords];
                const indices = new Map();
                combined.forEach((row, index) => {
                    const key = safeUniqueKey(getUniqueKeyValue, row);
                    if (key) indices.set(key, index);
                });
                for (const row of records) {
                    const key = safeUniqueKey(getUniqueKeyValue, row);
                    if (key && indices.has(key)) combined[indices.get(key)] = row;
                    else {
                        if (key) indices.set(key, combined.length);
                        combined.push(row);
                    }
                }
                records = combined;
            }
            collection.value = records;
            if (!append && !aggregate && !deferredCacheHit) recordParentRead(parentRead, records);

            try {
                log.debug('[doFetchRecords] set collection', {
                    ds: context?.identity?.dataSourceRef,
                    size: Array.isArray(records) ? records.length : 0
                });
            } catch (_) {
            }
            collectionInfo.value = aggregate ? info : cursorRequest ? markCompletedCursorAssociation({...info, returnedCount: append ? fetchedPageResult.returnedCount : records.length, pageSize: requestPaging?.size}, cursorRequest.signature) : withFetchedPageInfo(info, page, pagingEnabled, {
                ...fetchedPageResult,
                mode: paging?.mode,
                hasMoreSelector: paging?.dataInfoSelectors?.hasMore,
            });
            metrics.value = stats;
            control.value = { ...control.peek(), loaded: true, error: null, stale: false, failedRequestSignature: null, appended: append };
            if (selectionMode === 'multi') {
                let reconciledSelection;
                // A validated append leaves earlier rows interactive while awaiting the next page.
                // Reconcile their latest checks against the updated rows, including any refreshed fields.
                const selectionToReconcile = append || retainedFilterScope !== null ? selection.peek() : currentSelection;
                if (retainedFilterScope !== null) {
                    reconciledSelection = reconcileMultiSelection(selectionToReconcile, records, getUniqueKeyValue, {retainMissing: true});
                } else if (dataSource.selectionRetention === 'pages') {
                    const sortParameter = dataSource.sortMode === 'server' ? dataSource.sortMapping?.parameter : undefined;
                    const policy = pageSelectionPolicy(prevQuerySig.current, requestSig, sortParameter);
                    const nextSelection = policy.clear ? {selection: []} : selectionToReconcile;
                    reconciledSelection = reconcileMultiSelection(nextSelection, records, getUniqueKeyValue,
                        {retainMissing: policy.retainMissing});
                } else {
                    // Retain the existing opt-in's same-page refresh behavior:
                    // remove missing visible rows without losing off-page choices.
                    const selectionParameters = {...parameters};
                    for (const key of [paging?.parameters?.page, paging?.parameters?.size]) if (key) delete selectionParameters[key];
                    const scope = JSON.stringify({filter, parameters: selectionParameters, sort});
                    const previous = selectionPageRef.current;
                    const preserve = dataSource.selectionPreserveAcrossPages === true && pagingEnabled && previous?.scope === scope;
                    const scopedSelection = dataSource.selectionPreserveAcrossPages === true && previous && previous.scope !== scope ? {selection: []} : selectionToReconcile;
                    reconciledSelection = reconcileMultiSelection(scopedSelection, records, getUniqueKeyValue,
                        {preserveOffPage: preserve, pageChanged: previous?.page !== page, previousRecords: previousPageRecords});
                    selectionPageRef.current = {scope, page};
                }
                if (stableSnapshotSignature(selectionToReconcile?.selection) !== stableSnapshotSignature(reconciledSelection.selection)) {
                    setSelected(reconciledSelection);
                }
            } else if (keyedSingleSelection) {
                const liveSelection = selection.peek() || {};
                const formDirty = signals.formStatus?.peek?.()?.dirty === true;
                const autoSelect = dataSource.autoSelect !== false && records.length > 0;
                if (liveSelection.selected) {
                    const reconciled = reconcileSingleSelection(liveSelection, records, getUniqueKeyValue);
                    const nextSelection = reconciled.selected || !autoSelect
                        ? reconciled : {selected: records[0], rowIndex: 0};
                    const synchronization = inputVal.formSynchronization;
                    const acceptSavedForm = reconciled.selected && synchronization
                        && stableSnapshotSignature(form.peek()) === stableSnapshotSignature(synchronization.expectedForm);
                    if (acceptSavedForm || liveSelection.rowIndex !== nextSelection.rowIndex
                        || stableSnapshotSignature(liveSelection.selected) !== stableSnapshotSignature(nextSelection.selected)) {
                        const draft = reconciled.selected && formDirty && !acceptSavedForm ? form.peek() : null;
                        batch(() => {
                            setSelected(nextSelection);
                            if (draft) handlers.dataSource.setEditedFormData({values: draft});
                        });
                    }
                } else if (!formDirty && autoSelect) {
                    setSelected({selected: records[0], rowIndex: 0});
                }
            } else if (selectionMode === 'single' && currentSelection?.selected) {
                const reconciledSelection = reconcileSingleSelection(currentSelection, records, getUniqueKeyValue);
                if (
                    Number(currentSelection?.rowIndex ?? -1) !== Number(reconciledSelection.rowIndex)
                    || stableSnapshotSignature(currentSelection?.selected) !== stableSnapshotSignature(reconciledSelection.selected)
                ) {
                    setSelected(reconciledSelection);
                }
            }
            if (pagingEnabled) {
                const currentInput = input.peek() || {};
                if (!currentInput.fetch && !currentInput.refresh && Number(currentInput.page || 1) !== Number(page || 1)) {
                    input.value = {
                        ...currentInput,
                        page,
                        fetch: false,
                        refresh: false,
                    };
                }
            }

            // Mark this signature as the latest successful fetch
            prevQuerySig.current = requestSig;

            if (!keyedSingleSelection && currentSelection?.rowIndex >= 0) {
                const currentCollection = collection.peek()
                let selected = {rowIndex: -1, selected: null}
                if (currentCollection?.length > 0) {
                    let rowIndex = currentSelection.rowIndex
                    if (rowIndex >= currentCollection.length) {
                        rowIndex = currentCollection.length - 1
                    }
                    selected = {selected: currentCollection[rowIndex], rowIndex: rowIndex}
                    form.value = {...currentCollection[rowIndex]}
                }
                setSelected(selected)

            }
            // 4) Post-Fetch Hook
            else if (!keyedSingleSelection && selectionMode !== 'multi' && dataSource.autoSelect !== false && records.length > 0) {
                // Nothing was selected previously – auto-select first row
                setSelected({selected: records[0], rowIndex: 0});
                form.value = {...records[0]};
            }

            // Fire DS-level onSuccess if defined
            try {
                if (events.onSuccess && events.onSuccess.isDefined()) {
                    log.debug('[doFetchRecords] onSuccess:execute', {ds: context?.identity?.dataSourceRef});
                    events.onSuccess.execute({
                        collection: Array.isArray(collection.peek()) ? collection.peek() : [],
                        payload
                    });
                }
            } catch (_) {
            }
            settleDataSourceRequest(requestDataSourceId, requestId, null, payload, records, identityRows);
        } catch (err) {
            if (!authorizationIsCurrent()) return;
            const cause = orderedRecords && receivedResponse
                ? Object.assign(new Error('Writer receipt could not be verified.', {cause: err}), {code: 'request_superseded'}) : err;
            if (!mountedRef.current) {
                settleDataSourceRequest(requestDataSourceId, requestId, cause);
                return;
            }
            settleDataSourceRequest(requestDataSourceId, requestId, cause);
            if (!retainedFilterScopeIsCurrent()) return;
            if (cause?.code === 'reviewed_scope_changed') return;
            if (!isCurrentBindingGeneration(input.peek()?.bindingGeneration, bindingGeneration)) {
                try { log.debug('[doFetchRecords] ignored stale binding error', {ds: context?.identity?.dataSourceRef, bindingGeneration}); } catch (_) {}
                return;
            }
            if (isDataSourceLocalDenial(err, context)) {
                clearDeniedDataSourceState(identity.dataSourceId, err);
                notifyFetchError(err, 'doFetchRecords');
                return;
            }
            if (isProtectedUpstreamDenial(context, err)) {
                denyProtectedWindow(identity.windowId, Number(err.status), err);
                return;
            }
            setError(err);
            control.value = {...control.peek(), failedRequestSignature: requestSig};

            notifyFetchError(err, 'doFetchRecords');
        } finally {
            if (!authorizationIsCurrent() || !retainedFilterScopeIsCurrent()) return;
            const bindingIsCurrent = isCurrentBindingGeneration(input.peek()?.bindingGeneration, bindingGeneration);
            const nextInput = input.peek() || {};
            const finalization = bindingFinalizationAction(bindingIsCurrent, !!(nextInput.fetch || nextInput.refresh));
            if (mountedRef.current && (finalization === 'complete' || finalization === 'close')) setLoading(false);
            if (cache && mountedRef.current && finalization === 'complete') {
                input.value = {...input.peek(), cache: null};
            }
            if (mountedRef.current && finalization === 'continue') {
                const {appendPage: _appendPage, ...consumedInput} = nextInput;
                input.value = {...consumedInput, fetch: false, refresh: false};
                queueMicrotask(() => {
                    if (!mountedRef.current) return;
                    if (dataSource.dataSourceRef) handleUpstream();
                    else void doFetchRecords(nextInput.appendPage === true);
                });
            }
        }
    }


    return null; // invisible
}
