import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
import ReportRuntime from './ReportRuntime.jsx';
import {buildReportFillFromReportSpec} from '../../reporting/reportFillModel.js';
import fixture from '../../../doc/examples/legend-conversion-preview.json';
it('renders one complete collection with exact source numeric formats and category markers',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const old=globalThis.ResizeObserver;globalThis.ResizeObserver=class{observe(){}disconnect(){}};
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:text=>({width:text.length*6})});
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const spec={...fixture.reportSpec,viewer:{appearance:'document'}};const fill=buildReportFillFromReportSpec(spec,fixture.datasets);
 try{await act(async()=>root.render(<ReportRuntime reportSpec={spec} reportFill={fill}/>));
  expect(host.querySelectorAll('.forge-report-document-collection')).toHaveLength(1);
  expect(host.textContent).toContain('Alpha');expect(host.textContent).toContain('Beta');expect(host.textContent).toContain('($1,234)');
  expect([...host.querySelectorAll('.forge-report-document-collection svg rect')].map(node=>node.getAttribute('fill'))).toEqual(['#426b85','#8a7644']);
  expect([...host.querySelectorAll('.forge-report-document-collection section')][0].textContent).toContain('0');
  const styled=structuredClone(spec);styled.blocks.find(block=>block.kind==='collectionBlock').bodyTemplate='Lead **\\*literal\\* \\_value\\_ \\> ${row.count}${row.cost}**';
  await act(async()=>root.render(<ReportRuntime reportSpec={styled} reportFill={buildReportFillFromReportSpec(styled,fixture.datasets)}/>));
  expect(host.querySelector('.forge-report-document-collection strong')?.textContent).toBe('*literal* _value_ > 0');
  expect(host.querySelector('.forge-report-document-collection blockquote')).toBeNull();
  expect(host.querySelector('.forge-report-document-collection em')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();globalThis.ResizeObserver=old;vi.restoreAllMocks();}
});

it('uses the authoritative materialized comparison visibility without hiding the primary KPI',async()=>{
 const spec={...fixture.reportSpec,datasets:[{id:'primary',dataSourceRef:'synthetic',request:{}}],viewer:{appearance:'document'},scope:{params:[{id:'mode',kind:'text',value:'custom'}]},blocks:[{id:'progress',kind:'kpiBlock',title:'Items',datasetRef:'primary',valueField:'amount',secondaryField:'previous',secondaryLabel:'Comparable change',secondaryCalculation:'relativeChange',secondaryFormat:'percentFraction',secondaryVisibleWhen:{source:'filters',field:'mode',equals:'completed'}}],layoutIntent:{kind:'single',blockOrder:['progress']}};
 const node=document.createElement('div');document.body.append(node);const root=createRoot(node);
 try{for(const [mode,visible]of[['custom',false],['completed',true]]){
  spec.scope.params[0].value=mode;const fill=buildReportFillFromReportSpec(spec,{primary:{rows:[{amount:80,previous:100}]}});
  await act(async()=>root.render(<ReportRuntime reportSpec={spec} reportFill={fill}/>));
  expect(node.textContent).toContain('80');expect(node.textContent.includes('Comparable change')).toBe(visible);
  expect(node.querySelectorAll('[data-report-runtime-kpi-trend-row]')).toHaveLength(visible?1:0);
 }}finally{await act(async()=>root.unmount());node.remove();}
});


