import React, {act} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRoot} from 'react-dom/client';
import TextLookup from './TextLookup.jsx';

const item = {
    id: 'companyName', type: 'lookup', variant: 'searchable-dropdown', label: 'Company', scope: 'form', dataField: 'companyName',
    optionValueField: 'id', optionLabelField: 'title',
    lookup: {dataSource: 'companies', queryInput: 'Name', resolveInput: 'Id',
        outputs: [{location: 'id', name: 'companyId'}, {location: 'title', name: 'companyName'}]},
};

let testRoot;
let host;
afterEach(async () => {
    if (testRoot) await act(async () => testRoot.unmount());
    host?.remove();
    vi.unstubAllGlobals();
});

async function field(props = {}, form = {unrelated: true}) {
    const setEditedFormData = vi.fn();
    const adapter = {set: vi.fn()};
    const context = {handlers: {dataSource: {getFormData: () => form, setEditedFormData}}};
    host = document.body.appendChild(document.createElement('div'));
    testRoot = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    await act(async () => testRoot.render(<TextLookup id={item.id} item={item} value="" adapter={adapter} context={context} {...props}/>));
    return {input: host.querySelector('input[role=combobox][aria-label=Company]'), setEditedFormData, adapter};
}

async function type(input, value) {
    await act(async () => {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', {bubbles: true}));
    });
}

function option(label) {
    return [...document.querySelectorAll('[role=option]')].find(node => node.textContent === label);
}

describe('searchable dropdown lookup', () => {
    it('queries by the declared name parameter and commits only a selected row with its ID', async () => {
        const fetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({rows: [{id: 42, title: 'North Studio'}]})});
        vi.stubGlobal('fetch', fetch);
        const {input, setEditedFormData, adapter} = await field();
        expect(host.querySelector('button[aria-label="Open lookup"]')).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
        await type(input, 'north');
        await vi.waitFor(() => expect(option('North Studio')).toBeTruthy());
        expect(document.getElementById(input.getAttribute('aria-controls'))?.getAttribute('role')).toBe('listbox');
        expect(JSON.parse(fetch.mock.calls[0][1].body).inputs).toEqual({Name: 'north'});
        expect(adapter.set).not.toHaveBeenCalled();
        expect(setEditedFormData).not.toHaveBeenCalled();
        await act(async () => option('North Studio').querySelector('.bp6-menu-item').click());
        expect(setEditedFormData).toHaveBeenCalledWith({values: {unrelated: true, companyId: 42, companyName: 'North Studio'}});
    });

    it('marks only the option with the committed ID when names match', async () => {
        const rows = [{id: 41, title: 'North Studio'}, {id: 42, title: 'North Studio'}];
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok: true, json: async () => ({rows})}));
        const {input} = await field({value: 'North Studio'}, {companyId: 42, companyName: 'North Studio'});
        expect(input.value).toBe('North Studio');
        await type(input, 'north');
        const matches = () => [...document.querySelectorAll('[role=option]')].filter(node => node.textContent === 'North Studio');
        await vi.waitFor(() => expect(matches()).toHaveLength(2));
        expect(matches().map(node => node.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    });

    it('opens only for a nonblank draft and closes on clearing or leaving the input', async () => {
        const fetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({rows: [{id: 42, title: 'North Studio'}]})});
        vi.stubGlobal('fetch', fetch);
        const {input} = await field();
        const isExpanded = () => input.getAttribute('aria-expanded') === 'true';
        await act(async () => input.focus());
        expect(isExpanded()).toBe(false);
        await type(input, '   ');
        expect(isExpanded()).toBe(false);
        expect(fetch).not.toHaveBeenCalled();
        await type(input, 'north');
        await vi.waitFor(() => expect(option('North Studio')).toBeTruthy());
        expect(isExpanded()).toBe(true);
        await type(input, '');
        expect(isExpanded()).toBe(false);
        await type(input, 'north');
        await vi.waitFor(() => expect(option('North Studio')).toBeTruthy());
        await act(async () => input.blur());
        expect(isExpanded()).toBe(false);
        expect(input.value).toBe('');
    });

    it('ignores a previous response after the query changes', async () => {
        let answerOld;
        const fetch = vi.fn()
            .mockImplementationOnce(() => new Promise(resolve => {answerOld = resolve;}))
            .mockResolvedValueOnce({ok: true, json: async () => ({rows: []})});
        vi.stubGlobal('fetch', fetch);
        const {input, setEditedFormData} = await field();
        await type(input, 'north');
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        await type(input, 'south');
        await vi.waitFor(() => expect(option('No matching options')).toBeTruthy());
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        await act(async () => answerOld({ok: true, json: async () => ({rows: [{id: 42, title: 'North Studio'}]})}));
        expect(option('North Studio')).toBeUndefined();
        expect(setEditedFormData).not.toHaveBeenCalled();
    });
});
