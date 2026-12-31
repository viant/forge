import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it} from 'vitest';
import {ForgeThemeBoundary, ForgeThemeProvider} from './ThemeBoundary.jsx';
import WindowContent from './WindowContent.jsx';
import ListPageDrawer from './table/ListPageDrawer.jsx';
import {requestLookupSelection} from '../utils/lookup.js';
import {invokeRegisteredControlAction} from '../core/ui/controlActions.js';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {removeSignalsForKey} from '../core/store/signals.js';
import '../packs/blueprint/index.jsx';

it('runs an awaited native lookup and its close guard inside the existing drawer', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const windowId = 'hosted-targeting-lookup';
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const requests = [];
    const row = {id: 41, name: 'Eligible value'};
    const metadata = {
        dataSource: {
            home: {id: 'home', autoFetch: false},
            choices: {id: 'choices', autoFetch: false, autoSelect: false, cardinality: 'collection',
                uniqueKey: [{field: 'id'}], selectors: {data: 'data'},
                backend: {kind: 'mcp_tool', method: 'fixture.choices'}},
        },
        view: {content: {id: 'home', dataSourceRef: 'home', fetchData: false}},
        dialogs: [{
            id: 'picker', title: 'Choose value', dataSourceRef: 'choices', fetchOnOpen: true,
            closeDisabledWhen: {source: 'form', field: 'busy', equals: true},
            properties: {quickFilters: [{field: 'Name', placeholder: 'Find a native option'}]},
            content: {id: 'options', fetchData: false, items: [{id: 'notice', type: 'label', value: 'Native options'}]},
        }],
    };
    let target, close, result;
    const flush = async task => act(async () => {
        task?.();
        for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    try {
        await flush(() => root.render(
            <SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/fixture'}}}}
                services={{dataConnectorTransport: async request => {
                    if (request.dataSourceRef === 'choices') requests.push({...request.options.inputParameters});
                    return {data: [row]};
                }}}>
                <WindowContent window={{windowId, windowKey: 'lookup-fixture'}} selectedMetadata={metadata}/>
                <ListPageDrawer title="Edit targeting" isOpen><div ref={node => { target = node; }}/></ListPageDrawer>
            </SettingProvider>,
        ));
        const drawer = document.querySelector('[role="dialog"]');
        const backdrop = document.querySelector('.bp6-overlay-backdrop');
        const context = getWindowContext(windowId);
        const options = {
            target,
            registerClose: (dismiss, blocked) => {
                close = {dismiss, blocked};
                return () => { close = null; };
            },
        };
        await flush(() => {
            result = context.handlers.window.openDialog({
                execution: {args: ['picker', {awaitResult: true}]}, parameters: {Direction: 'include'},
                inlineHost: options,
            });
        });
        expect(requests).toEqual([{Direction: 'include'}]);
        expect([...document.querySelectorAll('[role="dialog"]')]).toEqual([drawer]);
        expect(document.querySelector('.bp6-overlay-backdrop')).toBe(backdrop);
        expect(target.textContent).toContain('Native options');
        await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
        expect(document.activeElement).toBe(target.querySelector('input[placeholder="Find a native option"]'));

        const source = context.Context('choices').handlers.dataSource;
        await flush(() => source.setFormData({values: {busy: true}}));
        expect(close.blocked).toBe(true);
        await flush(() => expect(close.dismiss()).toBe(false));
        expect(target.textContent).toContain('Native options');
        await flush(() => {
            source.setFormData({values: {busy: false}});
            source.setSelected({selected: row, rowIndex: 0});
        });
        await flush(() => [...target.querySelectorAll('button')].find(button => button.textContent === 'Select').click());
        await expect(result).resolves.toEqual(row);
        expect(target.textContent).toBe('');
        expect(document.querySelector('[role="dialog"]')).toBe(drawer);
        expect(document.querySelector('.bp6-overlay-backdrop')).toBe(backdrop);
    } finally {
        await flush(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});

it.each(['none', 'single'])('honors %s selection when a dialog receives one row', async selectionMode => {
 const windowId = 'dialog-one-row-' + selectionMode;
 const host = document.body.appendChild(document.createElement('div'));
 const root = createRoot(host);
 const metadata = {
  namespace: 'fixture',
  dataSource: {draft: {id:'draft', cardinality:'collection', selectionMode, autoFetch:false, autoSelect:false, backend:{kind:'inline', rows:[]}}},
  view: {content:{id:'root', dataSourceRef:'draft', fetchData:false}},
  dialogs: [{id:'edit', title:'Edit draft', dataSourceRef:'draft', fetchOnOpen:false,
   content:{id:'fields', fetchData:false, items:[{id:'label', type:'label', value:'Choices'}]},
   actions:[{id:'cancel', label:'Cancel', close:true}]}],
 };
 const draft = {savedChoices:['child']};
 const row = {id:'parent', name:'Parent'};
 try {
  await act(async () => root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}}>
   <WindowContent window={{windowId, windowKey:'fixture'}} selectedMetadata={metadata}/>
  </SettingProvider>));
  const context = getWindowContext(windowId);
  const reader = context.Context('draft').handlers.dataSource;
  await act(async () => context.handlers.window.openDialog({execution:{args:['edit', {awaitResult:false}]}}));
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  await act(async () => {
   reader.setFormData({values:draft});
   reader.setCollection([row]);
  });
  expect(reader.peekSelection().selected).toEqual(selectionMode === 'none' ? null : row);
  expect(reader.peekFormData()).toEqual(selectionMode === 'none' ? draft : row);
 } finally {
  await act(async () => root.unmount());
  host.remove();
  removeSignalsForKey(windowId);
 }
});

