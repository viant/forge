import {batch} from '@preact/signals-react';
import {submittedFileRevision, fileRevisionMatches} from '../../runtime/formFileSelection.js';
import equal from 'fast-deep-equal';
import {armReviewedRefresh, trackReviewedPending, reviewedAction, reviewedScopeCurrent, reviewedScopeSignals} from './reviewedScope.js';
import {extractData, isDeferredCacheHitEnvelope} from '../dataSourceExtract.js';
import {withoutAuthorizationValidationHints} from '../../runtime/canonicalDelivery.js';
import {resolveParameters} from '../../hooks/parameters.js';
import {evaluateCondition} from '../../utils/evaluateCondition.js';
import {assertSafeAssignmentKeys, resolveSelector, resolveSelectorParts} from '../../utils/selector.js';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {applyPrimitiveState, editableCollectionRows, mutationCommandTargetParameters, reconcileEditableCollection} from './editableCollectionModel.js';
import {prepareResourcePayload, snapshotResourceValue as parameterSnapshot} from './resourceModel.js';
import {formatDataSourceError} from '../../utils/dataSourceError.js';
import {retainMutationAcknowledgement, settleDataSourceRequest} from '../dataSourceRequestLifecycle.js';
import {findDialogSignal, findMetadataSignal, protectedWindowEpoch} from '../../core/store/signals.js';

const commandStates = new WeakMap();
const transportStates = new WeakMap();

const commandErrorMessage = (error) => formatDataSourceError(error) || 'The request could not be completed.';

export function stableContextOwner(context) {
  return context?.signals?.control || context?.signals?.input || context;
}

function acquireTransport(target, commandKey) {
  const owner = stableContextOwner(target);
  const current = transportStates.get(owner);
  if (current?.guarded) return false;
  transportStates.set(owner, {guarded: true, commandKey});
  return true;
}

function releaseTransport(target, commandKey) {
  const owner = stableContextOwner(target);
  const current = transportStates.get(owner);
  if (!current?.guarded || current.commandKey !== commandKey) return false;
  transportStates.delete(owner);
  return true;
}

export function commandGuardKey(command = {}) {
  return String(command.commandId || command.dataSourceRef || '').trim();
}

function stateEntry(context, key) {
  if (!context || !key) return null;
  const owner = stableContextOwner(context);
  if (!commandStates.has(owner)) commandStates.set(owner, new Map());
  const states = commandStates.get(owner);
  if (!states.has(key)) states.set(key, {value: {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: '', invocationId: '', writerStatus: 'idle', syncStatus: 'not_started'}, listeners: new Set()});
  return states.get(key);
}

// Optional command groups share the same context ownership as lifecycle state.
// Leases belong to one invocation, so another row cannot release its guard.
function acquireSerialization(context, command, key) {
  const name = String(command.serializationGroup || '').trim();
  if (!name) return true;
  const entry = stateEntry(context, key);
  if (!entry) return false;
  const owner = context?.signals?.windowForm || stableContextOwner(context);
  if (!commandStates.has(owner)) commandStates.set(owner, new Map());
  const states = commandStates.get(owner);
  states.serializationGroups ||= new Map();
  const groupKey = JSON.stringify([context?.identity?.windowId || '', name]);
  const groups = states.serializationGroups;
  if (groups.has(groupKey)) return false;
  const lease = {groups, groupKey};
  groups.set(groupKey, lease);
  entry.serializationLease = lease;
  return true;
}

function releaseSerialization(context, key) {
  const entry = stateEntry(context, key);
  const lease = entry?.serializationLease;
  if (!lease) return;
  if (lease.groups.get(lease.groupKey) === lease) lease.groups.delete(lease.groupKey);
  delete entry.serializationLease;
}

function publish(context, key, patch) {
  const entry = stateEntry(context, key);
  if (!entry) return;
  entry.value = {...entry.value, ...patch};
  entry.listeners.forEach((listener) => { try { listener(entry.value); } catch (_) {} });
}

export function getCommandState(context, command = {}) {
  return stateEntry(context, commandGuardKey(command))?.value || {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: '', writerStatus: 'idle', syncStatus: 'not_started'};
}

export function subscribeCommand(context, command = {}, listener) {
  const entry = stateEntry(context, commandGuardKey(command));
  if (!entry) return () => {};
  entry.listeners.add(listener);
  listener(entry.value);
  return () => entry.listeners.delete(listener);
}

export function resetCommandState(context, command = {}) {
  const key = commandGuardKey(command);
  const current = getCommandState(context, command);
  if (!key || current.guarded || !['succeeded', 'failed'].includes(current.phase)) return false;
  stateEntry(context, key).fileRetry?.discard();
  publish(context, key, {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: '', invocationId: '', writerStatus: 'idle', syncStatus: 'not_started', warnings: [], ...(command.group && {members: {}})});
  return true;
}

const invocationID = () => globalThis.crypto?.randomUUID?.() || `cmd-${Date.now()}-${Math.random().toString(16).slice(2)}`;

// Keep the read evidence local to this submission. The writer never inherits
// the reader's parameters or a cached/previously displayed collection.
function capturePrepareRead(context, command, writerRef) {
  const spec = command.prepareRead;
  if (typeof command.prepare !== 'string' || !command.prepare.trim() || !writerRef
      || command.group != null || command.before?.length || command.recovery) {
    throw new Error('prepareRead requires a named prepare hook on a single writer.');
  }
  const named = Object.hasOwn(spec, 'checks');
  if (named && (Object.hasOwn(spec, 'dataSourceRef') || Object.hasOwn(spec, 'parameters')
      || !Array.isArray(spec.checks) || !spec.checks.length)) {
    throw new Error('prepareRead requires either one reader or a nonempty list of named checks.');
  }
  const names = new Set();
  const checks = (named ? spec.checks : [spec]).map(check => {
    if (named) {
      if (!validFormField(check?.name) || names.has(check.name)) throw new Error('prepareRead checks require distinct safe names.');
      names.add(check.name);
    }
    return capturePreparationCheck(context, check, writerRef);
  });

  const form = () => context.signals?.form?.peek?.() ?? context.handlers?.dataSource?.peekFormData?.() ?? context.handlers?.dataSource?.getFormData?.() ?? {};
  const submitted = snapshotFormValue(form());
  const metadata = findMetadataSignal(context.identity?.windowId);
  const revision = metadata?.peek() ?? context.metadata;
  return {
    current: () => (metadata?.peek() ?? context.metadata) === revision && equal(submitted, form()) && checks.every(check => check.current()),
    bindings: checks.flatMap(check => check.bindings), metadata,
    async evidence(signal, current) {
      const receipts = [];
      for (const check of checks) {
        if (signal.aborted) throw signal.reason;
        if (!current()) throw stepError('superseded', '', new Error('The selected form changed during the preparation read.'));
        const rows = await check.rows(signal);
        if (!current()) throw stepError('superseded', '', new Error('The selected form changed during the preparation read.'));
        receipts.push([check.name, {rows}]);
      }
      return named ? {checks: Object.fromEntries(receipts)} : receipts[0][1];
    },
  };
}

function capturePreparationCheck(context, spec, writerRef) {
  const ref = spec?.dataSourceRef;
  const schema = context.metadata?.dataSource?.[ref];
  const reader = context.Context?.(ref)?.handlers?.dataSource;
  if (typeof ref !== 'string' || !ref || ref.trim() !== ref || ref === writerRef || !schema || typeof reader?.fetchRecords !== 'function') {
    throw new Error('prepareRead requires a distinct reader for each check.');
  }
  const method = String(schema.service?.method || schema.method || 'GET').trim().toUpperCase();
  if (!['GET', 'POST'].includes(method)) throw new Error('Command preparation requires a read transport.');
  const bindings = spec.parameters || [];
  if (!Array.isArray(bindings)) throw new Error('Expected an array of preparation reader parameters.');
  const names = new Set(), groups = new Map();
  for (const binding of bindings) {
    const name = binding?.name;
    const target = binding?.to || binding?.kind || '';
    if (typeof name !== 'string' || !name.split('.').every(validFormField) || names.has(name) ||
        (binding.direction && binding.direction !== 'in') || binding.output ||
        !['', ref, ref + ':parameters'].includes(target)) {
      throw new Error('Invalid command preparation reader parameter.');
    }
    names.add(name);
    if (!groups.has(target)) groups.set(target, []);
    groups.get(target).push(binding);
  }
  const resolve = () => {
    let parameters = {};
    for (const [target, group] of groups) {
      const result = resolveParameters(group, context);
      parameters = mergeCommandParameters(parameters, mutationCommandTargetParameters(result, target ? ref : ''));
    }
    return parameters;
  };
  const parameters = parameterSnapshot(resolve());
  return {
    name: spec.name,
    current: () => equal(parameters, resolve()),
    bindings,
    async rows(signal) {
      const payload = await reader.fetchRecords({parameters: parameterSnapshot(parameters), invocationId: invocationID(),
        cache: {bypassCache: true}, pageSize: null, signal});
      if (signal.aborted) throw signal.reason;
      if (isDeferredCacheHitEnvelope(payload)) throw new Error('Command preparation returned a deferred response.');
      const {records} = extractData(schema.selectors, undefined, payload, true);
      if (!Array.isArray(records) || records.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
        throw new Error('Command preparation reader did not return records.');
      }
      return records;
    },
  };
}

async function prepareCommandParameters(context, command, parameters, extras, read, current) {
  const prepare = context?.lookupHandler?.(command.prepare);
  if (typeof prepare !== 'function') throw new Error(`Command preparation handler is unavailable: ${command.prepare}`);
  const controller = new AbortController();
  let timer;
  try {
    const prepared = await Promise.race([
      Promise.resolve().then(() => {
        const invoke = preparedExtras => prepare({context, parameters: parameterSnapshot(parameters),
          extras: preparedExtras, signal: controller.signal});
        if (!read) return invoke(extras);
        return read.evidence(controller.signal, current).then(evidence => {
          if (!current()) throw stepError('superseded', '', new Error('The selected form changed during the preparation read.'));
          return invoke({...extras, prepareRead: evidence});
        });
      }),
      new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Command preparation timed out. The writer was not invoked.'));
      }, Math.max(1000, Number(command.timeoutMs) || 30000)); }),
    ]);
    if (!prepared || typeof prepared !== 'object' || Array.isArray(prepared)) throw new Error('Command preparation must return a parameter map.');
    return Object.keys(command.successFormState || {}).length ? snapshotFormValue(prepared) : parameterSnapshot(prepared);
  } finally { clearTimeout(timer); }
}

function awaitWriter(target, invoke, timeoutMs, requireRecords = false, presentation) {
  return new Promise((resolve) => {
    let settled = false;
    let loadingSeen = false;
    let invocationStarted = false;
    let ownsAcknowledgement;
    let earlyControlOutcome;
    let timer = null;
    let dispose = () => {};
    const settle = (outcome) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      dispose();
      resolve(outcome);
    };
    const control = target?.signals?.control;
    const previousError = (control?.peek?.() || control?.value || {}).error;
    const observed = !requireRecords && !presentation?.requireAcknowledgement && typeof control?.subscribe === 'function';
    if (observed) dispose = control.subscribe((value = {}) => {
      if (!invocationStarted) return;
      if (value.loading) { loadingSeen = true; return; }
      // Parameter/stale publications can carry the prior invocation's error
      // before this retry starts loading. Fresh failures and terminal promise
      // outcomes still settle normally.
      const outcome = value.error && (loadingSeen || value.error !== previousError)
        ? {status: 'failed', error: value.error} : loadingSeen ? {status: 'succeeded'} : null;
      if (!outcome) return;
      if (!presentation) { settle(outcome); return; }
      // A remounted datasource can publish idle while the original writer is
      // still running. Prefer its own invocation promise when one exists.
      if (ownsAcknowledgement === undefined) earlyControlOutcome = outcome;
      else if (!ownsAcknowledgement && presentation.current()) settle(outcome);
    });
    if (settled) return;
    timer = setTimeout(() => settle({status: 'indeterminate', error: new Error('The writer outcome is unknown because the client stopped waiting.')}), timeoutMs);
    try {
      invocationStarted = true;
      const result = invoke();
      ownsAcknowledgement = presentation?.retain(result) ?? false;
      if (result === false) settle({status: 'failed', error: new Error('The datasource rejected the command before invocation.')});
      else if (earlyControlOutcome && !ownsAcknowledgement && presentation.current()) settle(earlyControlOutcome);
      else if (requireRecords) {
        // A control notification can belong to a different request. Only the
        // invocation promise can supply its own normalized response rows.
        if (!result?.then) settle({status: 'indeterminate', error: new Error('The writer did not provide an invocation receipt.')});
        else result.then(records => {
          if (Array.isArray(records)) settle({status: 'succeeded', records});
          else settle({status: 'indeterminate', error: new Error('The writer did not return invocation records.')});
        }, error => settle({status: error?.code === 'request_superseded' ? 'indeterminate' : 'failed', error}));
      } else if (presentation?.requireAcknowledgement) {
        const unknown = () => settle({status: 'indeterminate', error: new Error('The writer did not provide an invocation receipt.')});
        if (!result?.then) unknown();
        else result.then(payload => {
          if (payload == null || typeof payload !== 'object' || isDeferredCacheHitEnvelope(payload)) unknown();
          else settle({status: 'succeeded'});
        }, error => settle({status: error?.code === 'request_superseded' ? 'indeterminate' : 'failed', error}));
      } else if (ownsAcknowledgement) {
        result.then(() => settle({status: 'succeeded'}), error => settle({
          status: error?.code === 'request_superseded' ? 'indeterminate' : 'failed', error,
        }));
      } else if (result?.then) result.then(() => {
        if (presentation && !presentation.current()) { settle({status: 'succeeded'}); return; }
        // Some datasource transports resolve their request promise without ever
        // publishing a loading pulse. Give the control signal one event-loop
        // turn to publish a terminal error, then use the resolved transport as
        // the success acknowledgement when the control is already idle.
        setTimeout(() => {
          const value = control?.peek?.() || control?.value || {};
          if (value.error) settle({status: 'failed', error: value.error});
          else if (value.loading) loadingSeen = true;
          else settle({status: 'succeeded'});
        }, 0);
      }, (error) => settle({status: 'failed', error}));
      else if (!observed) settle({status: 'succeeded'});
    } catch (error) { settle({status: 'failed', error}); }
  });
}

