import { resolveKey } from "../../utils/selector.js";
import {mapReportRequestEnvelope} from "../../reporting/reportRequestEnvelope.js";
import { extractData } from "../dataSourceExtract.js";
import {
    projectLookupSelections,
} from "./reportBuilderUtils.js";
import { resolveReportBuilderDataSourceFetcher } from "./reportBuilderDataSourceFetch.js";
import {
    applyReportBuilderPredicatePrefill,
    resolveReportBuilderDynamicFilterGroups,
} from "./reportBuilderPredicates.js";

export function resolveReportBuilderNotices(config = {}, state = {}) {
    const notices = Array.isArray(config?.notices) ? config.notices : [];
    return notices.map((notice) => {
        const sourcePath = String(notice?.sourcePath || "").trim();
        const rawValue = sourcePath ? resolveKey(state, sourcePath) : undefined;
        const items = Array.isArray(rawValue)
            ? rawValue.filter((entry) => entry !== undefined && entry !== null && entry !== "").map((entry) => String(entry))
            : [];
        return {
            id: String(notice?.id || "").trim(),
            level: String(notice?.level || "info").trim().toLowerCase() || "info",
            title: String(notice?.title || "").trim(),
            description: String(notice?.description || "").trim(),
            items,
        };
    }).filter((notice) => notice.id && notice.items.length > 0);
}

