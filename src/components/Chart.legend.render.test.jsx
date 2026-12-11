import React, {act} from "react";
import {createRoot} from "react-dom/client";
import {expect, it, vi} from "vitest";
import Chart from "./Chart.jsx";
import {buildExplicitReportBuilderChartContainer} from "./dashboard/reportBuilderUtils.js";
import {ForgeThemeProvider} from './ThemeBoundary.jsx';

it("hides authored static legends while preserving native series selectors", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class {observe() {} disconnect() {}});
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({measureText: text => ({width: String(text).length * 7})});
  const config = {dimensions: [{id: "item", key: "item"}], measures: [{id: "stored", key: "stored"}, {id: "requested", key: "requested"}, {id: "transit", key: "transit"}]};
  const context = {signals: {collection: {value: [{item: "Bracket", stored: 7, requested: 4, transit: 2}]}, control: {value: {}}, metrics: {value: {}}, windowForm: {value: {}}}};
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    for (const showLegend of [undefined, true, false]) {
      const chartSpec = {type: "horizontal_bar", appearance: "document", xField: "item", yFields: ["stored", "requested", "transit"], ...(showLegend === undefined ? {} : {showLegend})};
      const container = buildExplicitReportBuilderChartContainer({id: "inventory"}, config, {}, chartSpec);
      await act(async () => root.render(<Chart container={container} context={context}/>));
      expect(host.querySelectorAll(".recharts-legend-wrapper")).toHaveLength(showLegend === false ? 0 : 1);
      expect(host.querySelectorAll(".forge-chart-document-legend")).toHaveLength(showLegend === false ? 0 : 1);
      expect(host.querySelectorAll("input[type=checkbox]")).toHaveLength(3);
      expect(host.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(3);
      if (showLegend === false) {
        await act(async () => host.querySelector("input[type=checkbox]").click());
        await vi.waitFor(() => expect(host.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(2));
        await act(async () => host.querySelector("input[type=checkbox]").click());
        await vi.waitFor(() => expect(host.querySelectorAll(".recharts-bar-rectangle")).toHaveLength(3));
      }
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps caption typography in Baseline and uses the small role only for Design System 2.0',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(500);
 vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(400);
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:text=>({width:String(text).length*7})});
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const context={signals:{collection:{value:[{day:'A',one:2,two:3}]},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 const container={id:'scoped-chart',chart:{type:'line',animation:false,xAxis:{dataKey:'day'},series:{values:[{value:'one',name:'One'},{value:'two',name:'Two'}]}}};
 try{
  for(const themeId of ['baseline','design-system-2','baseline']){
   await act(async()=>root.render(<ForgeThemeProvider themeId={themeId} mode="light"><Chart container={container} context={context} embedded/></ForgeThemeProvider>));
   const label=[...host.querySelectorAll('label')].find(node=>node.textContent.includes('One'));
   expect(label).toBeTruthy();expect(label.style.fontSize).toBe(themeId==='design-system-2'?'12px':'11px');
  }
 }finally{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();}
});

it.each(['empty','error','loading','zero'])('keeps %s legend and data state consistent across native views and shared brands',async state=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(500);
 vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(240);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const container={id:'view-state',chart:{appearance:'document',type:'bar',animation:false,xAxis:{dataKey:'day'},series:{values:[{value:'one',name:'One'},{value:'two',name:'Two'}]}}};
 try{
  for(const themeId of ['design-system-2','catalog-contrast'])for(const mode of ['light','dark']){
   const context={signals:{collection:{value:state==='zero'?[{day:'A',one:0,two:0}]:[]},control:{value:{loading:state==='loading',error:state==='error'?'Example data could not load.':null}},metrics:{value:{}},windowForm:{value:{}}}};
   await act(async()=>root.render(<ForgeThemeProvider componentSystem="shared" themeId={themeId} mode={mode}><Chart key={`${themeId}-${mode}`} container={container} context={context} embedded allowTableSwitch/></ForgeThemeProvider>));
   const tab=name=>[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent===name);
   for(const view of ['Chart','Table']){
    await act(async()=>tab(view).click());
    expect(host.querySelectorAll('.forge-chart-document-legend:not([aria-hidden="true"])')).toHaveLength(state==='zero'?1:0);
    expect(host.textContent).not.toContain('No rows to display');
    if(state==='empty')expect(host.textContent).toContain('No data for the selected period');
    if(state==='error')expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    if(state==='loading'){
     expect(host.querySelector('[data-chart-loading="true"]')).toBeTruthy();
     if(view==='Table')expect(host.textContent).toContain('Loading table');
    }
    if(state==='zero'&&view==='Table')expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
   }
  }
 }finally{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();}
});