async function synchronizeUI(context, target, command, writerResponse = null, authorizationIsCurrent = () => true, formSynchronization = null, presentationCurrent = () => true, selectionCleared, ownFormRefresh, refreshIds) {
  const warnings = [];
  if (!authorizationIsCurrent()) return [{stage: 'authorization', error: new Error('Authorization context changed before UI synchronization.')}];
  const refreshOptions = (destination, bypassCache) => ({
    // A guarded footer must wait for its own refresh before releasing or closing.
    ...(command.failureHandler || refreshIds ? {invocationId: invocationID()} : {}),
    ...(bypassCache ? {cache: {bypassCache: true}} : {}),
    ...(formSynchronization && context?.identity?.dataSourceId && destination?.identity?.dataSourceId === context.identity.dataSourceId
      ? {formSynchronization, invocationId: invocationID()} : {}),
  });
  const refreshSource = (destination, bypassCache) => {
    const refreshedForm = ownFormRefresh?.(destination);
    let result;
    try {
      result = destination?.handlers?.dataSource?.fetchCollection?.(refreshOptions(destination, bypassCache));
    } catch (error) { refreshedForm?.dispose(); throw error; }
    if (!refreshedForm) return result;
    if (!result?.then) {refreshedForm.dispose(); return result;}
    return Promise.resolve(result).then(value => {refreshedForm.accept(); return value;}).finally(refreshedForm.dispose);
  };
  if (command.reconcile && !command.reconcile.verify && presentationCurrent()) {
    const spec = command.reconcile;
    try {
      const destination = context?.Context?.(spec.dataSourceRef) || context;
      if (String(spec.mode || '').toLowerCase() === 'refetch') {
        const result = refreshSource(destination, true);
        if (result?.then) await result;
        if (!authorizationIsCurrent()) return [...warnings, {stage: 'authorization', error: new Error('Authorization context changed before UI synchronization.')}];
      } else {
        const current = destination?.signals?.collection?.peek?.() || destination?.signals?.collection?.value || [];
        const response = writerResponse ?? target?.signals?.collection?.peek?.() ?? target?.signals?.collection?.value ?? [];
        const path = spec.resultPath || spec.rowsPath;
        const selected = path ? resolveSelector(response, path) : response;
        if (authorizationIsCurrent() && destination?.signals?.collection) destination.signals.collection.value = reconcileEditableCollection(current, selected, spec);
      }
    } catch (error) { warnings.push({stage: 'reconcile', error}); }
  }
  for (const refresh of command.refresh || []) {
    if (refresh.afterDialogAction) continue;
    if (!authorizationIsCurrent()) return [...warnings, {stage: 'authorization', error: new Error('Authorization context changed before UI synchronization.')}];
    try {
      const dataContext = context?.Context?.(refresh.dataSourceRef);
      if (!presentationCurrent() && refresh.dataSourceRef === context?.identity?.dataSourceRef) continue;
      if (refresh.clearSelection === true && presentationCurrent() && dataContext?.handlers?.dataSource?.resetSelection) {
        // A command's own reset and the corresponding update of its
        // selection evidence must be observed together.
        if (selectionCleared) batch(() => {
          dataContext.handlers.dataSource.resetSelection();
          selectionCleared(dataContext);
        });
        else dataContext.handlers.dataSource.resetSelection();
        if (command.failureHandler && !authorizationIsCurrent())
          return [...warnings, {stage:'authorization', error:new Error('The reviewed scope changed before refresh.')}];
      }
      const subset = refreshIds?.get(refresh.dataSourceRef);
      const resetPage = refresh.resetPageOnSuccess && writerResponse != null;
      const result = !subset && !resetPage ? refreshSource(dataContext, refresh.bypassCache) : batch(() => {
        const reader = dataContext.handlers.dataSource;
        if (subset) {
          const checked = editableCollectionRows(dataContext.signals.selection.peek() || {});
          const remaining = checked.filter(row => !subset.ids.has(identityValue(row, subset.path)));
          if (remaining.length !== checked.length) {
            if (remaining.length) reader.setSelected({selection:remaining});
            else reader.resetSelection();
          }
        }
        if (resetPage && reader.getPage() !== 1) reader.setPage(1);
        return refreshSource(dataContext, refresh.bypassCache);
      });
      if (result?.then) await result;
      if (!authorizationIsCurrent()) return [...warnings, {stage: 'authorization', error: new Error('Authorization context changed before UI synchronization.')}];
    } catch (error) { warnings.push({stage: 'refresh', dataSourceRef: refresh.dataSourceRef, error}); }
  }
  return warnings;
}

function notifyLifecycle(lifecycle, name, payload) {
  try { lifecycle?.[name]?.(payload); } catch (_) { /* observers cannot change terminal state */ }
}

export function mergeCommandParameters(base, prepared) {
  if (!base || typeof base !== 'object' || Array.isArray(base)) return parameterSnapshot(prepared);
  if (!prepared || typeof prepared !== 'object' || Array.isArray(prepared)) return parameterSnapshot(prepared ?? base);
  const result = parameterSnapshot(base);
  for (const [key, value] of Object.entries(prepared)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])) {
      result[key] = mergeCommandParameters(result[key], value);
    } else result[key] = parameterSnapshot(value);
  }
  return result;
}

export function resolveCommandConfirmation(command = {}, extras = {}) {
  const spec = command.confirmSelection;
  if (!spec || typeof spec !== 'object') return String(command.confirm || '');
  const rows = Array.isArray(extras?.selectedRows) ? extras.selectedRows : [];
  if (!rows.length) return String(command.confirm || '');
  const count = rows.length;
  const maxItems = Math.min(20, Math.max(1, Number(spec.maxItems) || 5));
  const labelField = String(spec.labelField || 'name');
  const identityField = String(spec.identityField || 'id');
  const items = rows.slice(0, maxItems).map((row) => {
    const label = resolveSelector(row, labelField);
    const identity = resolveSelector(row, identityField);
    if (label != null && String(label).trim() && identity != null && String(identity).trim()) return `${String(label).trim()} (${String(identity).trim()})`;
    if (label != null && String(label).trim()) return String(label).trim();
    if (identity != null && String(identity).trim()) return String(identity).trim();
    return 'Unnamed item';
  });
  if (count > maxItems) items.push(`+${count - maxItems} more`);
  const action = String(spec.action || 'Confirm').trim();
  const entity = count === 1 ? String(spec.singularLabel || 'item') : String(spec.pluralLabel || `${spec.singularLabel || 'item'}s`);
  const suffix = String(spec.suffix || '').trim();
  return `${action} ${count} ${entity}: ${items.join(', ')}?${suffix ? ` ${suffix}` : ''}`;
}

export function resolveIndeterminateCommand(context, command = {}, message = '') {
  const key = commandGuardKey(command);
  const current = getCommandState(context, command);
  if (!['indeterminate', 'partial_failure'].includes(current.phase)) return false;
  const entry = stateEntry(context, key);
  if (entry.unknownGroupTransports?.some(target => transportStates.get(stableContextOwner(target))?.commandKey !== key)) return false;
  if (entry.unknownTransport && !releaseTransport(entry.unknownTransport, key)) return false;
  delete entry.unknownTransport;
  entry.recovery?.discard();
  for (const target of entry.unknownGroupTransports || []) releaseTransport(target, key);
  delete entry.unknownGroupTransports;
  publish(context, key, {...(command.group && {members: {}, error: null, warnings: []}), phase: 'idle', guarded: false, pending: false, retryAllowed: true, recoveryAvailable: false, message, writerStatus: 'idle', syncStatus: 'not_started'});
  releaseSerialization(context, key);
  return true;
}

function frozenCopy(value) {
  const copy = parameterSnapshot(value);
  function freeze(node) {
    if (!node || typeof node !== 'object' || Object.isFrozen(node)) return;
    Object.freeze(node);
    for (const child of Object.values(node)) freeze(child);
  }
  freeze(copy);
  return copy;
}

// Only the values this invocation actually installed may hide its own guard.
// Other edits and live permission, selection and capacity predicates remain visible.
export function pendingValidationContext(context, patch, original) {
  if (!patch || !Object.keys(patch).length || !context.signals?.windowForm) return context;
  const windowForm = context.signals.windowForm;
  const peek = () => {
    const current = windowForm.peek?.() ?? windowForm.value ?? {};
    const values = {...current};
    for (const [key, pending] of Object.entries(patch)) {
      if (!Object.is(current[key], pending)) continue;
      if (Object.hasOwn(original, key)) values[key] = original[key];
      else delete values[key];
    }
    return values;
  };
  const masked = candidate => candidate?.signals?.windowForm === windowForm
    ? {...candidate, signals: {...candidate.signals, windowForm: {peek}}}
    : candidate;
  return {...masked(context), Context: ref => masked(context.Context?.(ref))};
}

function sequenceInputs(extras) {
  const {steps: reserved, ...base} = extras || {};
  return {base: frozenCopy(base), receipts: Object.create(null), cleanups: [], attempted: false};
}

function withStepReceipts(sequence) {
  return {...sequence.base, steps: Object.freeze({...sequence.receipts})};
}

function stepError(status, id, cause) {
  const error = new Error(commandErrorMessage(cause), {cause});
  return Object.assign(error, {stepStatus: status, failedStepId: id, primary: cause});
}

const receiptBounds = new Set(['gt', 'gte', 'lt', 'lte']);
const isReceiptScalar = value => value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);

function validWriterReceiptLeaf(rule) {
  let operators = 0, bounds = 0;
  for (const [name, operand] of Object.entries(rule)) {
    if (['source', 'field', 'key', 'selector'].includes(name)) continue;
    operators++;
    if (receiptBounds.has(name) && Number.isFinite(operand)) bounds++;
    else if (['equals', 'notEquals', 'contains'].includes(name) && isReceiptScalar(operand)) continue;
    else if (['empty', 'notEmpty', 'exists'].includes(name) && typeof operand === 'boolean') continue;
    else if (name === 'in' && Array.isArray(operand) && operand.length && operand.every(isReceiptScalar)) continue;
    else if (name !== 'matches' || typeof operand !== 'string') return false;
  }
  return operators <= 1 || operators === bounds;
}

function usesOnlyReceiptRows(rule, writer = false) {
  if (!rule || typeof rule !== 'object') return false;
  for (const group of ['all', 'any', 'not']) {
    if (!Object.hasOwn(rule, group)) continue;
    if (Object.keys(rule).length !== 1) return false;
    if (group === 'not') return usesOnlyReceiptRows(rule.not, writer);
    return Array.isArray(rule[group]) && rule[group].length > 0 && rule[group].every(child => usesOnlyReceiptRows(child, writer));
  }
  const paths = [rule.field, rule.selector, rule.key].filter((path) => typeof path === 'string' && path.length > 0);
  if (rule.source !== 'collection' || rule.dataSourceRef || paths.length !== 1) return false;
  if (writer && !validWriterReceiptLeaf(rule)) return false;
  const [index, ...fields] = paths[0].split('.');
  return (
    /^(0|[1-9]\d*)$/.test(index) &&
    fields.every(
      (field) =>
        field &&
        field.trim() === field &&
        !/[/:\[\]]/.test(field) &&
        !['__proto__', 'prototype', 'constructor'].includes(field)
    )
  );
}

function validIdentityPath(path) {
  return typeof path === 'string' && path.split('.').every(part => part && part.trim() === part &&
    !/[:/\[\]]/.test(part) && !['__proto__', 'prototype', 'constructor'].includes(part));
}

// Only JSON object members and array indices are evidence supplied by a writer.
function identityValue(root, keys) {
  let value = root;
  for (const key of keys) {
    if (value == null || typeof value !== 'object' || !Object.hasOwn(value, key) ||
      (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key))) return undefined;
    value = value[key];
  }
  return value;
}

function rowIdentitySet(rows, field) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const keys = field?.split('.');
  const ids = new Set();
  for (const row of rows) {
    if (keys && (!row || typeof row !== 'object' || Array.isArray(row))) return null;
    const id = keys ? identityValue(row, keys) : row;
    if (!(Number.isSafeInteger(id) || (typeof id === 'string' && id.trim())) || ids.has(id)) return null;
    ids.add(id);
  }
  return ids;
}

function selectedRowKeys(context) {
  const source = context?.handlers?.dataSource;
  if (typeof source?.getUniqueKeyValue !== 'function') return null;
  const selection = context?.signals?.selection?.peek?.() ?? context?.signals?.selection?.value;
  const keys = editableCollectionRows(selection || {}).map(row => source.getUniqueKeyValue(row));
  return !keys.length || rowIdentitySet(keys) ? keys.sort() : null;
}

function submittedIdentities(spec, parameters) {
  if (!spec || spec.generated) return null;
  const rows = identityValue(parameters, (spec.submittedValues ?? spec.submittedRows).split('.'));
  const ids = rowIdentitySet(rows, spec.submittedValues == null ? spec.submittedField || spec.field : null);
  if (!ids) throw new Error('The submitted rows require distinct, valid identities.');
  return ids;
}

function receiptIdentitiesMatch(spec, rows, expected) {
  if (!spec) return true;
  if (rows?.length !== (spec.generated ? 1 : expected.size)) return false;
  const actual = rowIdentitySet(rows, spec.field);
  if (!actual) return false;
  if (spec.generated) return true;
  for (const id of actual) if (!expected.has(id)) return false;
  return true;
}

function validateWriterReceipt(command) {
  const spec = command.receiptIdentity;
  if (spec != null && (!validIdentityPath(spec.field) ||
    (spec.generated != null && typeof spec.generated !== 'boolean') ||
    [spec.generated === true, spec.submittedRows != null, spec.submittedValues != null].filter(Boolean).length !== 1 ||
    (spec.submittedValues != null && !validIdentityPath(spec.submittedValues)) ||
    (spec.submittedRows != null && !validIdentityPath(spec.submittedRows)) ||
    (spec.submittedField != null && (spec.submittedRows == null || !validIdentityPath(spec.submittedField))))) {
    throw new Error('receiptIdentity requires a safe field and either generated or a submitted row selector.');
  }
  if (spec?.envelopeField != null && (!validFormField(spec.envelopeField)
      || spec.field.split('.')[0] === spec.envelopeField || command.reconcile?.resultPath !== undefined)) {
    throw new Error('receiptIdentity.envelopeField requires a distinct top-level field and cannot be combined with reconcile.resultPath.');
  }
  validateReadback(command);
  if (command.rejectedWhen != null && command.receiptWhen == null && command.receiptIdentity == null)
    throw new Error('rejectedWhen requires receiptWhen or receiptIdentity.');
  for (const rule of [command.receiptWhen, command.rejectedWhen]) {
    if (rule != null && !usesOnlyReceiptRows(rule, true))
      throw new Error('Writer receipt conditions require invocation collection fields.');
  }
}

// Undefined means the producer omitted evidence. In particular, negating an
// absent field cannot prove a write succeeded or failed.
function receiptCondition(rule, rows) {
  if (rule.not) {
    const result = receiptCondition(rule.not, rows);
    return result === undefined ? undefined : !result;
  }
  const children = rule.all || rule.any;
  if (children) {
    const decisive = !!rule.any;
    let missing = false;
    for (const child of children) {
      const result = receiptCondition(child, rows);
      if (result === decisive) return decisive;
      if (result === undefined) missing = true;
    }
    return missing ? undefined : !decisive;
  }
  const parts = (rule.field || rule.selector || rule.key).split('.');
  const row = rows[parts[0]];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
  const actual = resolveSelectorParts(rows, parts, true);
  if (actual === undefined) return undefined;
  if (!Number.isFinite(actual) && (rule.gt !== undefined || rule.gte !== undefined || rule.lt !== undefined || rule.lte !== undefined)) return undefined;
  return evaluateCondition(rule, () => actual);
}

