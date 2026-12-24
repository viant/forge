import {buildRuntimeSections} from '../../reporting/reportSections.js';
import {getReportBlockDatasetRefs} from '../../reporting/reportDatasetRefModel.js';
const name = value => String(value || '').trim();
const ids = value => Array.isArray(value) ? value.map(name).filter(Boolean) : [];

// A tabbed report already declares which blocks belong to each section. Use
// that graph to fetch only datasets used by the visible section. An incomplete
// graph returns null so existing full report execution remains authoritative.
export function reportRuntimeSectionDatasets(document, reportSpec, requestedSectionId='') {
  return reportRuntimeSectionPlan(document, reportSpec, requestedSectionId)?.selection ?? null;
}

export function reportRuntimeSectionPlan(document, reportSpec, requestedSectionId='', sharedBlockIds=[]) {
  const blocks=Array.isArray(document?.blocks)?document.blocks:[];
  const datasets=Array.isArray(reportSpec?.datasets)?reportSpec.datasets:[];
  const tab=blocks.find(block=>name(block?.kind)==='tabGroupBlock');
  const sectionIds=ids(tab?.content?.sectionIds||tab?.sectionIds);
  if(!tab||!sectionIds.length||!datasets.length)return null;
  const byId=new Map(blocks.map(block=>[name(block?.id),block]).filter(([id])=>id));
  const specById=new Map((Array.isArray(reportSpec?.blocks)?reportSpec.blocks:[]).map(block=>[name(block?.id),block]));
  if(sectionIds.some(id=>!byId.has(id)||name(byId.get(id)?.kind)!=='sectionBlock'))return null;
  const defaultId=name(tab?.content?.defaultSectionId||tab?.defaultSectionId)||sectionIds[0];
  const selectedId=sectionIds.includes(requestedSectionId)?requestedSectionId:(sectionIds.includes(defaultId)?defaultId:sectionIds[0]);
  const section=byId.get(selectedId);
  const ownedIds=ids(section?.content?.blockIds||section?.blockIds);
  if(!ownedIds.length)return null;
  const knownDatasets=new Set(datasets.map(dataset=>name(dataset?.id)).filter(Boolean));
  const selectedDatasets=new Set(),visited=new Set();
  let complete=true;
  const visit=id=>{
    if(visited.has(id))return;
    visited.add(id);
    const block=byId.get(id);
    if(!block){complete=false;return;}
    // A filled block carries rows and values, not dependency authority. Read
    // nested declarations only from its source spec; older documents retain
    // the known structural fallback without traversing any rendered data.
    const source=specById.get(id),content=block?.content;
    const refs=source?getReportBlockDatasetRefs(source):[
      name(block?.datasetRef||content?.datasetRef),...ids(block?.datasetRefs||content?.datasetRefs),
      name(block?.secondaryDatasetRef||content?.secondaryDatasetRef),
      name(block?.summaryRow?.datasetRef),
      name(block?.sparkline?.datasetRef||content?.sparkline?.datasetRef),
      name(block?.sparkline?.comparisonDatasetRef||content?.sparkline?.comparisonDatasetRef),
      name(block?.chartSpec?.center?.datasetRef||content?.chartSpec?.center?.datasetRef),
    ];
    for(const datasetId of refs){
      if(!datasetId)continue;
      if(!knownDatasets.has(datasetId)){complete=false;continue;}
      selectedDatasets.add(datasetId);
    }
    for(const child of ids(block?.childBlockIds||block?.content?.childBlockIds))visit(child);
  };
  for(const id of ownedIds)visit(id);
  for (const id of ids(sharedBlockIds)) {
    if (byId.has(id)) visit(id);
  }
  if (!complete) return null;
  return {
    selection: {sectionId: selectedId, datasetIds: [...selectedDatasets]},
    blockIds: visited,
  };
}
// Navigation is metadata, independent of whether a dataset completed. Keep the
// declared rail available when the existing execution state displays an error.
export function reportRuntimeSectionNavigation(document) {
  return buildRuntimeSections(Array.isArray(document?.blocks) ? document.blocks : [])
    .map(section => ({id:section.id,label:section.navigationLabel}));
}

export function reportResourceSectionPlan(definition, sectionValue) {
  const selection = definition?.metadata?.sectionSelection;
  if (selection) {
    // Leave matching rules and uncertain comparisons to the producer. An
    // inactive presentation rule should not disable normal tab execution.
    const expected = selection.value;
    const comparable = typeof expected === 'boolean' || typeof expected === 'string' ||
      (Number.isSafeInteger(expected) && (sectionValue === undefined || Number.isSafeInteger(sectionValue)));
    if (!comparable || (sectionValue !== undefined &&
        (typeof sectionValue !== typeof expected || sectionValue === expected))) return null;
  }
  const blocks = definition?.reportDocument?.blocks;
  const builder = definition?.builderDefinition;
  if (!Array.isArray(blocks) || !builder?.dataSourceRef) return null;
  const tabs = blocks.filter(block => block.kind === 'tabGroupBlock');
  if (tabs.length !== 1) return null;
  const tab = tabs[0].content || tabs[0];
  if (tab.includeUnlistedSections !== false || !Array.isArray(tab.sectionIds) || tab.sectionIds.length < 2) return null;
  const sections = buildRuntimeSections(blocks);
  const sources = new Map([
    ['primary', builder.dataSourceRef],
    ...(Array.isArray(builder.reportBuilder?.dataSources) ? builder.reportBuilder.dataSources : [])
      .map(dataset => [dataset.id, dataset.dataSourceRef]),
  ]);
  if (sources.size < 2 || sections.length !== tab.sectionIds.length ||
      sections.some(section => !section.ownedBlockIds.length || section.block?.runtime?.visibleWhen)) return null;
  const pagedDatasets = new Map();
  for (const section of sections) {
    // A single authored table can consume a server page. Any neighboring data
    // block may need a complete dataset, so keep complete fills for that section.
    const [table] = section.items;
    if (section.ownedBlockIds.length !== 1 || table?.kind !== 'tableBlock' ||
        table.runtime?.requireCompleteDataset ||
        (table.childBlockIds || table.content?.childBlockIds)?.length) continue;
    const refs = getReportBlockDatasetRefs(table);
    const datasetId = refs[0];
    const source = definition.dataSources?.[sources.get(datasetId)];
    if (refs.length === 1 && source?.paging?.enabled && source.paging.mode === 'offset'
        && Number.isSafeInteger(source.paging.size) && source.paging.size > 0) {
      pagedDatasets.set(section.id, {id:datasetId, size:source.paging.size});
    }
  }
  return {
    sectionIds: sections.map(section => section.id),
    initialSectionId: sections.some(section => section.id === tab.defaultSectionId)
      ? tab.defaultSectionId : sections[0].id,
    pagedDatasets,
  };
}

// The caller supplies the resolved, authorized catalog for this run. The
// primary dataset has its own request lifecycle, including row enrichment.
export function reportRuntimeSectionReads(datasets, selection, primaryId, workbook = false) {
  if (!selection) return datasets;
  const ids = workbook ? null : new Set(selection.datasetIds);
  return datasets.filter(dataset => dataset.id !== primaryId && (!ids || ids.has(dataset.id)));
}
