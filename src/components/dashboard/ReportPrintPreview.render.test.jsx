import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import fs from 'node:fs';
vi.mock('@blueprintjs/core',async()=>({
 ...(await vi.importActual('@blueprintjs/core')),
 Card:({children,elevation,...props})=><div {...props}>{children}</div>,
 Button:({children,...props})=><button {...props}>{children}</button>,
 HTMLSelect:({options,...props})=><select {...props}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>,
}));
import ReportPrintPreview from './ReportPrintPreview.jsx';
const fixture=JSON.parse(fs.readFileSync('src/reporting/fixtures/ordinary-mcp-widgets-report-print.v1.json','utf8'));
it('navigates a large canonical model without mounting all pages or changing geometry',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const model=structuredClone(fixture);model.pages=Array.from({length:61},(_,index)=>({...structuredClone(fixture.pages[0]),number:index+1}));
 const host=document.createElement('div'),root=createRoot(host);
 try{
  await act(async()=>root.render(<ReportPrintPreview reportPrint={model}/>));
  expect(host.querySelectorAll('figure')).toHaveLength(1);expect(host.querySelectorAll('option')).toHaveLength(61);
  expect(host.querySelector('svg[role=img]').getAttribute('viewBox')).toBe(`0 0 ${model.pageGeometry.width} ${model.pageGeometry.height}`);
  expect(host.querySelector('[aria-label="Previous print page"]').disabled).toBe(true);
  const select=host.querySelector('select');await act(async()=>{select.value='60';select.dispatchEvent(new Event('change',{bubbles:true}))});
  expect(host.querySelector('figcaption').textContent).toBe('Page 61');expect(host.querySelector('[aria-label="Next print page"]').disabled).toBe(true);
  expect(host.querySelectorAll('figure')).toHaveLength(1);
  await act(async()=>host.querySelector('[aria-label="Previous print page"]').click());expect(host.querySelector('figcaption').textContent).toBe('Page 60');
  const replacement=structuredClone(model);replacement.title='Different authorized print';
  await act(async()=>root.render(<ReportPrintPreview reportPrint={replacement}/>));expect(host.querySelector('figcaption').textContent).toBe('Page 1');
 }finally{await act(async()=>root.unmount())}
});


it('shows the same bounded preview and disabled pagination while preparing without a fabricated page',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div'),root=createRoot(host);
 try{
  await act(async()=>root.render(<ReportPrintPreview loading/>));
  expect(host.querySelector('.forge-report-print-preview').getAttribute('aria-busy')).toBe('true');
  expect(host.textContent).toContain('Preparing print preview');expect(host.querySelectorAll('figure')).toHaveLength(0);
  expect(host.querySelector('.soft-skeleton')).toBeTruthy();expect(host.querySelector('select').disabled).toBe(true);
  expect(host.querySelector('[aria-label="Next print page"]').disabled).toBe(true);
  await act(async()=>root.render(<ReportPrintPreview reportPrint={fixture}/>));
  expect(host.querySelectorAll('figure')).toHaveLength(1);expect(host.querySelector('select').disabled).toBe(false);
  const fit=[...host.querySelectorAll('button')].find(button=>button.textContent==='Actual size');await act(async()=>fit.click());
  expect(host.querySelector('figure').style.width).toBe(`${fixture.pageGeometry.width}px`);
 }finally{await act(async()=>root.unmount());}
});


it('honors the existing declared print font without changing the canonical model or page geometry',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const model=structuredClone(fixture);
 const first=[...model.pages[0].headerElements,...model.pages[0].elements].find(element=>element.kind==='text');
 first.fontFamily='Georgia, serif';
 const before=JSON.stringify(model),host=document.createElement('div'),root=createRoot(host);
 try{
  await act(async()=>root.render(<ReportPrintPreview reportPrint={model}/>));
  const text=[...host.querySelectorAll('div')].find(element=>element.style.fontFamily==='Georgia, serif');
  expect(text).toBeDefined();
  expect(text.textContent).toBe(first.text.trim());
  expect(text.style.fontFamily).toBe('Georgia, serif');
  expect(text.style.fontVariantNumeric).toBe('tabular-nums');
  expect(JSON.stringify(model)).toBe(before);
  expect(host.querySelector('svg[role="img"]').getAttribute('viewBox')).toBe(`0 0 ${model.pageGeometry.width} ${model.pageGeometry.height}`);
 }finally{await act(async()=>root.unmount());}
});