function validateReadback(command) {
  const reconcile = command.reconcile;
  const verify = reconcile?.verify;
  if (verify == null) return;
  const receipt = command.receiptIdentity;
  if (reconcile.mode !== 'refetch' || !receipt || !reconcile.dataSourceRef ||
      reconcile.dataSourceRef === command.dataSourceRef || command.group ||
      reconcile.rowsPath || reconcile.identityFields?.length ||
      (command.before || []).some(step => [step?.command?.dataSourceRef, step?.cleanup?.dataSourceRef].includes(reconcile.dataSourceRef)) ||
      (command.refresh || []).some(({dataSourceRef}) => [command.dataSourceRef, reconcile.dataSourceRef].includes(dataSourceRef)) ||
      !validIdentityPath(verify.idsParameter) || verify.idsParameter.includes('.') ||
      (reconcile.identityField && !validIdentityPath(reconcile.identityField)) ||
      (reconcile.resultPath !== undefined && !validIdentityPath(reconcile.resultPath)) ||
      !Array.isArray(verify.scope) || !verify.scope.length) {
    throw new Error('Verified readback requires a distinct reader, receipt identity, IDs parameter and bound scope.');
  }
  const names = new Set([verify.idsParameter]);
  const scopeFields = new Set();
  for (const {field, parameter, passToReader} of verify.scope) {
    if (!validIdentityPath(field) || scopeFields.has(field) || !validIdentityPath(parameter?.name) ||
        parameter.name.includes('.') || names.has(parameter.name) ||
        parameter.output === true || parameter.direction === 'out' ||
        (passToReader != null && typeof passToReader !== 'boolean')) {
      throw new Error('Verified readback requires named scope parameters.');
    }
    names.add(parameter.name);
    scopeFields.add(field);
  }
  if (verify.fields != null && (typeof verify.fields !== 'object' || Array.isArray(verify.fields) ||
      Object.entries(verify.fields).some(([field, reader]) => !validIdentityPath(field) || !validIdentityPath(reader)) ||
      (Object.keys(verify.fields).length && (receipt.submittedValues != null || !(verify.submittedRows || receipt.submittedRows))))) {
    throw new Error('Verified readback field checks require submitted rows and safe reader field names.');
  }
  if (verify.submittedRows && (!validIdentityPath(verify.submittedRows) ||
      (!receipt.generated && verify.submittedRows !== receipt.submittedRows))) {
    throw new Error('Verified readback requires a safe submitted rows selector.');
  }
}

function readbackScope(spec, context) {
  return spec.verify.scope.map(({field, parameter, passToReader}) => {
    const name = parameter.name;
    const resolved = resolveParameters([parameter], context);
    const [reference, store] = (parameter.to || parameter.kind || '').split(':');
    const destination = reference || (store ? context.identity?.dataSourceRef : spec.dataSourceRef);
    const target = (resolved?.inbound || resolved)?.[destination];
    const parameters = store
      ? target?.[store] || target?.[`input.${store}`]
      : mutationCommandTargetParameters(resolved, destination);
    const value = parameters && Object.hasOwn(parameters, name) ? parameters[name] : undefined;
    const scalar = Array.isArray(value) && value.length === 1 ? value[0] : value;
    if (!['boolean', 'string', 'number'].includes(typeof scalar) ||
        (typeof scalar === 'string' && !scalar.trim()) || (typeof scalar === 'number' && !Number.isFinite(scalar))) {
      throw new Error('Verified readback scope must resolve to a scalar or a singleton identity array.');
    }
    return {field: field.split('.'), name, value: parameterSnapshot(value), scalar, passToReader};
  });
}

export function retryCommandVerification(context, command = {}, presentationToken) {
  const entry = stateEntry(context, commandGuardKey(command));
  const retry = entry?.verificationRetry;
  if (!retry || retry.presentationToken !== presentationToken || entry.value.phase !== 'verification_failed') {
    return Promise.resolve({accepted: false, status: 'suppressed'});
  }
  return retry.run();
}

export function discardCommandVerification(context, command, presentationToken) {
  const retry = stateEntry(context, commandGuardKey(command))?.verificationRetry;
  if (retry && retry.presentationToken === presentationToken) retry.invalidate();
}

export function recoverIndeterminateCommand(context, command, presentationToken) {
  const entry = stateEntry(context, commandGuardKey(command));
  if (!entry?.recovery || entry.recovery.presentationToken !== presentationToken || entry.value.phase !== 'indeterminate' || entry.value.pending) {
    return Promise.resolve({accepted: false, status: 'suppressed'});
  }
  return entry.recovery.run();
}

export function discardCommandRecovery(context, command, presentationToken) {
  const recovery = stateEntry(context, commandGuardKey(command))?.recovery;
  if (recovery && recovery.presentationToken === presentationToken) recovery.discard();
}

const readbackParameterSignals = {
  windowForm: ['windowForm'], windowform: ['windowForm'], form: ['form'], selection: ['selection'], metadata: ['metadata'],
  input: ['input'],
  metrics: ['metrics'], filter: ['filter', 'input'], collection: ['collection'],
  dataSource: ['selection', 'form', 'filter', 'input'],
};

export function watchCommandScope(context, dialog, origin, scope, onChange, reviewedSignals = []) {
  const base = context.signals || {};
  const signals = new Set([dialog, base.authorization, base.selection, origin?.selection, origin?.authorization, ...reviewedSignals]);
  for (const {parameter} of scope) {
    const compact = parameter.from?.includes(':') && parameter.to?.includes(':');
    const [ref, store] = compact ? parameter.from.split(':') : [parameter.location?.split?.('.')[0], parameter.in];
    const resolved = ref && Object.hasOwn(context.metadata?.dataSource || {}, ref) ? context.Context?.(ref)?.signals : base;
    for (const name of readbackParameterSignals[store] || []) signals.add(resolved?.[name]);
  }
  const subscriptions = [...signals].filter(signal => signal?.subscribe).map(signal => signal.subscribe(onChange));
  return () => subscriptions.forEach(unsubscribe => unsubscribe());
}

// A failed verification can discard its proof without making the still-open
// footer eligible to submit that acknowledged mutation again.
function guardAcknowledgedPresentation(context, key, id, dialog, props, partial = false) {
  const reset = {
    phase: 'idle', guarded: false, pending: false, retryAllowed: true, writerStatus: partial ? 'partial_failure' : 'succeeded',
    syncStatus: 'verification_superseded', message: '', error: null, warnings: [],
  };
  const current = () => dialog?.peek()?.open === true && dialog.peek().props === props;
  if (!current()) {
    publish(context, key, reset);
    return;
  }
  const unsubscribe = dialog.subscribe(() => {
    if (current()) return;
    unsubscribe();
    if (stateEntry(context, key).value.invocationId === id) publish(context, key, reset);
  });
  publish(context, key, {...reset, phase: 'verification_abandoned', guarded: true, retryAllowed: false,
    message: partial ? 'Some changes were saved. Reopen the form to continue.' : 'Saved. Reopen the form to continue.'});
}

function submittedReadbackRows(command, input) {
  const verify = command.reconcile.verify;
  const fields = Object.entries(verify.fields || {});
  if (!fields.length) return null;
  const receipt = command.receiptIdentity;
  const rows = identityValue(input.parameters, (verify.submittedRows || receipt.submittedRows).split('.'));
  if (!Array.isArray(rows) || (receipt.generated ? rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object' || Array.isArray(rows[0]) : !receiptIdentitiesMatch(
    {...receipt, field: receipt.submittedField || receipt.field}, rows, input.expected))) {
    throw new Error('Verified readback checks must refer to exactly the submitted rows.');
  }
  return new Map(rows.map(row => [
    receipt.generated ? null : identityValue(row, (receipt.submittedField || receipt.field).split('.')),
    fields.flatMap(([submitted, reader]) => {
      const value = identityValue(row, submitted.split('.'));
      return value === undefined ? [] : [[reader.split('.'), parameterSnapshot(value)]];
    }),
  ]));
}

async function verifyReadback(readback, acknowledgements, command, id, signal) {
  const {spec, reader, schema, scope, submitted} = readback;
  const parameters = {[spec.verify.idsParameter]: [...acknowledgements]};
  for (const {name, value, passToReader} of scope) {
    if (passToReader) parameters[name] = parameterSnapshot(value);
  }
  const payload = await reader.handlers.dataSource.fetchRecords({
    parameters, cache: {bypassCache: true}, invocationId: id,
    signal,
  });
  if (signal.aborted) throw signal.reason;
  if (isDeferredCacheHitEnvelope(payload)) throw new Error('Verified readback returned a deferred response.');
  let records;
  try { ({records} = extractData(schema?.selectors, undefined, payload, true)); }
  catch (cause) { throw new Error('Verified readback did not contain a record array.', {cause}); }
  const field = spec.identityField || command.receiptIdentity.field;
  const identityKeys = field.split('.');
  const ids = rowIdentitySet(records, field);
  if (!ids || ids.size !== acknowledgements.length || acknowledgements.some(value => !ids.has(value))) {
    throw new Error('Verified readback did not return exactly the acknowledged identities.');
  }
  for (const row of records) {
    const id = identityValue(row, identityKeys);
    const expected = submitted?.get(command.receiptIdentity.generated ? null : id) || [];
    if (scope.some(({field, scalar}) => identityValue(row, field) !== scalar) ||
        expected.some(([field, value]) => !equal(identityValue(row, field), value))) {
      throw new Error('Verified readback did not match the submitted scope and values.');
    }
  }
  return parameterSnapshot(records);
}

// Preserve the outer rows for receipt conditions and settlement warnings.
function receiptRows(rows, command) {
  const spec = command.receiptIdentity;
  if (!spec?.envelopeField) {
    return command.reconcile?.verify && command.reconcile.resultPath !== undefined
      ? identityValue(rows, command.reconcile.resultPath.split('.')) : rows;
  }
  const wrapperKey = spec.envelopeField;
  const claimsWrapper = row => row != null && typeof row === 'object' && Object.hasOwn(row, wrapperKey);
  if (!Array.isArray(rows) || !rows.some(claimsWrapper)) return rows;
  if (rows.length !== 1 || identityValue(rows[0], spec.field.split('.')) !== undefined) return undefined;
  const nested = rows[0][wrapperKey];
  return Array.isArray(nested) && !nested.some(claimsWrapper) ? nested : undefined;
}

function classifyWriterReceipt(writer, command, expected) {
  if ((!command.receiptIdentity && !command.receiptWhen) || writer.status !== 'succeeded') return writer;
  const rows = writer.records;
  const identityRows = receiptRows(rows, command);
  const rejected = command.rejectedWhen ? receiptCondition(command.rejectedWhen, rows) : false;
  if (rejected === true) {
    const message = rows[0]?.message;
    const error = new Error(typeof message === 'string' && message.trim() ? message : 'The producer rejected the write.');
    if (command.failureHandler && typeof rows[0]?.code === 'string') error.code = rows[0].code;
    return {status: 'failed', error};
  }
  if (rejected === false && (!command.receiptWhen || receiptCondition(command.receiptWhen, rows) === true) &&
    receiptIdentitiesMatch(command.receiptIdentity, identityRows, expected)) {
    return command.reconcile?.verify ? {...writer, acknowledgedIds: [...rowIdentitySet(identityRows, command.receiptIdentity.field)]} : writer;
  }
  return {status: 'indeterminate', error: new Error('The producer did not confirm the write. Verify its outcome before retrying.')};
}

function childDefinitionError(part, ids) {
  if (!part || !validFormField(part.commandId) || ids.has(part.commandId) ||
      typeof part.dataSourceRef !== 'string' || !part.dataSourceRef.trim()) {
    return 'Preparation and cleanup commands require distinct command IDs and writer references.';
  }
  ids.add(part.commandId);
  if (part.prepareRead != null || part.clearFormFields?.length || part.settledFormPatch != null || part.settledFormPatchSource != null || part.settledFormPatchFields != null || part.recovery != null ||
      part.group != null || part.before?.length || part.confirm || part.confirmSelection ||
      part.serializationGroup || part.reconcile || part.refresh?.length ||
      ['pendingState', 'cleanupState', 'successState', 'successFormState', 'errorState', 'indeterminateState', 'resultState']
        .some(field => Object.keys(part[field] || {}).length)) {
    return 'The root command owns confirmation, sequencing and UI synchronization.';
  }
}

function sequenceDefinitionError(command) {
  const fields = new Set(command.clearFormFields);
  const ids = new Set([commandGuardKey(command)]);
  for (const entry of command.before) {
    if (entry?.cleanup?.receiptIdentity != null) return 'A cleanup command cannot declare receiptIdentity.';
    if (entry?.cleanup?.receiptWhen && !usesOnlyReceiptRows(entry.cleanup.receiptWhen))
      return 'Cleanup conditions require invocation collection fields.';
    if (entry?.cleanup?.rejectedWhen != null) return 'A cleanup command cannot declare rejectedWhen.';
    if (!entry?.command) return 'A preparation step requires a command.';
    validateWriterReceipt(entry.command);
    const field = entry.reuseReceiptForFile;
    if (field != null && field !== '') {
      if (!validFormField(field) || fields.has(field)) return 'reuseReceiptForFile requires a distinct top-level field outside clearFormFields.';
      if (entry.cleanup || !(entry.command.receiptWhen || entry.command.receiptIdentity))
        return 'reuseReceiptForFile requires a verified writer without cleanup.';
      fields.add(field);
    }
    const problem = childDefinitionError(entry.command, ids) || (entry.cleanup && childDefinitionError(entry.cleanup, ids));
    if (problem) return problem;
  }
}

function validateCommandGroup(command) {
  if (!Array.isArray(command.group) || !command.group.length || !validFormField(command.commandId) ||
      command.dataSourceRef || command.payload || command.reconcile || command.invocationParameter ||
      command.before?.length || command.clearFormFields?.length || command.receiptWhen || command.rejectedWhen ||
      command.receiptIdentity || command.settledFormPatch != null ||
      [command.cleanupState, command.resultState, command.successFormState].some(map => Object.keys(map || {}).length)) {
    throw new Error('A command group needs an ID and independent member writers.');
  }
  const ids = new Set([command.commandId]);
  const refs = new Set();
  for (const entry of command.group) {
    const problem = childDefinitionError(entry?.command, ids);
    if (problem) throw new Error(problem);
    const child = entry.command;
    validateWriterReceipt(child);
    if (entry.cleanup || refs.has(child.dataSourceRef)) throw new Error('Group members require distinct writer references and cannot declare cleanup.');
    refs.add(child.dataSourceRef);
  }
  for (const reader of command.refresh || []) {
    if (!reader.dataSourceRef || refs.has(reader.dataSourceRef)) throw new Error('Group refresh requires a distinct reader datasource.');
    refs.add(reader.dataSourceRef);
  }
}

