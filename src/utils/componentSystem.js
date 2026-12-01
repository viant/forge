// One compatibility boundary for packages predating the shared foundation token.
// A declared system applies to every brand; theme IDs only select appearance.
export function resolveComponentSystem(themeId, componentSystem) {
    if (!themeId) return 'legacy';
    return componentSystem || (themeId === 'design-system-2' ? 'shared' : 'legacy');
}

export function usesSharedDesignSystem(theme) {
    return resolveComponentSystem(theme?.themeId, theme?.componentSystem) === 'shared';
}
