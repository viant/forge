import {batch} from '@preact/signals-react';
import {loadedParentRows} from '../../runtime/parentPreparation.js';
import {fetchSelectedRecords, orderedSelectedRecords, selectedRecordKeys, selectedRecordScope} from '../../runtime/selectedRecordRead.js';
import {getDialogSignal, findDialogSignal, findMetadataSignal, protectedWindowEpoch, protectedDataSourceEpoch} from '../../core/store/signals.js';
import {resolveParameters} from '../../hooks/parameters.js';
import {assertSafeAssignmentKeys, resolveSelector, resolveSelectorParts} from '../../utils/selector.js';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {extractData, isDeferredCacheHitEnvelope} from '../dataSourceExtract.js';
import {formatDataSourceError} from '../../utils/dataSourceError.js';
import {snapshotResourceValue} from './resourceModel.js';
import {pendingValidationContext, draftHookContext, watchCommandScope} from './commandExecutor.js';
import {applyPrimitiveState, editableCollectionRows, mutationCommandTargetParameters} from './editableCollectionModel.js';

// An operation owns the destination only while its read and draft setup run.
// The window's form signal is shared by all its table renderers.
const openingDialogs = new WeakMap();

// Effective metadata is immutable for a window revision. Only windows using
// prepared selections build this index; replacing the metadata invalidates it.
const draftSources = new WeakMap();
export function prepareDialogSources(metadata) {
  let sources = draftSources.get(metadata);
  if (!sources) {
    sources = new Map((metadata.dialogs || []).map(dialog => [dialog.id, dialog.dataSourceRef || dialog.content?.dataSourceRef]));
    draftSources.set(metadata, sources);
  }
  return sources;
}

// JSON object keys such as valueOf and toString are data, never methods.
function sameSelectionValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left)) {
    return Array.isArray(right) && left.length === right.length && left.every((v, i) => sameSelectionValue(v, right[i]));
  }
  if (Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameSelectionValue(left[key], right[key]));
}

// Resolve each read alias once per selected case. Absence and explicit null
// remain distinct even if the resource model declares a default.
function commonSelectionFields(order, descriptors, rowCases, rows) {
  const fields = [];
  nextField: for (const name of order) {
    const paths = [];
    for (const {schema, model} of descriptors) {
      const binding = model.fields?.[name];
      if (!Object.hasOwn(schema.properties || {}, name) || schema.properties[name].writeOnly ||
          binding?.read === '-' || binding?.associationDelta?.mode === 'explicit') continue nextField;
      paths.push((binding?.read || name).split('.'));
    }
    const read = index => resolveSelectorParts(rows[index], paths[rowCases[index]], true, true);
    const value = read(0);
    for (let i = 1; i < rows.length; i++) {
      if (!sameSelectionValue(value, read(i))) {
        fields.push({name, state: 'mixed'});
        continue nextField;
      }
    }
    // Editing a projected object must leave the row baseline untouched.
    fields.push(value === undefined ? {name, state: 'absent'} : {name, state: 'value', value: snapshotResourceValue(value)});
  }
  return fields;
}

function projectCases(context, name, rows) {
  if (!name) return {mapping: null, descriptors: [], rowCases: []};
  const descriptors = [], indices = new Map();
  const rowCases = rows.map(row => {
    const selected = context.resolveMappedResource(name, row);
    if (!indices.has(selected)) {
      indices.set(selected, descriptors.length);
      const {modelRef, model, schema, values} = selected;
      descriptors.push({modelRef, model, schema, values: values || {}});
    }
    return indices.get(selected);
  });
  const {fieldOrder = [], uploads = {}} = context.metadata.resourceMappings[name];
  return {mapping: {fieldOrder, uploads}, descriptors, rowCases};
}

const peek = signal => signal?.peek?.() ?? signal?.value;

function resolvePreparedArguments(context, operation, destination, bindsDraft) {
  const resolved = resolveParameters(operation.parameters || [], context);
  const reader = operation.prepareSelection.dataSourceRef;
  if (!bindsDraft) return {parameters: mutationCommandTargetParameters(resolved, reader)};
  const envelope = resolved.inbound || resolved;
  const {[destination]: draft, [reader]: scopedReader, ...unscoped} = envelope;
  const {parameters: compact = {}, ...legacy} = scopedReader || {};
  const parameters = {...unscoped, ...legacy, ...compact};
  if (Object.keys(parameters).length !== Object.keys(unscoped).length + Object.keys(legacy).length + Object.keys(compact).length) {
    throw new Error('A prepared reader parameter is bound more than once.');
  }
  return {parameters, draftParameters: draft?.parameters || {}};
}

