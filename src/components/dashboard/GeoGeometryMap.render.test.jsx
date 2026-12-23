import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import GeoGeometryMap from './GeoGeometryMap.jsx';
import {buildReportFillGeoPayload} from '../../reporting/reportFillGeoPayload.js';
import fixture from '../../../doc/examples/campus-zone-geometry.json';
import ReportRuntime from './ReportRuntime.jsx';
import {renderToStaticMarkup} from 'react-dom/server';
import {DEFAULT_GEO_PALETTE} from './geoMapUtils.js';
import points from '../../../doc/examples/sensor-point-geometry.json';
import {buildReportPrintGeoSvg} from '../../reporting/reportPrintGeoSvg.js';
import categories from '../../../doc/examples/sensor-category-point-geometry.json';
it('selects every coincident categorical mark independently while callbacks retain location identity',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const geo=buildReportFillGeoPayload(categories.block,categories.rows);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 try {
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={geo} onSelect={onSelect}/>));
  const marks=[...host.querySelectorAll('[data-mark-id]')];
  expect(marks).toHaveLength(2);
  expect(marks.map(mark=>[mark.getAttribute('cx'),mark.getAttribute('cy')])).toEqual([['480','250'],['480','250']]);
  expect(marks.map(mark=>mark.getAttribute('fill'))).toEqual(['#336699','#cc6633']);
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={{...geo,regions:[...geo.regions].reverse()}} onSelect={onSelect}/>));
  expect([...host.querySelectorAll('[data-mark-id]')].map(mark=>mark.getAttribute('data-mark-id'))).toEqual(marks.map(mark=>mark.getAttribute('data-mark-id')));
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={geo} onSelect={onSelect}/>));
  const buttons=[...host.querySelectorAll('button')];expect(buttons).toHaveLength(3);
  for(const [index,button] of buttons.slice(1).entries()) {
   button.focus();expect(document.activeElement).toBe(button);
   await act(async()=>button.click());
   expect(onSelect.mock.calls.at(-1)[0]).toMatchObject({key:'North',seriesValue:['A','B'][index],rawValue:4,markId:geo.regions[index+1].markId});
   expect(host.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
   expect(button.getAttribute('aria-pressed')).toBe('true');
   expect(host.querySelector('[role=status]').textContent).toContain(`series ${['A','B'][index]}`);
  }
  await act(async()=>marks[0].dispatchEvent(new MouseEvent('click',{bubbles:true})));
  expect(onSelect.mock.calls.at(-1)[0].seriesValue).toBe('A');
  const withC=buildReportFillGeoPayload(categories.block,[...categories.rows,{location:'North',status:'C',count:2}]);
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={withC} onSelect={onSelect}/>));
  expect(host.querySelectorAll('[data-mark-id]')).toHaveLength(3);
  expect(host.querySelectorAll('button')).toHaveLength(4);
  expect(host.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
 } finally {await act(async()=>root.unmount());host.remove();}
});
it('paints larger colocated bubbles first in screen and print, retaining small hit targets and all controls',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const example=structuredClone(points);
 example.block.geo.geometry.features.find(f=>f.id==='B').geometry.coordinates=[2,6];
 example.rows.find(row=>row.sensorId==='F').observations=25;
 // An authored background appearing last must still paint beneath every point.
 example.block.geo.geometry.features.push(example.block.geo.geometry.features.shift());
 const geo=buildReportFillGeoPayload(example.block,example.rows);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 try {
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={geo} onSelect={onSelect}/>));
  const marks=[...host.querySelectorAll('[data-region-key]')];
  expect(marks.map(mark=>mark.getAttribute('data-region-key'))).toEqual(['plan','B','A','F','C','D','E']);
  const small=host.querySelector('[data-region-key="A"]'),large=host.querySelector('[data-region-key="B"]');
  expect(small.getAttribute('cx')).toBe(large.getAttribute('cx'));
  expect(small.getAttribute('cy')).toBe(large.getAttribute('cy'));
  expect(small.getAttribute('r')).toBe('16');expect(large.getAttribute('r')).toBe('32');
  const smallHit=small.parentElement.querySelector('circle[fill="transparent"]');
  await act(async()=>smallHit.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  expect(onSelect.mock.calls.at(-1)[0].key).toBe('A');
  expect(host.querySelector('[role=status]').textContent).toContain('Sensor A:');
  const buttons=[...host.querySelectorAll('button')];expect(buttons).toHaveLength(7);
  for (const [index,button] of buttons.entries()) {
   button.focus();expect(document.activeElement).toBe(button);
   await act(async()=>button.click());
   expect(onSelect.mock.calls.at(-1)[0].key).toBe(geo.regions[index].key);
   expect(host.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
  }
  const printed=document.createElement('div');printed.innerHTML=buildReportPrintGeoSvg({resolvedGeo:geo}).svg;
  expect([...printed.querySelector('svg').children].slice(0,7).map(mark=>mark.tagName)).toEqual(['path','circle','circle','circle','path','path','path']);
  expect([...printed.querySelectorAll('circle')].map(mark=>mark.getAttribute('r'))).toEqual(['32','16','16']);
 } finally {await act(async()=>root.unmount());host.remove();}
});
it('renders supplied point positions, truthful areas and exact inspection with one selection',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 const geo=buildReportFillGeoPayload(points.block,points.rows);
 try {
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={geo} onSelect={onSelect}/>));
  expect(host.querySelector('[data-region-key="A"]').getAttribute('r')).toBe('16');
  expect(host.querySelector('[data-region-key="B"]').getAttribute('r')).toBe('32');
  expect(host.querySelector('[data-region-key="A"]').parentElement.querySelector('title').textContent).toBe('Sensor A: -3; Observations: 25');
  expect(host.querySelector('[data-region-key="C"]').tagName).toBe('path');
  const buttons=[...host.querySelectorAll('button')];
  buttons[5].focus();expect(document.activeElement).toBe(buttons[5]);
  await act(async()=>buttons[5].click());
  expect(onSelect.mock.calls[0][0].symbol).toMatchObject({rawValue:null,radius:0,displayValue:'No row'});
  expect(host.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
  expect(host.querySelector('[role=status]').textContent).toBe('Sensor E: No row; Observations: No row');
  expect(host.querySelector('[data-selection-outline]').tagName).toBe('circle');
  expect(host.querySelector('[data-selection-outline]').getAttribute('cx')).toBe('480');
  expect(host.querySelector('svg').getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
 } finally {await act(async()=>root.unmount());host.remove();}
});
it('keeps finite extreme signed values on valid browser palette endpoints',()=>{
 const resolvedGeo=buildReportFillGeoPayload(fixture.block,[{zoneId:'North',utilization:-1e308},{zoneId:'East',utilization:1e308}]);
 const host=document.createElement('div');
 host.innerHTML=renderToStaticMarkup(<GeoGeometryMap resolvedGeo={resolvedGeo}/>);
 expect(host.querySelector('[data-region-key="North"]').getAttribute('fill')).toBe(DEFAULT_GEO_PALETTE[0]);
 expect(host.querySelector('[data-region-key="East"]').getAttribute('fill')).toBe(DEFAULT_GEO_PALETTE[4]);
 expect(host.innerHTML).not.toContain('undefined');expect(host.innerHTML).not.toContain('NaN');
});
it('uses generic geometry in actual report runtime in both appearances, including no rows',()=>{
 for (const example of [fixture, points]) {
 for (const appearance of [undefined, 'document']) {
  const resolvedGeo=buildReportFillGeoPayload(example.block,[]);
  const reportSpec={title:example.block.title,viewer:{appearance},blocks:[example.block],datasets:[{id:'primary',request:{}}]};
  const reportFill={diagnostics:[],datasets:[{id:'primary',rows:[],provenance:{rowCount:0,diagnostics:[]}}],blocks:[{...example.block,content:{geo:example.block.geo,rowCount:0,resolvedGeo}}]};
  const html=renderToStaticMarkup(<ReportRuntime reportSpec={reportSpec} reportFill={reportFill}/>);
  expect(html).toContain(`data-region-key="${resolvedGeo.geometry.features[0].key}"`);expect(html).toContain('No row');expect(html).not.toContain('No geo data.');
  if (example===points) expect(html).toContain('Sensor E: No row; Observations: No row');
 }
 }
});
it('renders shared paths and accessible region controls including null and absent rows',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),onSelect=vi.fn();
 const geo=buildReportFillGeoPayload(fixture.block,fixture.rows);
 try {
  await act(async()=>root.render(<GeoGeometryMap resolvedGeo={geo} title={fixture.block.title} onSelect={onSelect}/>));
  expect(host.querySelector('desc').textContent).toBe('Planar regions. Use the region buttons below the map to select any region, including small regions.');
  expect([...host.querySelectorAll('path[data-region-key]')].map(p=>p.getAttribute('d'))).toEqual(geo.geometry.features.map(f=>f.path));
  const buttons=[...host.querySelectorAll('button')];expect(buttons).toHaveLength(4);
  expect(buttons[1].textContent).toBe('East: 0.0%');expect(buttons[2].textContent).toBe('South: No value');
  await act(async()=>buttons[3].click());expect(onSelect.mock.calls[0][0]).toMatchObject({key:'West',rawValue:null,rowCount:0});
  expect(buttons[3].getAttribute('aria-pressed')).toBe('true');expect(host.querySelector('[role=status]').textContent).toBe('West: No row');
  const outline=host.querySelector('svg').lastElementChild;
  expect(outline.getAttribute('data-selection-outline')).toBe('true');
  expect(outline.getAttribute('d')).toBe(geo.geometry.features[3].path);
  expect(outline.getAttribute('fill')).toBe('none');
 } finally {await act(async()=>root.unmount());host.remove();}
});