it('honors the metadata close guard and invokes onClose for dialog chrome',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;HTMLElement.prototype.scrollIntoView ||= function(){};
 const windowId='dialog-close-contract',host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const metadata={namespace:'fixture',dataSource:{draft:{id:'draft',cardinality:'object',backend:{kind:'inline',rows:[]}}},actions:{code:'({closed:()=>{context.Context("draft").handlers.dataSource.setFormField({item:{dataField:"closed"},value:true});return true;}})'},actionAliases:['actions'],view:{content:{id:'root',dataSourceRef:'draft',fetchData:false,items:[{id:'notice',type:'label',value:'Record'}]}},dialogs:[{id:'edit',title:'Edit record',dataSourceRef:'draft',fetchOnOpen:false,closeDisabledWhen:{selector:'saving',equals:true},on:[{event:'onClose',handler:'actions.closed'}],content:{id:'form',items:[{id:'name',label:'Name',dataField:'name',type:'text'}]},actions:[{id:'cancel',label:'Cancel',close:true}]}]};
 const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
 try{
  await act(async()=>{root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport:async()=>({data:[]})}} connectorConfig={{window:{service:{uri:'/window'}}}}><WindowContent window={{windowId,windowKey:'edit'}} selectedMetadata={metadata}/></SettingProvider>);await flush();});
  const context=getWindowContext(windowId);expect(context).toBeTruthy();const draft=context.Context('draft').handlers.dataSource;
  await act(async()=>{draft.setFormData({values:{name:'Original',saving:true}});context.handlers.window.openDialog({execution:{args:['edit']}});await flush();});
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();expect(document.querySelector('button[aria-label="Close dialog"]')).toBeNull();
  await act(async()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await flush();});expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  await act(async()=>{draft.setFormField({item:{dataField:'saving'},value:false});await flush();});
  await act(async()=>{document.querySelector('button[aria-label="Close dialog"]').click();await flush();});
  expect(draft.getFormData().closed).toBe(true);
 }finally{await act(async()=>root.unmount());host.remove();removeSignalsForKey(windowId);}
});

it('binds fresh search filters before a nested dialog table can fetch on reopen', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'dialog-nested-fresh-filter', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host), requests = [];
    const metadata = {
        dataSource: {
            home: {id: 'home', backend: {kind: 'inline', rows: []}},
            choices: {id: 'choices', autoFetch: false, autoSelect: false,
                backend: {kind: 'mcp_tool', method: 'fixture.choices'},
                uniqueKey: [{field: 'id'}], selectors: {data: 'data'},
                filterSet: [{name: 'quick', default: true, template: [{id: 'Name', operator: 'equal'}]}]},
        },
        view: {content: {id: 'home', dataSourceRef: 'home', fetchData: false}},
        dialogs: [{id: 'picker', title: 'Select choice', dataSourceRef: 'choices',
            properties: {quickFilters: [{field: 'Name', placeholder: 'Search names'}]},
            content: {id: 'picker-content', dataSourceRef: 'choices', containers: [
                {id: 'picker-table', dataSourceRef: 'choices', fetchData: true,
                    table: {columns: [{id: 'name', name: 'Name'}]}},
            ]}, actions: [{id: 'close', label: 'Dismiss', close: true}]}],
    };
    const flush = async action => act(async () => {
        action?.();
        for (let i = 0; i < 30; i++) await Promise.resolve();
    });
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async request => {
            if (request.dataSourceRef === 'choices') requests.push({filter: {...request.options.filter}, parameters: {...request.options.inputParameters}});
            return {data: [{id: 1, name: 'Synthetic choice'}]};
        }}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), source = context.Context('choices');
        const open = parameters => context.handlers.window.openDialog({execution: {args: ['picker']}, parameters});
        await flush(() => open({Provider: 'First', Name: 'Earlier search'}));
        await flush(() => source.handlers.dataSource.fetchCollection({filter: {Name: 'Earlier search'}}));
        expect(requests.at(-1).filter).toEqual({Name: 'Earlier search'});
        await flush(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        const beforeReopen = requests.length;
        await flush(() => open({Provider: 'Second'}));
        expect(document.querySelector('input[placeholder="Search names"]').value).toBe('');
        const reopened = requests.slice(beforeReopen);
        expect(reopened.length).toBeGreaterThan(0);
        for (const request of reopened) expect(request).toEqual({filter: {}, parameters: {Provider: 'Second'}});
    } finally {
        await flush(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});