function preparedReview(names, input, draftParameters = {}) {
  if (!Array.isArray(names)) throw new Error('Expected an array of reviewParameters.');
  const entries = new Map();
  for (const name of names) {
    if (typeof name !== 'string' || !name.trim() || entries.has(name)) {
      throw new Error('Review parameters require distinct names.');
    }
    const inReader = Object.hasOwn(input, name), inDraft = Object.hasOwn(draftParameters, name);
    if (!inReader && !inDraft || inReader && inDraft) {
      throw new Error('A requested review parameter must be bound exactly once.');
    }
    const value = (inDraft ? draftParameters : input)[name];
    if (value == null || typeof value === 'string' && !value.trim()) {
      throw new Error('A requested review parameter has no value.');
    }
    entries.set(name, value);
  }
  return entries.size ? snapshotResourceValue(Object.fromEntries(entries)) : undefined;
}

// The caller supplies the same live operation + permission boundary evaluation
// as its visible toolbar. Only the operation's own pending flag is masked.
export function openPreparedSelection(context, operation, eligible) {
  return prepareAndOpen(context, operation, eligible);
}

// A control can require an independent object read before showing a dialog.
// Its identity belongs to the loaded owner, never to the object's contents.
export function openPreparedDialog({context, execution, item, signal}) {
  const {args, prepareRead} = execution;
  if (!prepareRead?.owner || args?.length !== 1 || typeof args[0] !== 'string' || !args[0].trim()) {
    return {accepted: false, status: 'failed', error: new Error('Missing prepared dialog binding.')};
  }
  const eligible = current => !item?.disabled && item?.enabled !== false &&
    evaluatePlainVisibleWhen(item?.visibleWhen, current) &&
    !(item?.hiddenWhen && evaluatePlainVisibleWhen(item.hiddenWhen, current)) &&
    !(item?.disabledWhen && evaluatePlainVisibleWhen(item.disabledWhen, current));
  return prepareAndOpen(context, {dialogId: args[0], prepareRead}, eligible, signal);
}