async function dispatchGroupMember(member, key, unknownTransports, eligible, reviewed) {
  const {command, target, input, id} = member;
  let invoked = false;
  let result;
  try {
    if (!eligible()) throw new Error('Command scope or eligibility changed before dispatch.');
    const response = await dispatchCommandWriter(target, command, input, id, true, () => { invoked = true; }, true, undefined, reviewed ? eligible : undefined);
    result = classifyWriterReceipt(response, command, input.expected);
  } catch (error) {
    result = {status: 'failed', error};
  }
  const unknown = invoked && (result.status === 'indeterminate' || ambiguousWriterFailure(result.error));
  const status = unknown ? 'indeterminate' : result.status === 'succeeded' ? 'succeeded' : invoked ? 'failed' : 'not_invoked';
  if (unknown) unknownTransports.push(target);
  else releaseTransport(target, key);
  return {label: command.label || command.commandId, status, ...(invoked && {invocationId: id}),
    ...(result.records && {rows: result.records}), ...(result.error && {error: result.error, message: commandErrorMessage(result.error)})};
}

async function prepareCommandGroup(context, command, parameters, extras, members, checkScope) {
  const plan = [];
  const inputs = command.prepare ? await prepareCommandParameters(context, command, parameters, extras) : null;
  if (inputs && Object.keys(inputs).some(name => !Object.hasOwn(members, name))) throw new Error('Group preparation returned an unknown member ID.');
  for (const {when, command: child} of command.group) {
    const name = child.commandId;
    const ownInput = inputs && Object.hasOwn(inputs, name);
    if (ownInput && (!inputs[name] || typeof inputs[name] !== 'object' || Array.isArray(inputs[name]))) {
      throw new Error('Group preparation must return a parameter map for each included member.');
    }
    if ((inputs && !ownInput) || (when && !evaluatePlainVisibleWhen(when, context))) {
      members[name].status = 'skipped';
      continue;
    }
    checkScope();
    if (!commandValidationPasses(context, child)) throw new Error(child.invalidMessage || 'A group member is not eligible.');
    const childExtras = inputs ? inputs[name] : mergeCommandParameters(parameters, extras);
    const base = mutationCommandTargetParameters(resolveParameters(child.parameters || [], context), child.dataSourceRef);
    let params = preparedInputs(context, child, childExtras, childExtras, base);
    if (child.prepare) params = await prepareCommandParameters(context, child, params, childExtras);
    const target = context.Context?.(child.dataSourceRef);
    if (!target?.handlers?.dataSource?.setInputParameters || !target?.handlers?.dataSource?.fetchCollection) {
      throw new Error('Group writer is unavailable: ' + child.dataSourceRef);
    }
    const memberId = invocationID();
    plan.push({command: child, target, when, id: memberId, input: verifiedWriterInput(child, params, memberId)});
  }
  return plan;
}

async function runCommandGroup(context, command, key, id, parameters, extras, current, lifecycle, selectionCleared, beginPending) {
  const members = Object.create(null);
  let plan = [];
  const acquired = [];
  const unknownTransports = [];
  let validationContext = context;
  let pendingApplied = false;
  let error;
  for (const {command: child} of command.group) {
    members[child.commandId] = {label: child.label || child.commandId, status: 'not_invoked'};
  }
  const checkScope = () => {
    if (!current() || !commandValidationPasses(context, command)) throw new Error('Command scope or eligibility changed before group dispatch.');
  };
  try {
    checkScope();
    plan = await prepareCommandGroup(context, command, parameters, extras, members, checkScope);
    checkScope();
    if (!plan.length) {
      publish(context, key, {phase: 'idle', guarded: false, pending: false, retryAllowed: true,
        members, message: '', writerStatus: 'not_invoked', syncStatus: 'not_started'});
      return {accepted: false, status: 'skipped', invocationId: id, members};
    }
    for (const member of plan) {
      if (!commandValidationPasses(context, member.command) || (member.when && !evaluatePlainVisibleWhen(member.when, context))) {
        throw new Error(member.command.invalidMessage || 'A group member is not eligible.');
      }
      if (!acquireTransport(member.target, key)) throw new Error('Another command is using a group writer.');
      acquired.push(member.target);
    }
    const windowState = context.signals?.windowForm?.peek?.() ?? context.signals?.windowForm?.value ?? {};
    validationContext = pendingValidationContext(context, command.pendingState, windowState);
    beginPending();
    pendingApplied = true;
    publish(context, key, {phase: 'pending', guarded: true, pending: true, retryAllowed: false,
      invocationId: id, writerStatus: 'pending', syncStatus: 'not_started', message: 'Saving…'});
  } catch (cause) {
    error = cause;
    for (const target of acquired) releaseTransport(target, key);
  }
  if (!error) {
    const outcomes = await Promise.all(plan.map(member => dispatchGroupMember(member, key, unknownTransports,
      () => current() && commandValidationPasses(validationContext, command) && commandValidationPasses(validationContext, member.command)
        && (!member.when || evaluatePlainVisibleWhen(member.when, validationContext)), command.reviewedScope != null)));
    for (const [index, member] of plan.entries()) members[member.command.commandId] = outcomes[index];
  }
  const results = command.group.map(({command: child}) => members[child.commandId]);
  const succeeded = results.filter(member => member.status === 'succeeded').length;
  const allSucceeded = !error && succeeded === plan.length;
  const status = allSucceeded ? 'succeeded' : unknownTransports.length ? 'indeterminate' : succeeded ? 'partial_failure' : 'failed';
  const guarded = status === 'partial_failure' || status === 'indeterminate';
  stateEntry(context, key).unknownGroupTransports = unknownTransports;
  const accepted = results.some(member => member.invocationId);
  const warnings = [];
  if (pendingApplied && current()) {
    try {
      applyPrimitiveState(context, allSucceeded ? command.successState : status === 'indeterminate' ? command.indeterminateState : command.errorState);
      if (succeeded) warnings.push(...await synchronizeUI(context, null, command, null, current, null, current, selectionCleared));
      if (allSucceeded && current() && lifecycle.closeOnSuccess) await lifecycle.closeOnSuccess(current);
    } catch (cause) {
      warnings.push({stage: 'synchronize', error: cause});
    }
  }
  const labels = results.filter(member => member.status !== 'skipped').map(member =>
    member.label + ': ' + (member.message || member.status.replaceAll('_', ' ')));
  const primary = error || results.find(member => member.error)?.error;
  const message = error ? commandErrorMessage(error) : labels.join(' · ');
  const visible = current();
  publish(context, key, {phase: status, guarded, pending: false, retryAllowed: !guarded, invocationId: id,
    message: visible ? message : guarded ? 'A previous submission needs verification before retrying.' : '',
    members: visible ? members : {}, error: visible ? primary || null : null, warnings: visible ? warnings : [],
    writerStatus: allSucceeded ? 'succeeded' : status === 'indeterminate' ? 'indeterminate' : accepted ? 'failed' : 'not_invoked',
    syncStatus: succeeded && visible ? warnings.length ? 'partial_failure' : 'succeeded' : 'not_started'});
  const result = {accepted, status, invocationId: id, members, warnings, ...(primary && {error: primary})};
  if (current()) notifyLifecycle(lifecycle, 'onSettled', result);
  return result;
}