it('fresh dialog opens fetch once on page one, including another provider after paging', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'dialog-fresh-paging-contract';
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const requests = [];
    const metadata = {
        dataSource: {
            home: {id: 'home', backend: {kind: 'inline', rows: []}},
            details: {
                id: 'details', autoFetch: false, selectionMode: 'none',
                service: {uri: 'mcp://fixture/details'},
                uniqueKey: [{field: 'id'}], selectors: {data: 'data', dataInfo: 'meta'},
                paging: {enabled: true, size: 25, parameters: {page: 'Page', size: 'Limit'},
                    dataInfoSelectors: {pageCount: 'pageCount', totalCount: 'recordCount'}},
                parameters: [{name: 'Provider', in: 'input', location: 'details.parameters.Provider'}],
            },
        },
        view: {content: {id: 'home', dataSourceRef: 'home', fetchData: false}},
        dialogs: [{id: 'details', title: 'Provider details', dataSourceRef: 'details',
            content: {id: 'details-table', dataSourceRef: 'details', fetchData: true,
                table: {columns: [{id: 'name', name: 'Name'}], toolbar: {items: []}}},
            actions: [{id: 'close', label: 'Dismiss', close: true}]}],
    };
    let holdNextRead = false;
    let releaseInterruptedRead;
    const transport = async request => {
        if (request.dataSourceRef !== 'details') return {data: []};
        const args = {...request.options.inputParameters};
        requests.push({...args, filter: {...request.options.filter}});
        if (holdNextRead) {
            holdNextRead = false;
            await new Promise(resolve => { releaseInterruptedRead = resolve; });
            return {data: [{id: 2, name: 'Earlier response'}]};
        }
        return {data: [{id: 1, name: args.Provider + ' page ' + args.Page}], meta: {pageCount: 3, recordCount: 51}};
    };
    const flush = async action => act(async () => {
        action?.();
        for (let i = 0; i < 30; i++) await Promise.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
        for (let i = 0; i < 30; i++) await Promise.resolve();
    });
    try {
        const renderWindow = key => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: transport}}
            connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent key={key} window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>);
        await flush(() => renderWindow(0));
        const context = getWindowContext(windowId);
        const source = context.Context('details');
        const open = provider => context.handlers.window.openDialog({execution: {args: ['details']}, parameters: {Provider: provider}});
        await flush(() => open('First'));
        expect(requests.at(-1)).toMatchObject({Provider: 'First', Page: 1, Limit: 25});
        const firstOpenCount = requests.length;
        await flush(() => source.handlers.dataSource.setPage(3));
        expect(requests.at(-1)).toMatchObject({Provider: 'First', Page: 3});
        await flush(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        const beforeReopen = requests.length;
        await flush(() => open('Second'));
        expect(source.handlers.dataSource.getPage()).toBe(1);
        expect(requests.slice(beforeReopen)).toEqual([{Provider: 'Second', Page: 1, Limit: 25, filter: {}}]);
        expect(source.signals.collection.peek()).toEqual([{id: 1, name: 'Second page 1'}]);
        expect(firstOpenCount).toBe(1);

        await flush(() => source.handlers.dataSource.setFilter({filter: {Category: 'A'}}));
        await flush(() => source.handlers.dataSource.setPage(2));
        expect(requests.at(-1)).toMatchObject({Provider: 'Second', Page: 2, filter: {Category: 'A'}});
        const lastRead = requests.length;
        await flush(() => open('Second')); // Focus the active dialog without a new read.
        await flush(() => renderWindow(1));
        expect(requests).toHaveLength(lastRead);
        const live = getWindowContext(windowId);
        expect(live.Context('details').handlers.dataSource.getPage()).toBe(2);
        await flush(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        await flush(() => live.handlers.window.openDialog({execution: {args: ['details']}, parameters: {Provider: 'Second'}}));
        expect(requests.slice(lastRead)).toEqual([{Provider: 'Second', Page: 1, Limit: 25, filter: {}}]);
        holdNextRead = true;
        await flush(() => live.Context('details').handlers.dataSource.setFilter({filter: {Category: 'Interrupted'}}));
        expect(releaseInterruptedRead).toBeTypeOf('function');
        await flush(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        await flush(releaseInterruptedRead);
        const afterInterruption = requests.length;
        await flush(() => live.handlers.window.openDialog({execution: {args: ['details']}, parameters: {Provider: 'Second'}}));
        await flush();
        expect(requests.slice(afterInterruption)).toEqual([{Provider: 'Second', Page: 1, Limit: 25, filter: {}}]);
        await flush(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        const beforeReplacement = requests.length;
        act(() => live.handlers.window.openDialog({execution: {args: ['details']}, parameters: {Provider: 'Superseded'}}));
        act(() => document.querySelector('[role="dialog"] button[title="Dismiss"]').click());
        act(() => live.handlers.window.openDialog({execution: {args: ['details']}, parameters: {Provider: 'Current'}}));
        await flush();
        expect(requests.slice(beforeReplacement)).toEqual([{Provider: 'Current', Page: 1, Limit: 25, filter: {}}]);
        holdNextRead = true;
        const filtered = requests.length;
        await flush(() => live.Context('details').handlers.dataSource.setFilter({filter: {Category: 'Still open'}}));
        await flush(() => renderWindow(2));
        await flush(releaseInterruptedRead);
        const request = {Provider: 'Current', Page: 1, Limit: 25, filter: {Category: 'Still open'}};
        expect(requests.slice(filtered)).toEqual([request, request]);
        expect(getWindowContext(windowId).Context('details').signals.collection.peek()).toEqual([{id: 1, name: 'Current page 1'}]);
    } finally {
        await flush(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});


it('binds native lookup parameter envelopes to the visible quick filter before the first fetch', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'lookup-dialog-search-seed', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host), requests = [];
    const metadata = {
        dataSource: {
            home: {id: 'home', backend: {kind: 'inline', rows: []}},
            choices: {id: 'choices', autoFetch: false, autoSelect: false,
                backend: {kind: 'mcp_tool', method: 'fixture.choices'},
                uniqueKey: [{field: 'id'}], selectors: {data: 'data'},
                filterSet: [{name: 'quick', default: true, template: [{id: 'Name', operator: 'equal'}]}]},
        },
        view: {content: {id: 'home', dataSourceRef: 'home', fetchData: false}},
        dialogs: [{id: 'picker', title: 'Select choice', dataSourceRef: 'choices',
            properties: {quickFilters: [{field: 'Name', placeholder: 'Search names'}]},
            content: {id: 'picker-content', dataSourceRef: 'choices', containers: [
                {id: 'picker-table', dataSourceRef: 'choices', fetchData: true,
                    table: {columns: [{id: 'name', name: 'Name'}]}},
            ]}}],
    };
    const item = {id: 'choiceName', lookup: {dialogId: 'picker', dataSource: 'choices', inputs: [
        {from: ':windowform', to: ':query', location: 'typed', name: 'Name'},
        {from: ':windowform', to: ':query', location: 'provider', name: 'Provider'},
        {from: ':windowform', to: ':query', location: 'trial', name: 'Trial'},
    ]}};
    const flush = action => act(async () => {
        action?.();
        for (let i = 0; i < 30; i++) await Promise.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
        for (let i = 0; i < 30; i++) await Promise.resolve();
    });
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async request => {
            if (request.dataSourceRef === 'choices') requests.push({filter: {...request.options.filter}, parameters: {...request.options.inputParameters}});
            return {data: [{id: 1, name: 'Synthetic choice'}]};
        }}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId).Context('home');
        for (const typed of ['Fir', '710001', '']) {
            const before = requests.length;
            let result;
            await flush(() => {
                context.signals.windowForm.value = {typed, provider: 'Synthetic provider', trial: false};
                result = requestLookupSelection({item, context, value: typed});
            });
            expect(document.querySelector('input[placeholder="Search names"]').value).toBe(typed);
            const opened = requests.slice(before);
            expect(opened.length).toBeGreaterThan(0);
            for (const request of opened) {
                expect(request.filter).toEqual(typed ? {Name: typed} : {});
                expect(request.parameters).toEqual({Provider: 'Synthetic provider', Trial: false});
            }
            await flush(() => document.querySelector('button[aria-label="Close dialog"]').click());
            await result;
        }
        // Explicit caller parameters remain authoritative, including blank text
        // overriding an otherwise populated scoped lookup binding.
        const beforeExplicit = requests.length;
        await flush(() => {
            context.signals.windowForm.value = {typed: 'Stale seed', provider: 'Old provider', trial: true};
            context.handlers.window.openDialog({
                execution: {args: ['picker'], parameters: item.lookup.inputs},
                parameters: {Name: '', Provider: 'Explicit provider', Trial: false},
                context,
            });
        });
        expect(document.querySelector('input[placeholder="Search names"]').value).toBe('');
        expect(requests.slice(beforeExplicit).length).toBeGreaterThan(0);
        for (const request of requests.slice(beforeExplicit)) {
            expect(request).toEqual({filter: {}, parameters: {Provider: 'Explicit provider', Trial: false}});
        }
    } finally {
        await flush(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});

