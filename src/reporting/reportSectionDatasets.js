import {resolveReportBuilderSectionFilters} from '../components/dashboard/reportBuilderFilterSurface.js';
import {getReportBlockDatasetRefs} from './reportDatasetRefModel.js';
// Derive lazy report fetches only from the selected authored document and its
// declared builder datasets. Ambiguous documents retain full execution.
export function reportSectionDatasets(definition) {
 const blocks=definition?.reportDocument?.blocks;
 const sources=definition?.builderDefinition?.reportBuilder?.dataSources;
 if(!Array.isArray(blocks)||!Array.isArray(sources)||!sources.length)return null;
 const tabs=blocks.find(block=>block?.kind==='tabGroupBlock'&&block.includeUnlistedSections===false);
 const sections=tabs?.sectionIds;
 if(!Array.isArray(sections)||sections.length<2||new Set(sections).size!==sections.length)return null;
 const indexed=new Map(blocks.filter(block=>block?.id).map(block=>[block.id,block]));
 if(indexed.size!==blocks.filter(block=>block?.id).length)return null;
 const known=new Set(sources.map(source=>source?.id).filter(Boolean));
 if(known.size!==sources.length||sections.some(id=>indexed.get(id)?.kind!=='sectionBlock'))return null;
 const owned=new Set();
 const markOwned=id=>{
  if(owned.has(id))return;
  owned.add(id);
  const block=indexed.get(id);
  for(const child of [...(block?.blockIds||[]),...(block?.childBlockIds||[])])markOwned(child);
 };
 for(const id of sections)markOwned(id);
 const common=new Set();
 const collect=(id,found,visited)=>{
  if(visited.has(id))return true;
  visited.add(id);
  const block=indexed.get(id);
  if(!block)return false;
  for(const ref of getReportBlockDatasetRefs(block)){
   if(ref){if(!known.has(ref))return false;found.add(ref);}
  }
  for(const child of [...(block.blockIds||[]),...(block.childBlockIds||[])])if(!collect(child,found,visited))return false;
  return true;
 };
 for(const block of blocks){
  if(owned.has(block.id)||block.kind==='tabGroupBlock'||block.kind==='sectionBlock'||!block.id)continue;
  if(!collect(block.id,common,new Set()))return null;
 }
 const bySection={};
 for(const id of sections){
  const found=new Set(common);
  if(!collect(id,found,new Set())||!found.size)return null;
  bySection[id]=sources.map(source=>source.id).filter(sourceId=>found.has(sourceId));
 }
 const defaultSectionId=sections.includes(tabs.defaultSectionId)?tabs.defaultSectionId:sections[0];
 if(bySection[defaultSectionId].length>=sources.length)return null;
 return {defaultSectionId,bySection};
}

// Resolve the published invocation rule before choosing a tab or requesting its choices.
// The engine independently derives and enforces the selected section's dataset closure.
export function resolveReportSectionSelection(definition, parameters = {}) {
 const metadata = definition?.metadata;
 if (!metadata || !Object.hasOwn(metadata, 'sectionSelection')) return null;
 const rule = metadata.sectionSelection;
 const identifier = value => typeof value === 'string' && !!value && value.trim() === value;
 if (!rule || typeof rule !== 'object' || Array.isArray(rule) ||
     Object.keys(rule).some(key => !['parameter', 'value', 'sectionId'].includes(key)) ||
     !identifier(rule.parameter) || !identifier(rule.sectionId) ||
     !(typeof rule.value === 'string' || typeof rule.value === 'boolean' || Number.isFinite(rule.value))) {
  throw new Error('Invalid report section selection.');
 }
 if (!Object.hasOwn(parameters || {}, rule.parameter)) return null;
 const value = parameters[rule.parameter];
 if (typeof value !== typeof rule.value || (typeof value === 'number' && !Number.isFinite(value))) {
  throw new Error('Invalid parameter type for report section selection.');
 }
 return value === rule.value ? rule.sectionId : null;
}

// Restrict only the controls used for this invocation. Keep the pinned definition
// and the host's ordinary, cross-tab draft validation untouched for full reports.
export function scopeReportSectionFilters(definition, sectionId) {
 if (!definition || !sectionId) return definition;
 const blocks = definition.reportDocument?.blocks ?? definition.reportSpec?.blocks ?? [];
 if (!blocks.some(block => block.kind === 'sectionBlock' && block.id === sectionId)) {
  throw new Error('Report section is unavailable.');
 }
 const builder = definition.builderDefinition?.reportBuilder;
 const scope = definition.reportSpec?.scope;
 const choices = definition.metadata?.previewChoices;
 const result = {...definition};
 if (Array.isArray(builder?.predicates)) {
  const predicates = resolveReportBuilderSectionFilters(builder.predicates, blocks, sectionId);
  result.builderDefinition = {...definition.builderDefinition, reportBuilder: {...builder, predicates}};
 }
 if (Array.isArray(scope?.params)) {
  const params = resolveReportBuilderSectionFilters(scope.params, blocks, sectionId);
  result.reportSpec = {...definition.reportSpec, scope: {...scope, params}};
 }
 if (Array.isArray(choices)) {
  const bindingIds = choices.map(binding => ({id:binding.parameter}));
  const visible = new Set(resolveReportBuilderSectionFilters(bindingIds, blocks, sectionId).map(binding => binding.id));
  result.metadata = {...definition.metadata, previewChoices:choices.filter(binding => visible.has(binding.parameter))};
 }
 return result;
}
