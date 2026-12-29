// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {activeWindows, removeWindow, removeSignalsForKey} from '../core/store/signals.js';
import {useWindowHandlers} from '../hooks/window.js';
import target from '../../testdata/table-source-binding/window-result.json';
import '../packs/blueprint/index.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ||= class {observe() {} unobserve() {} disconnect() {}};
HTMLElement.prototype.scrollIntoView ||= function () {};

it('returns once through the mounted parent action and drops stale launches without a read', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const windowId = 'named-parent', previous = activeWindows.peek();
    const parent = {windowId, windowKey:'library', inTab:true, parameters:{OwnerId:7}};
    const transport = vi.fn(async () => ({rows:[]}));
    const metadata = {
        windowKey:'library', namespace:'Library', authorizationSnapshot:{principal:{subject:'member'}},
        dataSource:{books:{id:'books',service:{uri:'mcp://sample/books'},autoFetch:false}},
        view:{content:{id:'library',dataSourceRef:'books',fetchData:false,items:[
            {id:'chapter',type:'button',label:'Open chapter',on:[{event:'onClick',handler:'Library.open'}]}
        ]}},
        actions:{code:`({
            open: ({context}) => context.handlers.window.openTarget({context, target:${JSON.stringify(target)}}),
            returned: ({context, result}) => {
                const form = context.signals.windowForm;
                form.value = {...form.peek(), last:result};
                return context.handlers.dataSource.fetchCollection({cache:{bypassCache:true}});
            }
        })`}
    };
    try {
        activeWindows.value = [parent];
        await act(async () => root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}}
            services={{dataConnectorTransport:transport}}>
            <WindowContent window={parent} selectedMetadata={metadata}/>
        </SettingProvider>));
        const ctx = getWindowContext(windowId).Context('books');
        const open = async () => {
            await act(async () => [...host.querySelectorAll('button')].find(item => item.textContent.includes('Open chapter')).click());
            const child = activeWindows.peek().find(entry => entry.windowKey === 'chapter');
            expect(child?.parameters.OwnerId).toBe(7);
            return child.windowId;
        };
        expect(transport).not.toHaveBeenCalled();
        const child = await open();
        await act(async () => useWindowHandlers(child).commit({payload:{id:4}}));
        await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
        expect(ctx.signals.windowForm.peek().last).toEqual({status:'committed',payload:{id:4}});
        const canceled = await open();
        await act(async () => removeWindow(canceled));
        await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
        expect(ctx.signals.windowForm.peek().last).toEqual({status:'canceled',canceled:true,reason:'window_closed'});
        const stale = await open();
        await act(async () => {
            const current = ctx.signals.windowForm.peek();
            ctx.signals.windowForm.value = {...current, OwnerId:8};
            ctx.signals.windowForm.value = current;
            useWindowHandlers(stale).commit({payload:{id:9}});
        });
        expect(transport).toHaveBeenCalledTimes(2);
        expect(ctx.signals.windowForm.peek().last.canceled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        activeWindows.value = previous;
        removeSignalsForKey(windowId);
        host.remove();
    }
});
