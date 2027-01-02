// useGenericDataSourceHandlers.js
import {
    getInputSignal,
    denyProtectedWindow,
    protectedWindowEpoch,
    protectedDataSourceEpoch,
    clearDeniedDataSourceState,
} from "../core/store/signals.js";
import {resolveSelector, setSelector} from "../utils/selector.js";

import {arrayEquals} from "../utils/equal.js";
import { getLogger } from "../utils/logger.js";
import {acceptedFormValue, acceptFormValue} from '../core/store/formBaseline.js';
import equal from 'fast-deep-equal';
import { mapParameters } from '../utils/parameterMapper.js';
import {applyParameterCodec, resolveParameters} from './parameters.js';
import {isDataSourceLocalDenial, isWindowAuthorizationFailure} from '../components/dataSourceAuthorization.js';
import { normalizeDataSourceError } from '../utils/dataSourceError.js';
import {beginDataSourceRequest, settleDataSourceRequest} from '../components/dataSourceRequestLifecycle.js';
import {pendingSharedRead, registerSharedRead, sharedReadRequestId, nextDataSourceReadId} from '../components/dataSourceSharedRead.js';
import {dataSourceRequestId, isDependencyGeneration} from '../components/primitives/bindingGeneration.js';
import {snapshotFilter} from '../components/dataSourceFetchState.js';
import {snapshotResourceValue} from '../components/primitives/resourceModel.js';

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function buildFetchCollectionSignal(current = {}, props = {}) {
    const {filter = {}, replaceFilter = false, cache = null, invocationId = null, bindingGeneration = null, formSynchronization = null} = props || {};
    const {formSynchronization: _previousSynchronization, appendPage: _appendPage, reviewedRequest: _previousReview, ...rest} = current || {};
    return {
        ...rest,
        filter: replaceFilter ? {...filter} : {...((current || {}).filter || {}), ...filter},
        fetch: true,
        cache,
        invocationId,
        ...(typeof props?.admitWriter === 'function' ? {reviewedRequest:true, parameters:props.parameters} : {}),
        bindingGeneration: bindingGeneration ?? (isDependencyGeneration(current?.bindingGeneration) ? current.bindingGeneration : null),
        ...(formSynchronization ? {formSynchronization} : {}),
    };
}

export function buildSetFilterSignal(current = {}, filter = {}, filterMode, definitions = []) {
    const {appendPage: _appendPage, ...rest} = current || {};
    // Window-form updates can materialize the same filter value in parameters.
    // Retire only that projection when the input changes, keeping independent
    // parameters and explicitly bound values intact.
    if (rest.parameters && rest.filter && filterMode !== 'client') {
        for (const {in: source, location, name, codec} of definitions || []) {
            if (source !== 'filter' || !location || !name || location.includes('.') || name.includes('.')
                || !Object.hasOwn(rest.parameters, name) || !Object.hasOwn(rest.filter, location)) continue;
            const previous = rest.filter[location];
            if (equal(previous, filter[location]) || !equal(rest.parameters[name], applyParameterCodec(previous, codec))) continue;
            if (rest.parameters === current.parameters) rest.parameters = {...rest.parameters};
            delete rest.parameters[name];
        }
    }
    return {
        ...rest,
        page: 1,
        filter,
        fetch: filterMode !== 'client',
    };
}

const WINDOW_FORM_META_KEY = "__forge";
const WINDOW_FORM_REPLACE_KEY = "$replace";
const WINDOW_FORM_REPLACE_VALUE_KEY = "value";

function windowFormReplacementValue(value) {
    if (!isPlainObject(value) || value[WINDOW_FORM_REPLACE_KEY] !== true) {
        return null;
    }
    return {
        value: Object.prototype.hasOwnProperty.call(value, WINDOW_FORM_REPLACE_VALUE_KEY)
            ? value[WINDOW_FORM_REPLACE_VALUE_KEY]
            : null,
    };
}

export const withWindowFormPrefillRevision = (previous = {}, next = {}) => {
    if (!isPlainObject(next) || !Object.prototype.hasOwnProperty.call(next, "prefill")) {
        return next;
    }
    const previousMeta = isPlainObject(previous?.[WINDOW_FORM_META_KEY]) ? previous[WINDOW_FORM_META_KEY] : {};
    const nextMeta = isPlainObject(next?.[WINDOW_FORM_META_KEY]) ? next[WINDOW_FORM_META_KEY] : {};
    const previousRevision = Number(previousMeta.prefillRevision || 0);
    const prefillRevision = (Number.isFinite(previousRevision) ? previousRevision : 0) + 1;
    return {
        ...next,
        [WINDOW_FORM_META_KEY]: {
            ...nextMeta,
            prefillRevision,
        },
    };
};

