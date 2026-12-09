import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Card} from '@blueprintjs/core';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import ScrollArea from '../ScrollArea.jsx';
import Typography from '../Typography.jsx';
import SoftSkeleton,{SoftBlock} from '../SoftSkeleton.jsx';
import {ForgeThemeBoundary,ForgeThemeProvider,useForgeTheme} from '../ThemeBoundary.jsx';
import {resolveChartBarRadius} from '../chartData.js';
import {buildReportPrintPage,REPORT_PRINT_THEME} from '../../reporting/reportPrintModel.js';
import {printPreviewPaint,printPreviewHeaderAlignment,printPreviewTextStyle,readPrintPreviewAppearance,stylePrintPreviewSvg} from './printPreviewAppearance.js';
import './ReportPrintPreview.css';
const useClientLayoutEffect=typeof document==='undefined'?useEffect:useLayoutEffect;

function PrintChartImage({element,appearance,document}) {
 const source=useMemo(()=>document?stylePrintPreviewSvg(element.svg,appearance,document):element.svg,
  [element.svg,appearance,document]);
 return <image {...element.box} href={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source)}/>;
}
function PrintElement({element,appearance,document}) {
 const box=element.box;
 if(['text','tableCellText'].includes(element.kind))return <>
  {element.rowKey==='summary'&&<rect x={box.x-REPORT_PRINT_THEME.tableCellPaddingX} y={box.y-REPORT_PRINT_THEME.tableCellPaddingY}
   width={box.width+2*REPORT_PRINT_THEME.tableCellPaddingX} height={box.height+2*REPORT_PRINT_THEME.tableCellPaddingY}
   fill="var(--forge-table-header-surface, var(--forge-surface-subtle))"/>}
  <foreignObject {...box}><div xmlns="http://www.w3.org/1999/xhtml" style={printPreviewTextStyle(element)}>
   {element.textRuns?.length?element.textRuns.map((run,index)=><span key={index} style={{fontWeight:run.fontWeight}}>{run.text}</span>):element.text}
  </div></foreignObject>
 </>;
 if(element.kind==='line')return <line x1={box.x} y1={box.y} x2={box.x+box.width} y2={box.y+box.height}
  stroke={printPreviewPaint(element.strokeColor,REPORT_PRINT_THEME.titleColor)} strokeWidth={element.strokeWidth||1}
  strokeDasharray={element.strokeStyle==='dashed'?'4 3':element.strokeStyle==='dotted'?'1 2':undefined}/>;
 if(element.kind==='rect')return <rect {...box} rx={element.radius||0}
  style={element.radius===REPORT_PRINT_THEME.cardRadius?{rx:'calc(var(--forge-radius-surface, 12px) * .75)'}:undefined}
  fill={printPreviewPaint(element.fillColor)} stroke={printPreviewPaint(element.strokeColor)} strokeWidth={element.strokeWidth||0}/>;
 if(element.kind==='tableCellDataBar')return <rect {...box} rx={resolveChartBarRadius(box.width,box.height)} fill={printPreviewPaint(element.fillColor)}/>;
 if(['tableCellTone','tableCellBadge'].includes(element.kind))return <>
  <rect {...box} rx={box.height/2} style={{rx:'var(--forge-radius-pill, 999px)'}} fill={printPreviewPaint(element.backgroundColor,REPORT_PRINT_THEME.tableHeaderBackground)}
   stroke={printPreviewPaint(element.borderColor)} strokeWidth={element.borderColor?1:0}/>
  <foreignObject {...box}><div xmlns="http://www.w3.org/1999/xhtml" style={{...printPreviewTextStyle({...element,fontSize:9,fontWeight:600,color:element.textColor}),
   display:'flex',alignItems:'center',justifyContent:'center'}}>{element.label}</div></foreignObject>
 </>;
 if(element.kind==='svg')return <PrintChartImage {...{element,appearance,document}}/>;
 if(element.kind==='image'&&/^(image\/(png|jpeg|webp|gif))$/.test(element.image?.mimeType||''))return <image {...box} href={'data:'+element.image.mimeType+';base64,'+element.image.payload}/>;
 return <text x={box.x} y={box.y+10} fontSize={9} fill="var(--forge-status-danger-foreground)">Unsupported print element: {element.kind}</text>;
}
function PrintPaper({page,geometry,title}) {
 const ref=useRef(null),theme=useForgeTheme();
 const [appearance,setAppearance]=useState(null);
 useClientLayoutEffect(()=>{if(ref.current)setAppearance(readPrintPreviewAppearance(ref.current,theme?.fonts));},[theme]);
 const elements=[...page.headerElements,...page.elements,...page.footerElements];
 return <svg ref={ref} className="forge-report-print-preview__sheet" role="img" aria-label={(title||'Report')+', page '+page.number}
  viewBox={'0 0 '+geometry.width+' '+geometry.height}>
  {elements.map(element=><PrintElement key={element.id} element={element.kind==='text'?{...element,align:printPreviewHeaderAlignment(element,elements)}:element} appearance={appearance} document={ref.current?.ownerDocument}/>)}
 </svg>;
}

