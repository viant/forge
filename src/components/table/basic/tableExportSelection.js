import {findMetadataSignal, protectedDataSourceEpoch, protectedWindowEpoch} from '../../../core/store/signals.js';
import {resolveParameters} from '../../../hooks/parameters.js';
import {fetchSelectedRecords, orderedSelectedRecords, selectedRecordKeys, selectedRecordScope} from '../../../runtime/selectedRecordRead.js';
import {assertSafeAssignmentPath, resolveSelector} from '../../../utils/selector.js';
import {editableCollectionRows} from '../../primitives/editableCollectionModel.js';
import {assertTableExportPracticalBounds, tableExportColumns} from './tableExport.js';

const peek = signal => signal?.peek?.() ?? signal?.value;

export async function readTableExportSelection({context, spec, columns, limits, signal, eligible}) {
    const readerContext = context.Context?.(spec.dataSourceRef);
    const source = context.metadata?.dataSource?.[spec.dataSourceRef];
    const reader = readerContext?.handlers?.dataSource;
    if (!source || !reader?.fetchRecords || !spec.idsParameter || !spec.identityField) {
        throw new Error('The selected-record export reader is unavailable.');
    }
    assertSafeAssignmentPath(spec.idsParameter);
    const selection = () => editableCollectionRows(peek(context.signals?.selection) || {})
        .map(row => resolveSelector(row, spec.identityField));
    const ids = selection();
    const keys = selectedRecordKeys(ids);
    const visible = tableExportColumns(columns);
    assertTableExportPracticalBounds(keys.length, visible.length, limits);
    const readParameters = () => resolveParameters(spec.parameters || [], context);
    const parameters = readParameters();
    if (Object.hasOwn(parameters, spec.idsParameter)) throw new Error('The selected ID parameter is already bound.');
    const scope = selectedRecordScope(spec.scopeFields, parameters);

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
            if (signal?.aborted || !eligible() || protectedWindowEpoch(windowId) !== windowEpoch ||
                protectedDataSourceEpoch(sourceId) !== sourceEpoch || peek(metadata) !== revision ||
                actor() !== authority || JSON.stringify(readParameters()) !== bound) return false;
            const current = selectedRecordKeys(selection());
            return current.length === keys.length && current.every((key, index) => key === keys[index]);
        } catch {
            return false;
        }
    };

    if (!isCurrent()) return null;
    const rows = await fetchSelectedRecords({
        reader, selectors: source.selectors, parameters: {...parameters, [spec.idsParameter]: ids},
        keys, field: spec.identityField, scope, options: {pageSize: 0, signal}, isCurrent,
    });
    if (!rows) return null;
    if (!spec.prepare) return rows;
    const prepare = context.lookupHandler?.(spec.prepare);
    if (typeof prepare !== 'function') throw new Error('The selected-record export projection is unavailable.');
    const projected = await prepare({context, rows, columns: visible, parameters, signal, isCurrent});
    if (!isCurrent()) return null;
    if (!Array.isArray(projected)) throw new Error('The export projection did not return records.');
    return orderedSelectedRecords(projected, keys, spec.identityField, scope);
}
