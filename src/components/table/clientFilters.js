import {resolveKey} from '../../utils/selector.js';

export function applyClientFilters(collection = [], filterSet = null, filter = {}) {
    const rows = Array.isArray(collection) ? collection : [];
    const templates = Array.isArray(filterSet?.template) ? filterSet.template : [];
    const active = templates.flatMap((template) => {
        const value = filter?.[template.id];
        if (value === undefined || value === null || String(value).trim() === '') return [];
        const field = template.field || template.dataField || template.id;
        const operator = String(template.operator || 'contains').toLowerCase();
        if (operator === 'in') {
            const values = Array.isArray(value) ? value : String(value).split(',');
            return [{field, operator, expected: new Set(values.map((member) => String(member).trim().toLowerCase()))}];
        }
        return [{field, operator, expected: String(value).trim().toLowerCase()}];
    });
    if (active.length === 0) return rows;
    return rows.filter((row) => active.every(({field, operator, expected}) => {
        const actual = resolveKey(row, field);
        if (operator === 'in') {
            const members = Array.isArray(actual) ? actual : [actual];
            return members.some((member) => expected.has(String(member ?? '').toLowerCase()));
        }
        const actualText = String(actual ?? '').toLowerCase();
        if (operator === 'equal' || operator === 'equals') return actualText === expected;
        return actualText.includes(expected);
    }));
}