// The native model still owns pagination, data and coordinates. The shared
// presentation consumes existing semantic roles without changing that model.
export default function ReportPrintPreview({reportPrint,pageIndex:controlledPage,onPageChange,loading=false}) {
 const [selected,setSelected]=useState(null),[fitWidth,setFitWidth]=useState(true);
 if(!loading&&(reportPrint?.kind!=='reportPrint'||!Array.isArray(reportPrint.pages)||!reportPrint.pages.length||!reportPrint.pageGeometry))
  return <p role="alert">Canonical print layout is unavailable.</p>;
 const geometry=reportPrint?.pageGeometry;
 if(!loading&&![geometry.width,geometry.height].every(value=>Number.isFinite(value)&&value>0))
  return <p role="alert">Canonical print geometry is invalid.</p>;
 const pages=reportPrint?.pages||[];
 const wanted=controlledPage??(selected&&selected.reportPrint===reportPrint?selected.index:0);
 const index=Number.isInteger(wanted)?Math.max(0,Math.min(wanted,Math.max(0,pages.length-1))):0;
 const select=index=>{if(controlledPage!==undefined)onPageChange?.(index);else setSelected({reportPrint,index});};
 const rawPage=pages[index],page=!loading&&rawPage?buildReportPrintPage(rawPage):null;
 return <Card elevation={0} className="forge-report-print-preview" role="region" aria-label="Canonical print preview" aria-busy={loading||undefined}>
  <ScrollArea key={loading?'preparing':page?.number} className="forge-report-print-preview__canvas" role="region" aria-label="Print page canvas" tabIndex={0}>
   {loading?<div className="forge-report-print-preview__preparing" role="status" aria-live="polite">
    <Typography as="p" typeRole="section">Preparing print preview</Typography>
    <Typography as="p" typeRole="small">Preparing the report pages for preview.</Typography>
    <div aria-hidden="true"><SoftSkeleton lines={3}/><SoftBlock height={240}/><SoftSkeleton lines={4}/></div>
   </div>:!page?<p role="alert">Unsupported or invalid canonical print page {rawPage.number}.</p>:
    <figure className="forge-report-print-preview__page" key={page.number} style={{width:fitWidth?'100%':geometry.width}}>
     <figcaption className="bp6-visually-hidden">Page {page.number}</figcaption>
     <ForgeThemeProvider mode="light"><ForgeThemeBoundary windowKey="print-preview-paper">
      <PrintPaper {...{page,geometry}} title={reportPrint.title}/>
     </ForgeThemeBoundary></ForgeThemeProvider>
    </figure>}
  </ScrollArea>
  <footer className="forge-report-print-preview__footer">
   <nav className="forge-report-print-preview__pagination" aria-label="Print pagination">
    <Button variant="ghost" hideLabel icon="lucide:chevron-left" aria-label="Previous print page" disabled={loading||index===0} onClick={()=>select(index-1)}/>
    <div className="forge-report-print-preview__position"><label className="forge-report-print-preview__page-select">
     <Typography as="span" typeRole="small" className="forge-report-print-preview__page-label">Page</Typography>
     <SelectControl aria-label="Print page" value={loading?'':index} disabled={loading} onChange={event=>select(Number(event.target.value))}>
      {loading?<option value="">…</option>:pages.map((item,i)=><option key={i} value={i}>{item.number}</option>)}
     </SelectControl></label><Typography as="span" typeRole="small">of <span className="forge-report-print-preview__count">{loading?'—':pages.length}</span></Typography>
    </div>
    <Button variant="ghost" hideLabel icon="lucide:chevron-right" aria-label="Next print page" disabled={loading||index===pages.length-1} onClick={()=>select(index+1)}/>
   </nav>
   <Button variant="ghost" disabled={loading} onClick={()=>setFitWidth(value=>!value)}>{fitWidth?'Actual size':'Fit width'}</Button>
   {!loading&&page&&<span className="bp6-visually-hidden" role="status" aria-live="polite">Page {page.number} of {pages.length}</span>}
  </footer>
 </Card>;
}
