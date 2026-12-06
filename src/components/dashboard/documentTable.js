import {tableContentMinimum} from '../table/tableSizing.js';
import {resolveTableLink} from '../../utils/tableLink.js';
import {resolveDashboardTableColumnValue} from './dashboardTableValue.js';

function intrinsicColumnMinimum(column, rows) {
    const hasProse = rows.some(row => {
        const value = resolveDashboardTableColumnValue(row, column);
        if (typeof value !== 'string' && (!value || typeof value !== 'object')) return false;
        const link = column.link || typeof value === 'object' ? resolveTableLink({row, column, value}) : null;
        const text = link?.text ?? value;
        return tableContentMinimum(text) > 72;
    });
    return hasProse ? 160 : 72;
}

// Document tables use authored tracks or size unconfigured read-only columns from their content.
// Numeric widths are layout metadata, never workspace colors or typography.
export function documentTableLayout(columns = [], {hasRowActions = false, multiSelect = false, rows = []} = {}) {
    const automatic = columns.every(column => column.flex === undefined && !Number(column.width));
    const intrinsic = automatic && columns.length > 1
        && columns.every(column => !Number(column.minWidth));
    const flexible = columns.some(column => column.flex === true);
    const textIndex = columns.findIndex(column => column.kind === 'dimension'
        && !/id$/i.test(column.key || '') && !/date/i.test(column.format || column.key || ''));
    const defaultFlexibleIndex = textIndex < 0 ? 0 : textIndex;
    const unassigned = columns.findIndex(column => !Number(column.width) && column.flex !== false);
    const remainingTrack = !Number(columns[defaultFlexibleIndex]?.width) && columns[defaultFlexibleIndex]?.flex !== false
        ? defaultFlexibleIndex : unassigned;
    const columnWidths = columns.map((column, index) => automatic || column.flex === true || (!flexible && index === remainingTrack)
        ? null : Math.max(48, Number(column.width) || 112));
    const actionsWidth = hasRowActions ? 56 : 0;
    const selectionWidth = multiSelect ? 42 : 0;
    if (intrinsic) {
        const intrinsicMinimums = columns.map(column => intrinsicColumnMinimum(column, rows));
        const minWidth = intrinsicMinimums.reduce((total, width) => total + width, actionsWidth + selectionWidth);
        return {columnWidths, actionsWidth, selectionWidth, horizontallyScrollable: true, minWidth, intrinsicMinimums, intrinsic};
    }
    const minimums = columns.map((column, index) => {
        const defaultWidth = automatic && index === defaultFlexibleIndex ? 144 : 112;
        return columnWidths[index] ?? Math.max(48, Number(column.minWidth) || defaultWidth);
    });
    const dataWidth = minimums.reduce((sum, width) => sum + width, 0);
    // Flexible columns grow in proportion to their minimums when all tracks are automatic.
    const proportional = columns.length > 1 && !actionsWidth && !selectionWidth && columnWidths.every(width => width === null);
    const widths = proportional ? minimums.map(width => `${width / dataWidth * 100}%`) : columnWidths;
    return {columnWidths: widths, actionsWidth, selectionWidth, horizontallyScrollable: true,
        minWidth: actionsWidth + selectionWidth + dataWidth};
}

export function documentTableColumns(columns = [], presentation) {
    if (presentation?.variant && presentation.variant !== 'document') throw new Error(`Unsupported table variant: ${presentation.variant}`);
    if (presentation?.variant !== 'document') return columns;
    const field = presentation.rowDetails?.field;
    if (field) {
        const detail = columns.find(column => column.key === field);
        if (!detail || detail.editor !== false) throw new Error('Document row details require an existing read-only column');
    }
    return columns.filter(column => column.key !== field).map(column => ({...column, frozen: false}));
}
