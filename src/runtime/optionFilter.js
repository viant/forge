import {resolveSelector} from '../utils/selector.js';

export function resolveOptionFilterScope(context, source = 'form', filter = {}) {
    switch (String(source || 'form').trim().toLowerCase()) {
        case 'windowform':
            return context?.signals?.windowForm?.value || {};
        case 'authorization':
        case 'auth':
            return context?.authorization || context?.windowState?.authorizationSnapshot || {};
        case 'datasource':
        case 'data': {
            const target = filter?.dataSourceRef && context?.Context?.(filter.dataSourceRef);
            const collection = target?.signals?.collection?.value || target?.signals?.collection?.peek?.() || [];
            if (Array.isArray(collection) && collection.length === 1) return collection[0] || {};
            return target?.signals?.form?.value || target?.signals?.form?.peek?.() || {rows: collection};
        }
        case 'input':
        case 'filter':
        case 'filters':
            return context?.signals?.input?.value || {};
        case 'selection': {
            const selection = context?.handlers?.dataSource?.getSelection?.()
                || context?.signals?.selection?.value
                || {};
            return selection?.selected ?? selection?.selection ?? selection;
        }
        case 'form':
        default:
            return context?.handlers?.dataSource?.getFormData?.()
                || context?.signals?.form?.value
                || {};
    }
}

export function filterDataSourceOptions(rows, optionFilter, context) {
    const filters = Array.isArray(optionFilter) ? optionFilter : optionFilter ? [optionFilter] : [];
    if (filters.length === 0) return rows;
    return rows.filter((row) => filters.every((filter) => {
        const expected = Object.prototype.hasOwnProperty.call(filter || {}, 'value')
			? filter.value
			: resolveSelector(
				resolveOptionFilterScope(context, filter?.source, filter),
				filter?.selector || filter?.valueSelector || '',
			);
        if (expected === undefined || expected === null || expected === '') return true;
        const actual = resolveSelector(row, filter?.field || filter?.rowSelector || '');
        const operator = String(filter?.operator || filter?.op || 'equals').trim().toLowerCase();
		if (operator === 'optionalrowequals') {
			if (actual === undefined || actual === null || actual === '') return true;
			return actual === expected;
		}
        if (operator === 'optionalrowvalueinexpected') {
            if (actual === undefined || actual === null || actual === '') return true;
            const expectedValues = Array.isArray(expected) ? expected : [expected];
            return expectedValues.map(String).includes(String(actual));
        }
        if (operator === 'optionalrowvaluesintersectexpected') {
            const actualValues = Array.isArray(actual) ? actual : (actual === undefined || actual === null || actual === '' ? [] : [actual]);
            if (actualValues.length === 0) return true;
            const expectedValues = new Set((Array.isArray(expected) ? expected : [expected]).map((value) => String(value).toUpperCase()));
            return actualValues.some((value) => expectedValues.has(String(value).toUpperCase()));
        }
        if (operator === 'rowvaluenotinexpected') {
            const expectedValues = Array.isArray(expected) ? expected : [expected];
            return !expectedValues.map(String).includes(String(actual));
        }
        if (filter?.caseInsensitive === true) {
            return String(actual ?? '').toLowerCase() === String(expected).toLowerCase();
        }
        return actual === expected;
    }));
}

function optionRowsSnapshot(context, dataSourceRef, selector = '') {
    const target = dataSourceRef && typeof context?.Context === 'function' ? context.Context(dataSourceRef) : null;
    const collection = target?.signals?.collection?.value || target?.signals?.collection?.peek?.() || [];
    const form = target?.signals?.form?.value || target?.signals?.form?.peek?.() || {};
    const control = target?.signals?.control?.value || target?.signals?.control?.peek?.() || {};
    const hasCollection = Array.isArray(collection) && collection.length > 0;
    const hasForm = form && typeof form === 'object' && Object.keys(form).length > 0;
    const root = Array.isArray(collection) && collection.length === 1 ? collection[0] : (form && Object.keys(form).length ? form : collection);
    const selected = selector ? resolveSelector(root, selector) : collection;
    return {
        rows: Array.isArray(selected) ? selected : [],
        selectorPresent: selected !== undefined,
        hasPayload: hasCollection || hasForm,
        control,
    };
}

