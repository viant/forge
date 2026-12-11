import {findMetadataSignal, protectedDataSourceEpoch, protectedWindowEpoch} from '../../../core/store/signals.js';
import {resolveParameters} from '../../../hooks/parameters.js';
import {extractData} from '../../../reporting/dataEnvelopeModel.js';
import {fetchSelectedRecords, orderedSelectedRecords, selectedRecordKeys, selectedRecordScope} from '../../../runtime/selectedRecordRead.js';
import {assertSafeAssignmentPath, resolveSelector} from '../../../utils/selector.js';
import {editableCollectionRows} from '../../primitives/editableCollectionModel.js';
import {assertTableExportBounds, assertTableExportPracticalBounds, tableExportColumns, tableExportFetchLimit} from './tableExport.js';

const peek = signal => signal?.peek?.() ?? signal?.value;

function beginTableExportRead({context, spec, signal, eligible}) {
    const readerContext = context.Context?.(spec.dataSourceRef);
    const source = context.metadata?.dataSource?.[spec.dataSourceRef];
    const reader = readerContext?.handlers?.dataSource;
    if (!source || !reader?.fetchRecords) throw new Error('The export reader is unavailable.');
    const readParameters = () => resolveParameters(spec.parameters || [], context);
    const parameters = readParameters();
    const windowId = context.identity?.windowId;
    const sourceId = readerContext.identity?.dataSourceId;
    const metadata = findMetadataSignal(windowId);
    const revision = peek(metadata);
    const windowEpoch = protectedWindowEpoch(windowId);
    const sourceEpoch = protectedDataSourceEpoch(sourceId);
    const actor = () => JSON.stringify(peek(context.signals?.authorization) ?? context.authorization);
    const authority = actor();
    const bound = JSON.stringify(parameters);
    const isCurrent = () => {
        try {
            return !signal?.aborted && eligible() && protectedWindowEpoch(windowId) === windowEpoch &&
                protectedDataSourceEpoch(sourceId) === sourceEpoch && peek(metadata) === revision &&
                actor() === authority && JSON.stringify(readParameters()) === bound;
        } catch {
            return false;
        }
    };
    return {reader, source, parameters, isCurrent};
}

async function projectTableExportRows({context, spec, rows, columns, parameters, signal, isCurrent}) {
    if (!rows || !spec.prepare) return rows;
    const prepare = context.lookupHandler?.(spec.prepare);
    if (typeof prepare !== 'function') throw new Error('The export projection is unavailable.');
    const projected = await prepare({context, rows, columns, parameters, signal, isCurrent});
    if (!isCurrent()) return null;
    if (!Array.isArray(projected)) throw new Error('The export projection did not return records.');
    return projected;
}

export async function readTableExportSelection({context, spec, columns, limits, signal, eligible}) {
    if (!spec.idsParameter || !spec.identityField) throw new Error('The selected-record export reader is unavailable.');
    assertSafeAssignmentPath(spec.idsParameter);
    const selection = () => editableCollectionRows(peek(context.signals?.selection) || {})
        .map(row => resolveSelector(row, spec.identityField));
    const ids = selection();
    const keys = selectedRecordKeys(ids);
    const visible = tableExportColumns(columns);
    assertTableExportPracticalBounds(keys.length, visible.length, limits);
    const {reader, source, parameters, isCurrent} = beginTableExportRead({context, spec, signal, eligible: () => {
        const current = selectedRecordKeys(selection());
        return eligible() && current.length === keys.length && current.every((key, index) => key === keys[index]);
    }});
    if (Object.hasOwn(parameters, spec.idsParameter)) throw new Error('The selected ID parameter is already bound.');
    const scope = selectedRecordScope(spec.scopeFields, parameters);
    if (!isCurrent()) return null;
    const rows = await fetchSelectedRecords({
        reader, selectors: source.selectors, parameters: {...parameters, [spec.idsParameter]: ids},
        keys, field: spec.identityField, scope, options: {pageSize: 0, signal}, isCurrent,
    });
    if (!rows || !spec.prepare) return rows;
    const projected = await projectTableExportRows({context, spec, rows, columns: visible, parameters, signal, isCurrent});
    return projected && orderedSelectedRecords(projected, keys, spec.identityField, scope);
}

export async function readTableExportFiltered({context, spec, columns, limits, signal, eligible}) {
    const {reader, source, parameters, isCurrent} = beginTableExportRead({context, spec, signal, eligible});
    const paging = source.paging;
    const {page, size} = paging?.parameters || {};
    if (!paging?.enabled || paging.mode !== 'offset' || !page || !size || page === size) {
        throw new Error('Filtered export requires an offset-paged datasource.');
    }
    assertSafeAssignmentPath(page);
    assertSafeAssignmentPath(size);
    if (Object.hasOwn(parameters, page) || Object.hasOwn(parameters, size)) {
        throw new Error('Filtered export pagination parameters are already bound.');
    }
    const visible = tableExportColumns(columns);
    const limit = tableExportFetchLimit(visible.length, limits);
    if (!isCurrent()) return null;
    const response = await reader.fetchRecords({
        parameters: {...parameters, [page]: 0, [size]: limit},
        pageSize: 0,
        signal,
        cache: {bypassCache: true},
    });
    if (!isCurrent()) return null;
    const {records, info} = extractData(source.selectors, paging, response, true);
    const count = info.totalCount;
    const total = typeof count === 'string' && /^\d+$/.test(count) ? Number(count) : count;
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('The export reader did not report a filtered row count.');
    assertTableExportBounds(total, visible.length);
    assertTableExportPracticalBounds(total, visible.length, limits);
    if (records.length !== total) throw new Error('The export reader did not return the complete filtered result.');
    const projected = await projectTableExportRows({context, spec, rows: records, columns: visible, parameters, signal, isCurrent});
    if (projected && projected.length !== total) throw new Error('The export projection changed the filtered row count.');
    return projected;
}
