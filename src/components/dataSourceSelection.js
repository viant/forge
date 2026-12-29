import {snapshotFilter} from './dataSourceFetchState.js';

function safeUniqueKey(getUniqueKeyValue, value) {
    try {
        const resolved = getUniqueKeyValue(value);
        return resolved == null ? '' : String(resolved);
    } catch (_) {
        return '';
    }
}

export function pageSelectionPolicy(previousSignature = '', currentSignature = '', sortParameter = '') {
    if (!previousSignature || !currentSignature || previousSignature === currentSignature) {
        return {retainMissing: false, clear: false};
    }
    const previous = JSON.parse(previousSignature);
    const current = JSON.parse(currentSignature);
    // A mapped sort can move checked rows off the current page. Keep the
    // complete request signature for append admission and ordinary refreshes.
    let reordered = false;
    if (sortParameter) {
        const before = previous.parameters || {};
        const after = current.parameters || {};
        reordered = JSON.stringify(before[sortParameter]) !== JSON.stringify(after[sortParameter]);
        delete before[sortParameter];
        delete after[sortParameter];
        // Before the first sort there may be no parameters at all.
        if (!Object.keys(before).length) delete previous.parameters;
        if (!Object.keys(after).length) delete current.parameters;
    }
    const sameScope = JSON.stringify({...previous, page: null}) === JSON.stringify({...current, page: null});
    return {
        retainMissing: sameScope && (reordered || Number(previous.page || 1) !== Number(current.page || 1)),
        clear: !sameScope,
    };
}

// Search text changes the visible results. Only fixed parameters identify the
// records between searches of the same datasource.
export function filterSelectionScope(parameters) {
    return JSON.stringify(snapshotFilter(parameters ?? {}));
}

export function reconcileMultiSelection(currentSelection = {}, records = [], getUniqueKeyValue, options = {}) {
    const rowsByKey = new Map();
    for (const row of Array.isArray(records) ? records : []) {
        const key = safeUniqueKey(getUniqueKeyValue, row);
        if (key) rowsByKey.set(key, row);
    }
    const previousKeys = new Set((options.previousRecords || []).map(row => safeUniqueKey(getUniqueKeyValue,row)));
    const selected = [];
    for (const row of Array.isArray(currentSelection?.selection) ? currentSelection.selection : []) {
        const key = safeUniqueKey(getUniqueKeyValue, row);
        if (key && rowsByKey.has(key)) selected.push(rowsByKey.get(key));
        else if (key && (options.retainMissing || (options.preserveOffPage && (options.pageChanged || !previousKeys.has(key))))) selected.push(row);
    }
    return {selection: selected};
}

export function reconcileSingleSelection(currentSelection = {}, records = [], getUniqueKeyValue) {
    const selectedKey = safeUniqueKey(getUniqueKeyValue, currentSelection?.selected);
    if (!selectedKey) return {selected: null, rowIndex: -1};
    const rows = Array.isArray(records) ? records : [];
    const rowIndex = rows.findIndex((row) => safeUniqueKey(getUniqueKeyValue, row) === selectedKey);
    if (rowIndex < 0) return {selected: null, rowIndex: -1};
    return {selected: rows[rowIndex], rowIndex};
}
