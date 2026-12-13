import {resolveSelector} from '../../../utils/selector.js';
import {evaluatePlainVisibleWhen} from '../../visibleWhen.js';

const statusTones = new Map([
    ['ahead', 'success'], ['on track', 'success'], ['healthy', 'success'], ['active', 'success'],
    ['behind', 'danger'], ['underpacing', 'danger'], ['critical', 'danger'], ['inactive', 'danger'],
    ['overpacing', 'warning'], ['warning', 'warning'], ['watch', 'warning'],
]);

export function tableStatusTone(value) {
    return statusTones.get(String(value ?? '').trim().toLowerCase().replace(/_/g, ' '));
}

export function isTableStatusColumn(column) {
    if (column?.statusPresentation === 'text') return false;
    return column?.statusPresentation === 'chip' ||
        column?.type === 'status' || column?.kind === 'status' ||
        [column?.label, column?.name, column?.key, column?.id].some(value =>
            String(value ?? '').trim().toLowerCase() === 'status');
}

export function tableStatusChipText(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    return /^(?:[-–—])?$/.test(text) ? '' : text.replace(/_/g, ' ');
}

export function resolveTableCellBadge(row = {}, badge = null, context = null) {
    if (!badge || typeof badge !== 'object') return null;
    if (badge.visibleWhen && !evaluatePlainVisibleWhen(badge.visibleWhen, context)) return null;
    const actual = badge.field ? resolveSelector(row, badge.field) : undefined;
    return badgePresentation(badge, actual);
}

export function resolveTableCellBadges(row, badge, context) {
    if (badge?.each !== true) {
        const resolved = resolveTableCellBadge(row, badge, context);
        return resolved ? [resolved] : [];
    }
    if (badge.visibleWhen && !evaluatePlainVisibleWhen(badge.visibleWhen, context || {})) return [];
    const values = badge.field ? resolveSelector(row, badge.field) : null;
    if (!Array.isArray(values)) return [];
    return values.flatMap(value => {
        if (typeof value !== 'string' || !value.trim()) return [];
        const resolved = badgePresentation(badge, value, value);
        return resolved ? [resolved] : [];
    });
}

function badgePresentation(badge, actual, fallbackLabel = '') {
    const mapKey = String(actual);
    const hasMappedLabel = !!badge.valueMap && Object.prototype.hasOwnProperty.call(badge.valueMap, mapKey);
    if (badge.equals !== undefined && actual !== badge.equals) return null;
    if (badge.equals === undefined && badge.field && !actual && !hasMappedLabel) return null;
    const mappedLabel = badge.valueMap && Object.prototype.hasOwnProperty.call(badge.valueMap, mapKey)
        ? badge.valueMap[mapKey]
        : undefined;
    const mappedTone = badge.toneMap && Object.prototype.hasOwnProperty.call(badge.toneMap, mapKey)
        ? badge.toneMap[mapKey]
        : undefined;
    const label = String(mappedLabel ?? badge.label ?? fallbackLabel).trim();
    const icon = String(badge.icon || '').trim();
    const appearance = badge.appearance === 'status' ? 'status' : undefined;
    if (!label && (!icon || appearance === 'status')) return null;
    return {
        label,
        icon,
        ...(appearance ? {appearance} : {}),
        tone: String(mappedTone || badge.tone || 'neutral').trim().toLowerCase(),
        className: String(badge.className || '').trim(),
        tooltip: String(badge.tooltip || (badge.hideLabel && appearance !== 'status' ? actual : label) || label).trim(),
        replaceValue: badge.replaceValue === true,
        hideLabel: appearance === 'status' ? false : badge.hideLabel === true,
    };
}
