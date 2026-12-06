import React from 'react';
import StatusChip from '../StatusChip.jsx';
import {isTableStatusColumn, tableStatusChipText, tableStatusTone} from './basic/tableCellBadge.js';
import {renderTableLink} from './basic/renderTableLink.jsx';

function renderTableStatusCell(column, value, {recognizeValue = false} = {}) {
    if (column?.statusPresentation === 'text') return null;
    const text = tableStatusChipText(value);
    if (!text) return null;
    const tone = tableStatusTone(text);
    if (!isTableStatusColumn(column) && !(recognizeValue && tone)) return null;
    return <StatusChip className="forge-table-status-chip" tone={tone || 'neutral'} title={text}>{text}</StatusChip>;
}

export function renderTableBooleanCell(column, value) {
    if (value === null || value === undefined || value === '') return null;
    const checked = value === true || value === 1 || String(value).toLowerCase() === 'true';
    return <input type="checkbox" checked={checked} disabled readOnly
        aria-label={column.label || column.name || column.key || column.id || 'Boolean value'}/>;
}

export function renderTableCellContent({column, value, text, link, context, textClassName, recognizeStatusValue, nativeAnchor, onActivate, linkClassName}) {
    if (link) return renderTableLink({link, context, text: text ?? link.text, nativeAnchor, onActivate, className: linkClassName});
    if (column?.type === 'checkbox' || column?.type === 'boolean' || column?.kind === 'boolean') {
        const checkbox = renderTableBooleanCell(column, value);
        if (checkbox) return checkbox;
    }
    const status = renderTableStatusCell(column, text, {recognizeValue: recognizeStatusValue});
    if (status) return status;
    return textClassName ? <span className={textClassName} title={text}>{text}</span> : text;
}
