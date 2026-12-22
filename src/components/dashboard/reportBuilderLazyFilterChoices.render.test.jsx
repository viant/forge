// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {StaticFilterSection} from './reportBuilderComponents.jsx';

let root,host;
beforeEach(()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

it('loads report filter choices on focus and retains the selected value',async()=>{
 const collection=signal([]),control=signal({loading:false,error:null}),selected=vi.fn();
 const fetchCollection=vi.fn(async()=>{control.value={loading:true,error:null};collection.value=[{value:12,label:'Campaign Twelve'}];control.value={loading:false,error:null};});
 const context={Context:id=>id==='campaign_choices'?{signals:{collection,control},handlers:{dataSource:{fetchCollection}}}:null};
 const filter={id:'campaignIds',label:'Campaign',multiple:true,optionsDataSourceRef:'campaign_choices',optionsFetchMode:'onFocus',optionValueField:'value',optionLabelField:'label'};
 await act(async()=>root.render(<StaticFilterSection filter={filter} context={context} value={[]} onToggle={selected} onDateRange={()=>{}}/>));
 expect(fetchCollection).not.toHaveBeenCalled();
 const load=host.querySelector('.forge-report-builder__load-filter-options');
 expect(load?.textContent).toContain('Choose Campaign');
 await act(async()=>{load.focus();await Promise.resolve();});
 expect(fetchCollection).toHaveBeenCalledTimes(1);
 const option=Array.from(host.querySelectorAll('button')).find(button=>button.textContent.includes('Campaign Twelve'));
 expect(option).toBeTruthy();
 await act(async()=>option.click());
 expect(selected).toHaveBeenCalledWith(12);
 expect(fetchCollection).toHaveBeenCalledTimes(1);
});

it('applies and clears a pinned lookup through the live report filter rail', async () => {
    const { default: ReportBuilder } = await import('./ReportBuilder.jsx');
    const { createSectionFilterBuilderFixture } = await import('../../demos/theme/reportSectionFiltersFixture.js');
    const { container, context } = createSectionFilterBuilderFixture();
    const builder = container.reportBuilder;
    builder.showFilterCategoryBar = true;
    builder.predicates = [{
        id: 'site', label: 'Site', pinned: true, multiple: false,
        dialogId: 'sitePicker', manualEntry: true, manualValueType: 'int',
        manualPlaceholder: 'Enter site ID', valueSelector: 'siteId', paramPath: 'filters.siteId',
    }];
    const state = context.signals.windowForm.value.sectionFilters;
    state.reportDocumentBlocks = state.reportDocumentBlocks.map((block) => block.id === 'modeBar'
        ? { ...block, paramIds: [...block.paramIds, 'site'] }
        : block);
    const openDialog = vi.fn(async () => ({ siteId: '49' }));
    context.handlers.window = { openDialog };
    const fetch = vi.spyOn(context.handlers.dataSource, 'fetchRecords');
    const storageKey = 'reportBuilder.workspaceMode.desktop.sectionFilters';
    window.localStorage.setItem(storageKey, JSON.stringify('report'));
    try {
        await act(async () => root.render(<ReportBuilder container={container} context={context} />));
        await act(async () => host.querySelector('[aria-label="Open report filters and options"]').click());
        const category = host.querySelector('[aria-label="Site • available"]');
        if (category) await act(async () => category.click());
        const showBody = [...host.querySelectorAll('button')].find((button) => button.textContent.includes('Show Body'));
        if (showBody) await act(async () => showBody.click());
        const input = host.querySelector('input[aria-label="Site"]');
        expect(input?.placeholder).toBe('Enter site ID');
        expect(openDialog).not.toHaveBeenCalled();

        const enter = async (value) => {
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
        };
        const latestFilters = () => fetch.mock.lastCall?.[0].parameters.filters;
        fetch.mockClear();
        await enter('45.5');
        expect(host.textContent).toContain('Enter a valid Site value.');
        expect(fetch).not.toHaveBeenCalled();
        await enter('45');
        expect(latestFilters()).toMatchObject({ mode: 2, siteId: 45 });

        await act(async () => host.querySelector('button[aria-label="Choose Site"]').click());
        expect(openDialog).toHaveBeenCalledWith(expect.objectContaining({ execution: { args: ['sitePicker', { awaitResult: true, multiple: false }] } }));
        expect(latestFilters()).toMatchObject({ siteId: 49 });

        await act(async () => host.querySelector('button.forge-lookup-chip[title="49"]').click());
        expect(latestFilters()).toMatchObject({ mode: 2 });
        expect(latestFilters()).not.toHaveProperty('siteId');
    } finally {
        window.localStorage.removeItem(storageKey);
    }
});


it.each([
    ['design-system-2', 'light', 'Report', ''],
    ['design-system-2', 'dark', 'Report', ''],
    ['sample-brand', 'light', 'Report', ''],
    ['sample-brand', 'light', 'Delivery sections', 'Delivery sections'],
])('uses the shared list header and drawer for hosted reports (%s/%s, tab group %s)', async (themeId, mode, groupTitle, visibleGroupTitle) => {
    const { default: ReportBuilder } = await import('./ReportBuilder.jsx');
    const { ForgeThemeBoundary, ForgeThemeProvider } = await import('../ThemeBoundary.jsx');
    const { getScopeParamValue } = await import('../../reporting/scopeStateModel.js');
    const { createSectionFilterBuilderFixture } = await import('../../demos/theme/reportSectionFiltersFixture.js');
    const { container, context } = createSectionFilterBuilderFixture();
    const report = context.signals.windowForm.value.sectionFilters;
    report.reportDocumentBlocks = report.reportDocumentBlocks.map(block =>
        block.kind === 'tabGroupBlock' ? { ...block, title: groupTitle } : block);
    container.parameters = { executeOnOpen: true };
    container.table = { presentation: 'list-page' };
    container.reportBuilder.staticFilters = [
        ...container.reportBuilder.staticFilters.map(filter => filter.id === 'period'
            ? { ...filter, presentation: 'inlineToolbar', startParamPath: 'filters.from', endParamPath: 'filters.to' }
            : filter),
        {id: 'region', label: 'Region', type: 'select', options: [{label: 'West', value: 'west'}], paramPath: 'filters.region'},
        {id: 'channels', label: 'Channels', type: 'select', multiple: true,
            options: [{label: 'Display', value: 1}, {label: 'CTV', value: 6}, {label: 'Restricted', value: 10, disabled: true}],
            paramPath: 'filters.channels'},
    ];
    container.reportBuilder.showFilterCategoryBar = true;
    container.reportBuilder.dynamicFilterGroups = [{
        id: 'targeting', label: 'Targeting',
        filters: [{id: 'country', label: 'Country', paramPath: 'filters.countries'}],
    }];
    context.signals.windowForm.value.sectionFilters.staticFilters.channels = [1, 6];
    context.signals.windowForm.value.sectionFilters.dynamicGroups = {
        targeting: [
            {id: 'included', filterId: 'country', selections: [{value: 'CA', label: 'Canada'}]},
            {id: 'disabled', filterId: 'country', enabled: false, selections: [{value: 'GB', label: 'United Kingdom'}]},
        ],
    };

    await act(async () => root.render(<>
        {themeId === 'sample-brand' && <style>{`
            [data-forge-theme="sample-brand"] {
                --forge-text: #fdf4e7;
                --forge-canvas: #182f2a;
                --forge-surface: #223e36;
                --forge-interaction-color: #ffc98d;
            }
        `}</style>}
        <ForgeThemeProvider themeId={themeId} componentSystem="shared" mode={mode}>
            <ForgeThemeBoundary><ReportBuilder container={container} context={context} /></ForgeThemeBoundary>
        </ForgeThemeProvider>
    </>));

    const header = host.querySelector('.forge-list-page__header');
    expect(header.querySelector('h1').textContent).toBe('Report');
    const period = header.querySelector('.forge-list-page__period button');
    expect(period.textContent).toContain('Observation period');
    const reportContent = host.querySelector('.forge-report-list-content [data-forge-report-active-section]');
    expect(reportContent.querySelector('[role="tablist"]')).toBeTruthy();
    expect(reportContent.querySelector('.forge-report-runtime-section-label')?.textContent ?? '').toBe(visibleGroupTitle);

    await act(async () => period.click());
    const yesterday = [...document.querySelectorAll('[role="option"]')].find(option => option.textContent === 'Yesterday');
    await act(async () => yesterday.querySelector('.bp6-menu-item').click());
    const scopeValue = id => getScopeParamValue(context.signals.windowForm.value.sectionFilters, id);
    expect(scopeValue('period').preset).toBe('yesterday');

    const filterToggle = host.querySelector('button[aria-label="Filters"]');
    await act(async () => filterToggle.click());
    const drawer = document.querySelector('.forge-list-page-drawer[role="dialog"]');
    expect(drawer.classList.contains('bp6-position-right')).toBe(true);
    expect(filterToggle.getAttribute('aria-expanded')).toBe('true');
    expect(drawer.closest('[data-forge-theme]').getAttribute('data-forge-theme')).toBe(themeId);
    const applied = () => drawer.querySelector('[aria-label="Applied filters"]');
    const available = () => drawer.querySelector('[aria-label="Available filters"]');
    expect(applied().textContent).toContain('Second mode');
    expect(applied().textContent).toContain('TargetingCountry: Canada');
    expect(applied().textContent).not.toContain('United Kingdom');
    expect(available().textContent).toContain('Region');
    expect(drawer.textContent).not.toContain('Quality level');
    expect(drawer.textContent).not.toContain('Observation period');
    const channels = drawer.querySelector('button[aria-label="Channels"]');
    expect(channels.textContent).toContain('2 selected');
    expect(channels.closest('.forge-report-list-filter-choice').textContent).not.toContain('Display');
    await act(async () => channels.click());
    const choice = label => [...document.querySelectorAll('[aria-label="Channels choices"] input[type="checkbox"]')]
        .find(option => option.closest('label').textContent === label);
    expect(choice('Restricted').disabled).toBe(true);
    expect(choice('Display').checked).toBe(true);
    await act(async () => choice('Display').click());
    expect(scopeValue('channels')).toEqual([6]);
    expect(scopeValue('period').preset).toBe('yesterday');
    expect(choice('Display').checked).toBe(false);
    const channelSearch = document.querySelector('input[aria-label="Find Channels"]');
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(channelSearch, 'CTV');
        channelSearch.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(choice('Display')).toBeUndefined();
    expect(choice('CTV').checked).toBe(true);
    const clear = [...document.querySelectorAll('[aria-label="Channels choices"] button')].find(button => button.textContent === 'Clear Channels');
    await act(async () => clear.click());
    expect(scopeValue('channels')).toEqual([]);
    expect(choice('CTV').checked).toBe(false);
    await act(async () => channels.click());
    expect(host.querySelector('.forge-report-builder__filter-surface, .forge-report-builder__compact-sheet')).toBeNull();
    const choose = (menu, startsWith) => [...menu.querySelectorAll('button')].find(button => button.textContent.startsWith(startsWith));
    await act(async () => choose(applied(), 'Operation mode').click());
    expect(document.querySelector('.forge-list-page-drawer[role="dialog"]')).toBe(drawer);
    expect(drawer.getAttribute('aria-label')).toBe('Operation mode');
    await act(async () => drawer.querySelector('button[aria-label="Operation mode"]').click());
    const firstMode = [...document.querySelectorAll('[aria-label="Operation mode choices"] input[type="radio"]')]
        .find(option => option.closest('label').textContent === 'First mode');
    await act(async () => firstMode.click());
    expect(scopeValue('mode')).toBe(1);
    expect(scopeValue('period').preset).toBe('yesterday');
    await act(async () => drawer.querySelector('button[aria-label="Operation mode"]').click());
    await act(async () => drawer.querySelector('button[aria-label="Back to filters"]').click());
    expect(applied().textContent).toContain('First mode');
    const search = drawer.querySelector('input[aria-label="Search filters"]');
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'Region');
        search.dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(applied()).toBeNull();
    expect(available().textContent).toContain('Region');
    await act(async () => drawer.querySelector('button[aria-label="Close"]').click());
    expect(filterToggle.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[aria-label="Refresh report"], [aria-label="Export report"]')).toBeNull();
    const actions = host.querySelector('.forge-list-page__actions .toolbar-left button.forge-dropdown-trigger');
    expect(actions.textContent).toBe('Actions');
    await act(async () => actions.click());
    const exportOption = document.querySelector('[role="menuitem"][aria-label="Export"]');
    await act(async () => exportOption.querySelector('.bp6-menu-item').click());
    const formats = document.querySelector('ul[aria-label="Export formats"]');
    expect([...formats.querySelectorAll('.bp6-menu-item')].map(item => item.textContent)).toEqual(['PDF', 'CSV', 'XLSX']);
});

it('uses authored section ownership for the actual Builder sidebar without clearing values',async()=>{
 const {default:ReportBuilder}=await import('./ReportBuilder.jsx');
 const {createSectionFilterBuilderFixture}=await import('../../demos/theme/reportSectionFiltersFixture.js');
 const {container,context}=createSectionFilterBuilderFixture();
 window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters',JSON.stringify('report'));
 try {
  await act(async()=>root.render(<ReportBuilder container={container} context={context}/>));
  const filterToggle=host.querySelector('[aria-label="Open report filters and options"]');expect(filterToggle).toBeTruthy();
  await act(async()=>filterToggle.click());
  expect(host.textContent).toContain('Operation mode');expect(host.textContent).not.toContain('Quality level');
  const tab=[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent==='Quality');expect(tab).toBeTruthy();
  await act(async()=>tab.click());
  expect(host.textContent).not.toContain('Operation mode');expect(host.textContent).toContain('Quality level');
  const select=async name=>{const tab=[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent===name);expect(tab).toBeTruthy();await act(async()=>tab.click());};
  await select('Empty');expect(host.textContent).not.toContain('Operation mode');expect(host.textContent).not.toContain('Quality level');expect(host.textContent).toContain('Observation period');
  await select('Inventory');expect(host.textContent).toContain('Operation mode');expect(host.textContent).not.toContain('Quality level');
  expect([...host.querySelectorAll('.forge-report-builder__panel-title')].filter(node=>node.textContent==='Operation mode')).toHaveLength(1);
  expect(context.signals.windowForm.value.sectionFilters.staticFilters.mode).toBe(2);
 } finally {window.localStorage.removeItem('reportBuilder.workspaceMode.desktop.sectionFilters');}
});

it.each(['hidden default','hidden selection','all hidden'])('keeps the actual Builder sidebar on the Runtime fallback: %s',async scenario=>{
 const {default:ReportBuilder}=await import('./ReportBuilder.jsx');
 const {createSectionFilterBuilderFixture}=await import('../../demos/theme/reportSectionFiltersFixture.js');
 const {container,context}=createSectionFilterBuilderFixture();
 const option=scenario==='all hidden'?'showSections':'showOperations';
 const form=context.signals.windowForm.value.sectionFilters;
 form.reportOptions={[option]:scenario!=='hidden default'};
 container.reportBuilder.reportOptions=[{name:option,label:'Show relevant sections',type:'boolean',default:scenario!=='hidden default'}];
 form.reportDocumentBlocks=form.reportDocumentBlocks.map(block=>{
  if(block.id==='inventory')block={...block,blockIds:[]}; // mode belongs only to Operations
  if(block.id==='tabs' && scenario==='hidden selection')block={...block,defaultSectionId:'inventory'};
  if(block.id==='operations' || scenario==='all hidden' && block.kind==='sectionBlock') {
   block={...block,runtime:{visibleWhen:{source:'filters',field:option,equals:true}}};
  }
  return block;
 });
 const inputBefore=JSON.stringify(context.signals.input.value);
 const {getScopeParamValue}=await import('../../reporting/scopeStateModel.js');
 const scopeValues=state=>Object.fromEntries(['mode','quality','period'].map(id=>[id,getScopeParamValue(state,id)]));
 const scopeBefore=JSON.stringify(scopeValues(form));
 const setInput=vi.spyOn(context.handlers.dataSource,'setInputParameters');
 const fetch=vi.spyOn(context.handlers.dataSource,'fetchRecords');
 window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters',JSON.stringify('report'));
 try {
  await act(async()=>root.render(<ReportBuilder container={container} context={context}/>));
  await act(async()=>host.querySelector('[aria-label="Open report filters and options"]').click());
  if(scenario==='hidden selection') {
   expect(host.querySelector('[role="tab"][aria-selected="true"]').textContent).toBe('Inventory');
   const operations=[...host.querySelectorAll('[role="tab"]')].find(node=>node.textContent==='Operations');
   await act(async()=>operations.click());
  }
  if(scenario!=='hidden default') {
   expect(host.textContent).toContain('Operation mode');
   setInput.mockClear();fetch.mockClear();
   const toggle=host.querySelector(`#report-builder-option-${option}`);expect(toggle.checked).toBe(true);
   await act(async()=>toggle.click());
   expect(context.signals.windowForm.value.sectionFilters.reportOptions[option]).toBe(false);
   expect(setInput).not.toHaveBeenCalled();
   // Existing option refreshes still run with the complete, retained scope.
   for(const [request] of fetch.mock.calls)expect(request.parameters.filters).toEqual({mode:2,quality:1});
  }
  const active=host.querySelector('[role="tab"][aria-selected="true"]');
  if(scenario==='all hidden')expect(active).toBeNull();else expect(active?.textContent).toBe('Inventory');
  expect(host.textContent).not.toContain('Operation mode');expect(host.textContent).not.toContain('Quality level');
  expect(host.textContent).toContain('Observation period');
  expect(JSON.stringify(scopeValues(context.signals.windowForm.value.sectionFilters))).toBe(scopeBefore);
  expect(JSON.stringify(context.signals.input.value)).toBe(inputBefore);
 } finally {window.localStorage.removeItem('reportBuilder.workspaceMode.desktop.sectionFilters');}
});

it.each(['empty','populated','failed','partial','warning'])('renders a Builder while an auxiliary chart is pending, then %s',async outcome=>{
 const {default:ReportBuilder}=await import('./ReportBuilder.jsx');
 const {createSectionFilterBuilderFixture}=await import('../../demos/theme/reportSectionFiltersFixture.js');
 const {container,context}=createSectionFilterBuilderFixture();
 // Inject a completed producer warning at the preview boundary; the real
 // Builder, strict materializer, result frame and export controls still run.
 const previewModule=await import('./reportBuilderRuntimePreview.js');
 const buildPreview=previewModule.buildReportBuilderRuntimePreview;
 const warningSpy=outcome==='warning'?vi.spyOn(previewModule,'buildReportBuilderRuntimePreview').mockImplementation(input=>buildPreview({...input,datasetPayloads:input.datasetPayloads?.auxiliary?{...input.datasetPayloads,auxiliary:{...input.datasetPayloads.auxiliary,diagnostics:[{severity:'warning',code:'incomplete',message:'Result incomplete.'}]}}:input.datasetPayloads})):null;
 container.reportBuilder.dimensions=[{id:'category',key:'category',label:'Category',default:true}];
 container.reportBuilder.datasets=[{id:'auxiliary',dataSourceRef:'auxiliaryReader',label:'Auxiliary observations',resultContract:{shape:'rowSet',rowPath:'rows',hasMorePath:'hasMore'},request:{measures:{amount:true},dimensions:{category:true},filters:{},limit:100,offset:0},dimensions:[{id:'category',key:'category',label:'Category',default:true,chartAxis:true}],measures:[{id:'amount',key:'amount',label:'Amount',default:true,format:'number2'}]}];
 context.signals.windowForm.value.sectionFilters.reportDocumentBlocks=[{id:'observations',kind:'chartBlock',title:'Auxiliary observations',datasetRef:'auxiliary',chartSpec:{type:'bar',xField:'category',yFields:['amount']}}];
 let resolve,reject;
 const pending=new Promise((yes,no)=>{resolve=yes;reject=no});
 const fetch=vi.fn(()=>pending);
 const auxiliary={...context,identity:{dataSourceRef:'auxiliaryReader'},handlers:{...context.handlers,dataSource:{...context.handlers.dataSource,fetchRecords:fetch}}};
 context.Context=id=>id==='auxiliaryReader'?auxiliary:context;
 context.handlers.dataSource.fetchRecords=async()=>({rows:[],hasMore:false});
 window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters',JSON.stringify('report'));
 try {
  await act(async()=>{root.render(<ReportBuilder container={container} context={context}/>);await Promise.resolve();});
  expect(fetch).toHaveBeenCalled();
  expect(host.textContent).toMatch(/Preparing report|Refreshing preview|Loading report data/);
  expect([...host.querySelectorAll('button')].find(button=>button.textContent.trim()==='Export')?.disabled).toBe(true);
  expect(host.textContent).not.toContain('Failed to render dashboard block');
  await act(async()=>{if(outcome==='failed')reject(new Error('Auxiliary request failed. Retry loading the data.'));else resolve({rows:outcome==='populated'?[{category:'Example',amount:7}]:[],hasMore:outcome==='partial'});await pending.catch(()=>{});});
  expect(host.textContent).not.toContain('Failed to render dashboard block');
  if(outcome==='warning'){expect(warningSpy).toHaveBeenCalled();}
  if(['failed','partial','warning'].includes(outcome)){expect(host.textContent).toMatch(/couldn't prepare|couldn't compile|request failed/i);expect([...host.querySelectorAll('button')].find(button=>button.textContent.trim()==='Export')?.disabled).toBe(true);}
  else {expect(host.textContent).toContain('Auxiliary observations');expect(host.textContent).not.toMatch(/Preparing report|Refreshing preview/);}
 }finally{warningSpy?.mockRestore();window.localStorage.removeItem('reportBuilder.workspaceMode.desktop.sectionFilters');}
});
