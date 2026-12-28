// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';
import fixture from '../../testdata/table-source-binding/user-actions.json';
import '../packs/blueprint/index.jsx';

it('runs the shared UUID and clipboard actions with a direct button and a dependent read', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const windowId = 'notes-user-actions';
    const metadata = structuredClone(fixture);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
    let complete;
    const pending = new Promise(resolve => { complete = resolve; });
    try {
        await act(async () => root.render(
            <SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}>
                <WindowContent window={{windowId, windowKey: metadata.windowKey}} selectedMetadata={metadata}/>
            </SettingProvider>
        ));
        const caller = getWindowContext(windowId).Context('notes');
        const reader = caller.Context('details');
        const get = vi.spyOn(reader.connector, 'get').mockReturnValue(pending);
        await act(async () => {caller.signals.windowForm.value = {key: 7, label: 'Short'};});
        const ids = caller.lookupHandler('Notes.generate')();
        expect(new Set(ids).size).toBe(2);
        for (const id of ids) expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
        expect(writeText).not.toHaveBeenCalled();
        const click = label => act(async () => {
            const button = [...host.querySelectorAll('button')].find(el => el.textContent.includes(label));
            expect(button).toBeTruthy();
            button.click();
        });
        await click('Copy label');
        expect(writeText.mock.calls).toEqual([['Short']]);
        expect(get).not.toHaveBeenCalled();
        await click('Copy detail');
        expect(get).toHaveBeenCalledTimes(1);
        expect(get.mock.calls[0][0].inputParameters).toEqual({key: 7});
        expect(writeText).toHaveBeenCalledTimes(1);
        await act(async () => {complete({rows: [{label: 'Longer'}]});});
        expect(writeText.mock.calls).toEqual([['Short'], ['Longer']]);
    } finally {
        await act(async () => root.unmount());
        if (prior) Object.defineProperty(navigator, 'clipboard', prior);
        else delete navigator.clipboard;
        vi.unstubAllGlobals();
        host.remove();
        removeSignalsForKey(windowId);
    }
});
