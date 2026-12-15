import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from '../../components/WindowContent.jsx';
import {SettingProvider} from '../../core/context/Setting.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {removeSignalsForKey} from '../../core/store/signals.js';
import TextLookup from './TextLookup.jsx';
import './index.jsx';

// Synthetic local editor and child picker. No network or application fixtures.
it('commits two checked rows once through the mounted lookup and leaves scalar outputs untouched', async () => {
    const windowId = 'lookup-multiple-test';
    const rows = [{id: 1, name: 'First'}, {id: 2, name: 'Second'}];
    const metadata = {
        windowKey: 'sheet', namespace: 'Sheet',
        actions: {code: `(() => ({
          accept: ({context, records}) => {
            const state = context.signals.windowForm;
            state.value = {count: (state.peek().count || 0) + 1, ids: records.map(r => r.id)};
          }
        }))()`},
        dataSource: Object.fromEntries(['editor', 'choices'].map(ref => [ref, {
            autoFetch: false, selectors: {data: 'rows'}, uniqueKey: [{field: 'id'}],
            service: {endpoint: 'test', uri: '/' + ref, method: 'POST'},
        }])),
        view: {content: {id: 'parent', dataSourceRef: 'editor', fetchData: false, items: [{
            id: 'choose', type: 'lookup', label: 'Choose rows', scope: 'noop',
            lookup: {dialogId: 'picker', multiple: true, outputs: [{location: 'id', name: 'scalar'}]},
            on: [{event: 'onLookup', handler: 'Sheet.accept'}],
        }]}},
        dialogs: [{id: 'picker', title: 'Choose', dataSourceRef: 'choices', fetchOnOpen: true,
            content: {id: 'choicesTable', dataSourceRef: 'choices', fetchData: false, table: {
                columns: [{id: '__select__', type: 'checkbox', multiSelect: true}, {id: 'name', name: 'Name'}],
            }}}],
    };
    const calls = [];
    const transport = async ({dataSourceRef}) => { calls.push(dataSourceRef); return {rows}; };
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const until = check => vi.waitFor(async () => {
        await act(async () => {});
        expect(check()).toBeTruthy();
    }, {timeout: 3000});
    const open = () => host.querySelector('button[aria-label="Open lookup"]');
    const checkboxes = () => [...document.querySelectorAll('[role=dialog] tbody input[type=checkbox]')];
    const select = () => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Select');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    try {
        await act(async () => root.render(
            <SettingProvider endpoints={{}} services={{dataConnectorTransport: transport}}
                connectorConfig={{window:{service:{uri:'/fixture'}}}}>
                <WindowContent window={{windowId, windowKey: 'sheet'}} selectedMetadata={metadata}/>
            </SettingProvider>));
        await until(open);
        expect(calls).toEqual([]);
        await act(async () => open().click());
        await until(() => checkboxes().length === 2);
        for (const input of checkboxes()) await act(async () => input.click());
        await until(() => select() && !select().disabled);
        await act(async () => select().click());
        const draft = getWindowContext(windowId).Context('editor');
        expect(draft.signals.windowForm.peek()).toMatchObject({count: 1, ids: [1, 2]});
        expect(draft.signals.form.peek()).not.toHaveProperty('scalar');
        expect(calls).toEqual(['choices']);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
        vi.unstubAllGlobals();
    }
});

it.each(['unmount', 'callback', 'field', 'inputs'])(
    'admits one host picker and drops stale rows on %s replacement', async change => {
    const item = {id: 'review', type: 'lookup', scope: 'noop', variant: 'searchable-dropdown', lookup: {dialogId: 'choices', multiple: true},
        on: [{event: 'onLookup', handler: 'Sheet.accept'}]};
    const callback = vi.fn();
    let finish;
    const open = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const context = {lookupHandler: () => callback, handlers: {lookup: {open}}};
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    try {
        await act(async () => root.render(<TextLookup item={item} context={context} />));
        const browse = host.querySelector('button[aria-label="Open lookup"]');
        expect(host.querySelector('input').readOnly).toBe(true);
        await act(async () => { browse.click(); browse.click(); });
        expect(open).toHaveBeenCalledTimes(1);
        const replacement = {
            callback: {on: [{event: 'onLookup', handler: 'Sheet.after'}]},
            field: {dataField: 'other'},
            inputs: {lookup: {...item.lookup, inputs: [{name: 'query'}]}},
        }[change];
        await act(async () => root.render(replacement ? <TextLookup item={{...item, ...replacement}} context={context} /> : null));
        expect(open.mock.calls[0][0].signal.aborted).toBe(true);
        await act(async () => finish({selection: [{id: 7}, {id: 8}]}));
        expect(callback).not.toHaveBeenCalled();
    } finally {
        await act(async () => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});
