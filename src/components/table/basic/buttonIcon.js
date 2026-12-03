export function resolveButtonIcon(column = {}, value, fallback = undefined) {
    if (column?.iconFromValue === true && value != null && String(value).trim() !== '') {
        return String(value);
    }
    return fallback;
}

export function resolveButtonPressed(column = {}, value) {
    if (column?.pressedWhenValue === undefined) return undefined;
    return String(value ?? '') === String(column.pressedWhenValue ?? '');
}
// Header glyphs and row actions share the column's alignment. Unnamed icon
// columns default to centered; an explicit producer alignment remains native.
export function iconColumnAlignment(column = {}) {
    return !column.multiSelect && !(column.displayName || column.name) && column.icon
        ? column.align || 'center' : undefined;
}
