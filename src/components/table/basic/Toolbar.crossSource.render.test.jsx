import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import {expect,it,vi} from 'vitest';
import Toolbar from './Toolbar.jsx';
import TableHeader from './TableHeader.jsx';
import {ForgeThemeProvider,ForgeThemeBoundary} from '../../ThemeBoundary.jsx';
import {invokeRegisteredControlAction, listRegisteredControlActions} from '../../../core/ui/controlActions.js';
it('selects only eligible rows on the current page and respects changes before click', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const rows = [{id: 1}, {id: 2, locked: true}, {id: 3}];
  let selected = [{id: 2}];
  const source = {
    peekCollection: () => rows,
    getSelection: () => ({selection: selected}),
    getUniqueKeyValue: row => row.id,
    setSelected: next => {selected = next.selection;},
    resetSelection: () => {selected = [];},
    setAllSelection: vi.fn(),
  };
  const context = {dataSource: {selectionMode: 'multi'}, handlers: {dataSource: source}};
  const columns = [{id: 'selection', multiSelect: true,
    selectionDisabledWhen: {source: 'row', field: 'locked', equals: true}}];
  const render = () => act(async () => root.render(
    <table><TableHeader context={context} columns={columns} sortConfig={{}}/></table>
  ));
  const all = () => host.querySelector('[aria-label="Select all rows"]');
  try {
    await render();
    expect(all().checked).toBe(false);
    rows[2].locked = true;
    await act(async () => all().click());
    expect(selected).toEqual([rows[0]]);
    expect(source.setAllSelection).not.toHaveBeenCalled();
    selected = [{id: 1}];
    await render();
    expect(all().checked).toBe(true);
    await act(async () => all().click());
    expect(selected).toEqual([]);
    rows[0].locked = true;
    await render();
    expect(all().disabled).toBe(true);
    rows[0].locked = false;
    delete source.setSelected;
    await render();
    expect(all().disabled).toBe(true);
    expect(source.setAllSelection).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
it.each([{selectionRetention: 'pages'}, {selectionRetention: 'filters'}, {selectionPreserveAcrossPages: true}])(
  'compares retained keys and keeps client matches local for %j', async retention => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const rows = [{id: 3}, {id: 4}];
    let selected = [{id: 1}, {id: 2}];
    const source = {
      peekCollection: () => rows,
      getSelection: () => ({selection: selected}),
      getUniqueKeyValue: row => row.id,
      setSelected: vi.fn(),
      setAllSelection: vi.fn(),
      resetSelection: vi.fn(),
    };
    const context = {dataSource: {selectionMode: 'multi', ...retention}, handlers: {dataSource: source}};
    const columns = [{id: 'check', multiSelect: true}];
    const execute = vi.fn();
    const handlers = {check: {onSelectAll: {execute}}};
    const render = (columnHandlers, filteredRows) => act(async () => root.render(
      <table><TableHeader context={context} columns={columns} sortConfig={{}}
                          columnHandlers={columnHandlers} filteredRows={filteredRows}/></table>
    ));
    const all = () => host.querySelector('[aria-label="Select all rows"]');
    try {
      await render();
      expect(all().checked).toBe(false);
      await act(async () => all().click());
      expect(source.setAllSelection).toHaveBeenCalledTimes(1);
      expect(source.resetSelection).not.toHaveBeenCalled();
      selected = [...selected, {id: 4}, {id: 3}];
      await render();
      expect(all().checked).toBe(true);
      selected = [];
      await render(handlers);
      expect(all().disabled).toBe(true); // No server total.
      await render(handlers, [rows[1]]);
      expect(all().disabled).toBe(false);
      await act(async () => all().click());
      expect(source.setSelected).toHaveBeenCalledWith({selection: [rows[1]]});
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
});
it('reacts when a declared guard changes on a different datasource',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const status=signal({saving:true,show:true});
 const context={identity:{dataSourceRef:'filter'},signals:{control:signal({inactive:false}),formStatus:signal({}),selection:signal({}),windowForm:signal({}),form:signal({})},handlers:{dataSource:{getFormData:()=>({})}},lookupHandler:()=>()=>{},Context:()=>({signals:{form:status},handlers:{dataSource:{peekFormData:()=>status.peek(),getFormData:()=>status.peek()}}})};
 try{
  await act(async()=>root.render(<Toolbar context={context} toolbarItems={[{id:'create',label:'Create',hideLabel:false,icon:'add',disabledWhen:{dataSourceRef:'state',selector:'saving',equals:true},visibleWhen:{dataSourceRef:'state',selector:'show',equals:true}}]}/>));
  expect(host.querySelector('button').disabled).toBe(true);
  await act(async()=>{status.value={saving:false,show:true};});
  expect(host.querySelector('button').disabled).toBe(false);
  await act(async()=>{status.value={saving:false,show:false};});
  expect(host.querySelector('button')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('hides a select label without changing the accessible name of its selected value', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const context = {
        identity: {dataSourceRef: 'records'},
        signals: {control: signal({}), formStatus: signal({}), form: signal({})},
        handlers: {dataSource: {}},
    };
    const item = {id: 'report', type: 'select', label: 'Report', value: 'site',
        options: [{value: 'site', label: 'Site'}]};
    const trigger = () => host.querySelector('button[aria-label="Report: Site"]');
    try {
        await act(async () => root.render(<Toolbar context={context} toolbarItems={[item]}/>));
        expect(trigger()?.textContent).toBe('Site');
        expect(host.textContent).toContain('Report');
        await act(async () => root.render(<Toolbar context={context} toolbarItems={[{...item, hideLabel: true}]}/>));
        expect(trigger()?.textContent).toBe('Site');
        expect(host.textContent).not.toContain('Report');
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

it.each(['light','dark'])('reuses owned DS2 hints without losing menu, sort or selection actions (%s)',async mode=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const onSort=vi.fn(),selectAll=vi.fn();
 const context={identity:{dataSourceRef:'rows'},dataSource:{selectionMode:'multi'},signals:{control:signal({inactive:false}),formStatus:signal({}),selection:signal({selection:[]}),windowForm:signal({}),form:signal({})},handlers:{dataSource:{getFormData:()=>({}),getSelection:()=>({selection:[]}),peekCollection:()=>[{id:1}],setAllSelection:selectAll}},lookupHandler:()=>()=>{}};
 const view=theme=><ForgeThemeProvider themeId={theme} mode={mode}><ForgeThemeBoundary>
  <Toolbar context={context} toolbarItems={[{id:'filter',type:'menu',label:'Filter',tooltip:'Filter rows',icon:'filter',hideLabel:true,appearance:'minimal',menuItems:[{id:'filterOne',label:'One option'}]}]}/>
  <table><TableHeader context={context} columns={[{id:'selection',multiSelect:true},{id:'name',name:'Name',tooltip:'Record name',sortable:true}]} sortConfig={{onSort,sortColumnId:'name',sortDirection:'asc'}}/></table>
 </ForgeThemeBoundary></ForgeThemeProvider>;
 try {
  await act(async()=>root.render(view('design-system-2')));
  const filter=host.querySelector('[aria-label="Filter"]');
  expect(filter.title).toBe('');expect(host.querySelector('th[title]')).toBeNull();
  await act(async()=>{filter.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,200));});
  expect(document.querySelector('.bp6-tooltip')?.textContent).toContain('Filter rows');
  expect(document.querySelector('.bp6-tooltip')?.closest('[data-forge-theme]')?.dataset.forgeTheme).toBe('design-system-2');
  await act(async()=>filter.click());
  expect([...document.querySelectorAll('.bp6-menu-item')].some(node=>node.textContent==='One option')).toBe(true);
  await act(async()=>host.querySelector('[aria-label="Sort by Name"]').click());expect(onSort).toHaveBeenCalledWith('name');
  await act(async()=>host.querySelector('[aria-label="Select all rows"]').click());expect(selectAll).toHaveBeenCalledOnce();
  await act(async()=>root.render(view('baseline')));
  expect(host.querySelector('[aria-label="Filter"]').title).toBe('Filter rows');
  expect([...host.querySelectorAll('th')].find(node=>node.textContent==='Name').title).toBe('Name — Record name');
 } finally {await act(async()=>root.unmount());host.remove();}
});

it.each([['design-system-2', 'light'], ['synthetic-contrast', 'dark']])(
  'honors explicit hiddenWhen on primary list actions, including revocation (%s)', async (themeId, mode) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const metrics = signal({});
    const context = {
      identity: {windowId:'primary-visibility', dataSourceRef:'rows'},
      signals: {metrics, control:signal({}), selection:signal({}), formStatus:signal({})},
      handlers:{dataSource:{}}, lookupHandler:()=>()=>{},
    };
    const item = {id:'add', label:'Add record', intent:'primary', enabled:true,
      hiddenWhen:{source:'metrics',field:'canAdd',notEquals:true}};
    try {
      await act(async () => root.render(
        <ForgeThemeProvider themeId={themeId} componentSystem="shared" mode={mode}>
          <Toolbar className="forge-list-page__actions" context={context} toolbarItems={[item]}/>
        </ForgeThemeProvider>));
      expect(host.querySelector('button')).toBeNull();
      await act(async () => {metrics.value = {canAdd:true};});
      expect(host.querySelector('button')?.disabled).toBe(false);
      await act(async () => {metrics.value = {canAdd:false};});
      expect(host.querySelector('button, .forge-disabled-action-shell')).toBeNull();
    } finally {await act(async () => root.unmount()); host.remove();}
  }
);

it('keeps an unavailable primary action disabled only in the DS2 List Page pattern',async()=>{
 const {ForgeThemeProvider}=await import('../../ThemeBoundary.jsx');
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const status=signal({show:false});const execute=()=>{};
 const context={identity:{dataSourceRef:'rows'},signals:{control:signal({inactive:false}),formStatus:signal({}),selection:signal({}),windowForm:signal({}),form:status},handlers:{dataSource:{getFormData:()=>status.value}},lookupHandler:()=>execute,Context:()=>({signals:{form:status},handlers:{dataSource:{peekFormData:()=>status.peek(),getFormData:()=>status.value}}})};
 const item={id:'create',label:'New record',intent:'primary',enabled:true,visibleWhen:{dataSourceRef:'state',selector:'show',equals:true}};
 const view=(theme,className)=><ForgeThemeProvider themeId={theme}><Toolbar context={context} className={className} toolbarItems={[item]}/></ForgeThemeProvider>;
 try{
  await act(async()=>root.render(view('baseline','forge-list-page__actions')));expect(host.querySelector('button')).toBeNull();
  await act(async()=>root.render(view('design-system-2','')));expect(host.querySelector('button')).toBeNull();
  await act(async()=>root.render(view('design-system-2','forge-list-page__actions')));expect(host.querySelector('button').disabled).toBe(true);expect(host.textContent).toContain('New record');
  await act(async()=>{status.value={show:true};});expect(host.querySelector('button').disabled).toBe(false);
 }finally{await act(async()=>root.unmount());host.remove();}
});

it.each([['design-system-2', 'light'], ['synthetic-contrast', 'dark']])(
  'offers an owned form only after the list action passes its visibility guard (%s, %s)', async (themeId, mode) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const windowId = 'records-list';
    const availability = {signals: {collection: signal([])}};
    const open = vi.fn();
    const context = {
      identity: {windowId, dataSourceRef: 'records'},
      signals: {control: signal({}), formStatus: signal({}), selection: signal({})},
      handlers: {dataSource: {}},
      Context: () => availability,
      lookupHandler: () => open,
    };
    const item = {
      id: 'create', label: 'New record', intent: 'primary', enabled: true,
      properties: {allowOwnedForm: true},
      visibleWhen: {source: 'collection', dataSourceRef: 'availability', field: '0.id', gt: 0},
      on: [{event: 'onClick', handler: 'window.openDialog', args: ['newRecord']}],
    };
    const target = {windowId, controlId: item.id};
    const action = () => listRegisteredControlActions({windowId}).find(entry => entry.controlId === item.id);
    const render = disabled => act(async () => root.render(
      <ForgeThemeProvider themeId={themeId} mode={mode} componentSystem="shared">
        <Toolbar context={context} className="forge-list-page__actions" toolbarItems={[{...item, disabled}]}/>
      </ForgeThemeProvider>
    ));
    try {
      await render(false);
      expect(action()).toMatchObject({visible: true, disabled: true});
      expect(action().supportedActions).not.toContain('openForm');
      await act(async () => { availability.signals.collection.value = [{id: 1}]; });
      expect(action().supportedActions).toContain('openForm');
      await invokeRegisteredControlAction(target, 'openForm');
      expect(open).toHaveBeenCalledOnce();
      await render(true);
      expect(action().supportedActions).toContain('openForm');
      await expect(invokeRegisteredControlAction(target, 'openForm')).rejects.toThrow(/disabled or read-only/);
      expect(open).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  }
);

it.each(['light','dark'])('limits DS2 hover hints to ghost icons and keeps disabled explanations (%s)',async mode=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const context={identity:{dataSourceRef:'rows'},signals:{control:signal({}),formStatus:signal({}),selection:signal({}),windowForm:signal({}),form:signal({})},handlers:{dataSource:{getFormData:()=>({})}},lookupHandler:()=>()=>{}};
 const hover=async node=>act(async()=>{node.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,200));});
 const leave=async node=>act(async()=>{node.dispatchEvent(new MouseEvent('mouseout',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,200));});
 try{
  await act(async()=>root.render(<ForgeThemeProvider themeId="design-system-2" mode={mode}><ForgeThemeBoundary>
   <Toolbar context={context} toolbarItems={[
    {id:'revert',label:'Revert all',variant:'secondary'},
    {id:'apply',label:'Apply changes',intent:'primary'},
    {id:'unavailable',label:'New record',disabled:true,tooltip:'Creation is unavailable.'},
    {id:'filter',label:'Filter view',icon:'lucide:funnel',hideLabel:true,variant:'ghost'},
   ]}/>
   <table><TableHeader context={context} columns={[{id:'name',name:'Name',tooltip:'Record name',sortable:true}]} sortConfig={{onSort:()=>{},sortColumnId:'name',sortDirection:'asc'}}/></table>
  </ForgeThemeBoundary></ForgeThemeProvider>));
  for(const label of ['Revert all','Apply changes','Sort by Name']){
   const button=host.querySelector(`[aria-label="${label}"]`);
   await hover(button);expect(document.querySelector('.bp6-tooltip')).toBeNull();await leave(button);
  }
  const unavailable=host.querySelector('.forge-disabled-action-shell');
  expect(unavailable.getAttribute('aria-label')).toContain('Creation is unavailable.');
  await hover(unavailable);expect(document.querySelector('.bp6-tooltip')).toBeNull();await leave(unavailable);
  const filter=host.querySelector('[aria-label="Filter view"]');
  await hover(filter);
  const hint=document.querySelector('.bp6-tooltip');
  expect(hint?.textContent).toContain('Filter view');
 }finally{await act(async()=>root.unmount());host.remove();}
});