it.each([
    ['success', true, true], ['empty', true, true], ['refresh warning', true, true],
    ['failure', true, false], ['unknown', true, false], ['reopen', true, false],
    ['opt-out', false, false],
])('command footer dismissal respects its own writer and presentation (%s)', async (outcome, close, dismissed) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'command-dismiss-' + outcome.replace(/ /g, '-');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const reads = [];
    let complete, refuse;
    const transport = request => {
        reads.push(request.dataSourceRef);
        if (request.dataSourceRef === 'writer') {
            return new Promise((resolve, reject) => {complete = resolve; refuse = reject;});
        }
        return Promise.reject(new Error('Reader unavailable'));
    };
    const metadata = {
        namespace: 'Edit',
        actions: {code: '({recordClose: ({context}) => { const form = context.signals.windowForm; form.value = {...form.peek(), closes: (form.peek().closes || 0) + 1}; return true; }})'},
        dataSource: {
            draft: {id: 'draft', autoFetch: false, backend: {kind: 'inline', rows: []}},
            writer: {id: 'writer', autoFetch: false, service: {uri: '/writer'}},
            list: {id: 'list', autoFetch: false, service: {uri: '/list'}},
        },
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false, containers: [
            {id: 'writer-source', dataSourceRef: 'writer', fetchData: false},
            {id: 'list-source', dataSourceRef: 'list', fetchData: false},
        ]}},
        dialogs: [{id: 'editor', title: 'Edit', dataSourceRef: 'draft', fetchOnOpen: false,
            on: [{event: 'onClose', handler: 'Edit.recordClose'}],
            content: {id: 'fields', dataSourceRef: 'draft', fetchData: false},
            actions: [{id: 'dismiss', label: 'Dismiss', close: true}, {
                id: 'save', label: 'Save', close, mutationCommand: {dataSourceRef: 'writer',
                    successState: {saved: true},
                    refresh: outcome === 'refresh warning' ? [{dataSourceRef: 'list', bypassCache: true}] : []},
            }]}],
    };
    const settle = async fn => act(async () => {
        fn();
        for (let i = 0; i < 50; i++) await Promise.resolve();
    });
    try {
        await settle(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: transport}}
            connectorConfig={{window: {service: {uri: '/window'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), source = context.Context('draft');
        const open = () => context.handlers.window.openDialog({execution: {args: ['editor', {awaitResult: true}]}});
        const button = title => document.querySelector('[role="dialog"] button[title="' + title + '"]');
        let result;
        await settle(() => {result = open();});
        await settle(() => button('Save').click());
        expect(reads).toEqual(['writer']);
        if (outcome === 'reopen') {
            await settle(() => button('Dismiss').click());
            await settle(() => {open();});
        }
        await settle(() => {
            if (outcome === 'failure') refuse(Object.assign(new Error('Conflict'), {status: 409}));
            else if (outcome === 'unknown') complete({message: 'No confirmed receipt'});
            else complete({data: outcome === 'empty' ? [] : [{id: 7}]});
        });
        expect(!!document.querySelector('[role="dialog"]')).toBe(!dismissed);
        if (dismissed) {
            expect(await result).toMatchObject({status: 'canceled', reason: 'closed'});
            expect(source.signals.windowForm.peek().saved).toBe(true);
            expect(source.signals.windowForm.peek().closes).toBe(1);
        }
        if (outcome === 'reopen') expect(source.signals.windowForm.peek().saved).toBeUndefined();
        expect(reads).toEqual(outcome === 'refresh warning' ? ['writer', 'list'] : ['writer']);
    } finally {
        await settle(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});


it('preserves an in-progress quick search when the initial dialog read settles', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'dialog-early-search', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host), requests = [];
    let finishInitialRead;
    const initialRead = new Promise(resolve => { finishInitialRead = resolve; });
    const metadata = {
        dataSource: {
            home: {id: 'home', backend: {kind: 'inline', rows: []}},
            choices: {id: 'choices', autoFetch: false, autoSelect: false,
                backend: {kind: 'mcp_tool', method: 'fixture.choices'},
                uniqueKey: [{field: 'id'}], selectors: {data: 'data'},
                filterSet: [{name: 'quick', default: true, template: [{id: 'Name', operator: 'equal'}]}]},
        },
        view: {content: {id: 'home', dataSourceRef: 'home', fetchData: false}},
        dialogs: [{id: 'picker', title: 'Select choice', dataSourceRef: 'choices',
            properties: {quickFilters: [{field: 'Name', placeholder: 'Search names', debounceMs: 1000}]},
            content: {id: 'picker-content', dataSourceRef: 'choices', containers: [
                {id: 'picker-table', dataSourceRef: 'choices', fetchData: true,
                    table: {columns: [{id: 'name', name: 'Name'}]}},
            ]}}],
    };
    const flush = action => act(async () => {
        action?.();
        for (let i = 0; i < 30; i++) await Promise.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    const input = () => document.querySelector('input[placeholder="Search names"]');
    const type = value => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input(), value);
        input().dispatchEvent(new Event('input', {bubbles: true}));
    };
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: request => {
            if (request.dataSourceRef !== 'choices') return Promise.resolve({data: []});
            requests.push({filter: {...request.options.filter}});
            return requests.length === 1 ? initialRead : Promise.resolve({data: [{id: 2, name: 'Typed choice'}]});
        }}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId).Context('home');
        await flush(() => context.handlers.window.openDialog({context, execution: {args: ['picker', {multiple: false}]}}));
        expect(requests).toHaveLength(1);
        await flush(() => type('Typed'));
        expect(input().value).toBe('Typed');
        await flush(() => finishInitialRead({data: [{id: 1, name: 'Initial choice'}]}));
        expect(input().value).toBe('Typed');
        expect(requests.every(request => Object.keys(request.filter).length === 0)).toBe(true);
        await flush(() => input().dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})));
        expect(requests.at(-1).filter).toEqual({Name: 'Typed'});
        expect(input().value).toBe('Typed');
        await flush(() => context.handlers.window.closeDialog({dialogId: 'picker'}));
        await flush(() => context.handlers.window.openDialog({context, parameters: {Name: 'Fresh'}, execution: {args: ['picker', {multiple: false}]}}));
        expect(input().value).toBe('Fresh');
    } finally {
        finishInitialRead({data: []});
        await act(async () => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});

