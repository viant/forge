import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import Chart from './Chart.jsx';
import fixture from '../../doc/examples/categorical-heatmap.json';
it('renders automatic domains consistently after values change and for constant or missing data',async()=>{
 const {default:CategoricalHeatmap}=await import('./CategoricalHeatmap.jsx');
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const config={rowField:'row',columnField:'column',valueField:'value',rowCategories:['A'],columnCategories:['X','Y'],colorScale:{type:'sequential',domain:'auto',colors:['#000000','#ffffff']}};
 try {
  for(const values of [[2,8],[200,800],[0,0],[null,null]]) {
   await act(async()=>root.render(<CategoricalHeatmap config={config} rows={values.map((value,i)=>({row:'A',column:i?'Y':'X',value}))} width={390}/>));
   const cells=[...host.querySelectorAll('[data-cell]')];
   expect(cells).toHaveLength(2);
   expect(host.innerHTML).not.toContain('NaN');
   expect(cells.map(cell=>cell.querySelector('rect').getAttribute('fill'))).toEqual(values[0]===null?['#eeeeee','#eeeeee']:values[0]===0?['#808080','#808080']:['#000000','#ffffff']);
  }
 } finally {await act(async()=>root.unmount());host.remove();}
});
import {buildExplicitReportBuilderChartContainer} from './dashboard/reportBuilderUtils.js';
it('renders the actual Chart matrix, keyboard coordinates, no-data and complete table',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 const context={signals:{collection:{value:fixture.rows},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 const container={id:'matrix',...buildExplicitReportBuilderChartContainer({}, {}, {},fixture.chartSpec)};
 try{
  await act(async()=>root.render(<Chart container={container} context={context} onDatumSelect={onSelect}/>));
  const cells=host.querySelectorAll('[data-cell]');expect(cells.length).toBe(9);
  expect(cells[2].getAttribute('aria-label')).toBe('Monday, Evening: 0');expect(cells[4].getAttribute('aria-label')).toBe('Tuesday, Afternoon: No data');
  await act(async()=>cells[2].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  expect(onSelect.mock.calls[0][0]).toMatchObject({rowValue:'Monday',columnValue:'Evening',row:{occupiedSeats:0}});
  await act(async()=>cells[4].dispatchEvent(new MouseEvent('click',{bubbles:true})));expect(onSelect).toHaveBeenCalledTimes(1);
  const table=[...host.querySelectorAll('[role="tab"]')].find(b=>b.textContent==='Table');expect(table).toBeTruthy();
  await act(async()=>table.click());expect(host.textContent).toContain('weekday');expect(host.textContent).toContain('slot');expect(host.textContent).toContain('occupiedSeats');
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('keeps arrow edges bounded, roves one tab stop, names the chart and renders empty axes',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const container={id:'matrix-edges',title:'Workspace occupancy',...buildExplicitReportBuilderChartContainer({}, {}, {},fixture.chartSpec)};
 const context={signals:{collection:{value:[]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 try{
  await act(async()=>root.render(<Chart container={container} context={context}/>));
  expect(host.querySelector('svg[aria-label="Workspace occupancy"]')).toBeTruthy();
  const cells=host.querySelectorAll('[data-cell]');expect(cells.length).toBe(9);
  expect([...cells].every(cell=>cell.getAttribute('aria-label').endsWith('No data'))).toBe(true);
  expect(host.querySelectorAll('[data-cell][tabindex="0"]').length).toBe(1);
  for(const [index,key,expected] of [[6,'ArrowDown',6],[1,'ArrowUp',1],[2,'ArrowRight',2],[3,'ArrowLeft',3],[1,'ArrowDown',4],[4,'ArrowRight',5],[5,'Home',0],[0,'End',8]]) {
   await act(async()=>{cells[index].focus();cells[index].dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));});
   expect(document.activeElement).toBe(cells[expected]);
   expect(host.querySelectorAll('[data-cell][tabindex="0"]').length).toBe(1);
   expect(cells[expected].getAttribute('tabindex')).toBe('0');
  }
  await act(async()=>root.render(<Chart container={{...container,chart:{type:'heatmap'}}} context={context}/>));
  expect(host.querySelector('[role="alert"]').textContent).toContain('Heatmap configuration is required');
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('keeps a compact seven by four matrix readable with all keyboard/click coordinates',async()=>{
 const {default:CategoricalHeatmap}=await import('./CategoricalHeatmap.jsx');
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 const config=fixture.compact.chartSpec.heatmap;
 const rows=config.rowCategories.flatMap((segment,r)=>config.columnCategories.map((category,c)=>({segment,category,amount:123456+r*7+c})));
 try {
  for(const width of [390,768]) {
   await act(async()=>root.render(<CategoricalHeatmap config={config} rows={rows} width={width} onSelect={onSelect}/>));
   const svg=host.querySelector('svg'),cells=host.querySelectorAll('[data-cell]');
   expect(Number(svg.getAttribute('width'))).toBeLessThanOrEqual(Math.max(width,620));
   expect(cells.length).toBe(28);
   for(const [index,cell] of [...cells].entries()) {
    expect(cell.textContent).toContain(String(rows[index].amount));
    await act(async()=>cell.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    expect(onSelect.mock.calls.at(-1)[0].row).toEqual(rows[index]);
   }
   await act(async()=>cells[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true})));
   expect(document.activeElement).toBe(cells[27]);
   expect(host.querySelectorAll('[data-cell][tabindex="0"]').length).toBe(1);
   await act(async()=>cells[27].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
   expect(onSelect.mock.calls.at(-1)[0].row).toEqual(rows[27]);
  }
 } finally {await act(async()=>root.unmount());host.remove();}
});
it('formats measured labels and legend while UI selection retains precise quantities',async()=>{
 const {default:CategoricalHeatmap}=await import('./CategoricalHeatmap.jsx');
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 const config={rowField:'row',columnField:'column',valueField:'value',rowCategories:['A'],columnCategories:['X','Y'],colorScale:{type:'sequential',domain:'auto',colors:['#000000','#ffffff']},format:{decimals:2}};
 const rows=[{row:'A',column:'X',value:8/3},{row:'A',column:'Y',value:2.671}];
 try {
  await act(async()=>root.render(<CategoricalHeatmap config={config} rows={rows} width={390} onSelect={onSelect}/>));
  const cells=[...host.querySelectorAll('[data-cell]')];
  expect(cells.map(cell=>cell.getAttribute('aria-label'))).toEqual(['A, X: 2.67','A, Y: 2.67']);
  expect(cells.map(cell=>cell.querySelector('rect').getAttribute('fill'))).toEqual(['#000000','#ffffff']);
  expect([...host.querySelectorAll('text')].filter(text=>text.textContent==='2.67')).toHaveLength(4);
  await act(async()=>cells[0].dispatchEvent(new MouseEvent('click',{bubbles:true})));
  await act(async()=>cells[1].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  expect(onSelect.mock.calls.map(call=>call[0].row)).toEqual(rows);
  expect(onSelect.mock.calls.map(call=>call[0].selectionRows)).toEqual(rows.map(row=>[row]));
 } finally {await act(async()=>root.unmount());host.remove();}
});
