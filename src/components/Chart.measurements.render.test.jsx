import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import Chart from './Chart.jsx';
import {ForgeThemeProvider} from './ThemeBoundary.jsx';

it('keeps unavailable measurements distinct from genuine zero and formats fractional rates',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const width=vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(600);
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(320);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const container={id:'rates',kind:'dashboard.chart',dataSourceRef:'daily',chart:{type:'line',xAxis:{dataKey:'date'},yAxis:{format:'percentFraction2'},series:{values:[{value:'rate',label:'Rate',format:'percentFraction2'}]}}};
 const render=async value=>{const context={identity:{dataSourceRef:'daily'},signals:{collection:{value:[{date:'2026-01-01',rate:value}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};await act(async()=>{root.render(<Chart container={container} context={context}/>);for(let i=0;i<20;i++)await Promise.resolve();});};
 try{
  await render(null);
  expect(host.textContent).toContain('No data for the selected period');
  expect(host.textContent).not.toContain('All values are zero');
  await render(0);
  expect(host.textContent).toContain('All values are zero');
  await render(.0065);
  expect(host.textContent).not.toContain('All values are zero');
  expect(host.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value').length).toBeGreaterThan(0);
  expect([...host.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')].every(n=>n.textContent.endsWith('%'))).toBe(true);
 }finally{await act(async()=>root.unmount());host.remove();width.mockRestore();height.mockRestore();}
});

it('switches primary and secondary metrics through shared native controls',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const width=vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(600);
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(320);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const changed=vi.fn();
 const options=[{value:'spend',label:'Spend',format:'currency2'},{value:'count',label:'Impressions',format:'compactNumber'},{value:'rate',label:'Rate',format:'percentFraction2'}];
 const container={id:'metrics',dataSourceRef:'daily',chart:{type:'line',xAxis:{dataKey:'day'},series:{values:options},metricSelection:{primaryField:'spend',secondaryField:'rate'}}};
 const context={identity:{dataSourceRef:'daily'},signals:{collection:{value:[{day:'one',spend:10,count:100,rate:.1},{day:'two',spend:20,count:200,rate:.2}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 try{
  await act(async()=>{root.render(<Chart container={container} context={context} onMetricSelectionChange={changed}/>);});
  const primary=host.querySelector('select[aria-label="Primary metric"]'),secondary=host.querySelector('select[aria-label="Secondary metric"]');
  expect(primary.value).toBe('spend');expect(secondary.value).toBe('rate');
  expect([...primary.options].some(o=>o.value==='rate')).toBe(false);
  await act(async()=>{primary.value='count';primary.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(changed).toHaveBeenLastCalledWith({primaryField:'count',secondaryField:'rate'});
  expect(primary.value).toBe('count');expect(host.querySelectorAll('.recharts-yAxis').length).toBe(2);
  await act(async()=>{secondary.value='';secondary.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(changed).toHaveBeenLastCalledWith({primaryField:'count',secondaryField:''});
  expect(host.querySelectorAll('.recharts-yAxis').length).toBe(1);
 }finally{await act(async()=>root.unmount());host.remove();width.mockRestore();height.mockRestore();}
});

it('switches horizontal primary metrics, formats its value axis and preserves table columns',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const width=vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(600);
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(320);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const changed=vi.fn();
 const options=[{value:'amount',label:'Amount',format:'currency2'},{value:'count',label:'Count',format:'compactNumber'},{value:'rate',label:'Rate',format:'percentFraction2'}];
 const container={id:'metrics',dataSourceRef:'daily',chart:{type:'horizontal_bar',xAxis:{dataKey:'day'},series:{values:options.map(option=>({...option,type:'horizontal_bar'}))},metricSelection:{primaryField:'amount',secondaryField:''}}};
 const context={identity:{dataSourceRef:'daily'},signals:{collection:{value:[{day:'one',amount:10,count:100,rate:.1},{day:'two',amount:20,count:200,rate:.2}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 try{
  await act(async()=>{root.render(<Chart container={container} context={context} onMetricSelectionChange={changed}/>);});
  const primary=host.querySelector('select[aria-label="Primary metric"]'),secondary=host.querySelector('select[aria-label="Secondary metric"]');
  expect(primary.value).toBe('amount');expect(secondary).toBeNull();
  expect([...primary.options].map(o=>o.value)).toEqual(['amount','count','rate']);
  expect(host.querySelectorAll('.recharts-xAxis').length).toBe(1);
  for(const field of ['count','rate','amount']) {
   await act(async()=>{primary.value=field;primary.dispatchEvent(new Event('change',{bubbles:true}));});
   expect(changed).toHaveBeenLastCalledWith({primaryField:field,secondaryField:''});
   expect(host.querySelectorAll('.recharts-xAxis').length).toBe(1);
   const labels=[...host.querySelectorAll('.recharts-xAxis .recharts-cartesian-axis-tick-value')].map(node=>node.textContent);
   expect(labels.length).toBeGreaterThan(0);
   if(field==='rate')expect(labels.every(label=>label.endsWith('%'))).toBe(true);
   if(field==='amount')expect(labels.some(label=>label.includes('$'))).toBe(true);
  }
  await act(async()=>[...host.querySelectorAll('[role="tab"]')].find(button=>button.textContent==='Table').click());
  expect([...host.querySelectorAll('th')].map(node=>node.textContent)).toEqual(['Date','Amount']);
  expect(host.querySelector('table').textContent).toContain('$10.00');
 }finally{await act(async()=>root.unmount());host.remove();width.mockRestore();height.mockRestore();}
});

it('gates chart/table switching independently and returns to chart when disabled',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const width=vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(600);
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(320);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const container={id:'switch-gate',dataSourceRef:'daily',chart:{type:'line',xAxis:{dataKey:'day'},series:{values:[{value:'count',label:'Count'}]}}};
 const context={identity:{dataSourceRef:'daily'},signals:{collection:{value:[{day:12345,count:12000},{day:'two',count:2000}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 const render=async(allowTableSwitch,showControls=true,appearance,embedded=false)=>act(async()=>root.render(<Chart
  container={{...container,chart:{...container.chart,appearance}}} context={context} embedded={embedded} allowTableSwitch={allowTableSwitch} showControls={showControls}/>));
 const viewTab=name=>[...host.querySelectorAll('[role="tab"]')].find(b=>b.textContent===name);
 try{
  await render(false);expect(viewTab('Table')).toBeUndefined();
  await render(true,false);expect(viewTab('Table')).toBeTruthy();
  await act(async()=>viewTab('Table').click());expect(host.querySelector('.forge-chart-table')).toBeTruthy();
  expect(host.querySelector('[data-forge-part="chart-viewport"]').getAttribute('aria-hidden')).toBe('true');
  expect(host.querySelector('[data-forge-part="chart-viewport"]').hasAttribute('inert')).toBe(true);
  await render(false,false);expect(viewTab('Table')).toBeUndefined();expect(host.querySelector('table')).toBeNull();
  await render(true,false,undefined,true);expect(viewTab('Table')).toBeUndefined();
  await render(true,false,'document',true);
  const tab = name => [...host.querySelectorAll('[role="tab"]')].find(node => node.textContent === name);
  const currentPanel = () => host.querySelector('[role="tabpanel"][aria-hidden="false"]');
  expect(tab('Chart').getAttribute('aria-selected')).toBe('true');
  expect(tab('Chart').getAttribute('aria-controls')).toBe(currentPanel().id);
  await act(async()=>tab('Table').click());
  expect(tab('Table').getAttribute('aria-selected')).toBe('true');
  expect(currentPanel().getAttribute('aria-labelledby')).toBe(tab('Table').id);
  const documentTable=host.querySelector('.forge-document-table-wrap .forge-document-table');
  expect(documentTable.querySelector('tbody td').textContent).toBe('12345');
  expect(documentTable.textContent).toContain('12,000');
  await act(async()=>documentTable.querySelector('button[aria-label="Sort by Count"]').click());
  expect(documentTable.querySelector('tbody tr').textContent).toContain('2,000');
  await act(async()=>tab('Chart').click());
  expect(host.querySelector('table')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();width.mockRestore();height.mockRestore();}
});

it('keeps horizontal chart sizing stable across its own percentage breakpoint',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const previousObserver=globalThis.ResizeObserver,observers=[];
 globalThis.ResizeObserver=class {
  constructor(callback){this.callback=callback;this.targets=new Set();observers.push(this);}
  observe(target){this.targets.add(target);}
  unobserve(target){this.targets.delete(target);}
  disconnect(){this.targets.clear();}
 };
 let availableWidth=566;
 const host=document.createElement('div');host.style.padding='0 16px';document.body.append(host);
 const width=vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockImplementation(function(){
  if(this===host)return availableWidth+32;
  if(this.matches('[data-forge-part="chart-viewport"]'))return Math.round(availableWidth*Number.parseFloat(this.parentElement.style.width)/100);
  return availableWidth;
 });
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(240);
 const root=createRoot(host);
 const container={id:'responsive-horizontal',dataSourceRef:'rows',chart:{type:'horizontal_bar',xAxis:{dataKey:'label'},series:{values:[{value:'amount',label:'Amount'}]}}};
 const context={identity:{dataSourceRef:'rows'},signals:{collection:{value:[{label:'Synthetic long category label',amount:12}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 const chart=()=>host.querySelector('[data-forge-chart-type]');
 const measure=async()=>act(async()=>{
  for(const observer of observers)if([...observer.targets].some(target=>target.matches('[data-forge-part="chart-viewport"]')))observer.callback([]);
 });
 try{
  await act(async()=>root.render(<Chart container={container} context={context}/>));
  const widths=[];
  for(let frame=0;frame<12;frame++){await measure();widths.push(chart().style.width);}
  expect(new Set(widths)).toEqual(new Set(['85%']));
  expect(observers.some(observer=>observer.targets.has(host))).toBe(true);
  availableWidth=420;await measure();await measure();expect(chart().style.width).toBe('100%');
  availableWidth=566;await measure();await measure();expect(chart().style.width).toBe('85%');
 }finally{
  await act(async()=>root.unmount());host.remove();width.mockRestore();height.mockRestore();globalThis.ResizeObserver=previousObserver;
 }
});


it.each(['light', 'dark'])('uses the shared empty chart instead of a blank plot and ready legend in %s', async mode => {
 globalThis.IS_REACT_ACT_ENVIRONMENT = true;
 const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(700);
 const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
 const host = document.createElement('div'); document.body.append(host);
 const root = createRoot(host);
 const container = {id:'empty-state',title:'Results by category',dataSourceRef:'sample',chart:{
  type:'bar',appearance:'document',height:600,xAxis:{dataKey:'category'},
  series:{values:[{value:'count',label:'Count'},{value:'amount',label:'Amount'}]},
 }};
 const render = rows => root.render(<ForgeThemeProvider themeId="synthetic-contrast" componentSystem="shared" mode={mode}>
  <Chart container={container} context={{identity:{dataSourceRef:'sample'},signals:{collection:{value:rows},control:{value:{}},metrics:{value:{}}}}} showControls={false}/>
 </ForgeThemeProvider>);
 try {
  await act(async () => render([]));
  expect(host.querySelector('.forge-chart-empty-plot svg')).toBeTruthy();
  expect(host.querySelector('.forge-chart-empty [role="status"]')?.textContent).toContain('No data for the selected period.');
  expect(host.querySelector('[data-forge-part="chart-viewport"]')).toBeNull();
  expect(host.querySelector('.forge-chart-document-legend')).toBeNull();
  expect(host.querySelector('[data-chart-skeleton]')).toBeNull();
  await act(async () => render([{category:'First',count:4,amount:8}]));
  expect(host.querySelector('.forge-chart-empty')).toBeNull();
  expect(host.querySelector('.recharts-surface')).toBeTruthy();
  expect(host.querySelector('.forge-chart-document-legend')).toBeTruthy();
 } finally {
  await act(async () => root.unmount()); host.remove(); width.mockRestore(); height.mockRestore();
 }
});
