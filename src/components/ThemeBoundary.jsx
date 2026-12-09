import {revealScrollbar} from './scrollbarActivity.js';
import React, {createContext, useContext, useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {Classes, FocusStyleManager, PortalProvider} from '@blueprintjs/core';
import {resolveComponentSystem, usesSharedDesignSystem} from '../utils/componentSystem.js';
export {usesSharedDesignSystem} from '../utils/componentSystem.js';

const ThemeContext = createContext(null);
export const useForgeTheme = () => useContext(ThemeContext);
const useClientLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

// The host owns selection and asset loading. Forge owns DOM/portal propagation.
export function ForgeThemeProvider({themeId, mode, componentSystem, scopeClassName, portalContainer, fonts, children}) {
    const inherited = useContext(ThemeContext);
    const inheritedSystem = themeId === '' ? undefined : inherited?.componentSystem;
    themeId=themeId??inherited?.themeId??'';
    componentSystem=resolveComponentSystem(themeId, componentSystem ?? inheritedSystem);
    mode=mode??inherited?.mode??'light';
    scopeClassName=scopeClassName??inherited?.scopeClassName??'agently-workspace';
    // Nested window providers keep the host's portal ownership unless explicitly overridden.
    const resolvedPortalContainer = portalContainer ?? inherited?.portalContainer;
    const resolvedFonts = fonts ?? inherited?.fonts;
    const value = useMemo(() => ({themeId, componentSystem, mode: mode === 'dark' ? 'dark' : 'light', scopeClassName, portalContainer: resolvedPortalContainer, fonts: resolvedFonts}), [themeId, componentSystem, mode, scopeClassName, resolvedPortalContainer, resolvedFonts]);
    useEffect(() => {
        if (inherited || !usesSharedDesignSystem(value)) return;
        const wasActive = FocusStyleManager.isActive();
        if (!wasActive) FocusStyleManager.onlyShowFocusOnTabs();
        document.addEventListener('scroll', revealScrollbar, {capture: true, passive: true});
        return () => {
            document.removeEventListener('scroll', revealScrollbar, true);
            document.getAnimations?.().filter(animation => animation.id === 'forge-scrollbar-activity').forEach(animation => animation.cancel());
            if (!wasActive) FocusStyleManager.alwaysShowFocus();
        };
    }, [componentSystem, !!inherited]);
    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function themeBoundaryProps(theme, windowKey, resource, presentation) {
    if (!theme) return {};
    return {
        className: [theme.scopeClassName, theme.themeId && theme.mode === 'dark' ? Classes.DARK : ''].filter(Boolean).join(' '),
        'data-forge-window-key': String(windowKey || '').split('?')[0],
        'data-forge-theme': theme.themeId || undefined,
        'data-forge-component-system': resolveComponentSystem(theme.themeId, theme.componentSystem),
        'data-forge-presentation': presentation === 'document' ? presentation : undefined,
        'data-forge-color-mode': theme.themeId ? theme.mode : undefined,
        'data-forge-resource-provider': resource?.providerIdentity || undefined,
        'data-forge-resource-namespace': /^window:\/\/([^/]+)\//.exec(resource?.uri || '')?.[1],
    };
}

export function ForgeThemeBoundary({windowKey, resource, presentation, portalContainer, children}) {
    const theme = useContext(ThemeContext);
    const [portal, setPortal] = useState(null);
    const props = themeBoundaryProps(theme, windowKey, resource, presentation);
    const parent = portalContainer ?? theme?.portalContainer ?? (typeof document === 'undefined' ? null : document.body);
    useClientLayoutEffect(() => {
        if (!theme || typeof document === 'undefined') return;
        if (!parent || parent.ownerDocument !== document) throw new Error('Theme portal mounts must belong to the current document');
        const element = document.createElement('div');
        element.dataset.forgeThemePortal = '';
        parent.appendChild(element);
        setPortal(element);
        return () => { element.remove(); setPortal(null); };
    }, [!!theme]);
    useClientLayoutEffect(() => {
        if (!portal || !parent) return;
        if (parent.ownerDocument !== document) throw new Error('Theme portal mounts must belong to the current document');
        // Move the owned scope node rather than replacing it, preserving portal state.
        if (portal.parentElement !== parent) parent.appendChild(portal);
    }, [portal, parent]);
    useClientLayoutEffect(() => {
        if (!portal) return;
        portal.className = props.className || '';
        for (const name of ['data-forge-presentation', 'data-forge-window-key', 'data-forge-theme', 'data-forge-component-system', 'data-forge-color-mode', 'data-forge-resource-provider', 'data-forge-resource-namespace']) {
            if (props[name] === undefined) portal.removeAttribute(name);
            else portal.setAttribute(name, props[name]);
        }
    }, [portal, props.className, props['data-forge-presentation'], props['data-forge-window-key'], props['data-forge-theme'], props['data-forge-component-system'], props['data-forge-color-mode'], props['data-forge-resource-provider'], props['data-forge-resource-namespace']]);
    if (!theme) return children;
    return <PortalProvider portalContainer={portal || undefined}>
        <div {...props} style={{display: 'flex', flexDirection: 'column', flex: '1 1 auto', minWidth: 0, minHeight: 0, height: '100%'}}>
            {children}
        </div>
    </PortalProvider>;
}
