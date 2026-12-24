// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import {expect, it} from 'vitest';
import TreeEditor from './TreeEditor.jsx';
import {inheritedTreeSelection, leafSelectionIndex, leafTreeSelection, treeSelectionView, updateLeafTreeSelection, updateTreeSelection} from './treeEditorSelection.js';
import fixture from '../../../testdata/tree-editor/inherited-selection.json';
import shownFixture from '../../../testdata/tree-editor/shown-selection.json';
import openedFixture from '../../../testdata/tree-editor/opened-branches.json';

import leafFixture from '../../../testdata/tree-editor/leaf-selection.json';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('matches shared shown-selection actions and keeps loaded one-way exceptions', () => {
  const {nodes, spec, initial, selectShown, clearShown} = shownFixture;
  const view = treeSelectionView(nodes, spec, {}, '');
  const next = updateTreeSelection(view, initial.selected, initial.excluded, {kind: 'selectShown'}, {
    view, states: inheritedTreeSelection(view, initial.selected, initial.excluded),
  });
  expect(next).toEqual(selectShown);
  for (const mode of ['include', 'exclude']) {
    const action = {id: 'whole', mode, checked: true};
    const inherited = {view, states: inheritedTreeSelection(view, initial.selected, initial.excluded)};
    const choice = updateTreeSelection(view, initial.selected, initial.excluded, action, inherited);
    expect(choice).toEqual(shownFixture[mode + 'Parent']);
    const states = inheritedTreeSelection(view, choice.selected, choice.excluded);
    expect(updateTreeSelection(view, choice.selected, choice.excluded, {...action, checked: false}, {view, states})).toEqual(initial);
  }
  expect(updateTreeSelection(view, next.selected, next.excluded, {kind: 'clearShown'})).toEqual(clearShown);
});