it('uses the shared full screen sections without replacing draft, action or close ownership', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'shared-full-screen-dialog', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const metadata = {
        namespace: 'fixture', dataSource: {draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}}},
        actions: {code: '({save:()=>{context.Context("draft").handlers.dataSource.setFormField({item:{dataField:"saved"},value:true});return true;},closed:()=>{context.Context("draft").handlers.dataSource.setFormField({item:{dataField:"closed"},value:true});return true;}})'},
        actionAliases: ['actions'],
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'create', title: 'Create Record', className: 'forge-fullscreen-dialog', dataSourceRef: 'draft', fetchOnOpen: false, properties: {searchable: false},
            closeDisabledWhen: {selector: 'saving', equals: true}, on: [{event: 'onClose', handler: 'actions.closed'}],
            content: {id: 'form', visibleWhen: {field: 'contextReady', equals: true}, containers: [
                {id: 'identity', title: 'Identity', items: [{id: 'name', label: 'Name', dataField: 'name', scope: 'form', type: 'text', properties: {required: true, maxLength: 80}}]},
                {id: 'contact', title: 'Contact', items: [{id: 'email', label: 'Email', dataField: 'email', scope: 'form', type: 'text', properties: {type: 'email', maxLength: 256}}]},
                {id: 'conditional', title: 'Extra Details', visibleWhen: {field: 'showExtra', equals: true}, items: [{id: 'extra', label: 'Extra', dataField: 'extra', type: 'text'}]},
            ]}, actions: [{id: 'cancel', label: 'Cancel', close: true}, {id: 'save', label: 'Create Record', intent: 'primary', on: [{event: 'onClick', handler: 'actions.save'}]}]}],
    };
    const flush = async callback => act(async () => {callback?.(); for (let i = 0; i < 25; i++) await Promise.resolve();});
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async () => ({data: []})}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), draft = context.Context('draft').handlers.dataSource;
        await flush(() => {draft.setFormData({values: {name: 'Original', email: 'review@example.com', saving: true}}); context.handlers.window.openDialog({execution: {args: ['create']}});});
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        expect(dialog.querySelectorAll('[data-fullscreen-section]')).toHaveLength(0);
        await flush(() => draft.setFormField({item: {dataField: 'contextReady'}, value: true}));
        expect(dialog.querySelectorAll('[data-fullscreen-section]')).toHaveLength(2);
        expect(dialog.querySelectorAll('input')).toHaveLength(2);
        expect(dialog.querySelector('.bp6-dialog-header')).toBeNull();
        expect(dialog.getAttribute('aria-labelledby')).toBe(dialog.querySelector('[data-fullscreen-title]').id);
        expect(dialog.querySelector('input[type=email]').maxLength).toBe(256);
        expect(dialog.querySelector('input[maxlength="80"]').required).toBe(true);
        expect(dialog.querySelector('[aria-label="3. Extra Details"]')).toBeNull();
        await flush(() => draft.setFormField({item: {dataField: 'showExtra'}, value: true}));
        expect(dialog.querySelectorAll('[data-fullscreen-section]')).toHaveLength(3);
        expect(dialog.querySelector('[aria-label="3. Extra Details"]')).not.toBeNull();
        await flush(() => draft.setFormField({item: {dataField: 'showExtra'}, value: false}));
        expect(dialog.querySelectorAll('[data-fullscreen-section]')).toHaveLength(2);
        const close = dialog.querySelector('[aria-label="Close Create Record"]');
        expect(close.disabled).toBe(true);
        await flush(() => close.click());
        expect(document.querySelector('.forge-fullscreen-dialog')).toBe(dialog);
        await flush(() => [...dialog.querySelectorAll('.forge-fullscreen-actions button')].find(button => button.textContent === 'Create Record').click());
        expect(draft.getFormData().saved).toBe(true);
        await flush(() => draft.setFormField({item: {dataField: 'saving'}, value: false}));
        await flush(() => close.click());
        expect(draft.getFormData().closed).toBe(true);
        expect(document.querySelector('.forge-fullscreen-dialog')).toBeNull();
    } finally {
        await flush(() => root.unmount());host.remove();removeSignalsForKey(windowId);
    }
});


