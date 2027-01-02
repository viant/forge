import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createTableViewActionAdapter} from '../../core/preferences/tableViewActions.js';
import {createTableViewSession} from '../../core/preferences/tableViews.js';
import {refreshWorkspace} from '../../core/ui/workspaceRefresh.js';

export function useTableViews({adapter: hostAdapter, context, config, active}) {
    const actions = config?.actions;
    const adapter = useMemo(() => actions == null ? hostAdapter : createTableViewActionAdapter(context, actions),
        [hostAdapter, context, actions != null, actions?.list, actions?.save, actions?.remove]);
    const [state, setState] = useState({views: [], loading: false, error: null});
    const session = useRef(null);
    const refreshing = useRef(false);
    const key = config?.key;
    useEffect(() => {
        setState({views: [], loading: false, error: null, adapter, key});
        if (!active || !config) return;
        if (typeof adapter?.list !== 'function' || !key) {
            setState({views: [], loading: false, error: new Error('Configured saved view provider is unavailable'), adapter, key});
            return;
        }
        const current = createTableViewSession(adapter, key, next => setState({...next, adapter, key}));
        session.current = current;
        current.load();
        return () => {current.dispose(); if (session.current === current) session.current = null;};
    }, [adapter, key, !!config, active]);
    const currentState = state.adapter === adapter && state.key === key ? state : null;
    const reload = useCallback(async () => {
        const current = session.current;
        if (!current || refreshing.current) return;
        if (!actions || currentState?.error?.reason !== 'window_owner_changed') return current.load();
        refreshing.current = true;
        setState(previous => ({...previous, loading: true}));
        try {
            // Publishing the admitted metadata replaces the authored adapter.
            // Its effect loads the view list once with the new window context.
            await refreshWorkspace({windowId: context.identity.windowId, reloadMetadata: true});
        } catch (error) {
            if (session.current === current) {
                setState(previous => ({...previous, views: [], loading: false, error}));
            }
        } finally {
            refreshing.current = false;
        }
    }, [actions, context, currentState?.error]);
    return {
        ...(currentState || {views: [], loading: !!active, error: null}),
        canSave: typeof adapter?.list === 'function' && typeof adapter?.save === 'function' && !!key,
        canRemove: typeof adapter?.list === 'function' && typeof adapter?.remove === 'function' && !!key,
        save: useCallback(value => session.current?.save(value), []),
        remove: useCallback(id => session.current?.remove(id), []),
        reload,
    };
}
