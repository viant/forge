// Container renderers are installed by the host. Authored kinds do not load
// modules, resolve network targets, or manufacture host capabilities.
const renderers = new Map();
export function registerContainerRenderer(kind, renderer, {nativeBoundaries = false} = {}) {
    if (typeof kind !== 'string' || !kind.trim() || typeof renderer !== 'function') {
        throw new Error('Container renderer registration requires a kind and component');
    }
    const key = kind.trim();
    const current = renderers.get(key);
    if (current && (current.renderer !== renderer || current.nativeBoundaries !== nativeBoundaries)) {
        throw new Error(`Container renderer already installed: ${key}`);
    }
    if (!current) renderers.set(key, Object.freeze({renderer, nativeBoundaries}));
}
export function getContainerRenderer(kind) {
    return getContainerRendererRegistration(kind)?.renderer || null;
}

export function getContainerRendererRegistration(kind) {
    return renderers.get(String(kind || '').trim()) || null;
}