it('keeps full screen Create enabled and uses native field errors before its unchanged action', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'full-screen-click-validation', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const metadata = {
        namespace: 'fixture', dataSource: {draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}}},
        actions: {code: '({save:()=>{context.Context("draft").handlers.dataSource.setFormField({item:{dataField:"saved"},value:true});return true;}})'}, actionAliases: ['actions'],
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'create', title: 'Create Record', className: 'forge-fullscreen-dialog', dataSourceRef: 'draft', fetchOnOpen: false, properties: {searchable: false},
            content: {id: 'form', containers: [
                {id: 'identity', title: 'Identity', layout: {kind: 'vbox'}, items: [{id: 'name', label: 'Name', dataField: 'name', scope: 'form', type: 'text', properties: {required: true, maxLength: 80}}]},
                {id: 'contact', title: 'Contact', layout: {kind: 'vbox'}, items: [{id: 'email', label: 'Email', dataField: 'email', scope: 'form', type: 'text', properties: {type: 'email', maxLength: 256}},
                    {id: 'readonly', label: 'Read only', dataField: 'readonly', type: 'text', readOnly: true, properties: {required: true}},
                    {id: 'hidden', label: 'Hidden', dataField: 'hidden', type: 'text', visibleWhen: {source: 'form', field: 'showHidden', equals: true}, properties: {required: true}}]},
            ]}, actions: [{id: 'cancel', label: 'Cancel', close: true}, {id: 'save', label: 'Create Record', intent: 'primary', disabledWhen: {source: 'form', field: 'saving', equals: true}, on: [{event: 'onClick', handler: 'actions.save'}]}]}],
    };
    const flush = async callback => act(async () => {callback?.(); for (let i = 0; i < 25; i++) await Promise.resolve();});
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async () => ({data: []})}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), draft = context.Context('draft').handlers.dataSource;
        await flush(() => {draft.setFormData({values: {name: '', email: '', saving: false}}); context.handlers.window.openDialog({execution: {args: ['create']}});});
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        dialog.querySelector('.forge-fullscreen-body').scrollTo = () => {};
        const create = [...dialog.querySelectorAll('.forge-fullscreen-actions button')].find(button => button.textContent === 'Create Record');
        expect(create.disabled).toBe(false);
        expect(dialog.querySelector('.forge-fullscreen-form').dataset.validationAttempted).toBe('false');
        expect(dialog.querySelectorAll('[data-forge-part="validation-message"]')).toHaveLength(0);
        await flush(() => create.click());
        expect(draft.getFormData().saved).not.toBe(true);
        expect(dialog.querySelectorAll('.forge-fullscreen-destination[data-invalid=true]')).toHaveLength(1);
        expect(dialog.querySelector('[data-forge-part="validation-message"]').textContent).toContain('required');
        expect(document.activeElement.getAttribute('data-forge-control-id')).toBe('name');
        const type = async (field, value) => flush(() => draft.setFormField({item: {dataField: field}, value}));
        await type('name', 'Updated name');
        expect(dialog.querySelectorAll('[data-forge-part="validation-message"]')).toHaveLength(0);
        await type('email', 'invalid-address');
        expect(dialog.querySelector('[data-forge-part="validation-message"]').textContent).toBe('Enter a valid email address.');
        await flush(() => create.click());
        expect(draft.getFormData().saved).not.toBe(true);
        expect(document.activeElement.type).toBe('email');
        await type('email', 'review@example.com');
        expect(dialog.querySelectorAll('[data-forge-part="validation-message"]')).toHaveLength(0);
        await flush(() => create.click());
        expect(draft.getFormData().saved).toBe(true);
        await type('saving', true);
        expect(create.disabled).toBe(true);
    } finally {
        await flush(() => root.unmount());host.remove();removeSignalsForKey(windowId);
    }
});


it('keeps native civil date limits inclusive and blocks an inverted full screen range before its action', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'full-screen-date-bounds', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const metadata = {
        namespace: 'fixture', dataSource: {draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}}},
        actions: {code: `({
            bounds: ({context,execution}) => {
                const [peer, bound] = execution.args;
                const value = context.signals.form.value[peer];
                return value ? {[bound]: new Date(value+'T12:00:00')} : {};
            },
            save: ({context}) => context.handlers.dataSource.setFormField({item:{dataField:'saved'},value:true})
        })`}, actionAliases: ['actions'],
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'create', title: 'Create Schedule', className: 'forge-fullscreen-dialog', dataSourceRef: 'draft', fetchOnOpen: false, properties: {searchable: false},
            content: {id: 'schedule', items: [
                {id: 'start', label: 'Start Date', dataField: 'start', scope: 'form', type: 'date', properties: {valueMode: 'civil', required: true}, on: [{event: 'onProperties', handler: 'actions.bounds', args: ['end', 'maxDate']}]},
                {id: 'end', label: 'End Date', dataField: 'end', scope: 'form', type: 'date', properties: {valueMode: 'civil', required: true}, on: [{event: 'onProperties', handler: 'actions.bounds', args: ['start', 'minDate']}]},
            ]}, actions: [{id: 'save', label: 'Create Schedule', intent: 'primary', on: [{event: 'onClick', handler: 'actions.save'}]}]}],
    };
    const flush = async callback => act(async () => {callback?.(); for (let i = 0; i < 25; i++) await Promise.resolve();});
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async () => ({data: []})}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), draft = context.Context('draft').handlers.dataSource;
        await flush(() => {draft.setFormData({values: {start: '2026-12-10', end: '2026-12-09', saved: false}}); context.handlers.window.openDialog({execution: {args: ['create']}});});
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        dialog.querySelector('.forge-fullscreen-body').scrollTo = () => {};
        const create = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Create Schedule');
        await flush(() => create.click());
        expect(draft.getFormData().saved).toBe(false);
        expect(dialog.querySelectorAll('input[aria-invalid=true]')).toHaveLength(2);
        await flush(() => draft.setFormField({item: {dataField: 'end'}, value: '2026-12-10'}));
        await flush(() => create.click());
        expect(dialog.querySelectorAll('input[aria-invalid=true]')).toHaveLength(0);
        expect(draft.getFormData().saved).toBe(true);
        await flush(() => {draft.setFormField({item: {dataField: 'saved'}, value: false}); draft.setFormField({item: {dataField: 'start'}, value: '2026-12-11'});});
        await flush(() => create.click());
        expect(draft.getFormData().saved).toBe(false);
        expect(dialog.querySelectorAll('input[aria-invalid=true]')).toHaveLength(2);
    } finally {
        await flush(() => root.unmount()); host.remove(); removeSignalsForKey(windowId);
    }
});

