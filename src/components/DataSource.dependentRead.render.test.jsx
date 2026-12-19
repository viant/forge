import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import WindowContent from './WindowContent.jsx';
import { SettingProvider } from '../core/context/Setting.jsx';
import { getWindowContext } from '../core/context/registry.js';
import { removeSignalsForKey } from '../core/store/signals.js';

const flush = async (action) =>
  act(async () => {
    action?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

it('keeps a failed HTTP panel local, runs inline bindings and recovers without reloading siblings', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const id = crypto.randomUUID();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let failed = true;
  const fetch = vi.fn(async url => url === '/trend' && failed
    ? new Response('<!doctype html>private')
    : Response.json({rows:[{id:1}]}));
  vi.stubGlobal('fetch',fetch);
  const remote = URL => ({service:{URL}, selectors:{data:'rows'}, selectionMode:'none'});
  const metadata = {
    namespace:'Probe',
    dataSource:{
      summary:remote('/summary'), trend:remote('/trend'),
      computed:{cardinality:'collection', autoFetch:false, autoSelect:false, selectionMode:'none',
        selectors:{data:'rows'}, parameters:[{name:'Interval',in:'windowForm',location:'interval',required:false}],
        on:[{event:'onSuccess',handler:'Probe.update'}]},
    },
    actions:{code:`(() => ({
      update({context}) {
        const state = context.signals.windowForm.peek();
        context.signals.windowForm.value = {...state, updates:(state.updates || 0)+1};
      }
    }))()`},
    view:{content:{id:'root',containers:['summary','trend','computed'].map(ref => ({
      id:ref, dataSourceRef:ref, fetchData:true, dataStateBoundary:{dataSourceRefs:[ref]},
      items:[{id:ref+'Label', type:'label', value:ref}],
    }))}},
  };
  try {
    await flush(() => root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}}>
      <WindowContent window={{windowId:id,windowKey:'example'}} selectedMetadata={metadata}/>
    </SettingProvider>));
    await flush();
    const owner = getWindowContext(id);
    const form = owner.Context('computed').signals.windowForm;
    expect(owner.Context('summary').signals.collection.peek()).toEqual([{id:1}]);
    expect(host.textContent).not.toMatch(/doctype|private|unexpected token/i);
    expect(host.textContent).toContain('invalid response');
    expect(form.peek().updates).toBe(1);
    await flush(() => {form.value = {...form.peek(),interval:'hour'};});
    expect(form.peek().updates).toBe(2);
    failed = false;
    await flush(() => owner.Context('trend').handlers.dataSource.fetchCollection({cache:{bypassCache:true}}));
    await flush();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(owner.Context('trend').signals.collection.peek()).toEqual([{id:1}]);
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(['/summary','/trend','/trend']);
  } finally {
    await act(async () => root.unmount());
    removeSignalsForKey(id);
    host.remove();
    vi.unstubAllGlobals();
  }
});

async function fixture(run) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const id = crypto.randomUUID(),
    host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let row = { id: 1, term: 'A' };
  const reads = [],
    pending = [];
  const parent = {
    cardinality: 'collection',
    autoSelect: true,
    uniqueKey: [{ field: 'id' }],
    service: { uri: '/parent' }
  };
  const dependent = {
    cardinality: 'collection',
    autoFetch: false,
    service: { uri: '/child' },
    parameters: [{ name: 'Term', in: 'dataSource', location: 'parent.term', required: true }],
    on: [
      { event: 'onSuccess', handler: 'Probe.success' },
      { event: 'onError', handler: 'Probe.failure' }
    ]
  };
  const metadata = {
    windowKey: 'dependent',
    namespace: 'Probe',
    dataSource: { parent, dependent },
    actions: {
      code: `(() => ({
            success({context,collection}) { context.signals.windowForm.value = {...context.signals.windowForm.peek(), last:collection[0]?.name}; },
            failure({context}) { context.signals.windowForm.value = {...context.signals.windowForm.peek(), failed:true}; }
        }))()`
    },
    view: {
      content: {
        id: 'parent',
        dataSourceRef: 'parent',
        fetchData: true,
        containers: [{ id: 'child', dataSourceRef: 'dependent', fetchData: false }]
      }
    }
  };
  const transport = async (request) => {
    if (request.dataSourceRef === 'parent') return { rows: [row], data: [row] };
    reads.push({ parameters: request.options.inputParameters, page: request.options.page });
    return new Promise((resolve, reject) =>
      pending.push({ resolve: (name) => resolve({ rows: [{ name }], data: [{ name }] }), reject })
    );
  };
  try {
    await flush(() =>
      root.render(
        <SettingProvider
          endpoints={{}}
          connectorConfig={{ window: { service: { uri: '/window' } } }}
          services={{ dataConnectorTransport: transport }}
        >
          <WindowContent window={{ windowId: id, windowKey: 'dependent' }} selectedMetadata={metadata} />
        </SettingProvider>
      )
    );
    await flush();
    const owner = getWindowContext(id),
      source = owner.Context('parent'),
      child = owner.Context('dependent');
    const change = async (term) => {
      row = { ...row, term };
      await flush(() => source.handlers.dataSource.fetchCollection({ cache: { bypassCache: true } }));
      await flush();
    };
    await run({ reads, pending, change, source, child, state: () => child.signals.windowForm.peek() });
  } finally {
    await flush(() => root.unmount());
    host.remove();
    removeSignalsForKey(id);
  }
}