function ambiguousWriterFailure(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  return (
    status === 408 ||
    status >= 500 ||
    error?.name === 'AbortError' ||
    error?.name === 'TimeoutError' ||
    error?.name === 'TypeError' ||
    ['request_superseded', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ERR_NETWORK'].includes(error?.code)
  );
}

function preparedInputs(context, command, extras, fallback, base) {
  return mergeCommandParameters(base, command.payload ? prepareResourcePayload(context, command.payload, extras) : fallback);
}

function verifiedWriterInput(command, parameters, id) {
  const input = {...parameters, ...(command.invocationParameter ? {[command.invocationParameter]: id} : {})};
  return {parameters: input, expected: submittedIdentities(command.receiptIdentity, input)};
}

// Every writer uses the same invocation receipt and timeout boundary.
function dispatchCommandWriter(target, command, input, id, requireRecords, started, strictReceipt = false, presentationCurrent, admission) {
  let open = true, admitted = false;
  const check = admission && (() => {
    if (!open || !admission()) throw Object.assign(new Error('The reviewed scope changed. Reopen the dialog.'), {code:'reviewed_scope_changed'});
  });
  if (check) {
    if (!target.handlers.dataSource.fetchCollection.supportsReviewedDispatch) {
      throw new Error('This datasource does not support reviewed dispatch.');
    }
    check();
  } else target.handlers.dataSource.setInputParameters(input.parameters);
  const completion = awaitWriter(
    target,
    () => {
      if (admission) check();
      const options = {
        ...(admission ? {parameters:input.parameters, admitWriter: () => { check(); if (!admitted) { admitted = true; started(); } }} : {}),
        cache: {bypassCache: true},
        invocationId: id,
        ...(requireRecords ? {result: command.receiptIdentity ? 'identityRecords' : strictReceipt ? 'orderedRecords' : 'records'} : {})
      };
      let result;
      try {
        result = target.handlers.dataSource.fetchCollection(options);
      } catch (error) {
        if (!admission) started();
        throw error;
      }
      if (!admission && (!strictReceipt || result !== false)) started();
      return result;
    },
    Math.max(1000, Number(command.timeoutMs) || 30000),
    requireRecords,
    presentationCurrent && (!requireRecords || command.receiptIdentity) ? {
      current: presentationCurrent,
      requireAcknowledgement: Boolean(admission) || Object.keys(command.successFormState || {}).length > 0,
      retain: completion => retainMutationAcknowledgement(target.identity?.dataSourceId, id, completion),
    } : undefined
  );
  if (!admission) return completion;
  return completion.then(outcome => {
    open = false;
    if (!admitted && outcome.status !== 'failed') {
      const error = Object.assign(new Error('The reviewed write did not reach its transport.', {cause:outcome.error}), {code:'writer_not_dispatched'});
      settleDataSourceRequest(target.identity?.dataSourceId, id, error);
      return {status:'failed', error};
    }
    return outcome;
  });
}

// One retry belongs to the existing command entry. Observe published edits
// through the failed attempt, including an edit followed by a change back.
export function discardFileRetry(context, command, presentationToken) {
  const retry = stateEntry(context, commandGuardKey(command))?.fileRetry;
  if (retry?.presentationToken === presentationToken) retry?.discard();
}

function captureFileRetry(context, command, entry, lifecycle, dialog, origin, scopeCurrent, scope, fields) {
  const {presentationToken} = lifecycle;
  const signals = context.signals || {};
  const submitted = submittedFormFields(context, fields, 'reuseReceiptForFile');
  const metadata = findMetadataSignal(context.identity?.windowId);
  const observed = [signals.input, signals.collection, signals.authorization, signals.selection, metadata,
    origin?.signals?.input, origin?.signals?.form].filter(Boolean);
  const read = signal => signal.peek?.() ?? signal.value;
  const values = observed.map(read);
  const draft = signals.form && read(signals.form);
  const windowForm = signals.windowForm;
  let windowValue = windowForm && read(windowForm);
  let expectedPatch;
  const sameWindow = () => {
    if (!windowForm || read(windowForm) === windowValue) return true;
    if (!expectedPatch || !equal(read(windowForm), expectedPatch)) return false;
    windowValue = read(windowForm);
    expectedPatch = undefined;
    return true;
  };
  const previous = entry.fileRetry;
  const owner = stableContextOwner(context.Context?.(command.dataSourceRef));
  const candidates = previous?.matches(context, command, presentationToken, owner, scope, dialog, origin)
    ? previous.receipts : new Map();
  previous?.discard();
  let dispose;
  let stale = false;
  const retry = {
    receipts: new Map(), candidates, presentationToken, submitted, used: new Map(),
    // Only the command's own declared state transition may replace the
    // window form. A change to any other field ends this submission.
    applyState(patch) {
      if (windowForm && patch && sameWindow()) expectedPatch = {...windowValue, ...patch};
      try { applyPrimitiveState(context, patch); }
      finally { sameWindow(); expectedPatch = undefined; }
    },
    sameScope: () => !stale && sameWindow() && scopeCurrent() && lifecycle.isPresent?.() !== false &&
      observed.every((signal, i) => Object.is(read(signal), values[i])),
    current: () => !retry.edited && retry.sameScope() && (!signals.form || read(signals.form) === draft) &&
      submittedFormFieldsMatch(context, submitted),
    matches: (next, spec, token, writer, nextScope, nextDialog, nextOrigin) =>
      presentationToken === token && owner === writer && equal(scope, nextScope) &&
      dialog === nextDialog && origin?.signals?.form === nextOrigin?.signals?.form &&
      ['form','input','collection','windowForm','authorization','selection'].every(name => signals[name] === next.signals?.[name]) &&
      context.identity?.windowId === next.identity?.windowId &&
      context.identity?.dataSourceRef === next.identity?.dataSourceRef &&
      (metadata || context.metadata === next.metadata) && equal(command, spec) && retry.current(),
    discard() {
      stale = true;
      dispose?.();
      if (entry.fileRetry === retry) delete entry.fileRetry;
    },
  };
  dispose = watchCommandScope(context, dialog, origin?.signals, [], () => {
    if (!retry.sameScope()) retry.discard();
    else if (!retry.current()) {
      retry.edited = true;
      retry.candidates.clear();
      retry.receipts.clear();
      if (entry.fileRetry === retry) retry.discard();
    }
  }, [...observed, windowForm, signals.form]);
  return retry;
}

async function invokePreparationStep(context, command, key, sequence, current, {eligible = () => true, cleanup = false, reviewed = false, fileField} = {}) {
  const id = command.commandId;
  let acquired = false,
    invoked = false,
    target;
  try {
    if (!current()) throw stepError('superseded', id, new Error('Command scope changed during preparation.'));
    if (command.prepare && (!eligible() || !commandValidationPasses(context, command)))
      throw stepError('invalid', id, new Error(command.invalidMessage || 'The preparation step is not eligible.'));
    const extras = withStepReceipts(sequence);
    const ref = command.dataSourceRef;
    const resolved = mutationCommandTargetParameters(resolveParameters(command.parameters || [], context) || {}, ref);
    let parameters = preparedInputs(context, command, extras, sequence.base, resolved);
    if (command.prepare) parameters = await prepareCommandParameters(context, command, parameters, extras);
    if (!current()) throw stepError('superseded', id, new Error('Command scope changed before writer invocation.'));
    if (!eligible() || !commandValidationPasses(context, command)) {
      throw stepError(
        'invalid',
        id,
        new Error(command.invalidMessage || 'Preparation eligibility changed before dispatch.')
      );
    }
    target = context.Context?.(ref);
    if (!target?.handlers?.dataSource?.setInputParameters || !target?.handlers?.dataSource?.fetchCollection) {
      throw new Error('Preparation writer is unavailable: ' + ref);
    }
    const files = fileField && sequence.files;
    const file = files && files.submitted.get(fileField);
    if (files) {
      if (!file.present || file.value == null || file.value === '' || (Array.isArray(file.value) && !file.value.length))
        throw stepError('invalid', id, new Error('The upload requires a selected file.'));
      files.used.set(fileField, file);
      const saved = files.candidates.get(id);
      files.candidates.delete(id);
      if (file.revision && saved?.owner === stableContextOwner(target) && equal(saved.parameters, parameters)) {
        files.receipts.set(id, saved);
        return saved.receipt;
      }
    }
    acquired = acquireTransport(target, key);
    if (!acquired) throw stepError('transport_busy', id, new Error('Another command is using this writer.'));
    const invocationId = invocationID();
    const retained = file?.revision ? snapshotFormValue(parameters) : null;
    const input = verifiedWriterInput(command, parameters, invocationId);
    const response = await dispatchCommandWriter(
      target,
      command,
      input,
      invocationId,
      true,
      () => {
        invoked = true;
        sequence.attempted = true;
      },
      true, undefined, reviewed || (!cleanup && sequence.files) ? () => current() && eligible() && commandValidationPasses(context, command) : undefined
    );
    const writer = cleanup ? response : classifyWriterReceipt(response, command, input.expected);
    if (writer.status !== 'succeeded') {
      const unknown = writer.status === 'indeterminate' || (invoked && ambiguousWriterFailure(writer.error));
      if (unknown) {
        stateEntry(context, key).unknownTransport = target;
        acquired = false;
      }
      throw stepError(unknown ? 'indeterminate' : 'failed', id, writer.error);
    }
    const receipt = Object.freeze({invocationId, rows: frozenCopy(writer.records)});
    if (retained && current()) files.receipts.set(id, {owner: stableContextOwner(target), parameters: retained, receipt});
    return receipt;
  } catch (cause) {
    if (cause?.stepStatus) throw cause;
    throw stepError('failed', id, cause);
  } finally {
    if (acquired) releaseTransport(target, key);
  }
}

async function unwindPreparation(context, root, sequence, key, current, presentationCurrent, warnings) {
  if (!sequence.cleanups.length) return false;
  if (!current()) {
    if (root.reviewedScope) warnings.push({stage:'cleanup', message:'The review changed before cleanup could run.'});
    return false;
  }
  publish(context, key, {phase: 'cleaning_up', guarded: true, pending: false, retryAllowed: false, message: 'Cleaning up…'});
  if (presentationCurrent()) {
    try {
      applyPrimitiveState(context, root.cleanupState);
    } catch (error) {
      warnings.push({stage: 'cleanupState', error});
    }
  }
  for (const command of sequence.cleanups.reverse()) {
    if (!current()) return true;
    try {
      const receipt = await invokePreparationStep(context, command, key, sequence, current, {cleanup: true, reviewed: root.reviewedScope != null});
      if (
        command.receiptWhen &&
        !evaluateCondition(command.receiptWhen, (leaf) => {
          const field = leaf.field || leaf.selector || leaf.key;
          return resolveSelectorParts(receipt.rows, field.split('.'), true);
        })
      ) {
        throw new Error('The cleanup writer did not confirm the requested operation.');
      }
    } catch (error) {
      warnings.push({
        stage: 'cleanup',
        dataSourceRef: command.dataSourceRef,
        commandId: command.commandId,
        error: error.primary ?? error
      });
      if (error.stepStatus === 'indeterminate' || error.stepStatus === 'superseded') return true;
    }
  }
  return !current();
}

function validFormField(field) {
  return typeof field === 'string' && field !== '' && field.trim() === field &&
    !/[.:/\[\]]/.test(field) && !['__proto__', 'constructor', 'prototype'].includes(field);
}

// Preserve immutable strings when snapshotting JSON-shaped drafts and writer
// arguments. Delegate other structured values to the normal snapshot operation.
function snapshotFormValue(root) {
  if (root == null || typeof root !== 'object') return parameterSnapshot(root);
  const seen = new WeakMap();
  const useStructuredClone = Symbol();
  function copy(value) {
    if (typeof value === 'function' || typeof value === 'symbol') throw useStructuredClone;
    if (value == null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
    if (!array && proto && Object.getPrototypeOf(proto) !== null) throw useStructuredClone;
    const result = array ? new Array(value.length) : {};
    seen.set(value, result);
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw useStructuredClone;
      Object.defineProperty(result, key, {value: copy(descriptor.value), writable: true, configurable: true, enumerable: true});
    }
    return result;
  }
  try { return copy(root); }
  catch (error) {
    if (error !== useStructuredClone) throw error;
    return parameterSnapshot(root);
  }
}

function submittingForm(context) {
  return context.signals?.form?.peek?.() ?? context.handlers?.dataSource?.peekFormData?.() ?? {};
}

function captureFormPatch(context, patch, clearFields, open, property = 'successFormState', form) {
  if (patch == null) return null;
  if (typeof patch !== 'object' || Array.isArray(patch)) throw new Error(property + ' requires a map of literal fields.');
  const fields = Object.keys(patch);
  if (!fields.length) return null;
  if (!open || typeof context.handlers?.dataSource?.setEditedFormData !== 'function') {
    throw new Error(property + ' requires a live submitting dialog form.');
  }
  form ??= submittingForm(context);
  const snapshot = new Map(), fileRevisions = new Map();
  for (const field of fields) {
    if (!validFormField(field) || clearFields?.includes(field)) throw new Error('Invalid or conflicting ' + property + ' field.');
    fileRevisions.set(field, submittedFileRevision(context, field));
    if (Object.hasOwn(form, field)) snapshot.set(field, snapshotFormValue(form[field]));
  }
  return {patch: parameterSnapshot(patch), fields, snapshot, fileRevisions};
}

function applyFormPatch(context, {patch, fields, snapshot}) {
  const source = context.handlers.dataSource;
  const form = submittingForm(context);
  if (fields.every(field => Object.hasOwn(form, field) === snapshot.has(field) && equal(form[field], snapshot.get(field)))) {
    source.setEditedFormData({values: {...form, ...patch}});
    return true;
  }
  return false;
}

// Hooks consume detached snapshots and may use actions registered in the same window.
export function draftHookContext(context) {
  const signals = {};
  for (const key of ['authorization', 'windowForm', 'selection', 'form', 'input']) {
    const signal = context.signals?.[key];
    if (!signal) continue;
    let captured = false, value;
    const read = () => {
      if (!captured) {
        value = parameterSnapshot(signal.peek?.() ?? signal.value);
        captured = true;
      }
      return value;
    };
    signals[key] = {peek: read, get value() {return read();},
      set value(_) {throw new Error('A draft hook cannot change a live signal.');}};
  }
  return {
    identity: {...context.identity}, metadata: {windowKey: context.metadata?.windowKey},
    authorization: signals.authorization ? signals.authorization.peek() : parameterSnapshot(context.authorization),
    signals, lookupHandler: name => context.lookupHandler(name),
  };
}

function applySettledFormPatch(context, name, {status, invocationId, commandId, writerRecords, readbackRows = [], warnings = [], error},
                               current, clearFields) {
  if (!name || !current()) return;
  let invokingReceiptHandler = false;
  try {
    const handler = context.lookupHandler?.(name);
    if (typeof handler !== 'function') throw new Error('The settledFormPatch handler is unavailable.');
    if (!current()) return;
    const form = submittingForm(context);
    const errorInfo = cause => cause == null ? null : {message: cause.message ?? String(cause)};
    const result = {status, invocationId, ...(commandId != null && {commandId}), writerRecords, readbackRows,
      warnings: warnings.map(warning => ({stage: warning.stage, error: errorInfo(warning.error)})), error: errorInfo(error)};
    const args = {context: draftHookContext(context), result: commandId != null ? frozenCopy(result) : parameterSnapshot(result), form: snapshotFormValue(form)};
    invokingReceiptHandler = commandId != null;
    const patch = handler(args);
    invokingReceiptHandler = false;
    if (patch == null) return;
    if (patch instanceof Promise) patch.catch(() => {});
    if (typeof patch !== 'object' || typeof patch.then === 'function' ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(patch))) {
      throw new Error('settledFormPatch must synchronously return a plain form patch.');
    }
    if (!current()) return;
    assertSafeAssignmentKeys(patch);
    const captured = captureFormPatch(context, patch, clearFields, true, 'settledFormPatch', form);
    if (captured && submittedFileChoicesMatch(context, captured) && current()) applyFormPatch(context, captured);
  } catch (error) {
    // A receipt adapter may throw an ordinary Error to explain why its acknowledged receipt cannot settle the form.
    const message = invokingReceiptHandler && error instanceof Error && Object.getPrototypeOf(error) === Error.prototype &&
      typeof error.message === 'string' ? error.message.split(/[\r\n\u2028\u2029]/, 1)[0].trim() : '';
    return {stage: 'settledFormPatch', error, ...(message && {message})};
  }
}

function submittedFormFields(context, fields, property = 'clearFormFields') {
  if (!fields?.length) return null;
  const submitted = new Map();
  const form = submittingForm(context);
  for (const field of fields) {
    if (!validFormField(field) || submitted.has(field)) {
      throw new Error(property + ' requires distinct top-level form field names.');
    }
    // Published form edits replace values. Retain references to the submitted
    // values so this check never serializes or duplicates file contents.
    const present = Object.hasOwn(form, field);
    submitted.set(field, {present, value: present ? form[field] : undefined, revision: submittedFileRevision(context, field)});
  }
  return submitted;
}

function submittedFormFieldsMatch(context, submitted) {
  if (!submitted) return true;
  const form = submittingForm(context);
  for (const [field, {present, value, revision}] of submitted) {
    if (present !== Object.hasOwn(form, field) || (present && !Object.is(value, form[field])) ||
        !fileRevisionMatches(context, field, revision)) return false;
  }
  return true;
}

function submittedFileChoicesMatch(context, formPatch, clearFields) {
  if (formPatch) for (const [field, revision] of formPatch.fileRevisions) {
    if (!fileRevisionMatches(context, field, revision)) return false;
  }
  if (clearFields) for (const [field, saved] of clearFields) {
    if (!fileRevisionMatches(context, field, saved.revision)) return false;
  }
  return true;
}

function clearSubmittedFields(context, submitted, warnings) {
  if (!submitted) return;
  try {
    const source = context.handlers?.dataSource;
    const form = context.signals?.form?.peek?.() ?? source?.peekFormData?.() ?? {};
    const patch = {};
    for (const [key, {value: original, revision}] of submitted) {
      if (!fileRevisionMatches(context, key, revision) || original == null || !Object.is(form[key], original)) continue;
      if (Array.isArray(original) && original.length === 0) continue;
      patch[key] = Array.isArray(original) ? [] : null;
    }
    if (!Object.keys(patch).length) return;
    source.setEditedFormData({values: {...form, ...patch}});
    return patch;
  } catch (error) {
    warnings.push({stage: 'clearFormFields', error});
  }
}

// A failed write keeps its original transport error and lease. The action can
// only project local feedback and request already-declared synchronization.
async function settleWriterFailure(context, command, action, invocationId, error, unknown, lifecycle, current, warnings, selectionCleared, refreshIds) {
  if (!current()) return;
  const status = unknown ? 'indeterminate' : 'failed';
  let result;
  if (error?.name !== 'AbortError' && error?.raw?.name !== 'AbortError' && error?.code !== 'request_superseded') {
    try {
      const http = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
      const evidence = Object.freeze({
        commandId: commandGuardKey(command), invocationId, status,
        httpStatus: Number.isInteger(http) && http >= 100 && http <= 599 ? http : null,
        code: typeof error?.code === 'string' && error.code ? error.code : null,
      });
      const snapshot = draftHookContext(context);
      delete snapshot.lookupHandler;
      const patch = action({context: snapshot, form: frozenCopy(submittingForm(context)), result: evidence});
      if (patch != null) {
        if (patch instanceof Promise) patch.catch(() => {});
        const plain = value => value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
        if (!plain(patch) || Object.keys(patch).some(key => !['state','refresh','close'].includes(key)) ||
            ['refresh','close'].some(key => Object.hasOwn(patch, key) && typeof patch[key] !== 'boolean') ||
            (Object.hasOwn(patch,'state') && (!plain(patch.state) || !Object.keys(patch.state).every(validFormField)))) {
          throw new Error('failureHandler must return a synchronous state patch and optional refresh or close flags.');
        }
        assertSafeAssignmentKeys(patch);
        result = parameterSnapshot(patch);
      }
    } catch (secondary) { warnings.push({stage:'failureHandler', error:secondary}); }
  }
  if (!current()) return;
  const defaults = unknown ? command.indeterminateState : command.errorState;
  try { applyPrimitiveState(context, result?.state ? {...defaults, ...result.state} : defaults); }
  catch (secondary) { warnings.push({stage:unknown ? 'indeterminateState' : 'errorState', error:secondary}); }
  if (result?.refresh && current()) {
    try { warnings.push(...await synchronizeUI(context, null, {refresh:command.refresh, failureHandler:command.failureHandler}, null, current, null, current, selectionCleared, undefined, refreshIds)); }
    catch (secondary) { warnings.push({stage:'refresh', error:secondary}); }
  }
  if (result?.close && current()) {
    try { await lifecycle.closeOnFailure?.(current); }
    catch (secondary) { warnings.push({stage:'close', error:secondary}); }
  }
}

