import {applyReportChartSelections} from "../../../../src/reporting/reportPresentationModel.js";
// Envelope adapter restored from the previously embedded implementation.
// All report lowering and rendering algorithms are imported from canonical Forge.
import "./intl-global.js";
import "@formatjs/intl-getcanonicallocales/polyfill-force.js";
import "@formatjs/intl-locale/polyfill-force.js";
import "@formatjs/intl-pluralrules/polyfill-force.js";
import "@formatjs/intl-pluralrules/locale-data/en.js";
import "@formatjs/intl-numberformat/polyfill-force.js";
import "@formatjs/intl-numberformat/locale-data/en.js";
import "@formatjs/intl-datetimeformat/polyfill-force.js";
import "@formatjs/intl-datetimeformat/locale-data/en.js";
import "@formatjs/intl-datetimeformat/add-all-tz.js";
import {buildReportBuilderReportDocument} from "../../../../src/reporting/reportDocumentModel.js";
import {lowerValidatedReportDocument} from "../../../../src/reporting/reportChartValidation.js";
import {buildReportFillFromReportSpec} from "../../../../src/reporting/reportFillModel.js";
import {buildReportPrintFromReportFill} from "../../../../src/reporting/reportPrintModel.js";
import {updateReportDateRangeValue} from "../../../../src/reporting/reportDateRangeValue.js";
import {buildReportBuilderDefaultState, buildReportBuilderRequest} from "../../../../src/components/dashboard/reportBuilderUtils.js";
import {listScopeParamValues, mergeScopeParamValues} from "../../../../src/reporting/scopeStateModel.js";
import {normalizeReportBuilderPredicates} from "../../../../src/components/dashboard/reportBuilderPredicates.js";
import {normalizeReportDatasetScope} from "../../../../src/reporting/reportDatasetScopeModel.js";
import {prepareWindowBuilderExport} from "../../../../src/reporting/windowBuilderExportState.js";
import {mapReportRequestEnvelope, reportRequestWindowIdentity} from "../../../../src/reporting/reportRequestEnvelope.js";
import {isReportRuntimeBlockVisible, normalizeReportRuntimeCondition, resolveReportRuntimeFilterValues} from "../../../../src/reporting/reportBlockRuntimeModel.js";
  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }
  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }
  function mergeObject(base, patch) {
    const result = isObject(base) ? clone(base) : {};
    if (!isObject(patch)) return result;
    Object.keys(patch).forEach((key) => {
      if (isObject(result[key]) && isObject(patch[key])) {
        result[key] = mergeObject(result[key], patch[key]);
      } else {
        result[key] = clone(patch[key]);
      }
    });
    return result;
  }
  function bindInvocationScope(config, state, request, invocation = null) {
    if (!request && !invocation) return state;
    const safe = (name) => typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(name)
      && !["constructor", "prototype", "__proto__"].includes(name);
    const read = (path) => {
      const parts = typeof path === "string" ? path.split(".") : [];
      if (!parts.length || !["filters", "options"].includes(parts[0]) || !parts.every(safe)) return undefined;
      return parts.reduce((value, key) => isObject(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined, request);
    };
    const params = {...(isObject(state.scopeParams) ? state.scopeParams : {})};
    // Admitted control values preserve identity and omission. A producer path
    // shared by two controls cannot supply the missing sibling's state.
    for (const predicate of invocation ? [] : normalizeReportBuilderPredicates(config)) {
      if (!safe(predicate?.id)) continue;
      if (predicate.kind === "dateRange") {
        const start = read(predicate.startParamPath), end = read(predicate.endParamPath);
        if (start !== undefined || end !== undefined) {
          let range = isObject(params[predicate.id]) ? clone(params[predicate.id]) : {};
          if (start !== undefined) range = updateReportDateRangeValue(range, "start", start);
          if (end !== undefined) range = updateReportDateRangeValue(range, "end", end);
          params[predicate.id] = range;
        }
      } else {
        const value = read(predicate.paramPath);
        if (value !== undefined) params[predicate.id] = clone(value);
      }
    }
    for (const [id, edges] of Object.entries(isObject(invocation?.dateRanges) ? invocation.dateRanges : {})) {
      if (!safe(id) || !isObject(edges)) continue;
      let value = isObject(params[id]) ? clone(params[id]) : {};
      for (const edge of ["start", "end"]) {
        if (Object.prototype.hasOwnProperty.call(edges, edge)) value = updateReportDateRangeValue(value, edge, edges[edge]);
      }
      params[id] = value;
    }
    return mergeScopeParamValues(state, {...params, ...(isObject(invocation?.values) ? invocation.values : {})});
  }
  function normalizeDataSources(dataSources) {
    if (dataSources == null) return [];
    if (!isObject(dataSources)) throw new Error("Report envelope dataSources must be an object map.");
    return Object.keys(dataSources).sort().map((id) => {
      const descriptor = dataSources[id];
      if (!isObject(descriptor)) throw new Error(`Report datasource '${id}' must be a trusted descriptor object.`);
      return Object.assign({}, clone(descriptor), {
        id,
        dataSourceRef: String(descriptor.dataSourceRef || descriptor.value || id)
      });
    });
  }
  function authoredReportDocument(envelope, requestBaseParameters = null, sourceValidation = false, scopeParameters = null) {
    var _a5;
    if (!isObject(envelope) || envelope.schemaVersion !== 1 || envelope.format !== "forge.authoredReport") {
      throw new Error("Expected a schema version 1 forge.authoredReport envelope.");
    }
    const sourceDocument = envelope.reportDocument;
    const builderDefinition = envelope.builderDefinition;
    const builder = isObject(builderDefinition) ? builderDefinition.reportBuilder : null;
    if (!isObject(sourceDocument) || !isObject(builder)) {
      throw new Error("Authored reports require a report document and complete reportBuilder definition.");
    }
    const config = clone(builder);
    if (requestBaseParameters) config.request = {...config.request, baseParameters: clone(requestBaseParameters)};
    delete config.document;
    delete config.reportDocument;
    delete config.state;
    const sources = normalizeDataSources(envelope.dataSources);
    if (sources.length > 0 && (!Array.isArray(config.dataSources) || config.dataSources.length === 0)) config.dataSources = sources;
    const sourceBlock = (Array.isArray(sourceDocument.blocks) ? sourceDocument.blocks : []).find((block) => (block == null ? void 0 : block.kind) === "reportBuilderBlock") || null;
    const source = isObject(sourceBlock == null ? void 0 : sourceBlock.source) ? sourceBlock.source : {};
    const containerId = String(source.containerId || source.stateKey || sourceDocument.id || envelope.builderRef || "authoredReport");
    const container = {
      id: containerId,
      stateKey: String(source.stateKey || containerId),
      title: String(sourceDocument.title || (sourceBlock == null ? void 0 : sourceBlock.title) || config.title || "Report"),
      dataSourceRef: String(source.dataSourceRef || ((_a5 = sourceDocument.scope) == null ? void 0 : _a5.dataSourceRef) || config.dataSourceRef || builderDefinition.dataSourceRef || "")
    };
    const authoredBlocks = (Array.isArray(sourceDocument.blocks) ? sourceDocument.blocks : []).filter((block) => (block == null ? void 0 : block.kind) !== "reportBuilderBlock").map((block) => clone(block));
    // Scope metadata is built directly from state. Seed only its missing values
    // from the canonical defaults, then retain saved and invocation precedence.
    const savedState = isObject(envelope.state) ? clone(envelope.state) : {};
    const state = mergeScopeParamValues(savedState, {
      ...listScopeParamValues(buildReportBuilderDefaultState(config)),
      ...listScopeParamValues(savedState),
    });
    if (sourceValidation) {
      const request = buildReportBuilderRequest(config, state);
      const atPath = (path) => path.split(".").reduce((value, key) => value?.[key], request);
      for (const dataset of Array.isArray(config.dataSources) ? config.dataSources : []) {
        // The native grammar still validates every original scope declaration.
        // Only an entirely unbound previousPeriod requires deferral. Supplied
        // dates, including partial or invalid ranges, retain native validation.
        const scope = normalizeReportDatasetScope(dataset?.scope);
        const range = scope?.relativeDateRange;
        if (range?.preset === "previousperiod"
          && atPath(range.startParamPath) == null && atPath(range.endParamPath) == null) {
          dataset.scope = {...scope};
          delete dataset.scope.relativeDateRange;
        }
      }
    }
    const generated = buildReportBuilderReportDocument({
      container,
      config,
      state: bindInvocationScope(config, state, requestBaseParameters, scopeParameters),
      additionalBlocks: authoredBlocks,
      refinements: Array.isArray(sourceDocument.refinements) ? sourceDocument.refinements : [],
      semanticSummary: isObject(sourceDocument.semanticSummary) ? sourceDocument.semanticSummary : null
    });
    const generatedBlock = generated.blocks.find((block) => (block == null ? void 0 : block.kind) === "reportBuilderBlock");
    const finalDocument = mergeObject(generated, sourceDocument);
    const sourceBlocks = Array.isArray(sourceDocument.blocks) ? sourceDocument.blocks : [];
    let inserted = false;
    finalDocument.blocks = sourceBlocks.map((block) => {
      if ((block == null ? void 0 : block.kind) !== "reportBuilderBlock") return clone(block);
      inserted = true;
      return clone(generatedBlock);
    });
    if (!inserted) finalDocument.blocks.push(clone(generatedBlock));
    return finalDocument;
  }
  export function lower(envelopeJSON) {
    if (typeof envelopeJSON !== "string") throw new Error("Authored report input must be JSON text.");
    const envelope = JSON.parse(envelopeJSON);
    const document = authoredReportDocument(envelope);
    return JSON.stringify(lowerValidatedReportDocument(document));
  }
  export function lowerForValidation(envelopeJSON) {
    if (typeof envelopeJSON !== "string") throw new Error("Authored report input must be JSON text.");
    const envelope = JSON.parse(envelopeJSON);
    const document = authoredReportDocument(envelope, null, true);
    return JSON.stringify(lowerValidatedReportDocument(document));
  }
  export function lowerWithRequestBase(inputJSON) {
    const input = JSON.parse(inputJSON);
    const document = authoredReportDocument(input.envelope, input.requestBaseParameters, false, input.scopeParameters);
    return JSON.stringify(lowerValidatedReportDocument(document));
  }
  export function materialize(inputJSON, stage) {
    stage?.("parse");
    const input = JSON.parse(inputJSON);
    if (!isObject(input.reportSpec) || input.reportSpec.kind !== "reportSpec" || !isObject(input.datasets)) throw new Error("Trusted reportSpec and executed datasets required.");
    stage?.("fill");
    const reportFill = buildReportFillFromReportSpec(input.reportSpec, input.datasets, {tablePresentations: input.tablePresentations});
    stage?.("print");
    const reportPrint = buildReportPrintFromReportFill({ reportSpec: input.reportSpec, reportFill });
    if (!reportPrint) throw new Error("Trusted report print materialization failed.");
    stage?.("serialize");
    const output = JSON.stringify({ reportFill, reportPrint });
    stage?.("done");
    return output;
  }

  // Interactive preview needs the fill model. Complete print/export keeps
  // using materialize on a fresh authorized execution.
  export function materializeFill(inputJSON, stage) {
    stage?.("parse");
    const input = JSON.parse(inputJSON);
    if (!isObject(input.reportSpec) || input.reportSpec.kind !== "reportSpec" || !isObject(input.datasets)) throw new Error("Trusted reportSpec and executed datasets required.");
    stage?.("fill");
    const reportFill = buildReportFillFromReportSpec(input.reportSpec, input.datasets, {tablePresentations: input.tablePresentations});
    stage?.("serialize");
    const output = JSON.stringify({ reportFill });
    stage?.("done");
    return output;
  }

export function present(inputJSON) {
 const input=JSON.parse(inputJSON);
 return JSON.stringify(applyReportChartSelections(input.reportSpec,input.chartMetricSelections));
}
export function prepareWindowBuilder(inputJSON) {
 return JSON.stringify(prepareWindowBuilderExport(JSON.parse(inputJSON)));
}
export function reportWindowIdentity(inputJSON) {
 const input = JSON.parse(inputJSON);
 return JSON.stringify(reportRequestWindowIdentity(input.config, input.windowParameters));
}
export function mapReportRequest(inputJSON) {
 const input = JSON.parse(inputJSON);
 return JSON.stringify(mapReportRequestEnvelope(input.config, input.query, input.datasetId));
}
// Resolve only comparisons against known scalar filters. Missing, dynamic,
// malformed and mixed-source conditions stay in the ordinary execution plan.
export function hiddenFilterBlocks(inputJSON) {
  const {scope, conditions} = JSON.parse(inputJSON);
  const filters = resolveReportRuntimeFilterValues(scope?.params);
  const scalar = value => ["number", "string", "boolean"].includes(typeof value);
  function known(condition, budget) {
    if (!isObject(condition) || --budget.left < 0) return false;
    if (Object.keys(condition).some(key => !["field","selector","key","source","equals","notEquals","all"].includes(key))) return false;
    const all = condition.all;
    if (all !== undefined && (!Array.isArray(all) || !all.length || !all.every(c => known(c, budget)))) return false;
    const field = condition.field || condition.selector || condition.key;
    if (!field) return all !== undefined && Object.keys(condition).length === 1;
    if (condition.source !== "filters" && condition.source !== "filter") return false;
    if (typeof field !== "string" || !Object.prototype.hasOwnProperty.call(filters, field) || !scalar(filters[field])) return false;
    const tests = ["equals","notEquals"].filter(key => condition[key] !== undefined);
    return tests.length > 0 && tests.every(key => scalar(condition[key]) && typeof condition[key] === typeof filters[field]);
  }
  return JSON.stringify(Object.keys(conditions).filter(id => {
    const visibleWhen = conditions[id];
    return known(normalizeReportRuntimeCondition(visibleWhen), {left:128}) &&
      !isReportRuntimeBlockVisible({runtime:{visibleWhen}}, {filters});
  }));
}
globalThis.ForgeAuthoredLowerer = {hiddenFilterBlocks, lower, materialize, materializeFill, present, prepareWindowBuilder, reportWindowIdentity, mapReportRequest};