it('preserves the existing disabled state for a full screen command without permission', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'full-screen-command-validation', host = document.createElement('div');
    document.body.append(host); const root = createRoot(host); let writes = 0;
    const metadata = {
        namespace: 'fixture', dataSource: {draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}},
            writer: {id: 'writer', autoFetch: false, backend: {kind: 'mcp_tool', method: 'fixture.create'}}},
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'create', title: 'Create Record', className: 'forge-fullscreen-dialog', dataSourceRef: 'draft', fetchOnOpen: false,
            properties: {searchable: false}, content: {id: 'details', title: 'Details', layout: {kind: 'vbox'},
                items: [{id: 'name', label: 'Name', dataField: 'name', scope: 'form', type: 'text', properties: {required: true}}]},
            actions: [{id: 'create-record', label: 'Create Record', intent: 'primary', mutationCommand: {commandId: 'fixture-create', dataSourceRef: 'writer',
                validateWhen: {all: [{source: 'form', field: 'name', matches: '\\S'}, {source: 'authorization', field: 'principal.roles', contains: 'ROLE_RECORD_WRITE'}]}, invalidMessage: 'Creation is not allowed.'}}]}],
    };
    const flush = async callback => act(async () => {await callback?.(); for (let i = 0; i < 30; i++) await Promise.resolve();});
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async request => {if (request.dataSourceRef === 'writer') writes++; return {data: []};}}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), draft = context.Context('draft').handlers.dataSource;
        await flush(() => {draft.setFormData({values: {name: ''}}); context.handlers.window.openDialog({execution: {args: ['create']}});});
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        dialog.querySelector('.forge-fullscreen-body').scrollTo = () => {};
        const create = [...dialog.querySelectorAll('.forge-fullscreen-actions button')].find(button => button.textContent === 'Create Record');
        expect(create.disabled).toBe(true);
        await flush(() => expect(invokeRegisteredControlAction({windowId, dataSourceRef: 'draft', controlId: 'fixture-create'}, 'click')).rejects.toThrow(/disabled/i));
        expect(dialog.querySelector('[data-forge-part="validation-message"]')).toBeNull();
        expect(writes).toBe(0);
        await flush(() => draft.setFormField({item: {dataField: 'name'}, value: 'Existing rule preserved'}));
        await flush(() => create.click());
        expect(create.disabled).toBe(true);
        expect(dialog.querySelector('.forge-mutation-command__status').textContent).toBe('');
        expect(writes).toBe(0);
    } finally {
        await flush(() => root.unmount());host.remove();removeSignalsForKey(windowId);
    }
});

it('validates a full-screen mutation before closing on success', async () => {
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'full-screen-close-after-mutation';
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    let writes = 0;
    const metadata = {
        namespace: 'fixture',
        dataSource: {
            draft: {id: 'draft', cardinality: 'object', autoFetch: false, backend: {kind: 'inline', rows: []}},
            writer: {id: 'writer', autoFetch: false, backend: {kind: 'mcp_tool', method: 'fixture.create'}},
        },
        view: {content: {id: 'home', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{
            id: 'create', title: 'Create record', className: 'forge-fullscreen-dialog',
            dataSourceRef: 'draft', fetchOnOpen: false, properties: {searchable: false},
            content: {id: 'record', title: 'Details', items: [
                {id: 'name', label: 'Name', type: 'text', dataField: 'name', scope: 'form', properties: {required: true}},
            ], containers: [{
                id: 'restricted',
                permissionBoundary: {visibleWhen: {source: 'windowForm', field: 'showRestricted', equals: true}},
                items: [{id: 'restricted-name', label: 'Restricted name', type: 'text',
                    dataField: 'restrictedName', scope: 'form', properties: {required: true}}],
            }]},
            actions: [{id: 'cancel', label: 'Cancel', close: true}, {
                id: 'submit', label: 'Create Record', intent: 'primary', close: true,
                mutationCommand: {commandId: 'create-record', dataSourceRef: 'writer'},
            }],
        }],
    };
    const settle = async action => act(async () => {
        action?.();
        for (let i = 0; i < 25; i++) await Promise.resolve();
    });
    try {
        const transport = async request => {
            if (request.dataSourceRef === 'writer') writes++;
            return {data: [{id: 1}]};
        };
        await settle(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: transport}}
            connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId);
        await settle(() => context.handlers.window.openDialog({execution: {args: ['create', {awaitResult: false}]}}));
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        dialog.querySelector('.forge-fullscreen-body').scrollTo = () => {};
        const create = [...dialog.querySelectorAll('footer button')].find(button => button.textContent === 'Create Record');
        expect(create.disabled).toBe(false);
        await settle(() => create.click());
        expect(writes).toBe(0);
        expect(dialog.querySelector('[data-forge-part="validation-message"]').textContent).toContain('required');
        expect(document.activeElement.getAttribute('data-forge-control-id')).toBe('name');
        expect(document.querySelector('.forge-fullscreen-dialog')).toBe(dialog);
        expect(dialog.querySelector('[data-forge-control-id="restricted-name"]')).toBeNull();
        const draft = context.Context('draft').handlers.dataSource;
        await settle(() => draft.setEditedFormData({values: {name: 'Example record'}}));
        await settle(() => create.click());
        expect(writes).toBe(1);
        expect(document.querySelector('.forge-fullscreen-dialog')).toBeNull();
    } finally {
        await settle(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});

it('dismisses portaled multi-selects on sibling and heading clicks without closing the dialog', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'dialog-multiple-pickers';
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const metadata = {
        namespace: 'fixture',
        dataSource: {draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}}},
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'filters', title: 'Filters', dataSourceRef: 'draft', fetchOnOpen: false,
            content: {id: 'fields', items: ['Categories', 'Channels'].map(label => ({
                id: label, label, dataField: label, type: 'multiSelect', scope: 'form',
                options: [{value: 'one', label: label + ' one'}, {value: 'two', label: label + ' two'}],
            }))}}],
    };
    const click = node => act(async () => {
        node.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
        node.focus();
        node.click();
    });
    // Blueprint retains the closed overlay in the DOM during its exit animation.
    const menus = () => [...document.querySelectorAll('.forge-multi-select-popover [role="listbox"]')]
        .filter(menu => menu.closest('.bp6-overlay')?.classList.contains('bp6-overlay-open'));
    try {
        await act(async () => root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <ForgeThemeProvider themeId="sample-brand" componentSystem="shared"><ForgeThemeBoundary>
                <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
            </ForgeThemeBoundary></ForgeThemeProvider>
        </SettingProvider>));
        const context = getWindowContext(windowId);
        await act(async () => context.handlers.window.openDialog({execution: {args: ['filters', {awaitResult: false}]}}));
        const dialog = document.querySelector('[role="dialog"]');
        await click(dialog.querySelector('[aria-label="Categories"]'));
        expect(menus()).toHaveLength(1);
        await click(menus()[0].querySelector('.bp6-menu-item'));
        expect(menus()[0].textContent).toContain('Categories two');
        await click(dialog.querySelector('[aria-label="Channels"]'));
        expect(menus().map(menu => menu.textContent)).toEqual([expect.stringContaining('Channels one')]);
        await click(dialog.querySelector('.forge-dialog__title'));
        expect(menus()).toHaveLength(0);
        expect(document.querySelector('[role="dialog"]')).toBe(dialog);
        expect(context.Context('draft').handlers.dataSource.getFormData().Categories).toEqual(['one']);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});