// Independent synthetic report; exercises the actual shared Chart/Tabs owner.
import {compileInlineReport} from '../../reporting/inlineReportCompiler.js';
import {ForgeThemeProvider} from '../ThemeBoundary.jsx';
it('keeps each document chart title beside its one native view switch and retains KPI values and authored table-switch policy',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const old=globalThis.ResizeObserver;globalThis.ResizeObserver=class{observe(){}disconnect(){}};
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:text=>({width:text.length*6})});
 const compiled=compileInlineReport({reportId:'section-heading-regression',grammar:'report-document-v1',source:{title:'Synthetic report',viewer:{appearance:'document',allowChartTableSwitch:true},blocks:[
  {id:'total',kind:'kpiBlock',title:'Completed items',datasetRef:'summary',valueField:'total',valueFormat:'number'},
  {id:'trend',kind:'chartBlock',title:'Completed items by day',datasetRef:'days',chartSpec:{appearance:'document',type:'line',xField:'day',yFields:['completed']}},
 ]},dataSources:{summary:{rows:[{total:12}]},days:{rows:[{day:'Mon',completed:5},{day:'Tue',completed:7}]}}});
 const before=JSON.stringify(compiled),host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const view=(mode,reportSpec=compiled.reportSpec)=><ForgeThemeProvider themeId={mode==='light'?'synthetic-one':'synthetic-two'} componentSystem="shared" mode={mode}><ReportRuntime {...compiled} reportSpec={reportSpec} presentationMode="report"/></ForgeThemeProvider>;
 try{
  for(const mode of ['light','dark']){
   await act(async()=>root.render(view(mode)));
   const panel=host.querySelector('.forge-report-runtime-chart-panel'),chart=panel.querySelector('.forge-chart-document--section');
   expect([...panel.querySelectorAll('h2')].map(el=>el.textContent)).toEqual(['Completed items by day']);
   expect(chart.firstElementChild.textContent).toBe('Completed items by day');
   expect(chart.querySelectorAll('[role="tablist"]')).toHaveLength(1);
   const table=chart.querySelector('[role="tab"][data-tab-id="table"]');expect(table).toBeTruthy();
   await act(async()=>table.click());expect(table.getAttribute('aria-selected')).toBe('true');
   expect(chart.querySelector('[role="tabpanel"][aria-hidden="false"]').textContent).toContain('Mon');
   const chartTab=chart.querySelector('[role="tab"][data-tab-id="chart"]');await act(async()=>chartTab.click());expect(chartTab.getAttribute('aria-selected')).toBe('true');
   expect(host.querySelector('.forge-report-document-metric dt').textContent).toBe('Completed items');
   expect(host.querySelector('.forge-report-document-metric dd').textContent).toBe('12');
   expect(JSON.stringify(compiled)).toBe(before);
  }
  const noSwitch={...compiled.reportSpec,viewer:{...compiled.reportSpec.viewer,allowChartTableSwitch:false}};
  await act(async()=>root.render(view('light',noSwitch)));
  expect(host.querySelector('.forge-chart-document--section h2').textContent).toBe('Completed items by day');
  expect(host.querySelector('.forge-chart-document--section [role="tablist"]')).toBeNull();
 }finally{await act(async()=>root.unmount());host.remove();globalThis.ResizeObserver=old;vi.restoreAllMocks();}
});

it.each([
    {themeId: 'design-system-2', mode: 'light', componentSystem: 'shared'},
    {themeId: 'design-system-2', mode: 'dark', componentSystem: 'shared'},
    {themeId: 'comparison-partner', mode: 'dark', componentSystem: 'shared'},
])('keeps all comparison rows in a bounded authored viewport for $themeId $mode', async theme => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({measureText: text => ({width: text.length * 6})});
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        if (this.matches('.forge-chart-comparisons > li')) {
            const top = Array.from(this.parentElement.children).indexOf(this) * 32;
            return new DOMRect(0, top, 400, 24);
        }
        return originalRect.call(this);
    });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const rows = Array.from({length: 12}, (_, index) => ({item: `Sample ${index + 1}`, quantity: 60 - index}));

    try {
        for (const {count, limit} of [{count: 12, limit: 10}, {count: 10, limit: 10}, {count: 12}]) {
            const report = compileInlineReport({
                reportId: 'comparison-viewport-regression',
                grammar: 'report-document-v1',
                source: {
                    title: 'Sample inventory',
                    viewer: {appearance: 'document'},
                    blocks: [{
                        id: 'comparison', kind: 'chartBlock', title: 'Quantities by item', datasetRef: 'items',
                        chartSpec: {appearance: 'document', type: 'horizontal_bar', xField: 'item', yFields: ['quantity']},
                        ...(limit ? {runtime: {comparisonViewportRows: limit}} : {}),
                    }],
                },
                dataSources: {items: {rows: rows.slice(0, count)}},
            });
            expect(report.reportSpec.blocks[0].runtime?.comparisonViewportRows).toBe(limit);
            expect(report.reportFill.blocks[0].runtime?.comparisonViewportRows).toBe(limit);
            expect(report.reportFill.datasets[0].rows).toEqual(rows.slice(0, count));
            await act(async () => root.render(
                <ForgeThemeProvider {...theme}>
                    <ReportRuntime {...report} presentationMode="report"/>
                </ForgeThemeProvider>,
            ));

            const list = host.querySelector('.forge-chart-comparisons');
            expect(list.children).toHaveLength(count);
            expect(list.lastElementChild.textContent).toContain(`Sample ${count}`);
            const viewport = host.querySelector('.forge-chart-comparison-viewport');
            if (count === 12 && limit === 10) {
                expect(viewport.contains(list)).toBe(true);
                expect(viewport.getAttribute('role')).toBe('region');
                expect(viewport.getAttribute('aria-label')).toBe('Quantities by item, 12 rows');
                expect(viewport.tabIndex).toBe(0);
                expect(viewport.style.blockSize).toBe('312px');
            } else {
                expect(viewport).toBeNull();
            }
        }
    } finally {
        await act(async () => root.unmount());
        host.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
