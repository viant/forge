// @vitest-environment jsdom
import {expect,it,vi} from 'vitest';
import React from 'react';
import {createRoot} from 'react-dom/client';
import WindowContent, {compileWindowFormDatePresets,resolveInitialDateRangePresetValues} from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {removeSignalsForKey} from '../core/store/signals.js';
import '../packs/blueprint/index.jsx';

it('preserves source-owned Lifetime dates and primes hourly presets before the first read',()=>{
  const properties={timePrecision:'hour',lifetimeStart:'',lifetimeStartSelector:'first',lifetimeEndSelector:'last'};
  const field={type:'dateRangePreset',scope:'windowForm',dataSourceRef:'history',dataField:'period',properties};
  const presets=compileWindowFormDatePresets({view:{content:{items:[field],containers:[
    {table:{toolbar:{items:[{...field,field:'toolbarPeriod',properties:{...properties,sessionPresetKey:'toolbar-period'}}]}}}
  ]}}});
  expect(presets.map(({field})=>field)).toEqual(['period']);
  const instant=new Date('2026-12-31T00:32:00Z');
  const selected={period:'lifetime',customDateStart:'2026-10-03',customDateEnd:'2026-11-25',granularity:'day'};
  expect(resolveInitialDateRangePresetValues(presets,selected,{first:'2025-08-01'},instant)).toBe(selected);
  expect(resolveInitialDateRangePresetValues(presets,{period:'month'},{},instant)).toMatchObject({
    customDateStart:'2026-11-30',customDateEnd:'2026-12-30',
  });
  expect(resolveInitialDateRangePresetValues(presets,{period:'week',includePartialData:false},{},
    new Date('2026-12-31T11:01:00Z'))).toMatchObject({customDateStart:'2026-12-24',customDateEnd:'2026-12-30'});
});

it('uses both supplied calendar boundaries in the root hourly initializer',()=>{
  const properties={timePrecision:'hour',lifetimeStart:'',lifetimeStartSelector:'first',lifetimeEndSelector:'last'};
  const metadata={view:{content:{items:[{id:'period',scope:'windowForm',type:'dateRangePreset',properties}]}}};
  const current={period:'lifetime'};
  const instant=new Date('2026-12-31T08:07:00Z');
  const resolved=resolveInitialDateRangePresetValues(metadata,current,
    {first:'2026-10-03T22:15Z',last:'2026-11-25T12:59Z'},instant);
  expect(resolved).toMatchObject({customDateStart:'2026-10-03',customDateEnd:'2026-11-25'});
  expect(resolveInitialDateRangePresetValues(metadata,current,{},instant))
    .toMatchObject({customDateStart:'',customDateEnd:''});
});

it('primes and displays the opt-in hourly month-to-date rollover without changing the selected preset',async()=>{
  const now = new Date(2027, 5, 1, 16, 24);
  const range = {customDateStart:'2027-06-01', customDateEnd:'2027-06-01'};
  const form = {periodView:'month_to_date', includePartialData:false};
  const toolbarItem = {
    id:'periodView', type:'dateRangePreset', scope:'windowForm', dataField:'periodView',
    options:[{value:'month_to_date', label:'Month To Date'}],
    properties:{timePrecision:'hour', timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
      monthToDateFirstBrowserDayUsesLastCompletedHour:true},
  };
  const metadata = {
    dataSource:{periodRows:{id:'periodRows', cardinality:'collection', service:{uri:'mcp://fixture/list'}, parameters:[
      {name:'Period', in:'windowForm', location:'periodView'},
      {name:'IncludeToday', in:'windowForm', location:'includePartialData'},
      {name:'From', in:'windowForm', location:'customDateStart'},
      {name:'To', in:'windowForm', location:'customDateEnd'},
    ]}},
    view:{content:{id:'root', containers:[{id:'periodRows', dataSourceRef:'periodRows', fetchData:true,
      table:{columns:[{id:'value', name:'Value'}], toolbar:{items:[toolbarItem]}}}]}},
  };
  expect(resolveInitialDateRangePresetValues(metadata, form, {}, now)).toMatchObject({...form, ...range});

  const requests=[];
  const transport=async request=>{
    requests.push(request);
    return {data:[{value:1}]};
  };
  const windowId='hourly-month-start';
  const host=document.createElement('div');
  document.body.append(host);
  const root=createRoot(host);
  const previousAct=globalThis.IS_REACT_ACT_ENVIRONMENT;
  const previousResizeObserver=globalThis.ResizeObserver;
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  globalThis.ResizeObserver=class{observe(){} disconnect(){}};
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(now);
  try {
    await React.act(async()=>{
      root.render(<SettingProvider connectorConfig={{window:{service:{uri:'/window'}}}} services={{dataConnectorTransport:transport}}>
        <WindowContent window={{windowId,windowKey:'period-fixture',parameters:form}} selectedMetadata={metadata}/>
      </SettingProvider>);
      for(let i=0;i<60;i++)await Promise.resolve();
    });
    const reads=requests.filter(request=>request.dataSourceRef==='periodRows');
    expect(reads).toHaveLength(1);
    expect(reads[0].options?.inputParameters).toMatchObject({
      Period:'month_to_date', IncludeToday:false, From:range.customDateStart, To:range.customDateEnd,
    });
    const trigger = host.querySelector('.forge-date-range-preset button[aria-haspopup="dialog"]');
    expect(trigger.textContent).toContain('Jun 1, 2027 00:00 – Jun 1, 2027 15:59');
    await React.act(async()=>trigger.click());
    const includeToday = document.querySelector('[role="dialog"] input[type="checkbox"]');
    expect(includeToday.checked).toBe(false);
    expect(includeToday.disabled).toBe(false);
  } finally {
    await React.act(async()=>root.unmount());
    removeSignalsForKey(windowId);
    host.remove();
    globalThis.IS_REACT_ACT_ENVIRONMENT=previousAct;
    globalThis.ResizeObserver=previousResizeObserver;
    vi.useRealTimers();
  }
});