it.each(['success', 'error'])(
  'superseded dependent %s cannot publish into the next parent binding',
  async (outcome) =>
    fixture(async ({ reads, pending, change, child, state }) => {
      expect(reads.map((x) => x.parameters.Term)).toEqual(['A']);
      await change('B');
      await change('B');
      expect(reads).toHaveLength(1);
      await flush(() => {
        const a = pending.shift();
        if (outcome === 'success') a.resolve('old');
        else a.reject(new Error('obsolete'));
      });
      expect(reads.map((x) => x.parameters.Term)).toEqual(['A', 'B']);
      expect(state().last).toBeUndefined();
      expect(state().failed).toBeUndefined();
      expect(child.signals.collection.peek()).toEqual([]);
      await flush(() => pending.shift().resolve('new'));
      await change('B');
      expect(state().last).toBe('new');
      expect(reads).toHaveLength(2);
    })
);

it('only the new page-one binding publishes after an in-flight append, and an explicit failure reaches the original caller', async () =>
  fixture(async ({ reads, pending, change, child, state }) => {
    await flush(() => pending.shift().resolve('initial'));
    await flush(() => child.handlers.dataSource.setPage(2, { append: true }));
    expect(reads.at(-1).parameters.Term).toBe('A');
    await change('B');
    await flush(() => pending.shift().resolve('obsolete page'));
    expect(reads.at(-1)).toMatchObject({ parameters: { Term: 'B' }, page: 1 });
    expect(state().last).toBe('initial');
    await flush(() => pending.shift().resolve('current'));
    let one, two;
    await flush(() => {
      one = child.handlers.dataSource.fetchCollection({ sharedRead: true });
      two = child.handlers.dataSource.fetchCollection({ sharedRead: true });
    });
    expect(one).toBe(two);
    expect(reads).toHaveLength(4);
    const error = new Error('rejected exact invocation');
    const rejection = one.catch((cause) => cause);
    await change('C');
    await flush(() => pending.shift().reject(error));
    expect(await rejection).toBe(error);
    expect(reads).toHaveLength(5);
    expect(state().failed).toBeUndefined();
    await flush(() => pending.shift().resolve('final'));
    expect(state().last).toBe('final');
  }));

it('clears an unbound dependency without another transport and accepts the same key on a later binding', async () =>
  fixture(async ({ reads, pending, change, state }) => {
    await change(null);
    await flush(() => pending.shift().resolve('old'));
    expect(reads).toHaveLength(1);
    expect(state().last).toBeUndefined();
    await change('A');
    expect(reads.map((r) => r.parameters.Term)).toEqual(['A', 'A']);
    await flush(() => pending.shift().resolve('fresh'));
    expect(state().last).toBe('fresh');
  }));

it('preserves an explicit invocation receipt when reading the bound child', async () =>
  fixture(async ({ reads, pending, child }) => {
    await flush(() => pending.shift().resolve('initial'));
    let result;
    await flush(() => {
      result = child.handlers.dataSource.fetchCollection({
        invocationId: 'explicit-read',
        result: 'orderedRecords'
      });
    });
    await flush(() => pending.shift().resolve('specific receipt'));
    expect(await result).toEqual([{ name: 'specific receipt' }]);
    expect(reads.map((r) => r.parameters.Term)).toEqual(['A', 'A']);
  }));

it('retries the failed HTTP reads without replaying successful reads or reloading the window', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const id = crypto.randomUUID();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let offline = true;
  const fetch = vi.fn(async url => offline && url !== '/ready'
    ? Response.json({error:'Service unavailable'}, {status:503})
    : Response.json({rows:[{id:1}]}));
  vi.stubGlobal('fetch',fetch);
  const refs = ['ready','items','labels'];
  const metadata = {
    namespace:'Sample',
    dataSource:Object.fromEntries(refs.map(ref => [ref, {service:{URL:'/'+ref},selectors:{data:'rows'},selectionMode:'none'}])),
    view:{content:{id:'root',dataStateBoundary:{dataSourceRefs:refs},containers:refs.map(ref => ({
      id:ref,dataSourceRef:ref,fetchData:true,items:[{id:ref+'Label',type:'label',value:ref}],
    }))}},
  };
  try {
    await flush(() => root.render(<SettingProvider endpoints={{}} connectorConfig={{window:{service:{uri:'/window'}}}}>
      <WindowContent window={{windowId:id,windowKey:'sample'}} selectedMetadata={metadata}/>
    </SettingProvider>));
    await flush();
    const retry = host.querySelector('button[aria-label="Retry"]');
    expect(retry).not.toBeNull();
    offline = false;
    await flush(() => retry.click());
    await flush();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(['/items','/items','/labels','/labels','/ready']);
    for (const ref of refs) expect(getWindowContext(id).Context(ref).signals.collection.peek()).toEqual([{id:1}]);
  } finally {
    await act(async () => root.unmount());
    removeSignalsForKey(id);
    host.remove();
    vi.unstubAllGlobals();
  }
});