it.each(['light','dark'])('keeps the DS2 disabled-action explanation non-modal for keyboard navigation (%s)',async mode=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const context={identity:{dataSourceRef:'rows'},signals:{control:signal({}),formStatus:signal({}),selection:signal({}),windowForm:signal({}),form:signal({})},handlers:{dataSource:{getFormData:()=>({})}},lookupHandler:()=>()=>{}};
 try{
  await act(async()=>root.render(<ForgeThemeProvider themeId="design-system-2" mode={mode}><ForgeThemeBoundary>
   <Toolbar context={context} toolbarItems={[{id:'unavailable',label:'New record',disabled:true,tooltip:'Creation is unavailable.'}]}/>
   <button aria-label="Next action">Next action</button>
  </ForgeThemeBoundary></ForgeThemeProvider>));
  const shell=host.querySelector('.forge-disabled-action-shell'),next=host.querySelector('[aria-label="Next action"]');
  await act(async()=>{shell.click();shell.focus();await new Promise(resolve=>setTimeout(resolve,40));});
  expect(shell.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(shell);
  expect(host.querySelector('[aria-label="New record"]').disabled).toBe(true);
  await act(async()=>{next.focus();await new Promise(resolve=>setTimeout(resolve,40));});
  expect(document.activeElement).toBe(next);
  await act(async()=>{shell.focus();shell.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));});
  expect(shell.getAttribute('aria-expanded')).toBe('false');
 }finally{await act(async()=>root.unmount());host.remove();}
});
