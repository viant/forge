import React from 'react';
import StatusChip, {statusChipTones} from '../StatusChip.jsx';
import Icon from '../Icon.jsx';
import {isTableStatusColumn, tableStatusChipText, tableStatusTone} from './basic/tableCellBadge.js';
import {renderTableLink} from './basic/renderTableLink.jsx';

export function renderTableStatusCell(column, value, {recognizeValue = false} = {}) {
    if (column?.statusPresentation === 'text') return null;
    const text = tableStatusChipText(value);
    if (!text) return null;
    const tone = tableStatusTone(text);
    if (!isTableStatusColumn(column) && !(recognizeValue && tone)) return null;
    return <StatusChip className="forge-table-status-chip" tone={tone || 'neutral'} title={text}>{text}</StatusChip>;
}

export function renderTableStatusBadge(badge, key) {
    const tone = badge.tone === 'positive' ? 'success' : badge.tone === 'error' ? 'danger' : badge.tone;
    return <StatusChip key={key} tone={statusChipTones.includes(tone) ? tone : 'neutral'}
        className={['forge-table-status-chip', badge.className].filter(Boolean).join(' ')} title={badge.tooltip}>
        {badge.icon ? <Icon name={badge.icon}/> : null}<span>{badge.label}</span>
    </StatusChip>;
}

export function renderTableBooleanCell(column, value) {
    if (value === null || value === undefined || value === '') return null;
    const checked = value === true || value === 1 || String(value).toLowerCase() === 'true';
    return <input type="checkbox" checked={checked} disabled readOnly
        aria-label={column.label || column.name || column.key || column.id || 'Boolean value'}/>;
}

export function renderTableCellContent({column, value, text, link, context, textClassName, recognizeStatusValue, nativeAnchor, onActivate, linkClassName}) {
    if (link) {
        const label = text ?? link.text;
        const target = renderTableLink({link, context, text: label, nativeAnchor, onActivate, className: linkClassName});
        const status = renderTableStatusCell(column, label);
        return status ? React.cloneElement(target, {}, status) : target;
    }
    if (column?.type === 'checkbox' || column?.type === 'boolean' || column?.kind === 'boolean') {
        const checkbox = renderTableBooleanCell(column, value);
        if (checkbox) return checkbox;
    }
    const status = renderTableStatusCell(column, text, {recognizeValue: recognizeStatusValue});
    if (status) return status;
    return textClassName ? <span className={textClassName} title={text}>{text}</span> : text;
}