it('renders observed device categories through ReportRuntime without a global distinct summary',()=>{
 const block=structuredClone(categories.block);block.geo.summary=false;block.geo.color.legendScope='observed';
 block.geo.color.rules.push(...Array.from({length:419},(_,i)=>({value:`unused-${i}`,color:'#778899',label:`Unused category ${i}`})));
 const geo=buildReportFillGeoPayload(block,categories.rows);
 const html=renderToStaticMarkup(<ReportRuntime reportSpec={{blocks:[],datasets:[]}} reportFill={{blocks:[{...block,content:{geo:block.geo,resolvedGeo:geo}}],datasets:[]}}/>);
 const host=document.createElement('div');host.innerHTML=html;
 expect(host.querySelectorAll('[data-mark-id]')).toHaveLength(2);
 expect(host.querySelectorAll('.forge-geometry-map-legend span')).toHaveLength(3);
 expect(host.textContent).not.toContain('Unused category');
 expect(host.textContent).not.toContain(' total');
 expect(host.textContent).toContain('series A: 4');
 expect(host.textContent).toContain('series B: 4');
});

it('uses the ranked world map with the full native dataset, a single footer and a focus tooltip', async () => {
 const rows = Object.entries({US: 34, CA: 28, GB: 22, AU: 19, DE: 14, JP: 12, BR: 10, FR: 8, MX: 5, NL: 3})
  .map(([country, observations]) => ({country, observations}));
 const block = {id:'countries',kind:'geoMapBlock',title:'Countries',datasetRef:'primary',geo:{
  shape:'world',presentation:'ranking',key:'country',metric:{key:'observations',label:'Observations',format:'number'},summary:false,
 }};
 const resolvedGeo = buildReportFillGeoPayload(block, rows);
 const reportSpec = {title:'Regions',blocks:[block],datasets:[{id:'primary',request:{}}]};
 const reportFill = {diagnostics:[],datasets:[{id:'primary',rows,provenance:{rowCount:rows.length,diagnostics:[]}}],
  blocks:[{...block,content:{geo:block.geo,rowCount:rows.length,resolvedGeo}}]};
 const host = document.createElement('div');
 document.body.append(host);
 const root = createRoot(host);
 try {
  await act(async () => root.render(<ReportRuntime reportSpec={reportSpec} reportFill={reportFill}/>));
  const map = host.querySelector('svg[aria-label="Countries"]');
  const footer = host.querySelector('.forge-report-world-map-footer');
  const controls = footer.querySelector('[aria-label="Map controls"]');
  const country = map.querySelector('[aria-label="United States: 34"]');
  const ranking = host.querySelector('.forge-chart-comparison-viewport');
  expect(ranking.getAttribute('aria-label')).toBe('Countries by Observations, 10 rows');
  expect(ranking.querySelectorAll('li')).toHaveLength(10);
  expect(ranking.textContent).toContain('Netherlands');
  expect(footer.querySelector('[aria-label="Map legend"]')).toBeTruthy();
  expect(map.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.textContent).not.toContain('Selected area');
  expect(host.getElementsByTagName('h3').length).toBeLessThan(4);
  const zoomOut = controls.querySelector('[aria-label="Zoom out map"]');
  const zoomIn = controls.querySelector('[aria-label="Zoom in map"]');
  const [reset] = [...controls.querySelectorAll('button')].filter(button => button.textContent === 'Reset map');
  expect(zoomOut.disabled).toBe(true);
  const initialViewBox = map.getAttribute('viewBox');
  await act(async () => zoomIn.click());
  expect(map.getAttribute('viewBox')).not.toBe(initialViewBox);
  await act(async () => map.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true})));
  await act(async () => reset.click());
  expect(map.getAttribute('viewBox')).toBe(initialViewBox);
  await act(async () => country.focus());
  expect(document.querySelector('[role="tooltip"]').textContent).toMatch(/United States.*Observations.*34/);
  await act(async () => country.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})));
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(document.activeElement).toBe(country);
  const legacy = {...block,geo:{...block.geo}};
  delete legacy.geo.presentation;
  const legacyGeo = buildReportFillGeoPayload(legacy, rows);
  expect(resolvedGeo).toEqual(legacyGeo);
  expect(buildReportPrintGeoSvg({resolvedGeo}).svg).toBe(buildReportPrintGeoSvg({resolvedGeo:legacyGeo}).svg);
 } finally {
  await act(async () => root.unmount());
  host.remove();
 }
});