export function resolveDataSourceOptionRows(item = {}, context = {}, unresolved = []) {
    const selector = item?.optionsDataSelector || item?.optionsSelector || '';
    const primary = optionRowsSnapshot(context, String(item?.optionsDataSourceRef || '').trim(), selector);
    if (primary.rows.length > 0) return primary.rows;
    if (primary.control.loading === true) return unresolved;

    // An absent selector on an older envelope can use the existing fallback.
    // A present empty selector on a successful read stays empty.
    const missingSelector = selector && !primary.selectorPresent;
    if (primary.hasPayload && !missingSelector && !primary.control.error) return [];

    const fallback = optionRowsSnapshot(
        context,
        String(item?.fallbackOptionsDataSourceRef || '').trim(),
        item?.fallbackOptionsDataSelector || item?.fallbackOptionsSelector || '',
    );
    if (fallback.rows.length > 0) return fallback.rows;
    if (!missingSelector && primary.control.loaded === true && !primary.control.error) return [];
    if (fallback.selectorPresent && fallback.control.loaded === true
        && !fallback.control.loading && !fallback.control.error) return [];
    return unresolved;
}

export function resolveDataSourceOptions(item = {}, context = {}, fallback, unresolved = []) {
    const dataSourceRef = String(item?.optionsDataSourceRef || '').trim();
    if (!dataSourceRef || typeof context?.Context !== 'function') {
        return Array.isArray(fallback) ? fallback : unresolved;
    }
    try {
        const rows = resolveDataSourceOptionRows(item, context, unresolved);
        if (!Array.isArray(rows)) return unresolved;
        const labelSelector = String(item?.optionLabelField || item?.optionLabelSelector || 'label').trim();
        const valueSelector = String(item?.optionValueField || item?.optionValueSelector || 'value').trim();
        const secondarySelector = String(item?.optionSecondaryField || item?.optionSecondarySelector || '').trim();
        const disabledSelector = String(item?.optionDisabledField || item?.optionDisabledSelector || '').trim();
        const options = filterDataSourceOptions(rows, item?.optionFilter || item?.optionFilters, context)
            .map((row) => {
                const value = resolveSelector(row, valueSelector);
                const label = resolveSelector(row, labelSelector);
                if (value === undefined || value === null || label === undefined || label === null) return null;
                const secondary = secondarySelector ? resolveSelector(row, secondarySelector) : undefined;
                const disabledValue = disabledSelector ? resolveSelector(row, disabledSelector) : false;
                const disabled = disabledValue === true || Number(disabledValue) === 1;
                const displayLabel = secondary === undefined || secondary === null || secondary === ''
                    ? String(label)
                    : `${String(label)} (${String(secondary)})`;
                return secondary === undefined || secondary === null || secondary === ''
                    ? {value, label: displayLabel, disabled}
                    : {value, label: displayLabel, secondary, disabled};
            })
            .filter(Boolean);
        if (item?.includeEmptyOption === true) {
            return [{value: '', label: String(item?.emptyOptionLabel || 'Select…')}, ...options];
        }
        return options;
    } catch (_) {
        return Array.isArray(fallback) ? fallback : unresolved;
    }
}

// Both the control and submit validation read the same options. The validator
// passes null to distinguish unresolved choices from a resolved empty list.
export function resolveControlOptions(item, context, adapter, lazyOptions, unresolved = []) {
    if (item.options) return item.options;
    if (lazyOptions && !lazyOptions.current && !item.fallbackOptionsDataSourceRef) return unresolved;
    return resolveDataSourceOptions(item, context, adapter?.getOptions?.(), unresolved);
}

export function normalizeMultiValues(value) {
    if (Array.isArray(value)) return value.map((v) => `${v}`);
    if (typeof value === 'string') {
        return value.split(',').map((v) => v.trim()).filter(Boolean);
    }
    if (value && typeof value === 'object') {
        return Object.entries(value)
            .filter(([, selected]) => !!selected)
            .map(([key]) => `${key}`);
    }
    return [];
}