it.each(['bar','horizontal_bar','line','area','composed','stacked','pie','donut'])('keeps %s document legends read-only through the native views in both modes and shared brands',async type=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(500);
 vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(240);
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:text=>({width:String(text).length*7})});
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host),selected=vi.fn();
 const rows=[{day:'A',one:2,two:3},{day:'B',one:4,two:5}];
 const context={signals:{collection:{value:rows},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
 const circular=['pie','donut'].includes(type);
 const chart={appearance:'document',type:type==='stacked'?'bar':type,stacked:type==='stacked',animation:false,xAxis:{dataKey:'day'},series:circular?{nameKey:'day',valueKey:'one'}:{values:[{value:'one',name:'One'},{value:'two',name:'Two'}]}};
 try{
  for(const themeId of ['design-system-2','catalog-contrast'])for(const mode of ['light','dark']){
   await act(async()=>root.render(<ForgeThemeProvider componentSystem="shared" themeId={themeId} mode={mode}><Chart key={`${themeId}-${mode}`} container={{id:'readonly-legend',chart}} context={context} embedded allowTableSwitch onLegendItemSelect={selected}/></ForgeThemeProvider>));
   const tab=name=>[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent===name);
   for(const view of ['Chart','Table']){
    await act(async()=>tab(view).click());
    const legend=host.querySelector('[data-chart-legend="ready"]');expect(legend).toBeTruthy();
    expect(legend.getAttribute('aria-label')).toBe('Chart series');
    expect(legend.querySelectorAll('button,input,a,[role="button"],[role="checkbox"],[aria-pressed],[tabindex]')).toHaveLength(0);
    const labels=[...legend.querySelectorAll('.forge-chart-legend-label')];
    expect(labels.map(node=>node.textContent)).toEqual(circular?['A','B']:['One','Two']);
    const marks=()=>[...host.querySelectorAll('.recharts-bar,.recharts-line,.recharts-area,.recharts-pie-sector,[data-series-id][data-category]')].map(node=>({
     kind:node.getAttribute('class'),series:node.getAttribute('data-series-id'),category:node.getAttribute('data-category'),label:node.getAttribute('aria-label'),
    }));
    await vi.waitFor(()=>expect(marks().length).toBeGreaterThan(0));
    const plotsBefore=marks();
    await act(async()=>labels[0].click());
    expect(selected).not.toHaveBeenCalled();
    expect(marks()).toEqual(plotsBefore);
    if(view==='Table'){
     expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
     expect(host.querySelector('tbody').textContent).toContain('2');
     expect(host.querySelector('tbody').textContent).toContain('4');
    }
   }
  }
 }finally{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();}
});

it('keeps grouped document bars readable and their table values in the declared currency',async()=>{
 globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 vi.spyOn(HTMLElement.prototype,'clientWidth','get').mockReturnValue(720);
 vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(440);
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({measureText:text=>({width:String(text).length*7})});
 const categories=Array.from({length:10},(_,i)=>`Group ${i+1}`),paths=['One','Two','Three','Four','Five'];
 const rows=categories.flatMap((category,i)=>paths.map((path,j)=>({category,path,cost:1000+i*100+j*10+.25})));
 const config={dimensions:[{id:'category',key:'category'},{id:'path',key:'path'}],measures:[{id:'cost',key:'cost',format:'currency2'}]};
 const container=buildExplicitReportBuilderChartContainer({id:'grouped-comparison'},config,{},
  {appearance:'document',type:'horizontal_bar',xField:'category',yFields:['cost'],seriesField:'path'});
 const original=JSON.stringify(rows),host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  for(const themeId of ['design-system-2','catalog-contrast'])for(const mode of ['light','dark']){
   const context={signals:{collection:{value:rows},control:{value:{}},metrics:{value:{}},windowForm:{value:{}}}};
   await act(async()=>root.render(<ForgeThemeProvider componentSystem="shared" themeId={themeId} mode={mode}><Chart key={`${themeId}-${mode}`} container={container} context={context} showControls={false} allowTableSwitch/></ForgeThemeProvider>));
   expect(host.querySelectorAll('[data-chart-legend="ready"]')).toHaveLength(1);
   expect(host.querySelectorAll('.recharts-legend-wrapper')).toHaveLength(0);
   expect(host.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(50);
   expect(host.querySelectorAll('.recharts-label-list text')).toHaveLength(0);
   const table=[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent==='Table');
   await act(async()=>table.click());
   expect(host.querySelectorAll('tbody tr')).toHaveLength(10);
   expect(host.querySelector('tbody').textContent).toContain('$1,000.25');
   expect(host.querySelectorAll('[data-chart-legend="ready"]')).toHaveLength(1);
   expect(JSON.stringify(rows)).toBe(original);
  }
 }finally{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();}
});