export const mergeWindowFormValues = (previous = {}, next = {}) => {
    const left = isPlainObject(previous) ? previous : {};
    const right = isPlainObject(next) ? next : {};
    const merged = { ...left };
    Object.entries(right).forEach(([key, value]) => {
        const replacementValue = windowFormReplacementValue(value);
        if (replacementValue) {
            merged[key] = replacementValue.value;
            return;
        }
        const prevValue = merged[key];
        if (isPlainObject(prevValue) && isPlainObject(value)) {
            merged[key] = mergeWindowFormValues(prevValue, value);
            return;
        }
        merged[key] = value;
    });
    return merged;
};

function findDataSourceDependencies(dataSourceRef, dataSources) {
    const dependencies = {};
    Object.entries(dataSources).forEach(([ref, dataSource]) => {
        if (dataSourceRef === ref) return; // Skip self
        const { parameters = [] } = dataSource;
        if ((!parameters || parameters.length === 0) && dataSourceRef === dataSource.dataSourceRef) {//parent
            const parameter = {
                from: dataSourceRef + ':',
                to: ':selection',
                name: '...',
                location: dataSource.selectors.data
            }
            if (!dependencies[ref]) dependencies[ref] = [];
            dependencies[ref].push(parameter);
            return;
        }
        if(!parameters) {
            return;
        }

        parameters.forEach((param) => {
            // Legacy check
            const { location, in: inWhere } = param;
            const legacyDependent = inWhere === 'dataSource' && location?.startsWith(`${dataSourceRef}.`);

            // New parameter syntax check – if param.from contains this dataSource
            let compactDependent = false;
            if (param.from && param.from.includes(':')) {
                const [dsPrefix] = param.from.split(':');
                // dsPrefix '' means same DS, or explicit match
                compactDependent = dsPrefix === '' || dsPrefix === dataSourceRef;
            }

            if (legacyDependent || compactDependent) {
                if (!dependencies[ref]) dependencies[ref] = [];
                dependencies[ref].push(param);
            }
        });
    });
    return dependencies;
}


function cardinality(config) {
    if (config.cardinality) {
        return config.cardinality;
    }
    if (config.sourceDataKey) {
        return 'one';
    }
    return 'many';
}


/**
 *
 * A generic hook that given a dataSourceId and the entire dataSources,
 * returns handlers for addNew, update, delete, etc., automatically considering deps.
 */
