import {REPORT_PRINT_THEME} from '../../reporting/reportPrintModel.js';
import {DEFAULT_REPORT_PRINT_CHART_PALETTE} from '../../reporting/reportPrintChartSvg.js';
import {chartSeriesColor,resolveChartTypography,resolveThemeAwareChartColor} from '../chartTheme.js';
import {resolveDocumentChartStyle} from '../chartAppearance.js';
import {workspaceFontFaceCSS} from '../../resources/workspaceFonts.js';
import {numericDisplayFormats} from './dashboardTableValue.js';

// Appearance of the existing print primitives only. Never change their values,
// geometry, source model or the export generator.
export const PRINT_POINTS_PER_CSS_PIXEL = 72/96;
const p=REPORT_PRINT_THEME;
const nativePaintRoles=new Map([
 [p.titleColor,'--forge-text'],[p.bodyColor,'--forge-text-secondary'],
 [p.mutedColor,'--forge-text-muted'],[p.warningColor,'--forge-status-warning-foreground'],
 [p.dangerColor,'--forge-status-danger-foreground'],
 [p.headerRuleColor,'--forge-border-color'],[p.cardBorderColor,'--forge-border-color'],
 [p.tableHeaderBackground,'--forge-table-header-surface'],
 [p.cardBackground,'--forge-surface'],[p.dataBarBackground,'--forge-selected-background'],
 [p.dataBarForeground,'--forge-interaction-color'],
]);
export function printPreviewPaint(value,fallback='none') {
 const paint=String(value||fallback),role=nativePaintRoles.get(paint.toLowerCase());
 return role?'var('+role+', '+paint+')':paint;
}
// The canonical table keeps formatted cells and column geometry. Reuse those
// declared formats to align a native header; never infer numbers from text.
export function printPreviewHeaderAlignment(element,elements) {
 const box=element.box;
 if(element.kind!=='text'||element.align&&element.align!=='left')return element.align;
 const inHeader=elements.some(item=>item.kind==='rect'&&item.fillColor===p.tableHeaderBackground&&
  box.x>=item.box.x&&box.x+box.width<=item.box.x+item.box.width+.01&&
  box.y>=item.box.y&&box.y+box.height<=item.box.y+item.box.height+.01);
 if(!inHeader)return element.align;
 const column=elements.filter(item=>item.kind==='tableCellText'&&item.box.y>box.y&&
  Math.abs(item.box.x-box.x)<.01&&Math.abs(item.box.width-box.width)<.01).sort((a,b)=>a.box.y-b.box.y)[0];
 return column&&numericDisplayFormats.has(column.format)?column.align:element.align;
}
export function printPreviewTextStyle(element) {
 const metric=element.kind==='text'&&element.fontSize>=p.kpiValueFontSize;
 const numeric=metric||element.kind==='tableCellText'&&numericDisplayFormats.has(element.format);
 const role=metric?'metric':element.fontSize>=18?'title':element.fontSize>=p.titleFontSize?'heading':
  (Number(element.fontWeight)>=600||element.fontWeight==='bold')?'label':'body';
 const base={metric:20,title:20,heading:16,label:14,body:14}[role];
 return {
  fontFamily:element.fontFamily||(numeric?'var(--forge-type-metric-family, var(--forge-font-family-monospace, monospace))':
   'var(--forge-type-'+role+'-family, var(--forge-type-body-family, var(--forge-font-family, system-ui)))'),
  fontSize:'calc(var(--forge-type-'+role+'-size, '+base+'px) * '+((element.fontSize||9)/base)+')',
  fontWeight:element.fontWeight||'var(--forge-type-'+role+'-weight, 400)',
  fontVariantNumeric:'tabular-nums',color:printPreviewPaint(element.color,p.titleColor),
  textAlign:element.align||'left',whiteSpace:element.wrap?'pre-wrap':'pre',
  lineHeight:1.2,margin:0,width:'100%',height:'100%',overflow:'hidden',
 };
}
export function readPrintPreviewAppearance(element,fonts=[]) {
 const css=element.ownerDocument.defaultView.getComputedStyle(element);
 const type=resolveChartTypography(element),chart=resolveDocumentChartStyle(element);
 const headingSize=Number.parseFloat(css.getPropertyValue('--forge-type-heading-size'))||16;
 const values={
  '--forge-text':p.titleColor,'--forge-text-secondary':p.bodyColor,'--forge-text-muted':p.mutedColor,
  '--forge-chart-text':p.titleColor,'--forge-chart-text-muted':p.mutedColor,
  '--forge-chart-grid':p.tableBorderColor,
  '--forge-surface':p.cardBackground,'--forge-border-color':p.cardBorderColor,
  '--forge-status-warning-foreground':p.warningColor,'--forge-status-danger-foreground':p.dangerColor,
 };
 for(let index=1;index<=6;index++)values['--forge-chart-series-'+index]=DEFAULT_REPORT_PRINT_CHART_PALETTE[index-1];
 const variables=Object.fromEntries(Object.entries(values).map(([key,fallback])=>[key,css.getPropertyValue(key).trim()||fallback]));
 return {variables,type,chart,headingSize,fontCSS:workspaceFontFaceCSS(fonts,[type.family,type.bodyFamily,type.smallFamily,type.captionFamily])};
}

