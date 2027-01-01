// Remember names only. The consumer resolves dates in its own clock and
// timezone and checks the name against its currently available choices.
export function createDatePresetSession(host, storage = () => globalThis.sessionStorage) {
    const slot = 'forge.datePresets.v1:' + host;
    let owner = '', current;
    const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 128;

    function load() {
        if (!owner) return new Map();
        try {
            const saved = JSON.parse(storage().getItem(slot));
            if (saved?.owner === owner && Array.isArray(saved.entries)) {
                return new Map(saved.entries.filter(pair => Array.isArray(pair)
                    && valid(pair[0]) && valid(pair[1]) && pair[1] !== 'custom'));
            }
        } catch { /* Browser storage may be unavailable. */ }
        return new Map();
    }
    function remove() {
        try { storage().removeItem(slot); } catch { /* storage disabled */ }
    }
    function write(key, name) {
        if (!owner || !valid(key)) return;
        const values = load();
        if (name === null || name === 'custom') values.delete(key);
        else if (valid(name)) values.set(key, name);
        else return;
        if (!values.size) return remove();
        try {
            storage().setItem(slot, JSON.stringify({owner, entries: [...values]}));
        } catch { remove(); }
    }
    return {
        configure(binding, scope) {
            // A fresh, opaque marker is issued for each authenticated login.
            // No principal-only fallback for sessions predating that contract.
            const next = valid(binding) && typeof scope === 'string' && scope
                ? JSON.stringify([binding, scope]) : '';
            if (!next) return this.clear();
            if (next === owner) return current;
            owner = next;
            if (!load().size) remove();
            // Invalidate callbacks from a previous login, even if a window
            // completes an asynchronous commit after an account switch.
            const handle = Object.freeze({
                read: key => current === handle && valid(key) ? load().get(key) : undefined,
                write: (key, name) => { if (current === handle) write(key, name); },
            });
            current = handle;
            return handle;
        },
        clear() {
            owner = '';
            current = undefined;
            remove();
        },
    };
}