async function prepareAndOpen(context, operation, eligible, signal) {
  const spec = operation.prepareSelection || operation.prepareRead;
  const owner = context?.signals?.windowForm;
  if (!owner) return {accepted: false, status: 'failed', error: new Error('The originating window is unavailable.')};
  const dialogId = operation.dialogId;
  let leases = openingDialogs.get(owner);
  if (!leases) openingDialogs.set(owner, leases = new Set());
  if (leases.has(dialogId)) return {accepted: false, status: 'suppressed'};
  const dialogState = () => findDialogSignal(context.identity.windowId + 'Dialog' + dialogId)?.peek();
  if (dialogState()?.open || !eligible(context)) return {accepted: false, status: 'invalid'};
  leases.add(dialogId);
  const destination = prepareDialogSources(context.metadata).get(dialogId);
  const actor = () => JSON.stringify(context.signals.authorization ? peek(context.signals.authorization) : context.authorization);
  const epoch = protectedWindowEpoch(context.identity.windowId);
  const metadataSignal = findMetadataSignal(context.identity.windowId);
  const metadataRevision = peek(metadataSignal);
  const originalDialog = dialogState()?.props;
  const originalActor = actor();
  const originalWindowForm = peek(owner) || {};
  const pending = spec.pendingField ? {[spec.pendingField]: true} : {};
  const eligibilityContext = pendingValidationContext(context, pending, originalWindowForm);
  const current = () => protectedWindowEpoch(context.identity.windowId) === epoch && peek(metadataSignal) === metadataRevision &&
    actor() === originalActor && !dialogState()?.open && dialogState()?.props === originalDialog && eligible(eligibilityContext);
  let active = () => true;
  let attempted = false;
  let pendingPublished = false;
  try {
    if (operation.prepareRead) {
      const opening = prepareObjectRead(context, spec, destination, eligibilityContext, current, signal);
      if (!opening) return {accepted: false, status: 'invalid'};
      active = opening.current;
      applyPrimitiveState(context, {...pending, ...(spec.errorField ? {[spec.errorField]: ''} : {})});
      pendingPublished = Boolean(spec.pendingField);
      attempted = true;
      return await opening.open(dialogId);
    }
    const selection = () => editableCollectionRows(peek(context.signals.selection)).map(row => resolveSelector(row, spec.identityField));
    const bindsDraft = spec.parentParameter && operation.parameters?.some(binding => binding.to === destination + ':parameters');
    const readArguments = () => resolvePreparedArguments(context, operation, destination, bindsDraft);
    if (spec.commonFields === true && !context.metadata.resourceMappings?.[spec.mappingRef]?.fieldOrder?.length) {
      throw new Error('Common fields require a mapping with fieldOrder.');
    }
    if (bindsDraft) {
      if (destination === spec.dataSourceRef) throw new Error('The prepared draft and reader must be distinct.');
      for (const binding of operation.parameters) {
        const target = binding.to || binding.kind;
        if (target?.includes(':') && (!binding.to || !binding.from?.includes(':'))) {
          throw new Error('A scoped prepared binding requires an explicit source and destination.');
        }
        if (target && target !== spec.dataSourceRef && target !== spec.dataSourceRef + ':parameters' && target !== destination + ':parameters') {
          throw new Error('Unknown prepared parameter destination: ' + target);
        }
      }
    }
    const bound = snapshotResourceValue(readArguments());
    const parameters = bound.parameters;
    const parent = spec.parentParameter;
    const value = parent ? parameters[parent] : null;
    const ids = parent ? (Array.isArray(value) ? value : [value]) : selection();
    if (parent && (spec.idsParameter || ids.length !== 1)) throw new Error('Parent preparation requires exactly one bound identity.');
    const keys = selectedRecordKeys(ids);
    const selectionCurrent = () => {
      try {
        const current = selectedRecordKeys(selection());
        return current.length === keys.length && current.every((key, index) => key === keys[index]);
      } catch {
        return false;
      }
    };
    if (!parent && Object.hasOwn(parameters, spec.idsParameter)) throw new Error('The selected ID parameter is already bound.');
    const scope = selectedRecordScope(spec.scopeFields, parameters);
    const originalArguments = JSON.stringify(bound);
    active = () => {
      try {
        if (!current()) return false;
        if (parent) return JSON.stringify(readArguments()) === originalArguments;
        return selectionCurrent() && JSON.stringify(readArguments()) === originalArguments;
      } catch {
        // A replacement selection or scope may no longer have valid input.
        return false;
      }
    };
    const reader = context.Context(spec.dataSourceRef);
    const draft = destination && context.Context(destination);
    const prepare = context.lookupHandler?.(spec.prepare);
    if (!reader?.handlers?.dataSource?.fetchRecords || !draft?.handlers?.dataSource?.setEditedFormData ||
        typeof prepare !== 'function' || typeof context.handlers?.window?.openDialog !== 'function') {
      throw new Error('The selected-record reader, draft or preparation handler is unavailable.');
    }
    const input = parent ? parameters : {...parameters, [spec.idsParameter]: ids};
    const reviewParameters = spec.reviewParameters == null
      ? undefined : preparedReview(spec.reviewParameters, input, bound.draftParameters);
    const review = reviewParameters && {
      parameters: reviewParameters,
      selectionCurrent: !parent && Object.hasOwn(reviewParameters, spec.idsParameter) ? selectionCurrent : undefined,
    };
    applyPrimitiveState(context, {...pending, ...(spec.errorField ? {[spec.errorField]: ''} : {})});
    pendingPublished = Boolean(spec.pendingField);
    attempted = true;
    const invocationId = globalThis.crypto?.randomUUID?.() || 'selection-' + Date.now() + '-' + Math.random();
    let rows;
    const loaded = parent && loadedParentRows(reader, input);
    if (loaded) {
      try { rows = orderedSelectedRecords(loaded, keys, spec.identityField, scope); }
      catch { /* A different stored parent requires the declared reader. */ }
    }
    if (!rows) {
      rows = await fetchSelectedRecords({
        reader: reader.handlers.dataSource,
        selectors: context.metadata.dataSource[spec.dataSourceRef].selectors,
        parameters: input, keys, field: spec.identityField, scope, options: {invocationId}, isCurrent: active,
      });
      if (!rows) return {accepted: true, status: 'superseded'};
    }
    const modelRef = context.metadata.dataSource[destination].resourceModelRef;
    const projected = snapshotResourceValue({
      ...bound, rows, parameters: input, invocationId, ...projectCases(context, spec.mappingRef, rows),
      draftModel: modelRef ? context.metadata.resourceModels?.[modelRef] : null,
    });
    if (spec.commonFields === true) {
      projected.commonFields = commonSelectionFields(projected.mapping.fieldOrder, projected.descriptors, projected.rowCases, projected.rows);
    }
    const values = prepare({context: draftHookContext(context), ...projected});
    if (!values || typeof values !== 'object' || Array.isArray(values) || typeof values.then === 'function') {
      throw new Error('Selection preparation must synchronously return a draft record.');
    }
    if (!active()) return {accepted: true, status: 'superseded'};
    const form = () => draft.handlers.dataSource.getFormData?.() ?? peek(draft.signals?.form);
    return batch(() => {
      const previous = form();
      let opened = false;
      try {
        draft.handlers.dataSource.setEditedFormData({values});
        const result = context.handlers.window.openDialog({context, ...(review && {preparedReview: review}),
          execution: {args: [dialogId, {awaitResult: false}]}});
        opened = result !== false && result?.status !== 'busy';
        return {accepted: true, status: opened ? 'opened' : 'suppressed'};
      } finally {
        // A refused open must not leave a new seed in the closed form. A
        // replacement draft, if another owner has already set it, takes priority.
        if (!opened && form() === values) draft.handlers.dataSource.setEditedFormData({values: previous || {}});
      }
    });
  } catch (error) {
    if (operation.prepareRead && (signal?.aborted || error?.name === 'AbortError' || error?.code === 'request_superseded')) {
      return {accepted: attempted, status: error?.code === 'request_superseded' ? 'superseded' : 'cancelled', error};
    }
    if (spec.errorField && active()) applyPrimitiveState(context, {[spec.errorField]: formatDataSourceError(error) || 'The selected records could not be opened.'});
    return {accepted: attempted, status: 'failed', error};
  } finally {
    try {
      if (pendingPublished && peek(owner)?.[spec.pendingField] === true) applyPrimitiveState(context, {[spec.pendingField]: false});
    } finally { leases.delete(dialogId); }
  }
}