export function resolveReportBuilderHookHandler(builderContext, handlerName = "") {
    const directName = String(handlerName || "").trim();
    if (!directName || !builderContext?.lookupHandler) {
        return null;
    }
    const namespace = String(builderContext?.metadata?.namespace || "").trim();
    const namespacedPrefix = namespace ? `${namespace}.` : "";
    const candidateNames = [];
    const seen = new Set();
    const pushCandidate = (value = "") => {
        const normalized = String(value || "").trim();
        if (!normalized || seen.has(normalized)) {
            return;
        }
        seen.add(normalized);
        candidateNames.push(normalized);
    };
    const segments = directName.split(".").map((segment) => String(segment || "").trim()).filter(Boolean);
    pushCandidate(directName);
    if (namespacedPrefix && directName.startsWith(namespacedPrefix)) {
        pushCandidate(directName.slice(namespacedPrefix.length));
    }
    if (namespace && !directName.startsWith(namespacedPrefix)) {
        pushCandidate(`${namespace}.${directName}`);
    }
    for (let index = 1; index < segments.length; index += 1) {
        pushCandidate(segments.slice(index).join("."));
    }
    let lastError = null;
    for (const candidateName of candidateNames) {
        try {
            return builderContext.lookupHandler(candidateName);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError || new Error(`missing ${directName}`);
}

export function applyReportBuilderStateHook(builderContext, config = {}, state = {}, windowForm = {}) {
    const prefilledState = applyReportBuilderPredicatePrefill(config, state, windowForm);
    const handlerName = String(config?.hooks?.initializeState || "").trim();
    if (!handlerName || !builderContext?.lookupHandler) {
        return prefilledState;
    }
    try {
        const handler = resolveReportBuilderHookHandler(builderContext, handlerName);
        const result = handler({
            context: builderContext,
            state: prefilledState,
            config,
            windowForm,
        });
        return (result && typeof result === "object" && !Array.isArray(result)) ? result : prefilledState;
    } catch (error) {
        console.error("reportBuilder state hook failed", error);
        return prefilledState;
    }
}

export function applyReportBuilderRequestHook(builderContext, config = {}, state = {}, request = {}, {datasetId='primary'} = {}) {
    if (config.request?.envelope) {
        if (!config.request.envelopeContext) return null;
        return mapReportRequestEnvelope(config,request,datasetId);
    }
    const handlerName = String(config?.hooks?.buildRequest || "").trim();
    if (!handlerName || !builderContext?.lookupHandler) {
        return request;
    }
    try {
        const handler = resolveReportBuilderHookHandler(builderContext, handlerName);
        const result = handler({
            context: builderContext,
            request,
            datasetId,
            state,
            config,
        });
        return (result && typeof result === "object" && !Array.isArray(result)) ? result : request;
    } catch (error) {
        console.error("reportBuilder request hook failed", error);
        return request;
    }
}

export function prefillSignature(windowForm = {}) {
    const prefill = windowForm?.prefill;
    if (!prefill || typeof prefill !== "object" || Array.isArray(prefill)) {
        return "";
    }
    const revision = Number(windowForm?.__forge?.prefillRevision || 0);
    return JSON.stringify({
        revision: Number.isFinite(revision) ? revision : 0,
        prefill,
    });
}

export function resolveReportBuilderDatePreset(context, config, state, filter, preset) {
    const name = String(config?.hooks?.resolveDateRangePreset || "").trim();
    if (!name) return undefined;
    const handler = resolveReportBuilderHookHandler(context, name);
    const range = handler?.({context, config, state, filter, preset});
    const valid = value => {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const date = new Date(value + "T00:00:00.000Z");
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if (!valid(range?.start) || !valid(range?.end) || range.start > range.end) {
        throw new Error("The configured date preset did not resolve to a valid range.");
    }
    // Keep the selected label without asking the generic browser-calendar
    // resolver to reinterpret the dates supplied by the application.
    return {appliedPreset: preset, start: range.start, end: range.end};
}

export function reportDefinitionSignature(windowForm = {}) {
    const reportDefinition = windowForm?.reportDefinition;
    const hasReportDefinition = !!reportDefinition && typeof reportDefinition === "object" && !Array.isArray(reportDefinition);
    const runtimeFieldCatalog = windowForm?.FieldCatalog;
    const hasRuntimeFieldCatalog = !!runtimeFieldCatalog && typeof runtimeFieldCatalog === "object" && !Array.isArray(runtimeFieldCatalog);
    if (!hasReportDefinition && !hasRuntimeFieldCatalog) {
        return "";
    }
    const revision = Number(windowForm?.__forge?.reportDefinitionRevision || 0);
    return JSON.stringify({
        revision: Number.isFinite(revision) ? revision : 0,
        ...(hasReportDefinition ? {reportDefinition} : {}),
        ...(hasRuntimeFieldCatalog ? {
            runtimeFieldCatalog,
            reportName: String(windowForm?.ReportName || "").trim(),
        } : {}),
    });
}

function normalizeExecutionBooleanFlag(value = false) {
    if (value === true || value === false) {
        return value;
    }
    const normalized = String(value || "").trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on";
}

export function resolveHostedExecuteOnOpen(container = {}, windowForm = {}) {
    const formValue = windowForm?.executeOnOpen;
    if (formValue !== undefined && formValue !== null) {
        return normalizeExecutionBooleanFlag(formValue);
    }
    return normalizeExecutionBooleanFlag(container?.parameters?.executeOnOpen);
}

export function resolveHostedExecuteOnOpenHostAction({
    executeOnOpen = false,
    windowState = null,
} = {}) {
    if (executeOnOpen !== true) {
        return "skip";
    }
    if (!windowState || typeof windowState !== "object" || Array.isArray(windowState)) {
        return "skip";
    }
    const hostOpenState = String(windowState?.hostOpenState || "").trim().toLowerCase();
    if (hostOpenState === "fresh" || hostOpenState === "") {
        return "execute";
    }
    if (hostOpenState === "historical_replay") {
        return "restore";
    }
    return "skip";
}

export function shouldDeferReportBuilderExecutionForDefinition({
    currentSignature = "",
    committedSignature = "",
} = {}) {
    const current = String(currentSignature || "").trim();
    if (!current) {
        return false;
    }
    return current !== String(committedSignature || "").trim();
}

export function shouldSuppressReportStarterForDefinition({
    reportDefinitionSignature: signature = "",
} = {}) {
    return String(signature || "").trim() !== "";
}

export function shouldDeferReportBuilderRequestForPrefill({
    currentPrefillSignature = "",
    appliedPrefillSignature = "",
} = {}) {
    const current = String(currentPrefillSignature || "").trim();
    if (!current) {
        return false;
    }
    return String(appliedPrefillSignature || "").trim() !== current;
}

// A signature is acknowledged only after the prefilled state is visible to the
// next effect pass. This keeps starter-template and request effects from using
// the stale state captured before the prefill write commits.
export function shouldMarkReportBuilderPrefillApplied({
    currentPrefillSignature = "",
    appliedPrefillSignature = "",
    currentState = {},
    nextState = {},
} = {}) {
    const current = String(currentPrefillSignature || "").trim();
    if (!current || String(appliedPrefillSignature || "").trim() === current) {
        return false;
    }
    return JSON.stringify(nextState) === JSON.stringify(currentState);
}

function findDialogDefinition(builderContext, dialogId = "") {
    const id = String(dialogId || "").trim();
    if (!id) return null;
    const dialogs = Array.isArray(builderContext?.metadata?.dialogs) ? builderContext.metadata.dialogs : [];
    return dialogs.find((entry) => String(entry?.id || "").trim() === id) || null;
}

function inferDialogResolveInput(dialog = {}) {
    const properties = dialog?.properties && typeof dialog.properties === "object" ? dialog.properties : {};
    const quickFilters = Array.isArray(properties.quickFilters) && properties.quickFilters.length > 0
        ? properties.quickFilters
        : (properties.quickFilter ? [properties.quickFilter] : []);
    for (const entry of quickFilters) {
        const field = String(entry?.field || "").trim();
        if (field) {
            return field;
        }
    }
    return "";
}

function resolveLookupHydrationContract({ descriptor = {}, dialog = {}, filterDef = {} } = {}) {
    const resolveInput = String(
        descriptor?.resolveInput
        || filterDef?.lookup?.resolveInput
        || dialog?.properties?.resolveInput
        || inferDialogResolveInput(dialog)
        || "",
    ).trim();
    return {
        resolveInput,
        parameters: descriptor?.parameters && typeof descriptor.parameters === "object"
            ? JSON.parse(JSON.stringify(descriptor.parameters))
            : {},
    };
}

function selectionNeedsLabelHydration(selection = {}) {
    if (!selection || selection.value === undefined || selection.value === null || selection.value === "") {
        return false;
    }
    const valueText = String(selection.value).trim();
    const labelText = String(selection.label ?? "").trim();
    return !labelText || labelText === valueText;
}

export function buildLookupHydrationJobs(builderContext, config = {}, state = {}, resolveLookup) {
    const jobs = [];
    resolveReportBuilderDynamicFilterGroups(config).forEach((group) => {
        const groupId = String(group?.id || "").trim();
        if (!groupId) return;
        (state?.dynamicGroups?.[groupId] || []).forEach((row) => {
            const filterDef = (group.filters || []).find((entry) => String(entry?.id || "").trim() === String(row?.filterId || "").trim());
            if (!filterDef) return;
            const descriptor = resolveLookup?.(group, filterDef, row.id) || {};
            const dialogId = String(descriptor?.dialogId || filterDef?.dialogId || filterDef?.lookup?.dialogId || "").trim();
            const dialog = findDialogDefinition(builderContext, dialogId);
            const dataSourceRef = String(descriptor?.dataSourceRef || filterDef?.lookup?.dataSource || dialog?.dataSourceRef || "").trim();
            const hydration = resolveLookupHydrationContract({ descriptor, dialog, filterDef });
            const resolveInput = String(hydration.resolveInput || "").trim();
            if (!dataSourceRef || !resolveInput) return;
            (row.selections || []).forEach((selection, selectionIndex) => {
                if (!selectionNeedsLabelHydration(selection)) return;
                jobs.push({
                    groupId,
                    rowId: row.id,
                    selectionIndex,
                    value: selection.value,
                    filterDef,
                    dataSourceRef,
                    dataSourceContext: builderContext?.Context?.(dataSourceRef) || null,
                    resolveInput,
                    parameters: hydration.parameters,
                });
            });
        });
    });
    return jobs;
}

async function fetchLookupHydrationRecord(job) {
    const fetcher = resolveReportBuilderDataSourceFetcher(job?.dataSourceContext);
    if (!fetcher) {
        throw new Error("lookup label resolve unavailable: dataSource fetch handler missing");
    }
    const filterSets = Array.isArray(job?.dataSourceContext?.dataSource?.filterSet)
        ? job.dataSourceContext.dataSource.filterSet
        : [];
    const input = filterSets.flatMap((set) => Array.isArray(set?.template) ? set.template : [])
        .find((field) => String(field?.id || "").trim() === job.resolveInput);
    let value = job.value;
    if (String(input?.type || "").trim().toLowerCase() === "int[]") {
        value = (Array.isArray(value) ? value : [value]).map((item) => {
            const number = Number(item);
            if (!Number.isSafeInteger(number)) {
                throw new Error(`lookup label resolve requires an integer for ${job.resolveInput}`);
            }
            return number;
        });
    }
    const body = await fetcher({
        parameters: {
            ...(job?.parameters || {}),
            [job.resolveInput]: value,
        },
    });
    const selectors = job?.dataSourceContext?.dataSource?.selectors || {};
    const paging = job?.dataSourceContext?.dataSource?.paging || null;
    const rows = extractData(selectors, paging, body).records || [];
    return rows[0] || null;
}

export async function hydrateReportBuilderLookupLabels(builderContext, config = {}, state = {}, resolveLookup) {
    const jobs = buildLookupHydrationJobs(builderContext, config, state, resolveLookup);
    if (jobs.length === 0) return null;
    const next = JSON.parse(JSON.stringify(state || {}));
    let changed = false;
    for (const job of jobs) {
        try {
            const record = await fetchLookupHydrationRecord(job);
            if (!record) continue;
            const [projected] = projectLookupSelections(job.filterDef, record);
            if (!projected || !projected.label || String(projected.label).trim() === String(job.value).trim()) {
                continue;
            }
            const rows = next?.dynamicGroups?.[job.groupId] || [];
            const row = rows.find((entry) => entry.id === job.rowId);
            if (!row || !Array.isArray(row.selections) || !row.selections[job.selectionIndex]) {
                continue;
            }
            row.selections[job.selectionIndex] = projected;
            changed = true;
        } catch (error) {
            console.warn("reportBuilder lookup label hydration failed", error);
        }
    }
    return changed ? next : null;
}

export function resolveReportBuilderLookupDescriptor(builderContext, config = {}, state = {}, group = {}, filterDef = {}, rowId = "") {
    const base = filterDef?.lookup && typeof filterDef.lookup === "object"
        ? { ...filterDef.lookup }
        : {};
    const handlerName = String(base?.hook || config?.hooks?.resolveLookup || "").trim();
    if (!handlerName || !builderContext?.lookupHandler) {
        return base;
    }
    try {
        const handler = resolveReportBuilderHookHandler(builderContext, handlerName);
        const resolved = handler({
            context: builderContext,
            config,
            state,
            group,
            filterDef,
            rowId,
        });
        if (!resolved || typeof resolved !== "object" || Array.isArray(resolved)) {
            return base;
        }
        return {
            ...base,
            ...resolved,
        };
    } catch (error) {
        console.error("reportBuilder lookup hook failed", error);
        return base;
    }
}
