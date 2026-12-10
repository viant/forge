// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it} from 'vitest';
import {signal} from '@preact/signals-react';
import DashboardTableContent from './DashboardTableContent.jsx';
import {ForgeThemeProvider, ForgeThemeBoundary} from '../ThemeBoundary.jsx';

it('keeps compound identity columns in source order through sorting with one frozen leading column',async()=>{
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 // Independently invented data; identifiers are print anchors, not pinning instructions.
 const rows=[{teamName:'Cedar',teamId:20,itemName:'North',itemId:2},{teamName:'Birch',teamId:10,itemName:'South',itemId:1}];
 const columns=[{key:'teamName',label:'Team'},{key:'teamId',label:'Team ID',rowIdentity:true},{key:'itemName',label:'Item'},{key:'itemId',label:'Item ID',rowIdentity:true}];
 const context={signals:{collection:{value:rows},control:{value:{loading:false,error:null}},selection:{value:null}},identity:{dataSourceRef:'compound-identities'}};
 try{
  await act(async()=>root.render(<DashboardTableContent container={{id:'compound-identities',columns}} context={context}/>));
  const headers=[...host.querySelectorAll('thead th')];
  expect(headers.map(header=>header.textContent.trim())).toEqual(['Team','Team ID','Item','Item ID']);
  expect(headers.filter(header=>header.classList.contains('forge-table-frozen-identifier'))).toEqual([headers[0]]);
  expect([...host.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent))).toEqual([['Cedar','20','North','2'],['Birch','10','South','1']]);
  await act(async()=>host.querySelector('button[aria-label="Sort by Item ID"]').click());
  expect([...host.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent))).toEqual([['Birch','10','South','1'],['Cedar','20','North','2']]);
  for(const row of host.querySelectorAll('tbody tr'))expect([...row.cells].filter(cell=>cell.classList.contains('forge-table-frozen-identifier'))).toEqual([row.cells[0]]);
  await act(async()=>root.render(<DashboardTableContent container={{id:'compound-identities',columns:columns.map(column=>({...column,frozen:column.key==='itemName'}))}} context={context}/>));
  expect([...host.querySelectorAll('thead th button')].map(button=>button.getAttribute('aria-label'))).toEqual(['Sort by Item','Sort by Team','Sort by Team ID','Sort by Item ID']);
  expect(host.querySelector('thead th.forge-table-frozen-identifier')?.textContent.trim()).toBe('Item');
  expect([...host.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent))).toEqual([['South','Birch','10','1'],['North','Cedar','20','2']]);
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('restores table sort and filter when its report tab remounts',async()=>{
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const rows=[{name:'Cedar',value:1},{name:'Birch',value:99},{name:'Cedar',value:2}];
 const context={signals:{collection:{value:rows},control:{value:{loading:false,error:null}},selection:{value:null}},identity:{dataSourceRef:'restored'}};
 const changes=[];
 try{
  await act(async()=>root.render(<DashboardTableContent container={{id:'restored',quickFilter:true,columns:[{key:'name',label:'Name'},{key:'value',label:'Value'}]}} context={context} initialPresentationState={{filter:'Cedar',sort:{key:'value',direction:'desc'}}} onPresentationStateChange={state=>changes.push(state)}/>));
  expect([...host.querySelectorAll('tbody tr')].map(row=>row.cells[1].textContent)).toEqual(['2','1']);
  expect(host.querySelector('input[placeholder="Quick filter rows..."]').value).toBe('Cedar');
  expect(changes.at(-1).sort).toMatchObject({key:'value',direction:'desc'});
  expect(changes.at(-1).filter).toBe('Cedar');
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('sorts through a focusable header button and reports the current direction',async()=>{
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const context={signals:{collection:{value:[{campaign:'Beta'},{campaign:'Alpha'}]},control:{value:{loading:false,error:null}},selection:{value:null}},identity:{dataSourceRef:'campaigns'}};
 try{
  await act(async()=>root.render(<DashboardTableContent container={{id:'campaigns',columns:[{key:'campaign',label:'Campaign'}]}} context={context}/>));
  const button=host.querySelector('button[aria-label="Sort by Campaign"]');
  expect(button?.type).toBe('button');
  const header=button.closest('th');
  expect(header.getAttribute('aria-sort')).toBe('none');
  expect(button.querySelector('[aria-hidden="true"]')).toBeTruthy();
  button.focus();expect(document.activeElement).toBe(button);
  await act(async()=>button.click());
  expect(header.getAttribute('aria-sort')).toBe('ascending');
  expect([...host.querySelectorAll('tbody tr')].map(row=>row.cells[0].textContent)).toEqual(['Alpha','Beta']);
  await act(async()=>button.click());
  expect(header.getAttribute('aria-sort')).toBe('descending');
  expect([...host.querySelectorAll('tbody tr')].map(row=>row.cells[0].textContent)).toEqual(['Beta','Alpha']);
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('sorts all admitted local rows before a five-row preview limit and local paging',async()=>{
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const collection=[65,66,67,68,69,2,1,3,99,98].map(value=>({publisher:`P${String(value).padStart(3,'0')}`}));
 const context={signals:{collection:{value:collection},control:{value:{loading:false,error:null}},selection:{value:null}},identity:{dataSourceRef:'publishers'}};
 const container={id:'publishers',columns:[{key:'publisher',label:'Publisher'}],quickFilter:true,limit:5,paging:{enabled:true,size:2,rangeLabel:'complete'}};
 const visible=()=>[...host.querySelectorAll('tbody tr')].map(row=>row.cells[0].textContent);
 try{
  await act(async()=>root.render(<DashboardTableContent container={container} context={context}/>));
  const sort=host.querySelector('button[aria-label="Sort by Publisher"]');
  expect(visible()).toEqual(['P065','P066']);
  await act(async()=>sort.click());
  expect(visible()).toEqual(['P001','P002']);
  expect(host.textContent).toContain('Rows 1–2 of 5');
  await act(async()=>host.querySelector('.forge-dashboard-table-pager button:last-child').click());
  expect(visible()).toEqual(['P003','P065']);
  await act(async()=>sort.click());
  expect(visible()).toEqual(['P099','P098']);
  expect(host.querySelector('.forge-dashboard-table-pager button:first-child').disabled).toBe(true);
  const search=host.querySelector('input[placeholder="Quick filter rows..."]');
  await act(async()=>{const nativeSetter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;nativeSetter.call(search,'P00');search.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(visible()).toEqual(['P003','P002']);
  expect(host.textContent).toContain('Rows 1–2 of 3');
 }finally{await act(async()=>root.unmount());host.remove();}
});

it.each([
 ['large identifiers',{},[{id:'larger',value:'9007199254740993'},{id:'missing',value:null},{id:'smaller',value:'9007199254740992'}],['smaller','larger','missing'],['larger','smaller','missing']],
 ['number',{type:'number'},[{id:'zero',value:0},{id:'missing',value:null},{id:'measured',value:294}],['zero','measured','missing'],['measured','zero','missing']],
 ['date',{format:'date'},[{id:'missing',value:null},{id:'later',value:'2026-10-23'},{id:'invalid',value:'invalid-date'},{id:'earlier',value:'2025-01-02'}],['earlier','later','missing','invalid'],['later','earlier','missing','invalid']],
])('keeps missing %s observations last through actual ascending and descending header clicks',async(_kind,column,collection,ascending,descending)=>{
 const host=document.createElement('div');document.body.append(host);
 const root=createRoot(host);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const context={signals:{collection:{value:collection},control:{value:{loading:false,error:null}},selection:{value:null}},identity:{dataSourceRef:'missing-observations'}};
 const container={id:'missing-observations',columns:[{key:'id',label:'ID'},{key:'value',label:'Value',...column}]};
 const visible=()=>[...host.querySelectorAll('tbody tr')].map(row=>row.cells[0].textContent);
 try{
  await act(async()=>root.render(<DashboardTableContent container={container} context={context}/>));
  const sort=host.querySelector('button[aria-label="Sort by Value"]');
  await act(async()=>sort.click());
  expect(visible()).toEqual(ascending);
  await act(async()=>sort.click());
  expect(visible()).toEqual(descending);
 }finally{await act(async()=>root.unmount());host.remove();}
});

it('shows document table loading, error and empty states without cached rows or selection controls', async () => {
 const host=document.createElement('div');
 document.body.append(host);
 const root=createRoot(host);
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const collection=signal([{name:'Cached row',count:3}]);
 const control=signal({loading:true});
 const container={id:'table-states',tablePresentation:{variant:'document'},
  columns:[{key:'name',label:'Name'},{key:'count',label:'Count'}],quickFilter:true};
 const context={dataSource:{selectionMode:'multi'},signals:{collection,control,selection:signal({selection:[]})}};
 try {
  await act(async()=>root.render(<ForgeThemeProvider themeId="example-brand" componentSystem="shared"><ForgeThemeBoundary><DashboardTableContent container={container} context={context}/></ForgeThemeBoundary></ForgeThemeProvider>));
  expect(host.querySelector('[role=status]').textContent).toBe('Loading table…');
  expect(host.querySelectorAll('tbody .table-skeleton-row')).toHaveLength(4);
  expect(host.querySelectorAll('thead th')).toHaveLength(3);
  expect(host.querySelector('button,input')).toBeNull();
  expect(host.textContent).not.toContain('Cached row');

  await act(async()=>{control.value={loading:true,error:new Error('Connection unavailable')};});
  expect(host.querySelector('[role=alert]').textContent).toContain('Unable to load table');
  expect(host.querySelector('[role=alert]').textContent).toContain('Connection unavailable');
  expect(host.querySelector('table,input')).toBeNull();

  await act(async()=>{control.value={};collection.value=[];});
  expect(host.textContent).toContain('No rows to display');
  expect(host.querySelector('[role=alert],.table-skeleton-row')).toBeNull();

  await act(async()=>{collection.value=[{name:'Fresh row',count:5}];});
  expect(host.querySelector('tbody').textContent).toContain('Fresh row');
  expect(host.querySelector('tbody input[type=checkbox]')).not.toBeNull();
  const viewport=host.querySelector('.forge-scroll-area__viewport');
  expect(viewport.querySelector('tbody').textContent).toContain('Fresh row');
  expect(viewport.parentElement.querySelectorAll('[data-forge-scrollbar]')).toHaveLength(2);
  await act(async()=>root.render(<DashboardTableContent container={container} context={context}/>));
  expect(host.querySelector('.forge-scroll-area')).toBeNull();
  expect(host.querySelector('tbody').textContent).toContain('Fresh row');
 } finally {
  await act(async()=>root.unmount());
  host.remove();
 }
});