it('drills into a targeting group with breadcrumbs and keeps the native selection draft', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let form = {selectedIds: [], excludedIds: []};
  const rows = [{id: 'group', name: 'Navigation group', children: [
    {id: 'nested', name: 'Nested group', children: [
      {id: 'open', name: 'Available value', eligible: true},
      {id: 'locked', name: 'Unavailable value'},
    ]},
  ]}, {id: 'other', name: 'Other group', children: [
    {id: 'outside', name: 'An unrelated value'},
  ]}];
  const context = {
    signals: {collection: signal(rows)},
    handlers: {dataSource: {
      getFormData: () => form,
      setEditedFormData: ({values}) => { form = values; },
    }},
  };
  const allowed = {source: 'row', field: 'eligible', equals: true};
  const container = {role: 'targeting-value-tree', title: 'Audience targeting', treeEditor: {
    selectionMode: 'includeExclude',
    selectionPolicy: {bindDraft: true, allActions: true, includeWhen: allowed, excludeWhen: allowed},
  }};
  const choice = label => host.querySelector(`input[aria-label="${label}"]`);
  try {
    await act(async () => root.render(<TreeEditor container={container} context={context}/>));
    const open = name => host.querySelector(`[aria-label="Open ${name}"]`);
    const breadcrumb = () => host.querySelector('[aria-label="Targeting location"]');
    const navigate = label => [...breadcrumb().querySelectorAll('button')].find(item => item.textContent === label);
    expect(choice('Clear Navigation group')).toBeNull();
    expect(choice('Target Available value')).toBeNull();
    const toolbar = host.querySelector('.forge-report-targeting-toolbar');
    const action = label => [...toolbar.querySelectorAll('button')].find(button => button.textContent === label);
    const assertDisabled = () => {
      for (const label of ['Clear all', 'Target all', 'Exclude all']) expect(action(label).disabled).toBe(true);
    };
    assertDisabled();
    await act(async () => open('Navigation group').click());
    expect(breadcrumb().querySelector('[aria-current="page"]').textContent).toBe('Navigation group');
    expect(open('Other group')).toBeNull();
    assertDisabled();
    await act(async () => open('Nested group').click());
    expect(breadcrumb().querySelector('[aria-current="page"]').textContent).toBe('Nested group');
    expect(document.activeElement.getAttribute('aria-label')).toBe('Nested group');
    expect(choice('Clear Unavailable value')?.disabled).toBe(true);
    await act(async () => choice('Target Available value').click());
    expect(form).toEqual({selectedIds: ['open'], excludedIds: []});
    await act(async () => choice('Exclude Available value').click());
    expect(form).toEqual({selectedIds: [], excludedIds: ['open']});
    expect(choice('Clear Available value')?.indeterminate).toBe(true);
    const search = host.querySelector('[aria-label="Search tree options"]');
    const setSearch = query => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, query);
      search.dispatchEvent(new Event('input', {bubbles: true}));
    };
    await act(async () => setSearch('unrelated'));
    expect(breadcrumb().querySelector('[aria-current="page"]').textContent).toBe('Nested group');
    expect(choice('Clear Available value')).toBeNull();
    expect(choice('Clear An unrelated value')).toBeNull();
    assertDisabled();
    await act(async () => setSearch(''));
    await act(async () => navigate('Navigation group').click());
    expect(breadcrumb().querySelector('[aria-current="page"]').textContent).toBe('Navigation group');
    await act(async () => open('Nested group').click());
    expect(choice('Clear Available value')?.indeterminate).toBe(true);
    await act(async () => choice('Clear Available value').click());
    expect(form).toEqual({selectedIds: [], excludedIds: []});

    expect(toolbar.querySelector('[aria-label="Search tree options"]')).not.toBeNull();
    expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Reset')).toBe(false);
    expect(action('Clear all').disabled).toBe(true);
    await act(async () => action('Target all').click());
    expect(form).toEqual({selectedIds: ['open'], excludedIds: []});
    expect(action('Clear all').disabled).toBe(false);
    await act(async () => navigate('Audience targeting').click());
    expect(breadcrumb()).toBeNull();
    assertDisabled();
    expect(form).toEqual({selectedIds: ['open'], excludedIds: []});
    await act(async () => open('Navigation group').click());
    await act(async () => open('Nested group').click());
    await act(async () => action('Exclude all').click());
    expect(form).toEqual({selectedIds: [], excludedIds: ['open']});
    await act(async () => action('Clear all').click());
    expect(form).toEqual({selectedIds: [], excludedIds: []});
    expect(action('Clear all').disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('uses one targeting control for inherited Media options and keeps child overrides', async () => {
  let form = {selectedIds: [], excludedIds: []};
  const context = {signals: {collection: signal([
    {id: 'video', name: 'Video', canInclude: true, canExclude: true, children: [
      {id: 'stream', name: 'Streaming', canInclude: true, canExclude: true},
      {id: 'outstream', name: 'Outstream', canExclude: true},
    ]},
  ])}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const container = {role: 'targeting-value-tree', title: 'Media', treeEditor: {
    selectionMode: 'includeExclude',
    selectionPolicy: {bindDraft: true, inheritSelection: true,
      includeWhen: {source: 'row', field: 'canInclude', equals: true},
      excludeWhen: {source: 'row', field: 'canExclude', equals: true}},
  }};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const checkbox = label => host.querySelector(`input[aria-label="${label}"]`);
  const click = element => act(async () => element.click());
  try {
    await act(async () => root.render(<TreeEditor context={context} container={container}/>));
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(host.textContent).not.toContain('Exclude Video');
    const toolbar = host.querySelector('.forge-report-targeting-toolbar');
    expect([...toolbar.querySelectorAll('button')].every(button => button.disabled)).toBe(true);
    await click(checkbox('Target Video'));
    expect([...toolbar.querySelectorAll('button')].every(button => button.disabled)).toBe(true);
    expect(form).toEqual({selectedIds: ['video'], excludedIds: []});
    await click(host.querySelector('[aria-label="Open Video"]'));
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(checkbox('Exclude Streaming').checked).toBe(true);
    expect(checkbox('Clear Outstream').disabled).toBe(true);
    await click(checkbox('Exclude Streaming'));
    expect(form).toEqual({selectedIds: ['video'], excludedIds: ['stream']});
    expect(checkbox('Clear Streaming').indeterminate).toBe(true);
    await click(checkbox('Clear Streaming'));
    expect(form).toEqual({selectedIds: ['video'], excludedIds: []});
    await click([...host.querySelectorAll('nav button')].find(button => button.textContent === 'Media'));
    await click(checkbox('Exclude Video'));
    expect(form).toEqual({selectedIds: [], excludedIds: ['video']});
    await click(checkbox('Clear Video'));
    expect(form).toEqual({selectedIds: [], excludedIds: []});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('loads targeting values for the current branch and keeps the breadcrumb through Retry', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const requests = [];
  const input = signal({filter: {}});
  const collection = signal([
    {id: 'region', name: 'Regions', branch: true},
    {id: 'device', name: 'Devices', branch: true},
  ]);
  const reader = {handlers: {dataSource: {fetchRecords: request => new Promise((resolve, reject) => {
    requests.push({...request, resolve, reject});
  })}}};
  const context = {
    metadata: {dataSource: {children: {selectors: {data: 'data.nodes'}}}},
    signals: {collection, input, control: signal({loaded: true})},
    Context: ref => ref === 'children' ? reader : context,
    handlers: {dataSource: {getFormData: () => ({selectedIds: [], excludedIds: []})}},
  };
  const container = {role: 'targeting-value-tree', title: 'Targeting', treeEditor: {
    dataSourceRef: 'roots', searchable: false,
    lazyChildren: {dataSourceRef: 'children', parentParameter: 'ParentID', hasChildrenField: 'branch'},
    selectionPolicy: {searchFilterField: 'Search', includeWhen: {source: 'row', field: 'allowed', equals: true}},
  }};
  const click = name => act(async () => [...host.querySelectorAll('button')]
    .find(button => (button.getAttribute('aria-label') || button.textContent) === name).click());
  const current = () => host.querySelector('[aria-current="page"]')?.textContent;
  try {
    await act(async () => root.render(<TreeEditor container={container} context={context}/>));
    await click('Open Regions');
    expect(current()).toBe('Regions');
    expect(requests[0].parameters).toEqual({ParentID: 'region'});
    await act(async () => requests[0].reject(new Error('Read failed')));
    expect(host.querySelector('[role="alert"]').textContent).toContain('Read failed');
    await click('Retry');
    expect(current()).toBe('Regions');
    expect(requests[1].parameters).toEqual({ParentID: 'region'});
    await act(async () => {input.value = {filter: {Search: 'TV'}};});
    expect(requests[1].signal.aborted).toBe(true);
    expect(current()).toBeUndefined();
    await click('Open Devices');
    expect(requests[2].parameters).toEqual({ParentID: 'device'});
    await act(async () => requests[1].resolve({data: {nodes: [{id: 'us', name: 'United States', allowed: true}]}}));
    await act(async () => requests[2].resolve({data: {nodes: [{id: 'tv', name: 'Connected TV', allowed: true}]}}));
    expect(current()).toBe('Devices');
    expect(host.querySelector('input[aria-label="Target Connected TV"]')).not.toBeNull();
    expect(host.textContent).not.toContain('United States');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('opens the marked category and keeps an ID match selectable', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const rows = [
    {id:'group-1', name:'First group', detail:{open:true}, children:[{id:'a', name:'First item', detail:{code:713}, allowed:true}]},
    {id:'group-2', name:'Second group', detail:{open:'true'}, children:[{id:'b', name:'Second item', detail:{code:'BX-439'}, allowed:true}]},
  ];
  let form = {selectedIds: []};
  const context = {
    signals: {collection: signal(rows)},
    handlers: {dataSource: {getFormData: () => form, setEditedFormData: ({values}) => { form = values; }}},
  };
  const container = {treeEditor: {
    defaultExpandedDepth: 2,
    initialExpandedField: 'detail.open',
    searchFields: ['detail.code'],
    selectionPolicy: {bindDraft: true, shownActions: true, includeWhen: {source:'row', field:'allowed', equals:true}},
  }};
  try {
    await act(async () => root.render(<TreeEditor container={container} context={context}/>));
    expect(host.querySelector('[aria-label="Collapse First group"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Expand Second group"]')).not.toBeNull();
    expect(host.textContent).not.toContain('Second item');

    const input = host.querySelector('[aria-label="Search tree options"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'bx-439');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(host.textContent).toContain('Second item');
    expect(host.textContent).not.toContain('First item');
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Select All Shown').click());
    expect(form.selectedIds).toEqual(['b']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('uses the settled datasource search for shown actions and retains choices outside its results', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const originalRows = [{id: 'retained', name: 'Earlier result', include: true}];
  const searchRows = [{id: 'partial', name: 'Navigation', children: [
    {id: 'allow', name: 'First choice', include: true},
    {id: 'deny', name: 'Second choice', exclude: true},
  ]}];
  const signals = {
    collection: signal(originalRows),
    input: signal({filter: {Search: ''}}),
    control: signal({loaded: true}),
  };
  let form = {selectedIds: ['retained'], excludedIds: [], unrelated: true};
  const context = {signals, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const container = {treeEditor: {
    searchable: false,
    selectionMode: 'includeExclude',
    selectionPolicy: {
      bindDraft: true, inheritSelection: true, shownActions: true, searchFilterField: 'Search',
      includeWhen: {source: 'row', field: 'include', equals: true},
      excludeWhen: {source: 'row', field: 'exclude', equals: true},
    },
  }};
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent === label);
  try {
    await act(async () => root.render(<TreeEditor container={container} context={context}/>));
    expect(button('Select All Shown').disabled).toBe(true);
    await act(async () => { signals.input.value = {filter: {Search: 'provider hint'}, fetch: true}; });
    expect(button('Select All Shown').disabled).toBe(true);
    expect(button('Clear All Shown').disabled).toBe(true);
    await act(async () => {
      signals.input.value = {filter: {Search: 'provider hint'}};
      signals.control.value = {loaded: true, loading: true};
    });
    expect(button('Select All Shown').disabled).toBe(true);
    await act(async () => {
      signals.collection.value = searchRows;
      signals.control.value = {loaded: true};
    });
    expect(button('Select All Shown').disabled).toBe(false);
    await act(async () => button('Select All Shown').click());
    expect(form).toEqual({selectedIds: ['retained', 'allow'], excludedIds: ['deny'], unrelated: true});
    await act(async () => button('Clear All Shown').click());
    expect(form).toEqual({selectedIds: ['retained'], excludedIds: [], unrelated: true});
    await act(async () => { signals.control.value = {loaded: true, error: 'Read failed', stale: true}; });
    expect(button('Select All Shown').disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('clears the opposite side and completes only the required signed branches before applying all', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const requests = [];
  const input = signal({filter: {Search: 'sought'}});
  const collection = signal([
    {id: 'partial', name: 'Partial branch', expandable: true},
    {id: 'whole', name: 'Complete branch', expandable: true, allowed: true},
  ]);
  let form = {selectedIds: ['kept-target'], excludedIds: ['earlier-exclude'], unrelated: true};
  const childSource = {handlers: {dataSource: {fetchRecords: request => new Promise(resolve => {
    requests.push({...request, resolve});
  })}}};
  const context = {
    metadata: {dataSource: {children: {selectors: {data: 'data.nodes'}}}},
    signals: {collection, input, control: signal({loaded: true})},
    Context: ref => ref === 'children' ? childSource : context,
    handlers: {dataSource: {getFormData: () => form, setEditedFormData: ({values}) => { form = values; }}},
  };
  const eligible = {source: 'row', field: 'allowed', equals: true};
  const container = {treeEditor: {
    dataSourceRef: 'roots', selectionMode: 'includeExclude',
    lazyChildren: {dataSourceRef: 'children', parentParameter: 'ParentID', hasChildrenField: 'expandable'},
    selectionPolicy: {allActions: true, bindDraft: true, inheritSelection: true, searchFilterField: 'Search',
      includeWhen: eligible, excludeWhen: eligible},
  }};
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent === label);
  const click = label => act(async () => button(label).click());
  try {
    await act(async () => root.render(<TreeEditor container={container} context={context}/>));
    await click('Target All');
    expect(requests.map(request => request.parameters)).toEqual([{ParentID: 'partial'}]);
    expect(form.excludedIds).toEqual(['earlier-exclude']);
    await act(async () => { input.value = {filter: {Search: 'new filter'}}; });
    expect(requests[0].signal.aborted).toBe(true);
    await act(async () => requests[0].resolve({data: {nodes: [{id: 'stale', allowed: true}]}}));
    expect(form).toEqual({selectedIds: ['kept-target'], excludedIds: ['earlier-exclude'], unrelated: true});
    await click('Target All');
    await act(async () => requests[1].resolve({data: {nodes: [{id: 'new-child', name: 'Current child', allowed: true}]}}));
    expect(form).toEqual({selectedIds: ['kept-target', 'new-child', 'whole'], excludedIds: [], unrelated: true});
    await click('Exclude All');
    expect(requests).toHaveLength(2);
    expect(form).toEqual({selectedIds: [], excludedIds: ['new-child', 'whole'], unrelated: true});
    await act(async () => { collection.value = []; });
    expect(button('Exclude All').disabled).toBe(true);
    await click('Clear All');
    expect(form).toEqual({selectedIds: [], excludedIds: [], unrelated: true});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it.each([false, true])('keeps scoped branch selection with draft row projection %s', async (projectRows) => {
  const requests = [];
  const rootRows = [{key: {id: 'root-4'}, name: 'Root', branch: true, allowed: true, detail: {values: ['root']}}];
  const windowForm = signal({scope: 17});
  let form = {selectedIds: [], excludedIds: [], preserved: 3, blocked: ['other-group']};
  const reader = {handlers: {dataSource: {fetchRecords: request => new Promise((resolve, reject) => {
    requests.push({...request, resolve, reject});
  })}}};
  const context = {
    identity: {dataSourceRef: 'roots'},
    metadata: {dataSource: {children: {selectors: {data: 'data.nodes'}}}},
    Context: ref => ref === 'children' ? reader : context,
    signals: {collection: signal(rootRows), windowForm},
    handlers: {dataSource: {getFormData: () => form, setEditedFormData: ({values}) => { form = values; }}},
  };
  const container = {treeEditor: {
    dataSourceRef: 'roots',
    identityField: 'key.id',
    lazyChildren: {
      dataSourceRef: 'children', parentParameter: 'Parent', hasChildrenField: 'branch',
      parameters: [{from: ':windowform', location: 'scope', to: 'children:parameters', name: 'Scope'}],
    },
    selectionPolicy: {
      includeWhen: {source: 'row', field: 'allowed', equals: true},
      bindDraft: true, disabledIdsField: 'blocked',
      ...(projectRows && {draftRows: {field: 'choice.rows', projection: ['detail.values', 'name']}}),
    },
  }};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const button = label => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent) === label);
  const checkbox = label => [...host.querySelectorAll('label')].find(item => item.textContent.trim() === label)?.querySelector('input');
  const click = element => act(async () => element.click());
  const search = value => act(async () => {
    const input = host.querySelector('[aria-label="Search tree options"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  try {
    await act(async () => root.render(<React.StrictMode><TreeEditor container={container} context={context}/></React.StrictMode>));
    await click(checkbox('Root'));
    expect(form.selectedIds).toEqual(['root-4']);
    expect(requests).toHaveLength(0);
    await click(button('Expand Root'));
    expect(requests[0].parameters).toEqual({Scope: 17, Parent: 'root-4'});
    await click(button('Collapse Root'));
    await click(button('Expand Root'));
    expect(requests).toHaveLength(1);
    await act(async () => requests[0].reject(Object.assign(new Error('Access denied'), {status: 403})));
    expect(host.querySelector('[role="alert"]').textContent).toMatch(/Access denied/);
    await click(button('Retry'));
    await act(async () => { windowForm.value = {scope: 23}; });
    expect(requests[1].signal.aborted).toBe(true);
    await act(async () => requests[1].resolve({data: {nodes: [{key: {id: 'child-5'}, name: 'Stale child', allowed: true}]}}));
    expect(checkbox('Stale child')).toBeUndefined();
    await click(button('Expand Root'));
    expect(requests[2].parameters).toEqual({Scope: 23, Parent: 'root-4'});
    await act(async () => requests[2].resolve({data: {nodes: [
      {key: {id: 'child-6'}, name: 'Child', allowed: true, detail: {values: [11, 12]}, unrelated: 'omit'},
      {key: {id: 'other-group'}, name: 'Previously chosen elsewhere', allowed: true},
    ]}}));
    expect(checkbox('Previously chosen elsewhere').disabled).toBe(true);
    await click(checkbox('Child'));
    const rootRecord = {id: 'root-4', values: {'detail.values': ['root'], name: 'Root'}};
    const childRecord = {id: 'child-6', values: {'detail.values': [11, 12], name: 'Child'}};
    expect(form).toEqual({selectedIds: ['root-4', 'child-6'], excludedIds: [], preserved: 3, blocked: ['other-group'],
      ...(projectRows && {choice: {rows: [rootRecord, childRecord]}}),
    });
    await click(checkbox('Root'));
    expect(form.selectedIds).toEqual(['child-6']);
    await click(button('Collapse Root'));
    await click(button('Expand Root'));
    expect(checkbox('Child').checked).toBe(true);
    expect(requests).toHaveLength(3);
    await search('Root');
    await click(button('Expand Root'));
    expect(requests).toHaveLength(4);
    await search('Other');
    expect(requests[3].signal.aborted).toBe(true);
    await act(async () => requests[3].resolve({data: {nodes: [{key: {id: 'child-7'}, name: 'Other child', allowed: true}]}}));
    await search('');
    expect(checkbox('Other child')).toBeUndefined();
    expect(form.selectedIds).toEqual(['child-6']);
    await click(checkbox('Root'));
    if (projectRows) expect(form.choice.rows).toEqual([childRecord, rootRecord]);
    expect(requests).toHaveLength(4);
    await click(button('Reset'));
    expect(form.selectedIds).toEqual([]);
    if (projectRows) expect(form.choice.rows).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it.each(['include', 'exclude'])('writes loaded one-way child IDs into the draft on a parent %s click', async mode => {
  const {nodes, spec, initial} = shownFixture;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let form = {selectedIds: initial.selected, excludedIds: initial.excluded};
  const context = {signals: {collection: signal(nodes), input: signal({}), control: signal({loaded: true})}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: spec}} context={context}/>));
    const checkbox = label => host.querySelector(`input[aria-label="${label}"]`);
    await act(async () => checkbox('Target Complete match').click());
    if (mode === 'exclude') await act(async () => checkbox('Exclude Complete match').click());
    const expected = shownFixture[mode + 'Parent'];
    expect(form).toEqual({selectedIds: expected.selected, excludedIds: expected.excluded});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('matches the cross-platform inherited selection fixture', () => {
  const spec = {selectionMode: 'includeExclude', selectionPolicy: {
    inheritSelection: true,
    includeWhen: {source: 'row', field: 'include', equals: true},
    excludeWhen: {source: 'row', field: 'exclude', equals: true},
  }};
  const view = treeSelectionView(fixture.nodes, spec, {}, '');
  let selected = [];
  let excluded = [];
  for (const step of fixture.steps) {
    const states = inheritedTreeSelection(view, selected, excluded);
    ({selected, excluded} = updateTreeSelection(view, selected, excluded, step, {view, states}));
    const after = inheritedTreeSelection(view, selected, excluded);
    expect({selected, excluded}).toEqual({selected: step.selected, excluded: step.excluded});
    expect(after.get('family')).toMatchObject({
      effective: step.family, mixedInclude: step.familyMixedInclude, mixedExclude: step.familyMixedExclude,
    });
    expect(after.get('version')).toMatchObject({
      effective: step.version, include: step.versionCanInclude, exclude: step.versionCanExclude,
    });
    expect(after.get('exclude-only').effective).toBe(step.excludeOnly);
    expect(after.get('include-only').effective).toBe(step.includeOnly);
  }
});

it('preserves sparse family choices and version exceptions through search and reset', async () => {
  const both = {available: true};
  const context = {signals: {collection: {value: [
    {id: 'Android', name: 'Android', ...both, children: [
      {id: 'Android/14', name: '14', ...both},
      {id: 'Android/15', name: '15', ...both},
    ]},
  ]}}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => {form = values;},
  }}};
  const initial = {targets: [], exclusions: [], unrelated: true};
  let form = initial;
  const available = {source: 'row', field: 'available', equals: true};
  const spec = {selectionMode: 'includeExclude', selectedField: 'targets', excludedField: 'exclusions',
    selectionPolicy: {includeWhen: available, excludeWhen: available, bindDraft: true, inheritSelection: true}};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const checkbox = label => host.querySelector(`input[aria-label="${label}"]`);
  const click = async element => act(async () => element.click());
  const search = async value => act(async () => {
    const input = host.querySelector('[aria-label="Search tree options"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: spec}} context={context}/>));
    await click(checkbox('Target 14'));
    expect(checkbox('Clear Android').indeterminate).toBe(true);
    await search('Android');
    await click(checkbox('Clear Android'));
    expect(form).toEqual(initial);
    await click(checkbox('Target Android'));
    expect(form).toEqual({...initial, targets: ['Android']});
    await search('');
    expect(checkbox('Exclude 14').checked).toBe(true);
    await click(checkbox('Exclude 14'));
    expect(form).toEqual({...initial, targets: ['Android'], exclusions: ['Android/14']});
    expect(checkbox('Exclude 15').checked).toBe(true);
    await click(checkbox('Exclude Android'));
    expect(form).toEqual({...initial, exclusions: ['Android']});
    await click(checkbox('Clear Android'));
    expect(form).toEqual(initial);
    await click(checkbox('Target Android'));
    await click(checkbox('Exclude 14'));
    await click(checkbox('Clear 14'));
    expect(form).toEqual({...initial, targets: ['Android']});
    expect(checkbox('Exclude 14').checked).toBe(true);
    await click(checkbox('Exclude Android'));
    expect(form).toEqual({...initial, exclusions: ['Android']});
    expect(checkbox('Clear 14').indeterminate).toBe(true);
    expect(checkbox('Clear 14').disabled).toBe(true);
    await click([...host.querySelectorAll('button')].find(item => item.textContent === 'Reset'));
    expect(form).toEqual(initial);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('enforces provider sides, applies shown actions and preserves hidden draft selections', async () => {
  const nodes = [
    {id: 'parent', name: 'Shown category', include: true, exclude: true, children: [
      {id: 'ordinary', name: 'Shown child', include: true, exclude: true},
      {id: 'opposite', name: 'Shown excluded child', include: false, exclude: true},
    ]},
    {id: 'navigation', name: 'Navigation group', include: false, exclude: false, children: [
      {id: 'visible', name: 'Shown standalone match', include: true, exclude: false},
    ]},
    {id: 'hidden', name: 'Earlier choice', include: true, exclude: true},
  ];
  const initial = {targeting: {included: ['hidden'], excluded: []}, unrelated: true};
  let form = initial;
  const updates = [];
  const context = {signals: {collection: {value: nodes}}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => {form = values; updates.push(values);},
  }}};
  const spec = {
    selectionMode: 'includeExclude', selectedField: 'targeting.included', excludedField: 'targeting.excluded',
    selectionPolicy: {
      includeWhen: {source: 'row', field: 'include', equals: true},
      excludeWhen: {source: 'row', field: 'exclude', equals: true},
      bindDraft: true, shownActions: true,
    },
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
  const checkbox = label => host.querySelector(`input[aria-label="${label}"]`);
  const click = async element => act(async () => element.click());
  const search = async value => act(async () => {
    const input = host.querySelector('[aria-label="Search tree options"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: spec}} context={context}/>));
    expect(button('Select All Shown').disabled).toBe(true);
    expect(checkbox('Target Shown excluded child')).toBeNull();
    expect(checkbox('Exclude Shown excluded child').disabled).toBe(false);
    expect(checkbox('Clear Navigation group')).toBeNull();
    await click(checkbox('Target Shown category'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent'], excluded: ['opposite']});

    await search('Shown');
    await click(button('Clear All Shown'));
    expect(form.targeting).toEqual({included: ['hidden'], excluded: []});
    expect(button('Clear All Shown').disabled).toBe(true);
    await click(button('Select All Shown'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent', 'visible'], excluded: ['opposite']});
    expect(form.unrelated).toBe(true);

    await search('standalone match');
    await click(button('Clear All Shown'));
    expect(form.targeting).toEqual({included: ['hidden', 'parent'], excluded: ['opposite']});
    await click(button('Reset'));
    expect(form).toEqual(initial);
    expect(updates).toHaveLength(5);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

const leafSelectionSpec = {
  defaultExpandedDepth: 2,
  selectedField: 'targets',
  excludedField: 'exclusions',
  selectionPolicy: {
    bindDraft: true,
    includeWhen: {source: 'row', field: 'eligible', equals: true},
    leafSelection: {exclusiveGroupField: 'group', exclusiveBranchField: 'branch'},
  },
};

it('matches the cross-platform exclusive branch fixture', () => {
  const index = leafSelectionIndex(treeSelectionView(leafFixture.nodes, leafSelectionSpec, {}, ''));
  let selected = [];
  for (const step of leafFixture.steps) {
    selected = updateLeafTreeSelection(leafTreeSelection(index, selected), selected, {...step, mode: 'include'});
    const state = leafTreeSelection(index, selected);
    expect(selected).toEqual(step.selected);
    expect(state.get('a-medium').mixedInclude).toBe(step.mediumMixed);
    expect(state.get('a-high').include).toBe(step.highEnabled);
  }
});

it.each([false, true])('cycles a restored branch and keeps bulk edits on eligible leaves (targeting drawer: %s)', async drawer => {
  const spec = {
    ...leafSelectionSpec,
    selectionMode: 'includeExclude',
    selectionPolicy: {
      ...leafSelectionSpec.selectionPolicy,
      allActions: true,
      excludeWhen: leafSelectionSpec.selectionPolicy.includeWhen,
      leafSelection: {cycleIncludeExclude: true},
    },
  };
  let form = {targets: ['a-1', 'a-2', 'b-1'], exclusions: []};
  const context = {signals: {collection: signal(leafFixture.nodes)}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const checkbox = label => [...host.querySelectorAll('label')]
    .map(item => item.querySelector('input'))
    .filter(Boolean).find(input => input.getAttribute('aria-label')?.endsWith(' '+label));
  const click = element => act(async () => element.click());
  const targetAll = () => [...host.querySelectorAll('button')].find(button => button.textContent.trim().toLowerCase() === 'target all');
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: spec, role: drawer ? 'targeting-value-tree' : undefined}} context={context}/>));
    if (drawer) await click(host.querySelector('[aria-label="Open Root A"]'));
    expect(checkbox('Medium A').checked).toBe(true);
    await click(checkbox('Medium A'));
    expect(form).toEqual({targets: ['b-1'], exclusions: ['a-1', 'a-2']});
    expect(checkbox('Medium A').indeterminate).toBe(true);
    await click(checkbox('Medium A'));
    expect(form).toEqual({targets: ['b-1'], exclusions: []});
    await act(async () => {
      const search = host.querySelector('[aria-label="Search tree options"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'High leaf');
      search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    if (drawer) {
      await click(host.querySelector('[aria-label="Targeting location"] button'));
      expect(targetAll().disabled).toBe(true);
      await click(host.querySelector('[aria-label="Open Root A"]'));
      await click(host.querySelector('[aria-label="Open High A"]'));
      expect(targetAll().disabled).toBe(false);
    }
    await click(targetAll());
    expect(form).toEqual({targets: ['b-1', 'a-4'], exclusions: []});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps filtered competitors locked and binds only eligible leaves', async () => {
  let form = {targets: [], exclusions: [], unrelated: true};
  const context = {signals: {collection: {value: leafFixture.nodes}}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const checkbox = label => [...host.querySelectorAll('label')]
    .find(item => item.textContent.trim() === label)?.querySelector('input');
  const click = async element => act(async () => element.click());
  const search = async value => act(async () => {
    const input = host.querySelector('[aria-label="Search tree options"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: leafSelectionSpec}} context={context}/>));
    expect(checkbox('Unavailable').disabled).toBe(true);
    expect(checkbox('Empty branch').disabled).toBe(true);
    await click(checkbox('First eligible'));
    expect(checkbox('Medium A').indeterminate).toBe(true);
    await search('High leaf');
    expect(checkbox('High leaf').disabled).toBe(true);
    await search('Medium A');
    await click(checkbox('Medium A'));
    expect(form).toEqual({targets: ['a-1', 'a-2'], exclusions: [], unrelated: true});
    await click(checkbox('Medium A'));
    expect(form.targets).toEqual([]);
    await search('High leaf');
    expect(checkbox('High leaf').disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps mutually exclusive tiers locked across targeting drawer groups', async () => {
  let form = {targets: [], exclusions: []};
  const context = {signals: {collection: signal(leafFixture.nodes)}, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const click = selector => act(async () => host.querySelector(selector).click());
  try {
    await act(async () => root.render(<TreeEditor container={{role: 'targeting-value-tree', treeEditor: leafSelectionSpec}} context={context}/>));
    await click('[aria-label="Open Root A"]');
    await click('[aria-label="Open Medium A"]');
    await click('input[aria-label="Target First eligible"]');
    expect(form.targets).toEqual(['a-1']);
    expect(host.querySelector('input[aria-label="Clear Unavailable"]').disabled).toBe(true);
    const nav = host.querySelector('[aria-label="Targeting location"]');
    await act(async () => [...nav.querySelectorAll('button')].find(button => button.textContent === 'Root A').click());
    expect(host.querySelector('input[aria-label="Clear High A"]')).toBeNull();
    await click('[aria-label="Open High A"]');
    expect(host.querySelector('input[aria-label="Clear High leaf"]').disabled).toBe(true);
    await act(async () => [...nav.querySelectorAll('button')].find(button => button.textContent === 'Root A').click());
    await click('[aria-label="Open Medium A"]');
    expect(host.querySelector('input[aria-label="Clear First eligible"]').checked).toBe(true);
    await click('input[aria-label="Clear First eligible"]');
    expect(form.targets).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('uses only opened branches for prefetched parent and shown edits in the current result', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  let form = {selectedIds: ['offscreen'], excludedIds: []};
  const signals = {collection: signal(openedFixture.nodes), input: signal({filter: {Search: 'first'}}), control: signal({loaded: true})};
  const context = {signals, handlers: {dataSource: {
    getFormData: () => form,
    setEditedFormData: ({values}) => { form = values; },
  }}};
  const click = element => act(async () => element.click());
  const check = text => host.querySelector(`input[aria-label="${text}"]`);
  const button = text => [...host.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent.trim()) === text);
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor: openedFixture.spec}} context={context}/>));
    expect(check('Exclude Deep')).toBeNull();
    await click(check('Target Parent'));
    expect(form).toEqual({selectedIds: ['offscreen', 'parent'], excludedIds: ['immediate']});
    await click(check('Exclude Parent'));
    await click(check('Clear Parent'));
    await click(button('Select All Shown'));
    expect(form.excludedIds).toEqual(['immediate']);
    await click(button('Clear All Shown'));
    await click(button('Open Branch'));
    expect(check('Exclude Deep')).not.toBeNull();
    await click(button('Collapse Branch'));
    await click(check('Target Parent'));
    await click(check('Exclude Parent'));
    expect(form).toEqual({selectedIds: ['offscreen', 'deep-include'], excludedIds: ['parent']});
    await click(check('Clear Parent'));
    await click(button('Select All Shown'));
    expect(form.excludedIds).toEqual(['immediate', 'deep']);
    await act(async () => { signals.input.value = {filter: {Search: 'second'}}; });
    await click(button('Clear All Shown'));
    expect(form).toEqual({selectedIds: ['offscreen'], excludedIds: ['deep']});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps disabled IDs across loaded branches and bulk changes until the form releases them', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const nodes = [{id: 'root', name: 'Root', children: [
    {id: '7', name: 'Other group', allowed: true}, {id: '9', name: 'Available', allowed: true},
  ]}];
  const signals = {collection: signal(nodes), form: signal({blocked:[7], selectedIds:['7'], excludedIds:[]})};
  const context = {signals, handlers:{dataSource:{
    getFormData: () => signals.form.value,
    setEditedFormData: ({values}) => { signals.form.value = values; },
  }}};
  const spec = {selectionMode:'includeExclude', selectionPolicy:{
    disabledIdsField:'blocked', bindDraft:true, allActions:true,
    includeWhen:{source:'row',field:'allowed',equals:true}, excludeWhen:{source:'row',field:'allowed',equals:true},
  }};
  const check = label => [...host.querySelectorAll('label')].find(item => item.textContent.trim() === label)?.querySelector('input');
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent.trim() === label);
  try {
    await act(async () => root.render(<TreeEditor container={{treeEditor:spec}} context={context}/>));
    expect(check('Other group').disabled).toBe(true);
    expect(check('Available').disabled).toBe(false);
    await act(async () => button('Exclude All').click());
    expect(signals.form.value.selectedIds).toEqual(['7']);
    expect(signals.form.value.excludedIds).toEqual(['9']);
    await act(async () => button('Clear All').click());
    expect(signals.form.value.selectedIds).toEqual(['7']);
    expect(signals.form.value.excludedIds).toEqual([]);
    await act(async () => { signals.form.value = {...signals.form.value, blocked:[]}; });
    expect(check('Other group').disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
