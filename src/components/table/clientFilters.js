import {numericComparator} from './formattingRules.js';
import {resolveKey} from '../../utils/selector.js';
import {resolveTableCellText} from '../../utils/tableLink.js';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from '../visibleWhen.js';
import {formatTableNumber} from './basic/tableNumericFormat.js';
import {resolveTableCellBadges} from './basic/tableCellBadge.js';

const noSearchFields = Object.freeze([]);
const numericValue = value => typeof value === 'number' ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;

export function applyClientFilters(collection = [], filterSet = null, filter = {}, searchField) {
    const rows = Array.isArray(collection) ? collection : [];
    const templates = Array.isArray(filterSet?.template) ? filterSet.template : [];
    const active = templates.flatMap((template) => {
        if (template.id === searchField) return [];
        const value = filter?.[template.id];
        if (value === undefined || value === null || String(value).trim() === '') return [];
        const field = template.field || template.dataField || template.id;
        const operator = String(template.operator || 'contains').toLowerCase();
        const compare = numericComparator(operator);
        if (compare) return [{field, compare, expected: numericValue(value)}];
        if (operator === 'in') {
            const values = Array.isArray(value) ? value : String(value).split(',');
            return [{field, operator, expected: new Set(values.map((member) => String(member).trim().toLowerCase()))}];
        }
        return [{field, operator, expected: String(value).trim().toLowerCase()}];
    });
    if (active.length === 0) return rows;
    return rows.filter((row) => active.every(({field, operator, expected, compare}) => {
        const actual = resolveKey(row, field);
        if (compare) return compare(numericValue(actual), expected);
        if (operator === 'in') {
            const members = Array.isArray(actual) ? actual : [actual];
            return members.some((member) => expected.has(String(member ?? '').toLowerCase()));
        }
        const actualText = String(actual ?? '').toLowerCase();
        if (operator === 'equal' || operator === 'equals') return actualText === expected;
        return actualText.includes(expected);
    }));
}

export function visibleColumnQuickSearch(items, filterMode) {
    if (filterMode !== 'client') return null;
    const item = items?.find(candidate => candidate.type === 'quickSearch' && candidate.properties?.searchVisibleColumns === true);
    const field = item?.dataField || item?.properties?.field;
    if (!field) return null;
    const additional = item.properties.alwaysSearchFields;
    return {field, alwaysSearchFields: Array.isArray(additional) ? additional : noSearchFields};
}

export function buildVisibleColumnSearchIndex(rows, columns, alwaysSearchFields) {
    const dataColumns = columns
        .filter(column => column.id && !['checkbox', 'radio', 'switch', 'button', 'icon'].includes(column.type))
        .map(column => ({
            column,
            listBadges: [column.badge, ...(Array.isArray(column.badges) ? column.badges : [])]
                .filter(badge => badge?.each === true && !badge.hideLabel)
                .map(({visibleWhen, ...badge}) => ({visibleWhen, badge})),
        }));
    const entries = new Map();
    for (const row of rows) {
        const cells = dataColumns.map(({column, listBadges}) => {
            const value = resolveKey(row, column.id);
            const text = column.numericFormat && value != null && value !== ''
                ? formatTableNumber(value, column.numericFormat)
                : resolveTableCellText({row, column, value, timeZone: column.boundTimeZone});
            const labels = listBadges.length ? listBadges.flatMap(({visibleWhen, badge}) => {
                const text = resolveTableCellBadges(row, badge).map(({label}) => label).join(' ').toLocaleUpperCase();
                return text ? [{text, visibleWhen}] : [];
            }) : noSearchFields;
            return {column, text: String(text ?? '').toLocaleUpperCase(), labels};
        });
        const extra = alwaysSearchFields.map(field => String(resolveKey(row, field) ?? '').toLocaleUpperCase());
        entries.set(row, {cells, extra});
    }
    return entries;
}

export function searchVisibleColumns(rows, index, query, context) {
    const terms = String(query ?? '').trim().toLocaleUpperCase().split(/\s+/).filter(Boolean);
    if (!terms.length || !index) return rows;
    const matches = text => {
        let start = 0;
        for (const term of terms) {
            const match = text.indexOf(term, start);
            if (match < 0) return false;
            start = match + term.length;
        }
        return true;
    };
    return rows.filter(row => {
        const entry = index.get(row);
        if (!entry) return false;
        if (entry.extra.some(matches)) return true;
        return entry.cells.some(({column, text, labels}) => {
            trackVisibleWhen(column.visibleWhen, context);
            trackVisibleWhen(column.hiddenWhen, context);
            if (column.visibleWhen && !evaluatePlainVisibleWhen(column.visibleWhen, context, row)) return false;
            if (column.hiddenWhen && evaluatePlainVisibleWhen(column.hiddenWhen, context, row)) return false;
            if (matches(text)) return true;
            if (!labels.length) return false;
            const visibleLabels = labels.filter(({visibleWhen}) => {
                trackVisibleWhen(visibleWhen, context);
                return !visibleWhen || evaluatePlainVisibleWhen(visibleWhen, context);
            });
            return visibleLabels.length > 0 && matches([text, ...visibleLabels.map(label => label.text)].join(' '));
        });
    });
}
