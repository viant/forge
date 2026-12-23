import React from 'react';
import {createRoot} from 'react-dom/client';
import ReportBuilder from '../../components/dashboard/ReportBuilder.jsx';
import ReportRuntime from '../../components/dashboard/ReportRuntime.jsx';
import {ForgeThemeBoundary, ForgeThemeProvider} from '../../components/ThemeBoundary.jsx';
import {buildReportFillFromReportSpec} from '../../reporting/reportFillModel.js';
import {sectionFilterParams, sectionFilterBlocks, createSectionFilterBuilderFixture} from './reportSectionFiltersFixture.js';
import '@blueprintjs/core/lib/css/blueprint.css';
import '../../packs/blueprint/index.jsx';
import '../../components/dashboard/Dashboard.css';

const {container,context}=createSectionFilterBuilderFixture();
const fixture = context.signals.windowForm.peek().sectionFilters;
const total = {id: 'total', kind: 'kpiBlock', title: 'Sample count', datasetRef: 'primary', valueField: 'amount'};
const inventory = {id: 'inventoryTotal', kind: 'kpiBlock', title: 'Inventory count', datasetRef: 'inventoryReadings', valueField: 'amount'};
const reportDocumentBlocks = sectionFilterBlocks.map(block => {
    if (block.id === 'operations') return {...block, blockIds: ['total', ...block.blockIds]};
    if (block.id === 'inventory') return {...block, blockIds: [...block.blockIds, inventory.id]};
    return block;
});
context.signals.windowForm.value = {sectionFilters: {...fixture, reportDocumentBlocks: [...reportDocumentBlocks, total, inventory]}};
context.handlers.dataSource.fetchRecords = async () => ({rows: [{amount: 5}], hasMore: false});
context.dataSource = {selectors: {data: 'rows'}};
const inventoryContext = {
    dataSource: context.dataSource,
    handlers: {dataSource: {fetchRecords: async () => {
        await new Promise(resolve => setTimeout(resolve, 900));
        return {rows: [{amount: 3}]};
    }}},
};
context.Context = ref => ref === 'inventoryReadings' ? inventoryContext : context;
container.title = 'Observations';
container.parameters = {executeOnOpen: true};
container.table = {presentation: 'list-page'};
const filter = {id: 'includeGroup', label: 'Sample groups', multiple: true, manualEntry: true, paramPath: 'filters.groups'};
Object.assign(container.reportBuilder, {
    filterPresentation: 'pinned-left',
    filterSidebar: {controls: [{id: 'mode', appearance: 'options'}, {id: 'quality', appearance: 'select'}], summaryBlockIds: ['total']},
    dataSources: [{
        id: 'inventoryReadings', dataSourceRef: 'inventoryReadings', request: {filters: {}},
        resultContract: {rowPath: 'rows'}, columnOptions: [{key: 'amount', kind: 'measure'}],
    }],
    staticFilters: sectionFilterParams.map(param => param.id === 'period' ? {...param, presentation: 'inlineToolbar'} : param),
    dynamicFilterGroups: [{id: 'include', filters: [filter]}],
    dynamicFilterFamilies: [{id: 'observations', label: 'Observations', includeFilterIds: [filter.id]}],
});
const mode = new URLSearchParams(window.location.search).get('mode') === 'dark' ? 'dark' : 'light';
window.localStorage.setItem('reportBuilder.workspaceMode.desktop.sectionFilters',JSON.stringify('report'));
window.localStorage.setItem('reportBuilder.workspaceMode.mobile.sectionFilters',JSON.stringify('report'));
function App(){
 const [params,setParams]=React.useState(sectionFilterParams);
 const spec={title:'Operations observations',viewer:{appearance:'document'},scope:{params},blocks:sectionFilterBlocks};
 return <ForgeThemeProvider themeId="report-filter-example" componentSystem="shared" mode={mode}>
 <ForgeThemeBoundary presentation="document"><main style={{maxWidth:1200,margin:'auto',padding:16,background:'var(--forge-canvas)',color:'var(--forge-text)'}}>
  <h1>Section filter controls</h1><p>Independently invented local data. No external transport.</p>
  <section aria-label="Standalone report"><h2>Report controls</h2><ReportRuntime reportSpec={spec} reportFill={buildReportFillFromReportSpec(spec,{})} presentationMode="report" runtimeHandlers={{canEditScopeParam:()=>true,toggleScopeParamOption:(param,value)=>setParams(current=>current.map(entry=>entry.id===param.id?{...entry,value}:entry))}}/></section>
  <section aria-label="Builder report"><h2>Persistent report filters</h2><ReportBuilder container={container} context={context}/></section>
 </main></ForgeThemeBoundary></ForgeThemeProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);