const record = value => value != null && typeof value === 'object' && Object.prototype.toString.call(value) === '[object Object]';
const singleKey = value => selectedRecordKeys([Array.isArray(value) && value.length === 1 ? value[0] : value])[0];

function prepareObjectRead(context, spec, destination, eligibilityContext, current, signal) {
  const {dataSourceRef: ref, identityField, parameter} = spec.owner;
  const readerRef = spec.dataSourceRef;
  const sources = context.metadata.dataSource;
  const schema = sources?.[readerRef];
  if (!sources?.[ref] || !schema || !sources[destination] || new Set([ref, readerRef, destination]).size !== 3 ||
      !identityField || !parameter || !spec.prepare || (schema.cardinality && schema.cardinality !== 'object') ||
      !['GET','POST'].includes((schema.service?.method || 'GET').toUpperCase())) {
    throw new Error('A prepared dialog requires a loaded owner, a separate object reader and a draft.');
  }
  const parent = context.Context(ref);
  const reader = context.Context(readerRef);
  const handlers = reader?.handlers?.dataSource;
  const prepare = context.lookupHandler?.(spec.prepare);
  if (!parent?.signals || !reader?.signals || !handlers?.fetchRecords || !handlers.setCollection ||
      !handlers.setInputParameters || typeof prepare !== 'function' || !context.handlers?.window?.openDialog) {
    throw new Error('The prepared dialog reader or preparation handler is unavailable.');
  }
  const owner = parent.signals, target = reader.signals;
  const rows = peek(owner.collection), ownerInput = peek(owner.input), priorInput = peek(target.input);
  const ready = () => {
    const state = peek(owner.control);
    return state?.loaded === true && !state.loading && !state.stale && !state.error && !state.inactive;
  };
  const readerControl = peek(target.control);
  if (!ready() || !Array.isArray(rows) || rows.length !== 1 || !record(rows[0]) ||
      ownerInput?.fetch || ownerInput?.refresh || priorInput?.fetch || priorInput?.refresh || readerControl?.loading || readerControl?.inactive) return null;
  const key = singleKey(resolveSelector(rows[0], identityField));
  const binding = snapshotResourceValue(peek(context.signals.windowForm)?.[parameter]);
  if (singleKey(binding) !== key) return null;
  const bound = () => sameSelectionValue(peek(context.signals.windowForm)?.[parameter], binding);
  const plan = () => {
    const result = prepare({context: draftHookContext(eligibilityContext), owner: snapshotResourceValue(rows[0])});
    if (result == null || result === false) return null;
    if (result instanceof Promise) result.catch(() => {});
    if (typeof result.then === 'function' || !record(result.inputs) || !record(result.parameters) ||
        singleKey(result.parameters[parameter]) !== key) {
      throw new Error('Dialog preparation must synchronously return inputs and parameters for the current record.');
    }
    assertSafeAssignmentKeys(result.inputs);
    assertSafeAssignmentKeys(result.parameters);
    return {inputs: result.inputs, parameters: result.parameters};
  };
  const initial = snapshotResourceValue(plan());
  if (!initial) return null;
  const readerEpoch = protectedDataSourceEpoch(reader.identity?.dataSourceId);
  const ownerEpoch = protectedDataSourceEpoch(parent.identity?.dataSourceId);
  const originalCollection = peek(target.collection);
  const active = () => {
    try {
      return !signal?.aborted && current() && ready() && bound() && peek(owner.collection) === rows &&
        peek(owner.input) === ownerInput && peek(target.input) === priorInput && peek(target.collection) === originalCollection &&
        peek(target.control) === readerControl && protectedDataSourceEpoch(reader.identity?.dataSourceId) === readerEpoch &&
        protectedDataSourceEpoch(parent.identity?.dataSourceId) === ownerEpoch;
    } catch { return false; }
  };
  return {current: active, async open(dialogId) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    const dialog = getDialogSignal(context.identity.windowId + 'Dialog' + dialogId);
    const closed = peek(dialog);
    let watching = false;
    const dispose = watchCommandScope(context, dialog, null, [], () => {
      if (watching && (peek(dialog) !== closed || !active())) controller.abort();
    }, [findMetadataSignal(context.identity.windowId), context.signals.windowForm, owner.collection, owner.input,
        owner.control, target.input, target.collection, target.control]);
    const superseded = () => ({accepted: true, status: signal?.aborted ? 'cancelled' : 'superseded', error: signal?.reason});
    let payload;
    try {
      if (!active()) return superseded();
      watching = true;
      signal?.addEventListener('abort', abort, {once: true});
      payload = await handlers.fetchRecords({parameters: snapshotResourceValue(initial.inputs), signal: controller.signal,
        cache: {bypassCache: true}, pageSize: null, invocationId: globalThis.crypto?.randomUUID?.() || 'dialog-' + Date.now() + '-' + Math.random()});
    } catch (error) {
      if (controller.signal.aborted && error?.name === 'AbortError') return superseded();
      throw error;
    } finally {
      dispose();
      signal?.removeEventListener('abort', abort);
    }
    if (controller.signal.aborted || !active() || !sameSelectionValue(initial, plan())) return superseded();
    const selectors = schema.selectors || {};
    const envelope = !selectors.data && record(payload) && ['rows', 'Rows', 'data'].find(key => Object.hasOwn(payload, key));
    const {records, info, stats} = extractData(envelope ? {...selectors, data: envelope} : selectors, undefined, payload);
    if (isDeferredCacheHitEnvelope(payload) || records.length !== 1 || !record(records[0])) {
      throw new Error('The dialog reader must return one object.');
    }
    // The object belongs to the ordinary reader used by the dialog's choices.
    // Do not commit the new inputs or a partial response while the read is pending.
    return batch(() => {
      handlers.setInputParameters(initial.inputs);
      handlers.setCollection(records);
      if (target.collectionInfo) target.collectionInfo.value = info;
      if (target.metrics) target.metrics.value = stats;
      if (target.control) target.control.value = {...peek(target.control), loaded: true, loading: false,
        error: null, stale: false, failedRequestSignature: null};
      const result = context.handlers.window.openDialog({context, execution: {args: [dialogId]}, parameters: initial.parameters});
      return {accepted: true, status: result === false || result?.status === 'busy' ? 'suppressed' : 'opened'};
    });
  }};
}