// Keep charts in the existing isolated image renderer. Only an SVG's paint and
// type are changed in a private parsed copy; nothing is inserted as active HTML.
export function stylePrintPreviewSvg(source,appearance,document) {
 if(!appearance)return source;
 const view=document.defaultView;
 const parsed=new view.DOMParser().parseFromString(source,'image/svg+xml');
 const root=parsed.documentElement;
 if(root.localName!=='svg'||parsed.querySelector('parsererror'))return source;
 const style=parsed.createElementNS('http://www.w3.org/2000/svg','style');
 const vars=Object.entries(appearance.variables).map(([key,value])=>key+':'+value).join(';');
 style.textContent=appearance.fontCSS+':root{'+vars+'}';
 if(!root.hasAttribute('font-family')&&!root.style.fontFamily)root.style.fontFamily=appearance.type.smallFamily;
 root.insertBefore(style,root.firstChild);
 // These are the existing canonical SVG defaults, not a new palette.
 const textInk=new Set([p.titleColor,p.bodyColor,p.mutedColor,'#475467']);
 const borderInk=new Map([['#eaecf0','--forge-chart-grid'],['#98a2b3','--forge-chart-grid'],['#d8e1e8','--forge-border-color']]);
 for(const node of root.querySelectorAll('*')) {
  if(node.localName==='style')continue;
  for(const attr of ['fill','stroke']) {
   const value=node.getAttribute(attr);
   if(!value)continue;
   const color=value.toLowerCase(),index=DEFAULT_REPORT_PRINT_CHART_PALETTE.indexOf(color);
   let next=index>=0?chartSeriesColor(index+1,value):resolveThemeAwareChartColor(value);
   if(['text','tspan'].includes(node.localName)&&textInk.has(color))
    next='var(--forge-chart-text-muted, '+value+')';
   else if(borderInk.has(color))next='var('+borderInk.get(color)+', '+value+')';
   else if(color===p.warningColor||color===p.dangerColor)next=printPreviewPaint(value);
   if(next!==value)node.setAttribute(attr,next);
  }
  if(node.localName==='text') {
   const size=Number(node.getAttribute('font-size'));
   if(Number.isFinite(size)&&size>0)
    node.style.fontSize=(size>=14?appearance.headingSize:size>=12?appearance.type.bodySize:appearance.type.smallSize)*PRINT_POINTS_PER_CSS_PIXEL+'px';
  }
  if(node.getAttribute('stroke')?.includes('--forge-chart-series-')&&node.hasAttribute('stroke-width'))
   node.style.strokeWidth=appearance.chart.lineWidth*PRINT_POINTS_PER_CSS_PIXEL;
 }
 return new view.XMLSerializer().serializeToString(parsed);
}