it.each([
  ['week', 'week', '2026-10-18', {periodView:'custom',resolvedCutoff:'11:59'}],
  ['week', 'week', '2026-10-18', {}],
  ['year', 'month', '2026-09-25', {periodView:'custom'}],
  ['today', 'month', '2026-09-25', {periodView:'custom'}],
  ['unknown', 'month', '2026-09-25', {periodView:'custom'}],
])('primes an eager reader with session period %s (resolved to %s starting %s) and prefers launch dates with %j',async(savedPeriod,expectedPeriod,expectedStart,customFields)=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-10-25T12:00:00Z'));
  const previousAct=globalThis.IS_REACT_ACT_ENVIRONMENT;
  const previousResizeObserver=globalThis.ResizeObserver;
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  globalThis.ResizeObserver=class{observe(){} disconnect(){}};
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host),windowId='initial-preset-reader',customWindowId='initial-preset-reader-custom';
  // Synthetic project data exercises parameter forwarding for both preset and custom ranges.
  const requests=[];
  const transport=async request=>{
    requests.push(request);
    return {data:[{entries:7}]};
  };
  const datePresetSession={read:vi.fn(()=>savedPeriod),write:vi.fn()};
  const services={dataConnectorTransport:transport,datePresetSession};
  const metadata={
    window:{on:[{event:'onInit',handler:'dataSource.setWindowFormData',parameters:[
      {name:'periodView',in:'const',location:'month'},
      {name:'granularity',in:'const',location:'day'},
      {name:'customDateStart',in:'const',location:''},
      {name:'customDateEnd',in:'const',location:''},
    ]}]},
    dataSource:{
      overview:{id:'overview',cardinality:'collection',service:{uri:'mcp://fixture/ProjectActivity'},parameters:[
        {name:'ProjectId',in:'windowForm',location:'ProjectId',required:true},
        {name:'Period',in:'windowForm',location:'periodView'},
        {name:'Granularity',in:'windowForm',location:'granularity'},
        {name:'From',in:'windowForm',location:'customDateStart'},
        {name:'To',in:'windowForm',location:'customDateEnd'},
        {name:'Cutoff',in:'windowForm',location:'resolvedCutoff',required:false},
      ]},
      command:{id:'command',autoFetch:false,cardinality:'object',service:{uri:'mcp://fixture/save'}},
    },
    view:{content:{id:'root',items:[{
      id:'periodView',scope:'windowForm',type:'dateRangePreset',widget:'dateRangePreset',value:'month',
      options:[{value:'month',label:'Month'},{value:'week',label:'Week'},
        {value:'year',label:'Year',disabled:true},{value:'unknown',label:'Unknown'},{value:'custom',label:'Custom'}],
      properties:{startField:'customDateStart',endField:'customDateEnd',granularityField:'granularity',
        timePrecision:'hour',resolvedEndTimeField:'resolvedCutoff',sessionPresetKey:'period'},
    }],containers:[
      {id:'overview',dataSourceRef:'overview',fetchData:true,table:{columns:[{id:'entries',name:'Entries'}]}},
      {id:'command',dataSourceRef:'command',fetchData:false},
    ]}},
  };
  try{
    await React.act(async()=>{
      root.render(<SettingProvider connectorConfig={{window:{service:{uri:'/window'}}}} services={services}>
        <WindowContent key={windowId} window={{windowId,windowKey:'project',parameters:{ProjectId:[12]}}} selectedMetadata={metadata}/>
      </SettingProvider>);
      for(let i=0;i<60;i++)await Promise.resolve();
    });
    expect(requests.filter(request=>request.dataSourceRef==='command')).toHaveLength(0);
    const reads=requests.filter(request=>request.dataSourceRef==='overview');
    expect(reads).toHaveLength(1);
    expect(reads[0].options?.inputParameters).toMatchObject({
      ProjectId:[12],Period:expectedPeriod,Granularity:'day',From:expectedStart,To:'2026-10-25',Cutoff:'11:59',
    });
    await React.act(async()=>{
      root.render(<SettingProvider connectorConfig={{window:{service:{uri:'/window'}}}} services={services}>
        <WindowContent key={customWindowId} window={{windowId:customWindowId,windowKey:'project',parameters:{ProjectId:[13],customDateStart:'2026-05-01',customDateEnd:'2026-05-10',...customFields}}} selectedMetadata={metadata}/>
      </SettingProvider>);
      for(let i=0;i<60;i++)await Promise.resolve();
    });
    const customReads=requests.filter(request=>request.dataSourceRef==='overview');
    expect(customReads).toHaveLength(2);
    expect(customReads[1].options?.inputParameters).toMatchObject({
      ProjectId:[13],Period:'custom',From:'2026-05-01',To:'2026-05-10',
    });
    expect(customReads[1].options?.inputParameters.Cutoff ?? '').toBe('');
    expect(datePresetSession.read).toHaveBeenCalledWith('period');
    expect(datePresetSession.write).not.toHaveBeenCalled();
    expect(requests.filter(request=>request.dataSourceRef==='command')).toHaveLength(0);
  }finally{
    await React.act(async()=>root.unmount());
    host.remove();removeSignalsForKey(windowId);removeSignalsForKey(customWindowId);
    globalThis.IS_REACT_ACT_ENVIRONMENT=previousAct;
    globalThis.ResizeObserver=previousResizeObserver;
    vi.useRealTimers();
  }
});