export async function executeCommand(context, command = {}, extras = {}, lifecycle = {}) {
  const targetRef = String(command.dataSourceRef || '').trim();
  const key = commandGuardKey(command);
  const grouped = command.group != null;
  if ((!targetRef && !grouped) || !key || getCommandState(context, command).guarded) return {accepted: false, status: 'suppressed'};
  if (!acquireSerialization(context, command, key)) {
    publish(context, key, {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: 'Another command in this group is running.', writerStatus: 'not_invoked', syncStatus: 'not_started'});
    return {accepted: false, status: 'group_busy'};
  }
  const protectedWindow = context?.identity?.protectedWindow === true;
  const windowId = context?.identity?.windowId;
  const authorizationEpoch = protectedWindow ? protectedWindowEpoch(windowId) : null;
  const ordered = Array.isArray(command.before) && command.before.length > 0;
  const reuseFiles = ordered && command.before.some(step => step?.reuseReceiptForFile);
  const clearFields = Array.isArray(command.clearFormFields) && command.clearFormFields.length > 0;
  const reviewed = command.reviewedScope != null;
  const receiptPatch = command.settledFormPatchSource === 'receipt';
  const failurePatch = command.failureHandler != null;
  const reviewedRefresh = command.refresh?.some(item => item.clearSubmittedSelection != null || item.resetPageOnSuccess === true);
  const guardedFooter = failurePatch || reviewedRefresh;
  const refreshIds = reviewedRefresh ? new Map() : null;
  const selectiveSignals = reviewedRefresh ? new Set() : null;
  let failureAction, failureMetadata, failureRevision, failureForm;
  let failureStale = false;
  const deferredRefreshes = command.refresh?.filter(refresh => refresh.afterDialogAction) || [];
  const closesDialog = Boolean(lifecycle.dialogId) && typeof lifecycle.closeOnSuccess === 'function';
  const needsExactReceipt = grouped || ordered || clearFields || closesDialog || command.receiptWhen != null || command.receiptIdentity != null;
  let submittedFields;
  let receiptFields;
  let formPatch;
  let sequence = null;
  let originalScope;
  let dialogSignal;
  let dialogProps;
  let origin;
  let validationContext = context;
  let readback;
  let disposeReadbackWatch;
  let disposeReceiptWatch;
  let recoveryReader;
  let prepareRead, releasePrepareRead;
  let prepareReadStale = false;
  let receiptScopeInvalidated = false;
  let scopeInvalidated = false;
  let scopeCaptured = false;
  const entry = stateEntry(context, key);
  const peek = signal => signal?.peek?.() ?? signal?.value;
  const authorityOf = candidate => peek(candidate?.signals?.authorization) ?? candidate?.authorization ?? null;
  const authority = () => JSON.stringify((receiptPatch || reuseFiles || guardedFooter) && origin ? [authorityOf(context), authorityOf(origin)] : authorityOf(context));
  const selection = () => {
    if (!needsExactReceipt && !command.prepareRead) return null;
    const local = context?.signals?.selection;
    // Only a physically admitted writer can stop guarding the implicit
    // selection on a reader with explicit submitted identities. Declared
    // review rules and the caller's other signals remain live throughout.
    const current = writerInvoked && selectiveSignals?.has(local) ? null : peek(local) ?? null;
    if (!origin?.signals?.selection || (writerInvoked && selectiveSignals?.has(origin.signals.selection))) return JSON.stringify(current);
    const selected = peek(origin.signals.selection) ?? null;
    const keys = selectedRowKeys(origin);
    // Use the same datasource identities as selection itself. When a source
    // cannot identify its rows, fall back to the exact selection snapshot.
    const evidence = keys || selected;
    return JSON.stringify(origin.signals.selection === local ? evidence : [current, evidence]);
  };
  const scopeSnapshot = () => ({authority: authority(), selection: selection()});
  const authorizationIsCurrent = () => (!protectedWindow || protectedWindowEpoch(windowId) === authorizationEpoch)
    && (!originalScope || (authority() === originalScope.authority &&
      ((!needsExactReceipt && command.prepareRead && writerInvoked) || selection() === originalScope.selection)));
  const presentationCurrent = () => !dialogSignal || (dialogSignal.peek()?.open === true && dialogSignal.peek().props === dialogProps);
  const reviewCurrent = () => !reviewed || (presentationCurrent() && reviewedScopeCurrent(context, command.reviewedScope, dialogProps));
  const uiIsCurrent = () => reviewCurrent() && authorizationIsCurrent() && presentationCurrent();
  const receiptPresentationCurrent = () => !receiptScopeInvalidated && uiIsCurrent() && lifecycle.isPresent?.() !== false;
  const receiptDraftCurrent = () => receiptPresentationCurrent() && submittedFormFieldsMatch(context, receiptFields);
  const failureCurrent = () => !failureStale && receiptDraftCurrent() &&
    (failureMetadata?.peek() ?? context.metadata) === failureRevision && peek(context.signals?.form) === failureForm;
  const originalCurrent = guardedFooter ? failureCurrent : receiptPatch ? receiptDraftCurrent : uiIsCurrent;
  const acceptClearedSelection = guardedFooter ? destination => {
    const cleared = destination?.signals?.selection;
    if (!cleared || (cleared !== context.signals?.selection && cleared !== origin?.signals?.selection)) return;
    if (!editableCollectionRows(peek(cleared) || {}).length) originalScope.selection = selection();
  } : undefined;
  const admissionCurrent = () => (!sequence?.files || sequence.files.current()) && originalCurrent() && (!prepareRead || (!prepareReadStale && prepareRead.current()));
  const readbackScopeCurrent = () => {
    if (scopeInvalidated || !uiIsCurrent() || lifecycle.isPresent?.() === false) return false;
    try { return equal(readback.scope, readbackScope(readback.spec, context)); }
    catch { return false; }
  };
  const finishReadbackScope = () => {
    disposeReadbackWatch?.();
    disposeReadbackWatch = null;
    delete entry.verificationRetry;
  };
  // Plain commands retain their declared window-wide state and owner refresh.
  // Dialog-local feedback belongs to the presentation that initiated the call.
  const windowEffectsCurrent = needsExactReceipt || reviewed ? uiIsCurrent : authorizationIsCurrent;
  const rootEligible = () => commandValidationPasses(validationContext, command);
  let priorPending;
  const beginPending = () => {
    if (reviewed && presentationCurrent()) priorPending = trackReviewedPending(context, dialogProps, command.pendingState);
    if (sequence?.files) sequence.files.applyState(command.pendingState);
    else applyPrimitiveState(context, command.pendingState);
  };
  const superseded = (accepted, invocationId = '') => {
    const staleReview = reviewed && !reviewCurrent();
    const error = new Error(staleReview ? 'The reviewed scope changed. Reopen the dialog.' : 'Authorization context changed before command completion.');
    error.code = staleReview ? 'reviewed_scope_changed' : 'request_superseded';
    publish(context, key, {phase: 'failed', guarded: false, pending: false, retryAllowed: true, error,
      message: staleReview ? (presentationCurrent() ? error.message : '') : 'Authorization context changed. Reopen this window.',
      writerStatus: accepted ? 'failed' : 'not_invoked', syncStatus: 'not_started'});
    return {accepted, status: staleReview ? 'superseded' : 'failed', error, invocationId};
  };
  publish(context, key, {phase: 'validating', guarded: true, pending: false, retryAllowed: false, error: null, message: 'Validating…', writerStatus: 'not_invoked', syncStatus: 'not_started', ...(grouped && {members: {}})});
  let id = ordered || grouped ? invocationID() : '';
  let writerInvoked = false;
  let writerSucceeded = false;
  let transportAcquired = false;
  let target = null;
  const postWriteFailure = error => {
    const warnings = [{stage: 'post_write', error}];
    publish(context, key, {phase: 'succeeded', guarded: false, pending: false, retryAllowed: true, recoveryAvailable: false, error: null, message: 'Saved. Some related data could not be refreshed.', writerStatus: 'succeeded', syncStatus: 'partial_failure', warnings});
    if ((readback ? readbackScopeCurrent : uiIsCurrent)()) notifyLifecycle(lifecycle, 'onSettled', {status: 'succeeded', warnings, invocationId: id});
    return {accepted: true, status: 'succeeded', warnings, invocationId: id};
  };
  try {
    if (command.clearFormFields != null && !Array.isArray(command.clearFormFields)) throw new Error('Expected an array of clearFormFields.');
    if (command.settledFormPatchSource != null && command.settledFormPatchSource !== '' && !receiptPatch) {
      throw new Error('Expected receipt as the settledFormPatchSource.');
    }
    if (command.settledFormPatchFields != null && (!Array.isArray(command.settledFormPatchFields) ||
        (!receiptPatch && command.settledFormPatchFields.length))) {
      throw new Error('settledFormPatchFields requires receipt mode and an array of top-level form field names.');
    }
    validateWriterReceipt(command);
    if (grouped) validateCommandGroup(command);
    if (command.before != null && !Array.isArray(command.before)) throw new Error('Expected an array of preparation steps.');
    if (lifecycle.dialogId) {
      dialogSignal = findDialogSignal(`${windowId}Dialog${lifecycle.dialogId}`);
      dialogProps = dialogSignal?.peek()?.props;
      if ((command.reconcile?.verify || receiptPatch || guardedFooter || reuseFiles || command.prepareRead) && dialogProps?.context?.identity?.windowId === windowId) {
        origin = dialogProps?.context;
      }
    }
    if (guardedFooter) {
      if (failurePatch) failureAction = reviewedAction(context, command.failureHandler);
      const readers = new Set([targetRef]);
      for (const refresh of command.refresh || []) {
        const {dataSourceRef: ref, clearSubmittedSelection: subset} = refresh;
        if (subset != null || refresh.resetPageOnSuccess) {
          if (command.reviewedScope?.some(match => match.dataSourceRef === ref && match.source === 'selection') ||
              (String(command.reconcile?.mode || '').toLowerCase() === 'refetch' && command.reconcile.dataSourceRef === ref))
            throw new Error('A reviewed refresh cannot replace its selection proof or duplicate a reconciliation read.');
          if (subset != null) {
            if (refresh.clearSelection || subset.generated || subset.envelopeField != null)
              throw new Error('clearSubmittedSelection requires submitted identities without clearSelection.');
            validateWriterReceipt({receiptIdentity:subset});
            const signal = context.Context?.(ref)?.signals?.selection;
            if (!signal) throw new Error('The reviewed refresh selection is unavailable.');
            selectiveSignals.add(signal);
          }
        }
        const source = context.metadata?.dataSource?.[ref];
        const method = String(source?.service?.method || source?.method || 'GET').toUpperCase();
        if (typeof ref !== 'string' || !ref.trim() || ref.trim() !== ref || readers.has(ref) || !['GET','POST'].includes(method))
          throw new Error('failureHandler refreshes require distinct reader references.');
        readers.add(ref);
      }
      if ((failurePatch && !failureAction) || !dialogSignal || !presentationCurrent() || !reviewed || ordered || grouped || command.recovery ||
          command.reconcile?.verify || deferredRefreshes.length || (!command.receiptWhen && !command.receiptIdentity)) {
        throw new Error('failureHandler requires a named action and a single reviewed dialog writer with an explicit receipt.');
      }
      failureMetadata = findMetadataSignal(windowId);
      failureRevision = failureMetadata?.peek() ?? context.metadata;
      failureForm = peek(context.signals?.form);
    }
    if (reviewed && !reviewCurrent()) return superseded(false);
    if (deferredRefreshes.length && (!command.reconcile?.verify || !reviewed || !dialogSignal || !presentationCurrent())) {
      throw new Error('Deferred refresh requires a live reviewed dialog with verified readback.');
    }
    if (needsExactReceipt || lifecycle.dialogId || command.prepareRead) originalScope = scopeSnapshot();
    if (command.prepareRead) {
      if (lifecycle.dialogId && (!dialogSignal || !presentationCurrent())) return superseded(false);
      if (Object.hasOwn(extras, 'prepareRead')) {
        extras = {...extras};
        delete extras.prepareRead;
      }
      prepareRead = capturePrepareRead(context, command, targetRef);
      releasePrepareRead = watchCommandScope(context, dialogSignal, origin?.signals,
        prepareRead.bindings.map(parameter => ({parameter})),
        () => { if (!admissionCurrent()) prepareReadStale = true; },
        [context.signals?.form, prepareRead.metadata, ...(reviewed ? reviewedScopeSignals(context, command.reviewedScope) : [])]);
    }
    if (command.recovery != null) {
      const {dataSourceRef: ref, parameter} = command.recovery;
      const schema = context.metadata?.dataSource?.[ref];
      const reader = context.Context?.(ref);
      const method = String(schema?.service?.method || schema?.method || 'GET').trim().toUpperCase();
      if (!receiptPatch || !reviewed || !command.receiptWhen || command.receiptIdentity != null || typeof ref !== 'string' || !ref || ref.trim() !== ref ||
          ref === targetRef || reader === context.Context?.(targetRef) || !validFormField(parameter) ||
          !schema || !['GET', 'POST'].includes(method) || !reader?.handlers?.dataSource?.fetchRecords ||
          command.before?.some(step => step.command?.dataSourceRef === ref || step.cleanup?.dataSourceRef === ref)) {
        throw new Error('Recovery requires reviewed receipt settlement, a distinct reader and a named correlation parameter.');
      }
      recoveryReader = {reader, schema, parameter};
    }
    if (receiptPatch) {
      const name = command.settledFormPatch;
      if (typeof name !== 'string' || !name || name.trim() !== name ||
          !dialogSignal || !presentationCurrent() || lifecycle.isPresent?.() === false ||
          typeof context.handlers?.dataSource?.setEditedFormData !== 'function' ||
          grouped || command.reconcile?.verify || (command.receiptWhen == null && command.receiptIdentity == null)) {
        throw new Error('Receipt settlement requires a named patch on a live dialog and an explicit writer receipt without grouped writes or verified readback.');
      }
    } else if (command.settledFormPatch != null) {
      const name = command.settledFormPatch;
      if (typeof name !== 'string' || !name.trim() || !command.reconcile?.verify || !dialogSignal ||
          !presentationCurrent() || typeof context.handlers?.dataSource?.setEditedFormData !== 'function') {
        throw new Error('settledFormPatch requires a named handler on a live dialog footer with verified readback.');
      }
    }
    if (receiptPatch || guardedFooter) {
      const sources = reviewedScopeSignals(context, command.reviewedScope);
      if (guardedFooter) sources.push(failureMetadata, context.signals?.form);
      disposeReceiptWatch = watchCommandScope(context, dialogSignal, origin?.signals, [], () => {
        if (!scopeCaptured) return;
        if (!receiptPresentationCurrent()) {
          receiptScopeInvalidated = true;
          entry.recovery?.discard();
        }
        if (guardedFooter && !failureCurrent()) failureStale = true;
      }, sources);
      scopeCaptured = true;
    }
    if (command.reconcile?.verify) {
      const spec = command.reconcile;
      const reader = context.Context?.(spec.dataSourceRef);
      const schema = context.metadata?.dataSource?.[spec.dataSourceRef];
      if (!reader?.handlers?.dataSource?.fetchRecords || !schema || reader === context.Context?.(targetRef)) {
        throw new Error('Verified readback reader datasource is unavailable or is the writer.');
      }
      const method = String(schema.service?.method || schema.method || 'GET').trim().toUpperCase();
      if (method !== 'GET' && method !== 'POST') throw new Error('Verified readback requires a read transport.');
      if (lifecycle.dialogId && (!dialogSignal || !presentationCurrent())) {
        throw new Error('The verification dialog is no longer open.');
      }
      readback = {spec, reader, schema, scope: readbackScope(spec, context)};
      disposeReadbackWatch = watchCommandScope(context, dialogSignal, {selection: origin?.signals?.selection}, spec.verify.scope, () => {
        if (scopeCaptured && !readbackScopeCurrent()) {
          scopeInvalidated = true;
          entry.verificationRetry?.invalidate();
        }
      });
      scopeCaptured = true;
    }
    formPatch = captureFormPatch(context, command.successFormState, command.clearFormFields, dialogSignal && presentationCurrent());
    if (ordered) {
      sequence = sequenceInputs(extras);
      const problem = sequenceDefinitionError(command);
      if (problem) throw new Error(problem);
    }
    if (reuseFiles) {
      const fields = command.before.map(step => step.reuseReceiptForFile).filter(Boolean);
      sequence.files = captureFileRetry(context, command, entry, lifecycle, dialogSignal, origin, originalCurrent, originalScope, fields);
    } else entry.fileRetry?.discard();
    const resolved = resolveParameters(command.parameters || [], context) || {};
    if (!commandValidationPasses(context, command)) {
      const error = new Error(command.invalidMessage || 'This action is not currently valid.');
      publish(context, key, {phase: 'failed', guarded: false, pending: false, retryAllowed: true, error, message: error.message, writerStatus: 'not_invoked'});
      notifyLifecycle(lifecycle, 'onRejected', {status: 'invalid', error});
      return {accepted: false, status: 'invalid', error};
    }
    submittedFields = submittedFormFields(context, command.clearFormFields);
    if (receiptPatch) receiptFields = submittedFormFields(context, command.settledFormPatchFields, 'settledFormPatchFields');
    let formSynchronization = command.synchronizeForm === true && context?.signals?.form
      ? {expectedForm: parameterSnapshot(context.signals.form.peek?.() ?? context.signals.form.value)} : null;
    const baseParameters = mutationCommandTargetParameters(resolved, targetRef);
    const groupExtras = grouped ? parameterSnapshot(extras) : null;
    let preparedSnapshot = sequence || grouped ? null : preparedInputs(context, command, extras, extras, baseParameters);
    let preparationExtras = command.prepare && !sequence && !grouped ? parameterSnapshot(extras) : null;
    const confirmation = resolveCommandConfirmation(command, extras);
    if (confirmation) {
      if (typeof lifecycle.confirm !== 'function') {
        const error = new Error('Confirmation is required but no confirmation service is available.');
        publish(context, key, {phase: 'failed', guarded: false, pending: false, retryAllowed: true, error, message: error.message, writerStatus: 'not_invoked'});
        return {accepted: false, status: 'confirmation_unavailable', error};
      }
      publish(context, key, {phase: 'confirming', guarded: true, message: confirmation});
      if (!await lifecycle.confirm(confirmation)) {
        publish(context, key, {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: '', writerStatus: 'not_invoked', syncStatus: 'not_started'});
        return {accepted: false, status: 'cancelled'};
      }
    }
    if (grouped) {
      const selectionCleared = destination => {
        if (destination?.signals?.selection && destination.signals.selection === context.signals?.selection) originalScope.selection = selection();
      };
      const group = await runCommandGroup(context, command, key, id, baseParameters, groupExtras, uiIsCurrent, lifecycle, selectionCleared, beginPending);
      if (reviewed && !group.accepted && !reviewCurrent()) return {...superseded(false, id), members:group.members};
      if (reviewed && group.status === 'partial_failure' && !uiIsCurrent() &&
          Object.values(group.members).every(member => ['succeeded','skipped','not_invoked'].includes(member.status))) {
        guardAcknowledgedPresentation(context, key, id, dialogSignal, dialogProps, true);
        return group;
      }
      if (reviewed && group.status === 'succeeded' && !uiIsCurrent()) {
        guardAcknowledgedPresentation(context, key, id, dialogSignal, dialogProps);
        return {...group, status: 'superseded', writerStatus: 'succeeded'};
      }
      return group;
    }
    if (sequence) {
      if (!admissionCurrent() || (confirmation && !rootEligible())) throw stepError('superseded','',new Error('Command eligibility changed before preparation.'));
      validationContext = pendingValidationContext(context, command.pendingState, peek(context.signals?.windowForm) || {});
      beginPending();
      for (const step of command.before) {
        if (!admissionCurrent()) throw stepError('superseded',step.command.commandId,new Error('Command scope changed.'));
        if (step.when && !evaluatePlainVisibleWhen(step.when,context)) {
          sequence.files?.receipts.delete(step.command.commandId);
          continue;
        }
        publish(context,key,{phase:'preparing',guarded:true,pending:true,retryAllowed:false,invocationId:id,writerStatus:'not_invoked',message:step.command.label || 'Preparing…'});
        const stepEligible = () => rootEligible() && (!step.when || evaluatePlainVisibleWhen(step.when, context));
        const receipt = await invokePreparationStep(context, step.command, key, sequence, admissionCurrent, {eligible: stepEligible, reviewed, fileField: step.reuseReceiptForFile});
        sequence.receipts[step.command.commandId] = receipt;
        if (step.cleanup) sequence.cleanups.push(step.cleanup);
      }
      if (!admissionCurrent()) throw stepError('superseded','',new Error('Command scope changed after preparation.'));
      preparationExtras = withStepReceipts(sequence);
      preparedSnapshot = preparedInputs(context,command,preparationExtras,sequence.base,baseParameters);
    }
    if (command.prepare) {
      if (!admissionCurrent() || (prepareRead && !rootEligible())) {
        if (needsExactReceipt || prepareRead) throw stepError('superseded', '', new Error('Command scope changed before final preparation.'));
        return superseded(false);
      }
      publish(context, key, {phase: 'preparing', guarded: true, pending: false, retryAllowed: false, message: 'Preparing…', writerStatus: 'not_invoked'});
      preparedSnapshot = await prepareCommandParameters(context, command, preparedSnapshot, preparationExtras, prepareRead, admissionCurrent);
    }
    if (!admissionCurrent()) {
      if (needsExactReceipt) throw stepError('superseded', '', new Error('Command scope changed before the final write.'));
      return superseded(false);
    }
    if (readback && !readbackScopeCurrent()) throw stepError('superseded', '', new Error('The verification scope changed before submission.'));
    if ((needsExactReceipt || reviewed || prepareRead) && !rootEligible()) throw stepError('invalid', '', new Error(command.invalidMessage || 'Command eligibility changed before the final write.'));
    if (!submittedFileChoicesMatch(context, formPatch, submittedFields)) {
      throw stepError('invalid', '', new Error('The selected file changed before submission.'));
    }
    target = context?.Context?.(targetRef);
    if (!target?.handlers?.dataSource?.setInputParameters || !target?.handlers?.dataSource?.fetchCollection) throw new Error(`Command datasource is unavailable: ${targetRef}`);
    if (!acquireTransport(target, key)) {
      if (sequence) throw stepError('transport_busy','',new Error('Another command is using this writer.'));
      publish(context, key, {phase: 'idle', guarded: false, pending: false, retryAllowed: true, error: null, message: 'Another command is using this datasource.', writerStatus: 'not_invoked', syncStatus: 'not_started'});
      return {accepted: false, status: 'transport_busy'};
    }
    transportAcquired = true;
    if (!ordered) id = invocationID();
    if (!sequence) {
      if (reviewed || prepareRead) validationContext = pendingValidationContext(context, command.pendingState, peek(context.signals?.windowForm) || {});
      beginPending();
    }
    publish(context, key, {phase: 'pending', guarded: true, pending: true, retryAllowed: false, error: null, message: 'Saving…', invocationId: id, writerStatus: 'pending', syncStatus: 'not_started'});
    const mapsResult = Object.keys(command.resultState || {}).length > 0;
    const input = verifiedWriterInput(command, preparedSnapshot, id);
    const {expected} = input;
    if (refreshIds) for (const {dataSourceRef, clearSubmittedSelection: spec} of command.refresh) {
      if (spec) refreshIds.set(dataSourceRef, {ids:submittedIdentities(spec, input.parameters), path:spec.field.split('.')});
    }
    const correlation = recoveryReader && input.parameters[recoveryReader.parameter];
    if (recoveryReader && !(Number.isSafeInteger(correlation) || (typeof correlation === 'string' && correlation.trim()))) {
      throw new Error('The final writer requires a correlation value for recovery.');
    }
    if (readback) {
      if (!readbackScopeCurrent()) throw stepError('superseded', '', new Error('The verification scope changed before submission.'));
      readback.submitted = submittedReadbackRows(command, input);
    }
    const response = await dispatchCommandWriter(target,command,input,id,needsExactReceipt || mapsResult,() => {
      writerInvoked = true;
      if (selectiveSignals?.size) originalScope.selection = selection();
      releasePrepareRead?.();
      releasePrepareRead = undefined;
    }, needsExactReceipt, dialogSignal ? presentationCurrent : undefined, reviewed || prepareRead || sequence?.files ? () => admissionCurrent() && rootEligible() : undefined);
    let writer = classifyWriterReceipt(response, command, expected);
    if ((reviewed || prepareRead) && writer.status === 'failed' && writer.error?.code === 'reviewed_scope_changed' && !writerInvoked) {
      if (sequence) throw stepError('superseded', '', writer.error);
      releaseTransport(target, key);
      transportAcquired = false;
      return superseded(false, id);
    }
    if (prepareRead && !writerInvoked) throw writer.error || new Error('The writer was not invoked.');
    if (reviewed && writer.status === 'succeeded' && !uiIsCurrent()) {
      releaseTransport(target, key);
      transportAcquired = false;
      guardAcknowledgedPresentation(context, key, id, dialogSignal, dialogProps);
      return {accepted:true, status:'superseded', invocationId:id, writerStatus:'succeeded'};
    }
    if ((needsExactReceipt || dialogSignal) && writer.status === 'failed' && (ambiguousWriterFailure(writer.error) || (failurePatch && writer.error?.raw?.name === 'AbortError'))) writer.status='indeterminate';
    if (!needsExactReceipt && !reviewed && !authorizationIsCurrent()) {
      releaseTransport(target, key);
      transportAcquired = false;
      return superseded(writerInvoked, id);
    }
    if (writer.status === 'failed') {
      if (needsExactReceipt) throw writer.error ?? new Error('The writer failed to return a receipt.');
      releaseTransport(target, key);
      transportAcquired = false;
      if (windowEffectsCurrent()) applyPrimitiveState(context, command.errorState);
      publish(context, key, {phase: 'failed', guarded: false, pending: false, retryAllowed: true, error: writer.error, message: commandErrorMessage(writer.error), writerStatus: reviewed && !writerInvoked ? 'not_invoked' : 'failed', syncStatus: 'not_started'});
      if (uiIsCurrent()) notifyLifecycle(lifecycle, 'onSettled', {status: 'failed', error: writer.error, invocationId: id});
      return {accepted: !reviewed || writerInvoked, status: 'failed', error: writer.error, invocationId: id};
    }
    if (writer.status === 'indeterminate') {
      entry.unknownTransport = target;
      const recoveryAvailable = Boolean(recoveryReader && writerInvoked && receiptDraftCurrent());
      if (recoveryAvailable) {
        const {reader, schema, parameter} = recoveryReader;
        let controller;
        const recovery = {
          presentationToken: lifecycle.presentationToken,
          discard() {
            if (entry.recovery !== recovery) return;
            delete entry.recovery;
            controller?.abort();
            disposeReceiptWatch?.();
            disposeReceiptWatch = null;
            publish(context, key, {pending: false, recoveryAvailable: false, message: 'The original submission is still unconfirmed.'});
          },
          async run() {
            const current = () => entry.recovery === recovery && entry.value.invocationId === id && receiptDraftCurrent();
            if (!current()) {
              recovery.discard();
              return {accepted: false, status: 'superseded'};
            }
            publish(context, key, {pending: true, message: 'Checking the original submission…'});
            controller = new AbortController();
            const signal = controller.signal;
            let timer;
            let cancel;
            try {
              const timeout = new Promise((_, reject) => {
                cancel = () => reject(signal.reason);
                signal.addEventListener('abort', cancel, {once: true});
                timer = setTimeout(() => controller.abort(new DOMException('Recovery timed out.', 'TimeoutError')),
                  Math.max(1000, Number(command.timeoutMs) || 30000));
              });
              const payload = await Promise.race([timeout, reader.handlers.dataSource.fetchRecords({
                parameters: {[parameter]: correlation}, cache: {bypassCache: true}, invocationId: invocationID(), signal,
              })]);
              if (!current()) {
                recovery.discard();
                return {accepted: false, status: 'superseded'};
              }
              if (signal.aborted) throw signal.reason;
              if (isDeferredCacheHitEnvelope(payload)) throw new Error('The reader did not return an authoritative response.');
              const {records} = extractData(schema.selectors, undefined, payload);
              const recovered = records.length === 1 && classifyWriterReceipt({status: 'succeeded', records}, command);
              if (!recovered || recovered.status !== 'succeeded') throw new Error('The original submission is still unconfirmed.');
              if (!releaseTransport(target, key)) throw new Error('The original submission is no longer available to recover.');
              delete entry.unknownTransport;
              delete entry.recovery;
              transportAcquired = false;
              writer = recovered;
              writerSucceeded = true;
              try { return await completeSuccess(); }
              finally {
                disposeReceiptWatch?.();
                disposeReceiptWatch = null;
                releaseSerialization(context, key);
              }
            } catch (error) {
              if (writerSucceeded) return postWriteFailure(error);
              if (!current()) {
                recovery.discard();
                return {accepted: false, status: 'superseded'};
              }
              publish(context, key, {pending: false, message: commandErrorMessage(error)});
              return {accepted: true, status: 'indeterminate', invocationId: id, error};
            } finally {
              clearTimeout(timer);
              if (cancel) signal.removeEventListener('abort', cancel);
              controller = null;
            }
          },
        };
        entry.recovery = recovery;
      }
      const warnings = [];
      publish(context, key, {phase: 'indeterminate', guarded: true, pending: false, retryAllowed: false, recoveryAvailable, error: null, message: writer.error.message, writerStatus: 'indeterminate', syncStatus: 'not_started', warnings});
      if (failureAction && writerInvoked) {
        await settleWriterFailure(context, command, failureAction, id, writer.error, true, lifecycle, failureCurrent, warnings, acceptClearedSelection, refreshIds);
        publish(context, key, {warnings, error:writer.error});
      } else try { if (windowEffectsCurrent()) applyPrimitiveState(context, command.indeterminateState); } catch (error) {
        warnings.push({stage: 'indeterminateState', error});
        publish(context, key, {warnings});
      }
      if (uiIsCurrent()) notifyLifecycle(lifecycle, 'onSettled', {status: 'indeterminate', warnings, invocationId: id});
      return {accepted: true, status: 'indeterminate', warnings, invocationId: id, ...(failureAction && {error:writer.error})};
    }
    writerSucceeded = true;
    async function completeSuccess(readbackRows) {
      const effectCurrent = readback ? readbackScopeCurrent : uiIsCurrent;
      let warnings = [];
      let receiptPatchMessage;
      let formChanged = false;
      if (receiptPatch) {
        formChanged = receiptPresentationCurrent() && !submittedFormFieldsMatch(context, receiptFields);
        // Match the submitted values before clearing any explicitly submitted fields.
        const warning = applySettledFormPatch(context, command.settledFormPatch,
          {status: 'succeeded', invocationId: id, commandId: key, writerRecords: writer.records},
          receiptDraftCurrent, command.clearFormFields);
        if (warning) {
          warnings.push(warning);
          receiptPatchMessage = warning.message;
        }
      }
      if (readbackRows && deferredRefreshes.length && effectCurrent()) {
        for (const {afterDialogAction, dataSourceRef, bypassCache} of deferredRefreshes) {
          armReviewedRefresh(dialogProps, afterDialogAction, dataSourceRef, async () => {
            if (dialogSignal.peek()?.props !== dialogProps || dialogSignal.peek()?.open ||
                !authorizationIsCurrent() || !reviewedScopeCurrent(origin || context, command.reviewedScope, dialogProps)) return;
            if (!equal(readback.scope, readbackScope(readback.spec, context))) return;
            const destination = context.Context(dataSourceRef);
            await destination.handlers.dataSource.fetchCollection({
              invocationId: invocationID(),
              ...(bypassCache ? {cache: {bypassCache: true}} : {}),
            });
          });
        }
      }
      if (effectCurrent()) {
        const used = sequence?.files?.sameScope() && sequence.files.used;
        const fields = used?.size ? new Map([...(submittedFields || []), ...used]) : submittedFields;
        // A replacement can have the same serialized contents as the submitted file.
        if (formSynchronization && !submittedFormFieldsMatch(context, fields)) formSynchronization = null;
        const cleared = clearSubmittedFields(context, fields, warnings);
        // Accept only our own clears. A newer draft must still differ on refresh.
        if (formSynchronization && cleared) Object.assign(formSynchronization.expectedForm, cleared);
      }
      if (formPatch && effectCurrent()) {
        try { formChanged = !submittedFileChoicesMatch(context, formPatch, submittedFields) || !applyFormPatch(context, formPatch) || formChanged; }
        catch (error) { warnings.push({stage: 'successFormState', error}); }
      }
      const successState = mapsResult ? Object.assign(Object.create(null), command.successState) : command.successState;
      for (const [field, selectors] of Object.entries(command.resultState || {})) {
        let value;
        for (const selector of selectors) {
          value = resolveSelector(writer.records, selector);
          if (value !== undefined) break;
        }
        if (value === undefined) warnings.push({stage: 'resultState', error: new Error(`Writer receipt omitted the value for ${field}.`)});
        successState[field] = value ?? null;
      }
      try { if ((readback ? effectCurrent : windowEffectsCurrent)()) applyPrimitiveState(context, successState); } catch (error) { warnings.push({stage: 'successState', error}); }
      const writerResponse = writer.records ?? parameterSnapshot(target?.signals?.collection?.peek?.() || target?.signals?.collection?.value || []);
      // The writer transport is no longer in use once its terminal success is
      // acknowledged. Release it before potentially slow UI reconciliation so a
      // different command may use the same datasource. Keep this command's own
      // guard until synchronization settles, and reconcile against the immutable
      // writer response snapshot so a later writer cannot replace its result.
      if (transportAcquired) {
        releaseTransport(target, key);
        transportAcquired = false;
      }
      publish(context, key, {phase: 'synchronizing', guarded: true, pending: false, retryAllowed: false, error: null, message: 'Refreshing…', writerStatus: 'succeeded', syncStatus: 'pending'});
      // Before dispatch, keep the full selection snapshot. Only the native
      // reader's acknowledged form synchronization may accept updated values
      // for the same selected record after this writer has succeeded.
      const ownFormRefresh = destination => {
        const definition = context.dataSource || context.metadata?.dataSource?.[context.identity?.dataSourceRef];
        if (!formSynchronization || origin || readback || reviewed || grouped || ordered || receiptPatch
          || !Array.isArray(definition?.uniqueKey) || definition.uniqueKey.length !== 1 || !definition.uniqueKey[0]?.field
          || !uiIsCurrent() || !context.identity?.dataSourceId
          || destination?.identity?.dataSourceId !== context.identity.dataSourceId
          || destination?.signals?.form !== context.signals?.form
          || destination?.signals?.selection !== context.signals?.selection) return null;
        // A standalone form can refresh its own selection only after an
        // exact receipt for that same single record. Keep all other guards.
        if (!closesDialog && (lifecycle.dialogId || expected?.size !== 1 ||
          command.receiptIdentity.field !== definition.uniqueKey[0].field)) return null;
        const keys = selectedRowKeys(context);
        if (keys?.length !== 1 || (!closesDialog && !expected.has(keys[0]))) return null;
        let current = true;
        const check = () => {
          if (!presentationCurrent() || lifecycle.isPresent?.() === false
            || (protectedWindow && protectedWindowEpoch(windowId) !== authorizationEpoch)
            || authority() !== originalScope.authority || !equal(selectedRowKeys(context), keys)) current = false;
        };
        const dispose = watchCommandScope(context, dialogSignal, null, [], check);
        return {dispose, accept() {
          check();
          if (current && peek(context.signals?.formStatus)?.dirty === false) originalScope.selection = selection();
        }};
      };
      try { warnings.push(...await synchronizeUI(context, target, command, writerResponse, readback ? effectCurrent : windowEffectsCurrent, formSynchronization, presentationCurrent, acceptClearedSelection, ownFormRefresh, refreshIds)); } catch (error) { warnings.push({stage: 'synchronize', error}); }
      if (!needsExactReceipt && !reviewed && !authorizationIsCurrent()) return superseded(writerInvoked, id);
      // Deliver verified evidence while the caller still owns the presentation.
      // Its successful close may intentionally unmount that presentation.
      if (reviewed && !uiIsCurrent()) {
        guardAcknowledgedPresentation(context, key, id, dialogSignal, dialogProps);
        return {accepted:true, status:'superseded', writerStatus:'succeeded', invocationId:id, warnings};
      }
      const result = {status: 'succeeded', warnings, invocationId: id};
      const evidence = readbackRows && effectCurrent()
        ? {readbackRows, writerRecords: parameterSnapshot(writer.records)} : null;
      if (evidence) {
        const settled = {...result, ...evidence};
        if (command.settledFormPatch) {
          const warning = applySettledFormPatch(context, command.settledFormPatch, settled, effectCurrent, command.clearFormFields);
          if (warning) warnings.push(warning);
        }
        if (!command.settledFormPatch || effectCurrent()) notifyLifecycle(lifecycle, 'onSettled', settled);
      }
      if (closesDialog && dialogSignal && effectCurrent()) {
        // A close hook can await application work. Check the invocation's scope
        // again inside the dialog immediately before dismissing its presentation.
        try { await lifecycle.closeOnSuccess(effectCurrent); }
        catch (error) { warnings.push({stage: 'close', error}); }
      }
      const syncStatus = warnings.length ? 'partial_failure' : 'succeeded';
      const successMessage = formChanged ? 'Saved the submitted version. Your newer changes are still in the form.' : 'Completed';
      const message = receiptPatchMessage || (warnings.length ? 'Saved. Some related data could not be refreshed.' : successMessage);
      publish(context, key, {phase: 'succeeded', guarded: false, pending: false, retryAllowed: true, recoveryAvailable: false, error: null, message, writerStatus: 'succeeded', syncStatus, warnings});
      if (!readback && effectCurrent()) notifyLifecycle(lifecycle, 'onSettled', result);
      return {accepted: true, ...result, ...(evidence && authorizationIsCurrent() && (!dialogSignal?.peek()?.open || effectCurrent()) ? evidence : {})};
    }
    if (!readback) return await completeSuccess();

    releaseTransport(target, key);
    transportAcquired = false;
    const acknowledgedIds = writer.acknowledgedIds;
    let verificationController;
    const supersededVerification = () => {
      finishReadbackScope();
      guardAcknowledgedPresentation(context, key, id, dialogSignal, dialogProps);
      return {accepted: true, status: 'superseded', writerStatus: 'succeeded', invocationId: id};
    };
    const retry = {
      presentationToken: lifecycle.presentationToken,
      invalidate: () => {
        scopeInvalidated = true;
        verificationController?.abort();
        if (entry.value.phase === 'verification_failed') supersededVerification();
        else finishReadbackScope();
      },
      run: async () => {
        if (!readbackScopeCurrent()) return supersededVerification();
        const controller = verificationController = new AbortController();
        publish(context, key, {phase: 'verifying', guarded: true, pending: true, retryAllowed: false,
          error: null, message: 'Verifying saved changes…', writerStatus: 'succeeded', syncStatus: 'pending'});
        let verifiedRows;
        let cancel;
        const timer = setTimeout(() => controller.abort(new DOMException('Verification timed out.', 'TimeoutError')),
          Math.max(1000, Number(command.timeoutMs) || 30000));
        try {
          if (!readbackScopeCurrent()) return supersededVerification();
          const completion = new Promise((_, reject) => {
            cancel = () => reject(controller.signal.reason);
            controller.signal.addEventListener('abort', cancel, {once: true});
          });
          verifiedRows = await Promise.race([
            verifyReadback(readback, acknowledgedIds, command, invocationID(), controller.signal),
            completion,
          ]);
        } catch (error) {
          if (!readbackScopeCurrent()) return supersededVerification();
          const writerRecords = parameterSnapshot(writer.records);
          const result = {status: 'verification_failed', writerStatus: 'succeeded', error, invocationId: id};
          if (command.settledFormPatch) {
            const warning = applySettledFormPatch(context, command.settledFormPatch, {...result, writerRecords},
              readbackScopeCurrent, command.clearFormFields);
            if (!readbackScopeCurrent()) return supersededVerification();
            if (warning) result.warnings = [warning];
          }
          publish(context, key, {phase: 'verification_failed', guarded: true, pending: false, retryAllowed: false,
            error, message: 'Saved. Verification did not complete. ' + commandErrorMessage(error),
            writerStatus: 'succeeded', syncStatus: 'verification_failed', warnings: result.warnings || []});
          if (readbackScopeCurrent()) notifyLifecycle(lifecycle, 'onSettled', {...result, writerRecords});
          return {accepted: true, ...result, ...(readbackScopeCurrent() ? {writerRecords} : {})};
        } finally {
          clearTimeout(timer);
          if (cancel) controller.signal.removeEventListener('abort', cancel);
          if (verificationController === controller) verificationController = null;
        }
        if (!readbackScopeCurrent()) return supersededVerification();
        try { return await completeSuccess(verifiedRows); }
        catch (error) { return postWriteFailure(error); }
        finally { finishReadbackScope(); }
      },
    };
    entry.verificationRetry = retry;
    return await retry.run();
  } catch (error) {
    if (transportAcquired && target) releaseTransport(target, key);
    if (needsExactReceipt && !writerSucceeded) {
      const primary = error.primary ?? error, warnings = [];
      const accepted = writerInvoked || sequence?.attempted === true;
      const current = authorizationIsCurrent();
      const primaryUnknown = error.stepStatus === 'indeterminate';
      const cleanupUnknown = sequence && !primaryUnknown && (reviewed || current) &&
        await unwindPreparation(context, command, sequence, key, reviewed ? uiIsCurrent : authorizationIsCurrent, presentationCurrent, warnings);
      const unknown = primaryUnknown || cleanupUnknown || (!reviewed && !current && accepted);
      const status = primaryUnknown ? 'indeterminate' : error.stepStatus || 'failed';
      if (!grouped && uiIsCurrent()) {
        if (!failureAction && accepted && !unknown) clearSubmittedFields(context, submittedFields, warnings);
        try {
          if (failureAction && writerInvoked) {
            await settleWriterFailure(context, command, failureAction, id, primary, unknown, lifecycle, failureCurrent, warnings, acceptClearedSelection, refreshIds);
            if (!unknown && failureCurrent()) clearSubmittedFields(context, submittedFields, warnings);
          } else if (sequence?.files && !unknown) sequence.files.applyState(command.errorState);
          else applyPrimitiveState(context, unknown ? command.indeterminateState : command.errorState);
        }
        catch (secondary) { warnings.push({stage: 'errorState', error: secondary}); }
      }
      const files = sequence?.files;
      files?.candidates.clear();
      if (files?.receipts.size && !unknown && status === 'failed' && primary?.name !== 'AbortError' &&
          primary?.code !== 'request_superseded' && files.current()) entry.fileRetry = files;
      const details={error:primary, warnings, invocationId:id, ...(error.failedStepId?{failedStepId:error.failedStepId}:{})};
      const message = [commandErrorMessage(primary)];
      if (warnings.some(warning => warning.stage === 'cleanup')) message.push('Cleanup could not be confirmed.');
      publish(context, key, {...details, phase: unknown ? 'indeterminate' : 'failed', guarded: unknown, pending: false,
        retryAllowed: !unknown, writerStatus: writerInvoked ? 'failed' : 'not_invoked',
        syncStatus: 'not_started', message: message.join(' ')});
      if (uiIsCurrent()) notifyLifecycle(lifecycle,'onSettled',{status,...details});
      return {accepted,status,...details, ...(reviewed && sequence ? {receipts:sequence.receipts} : {})};
    }
    if (!needsExactReceipt && !reviewed && !authorizationIsCurrent()) return superseded(writerInvoked, id);
    console.error(`Forge mutation command failed commandId=${key} dataSourceRef=${targetRef} writerInvoked=${writerInvoked}: ${error?.stack || error}`);
    if (writerSucceeded) return postWriteFailure(error);
    if (!writerInvoked && !presentationCurrent()) return superseded(false, id);
    try { if (windowEffectsCurrent()) applyPrimitiveState(context, command.errorState); } catch (_) {}
    publish(context, key, {phase: 'failed', guarded: false, pending: false, retryAllowed: true, error, message: commandErrorMessage(error), writerStatus: writerInvoked ? 'failed' : 'not_invoked', syncStatus: 'not_started'});
    if (uiIsCurrent()) notifyLifecycle(lifecycle, 'onSettled', {status: 'failed', error, invocationId: id});
    return {accepted: writerInvoked, status: 'failed', error, invocationId: id};
  } finally {
    if (sequence?.files && entry.fileRetry !== sequence.files) sequence.files.discard();
    releasePrepareRead?.();
    if (!entry.recovery) disposeReceiptWatch?.();
    const current = getCommandState(context, command);
    if (priorPending) {
      if (presentationCurrent() && (!uiIsCurrent() || current.writerStatus === 'not_invoked' || (failureStale && !writerSucceeded))) priorPending.release();
      else priorPending.disarm();
    }
    if (!entry.verificationRetry) finishReadbackScope();
    if (!(current.guarded && ['indeterminate', 'partial_failure'].includes(current.phase))) releaseSerialization(context, key);
  }
}

export function commandValidationPasses(context, command = {}) {
  const condition = context?.identity?.canonicalDelivery === true || context?.identity?.windowOpenOnly === true
    ? withoutAuthorizationValidationHints(command.validateWhen) : command.validateWhen;
  return !condition || evaluatePlainVisibleWhen(condition, context);
}

export function dispatchMutationCommand(context, command = {}, extras = {}, lifecycle = {}) {
  if ((!command.dataSourceRef && !command.group) || getCommandState(context, command).guarded) return false;
  if ((command.confirm || command.confirmSelection) && typeof lifecycle.confirm !== 'function') {
    void executeCommand(context, command, extras, lifecycle);
    return false;
  }
  if (!commandValidationPasses(context, command)) return false;
  void executeCommand(context, command, extras, lifecycle);
  return true;
}
