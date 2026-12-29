// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';
import fixture from '../../testdata/table-source-binding/operations.json';
import links from '../../testdata/table-source-binding/dialog-links.json';
import '../packs/blueprint/index.jsx';

async function mount(roles, run) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const windowId = 'table-operations-' + roles.join('-');
    const metadata = structuredClone(fixture);
    const rows = [1, 2, 3].map(id => ({id, name: 'Book ' + id}));
    metadata.authorizationSnapshot = {principal: {roles}};
    Object.assign(metadata.dataSource.books, {service: {uri: 'mcp://fixture/books'}, selectors: {data: 'data'}});
    const transport = vi.fn(async () => ({data: rows}));
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const settle = fn => act(async () => { fn(); await new Promise(resolve => setTimeout(resolve, 15)); });
    const click = el => settle(() => el.click());
    const button = label => [...host.querySelectorAll('button')].find(el => el.textContent.trim() === label);
    const item = label => [...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim() === label);
    try {
        await settle(() => root.render(
            <SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
                             services={{dataConnectorTransport: transport}}>
                <WindowContent window={{windowId, windowKey: metadata.windowKey}} selectedMetadata={metadata}/>
            </SettingProvider>
        ));
        const context = getWindowContext(windowId).Context('books');
        const source = context.handlers.dataSource;
        await settle(() => {
            context.signals.windowForm.value = {branchId: 9};
            source.setCollection(rows);
        });
        await run({context, source, transport, rows, settle, click, host, button, item});
    } finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
        host.remove();
        removeSignalsForKey(windowId);
    }
}

it('resets page three and sends a single scoped read on a quick search', () =>
    mount(['librarian'], async ({source, transport, settle, host, click}) => {
        await settle(() => source.setPage(3));
        transport.mockClear();
        await click(host.querySelector('.forge-quick-search button'));
        const input = host.querySelector('input[type=search]');
        await settle(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '  dune  ');
            input.dispatchEvent(new Event('input', {bubbles: true}));
        });
        await settle(() => input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})));
        expect(transport).toHaveBeenCalledTimes(1);
        const {options} = transport.mock.calls[0][0];
        expect(options.inputParameters).toEqual({branch: 9, query: 'dune', offset: 0, limit: 25});
        expect(options.cache.bypassCache).toBe(true);
    }));

it.each([true, false])('honors menu visibility and selection for librarian=%s', librarian =>
    mount(librarian ? ['librarian'] : [], async ({context, source, rows, settle, click, button, item, transport}) => {
        await click(button('Inspect'));
        expect(context.signals.windowForm.peek().inspected).toBe(true);
        await click(button('Tools'));
        await vi.waitFor(() => expect(document.querySelector('[role=menuitem][aria-label="Browse"]')).toBeTruthy());
        if (!librarian) {
            expect(item('Mark books')).toBeUndefined();
            return;
        }
        for (const count of [0, 3, 2]) {
            await settle(() => source.setSelected({selection: rows.slice(0, count)}));
            expect(item('Mark books').getAttribute('aria-disabled') === 'true').toBe(count !== 2);
        }
        await click(item('Mark books'));
        expect(context.signals.windowForm.peek().marked).toEqual([1, 2]);
        expect(transport).not.toHaveBeenCalled();
    }));

it.each([true, false])('checks a nested search against the current lock=%s', locked =>
    mount([], async ({context, settle, click, button, item, transport}) => {
        await settle(() => { context.signals.windowForm.value = {branchId: 7, phrase: 'owl', locked}; });
        await click(button('Tools'));
        const branch = () => document.querySelector('[role=menuitem][aria-label="Browse"]');
        await vi.waitFor(() => expect(branch()).toBeTruthy());
        await settle(() => branch().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})));
        await vi.waitFor(() => expect(item('Search again')).toBeTruthy());
        const action = item('Search again');
        expect(action.getAttribute('aria-disabled') === 'true').toBe(locked);
        await click(action);
        expect(transport).toHaveBeenCalledTimes(locked ? 0 : 1);
        if (!locked) expect(transport.mock.calls[0][0].options.inputParameters)
            .toEqual({branch: 7, query: 'owl', offset: 0, limit: 25});
    }));

it.each([
    ['visitor', [], 7, []],
    ['wrong branch', ['librarian'], 8, ['membership']],
    ['member', ['librarian'], 7, ['membership', 'books']],
])('gates a table dialog link and reads only the clicked book for a %s', async (name, roles, branch, initial) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const windowId = 'shelf-' + name;
    const metadata = structuredClone(links);
    metadata.authorizationSnapshot = {principal: {roles}, account: {id: 7}};
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const requests = [];
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    const transport = async ({dataSourceRef, options}) => {
        requests.push({ref: dataSourceRef, inputs: options.inputParameters, cache: options.cache});
        if (dataSourceRef === 'membership') return {rows: [{id: branch}]};
        if (dataSourceRef === 'books') return {rows: [{id: 18, title: 'Sea'}, {id: 19, title: 'Tides'}]};
        if (dataSourceRef === 'detail') return pending;
        throw new Error('Unexpected transport');
    };
    const button = title => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === title);
    const dialog = () => document.querySelector('[role=dialog]');
    try {
        await act(async () => root.render(
            <SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}
                             services={{dataConnectorTransport: transport}}>
                <WindowContent window={{windowId, windowKey: metadata.windowKey}} selectedMetadata={metadata}/>
            </SettingProvider>
        ));
        if (initial.length) await vi.waitFor(() => expect(requests).toHaveLength(initial.length));
        expect(requests.map(r => r.ref)).toEqual(initial);
        if (initial.length) expect(requests[0].inputs).toEqual({branch: 7});
        if (!initial.includes('books')) {
            expect(button('Tides')).toBeUndefined();
            expect(dialog()).toBeNull();
            return;
        }
        await vi.waitFor(() => expect(button('Tides')).toBeTruthy());
        await act(async () => button('Tides').click());
        await vi.waitFor(() => expect(dialog()?.textContent).toContain('Loading'));
        expect(requests.slice(initial.length)).toEqual([{ref: 'detail', inputs: {book: 19}, cache: {bypassCache: true}}]);
        await act(async () => resolve({rows: [{id: 19, title: 'High tide'}]}));
        await vi.waitFor(() => expect(dialog()?.textContent).toContain('High tide'));
        await act(async () => button('Close').click());
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(requests).toHaveLength(3);
    } finally {
        await act(async () => root.unmount());
        removeSignalsForKey(windowId);
        vi.unstubAllGlobals();
        host.remove();
    }
});