it('checks resolved multi-select choices before the full screen Create action', async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'full-screen-multi-select-validation', host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let finishOptions, reads = 0;
    const optionsResponse = new Promise(resolve => {finishOptions = resolve;});
    const metadata = {
        namespace: 'fixture',
        dataSource: {
            draft: {id: 'draft', cardinality: 'object', backend: {kind: 'inline', rows: []}},
            choices: {id: 'choices', autoFetch: false, selectionMode: 'none',
                backend: {kind: 'mcp_tool', method: 'fixture.choices'}, selectors: {data: 'data'}},
        },
        actions: {code: '({save: ({context}) => context.handlers.dataSource.setFormField({item:{dataField:"saved"},value:true})})'},
        actionAliases: ['actions'],
        view: {content: {id: 'root', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{id: 'create', title: 'Create Record', className: 'forge-fullscreen-dialog',
            dataSourceRef: 'draft', fetchOnOpen: false, content: {id: 'fixture-form', items: [
                {id: 'categories', label: 'Categories', dataField: 'categories', type: 'multiSelect',
                    optionsDataSourceRef: 'choices', optionsFetchMode: 'onFocus', optionValueField: 'key',
                    optionLabelField: 'caption', optionDisabledField: 'blocked',
                    optionFilter: {field: 'group', value: 'active'}, properties: {required: true}},
                {id: 'channels', label: 'Channels', dataField: 'channels', type: 'multiSelect',
                    options: [
                        {value: 'public', label: 'Public'},
                        {value: 'private', label: 'Private', disabled: true},
                        {value: 'hidden', label: 'Hidden', visibleWhen: {source: 'form', field: 'showHidden', equals: true}},
                    ],
                    properties: {required: true, appearance: 'pills'}},
                {id: 'mode', label: 'Mode', dataField: 'mode', type: 'select',
                    options: [{value: 'normal', label: 'Normal'}], properties: {required: true}},
            ]}, actions: [{id: 'create', label: 'Create Record', intent: 'primary', on: [{event: 'onClick', handler: 'actions.save'}]}]}],
    };
    const flush = callback => act(async () => {callback?.(); for (let i = 0; i < 30; i++) await Promise.resolve();});
    try {
        await flush(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport: async request => {
            if (request.dataSourceRef === 'choices') {reads++; return optionsResponse;}
            return {data: []};
        }}} connectorConfig={{window: {service: {uri: '/fixture'}}}}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const context = getWindowContext(windowId), draft = context.Context('draft').handlers.dataSource;
        const seed = (categories, channels = ['public'], mode = 'producer-value') =>
            draft.setFormData({values: {categories, channels, mode, saved: false}});
        await flush(() => {seed(['1']); context.handlers.window.openDialog({execution: {args: ['create']}});});
        const dialog = document.querySelector('.forge-fullscreen-dialog');
        dialog.querySelector('.forge-fullscreen-body').scrollTo = () => {};
        const create = [...dialog.querySelectorAll('.forge-fullscreen-actions button')].find(button => button.textContent === 'Create Record');
        expect(reads).toBe(0);
        await flush(() => dialog.querySelector('input[aria-label="Categories"]').focus());
        expect(reads).toBe(1);

        const submit = () => flush(() => create.click());
        const feedback = () => [...dialog.querySelectorAll('[data-forge-part="validation-message"]')].map(node => node.textContent);
        await submit();
        expect(feedback()).toEqual(['options are not loaded']);
        expect(draft.getFormData().saved).toBe(false);
        expect(reads).toBe(1);
        await flush(() => finishOptions({data: [
            {key: 1, caption: 'Active', group: 'active'},
            {key: 2, caption: 'Blocked', group: 'active', blocked: 1},
            {key: 3, caption: 'Filtered out', group: 'other'},
        ]}));

        for (const [values, expected] of [
            [[], 'This field is required.'],
            [['2'], 'option is unavailable or disabled'],
            [['3'], 'option is unavailable or disabled'],
            [['9'], 'option is unavailable or disabled'],
            [['1', 1], 'duplicate values are unavailable'],
        ]) {
            await flush(() => seed(values));
            await submit();
            expect(feedback()).toEqual([expected]);
            expect(draft.getFormData().saved).toBe(false);
        }
        for (const channel of ['private', 'hidden']) {
            await flush(() => seed(['1'], [channel]));
            await submit();
            expect(feedback()).toEqual(['option is unavailable or disabled']);
            expect(draft.getFormData().saved).toBe(false);
        }

        await flush(() => seed(['1'], ['public'], ''));
        await submit();
        expect(feedback()).toEqual(['This field is required.']);
        expect(draft.getFormData().saved).toBe(false);

        await flush(() => seed(['1']));
        await submit();
        expect(feedback()).toEqual([]);
        expect(draft.getFormData().saved).toBe(true);
        expect(reads).toBe(1);
    } finally {
        await flush(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});