// Independently authored synthetic primitives; no customer report captures.
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
import {printPreviewHeaderAlignment,printPreviewPaint,printPreviewTextStyle,readPrintPreviewAppearance,stylePrintPreviewSvg} from './printPreviewAppearance.js';
it('styles native paper, table cells and isolated charts through existing roles without changing source data or paths',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const font={family:'Sample Sans',format:'woff2',weight:400,style:'normal',data:btoa('wOF2synthetic')};
 const chart='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><path d="M10 60L100 20" stroke="#137cbd" stroke-width="2"/><path d="M10 61L100 21" stroke="#123abc"/><text x="8" y="72" font-size="10" fill="#667085">Q1</text></svg>';
 const model=structuredClone(fixture),elements=model.pages[0].elements;
 const numeric=elements.find(e=>e.kind==='tableCellText'&&e.align==='right');numeric.format='currency2';
 elements.push({id:'synthetic-chart',kind:'svg',box:{x:36,y:250,width:120,height:80},svg:chart});
 const before=JSON.stringify(model),host=document.createElement('div'),root=createRoot(host);document.body.append(host);
 const view=(mode,themeId='synthetic')=><ForgeThemeProvider themeId={themeId} mode={mode} fonts={[font]}><ReportPrintPreview reportPrint={model}/></ForgeThemeProvider>;
 try{
  await act(async()=>root.render(view('dark')));
  const paper=host.querySelector('[data-forge-window-key="print-preview-paper"]');
  expect(paper.dataset.forgeColorMode).toBe('light');expect(paper.dataset.forgeTheme).toBe('synthetic');
  const rect=host.querySelector('rect');expect(rect.getAttribute('fill')).toContain('--forge-table-header-surface');
  const cell=[...host.querySelectorAll('div')].find(el=>el.textContent===String(numeric.text).trim());
  expect(cell.style.fontFamily).toContain('--forge-type-metric-family');expect(cell.style.textAlign).toBe('right');
  const header=[...host.querySelectorAll('div')].find(el=>el.textContent==='Spend');expect(header.style.textAlign).toBe('right');
  for(const [mode,theme] of [['light','synthetic'],['dark','another-workspace']]){
   await act(async()=>root.render(view(mode,theme)));
   expect(host.querySelector('[data-forge-window-key="print-preview-paper"]').dataset.forgeTheme).toBe(theme);
   expect(host.querySelectorAll('figure')).toHaveLength(1);expect(JSON.stringify(model)).toBe(before);
  }
  const source=document.createElement('div');source.style.setProperty('--forge-font-family','"Sample Sans", sans-serif');
  source.style.setProperty('--forge-chart-series-1','#abcdef');source.style.setProperty('--forge-chart-grid','#eeeeee');document.body.append(source);
  try{
   const appearance=readPrintPreviewAppearance(source,[font]);
   const styled=stylePrintPreviewSvg(chart,appearance,document),svg=new DOMParser().parseFromString(styled,'image/svg+xml');
   expect(appearance.fontCSS).toContain('@font-face');expect(appearance.fontCSS).toContain('Sample Sans');
   expect(svg.documentElement.getAttribute('viewBox')).toBe('0 0 120 80');
   expect(svg.querySelector('path').getAttribute('d')).toBe('M10 60L100 20');
   expect(svg.querySelector('path').getAttribute('stroke')).toContain('--forge-chart-series-1');
   expect(svg.querySelectorAll('path')[1].getAttribute('stroke')).toBe('#123abc');
   expect(svg.querySelector('text').textContent).toBe('Q1');
   const custom=stylePrintPreviewSvg('<svg xmlns="http://www.w3.org/2000/svg" font-family="Georgia"><g font-family="serif"><text font-size="10">Label</text></g></svg>',appearance,document);
   const authored=new DOMParser().parseFromString(custom,'image/svg+xml');expect(authored.documentElement.getAttribute('font-family')).toBe('Georgia');expect(authored.documentElement.style.fontFamily).toBe('');expect(authored.querySelector('text').style.fontFamily).toBe('');expect(svg.querySelector('style').textContent).toContain('data:font/woff2;base64,');
   expect(stylePrintPreviewSvg('<bad',appearance,document)).toBe('<bad');
  }finally{source.remove();}
  expect(host.querySelector('image').getAttribute('href')).toMatch(/^data:image\/svg\+xml/);
  expect(host.querySelector('script,iframe')).toBeNull();expect(chart).not.toContain('@font-face');
 }finally{await act(async()=>root.unmount());host.remove();}
});
it('keeps authored custom fonts, colors, text alignment and nonnumeric identifiers',()=>{
 expect(printPreviewPaint('#123abc')).toBe('#123abc');
 const e={kind:'tableCellText',text:'123',format:'id',fontFamily:'Georgia, serif',align:'center',color:'#123abc',fontSize:9};
 expect(printPreviewTextStyle(e)).toMatchObject({fontFamily:'Georgia, serif',textAlign:'center',color:'#123abc'});
 expect(printPreviewTextStyle({...e,fontFamily:undefined}).fontFamily).toContain('--forge-type-body-family');
 const header={kind:'text',align:'center',box:{x:0,y:0,width:100,height:20}};
 expect(printPreviewHeaderAlignment(header,[])).toBe('center');
});