export function useDataSourceHandlers(identity, signals, dataSources, connector, resolvedDataSource = null) {
    const dataSource = resolvedDataSource || dataSources[identity.dataSourceRef];
    if (!dataSource) {
        throw new Error(`No config found for DS ${identity.dataSourceRef}`);
    }
    const {control, form, selection, collection, input, collectionInfo, formStatus} = signals

    acceptedFormValue(form);
    const acceptForm = (value = form.peek()) => {
        const version = formStatus.peek().version + 1;
        acceptFormValue(form, value, version);
        formStatus.value = {dirty: false, version};
    };

    const updateDirtyFlag = () => {
        const dirtyNow = !equal(acceptedFormValue(form), form.peek());
        const current  = formStatus.peek();
        if (dirtyNow !== current.dirty) {
            formStatus.value = { dirty: dirtyNow, version: current.version + (dirtyNow ? 0 : 1) };
        }
    };
    const dataSourceDependencies = findDataSourceDependencies(identity.dataSourceRef, dataSources)

    const selectionMode = dataSource.selectionMode || 'single';

    const dependencyInputs = {};

    const setInactive = (inactive) => {
        control.value = { ...control.peek(), inactive };
    };

    const isInactive = () => {
        return control.value?.inactive || false;
    }

    const setLoading = (loading) => {
        const log = getLogger('ds');
        try { log.debug('[loading]', { ds: identity?.dataSourceRef, loading }); } catch(_) {}
        control.value = {...control.peek(), loading};
    }

    const setError = (error) => {
        try {
            const log = getLogger('ds');
            // Keep parser fragments and provider response bodies out of diagnostics.
            log.error('setError', {
                ds: identity?.dataSourceRef,
                status: error?.status,
                code: error?.code,
                requestId: error?.requestId,
            });
        } catch (_) { /* ignore */ }
        const normalized = normalizeDataSourceError(error);
        // Preserve prior data and mark view as stale; leave clearing to user onError handlers
        control.value = { ...control.peek(), error: normalized, loading: false, stale: true };
    }

    const peekLoading = () => {
        return control.peek()?.loading || false;
    }

    const getLoading = () => {
        return control.value?.loading || false;
    }

    const peekError = () => {
        return control.peek()?.error || null;
    }

    const getError = () => {
        return control.value?.error || null;
    }


    /**
     * Extracts a unique filter object for a record based on the uniqueKey array in the dataSource.
     * Each entry in uniqueKey contains `filter` and `parameter` properties.
     *
     * @param {Object} record - The record object to extract the unique filter from.
     * @returns {Object} - A result object with keys from `filter` and values from the record.
     */
    function getUniqueKeyFilter(record) {
        const uniqueKey = dataSource.uniqueKey || [];
        if (!record || !uniqueKey.length) {
            return {}; // Handle invalid inputs gracefully
        }

        const result = {};
        uniqueKey.forEach(({field, parameter}) => {
            if (field && parameter) {
                result[parameter] = resolveSelector(record, field) || '';
            }
        });
        return result;
    }

    /**
     * Extracts a unique value for a record based on the uniqueKey array in the dataSource.
     * Each entry in uniqueKey contains `filter` and `parameter` properties.
     * If only one key is present, the value of that key is returned directly.
     * If multiple keys are present, their values are concatenated.
     *
     * @param {Object} record - The record object to extract the unique value from.
     * @returns {string} - The unique concatenated value for the record.
     */
    function getUniqueKeyValue(record) {
        const uniqueKey = dataSource.uniqueKey || [];
        if (!uniqueKey.length) {
            // Some read-only / derived data sources (e.g. tool feeds) may omit unique keys.
            // Do not crash the UI: fall back to a best-effort stable identifier.
            return fallbackUniqueKeyValue(record);
        }

        // If only one unique key, return the corresponding value directly
        if (uniqueKey.length === 1) {
            const {field} = uniqueKey[0];
            return resolveSelector(record, field) || '';
        }

        // If multiple unique keys, concatenate their values
        return uniqueKey
            .map(({field}) => resolveSelector(record, field) || '') // Extract each value, default to empty string if undefined
            .join('_'); // Concatenate with an underscore or any other delimiter
    }

    function fallbackUniqueKeyValue(record) {
        if (record === null || record === undefined) {
            return '';
        }
        const type = typeof record;
        if (type === 'string' || type === 'number' || type === 'boolean') {
            return String(record);
        }
        try {
            return JSON.stringify(record);
        } catch (_) {
            return String(record);
        }
    }


    /**
     * pushDependencies
     *  - For each child dataSource that references this dataSource,
     *    update the child's input signal with the relevant parameter values from `record`.
     *  - If `record` is null, we can push empty/undefined parameters (so the child won't fetch).
     */
    function pushDependencies(record = {}) {




        Object.entries(dataSourceDependencies).forEach(([depRef, depParameters]) => {

            let depInput = dependencyInputs[depRef];
            if (!depInput) {
                const childDataSourceId = identity.getDataSourceId(depRef);
                depInput = getInputSignal(childDataSourceId);
                dependencyInputs[depRef] = depInput
            }
            // Prepare new param values (start with existing to avoid nuking others)
            const previousInput = depInput.peek() || {};
            const newParamValues = {...(previousInput.parameters || {})};

            // Decide mapping strategy – compact/new if any param uses colon syntax
            const useCompact = depParameters.some((p) => (p.from && p.from.includes(':')) || (p.to && p.to.includes(':')));

            if (useCompact) {
                // Rely on shared util – treat current record as source data
                mapParameters(depParameters, record || {}, newParamValues);
            } else {
                // Legacy per-field logic
                depParameters.forEach((depParameter) => {
                    let paramVal;
                    if (record) {
                        const index = depParameter.location.indexOf('.')
                        let fieldName = depParameter.location
                        if (index > 0) {
                            fieldName = depParameter.location.substring(index + 1);
                        }
                        paramVal = resolveSelector(record, fieldName);
                    } else {
                        paramVal = undefined;
                    }
                    newParamValues[depParameter.name] = paramVal;
                });
            }

            // Decide if we automatically set fetch=true or let the child’s DataSource do the check
            // Typically we do set fetch=true if we have a valid record
            const hasAnyParam = Object.values(newParamValues).some((v) => v != null && v !== '');
            const newFetchVal = !!record && hasAnyParam;

            // A local projection follows its parent's publication and owns its own shared read.
            if (dataSources[depRef]?.dataSourceRef) {
                depInput.value = {...previousInput, fetch: newFetchVal, parameters: newParamValues};
                return;
            }
            const kind = newFetchVal ? 'selection-dependency-bound' : 'selection-dependency-empty';
            if (previousInput.bindingGeneration?.toString().startsWith(kind + '-') && equal(previousInput.parameters, newParamValues)) return;
            const previousRequest = dataSourceRequestId(previousInput);
            if (previousRequest && (previousInput.fetch || previousInput.refresh)) {
                const error = Object.assign(new Error('Datasource inputs changed before dispatch.'), {code: 'request_superseded'});
                settleDataSourceRequest(identity.getDataSourceId(depRef), previousRequest, error);
            }
            const {appendPage, formSynchronization, ...baseInput} = previousInput;
            depInput.value = {
                ...baseInput, parameters: newParamValues, fetch: newFetchVal, refresh: false, page: 1,
                cache: null, invocationId: null, bindingGeneration: nextDataSourceReadId(kind),
            };
        });
    }


    const peekInput = () => {
        return input.peek() || {};
    }


    function setSelected(newSelection) {
        if (dataSource.selfReference) {
            // Tree structure handling
            if (!newSelection || (selectionMode !== 'multi' && !newSelection.nodePath)) {
                // For single selection, clear selection
                selection.value = selectionMode === 'multi' ? {selection: []} : {selected: null, nodePath: null};
                form.value = {};
                acceptForm();
                if (selectionMode === 'single') {
                    pushDependencies(null);
                }
                return;
            }

            if (selectionMode === 'multi') {
                selection.value = newSelection;
                // No form update or dependency pushing in multi-selection mode
                return;
            }

            // For single selection
            selection.value = newSelection;
            form.value = {...newSelection.selected};
            acceptForm();

            if (selectionMode === 'single') {
                // Push updates to dependencies
                pushDependencies(newSelection.selected);
            }

            return
        }


        const hasNodeSelection = !!(
            newSelection &&
            newSelection.selected &&
            Array.isArray(newSelection.nodePath) &&
            newSelection.nodePath.length > 0
        );

        // Existing flat data handling
        if (!newSelection || (selectionMode !== 'multi' && newSelection.rowIndex === -1 && !hasNodeSelection && !newSelection.selected)) {
            try {
                const log = getLogger('ds');
                log.info('[setSelected] clear', { ds: identity?.dataSourceRef, newSelection, hasNodeSelection });
            } catch (_) {}
            // For single selection, clear selection
            selection.value = selectionMode === 'multi' ? {selection: []} : {selected: null, rowIndex: -1};
            form.value = {};
            acceptForm();
            if (selectionMode === 'single') {
                pushDependencies(null);
            }
            return;
        }

        if (selectionMode === 'multi') {
            selection.value = newSelection;
            // No form update or dependency pushing in multi-selection mode
            return;
        }

        // For single selection
        selection.value = newSelection;
        try {
            const log = getLogger('ds');
            log.info('[setSelected] applied', { ds: identity?.dataSourceRef, newSelection });
        } catch (_) {}
        form.value = {...newSelection.selected};
        acceptForm();
        if (selectionMode === 'single') {
          // Push updates to dependencies
            pushDependencies(newSelection.selected);
        }

    }


    const pushLocalState = ({execution, state}) => {
        const [data] = state
        const {args} = execution;
        if (args.length === 0) {
            throw new Error('pushLocalState requires dest argument');
        }
        switch (args[0]) {
            case "filter":
                pushFilterValues({filter: data});
                break;
            case "form":
                setFormData(data);
                break;
            default:
                throw new Error(`Unknown pushLocalState destination: ${args[0]}`);
        }
    }


    const pushFormDependencies = () => {
        const formData = form.peek();
        pushDependencies(formData)
    }

    const setSelection = (props) => {
        const {args} = props;
        let {rowIndex = -1} = args;
        const items = collection.peek() || [];
        let item = {};
        if (rowIndex >= 0 && rowIndex < items.length) {
            item = items[rowIndex];
        }
        setSelected({selected: item, rowIndex: rowIndex});
    };


    // Updated peekSelection and getSelection to handle nodePath
    const getSelection = () => {
        return selection.value || (selectionMode === 'multi' ? {selection: []} : {
            selected: null,
            rowIndex: -1,
            nodePath: null
        });
    };
    const peekSelection = () => {
        return selection.peek() || (selectionMode === 'multi' ? {selection: []} : {
            selected: null,
            rowIndex: -1,
            nodePath: null
        });
    };

    // Updated isSelected function
    const isSelected = ({row, nodePath}) => {
        const currentSelection = getSelection();

        if (dataSource.selfReference) {
            if (selectionMode === 'multi') {
                const selectedItems = currentSelection.selection || [];
                return selectedItems.some(
                    (selectedItem) => arrayEquals(selectedItem.nodePath, nodePath)
                );
            }
            const selectedItem = currentSelection.selected;
            return selectedItem && arrayEquals(currentSelection.nodePath, nodePath);
        }
        // Existing flat data handling
        if (!row) {
            return false;
        }
        const uniqueKeyValue = getUniqueKeyValue(row);
        if (selectionMode === 'multi') {
            const selectedItems = currentSelection.selection || [];
            return selectedItems.some(
                (selectedItem) => getUniqueKeyValue(selectedItem) === uniqueKeyValue
            );
        }
        const selectedItem = currentSelection.selected;
        return selectedItem && getUniqueKeyValue(selectedItem) === uniqueKeyValue;
    };


    const noSelection = () => {
       return ! hasSelection()
    }

    const hasSelection = () => {
        const currentSelection = getSelection();
        if (selectionMode === 'multi') {
            return  currentSelection.selection && currentSelection.selection?.length > 0;
        }
        return !!currentSelection.selected;
    }



    const setAllSelection = () => {
        if (selectionMode !== 'multi') return;
        const items = collection.peek() || [];
        selection.value = {
            selection: items,
        };
    };

    const resetSelection = () => {
        if (selectionMode === 'multi') {
            selection.value = {
                selection: [],
            };
        } else {
            selection.value = {
                selected: null,
                rowIndex: -1,
            };
        }
    };


    // Updated toggleSelection function
    const toggleSelection = ({nodePath, node, rowIndex, row}) => {
        if (dataSource.selfReference) {
            let item = node || getNodeByPath(collection.peek(), nodePath, dataSource.selfReference);
            if (!item) {
                return;
            }
            if (selectionMode === 'multi') {
                const currentSelection = peekSelection().selection || [];
                const existingIndex = currentSelection.findIndex(
                    (selectedItem) => arrayEquals(selectedItem.nodePath, nodePath)
                );
                let newSelection;
                if (existingIndex !== -1) {
                    // Item is already selected, remove it
                    newSelection = currentSelection.filter((_, index) => index !== existingIndex);
                } else {
                    // Item is not selected, add it
                    newSelection = [...currentSelection, {selected: item, nodePath}];
                }
                selection.value = {
                    selection: newSelection,
                };
                return
            }
            if (selectionMode === 'single') {
                const prev = selection.peek() || {selected: null, nodePath: null};
                if (arrayEquals(prev.nodePath, nodePath)) {
                    // De-select
                    setSelected({selected: null, nodePath: null});
                } else {
                    setSelected({selected: item, nodePath});
                }
            }

            return
        }
        // Existing flat data handling
        const items = collection.peek() || [];
        let item = row;
        if (!item && rowIndex >= 0 && rowIndex < items.length) {
            item = items[rowIndex];
        }

        if (selectionMode === 'multi') {
            const currentSelection = peekSelection().selection || [];
            const uniqueKey = getUniqueKeyValue(item);
            const existingIndex = currentSelection.findIndex(
                (selectedItem) => getUniqueKeyValue(selectedItem) === uniqueKey
            );
            let newSelection;
            if (existingIndex !== -1) {
                // Item is already selected, remove it
                newSelection = currentSelection.filter((_, index) => index !== existingIndex);
            } else {
                // Item is not selected, add it
                newSelection = [...currentSelection, item];
            }
            selection.value = {
                selection: newSelection,
            };
        } else if (selectionMode === 'single') {
            const prev = selection.peek() || {selected: null, rowIndex: -1};
            const prevKey = prev.selected ? getUniqueKeyValue(prev.selected) : null;
            const nextKey = item ? getUniqueKeyValue(item) : null;
            const sameKey = prevKey != null && nextKey != null && prevKey === nextKey;
            if (rowIndex < 0 && sameKey) {
                return;
            }
            // Page-relative indexes can identify different records after filtering or paging.
            const sameRow = row && dataSource.uniqueKey?.length
                ? sameKey
                : prev.rowIndex === rowIndex;
            if (rowIndex >= 0 && sameRow) {
                // De-select
                setSelected({selected: null, rowIndex: -1});
            } else {
                setSelected({selected: item, rowIndex});
            }
        }
    }


    const handleAddNew = () => {
        resetSelection()
        form.value = {};
        acceptForm();
    };


    /**
     * handleSave
     * -----------------------------------------------------------------
     * Persist current form data through the connector.
     * – If the record contains a non-empty unique key *or* a row is selected
     *   (single-selection mode) a PUT request is sent (update).
     * – Otherwise a POST request is sent (create).
     * After a successful save the collection is refreshed and the form dirty
     * flag reset so UI reflects latest data.
     */
    const handleSave = async () => {
        const authorizationEpoch = protectedWindowEpoch(identity?.windowId);
        const datasetEpoch = protectedDataSourceEpoch(identity?.dataSourceId);
        const authorizationIsCurrent = () => protectedWindowEpoch(identity?.windowId) === authorizationEpoch && protectedDataSourceEpoch(identity?.dataSourceId) === datasetEpoch;
        const record = getFormData();
        if (!record || Object.keys(record).length === 0) {
            console.warn('handleSave: no form data to save');
            return false;
        }

        let usePut = false;
        try {
            // Presence of unique key value indicates update.
            const uid = getUniqueKeyValue(record);
            if (uid !== undefined && uid !== null && uid !== '') {
                usePut = true;
            }
        } catch (e) {
            // If unique key not configured, fall back to selection state.
            const sel = peekSelection();
            if (sel && sel.rowIndex >= 0) {
                usePut = true;
            }
        }

        setLoading(true);
        try {
            const body = record;
            if (usePut) {
                await connector.put({ body });
            } else {
                await connector.post({ body });
            }
            if (!authorizationIsCurrent()) return false;

            // Refresh collection so UI stays in sync.
            fetchCollection();

            // Reset dirty flag – saved state is now source of truth.
            acceptForm({ ...body });

            return true;
        } catch (err) {
            if (!authorizationIsCurrent()) return false;
            if (isDataSourceLocalDenial(err, {identity})) { clearDeniedDataSourceState(identity.dataSourceId, err); return false; }
            if (identity?.protectedWindow && isWindowAuthorizationFailure(err, {identity})) {
                denyProtectedWindow(identity.windowId, Number(err.status), err);
                return false;
            }
            setError(err);
            console.error('handleSave error', { ds: identity?.dataSourceRef, err });
            return false;
        } finally {
            if (authorizationIsCurrent()) setLoading(false);
        }
    };


    const setInputArgs = (args) => {
        input.value = {
            ...input.peek(),
            args: args,
        };
    };

    const setInputParameters = (parameters) => {
        const next = (parameters && typeof parameters === 'object') ? parameters : {};
        input.value = {
            ...input.peek(),
            parameters: next,
        };
    };

    const setPage = (page, {append = false, cache = null} = {}) => {
        const {appendPage: _appendPage, ...previous} = input.peek() || {};
        input.value = {
            ...previous,
            page,
            ...(append ? {appendPage: true} : {}),
            ...(cache ? {cache} : {}),
            fetch: String(dataSource?.paginationMode || '').toLowerCase() !== 'client',
        };
    };


    const getPage = () => {
        return input.value?.page || 1;
    };

    const getPageSize = () => Number(input.value?.pageSize || dataSource?.paging?.size || 0);

    const setPageSize = (value) => {
        const pageSize = Number(value);
        if (!dataSource?.paging?.enabled || !Number.isSafeInteger(pageSize) || pageSize <= 0) return false;
        if (pageSize === getPageSize()) return false;
        input.value = {
            ...input.peek(),
            page: 1,
            pageSize,
            appendPage: false,
            fetch: String(dataSource?.paginationMode || '').toLowerCase() !== 'client',
        };
        return true;
    };

    const setSort = ({columnId, direction = 'asc', fetch = true, parameter = '', value = null} = {}) => {
        const field = String(columnId || '').trim();
        const destination = String(parameter || '').trim();
        const next = {
            ...input.peek(),
            page: 1,
            appendPage: false,
            fetch: fetch === true,
        };
        if (destination) {
            next.parameters = {
                ...(next.parameters || {}),
                [destination]: value,
            };
            delete next.sort;
        } else {
            next.sort = field ? [{field, direction: String(direction || 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc'}] : [];
        }
        input.value = next;
    };

    const getSort = () => input.value?.sort || [];


    const setFilter = ({filter = {}}) => {
        const current = input.peek();
        // Client filters don't fetch a new collection to reconcile checked rows.
        if (dataSource?.filterMode === 'client' && selectionMode === 'multi'
            && dataSource.selectionRetention !== 'filters' && peekSelection().selection?.length
            && !equal(current?.filter || {}, filter)) {
            resetSelection();
        }
        input.value = buildSetFilterSignal(current, filter, dataSource?.filterMode, dataSource?.parameters);
    };

    // Update filter values without triggering a remote fetch but still
    // propagate the change to any UI subscribers by publishing a fresh
    // input object (immutability keeps reactivity alive).
    const setSilentFilterValues = ({filter = {}}) => {
        const current = input.peek();
        input.value = {
            ...current,
            filter: {
                ...(current.filter || {}),
                ...filter,
            },
        };
    };






    const pushFilterValues = ({filter = {}}) => {
        input.value = {...input.value, fetch: dataSource?.filterMode !== 'client', filter: filter};
    };


    const getFilter = () => {
        return input.value?.filter || {};
    }

    const peekFilter = () => {
        return input.peek().filter || {};
    }


    const setFormField = ({item, value}) => {
        const fieldKey = item.dataField || item.bindingPath || item.id;
        const previous = form.peek();
        form.value = setSelector(previous, fieldKey, value);
        updateDirtyFlag();
    }

    const setWindowFormField = ({item, value}) => {
        const fieldKey = item.dataField || item.bindingPath || item.id;
        const previous = signals.windowForm?.peek?.() || {};
        if (signals.windowForm) {
            signals.windowForm.value = setSelector(previous, fieldKey, value);
        }
        return true;
    }

    const setSilentFormField = ({item, value}) => {
        const fieldKey = item.dataField || item.bindingPath || item.id;
        const prev = form.peek();
        form.value = setSelector(prev, fieldKey, value);
        updateDirtyFlag();
    }

    const setFilterValue = ({item, value}) => {
        const fieldKey = item.dataField || item.bindingPath || item.id;
        const prev = input.peek();
        input.value = {
            ...input.value,
            filter: setSelector(prev.filter || {}, fieldKey, value),
        };
        return true
    };


    const setSilentFilterValue = ({item, value}) => {
        const fieldKey = item.dataField || item.bindingPath || item.id;
        const snapshot = input.peek();
        input.value = {
            ...snapshot,
            filter: setSelector(snapshot.filter || {}, fieldKey, value),
        };
        return true;
    };


const setFormData = ({values = {}, parameters = {}}) => {
    const nextValues = Object.keys(values || {}).length > 0 ? values : parameters;
    form.value = nextValues;
    acceptForm();
}

const setEditedFormData = ({values = {}, parameters = {}}) => {
    const nextValues = Object.keys(values || {}).length > 0 ? values : parameters;
    form.value = nextValues;
    updateDirtyFlag();
}

const setWindowFormData = ({values = {}, parameters = {}, replace = false, bumpPrefillRevision = true} = {}) => {
    const nextValues = Object.keys(values || {}).length > 0 ? values : parameters;
    if (signals.windowForm) {
        const previousValues = signals.windowForm.peek?.() || {};
        const nextWindowFormValues = bumpPrefillRevision
            ? withWindowFormPrefillRevision(previousValues, nextValues)
            : nextValues;
        signals.windowForm.value = replace
            ? nextWindowFormValues
            : mergeWindowFormValues(previousValues, nextWindowFormValues);
    }
    return true;
}

    const setSilentFormData = ({values = {}, parameters = {}}) => {
        const nextValues = Object.keys(values || {}).length > 0 ? values : parameters;
        form.value = {
            ...form.peek(),
            ...nextValues,
        };
        return true;
        // note: snapshot not updated for silent sets
    }

    const getFormData = () => {
        return form.value || {};
    };

    const getWindowFormData = () => {
        return signals.windowForm?.value || {};
    };


    const peekFormData = () => {
        return form.peek() || {};
    };

    const peekWindowFormData = () => {
        return signals.windowForm?.peek?.() || {};
    };


    const peekCollection = () => {
        return collection.peek() || [];
    };

    const getCollection = () => {
        return collection.value || [];
    };

    // Update the collection signal with new records (avoid shadowing)
    const setCollection = (records) => {
        collection.value = records;
    };



    const getDataSourceValue = (scope) => {
        switch (scope) {
            case 'collection':
                return getCollection();
            case 'form':
                return getFormData();
            case 'windowForm':
                return getWindowFormData();
            case 'filter':
                return getFilter();
            case 'filterSet':
                return getFilterSet();
            case 'activeFilter':
                return getActiveFilter();
            default:
                return getFormData();
        }
    }


    const peekDataSourceValue = (scope) => {
        switch (scope) {
            case 'collection':
                return peekCollection();
            case 'form':
                return peekFormData();
            case 'windowForm':
                return peekWindowFormData();
            case 'filter':
                return peekFilter();
            case 'filterSet':
                return getFilterSet();
            case 'activeFilter':
                return getActiveFilter();
            default:
                return peekFormData();
        }
    }

    const setActiveFilter = ({execution}) => {
        if (execution.args.length === 0) {
            throw new Error('setActiveFilter requires a name argument');
        }
        const name = execution.args[0];
        const filterSet = dataSource.filterSet || [];
        const activeFilterSet = filterSet.find((fs) => fs.name === name);
        filterSet.forEach((fs) => {
            if (fs.name !== name) {
                fs.default = false;
            }
        });
        activeFilterSet.default = true;
    }


    const getActiveFilter = () => {
        const filterSet = dataSource.filterSet || [];
        const active = filterSet.find((fs) => fs.default)

        return active
    }

    const getFilterSet = () => {
        return dataSource.filterSet || [];

    }

    const getCollectionInfo = () => {
        return collectionInfo.value || {};
    }

    const fetchCollection = (props) => {
        const previous = input.peek() || {};
        const newValue = buildFetchCollectionSignal(previous, props);
        // Lazy dialog/tab sources may mount after root parameter priming.
        // Resolve their own window-form bindings only when they are fetched.
        const windowParameters = (dataSource.parameters || []).filter(parameter => parameter.in === 'windowForm');
        if (windowParameters.length > 0) {
            const resolved = resolveParameters(windowParameters, {signals});
            newValue.parameters = windowParameters.some(parameter => parameter.name === '...')
                ? resolved
                : {...(newValue.parameters || {}), ...resolved};
        }
        // Compare fully resolved read arguments within this datasource and actor
        // generation. A writer never opts into projection forwarding.
        let sharedSignature = null;
        if (props?.sharedRead === true) {
            sharedSignature = JSON.stringify(snapshotFilter({parameters: newValue.parameters, filter: newValue.filter,
                page: newValue.page, pageSize: newValue.pageSize, sort: newValue.sort, cache: newValue.cache,
                service: dataSource.service, backend: dataSource.backend,
                windowEpoch: protectedWindowEpoch(identity?.windowId), datasetEpoch: protectedDataSourceEpoch(identity?.dataSourceId)}));
            const pending = pendingSharedRead(input, sharedSignature, dataSourceRequestId(previous));
            if (pending) return pending;
            newValue.invocationId = newValue.invocationId || sharedReadRequestId();
        }
        const previousRequestId = dataSourceRequestId(previous);
        const requestId = dataSourceRequestId(newValue);
        if (previousRequestId && requestId && String(previousRequestId) !== String(requestId)) {
            const superseded = new Error('Datasource request was superseded before completion.');
            superseded.code = 'request_superseded';
            settleDataSourceRequest(identity?.dataSourceId, previousRequestId, superseded);
        }
        const reviewedWrite = typeof props?.admitWriter === 'function'
            ? {admit:props.admitWriter, input:snapshotResourceValue(newValue)} : undefined;
        const completion = requestId ? beginDataSourceRequest(identity?.dataSourceId, requestId, identity?.windowId, props?.result, reviewedWrite) : null;
        try {
            const log = getLogger('ds');
            log.debug('[fetchCollection]', { ds: identity?.dataSourceRef, filter: newValue.filter });
        } catch (_) {}
        if (sharedSignature && completion) registerSharedRead(input, sharedSignature, requestId, completion);
        input.value =newValue
        return completion;
    };

    // A reviewed command cannot delegate to an adapter that ignores physical admission.
    fetchCollection.supportsReviewedDispatch = true;

    const fetchRecords = async (props = {}) => {
        const {
            filter = {},
            parameters = {},
            page = null,
            pageSize = getPageSize(),
            signal = null,
            cache,
            invocationId,
        } = props || {};
        const windowEpoch = protectedWindowEpoch(identity?.windowId);
        const datasetEpoch = protectedDataSourceEpoch(identity?.dataSourceId);
        const current = () => protectedWindowEpoch(identity?.windowId) === windowEpoch && protectedDataSourceEpoch(identity?.dataSourceId) === datasetEpoch;
        try {
            const result = await connector.get({filter,page,pageSize:pageSize || undefined,inputParameters:parameters,
                ...(cache ? {cache} : {}), ...(invocationId ? {invocationId} : {}), ...(signal ? {signal} : {})});
            if(!current()) throw Object.assign(new Error('Datasource request superseded.'),{code:'request_superseded'});
            return result;
        } catch(error) {
            if(current()) {
                if(isDataSourceLocalDenial(error, {identity})) clearDeniedDataSourceState(identity.dataSourceId,error);
                else if(identity?.protectedWindow && isWindowAuthorizationFailure(error, {identity})) denyProtectedWindow(identity.windowId,Number(error.status),error);
            }
            throw error;
        }
    };


    const refreshSelected = () => {
        const snapshot = peekSelection();
        if (snapshot.rowIndex < 0 || selectionMode !== 'single') {
            return;
        }
        const selectedRecord = snapshot.selected;
        if (!selectedRecord) {
            return;
        }
        const filter = getUniqueKeyFilter(selectedRecord);
        input.value = {
            ...input.value,
            refreshFilter: {...filter},
            fetch: true,
            refresh: true,
        };
    };


    const refreshSelection = ({filter = {}}) => {
        const snapshot = peekSelection()
        if (snapshot.rowIndex < 0) {
            return
        }

        const selectedRecord = snapshot.selected
        if (!selectedRecord) {
            return
        }
        input.value = {
            ...input.value,
            refreshFilter: {...filter},
            refresh: true,
        };
    }

    return {
        handleAddNew,
        toggleSelection,
        setSelection,
        setSelected,
        peekSelection,
        getSelection,
        setAllSelection,
        resetSelection,
        isSelected,
        hasSelection,
        noSelection,
        setPage,
        getPage,
        getPageSize,
        setPageSize,
        setSort,
        getSort,
        setFilter,
        setSilentFilterValues,


        setFilterValue,
        setSilentFilterValue,
        getFilter,
        peekFilter,
        fetchCollection,
        fetchRecords,
        refreshSelected,
        refreshSelection,
        getCollection,
        setCollection,
        peekCollection,
        getCollectionInfo,
        pushFormDependencies,
        getUniqueKeyFilter,
        getUniqueKeyValue,
        getFormData,
        getWindowFormData,
        setFormData,
        setEditedFormData,
        setWindowFormData,
        setSilentFormData,
        peekFormData,
        peekWindowFormData,
        setFormField,
        setWindowFormField,
        setSilentFormField,
        // dirty helpers
        isFormDirty: () => formStatus.peek().dirty,
        isFormNotDirty: () => !formStatus.peek().dirty,
        resetFormDirty: () => {
            acceptForm();
        },
        setError,

        handleSave,
        setInactive,
        isInactive,
        setLoading,
        getError,
        peekError,
        getLoading,
        peekLoading,
        peekInput,
        setInputArgs,
        setInputParameters,
        setActiveFilter,
        getActiveFilter,
        getFilterSet,
        pushLocalState,
        getDataSourceValue,
        peekDataSourceValue,

        // Utility: buildOptions – returns {options:[{value,label}]}
        buildOptions: (props) => {
            const  {execution = {}, parameters = {}, args = [], context} = props;
            try {
                const {args: execArgs = []} = execution;
                let dataSourceRef = execArgs[0];
                let labelField    = execArgs[1] || 'label';
                let valueField    = execArgs[2] || 'id';
                let noneLabel     = execArgs[3] || '— default —';
                if (!dataSourceRef) {
                    throw new Error('dataSourceRef is required');
                }
                const dsCtx = context.Context(dataSourceRef);
                const recs = dsCtx?.signals?.collection?.peek() || [];
                const opts = [
                    {value: '', label: noneLabel},
                    ...recs.map((rec) => ({
                        value: rec[valueField],
                        label: rec[labelField] ?? rec[valueField],
                    })),
                ];
                return {options: opts};
            } catch (e) {
                console.error('buildOptions error', e);
                return {};
            }
        },
    };
}
