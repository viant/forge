import {isScenarioType,scenarioKey,scenarioScopeHandler} from '../scenarios/scenarioContract.js';
import {reportDatasetSortField} from './reportRuntimeTableSort.js';
import {parseReportMarkdownInline} from '../../reporting/reportMarkdownInline.js';
import {validateDonutCenterDataset} from '../donutCenter.js';
import {mergeHierarchySelections} from '../../reporting/reportTableAnalytics.js';
import GeoGeometryMap from './GeoGeometryMap.jsx';
import {resolveReportRuntimeChartRowLimit} from '../chartAppearance.js';
import {buildRuntimeTableRows,buildAnalyticalRuntimeTableRows} from "../../reporting/reportRuntimeTableRows.js";
import ReportDatasetPager from "./ReportDatasetPager.jsx";
import {normalizeReportViewerSettings, resolveReportChartTableSwitch} from "../../reporting/reportViewerSettings.js";
import {DocumentPresentationContext} from '../documentPresentation.js';
import Typography, {typographyProps} from '../Typography.jsx';
import Button from '../Button.jsx';
import ForgeIcon from '../Icon.jsx';
import '../documentPresentation.css';
import './reportDocument.css';
import KpiSparkline from './KpiSparkline.jsx';
import { buildRuntimeSections, resolveRuntimeSectionFilterBars } from "./reportSections.js";
export { buildRuntimeSections } from "./reportSections.js";
import {WorkspacePresentationProvider, useWorkspacePresentation, distinctWorkspaceTitle} from '../../core/context/WorkspacePresentation.jsx';
import { resolveReportRuntimeCompositeOwnership } from "./reportRuntimeStructure.js";
import { compositeBare } from "../../reporting/reportCompositeLayout.js";
import ReportCompositeGrid from './ReportCompositeGrid.jsx';
import {reportExternalLinks} from '../../reporting/reportExternalLinks.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@blueprintjs/core";

import Chart from "../Chart.jsx";
import ChartEmptyState from "../ChartEmptyState.jsx";
import WorldCountryMap from "./WorldCountryMap.jsx";
import {countryDisplayName} from "./worldCountryModel.js";
import ComparisonBars from "../ComparisonBars.jsx";
import SectionTabRail from "../SectionTabRail.jsx";
import {
  REPORT_LAYOUT_GRID_COLUMNS,
  resolveReportLayoutSpan,
} from "../../reporting/reportLayoutModel.js";
import { setSelector } from "../../utils/selector.js";
import DashboardTableContent from "./DashboardTableContent.jsx";
import ReviewTable from "./ReviewTable.jsx";
import {mergeReportTableSelections} from "../../reporting/tableVisualSpec.js";
import {
  formatReportRuntimeRefinement,
  resolveReportRuntimeCompactBindingSummaryChips,
  formatReportRuntimeScopeValue,
  resolveReportRuntimeActiveScopeSummary,
  resolveReportRuntimeChartActionFields,
  resolveReportRuntimeFieldActionKey,
  resolveReportRuntimeBindingSummaryChips,
  resolveReportRuntimeBindingSummary,
  resolveReportRuntimeBlocks,
  resolveReportRuntimeRefinementFields,
  resolveReportRuntimeScopeSummary,
} from "./reportRuntimeModel.js";
import { resolveRuntimeKpiTrend } from "./reportRuntimeKpiTrend.js";
import {
  buildIdleReportRuntimeProviderActionsState,
  buildPendingReportRuntimeProviderActionsState,
  buildResolvedReportRuntimeProviderActionsState,
  loadReportRuntimeProviderActions,
  settleMissingReportRuntimeProviderActionsState,
} from "./reportRuntimeProviderActions.js";
import { resolveReportRuntimeChartInteractionSupport } from "./reportRuntimeChartInteractions.js";
import {
  buildReportRuntimeDiagnosticsViewModel,
  buildReportRuntimeHostIntentViewModel,
} from "./reportRuntimeOverlayViewModel.js";
import { buildReportRuntimeChartInteractionState } from "./reportRuntimeChartInteractionState.js";
import { buildReportRuntimeChartSelectionViewModel } from "./reportRuntimeChartSelectionViewModel.js";
import { executeReportRuntimeAction } from "./reportRuntimeActionExecutor.js";
import {
  buildReportRuntimeTableInteractionState,
} from "./reportRuntimeTableInteractionState.js";
import {
  buildReportRuntimeRefinementBarClearExecution,
  buildReportRuntimeRefinementBarRedoExecution,
  buildReportRuntimeRefinementBarRemoveExecution,
  buildReportRuntimeRefinementBarUndoExecution,
} from "./reportRuntimeRefinementBarExecutionModel.js";
import {
  clearReportRuntimeChartSelection,
  setReportRuntimeChartSelection,
} from "./reportRuntimeChartSelectionState.js";
import { resolveReportRuntimeDrillMetadataProvider } from "./reportRuntimeDrillProvider.js";
import { DEFAULT_GEO_PALETTE, US_STATE_TILES, normalizeGeoKey, resolveGeoTextColor } from "./geoMapUtils.js";
import { buildSemanticFieldGovernanceChipViewModels } from "./semanticFieldGovernanceView.js";
import { formatDashboardValue } from "./dashboardUtils.js";
import { resolveDashboardRowActionIdentity } from "./dashboardRowActionPresentation.js";
import { InlineStaticFilterControl } from "./reportBuilderComponents.jsx";
import { resolveReportDatasetRefResolution } from "../../reporting/reportDatasetRefModel.js";
import { buildReportFillFromReportSpec } from "../../reporting/reportFillModel.js";
import {
  buildReportRuntimeHostExecution,
  buildReportRuntimeSelection,
  isReportRuntimeBlockVisible,
  resolveReportRuntimeBlockRows,
  resolveReportRuntimeFilterValues,
  resolveReportRuntimeHostActions,
  resolveReportRuntimeExternalActions,
  resolveReportRuntimeExternalSelectionLink,
  resolveReportRuntimeSelectionActions,
} from "../../reporting/reportBlockRuntimeModel.js";
import { buildReportRuntimeFilterToolbarModel } from "./reportRuntimeFilterToolbarModel.js";

function normalizeString(value = "") {
  return String(value || "").trim();
}

function cloneValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function titleizeRuntimeField(value = "") {
  const normalized = normalizeString(value);
  if (!normalized) {
    return "";
  }
  return normalized
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\bid\b/gi, "ID")
    .split(/\s+/)
    .filter(Boolean)
    .map((segment) => segment.slice(0, 1).toUpperCase() + segment.slice(1))
    .join(" ");
}

function formatRuntimeRefinementChipLabel(refinement = {}) {
  return formatReportRuntimeRefinement(refinement);
}

function supportsReportRuntimeExecution(execution = null, runtimeHandlers = null) {
  const kind = normalizeString(execution?.kind).toLowerCase();
  if (kind === "keep" || kind === "exclude") {
    return typeof runtimeHandlers?.applyRefinement === "function";
  }
  if (kind === "drill") {
    return typeof runtimeHandlers?.applyDrillTransition === "function";
  }
  if (kind === "detail") {
    return typeof runtimeHandlers?.openDetailTarget === "function";
  }
  if (kind === "host") {
    return typeof runtimeHandlers?.executeHostAction === "function";
  }
  if (kind === "removeRefinement") {
    return typeof runtimeHandlers?.removeRefinement === "function";
  }
  if (kind === "clearrefinements") {
    return typeof runtimeHandlers?.clearRefinements === "function";
  }
  if (kind === "undorefinements") {
    return typeof runtimeHandlers?.undoRefinements === "function";
  }
  if (kind === "redorefinements") {
    return typeof runtimeHandlers?.redoRefinements === "function";
  }
  return false;
}

function createRuntimeContext(dataset = {}, locale = "en-US", { publicMode = false, loading = false, error = null } = {}) {
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : [];
  const diagnostics = Array.isArray(dataset?.provenance?.diagnostics) ? dataset.provenance.diagnostics : [];
  const errorDiagnostic = diagnostics.find((entry) => normalizeString(entry?.severity).toLowerCase() === "error") || null;
  const controlValue = errorDiagnostic && !(publicMode && rows.length > 0)
    ? { loading: false, error: errorDiagnostic?.message || "Dataset failed to load." }
    : { loading, error };
  return {
    locale,
    identity: {
      dataSourceRef: normalizeString(dataset?.dataSourceRef || dataset?.id || "reportRuntime"),
    },
    signals: {
      collection: {
        value: rows,
        peek: () => rows,
      },
      control: {
        value: controlValue,
        peek: () => controlValue,
      },
      selection: {
        value: null,
        peek: () => null,
      },
      collectionInfo: {
        value: {
          hasMore: dataset?.provenance?.hasMore === true,
        },
        peek: () => ({
          hasMore: dataset?.provenance?.hasMore === true,
        }),
      },
    },
  };
}

export {resolveReportRuntimeChartRowLimit} from '../chartAppearance.js';

export function shouldApplyTableDefaultCollapsed(previousDefaultCollapsed, nextDefaultCollapsed, collapsible) {
  return collapsible === true && nextDefaultCollapsed === true && previousDefaultCollapsed !== true;
}


function RuntimePanel({ title = "", subtitle = "", children, className = "", style = {}, headerAction = null }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const presentation = useWorkspacePresentation();
  title = distinctWorkspaceTitle(title, presentation?.sectionLabel);
  return (
    <section
      className={`forge-report-runtime-panel${className ? ` ${className}` : ""}`}
      style={style}
    >
      {title || subtitle || headerAction ? (
        <header className="forge-report-runtime-panel__header">
          <span className="forge-report-runtime-panel__heading">
            {title ? (documentPresentation ? <Typography as="h2" typeRole="heading" className="forge-report-document-panel-title">{title}</Typography> : <h3 className="forge-report-runtime-panel__title">{title}</h3>) : null}
            {subtitle ? (documentPresentation ? <Typography as="p" typeRole="small" className="forge-report-document-panel-subtitle">{subtitle}</Typography> : <p className="forge-report-runtime-panel__subtitle">{subtitle}</p>) : null}
          </span>
          {headerAction}
        </header>
      ) : null}
      {children}
    </section>
  );
}

function resolveRuntimeLayoutSpanForBlock(block = {}) {
  const requestedSpan = resolveReportLayoutSpan(block?.layoutItem);
  const normalizedKind = normalizeString(block?.kind).toLowerCase();
  const columns = Array.isArray(block?.content?.columns)
    ? block.content.columns
    : (Array.isArray(block?.columns) ? block.columns : []);
  if (normalizedKind === "tableblock" && columns.length >= 5) {
    return REPORT_LAYOUT_GRID_COLUMNS;
  }
  if (normalizedKind === "tableblock" && columns.length >= 3 && requestedSpan <= 6) {
    return REPORT_LAYOUT_GRID_COLUMNS;
  }
  if (normalizedKind === "tableblock" && columns.length >= 3) {
    return Math.max(requestedSpan, 8);
  }
  return requestedSpan;
}

function resolveRuntimeLayoutGridColumn(block = {}) {
  const span = resolveRuntimeLayoutSpanForBlock(block);
  return span >= REPORT_LAYOUT_GRID_COLUMNS ? "1 / -1" : `span ${span}`;
}

function resolveRuntimeLayoutGridColumns(viewportWidth = 0) {
  const normalizedWidth = Number(viewportWidth) || 0;
  if (normalizedWidth > 0 && normalizedWidth <= 960) {
    return 1;
  }
  return REPORT_LAYOUT_GRID_COLUMNS;
}

function resolveResponsiveRuntimeLayoutGridColumn(block = {}, gridColumns = REPORT_LAYOUT_GRID_COLUMNS) {
  if (Number(gridColumns || 0) <= 1) {
    return "1 / -1";
  }
  const span = resolveRuntimeLayoutSpanForBlock(block);
  return span >= gridColumns ? "1 / -1" : `span ${Math.max(1, Math.min(gridColumns, span))}`;
}

export function resolveReportRuntimeCompositeLayout(block = {}) {
  const layout = normalizeString(block?.content?.layout || block?.layout);
  return layout === "responsiveGrid" ? "responsiveGrid" : "stack";
}

export function resolveReportRuntimeCompositeColumns(block = {}, viewportWidth = 0) {
  if (resolveReportRuntimeCompositeLayout(block) !== "responsiveGrid") {
    return 1;
  }
  const normalizedWidth = Number(viewportWidth) || 0;
  const runtime = block?.content?.runtime || block?.runtime || {};
  const requestedColumns = (name, fallback, maximum = 3) => {
    const requested = Number(runtime?.[name]);
    return Number.isFinite(requested)
      ? Math.max(1, Math.min(maximum, Math.floor(requested)))
      : fallback;
  };
  const constrainForMinimumWidth = (columns) => {
    const minimumWidth = Number(runtime?.minColumnWidth);
    if (!normalizedWidth || !Number.isFinite(minimumWidth) || minimumWidth <= 0) {
      return columns;
    }
    return Math.max(1, Math.min(columns, Math.floor(normalizedWidth / Math.max(160, minimumWidth)) || 1));
  };
  if (normalizedWidth > 0 && normalizedWidth <= 640) {
    return constrainForMinimumWidth(requestedColumns("mobileColumns", 1));
  }
  if (normalizedWidth > 0 && normalizedWidth <= 960) {
    return constrainForMinimumWidth(requestedColumns("tabletColumns", 2));
  }
  return constrainForMinimumWidth(requestedColumns("desktopColumns", 3, 6));
}

function formatKpiValue(value, format = "", locale = "en-US") {
  if (value == null) {
    return "—";
  }
  if (Array.isArray(value)) {
    return value.map((entry) => formatKpiValue(entry, format, locale)).join(", ");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return formatDashboardValue(value, format, locale);
}

function resolveRuntimeTheme(reportSpec = {}, reportDocument = null) {
  const source = reportSpec?.theme && typeof reportSpec.theme === "object" && !Array.isArray(reportSpec.theme)
    ? reportSpec.theme
    : (reportDocument?.theme && typeof reportDocument.theme === "object" && !Array.isArray(reportDocument.theme) ? reportDocument.theme : {});
  const accentTone = normalizeString(source?.accentTone).toLowerCase();
  const badgePalette = normalizeString(source?.badgePalette).toLowerCase();
  return {
    accentTone: ["blue", "green", "amber", "rose", "slate"].includes(accentTone) ? accentTone : "blue",
    badgePalette: ["soft", "bold"].includes(badgePalette) ? badgePalette : "soft",
  };
}

function resolveRuntimeAccentPalette(accentTone = "blue") {
  switch (normalizeString(accentTone).toLowerCase()) {
    case "green":
      return { accent: "var(--forge-report-accent-green, #16a34a)", background: "var(--forge-report-accent-green-background, #eef8f0)", border: "var(--forge-report-accent-green-border, #cfe7d6)", text: "var(--forge-report-accent-green, #0f6b3a)", chipBackground: "var(--forge-report-accent-green-strong-background, #daf5e4)" };
    case "amber":
      return { accent: "var(--forge-report-accent-amber, #d9822b)", background: "var(--forge-report-accent-amber-background, #fff7e1)", border: "var(--forge-report-accent-amber-border, #f5d28c)", text: "var(--forge-report-accent-amber, #8a5d00)", chipBackground: "var(--forge-report-accent-amber-strong-background, #fff0c2)" };
    case "rose":
      return { accent: "var(--forge-report-accent-rose, #d64545)", background: "var(--forge-report-accent-rose-background, #fff1f0)", border: "var(--forge-report-accent-rose-border, #f5c2c0)", text: "var(--forge-report-accent-rose, #a82a2a)", chipBackground: "var(--forge-report-accent-rose-strong-background, #fde2df)" };
    case "slate":
      return { accent: "var(--forge-report-accent-slate, #5f6b7c)", background: "var(--forge-report-accent-slate-background, #f5f7fa)", border: "var(--forge-report-accent-slate-border, #d8e2eb)", text: "var(--forge-report-accent-slate, #486581)", chipBackground: "var(--forge-report-accent-slate-strong-background, #e9eef4)" };
    case "blue":
    default:
      return { accent: "var(--forge-report-accent-blue, #2f6de1)", background: "var(--forge-report-accent-blue-background, #eef4ff)", border: "var(--forge-report-accent-blue-border, #cddcfd)", text: "var(--forge-report-accent-blue, #2457b8)", chipBackground: "var(--forge-report-accent-blue-strong-background, #e0edff)" };
  }
}

function resolveRuntimeKpiToneStyles(tone = "", theme = {}) {
  const normalizedTone = normalizeString(tone).toLowerCase();
  if (normalizedTone === "danger") {
    return {
      accent: "var(--forge-report-status-danger-border, #d64545)",
      chipBackground: "var(--forge-report-status-danger-background, #fff1f0)",
      chipBorder: "var(--forge-report-status-danger-border, #f5c2c0)",
      chipText: "var(--forge-report-status-danger-foreground, #a82a2a)",
    };
  }
  if (normalizedTone === "warning") {
    return {
      accent: "var(--forge-report-status-warning-border, #d9822b)",
      chipBackground: "var(--forge-report-status-warning-background, #fff7e1)",
      chipBorder: "var(--forge-report-status-warning-border, #f5d28c)",
      chipText: "var(--forge-report-status-warning-foreground, #8a5d00)",
    };
  }
  if (normalizedTone === "success") {
    return {
      accent: "var(--forge-report-status-success-border, #16a34a)",
      chipBackground: "var(--forge-report-status-success-background, #eef8f0)",
      chipBorder: "var(--forge-report-status-success-border, #cfe7d6)",
      chipText: "var(--forge-report-status-success-foreground, #0f6b3a)",
    };
  }
  if (normalizedTone === "info") {
    const accent = resolveRuntimeAccentPalette(theme?.accentTone);
    return {
      accent: accent.accent,
      chipBackground: accent.background,
      chipBorder: accent.border,
      chipText: accent.text,
    };
  }
  const accent = resolveRuntimeAccentPalette(theme?.accentTone);
  return {
    accent: accent.border,
    chipBackground: theme?.badgePalette === "bold" ? accent.chipBackground : "var(--forge-report-surface-subtle, #f7fafc)",
    chipBorder: theme?.badgePalette === "bold" ? accent.border : "var(--forge-report-border, #d8e2eb)",
    chipText: theme?.badgePalette === "bold" ? accent.text : "var(--forge-report-text-muted, #486581)",
  };
}

function resolveRuntimeBadgeToneStyles(tone = "", theme = {}) {
  const normalizedTone = normalizeString(tone).toLowerCase();
  const bold = theme?.badgePalette === "bold";
  if (normalizedTone === "danger") {
    return {
      background: bold ? "var(--forge-report-status-danger-strong-background, #fdd8d5)" : "var(--forge-report-status-danger-background, #fff1f0)",
      border: "var(--forge-report-status-danger-border, #f5c2c0)",
      text: "var(--forge-report-status-danger-foreground, #a82a2a)",
    };
  }
  if (normalizedTone === "warning") {
    return {
      background: bold ? "var(--forge-report-status-warning-strong-background, #ffe2a8)" : "var(--forge-report-status-warning-background, #fff7e1)",
      border: "var(--forge-report-status-warning-border, #f5d28c)",
      text: "var(--forge-report-status-warning-foreground, #8a5d00)",
    };
  }
  if (normalizedTone === "success") {
    return {
      background: bold ? "var(--forge-report-status-success-strong-background, #d5f0dc)" : "var(--forge-report-status-success-background, #eef8f0)",
      border: "var(--forge-report-status-success-border, #cfe7d6)",
      text: "var(--forge-report-status-success-foreground, #0f6b3a)",
    };
  }
  if (normalizedTone === "info") {
    const accent = resolveRuntimeAccentPalette(theme?.accentTone);
    return {
      background: bold ? accent.chipBackground : accent.background,
      border: bold ? accent.accent : accent.border,
      text: accent.text,
    };
  }
  const accent = resolveRuntimeAccentPalette(theme?.accentTone);
  return {
    background: bold ? accent.chipBackground : "var(--forge-report-surface-subtle, #f7fafc)",
    border: bold ? accent.border : "var(--forge-report-border, #d8e2eb)",
    text: bold ? accent.text : "var(--forge-report-text-muted, #486581)",
  };
}

export function ChartSelectionPanel({
  viewModel = null,
  onAction = null,
  onClearSelection = null,
}) {
  const panelClassName = "forge-report-runtime-chart-selection";
  const resolvedViewModel = viewModel && typeof viewModel === "object" && !Array.isArray(viewModel)
    ? viewModel
    : {
      kind: "idle",
      message: "Click a chart mark to apply authored runtime actions.",
    };
  if (resolvedViewModel.kind === "unsupported") {
    return (
      <div className={panelClassName} style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
        {resolvedViewModel.message}
      </div>
    );
  }
  if (resolvedViewModel.kind === "idle") {
    return (
      <div className={panelClassName} style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
        {resolvedViewModel.message}
      </div>
    );
  }
  const canClearSelection = resolvedViewModel.canClearSelection && typeof onClearSelection === "function";
  return (
    <div className={panelClassName} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div className="forge-report-runtime-chart-selection__summary" style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
          <strong style={{ color: "var(--forge-report-text, #182026)" }}>Selected value:</strong> {resolvedViewModel.summary}
        </div>
        {canClearSelection ? (
          <button
            type="button"
            className="forge-report-runtime-chart-selection__clear"
            onClick={onClearSelection}
            style={{
              border: "1px solid var(--forge-report-control-border, #d8e1e8)",
              background: "var(--forge-report-control-surface, #ffffff)",
              color: "var(--forge-report-text-secondary, #30404d)",
              borderRadius: 999,
              padding: "4px 10px",
              cursor: "pointer",
              fontSize: "var(--forge-report-type-caption-size, 11px)",
              lineHeight: "var(--forge-report-type-caption-line-height, normal)",
              fontWeight: 600,
            }}
          >
            Clear selection
          </button>
        ) : null}
      </div>
      {Array.isArray(resolvedViewModel.actions) && resolvedViewModel.actions.length > 0 ? (
        <div className="forge-report-runtime-chart-selection__actions" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {resolvedViewModel.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              className="forge-report-runtime-chart-action"
              data-testid="report-runtime-chart-action"
              data-action-id={resolveDashboardRowActionIdentity(action)}
              data-action-kind={normalizeString(action?.kind).toLowerCase() || "action"}
              onClick={() => onAction?.(action.id)}
              style={{
                border: "1px solid var(--forge-report-control-border, #d8e1e8)",
                background: "var(--forge-report-control-surface, #ffffff)",
                color: "var(--forge-report-text-secondary, #30404d)",
                borderRadius: 999,
                padding: "4px 10px",
                cursor: "pointer",
                fontSize: "var(--forge-report-type-caption-size, 11px)",
                lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                fontWeight: 600,
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function BindingChips({ bindingSummary = null }) {
  const chips = resolveReportRuntimeBindingSummaryChips(bindingSummary);
  if (chips.length === 0) {
    return null;
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {chips.map((chip, index) => (
        <span
          key={`${chip}:${index}`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            fontSize: "var(--forge-report-type-caption-size, 11px)",
            lineHeight: "var(--forge-report-type-caption-line-height, normal)",
            fontWeight: 700,
            color: "var(--forge-report-action, #21538f)",
            background: "var(--forge-report-selected, #eaf3ff)",
            border: "1px solid var(--forge-report-accent-blue-border, #c8dcfb)",
            borderRadius: 999,
            padding: "4px 10px",
            letterSpacing: "0.02em",
          }}
        >
          {chip}
        </span>
      ))}
    </div>
  );
}

function CompactBindingChips({ bindingSummary = null }) {
  const chips = resolveReportRuntimeCompactBindingSummaryChips(bindingSummary);
  if (chips.length === 0) {
    return null;
  }
  return (
    <div
      data-report-runtime-binding-panel="semantic-compact"
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 8,
      }}
      aria-label="Semantic binding"
    >
      {chips.map((chip) => (
        <span
          key={chip}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            border: "1px solid var(--forge-report-border, #d8e1e8)",
            borderRadius: 999,
            background: "var(--forge-report-surface-subtle, #f5f8fb)",
            color: "var(--forge-report-text-secondary, #30404d)",
            padding: "4px 10px",
            fontSize: "var(--forge-report-type-caption-size, 11px)",
            lineHeight: "var(--forge-report-type-caption-line-height, 1.35)",
            fontWeight: 600,
          }}
        >
          {chip}
        </span>
      ))}
    </div>
  );
}

function BindingFieldGovernanceChips({ field = {} }) {
  const governance = field?.governance && typeof field.governance === "object" && !Array.isArray(field.governance)
    ? field.governance
    : {};
  const toneByKind = {
    deprecated: { background: "var(--forge-report-status-danger-background, #fff1f0)", border: "var(--forge-report-status-danger-border, #f5c2c0)", text: "var(--forge-report-status-danger-foreground, #a82a2a)" },
    draft: { background: "var(--forge-report-status-info-background, #eef6ff)", border: "var(--forge-report-status-info-border, #c9dcf8)", text: "var(--forge-report-status-info-foreground, #21538f)" },
    approved: { background: "var(--forge-report-status-success-background, #eef8f2)", border: "var(--forge-report-status-success-border, #cfe7d6)", text: "var(--forge-report-status-success-foreground, #2d6b3f)" },
    certification: { background: "var(--forge-report-status-success-background, #edf7ee)", border: "var(--forge-report-status-success-border, #cde5d1)", text: "var(--forge-report-status-success-foreground, #2d6b3f)" },
    owner: { background: "var(--forge-report-surface-subtle, #f4f7fa)", border: "var(--forge-report-border, #d7e2ee)", text: "var(--forge-report-text-muted, #486579)" },
  };
  const chips = buildSemanticFieldGovernanceChipViewModels(governance)
    .map((chip) => ({
      ...chip,
      tone: toneByKind[chip.tone] || toneByKind.owner,
    }));
  if (chips.length === 0) {
    return null;
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {chips.map((chip) => (
        <span
          key={chip.key}
          style={{
            display: "inline-flex",
            alignItems: "center",
            borderRadius: 999,
            padding: "3px 8px",
            fontSize: "var(--forge-report-type-caption-size, 10px)",
            lineHeight: "var(--forge-report-type-caption-line-height, normal)",
            fontWeight: 700,
            letterSpacing: "0.03em",
            textTransform: "uppercase",
            background: chip.tone.background,
            border: `1px solid ${chip.tone.border}`,
            color: chip.tone.text,
          }}
        >
          {chip.label}
        </span>
      ))}
    </div>
  );
}

function BindingFieldCard({ field = {} }) {
  const label = normalizeString(field?.label || field?.id);
  const rawId = normalizeString(field?.rawId);
  const description = normalizeString(field?.description);
  const category = normalizeString(field?.category);
  const definitionRef = normalizeString(field?.definitionRef);
  if (!label) {
    return null;
  }
  return (
    <div
      style={{
        border: "1px solid var(--forge-report-border, #dbe5ec)",
        borderRadius: 12,
        background: "var(--forge-report-surface, #ffffff)",
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>
          {label}
        </div>
        {category ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                borderRadius: 999,
                padding: "3px 8px",
                fontSize: "var(--forge-report-type-caption-size, 10px)",
                lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                fontWeight: 700,
                letterSpacing: "0.03em",
                textTransform: "uppercase",
                background: "var(--forge-report-surface-subtle, #f1f5f9)",
                border: "1px solid var(--forge-report-border, #d9e2ec)",
                color: "var(--forge-report-text-muted, #486581)",
              }}
            >
              {category}
            </span>
          </div>
        ) : null}
        {rawId ? (
          <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", color: "var(--forge-report-text-muted, #5f6b7c)", fontFamily: "var(--forge-font-family-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)" }}>
            {rawId}
          </div>
        ) : null}
        {definitionRef ? (
          <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", color: "var(--forge-report-text-muted, #5f6b7c)", fontFamily: "var(--forge-font-family-monospace, ui-monospace, SFMono-Regular, Menlo, monospace)", lineHeight: "var(--forge-report-type-caption-line-height, 1.45)" }}>
            {definitionRef}
          </div>
        ) : null}
        {description ? (
          <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.45)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
            {description}
          </div>
        ) : null}
      </div>
      <BindingFieldGovernanceChips field={field} />
    </div>
  );
}

function BindingFieldGroup({ title = "", fields = [] }) {
  const resolvedFields = Array.isArray(fields) ? fields.filter((field) => field && typeof field === "object") : [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #738694)" }}>
        {title}
      </div>
      {resolvedFields.length > 0 ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
          {resolvedFields.map((field, index) => (
            <BindingFieldCard
              key={`${normalizeString(field?.id || field?.rawId || field?.label || "field")}:${index}`}
              field={field}
            />
          ))}
        </div>
      ) : (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          No fields selected.
        </div>
      )}
    </div>
  );
}

function BindingMetadataCard({ label = "", value = "", description = "" }) {
  const resolvedValue = normalizeString(value);
  const resolvedDescription = normalizeString(description);
  if (!resolvedValue && !resolvedDescription) {
    return null;
  }
  return (
    <div
      style={{
        border: "1px solid var(--forge-report-border, #dbe5ec)",
        borderRadius: 12,
        background: "var(--forge-report-surface, #ffffff)",
        padding: 12,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #738694)" }}>
        {label}
      </div>
      {resolvedValue ? (
        <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>
          {resolvedValue}
        </div>
      ) : null}
      {resolvedDescription ? (
        <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.5)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          {resolvedDescription}
        </div>
      ) : null}
    </div>
  );
}

function BindingDetailsPanel({ bindingSummary = null, presentationMode = "preview" }) {
  if (!bindingSummary || typeof bindingSummary !== "object" || Array.isArray(bindingSummary)) {
    return null;
  }
  if (normalizeString(bindingSummary.kind).toLowerCase() !== "semantic") {
    return null;
  }
  if (normalizeString(presentationMode).toLowerCase() === "report") {
    return null;
  }
  return (
    <div
      data-report-runtime-binding-panel="semantic"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        borderTop: "1px solid var(--forge-report-border, #e6edf3)",
        paddingTop: 14,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-action, #21538f)" }}>
          {normalizeString(bindingSummary.title || "Semantic Binding")}
        </div>
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          Governed model and field selections compiled into this runtime artifact.
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        <BindingMetadataCard
          label="Model"
          value={bindingSummary.modelLabel || bindingSummary.modelRef}
          description={bindingSummary.modelDescription}
        />
        <BindingMetadataCard
          label="Entity"
          value={bindingSummary.entityLabel || bindingSummary.entity}
          description={bindingSummary.entityDescription}
        />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
        <BindingFieldGroup
          title={`Selected dimensions (${Number(bindingSummary.dimensionCount || 0)})`}
          fields={bindingSummary.selectedDimensions}
        />
        <BindingFieldGroup
          title={`Selected measures (${Number(bindingSummary.measureCount || 0)})`}
          fields={bindingSummary.selectedMeasures}
        />
        {Number(bindingSummary.parameterCount || 0) > 0 || (Array.isArray(bindingSummary.selectedParameters) && bindingSummary.selectedParameters.length > 0) ? (
          <BindingFieldGroup
            title={`Selected parameters (${Number(bindingSummary.parameterCount || 0)})`}
            fields={bindingSummary.selectedParameters}
          />
        ) : null}
      </div>
    </div>
  );
}

function ActiveScopeSummary({ activeScopeSummary = null }) {
  if (!activeScopeSummary || typeof activeScopeSummary !== "object" || Array.isArray(activeScopeSummary)) {
    return null;
  }
  const items = Array.isArray(activeScopeSummary?.items) ? activeScopeSummary.items : [];
  if (items.length === 0) {
    return null;
  }
  return (
    <div
      data-report-runtime-active-scope-summary="true"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        borderTop: "1px dashed var(--forge-report-border, #cfdced)",
        paddingTop: 12,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-action, #21538f)" }}>
          {normalizeString(activeScopeSummary.title || "Active Refinements")} ({activeScopeSummary.count})
        </div>
        <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.5)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          {normalizeString(activeScopeSummary.description)}
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {items.map((item) => (
          <span
            key={item.id}
            className="forge-report-runtime-active-scope-chip"
            style={{
              display: "inline-flex",
              alignItems: "center",
              fontSize: "var(--forge-report-type-small-size, 12px)",
              lineHeight: "var(--forge-report-type-small-line-height, normal)",
              fontWeight: 600,
              color: "var(--forge-report-action, #21538f)",
              background: "var(--forge-report-selected, #eef4fb)",
              border: "1px solid var(--forge-report-border, #cfdced)",
              borderRadius: 999,
              padding: "4px 10px",
            }}
          >
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ScopeDetailsPanel({ scopeSummary = null, activeScopeSummary = null, presentationMode = "preview" }) {
  if (!scopeSummary || typeof scopeSummary !== "object" || Array.isArray(scopeSummary)) {
    return null;
  }
  const params = Array.isArray(scopeSummary?.params) ? scopeSummary.params : [];
  if (params.length === 0) {
    return null;
  }
  const normalizedPresentationMode = normalizeString(presentationMode).toLowerCase();
  const baselineSubtitle = normalizedPresentationMode === "report"
    ? ""
    : "Baseline filters compiled into this runtime. Live keep, exclude, and drill changes appear in Active refinements.";
  return (
    <div
      data-report-runtime-scope-panel="shared"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        borderTop: "1px solid var(--forge-report-border, #e6edf3)",
        paddingTop: 14,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-action, #21538f)" }}>
          {normalizeString(scopeSummary.title || "Filters")} (baseline)
        </div>
        {baselineSubtitle ? (
          <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
            {baselineSubtitle}
          </div>
        ) : null}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
        {params.map((param) => (
          <BindingMetadataCard
            key={normalizeString(param?.id)}
            label={normalizeString(param?.label || param?.id)}
            value={formatReportRuntimeScopeValue(param)}
            description={normalizeString(param?.description)}
          />
        ))}
      </div>
      <ActiveScopeSummary activeScopeSummary={activeScopeSummary} />
    </div>
  );
}

function DiagnosticsPanel({ diagnostics = [], developerMode = false, onRetryProviderActions = null, providerActionsLoading = false }) {
  const viewModel = buildReportRuntimeDiagnosticsViewModel(diagnostics);
  if (!viewModel.hasDiagnostics) {
    return null;
  }
  if (!developerMode) {
    const hasError = viewModel.diagnostics.some((diagnostic) => normalizeString(diagnostic?.severity).toLowerCase() === "error");
    return (
      <RuntimePanel
        className="forge-report-runtime-diagnostics forge-report-runtime-diagnostics--public"
        title={hasError ? "Report refresh unavailable" : "Report notice"}
      >
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>
          {hasError
            ? "The latest report data could not be refreshed for the current authorized scope. The saved result remains unchanged. Review the report filters and try again."
            : "Some report details are temporarily unavailable. The saved result remains unchanged."}
        </div>
      </RuntimePanel>
    );
  }
  return (
    <RuntimePanel className="forge-report-runtime-diagnostics" title="Runtime Diagnostics">
      <div className="forge-report-runtime-diagnostics__list" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {viewModel.diagnostics.map((diagnostic, index) => {
          const severity = normalizeString(diagnostic?.severity || "info").toLowerCase();
          const tone = severity === "error"
            ? { background: "var(--forge-report-status-danger-background, #fdecea)", border: "var(--forge-report-status-danger-border, #db3737)", text: "var(--forge-report-status-danger-foreground, #a82a2a)" }
            : severity === "warning"
              ? { background: "var(--forge-report-status-warning-background, #fff7e1)", border: "var(--forge-report-status-warning-border, #d9822b)", text: "var(--forge-report-status-warning-foreground, #8a5d00)" }
              : { background: "var(--forge-report-status-info-background, #ebf1f5)", border: "var(--forge-report-status-info-border, #ced9e0)", text: "var(--forge-report-status-info-foreground, #30404d)" };
          return (
            <div
              key={`${diagnostic?.code || "diagnostic"}-${index}`}
              className={`forge-report-runtime-diagnostic-card forge-report-runtime-diagnostic-card--${severity}`}
              style={{
                border: `1px solid ${tone.border}`,
                background: tone.background,
                color: tone.text,
                borderRadius: 10,
                padding: "10px 12px",
                fontSize: "var(--forge-report-type-small-size, 12px)",
                lineHeight: "var(--forge-report-type-small-line-height, 1.5)",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div>
                  <strong style={{ textTransform: "uppercase", fontSize: "var(--forge-report-type-caption-size, 10px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", letterSpacing: "0.04em" }}>
                    {severity}
                  </strong>
                  {" "}
                  {diagnostic?.message || diagnostic?.code || "Unknown runtime diagnostic."}
                </div>
                {diagnostic?.suggestedFix ? (
                  <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.5)", color: tone.text }}>
                    {diagnostic.suggestedFix}
                  </div>
                ) : null}
                {diagnostic?.code === "actionProviderFailed" && typeof onRetryProviderActions === "function" ? (
                  <div>
                    <button
                      type="button"
                      onClick={onRetryProviderActions}
                      disabled={providerActionsLoading}
                      style={{
                        border: `1px solid ${tone.border}`,
                        background: providerActionsLoading ? "var(--forge-report-disabled-surface, #f4f7fa)" : "var(--forge-report-control-surface, #ffffff)",
                        color: providerActionsLoading ? "var(--forge-report-disabled-text, #98a2b3)" : tone.text,
                        borderRadius: 999,
                        padding: "4px 10px",
                        fontSize: "var(--forge-report-type-caption-size, 11px)",
                        lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                        fontWeight: 600,
                        cursor: providerActionsLoading ? "not-allowed" : "pointer",
                      }}
                    >
                      {providerActionsLoading ? "Retrying action provider" : "Retry action provider"}
                    </button>
                  </div>
                ) : null}
                {diagnostic?.code || diagnostic?.blockId || diagnostic?.path ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {diagnostic?.code ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          border: `1px solid ${tone.border}`,
                        background: "var(--forge-report-surface-translucent, #ffffffaa)",
                          borderRadius: 999,
                          padding: "2px 8px",
                          fontSize: "var(--forge-report-type-caption-size, 10px)",
                          lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                          fontWeight: 700,
                          color: tone.text,
                        }}
                      >
                        {diagnostic.code}
                      </span>
                    ) : null}
                    {diagnostic?.blockId ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          border: `1px solid ${tone.border}`,
                          background: "var(--forge-report-surface-translucent, #ffffffaa)",
                          borderRadius: 999,
                          padding: "2px 8px",
                          fontSize: "var(--forge-report-type-caption-size, 10px)",
                          lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                          color: tone.text,
                        }}
                      >
                        Block {diagnostic.blockId}
                      </span>
                    ) : null}
                    {diagnostic?.path ? (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          border: `1px solid ${tone.border}`,
                          background: "var(--forge-report-surface-translucent, #ffffffaa)",
                          borderRadius: 999,
                          padding: "2px 8px",
                          fontSize: "var(--forge-report-type-caption-size, 10px)",
                          lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                          color: tone.text,
                        }}
                      >
                        {diagnostic.path}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </RuntimePanel>
  );
}

export function isReportRuntimeRefreshDiagnostic(diagnostic = null) {
  const code = normalizeString(diagnostic?.code).toLowerCase();
  return code.startsWith("runtimepreviewdataset")
    || code.startsWith("runtimepreviewfreshness")
    || code === "reportsectionunavailable"
    || code === "reportsectionnotice";
}

export function hasUsableReportRuntimeData(reportFill = null) {
  const hasDatasetRows = (Array.isArray(reportFill?.datasets) ? reportFill.datasets : [])
    .some((dataset) => Array.isArray(dataset?.rows) && dataset.rows.length > 0);
  if (hasDatasetRows) {
    return true;
  }
  return (Array.isArray(reportFill?.blocks) ? reportFill.blocks : []).some((block) => {
    const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
      ? block.content
      : {};
    return Number(content?.rowCount || 0) > 0
      || (Array.isArray(content?.resolvedRows) && content.resolvedRows.length > 0)
      || (Array.isArray(content?.items) && content.items.length > 0)
      || (Array.isArray(content?.resolvedChart?.rows) && content.resolvedChart.rows.length > 0)
      || (content?.value !== undefined && content?.value !== null);
  });
}

export function resolvePublicReportRuntimeDiagnostics(diagnostics = [], reportFill = null) {
  const source = Array.isArray(diagnostics) ? diagnostics : [];
  if (!hasUsableReportRuntimeData(reportFill)) {
    return source;
  }
  // A populated saved report is the usable public state. Runtime/provider
  // diagnostics describe refresh mechanics and remain available in developer
  // mode, but must not replace or globally warn over materialized report data.
  return [];
}

export function sanitizeReportRuntimeDiagnostics(diagnostics = [], publicMode = false) {
  const source = Array.isArray(diagnostics) ? diagnostics : [];
  if (!publicMode) return source;
  return source.map((diagnostic) => {
    if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic)) return diagnostic;
    const severity = normalizeString(diagnostic?.severity || "info").toLowerCase();
    return {
      ...diagnostic,
      code: severity === "error" ? "reportSectionUnavailable" : "reportSectionNotice",
      message: severity === "error"
        ? "This report section could not be refreshed for the current authorized scope."
        : "Some report details are temporarily unavailable.",
      suggestedFix: "",
    };
  });
}

function BlockDiagnosticsCallout({ diagnostics = [], onRetryProviderActions = null, providerActionsLoading = false }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const warningDiagnostics = buildReportRuntimeDiagnosticsViewModel(diagnostics).diagnostics
    .filter((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() !== "error");
  if (warningDiagnostics.length === 0) {
    return null;
  }
  if (documentPresentation) return <div className="forge-report-document-diagnostics">{warningDiagnostics.map((diagnostic,index) => <div key={`${diagnostic.code}:${diagnostic.path}:${index}`} className="forge-report-document-diagnostic" data-forge-status="warning">
    <Typography as="p" typeRole="body">{normalizeString(diagnostic.message || "Runtime warning.")}</Typography>
    {normalizeString(diagnostic.suggestedFix) ? <Typography as="p" typeRole="small">{normalizeString(diagnostic.suggestedFix)}</Typography> : null}
    {diagnostic.code === "actionProviderFailed" && typeof onRetryProviderActions === "function" ? <Button variant="secondary" size="compact" onClick={onRetryProviderActions} disabled={providerActionsLoading}>{providerActionsLoading ? "Retrying action provider" : "Retry action provider"}</Button> : null}
  </div>)}</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
      {warningDiagnostics.map((diagnostic, index) => (
        <div
          key={`${normalizeString(diagnostic?.code || "diagnostic")}:${normalizeString(diagnostic?.path || "")}:${index}`}
          style={{
            border: "1px solid var(--forge-report-status-warning-border, #d9b25f)",
            background: "var(--forge-report-status-warning-background, #fff7e6)",
            borderRadius: 10,
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-status-warning-foreground, #8a5d00)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
            {normalizeString(diagnostic?.message || "Runtime warning.")}
          </div>
          {normalizeString(diagnostic?.suggestedFix) ? (
            <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", color: "var(--forge-report-status-warning-foreground, #8a5d00)", lineHeight: "var(--forge-report-type-caption-line-height, 1.5)" }}>
              {normalizeString(diagnostic.suggestedFix)}
            </div>
          ) : null}
          {diagnostic?.code === "actionProviderFailed" && typeof onRetryProviderActions === "function" ? (
            <div>
              <button
                type="button"
                onClick={onRetryProviderActions}
                disabled={providerActionsLoading}
                style={{
                  border: "1px solid var(--forge-report-status-warning-border, #d9b25f)",
                  background: providerActionsLoading ? "var(--forge-report-disabled-surface, #f4f7fa)" : "var(--forge-report-control-surface, #ffffff)",
                  color: providerActionsLoading ? "var(--forge-report-disabled-text, #98a2b3)" : "var(--forge-report-status-warning-foreground, #8a5d00)",
                  borderRadius: 999,
                  padding: "4px 10px",
                  fontSize: "var(--forge-report-type-caption-size, 11px)",
                  lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                  fontWeight: 600,
                  cursor: providerActionsLoading ? "not-allowed" : "pointer",
                }}
              >
                {providerActionsLoading ? "Retrying action provider" : "Retry action provider"}
              </button>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function BlockErrorCallout({ diagnostic = null }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  if (!diagnostic) {
    return null;
  }
  if (documentPresentation) return <div className="forge-report-document-diagnostic" data-forge-status="danger" role="alert">
    <Typography as="p" typeRole="body">{diagnostic.message}</Typography>
    {normalizeString(diagnostic.suggestedFix) ? <Typography as="p" typeRole="small">{normalizeString(diagnostic.suggestedFix)}</Typography> : null}
  </div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-status-danger-foreground, #a82a2a)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
        {diagnostic.message}
      </div>
      {normalizeString(diagnostic?.suggestedFix) ? (
        <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", color: "var(--forge-report-status-warning-foreground, #8a5d00)", lineHeight: "var(--forge-report-type-caption-line-height, 1.5)" }}>
          {normalizeString(diagnostic.suggestedFix)}
        </div>
      ) : null}
    </div>
  );
}

function buildBlockDiagnosticsIndex(diagnostics = []) {
  const next = new Map();
  (Array.isArray(diagnostics) ? diagnostics : []).forEach((diagnostic) => {
    const blockId = normalizeString(diagnostic?.blockId);
    if (!blockId) {
      return;
    }
    const current = next.get(blockId) || [];
    current.push(diagnostic);
    next.set(blockId, current);
  });
  return next;
}

function resolveRuntimeBlockDatasetRef(block = {}, {
  availableDatasetRefs = [],
} = {}) {
  const paramDatasetRef = Array.isArray(block?.content?.params)
    ? normalizeString(block.content.params.find((param) => normalizeString(param?.datasetRef))?.datasetRef)
    : "";
  return resolveReportDatasetRefResolution({
    preferredDatasetRef: normalizeString(block?.datasetRef || paramDatasetRef),
    availableDatasetRefs,
    fallbackDatasetRef: "primary",
  });
}

function resolveDatasetBackedBlockDiagnostics(block = {}, diagnostics = [], dataset = null, publicMode = false) {
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content) ? block.content : {};
  const datasetHasUsableRows = (Array.isArray(dataset?.rows) && dataset.rows.length > 0)
    || Number(content?.rowCount || 0) > 0
    || (content?.value !== undefined && content?.value !== null)
    || (Array.isArray(content?.resolvedRows) && content.resolvedRows.length > 0)
    || (Array.isArray(content?.items) && content.items.length > 0)
    || (Array.isArray(content?.resolvedChart?.rows) && content.resolvedChart.rows.length > 0);
  const resolvedDiagnostics = (Array.isArray(diagnostics) ? diagnostics : [])
    .filter((diagnostic) => !(publicMode && datasetHasUsableRows && isReportRuntimeRefreshDiagnostic(diagnostic)));
  const datasetDiagnostics = Array.isArray(dataset?.provenance?.diagnostics)
    ? dataset.provenance.diagnostics
    : [];
  if (datasetDiagnostics.length === 0 || (publicMode && datasetHasUsableRows)) {
    return resolvedDiagnostics;
  }
  const normalizedBlockId = normalizeString(block?.id);
  const combined = [...resolvedDiagnostics];
  const seen = new Set(
    combined.map((diagnostic) => [
      normalizeString(diagnostic?.severity),
      normalizeString(diagnostic?.code),
      normalizeString(diagnostic?.path),
      normalizeString(diagnostic?.message),
      normalizeString(diagnostic?.suggestedFix),
    ].join("::")),
  );
  datasetDiagnostics.forEach((diagnostic, index) => {
    if (!diagnostic || typeof diagnostic !== "object" || Array.isArray(diagnostic)) {
      return;
    }
    const normalizedDiagnostic = {
      ...cloneValue(diagnostic),
      ...(normalizedBlockId ? { blockId: normalizedBlockId } : {}),
      ...(normalizeString(diagnostic?.id) ? {} : { id: `${normalizedBlockId || "block"}:datasetDiagnostic:${index + 1}` }),
    };
    const key = [
      normalizeString(normalizedDiagnostic?.severity),
      normalizeString(normalizedDiagnostic?.code),
      normalizeString(normalizedDiagnostic?.path),
      normalizeString(normalizedDiagnostic?.message),
      normalizeString(normalizedDiagnostic?.suggestedFix),
    ].join("::");
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    combined.push(normalizedDiagnostic);
  });
  return combined;
}

function HostIntentPanel({ hostIntent = null, runtimeHandlers = null }) {
  const viewModel = buildReportRuntimeHostIntentViewModel(hostIntent, {
    canClearHostIntent: typeof runtimeHandlers?.clearDetailState === "function"
      || typeof runtimeHandlers?.clearHostIntent === "function",
  });
  if (!viewModel.hasHostIntent) {
    return null;
  }
  return (
    <RuntimePanel
      className="forge-report-runtime-host-intent"
      title={viewModel.hostIntent.title}
      subtitle={viewModel.hostIntent.description}
    >
      <div className="forge-report-runtime-host-intent__content" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="forge-report-runtime-host-intent__badges" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, color: "var(--forge-report-action, #21538f)", background: "var(--forge-report-selected, #eaf3ff)", border: "1px solid var(--forge-report-accent-blue-border, #c8dcfb)", borderRadius: 999, padding: "4px 10px" }}>
            {viewModel.hostIntent.intentKind}
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text-muted, #5f6b7c)", background: "var(--forge-report-surface-subtle, #f4f7fa)", border: "1px solid var(--forge-report-border, #d8e1e8)", borderRadius: 999, padding: "4px 10px" }}>
            {viewModel.hostIntent.navigationMode}
          </span>
        </div>
        <div className="forge-report-runtime-host-intent__target" style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-secondary, #30404d)", lineHeight: "var(--forge-report-type-small-line-height, 1.6)" }}>
          <strong style={{ color: "var(--forge-report-text, #182026)" }}>Target:</strong> {viewModel.hostIntent.targetRef}
        </div>
        {viewModel.hostIntent.parameters.length > 0 ? (
          <div className="forge-report-runtime-host-intent__parameters" style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            {viewModel.hostIntent.parameters.map(({ key, value }) => (
              <span
                key={key}
                className="forge-report-runtime-host-intent__parameter"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  border: "1px solid var(--forge-report-border, #d4dee8)",
                  background: "var(--forge-report-surface-subtle, #f7fafc)",
                  borderRadius: 999,
                  padding: "6px 10px",
                  fontSize: "var(--forge-report-type-small-size, 12px)",
                  lineHeight: "var(--forge-report-type-small-line-height, normal)",
                  color: "var(--forge-report-text-secondary, #30404d)",
                }}
              >
                <strong style={{ color: "var(--forge-report-text, #182026)" }}>{key}</strong>
                <span>{value}</span>
              </span>
            ))}
          </div>
        ) : null}
        {viewModel.canClearHostIntent ? (
          <div>
            <button
              type="button"
              onClick={() => {
                if (typeof runtimeHandlers?.clearDetailState === "function") {
                  runtimeHandlers.clearDetailState();
                  return;
                }
                runtimeHandlers.clearHostIntent?.();
                runtimeHandlers.clearDetailDiagnostic?.();
              }}
              style={{
                border: "1px solid var(--forge-report-control-border, #d8e1e8)",
                background: "var(--forge-report-control-surface, #ffffff)",
                color: "var(--forge-report-text-secondary, #30404d)",
                borderRadius: 999,
                padding: "4px 10px",
                cursor: "pointer",
                fontSize: "var(--forge-report-type-caption-size, 11px)",
                lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                fontWeight: 600,
              }}
            >
              Dismiss intent
            </button>
          </div>
        ) : null}
      </div>
    </RuntimePanel>
  );
}

function renderRuntimeMarkdownInline(value = "", documentPresentation = false) {
  return parseReportMarkdownInline(value || "").map((run,index)=>{
    if(run.fontWeight==='bold italic')return <strong key={index}><em>{run.text}</em></strong>;
    if(run.fontWeight==='bold')return <strong key={index}>{run.text}</strong>;
    if(run.fontWeight==='italic')return <em key={index}>{run.text}</em>;
    if(run.code){
      if(documentPresentation)return <Typography key={index} as="code" typeRole="code" className="forge-report-document-code">{run.text}</Typography>;
      return <code key={index} style={{ fontSize: "0.92em", background: "var(--forge-report-surface-subtle, #eef3f8)", borderRadius: 4, padding: "1px 4px" }}>{run.text}</code>;
    }
    return run.text;
  });
}

export function RuntimeMarkdownBody({ markdown = "" }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const firstContentLine = lines.findIndex(line => line.trim());
  const lastContentLine = lines.length - 1 - [...lines].reverse().findIndex(line => line.trim());
  let blockEnd = -1;
  const renderedLines = lines
    .map((line, index) => {
      if (index <= blockEnd) return null;
      const fence = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/);
      if (fence && (fence[1][0] !== "`" || !fence[2].includes("`"))) {
        const marker = fence[1][0];
        const close = new RegExp(`^ {0,3}${marker}{${fence[1].length},}\\s*$`);
        let end = index + 1;
        while (end < lines.length && !close.test(lines[end])) end++;
        blockEnd = end;
        if (documentPresentation) return <Typography key={index} as="pre" typeRole="code" className="forge-report-document-code-block"><code>{lines.slice(index+1,end).join('\n')}</code></Typography>;
        // React escapes the literal payload. Code must not pass through inline
        // Markdown processing or lose selector spacing, line breaks or symbols.
        return (
          <pre key={index} style={{ margin: 0, padding: "10px 12px", maxWidth: "100%", overflowX: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--forge-report-surface-subtle, #eef3f8)", borderRadius: 8 }}>
            <code>{lines.slice(index + 1, end).join("\n")}</code>
          </pre>
        );
      }
      const trimmed = normalizeString(line);
      if (!trimmed) {
        if (documentPresentation) return null;
        return index > firstContentLine && index < lastContentLine
          ? <div key={index} aria-hidden="true" data-report-markdown-blank-line style={{minHeight: "0.5em"}} /> : null;
      }
      if (documentPresentation) {
        // shortcut: flat lists only; extend the block parser when nested lists are required.
        const firstItem = trimmed.match(/^(\d+)\.\s+(.*)$|^[-*+]\s+(.*)$/);
        if (firstItem) {
          const ordered = firstItem[1] !== undefined;
          const items = [];
          let end = index;
          for (; end < lines.length; end++) {
            const candidate = lines[end].trim();
            if (!candidate) continue;
            const item = candidate.match(ordered ? /^(\d+)\.\s+(.*)$/ : /^[-*+]\s+(.*)$/);
            if (!item) break;
            items.push(<Typography key={end} as="li" typeRole="body" value={ordered ? Number(item[1]) : undefined}>{renderRuntimeMarkdownInline(item[ordered ? 2 : 1], true)}</Typography>);
          }
          blockEnd = end - 1;
          return <Typography key={index} as={ordered ? 'ol' : 'ul'} typeRole="body" className="forge-report-document-list" start={ordered ? Number(firstItem[1]) : undefined}>{items}</Typography>;
        }
        const heading = trimmed.match(/^#{1,2}\s+(.*)/);
        return <Typography key={index} as={heading ? 'h3' : 'p'} typeRole={heading ? 'section' : 'body'} className="forge-report-document-copy">{renderRuntimeMarkdownInline(heading ? heading[1] : trimmed,true)}</Typography>;
      }
      if (trimmed.startsWith("## ")) {
        return <h4 key={index} style={{ margin: 0, fontSize: "var(--forge-report-type-section-size, 16px)", lineHeight: "var(--forge-report-type-section-line-height, normal)", color: "var(--forge-report-text, #182026)" }}>{renderRuntimeMarkdownInline(trimmed.slice(3))}</h4>;
      }
      if (trimmed.startsWith("# ")) {
        return <h3 key={index} style={{ margin: 0, fontSize: "var(--forge-report-type-heading-size, 18px)", lineHeight: "var(--forge-report-type-heading-line-height, normal)", color: "var(--forge-report-text, #182026)" }}>{renderRuntimeMarkdownInline(trimmed.slice(2))}</h3>;
      }
      if (/^\d+\.\s+/.test(trimmed)) {
        return <p key={index} style={{ margin: 0, fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>{renderRuntimeMarkdownInline(trimmed)}</p>;
      }
      if (/^[-*+]\s+/.test(trimmed)) {
        return <p key={index} style={{ margin: 0, fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>• {renderRuntimeMarkdownInline(trimmed.replace(/^[-*+]\s+/, ""))}</p>;
      }
      if (trimmed.startsWith("> ")) {
        return (
          <p
            key={index}
            style={{
              margin: 0,
              fontSize: "var(--forge-report-type-body-size, 13px)",
              lineHeight: "var(--forge-report-type-body-line-height, 1.6)",
              color: "var(--forge-report-text-muted, #486581)",
              border: "1px solid var(--forge-report-border, #d8e2eb)",
              borderRadius: 8,
              background: "var(--forge-report-surface-subtle, transparent)",
              padding: "8px 10px",
            }}
          >
            {renderRuntimeMarkdownInline(trimmed.slice(2))}
          </p>
        );
      }
      return <p key={index} style={{ margin: 0, fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>{renderRuntimeMarkdownInline(trimmed)}</p>;
    })
    .filter(Boolean);
  return (
    <div className={documentPresentation ? 'forge-report-document-prose' : undefined} style={documentPresentation ? undefined : { display: "flex", flexDirection: "column", gap: 8 }}>
      {renderedLines}
    </div>
  );
}

function MarkdownBlock({ block = {} }) {
  const markdown = String(block?.content?.markdown || block?.markdown || "");
  const lines = markdown.split(/\n+/).filter((line) => line.length > 0);
  const title = normalizeString(block?.title || block?.content?.title);
  const firstLine = normalizeString(lines[0] || "");
  const firstHeadingText = firstLine.startsWith("## ")
    ? normalizeString(firstLine.slice(3))
    : (firstLine.startsWith("# ") ? normalizeString(firstLine.slice(2)) : "");
  const bare=compositeBare(block);
  const panelTitle = bare || firstHeadingText && title && firstHeadingText.toLowerCase() === title.toLowerCase()
    ? ""
    : title;
  return (
    <RuntimePanel title={panelTitle} style={bare ? {border:0,padding:0,background:'transparent',boxShadow:'none'} : undefined}>
      <RuntimeMarkdownBody markdown={markdown || "No narrative content."} />
      {reportExternalLinks(block).map(link=><Typography as="p" typeRole="body" key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a></Typography>)}
    </RuntimePanel>
  );
}

function BadgesBlock({ block = {}, locale = "en-US", theme = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const items = (Array.isArray(content?.items) ? content.items : Array.isArray(block?.items) ? block.items : [])
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .map((item) => {
      const explicitDisplayValue = item?.displayValue;
      const formattedDisplayValue = normalizeString(item?.format)
        && item?.value !== undefined
        && item?.value !== null
        && String(item?.value) !== ""
          ? formatDashboardValue(item.value, item.format, locale)
          : item?.value;
      const resolvedDisplayValue = explicitDisplayValue !== undefined && explicitDisplayValue !== null && String(explicitDisplayValue) !== ""
        ? explicitDisplayValue
        : formattedDisplayValue;
      return {
        id: normalizeString(item?.id || item?.label || item?.value),
        label: normalizeString(item?.label),
        value: item?.value,
        displayValue: resolvedDisplayValue === undefined || resolvedDisplayValue === null || String(resolvedDisplayValue) === ""
          ? ""
          : String(resolvedDisplayValue),
        tone: normalizeString(item?.tone || "info"),
      };
    })
    .filter((item) => item.label || item.displayValue);
  if (documentPresentation) return <RuntimePanel title={normalizeString(block?.title || content?.title)}>
    <div className="forge-report-document-badges">
      {items.length ? items.map((item, index) => <Typography key={item.id || index} as="span" typeRole="small"
        className="forge-report-document-badge" data-forge-status={item.tone}>
        {item.displayValue ? `${item.label}: ${item.displayValue}` : item.label}
      </Typography>) : <Typography as="p" typeRole="body">No status information available.</Typography>}
    </div>
  </RuntimePanel>;
  return (
    <RuntimePanel title={normalizeString(block?.title || content?.title || "Status Pills")}>
      {items.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No status information available.
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {items.map((item, index) => {
            const toneStyles = resolveRuntimeBadgeToneStyles(item.tone, theme);
            return (
              <span
                key={item.id || `${item.label}_${index + 1}`}
                data-report-runtime-badge-tone={normalizeString(item.tone).toLowerCase() || "info"}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: "var(--forge-report-type-small-size, 12px)",
                  lineHeight: "var(--forge-report-type-small-line-height, normal)",
                  fontWeight: 700,
                  color: toneStyles.text,
                  background: toneStyles.background,
                  border: `1px solid ${toneStyles.border}`,
                  borderRadius: 999,
                  padding: "6px 12px",
                }}
              >
                {item.displayValue ? `${item.label}: ${item.displayValue}` : item.label}
              </span>
            );
          })}
        </div>
      )}
    </RuntimePanel>
  );
}

function isSummaryMetric(block) {
  const content = block.content || {};
  return !content.secondaryField && !content.sparkline && !content.bodyMarkdown && !content.description
    && !["body", "both"].includes(normalizeString(content.presentationMode || block.presentationMode).toLowerCase());
}

function KpiBlock({ block = {}, diagnostics = [], locale = "en-US", onRetryProviderActions = null, providerActionsLoading = false, theme = {}, standalone = false }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const rowCount = Math.max(0, Number(content?.rowCount || 0) || 0);
  const hasPrimaryValue = content?.value !== undefined && content?.value !== null;
  const hasSecondaryValue = !!content?.secondaryField
    && content?.secondaryValue !== undefined
    && content?.secondaryValue !== null;
  const secondaryTrend = content?.secondaryTrend === true || block?.secondaryTrend === true;
  const secondaryNumeric = Number(content?.secondaryValue);
  const secondaryTrendStyle = resolveRuntimeKpiTrend(content?.secondaryValue, secondaryTrend);
  const secondaryArrow = secondaryTrendStyle.arrow;
  const formattedSecondaryValue = hasSecondaryValue
    ? formatKpiValue(content?.secondaryValue, normalizeString(content?.secondaryFormat), locale)
    : "";
  const signedSecondaryValue = secondaryTrend && Number.isFinite(secondaryNumeric) && secondaryNumeric > 0 && !String(formattedSecondaryValue).startsWith("+")
    ? `+${formattedSecondaryValue}`
    : formattedSecondaryValue;
  const toneStyles = resolveRuntimeKpiToneStyles(content?.tone, theme);
  const blockTitle = normalizeString(block?.title || content?.title || "KPI");
  const valueLabel = normalizeString(content?.valueLabel || content?.valueField || "Value");
  const formattedPrimaryValue = `${formatKpiValue(
    content?.value,
    normalizeString(content?.valueFormat || content?.format),
    locale,
  )}${normalizeString(content?.suffix || block?.suffix)}`;
  const showValueLabel = !!valueLabel && valueLabel.toLowerCase() !== blockTitle.toLowerCase();
  const presentationMode = ["body", "both"].includes(normalizeString(content?.presentationMode || block?.presentationMode).toLowerCase())
    ? normalizeString(content?.presentationMode || block?.presentationMode).toLowerCase()
    : "card";
  const showCard = presentationMode !== "body";
  const bodyMarkdown = String(content?.bodyMarkdown || "");
  const showBody = presentationMode !== "card" && !!bodyMarkdown.trim();
  const invalidDiagnostic = (Array.isArray(diagnostics) ? diagnostics : [])
    .find((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() === "error")
    || null;
  const compactMetric = standalone && !invalidDiagnostic && isSummaryMetric(block);
  if (documentPresentation) return <section className={`forge-report-document-metric${compactMetric ? ' forge-report-document-metric--standalone' : ''}`} data-report-runtime-kpi-tone={normalizeString(content?.tone) || 'neutral'}>
    <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading}/>
    {invalidDiagnostic ? <BlockErrorCallout diagnostic={invalidDiagnostic}/> : !rowCount || !hasPrimaryValue ?
      <dl>
        <Typography as="dt" typeRole="label">{blockTitle === 'KPI' ? valueLabel : blockTitle}</Typography>
        <Typography as="dd" typeRole="body">{normalizeString(content?.emptyLabel || 'No KPI value available.')}</Typography>
      </dl> : <>
      {showCard ? <>
        <dl>
          <Typography as="dt" typeRole="label">{blockTitle === 'KPI' ? valueLabel : blockTitle}</Typography>
          <Typography as="dd" typeRole="metric">{formattedPrimaryValue}</Typography>
        </dl>
        {showValueLabel && blockTitle !== 'KPI' ? <Typography as="p" typeRole="metadata">{valueLabel}</Typography> : null}
        {hasSecondaryValue ? <Typography as="p" typeRole="small" className="forge-report-document-comparison"
          data-report-runtime-kpi-trend-row={secondaryTrendStyle.kind}>
          <span>{normalizeString(content?.secondaryLabel || content?.secondaryField)}</span>
          <span data-report-runtime-kpi-trend={secondaryTrendStyle.kind}>{signedSecondaryValue}</span>
        </Typography> : null}
      </> : null}
      {showBody ? <RuntimeMarkdownBody markdown={bodyMarkdown}/> : null}
      {!showCard && !showBody ? <RuntimeMarkdownBody markdown={`${valueLabel}: ${formattedPrimaryValue}`}/> : null}
      {showCard && content.sparkline ? <KpiSparkline content={content.sparkline} label={`${blockTitle} trend over the selected period`}/> : null}
    </>}
    {content.description ? <Typography as="p" typeRole="metadata">{content.description}</Typography> : null}
  </section>;
  return (
    <RuntimePanel
      className="forge-report-runtime-kpi-panel"
      title={blockTitle}
      subtitle={normalizeString(content?.description)}
      style={{
        background: toneStyles.chipBackground,
        borderColor: toneStyles.chipBorder,
      }}
    >
      <div
        data-report-runtime-kpi-tone={normalizeString(content?.tone).toLowerCase() || "neutral"}
        data-report-runtime-kpi-accent={secondaryTrend ? secondaryTrendStyle.kind : "neutral"}
        style={{
          height: 4,
          width: 32,
          borderRadius: 999,
          background: secondaryTrend ? secondaryTrendStyle.color : toneStyles.accent,
          marginBottom: 2,
        }}
      />
      <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {invalidDiagnostic ? (
        <BlockErrorCallout diagnostic={invalidDiagnostic} />
      ) : rowCount === 0 || !hasPrimaryValue ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          {normalizeString(content?.emptyLabel || "No KPI value available.")}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {showCard ? (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {showValueLabel ? (
                  <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
                    {valueLabel}
                  </span>
                ) : null}
                <span className="forge-report-runtime-kpi-value" style={{ fontWeight: 800, lineHeight: "var(--forge-report-type-metric-line-height, 1.1)", color: "var(--forge-report-text, #182026)", fontVariantNumeric: "tabular-nums" }}>
                  {formattedPrimaryValue}
                </span>
              </div>
              {hasSecondaryValue ? (
                <div
                  data-report-runtime-kpi-trend-row={secondaryTrendStyle.kind}
                  style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: secondaryTrendStyle.color }}
                >
                  <strong style={{ color: "inherit" }}>
                    {normalizeString(content?.secondaryLabel || content?.secondaryField)}
                  </strong>
                  <span
                    data-report-runtime-kpi-trend={secondaryTrendStyle.kind}
                    style={{ color: secondaryTrendStyle.color, fontWeight: secondaryTrend ? 700 : 400 }}
                  >
                    {secondaryArrow ? `${secondaryArrow} ` : ""}{signedSecondaryValue}
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
          {showBody ? (
            <div
              style={{
                borderTop: showCard ? "1px solid var(--forge-report-border, #e6edf3)" : "none",
                paddingTop: showCard ? 10 : 0,
              }}
            >
              <RuntimeMarkdownBody markdown={bodyMarkdown} />
            </div>
          ) : null}
          {!showCard && !showBody ? (
            <RuntimeMarkdownBody markdown={`${valueLabel}: ${formattedPrimaryValue}`} />
          ) : null}
        </div>
      )}
      {!invalidDiagnostic && showCard && content.sparkline ? <KpiSparkline content={content.sparkline} label={`${blockTitle} trend over the selected period`}/> : null}
    </RuntimePanel>
  );
}

function CollectionBlock({ block = {}, diagnostics = [], locale = "en-US", onRetryProviderActions = null, providerActionsLoading = false, theme = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const configurationDiagnostic = normalizeString(block?.itemTitleField) ? null : {
    code: "documentBlockCollectionTitleFieldMissing",
    severity: "error",
    blockId: normalizeString(block?.id),
    message: `${normalizeString(block?.title || content?.title || "Collection")} does not define a collection title field.`,
    suggestedFix: "Edit the collection block and select a title field for each repeated item.",
  };
  const effectiveDiagnostics = configurationDiagnostic
    ? [...(Array.isArray(diagnostics) ? diagnostics : []), configurationDiagnostic]
    : (Array.isArray(diagnostics) ? diagnostics : []);
  const invalidDiagnostic = effectiveDiagnostics
    .find((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() === "error")
    || null;
  const items = (Array.isArray(content?.items) ? content.items : [])
    .filter((item) => item && typeof item === "object" && !Array.isArray(item));
  const gridColumns = Math.max(1, Math.min(4, Math.trunc(Number(content?.columns || 2)) || 2));
  const layout = normalizeString(content?.layout).toLowerCase() === "list" ? "list" : "grid";
  if (documentPresentation) return <RuntimePanel title={normalizeString(block?.title || content?.title)} subtitle={normalizeString(content?.description)}>
    <BlockDiagnosticsCallout diagnostics={effectiveDiagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading}/>
    {invalidDiagnostic ? <BlockErrorCallout diagnostic={invalidDiagnostic}/> : !items.length ?
      <Typography as="p" typeRole="body">{normalizeString(content?.emptyLabel || 'No collection items available.')}</Typography> :
      <div className="forge-report-document-collection" data-layout={layout} style={{'--forge-report-collection-columns':layout === 'list' ? 1 : gridColumns}}>
        {items.map((item,index) => <section key={item.id || index}>
          <Typography as="h3" typeRole="label">{item.markerColor?<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" style={{marginInlineEnd:"var(--forge-spacing-2, 8px)"}}><rect width="12" height="12" fill={item.markerColor}/></svg>:null}{normalizeString(item.title || `Item ${index+1}`)}</Typography>
          {item.toneLabel ? <Typography as="p" typeRole="small" className="forge-report-document-badge" data-forge-status={item.tone}>{item.toneLabel}</Typography> : null}
          {item.valueLabel ? <dl><Typography as="dt" typeRole="metadata">{item.valueLabel}</Typography><Typography as="dd" typeRole="metric">{formatKpiValue(item.value,normalizeString(item.valueFormat || item.format),locale)}</Typography></dl> : null}
          {item.secondaryLabel ? <Typography as="p" typeRole="body">{item.secondaryLabel}: {formatKpiValue(item.secondaryValue,normalizeString(item.secondaryFormat),locale)}</Typography> : null}
          {String(item.bodyMarkdown || '').trim() ? <RuntimeMarkdownBody markdown={item.bodyMarkdown}/> : null}
        </section>)}
      </div>}
  </RuntimePanel>;
  return (
    <RuntimePanel
      className="forge-report-runtime-collection-panel"
      title={normalizeString(block?.title || content?.title || "Collection")}
      subtitle={normalizeString(content?.description)}
    >
      <BlockDiagnosticsCallout diagnostics={effectiveDiagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {invalidDiagnostic ? (
        <BlockErrorCallout diagnostic={invalidDiagnostic} />
      ) : items.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          {normalizeString(content?.emptyLabel || "No collection items available.")}
        </div>
      ) : (
        <div
          className="forge-report-runtime-collection-grid"
          style={{'--forge-report-collection-columns': layout === 'list' ? 1 : gridColumns}}
        >
          {items.map((item, index) => {
            const title = normalizeString(item?.title || `Item ${index + 1}`);
            const valueLabel = normalizeString(item?.valueLabel || item?.valueField || "");
            const secondaryLabel = normalizeString(item?.secondaryLabel || item?.secondaryField || "");
            const bodyMarkdown = String(item?.bodyMarkdown || "");
            const toneStyles = resolveRuntimeBadgeToneStyles(item?.tone, theme);
            const backgroundColor = normalizeString(item?.backgroundColor) || toneStyles.background;
            const borderColor = normalizeString(item?.borderColor) || toneStyles.border;
            const textColor = normalizeString(item?.textColor) || toneStyles.color;
            return (
              <div
                key={normalizeString(item?.id || title || `item_${index + 1}`)}
                style={{
                  border: `1px solid ${borderColor || "var(--forge-report-border, #dbe5ec)"}`,
                  borderRadius: 12,
                  background: backgroundColor || "var(--forge-report-surface, #fff)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ fontSize: "var(--forge-report-type-body-size, 14px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 700, color: textColor || "var(--forge-report-text, #182026)" }}>{item.markerColor?<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><rect width="12" height="12" fill={item.markerColor}/></svg>:null}{title}</div>
                  {normalizeString(item?.toneLabel) ? (
                    <span style={{ fontSize: "var(--forge-report-type-caption-size, 10px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: textColor || "var(--forge-report-text-secondary, #30404d)" }}>
                      {normalizeString(item.toneLabel)}
                    </span>
                  ) : null}
                </div>
                {valueLabel ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
                      {valueLabel}
                    </span>
                    <span style={{ fontSize: "var(--forge-report-type-metric-size, 24px)", fontWeight: 800, lineHeight: "var(--forge-report-type-metric-line-height, 1.1)", color: "var(--forge-report-text, #182026)", fontVariantNumeric: "tabular-nums" }}>
                      {formatKpiValue(item?.value, normalizeString(item?.valueFormat || item?.format), locale)}
                    </span>
                  </div>
                ) : null}
                {secondaryLabel ? (
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
                    <strong style={{ color: "var(--forge-report-text, #182026)" }}>{secondaryLabel}</strong>
                    <span>{formatKpiValue(item?.secondaryValue, normalizeString(item?.secondaryFormat), locale)}</span>
                  </div>
                ) : null}
                {bodyMarkdown.trim() ? <RuntimeMarkdownBody markdown={bodyMarkdown} /> : null}
              </div>
            );
          })}
        </div>
      )}
    </RuntimePanel>
  );
}

function SectionHeaderBlock({ block = {}, headerAction = null }) {
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  return (
    <RuntimePanel
      className="forge-report-runtime-section-panel"
      headerAction={headerAction}
      title={normalizeString(block?.title || content?.title || "Section")}
      subtitle={normalizeString(content?.subtitle || block?.subtitle)}
    >
      {normalizeString(content?.description || block?.description) ? (
        <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>
          {normalizeString(content?.description || block?.description)}
        </div>
      ) : null}
    </RuntimePanel>
  );
}

function hasSectionHeaderDetail(block = {}, headerAction = null, navigationLabel = "") {
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  return Boolean(
    headerAction
    || distinctWorkspaceTitle(normalizeString(block?.title || content?.title), navigationLabel)
    || normalizeString(content?.subtitle || block?.subtitle)
    || normalizeString(content?.description || block?.description),
  );
}

function StepperBlock({ block = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const steps = (Array.isArray(content?.steps) ? content.steps : [])
    .filter((step) => step && typeof step === "object" && !Array.isArray(step));
  if (documentPresentation) return <RuntimePanel className="forge-report-runtime-stepper-panel"
    title={normalizeString(block.title || content.title || "Process")} subtitle={normalizeString(content.description)}>
    {steps.length ? <Typography as="ol" typeRole="body" className="forge-report-document-steps">
      {steps.map((step,index) => <li key={normalizeString(step.id || `step_${index + 1}`)}>
        {step.title ? <Typography as="h3" typeRole="label">{normalizeString(step.title)}</Typography> : null}
        {String(step.body || '').trim() ? <RuntimeMarkdownBody markdown={String(step.body)}/> : null}
      </li>)}
    </Typography> : <Typography as="p" typeRole="body">No process steps configured.</Typography>}
  </RuntimePanel>;
  return (
    <RuntimePanel
      className="forge-report-runtime-stepper-panel"
      title={normalizeString(block?.title || content?.title || "Process")}
      subtitle={normalizeString(content?.description)}
    >
      {steps.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No process steps configured.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {steps.map((step, index) => (
            <div
              key={normalizeString(step?.id || `step_${index + 1}`)}
              style={{
                display: "grid",
                gridTemplateColumns: "40px minmax(0, 1fr)",
                gap: 12,
                alignItems: "start",
                border: "1px solid var(--forge-report-border, #dbe5ec)",
                borderRadius: 12,
                background: "var(--forge-report-surface, #fff)",
                padding: 12,
              }}
            >
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  background: "var(--forge-report-action, #1d4ed8)",
                  color: "var(--forge-report-text-inverse, #fff)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "var(--forge-report-type-body-size, 13px)",
                  lineHeight: "var(--forge-report-type-body-line-height, normal)",
                  fontWeight: 800,
                }}
              >
                {index + 1}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {normalizeString(step?.title) ? (
                  <div style={{ fontSize: "var(--forge-report-type-body-size, 14px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>{normalizeString(step.title)}</div>
                ) : null}
                {String(step?.body || "").trim() ? (
                  <RuntimeMarkdownBody markdown={String(step.body || "")} />
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </RuntimePanel>
  );
}

function resolveInfoPanelToneStyles(tone = "", theme = {}) {
  const normalized = normalizeString(tone).toLowerCase();
  if (normalized === "warning") {
    return { border: "var(--forge-report-status-warning-border, #f5c542)", background: "var(--forge-report-status-warning-background, #fff9e6)", eyebrow: "var(--forge-report-status-warning-foreground, #8a5d00)" };
  }
  if (normalized === "danger") {
    return { border: "var(--forge-report-status-danger-border, #f5c2c0)", background: "var(--forge-report-status-danger-background, #fff5f4)", eyebrow: "var(--forge-report-status-danger-foreground, #a82a2a)" };
  }
  if (normalized === "success") {
    return { border: "var(--forge-report-status-success-border, #b7e4c7)", background: "var(--forge-report-status-success-background, #f1fbf5)", eyebrow: "var(--forge-report-status-success-foreground, #0a6640)" };
  }
  const accent = resolveRuntimeAccentPalette(theme?.accentTone);
  return { border: accent.border, background: accent.background, eyebrow: accent.text };
}

function DocumentNotice({block}) {
  const content = block.content || {};
  const tone = normalizeString(content.tone || block.tone || 'neutral');
  const badges = Array.isArray(content.badges || block.badges) ? content.badges || block.badges : [];
  const icon = normalizeString(content.icon || block.icon);
  const warning = tone === "warning";
  return <section className="forge-report-document-assessment" data-forge-status={tone}>
    <div className="forge-report-document-assessment-heading" {...(warning ? typographyProps("label") : {})}>
      {icon ? <ForgeIcon name={icon}/> : null}
      <Typography as="h2" typeRole={warning ? "label" : "heading"}>{normalizeString(block.title || content.title)}</Typography>
    </div>
    {content.eyebrow || block.eyebrow ? <Typography as="p" typeRole="metadata">{content.eyebrow || block.eyebrow}</Typography> : null}
    {content.description || block.description ? <Typography as="p" typeRole="body">{content.description || block.description}</Typography> : null}
    {badges.length ? <div className="forge-report-document-badges">{badges.map((badge,index)=><Typography key={index} as="span" typeRole="small" className="forge-report-document-badge" data-forge-status={tone}>{badge}</Typography>)}</div> : null}
    {content.body || block.body ? <RuntimeMarkdownBody markdown={content.body || block.body}/> : null}
  </section>;
}

function InfoPanelBlock({ block = {}, theme = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const tone = resolveInfoPanelToneStyles(content?.tone || block?.tone, theme);
  if (documentPresentation) return <DocumentNotice block={block}/>;
  return (
    <section
      style={{
        border: `1px solid ${tone.border}`,
        borderRadius: 16,
        background: tone.background,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
      data-report-runtime-info-panel-tone={normalizeString(content?.tone || block?.tone).toLowerCase() || "info"}
    >
      {normalizeString(content?.eyebrow || block?.eyebrow) ? (
        <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: tone.eyebrow }}>
          {normalizeString(content?.eyebrow || block?.eyebrow)}
        </div>
      ) : null}
      <div style={{ fontSize: "var(--forge-report-type-heading-size, 18px)", lineHeight: "var(--forge-report-type-heading-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>
        {normalizeString(block?.title || content?.title || "Info Panel")}
      </div>
      {normalizeString(content?.description || block?.description) ? (
        <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>
          {normalizeString(content?.description || block?.description)}
        </div>
      ) : null}
      {String(content?.body || block?.body || "").trim() ? (
        <RuntimeMarkdownBody markdown={String(content?.body || block?.body || "")} />
      ) : null}
    </section>
  );
}

function resolveCalloutToneStyles(tone = "", theme = {}) {
  const normalized = normalizeString(tone).toLowerCase();
  if (normalized === "warning") {
    return { border: "var(--forge-report-status-warning-border, #f5c542)", background: "var(--forge-report-status-warning-background, #fff9e6)", accent: "var(--forge-report-status-warning-foreground, #8a5d00)", chipBackground: "var(--forge-report-status-warning-strong-background, #fff0c2)" };
  }
  if (normalized === "danger") {
    return { border: "var(--forge-report-status-danger-border, #f5c2c0)", background: "var(--forge-report-status-danger-background, #fff5f4)", accent: "var(--forge-report-status-danger-foreground, #a82a2a)", chipBackground: "var(--forge-report-status-danger-strong-background, #fde2df)" };
  }
  if (normalized === "success") {
    return { border: "var(--forge-report-status-success-border, #b7e4c7)", background: "var(--forge-report-status-success-background, #f1fbf5)", accent: "var(--forge-report-status-success-foreground, #0a6640)", chipBackground: "var(--forge-report-status-success-strong-background, #daf5e4)" };
  }
  const accent = resolveRuntimeAccentPalette(theme?.accentTone);
  return { border: accent.border, background: accent.background, accent: accent.accent, chipBackground: accent.chipBackground };
}

function CalloutBlock({ block = {}, theme = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const tone = resolveCalloutToneStyles(content?.tone || block?.tone, theme);
  const badges = (Array.isArray(content?.badges) ? content.badges : Array.isArray(block?.badges) ? block.badges : [])
    .map((badge) => normalizeString(badge))
    .filter(Boolean);
  const icon = normalizeString(content?.icon || block?.icon);
  if (documentPresentation) return <DocumentNotice block={block}/>;
  return (
    <section
      style={{
        border: `1px solid ${tone.border}`,
        borderRadius: 16,
        background: tone.background,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
      data-report-runtime-callout-tone={normalizeString(content?.tone || block?.tone).toLowerCase() || "info"}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {icon ? (
          <span style={{ fontSize: "var(--forge-report-type-heading-size, 18px)", lineHeight: 1, color: tone.accent }}>{icon}</span>
        ) : null}
        <div style={{ fontSize: "var(--forge-report-type-heading-size, 18px)", lineHeight: "var(--forge-report-type-heading-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>
          {normalizeString(block?.title || content?.title || "Callout")}
        </div>
      </div>
      {normalizeString(content?.description || block?.description) ? (
        <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, 1.6)", color: "var(--forge-report-text-secondary, #30404d)" }}>
          {normalizeString(content?.description || block?.description)}
        </div>
      ) : null}
      {badges.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {badges.map((badge, index) => (
            <span
              key={`${badge}-${index}`}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                borderRadius: 999,
                padding: "4px 10px",
                background: tone.chipBackground,
                color: tone.accent,
                fontSize: "var(--forge-report-type-caption-size, 11px)",
                lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                fontWeight: 700,
              }}
            >
              {badge}
            </span>
          ))}
        </div>
      ) : null}
      {String(content?.body || block?.body || "").trim() ? (
        <RuntimeMarkdownBody markdown={String(content?.body || block?.body || "")} />
      ) : null}
    </section>
  );
}

function KanbanBlock({ block = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const columns = (Array.isArray(content?.columns) ? content.columns : [])
    .filter((column) => column && typeof column === "object" && !Array.isArray(column));
  if (documentPresentation) return <RuntimePanel className="forge-report-runtime-kanban-panel"
    title={normalizeString(block.title || content.title || "Pipeline")} subtitle={normalizeString(content.description)}>
    {columns.length ? <div className="forge-report-document-board">
      {columns.map((column,index) => <section key={normalizeString(column.id || `column_${index + 1}`)}>
        <Typography as="h3" typeRole="label">{normalizeString(column.title || `Column ${index + 1}`)}</Typography>
        {(Array.isArray(column.cards) ? column.cards : []).map((card,cardIndex) => <article key={normalizeString(card.id || `card_${cardIndex + 1}`)}>
          {card.title ? <Typography as="h4" typeRole="label">{normalizeString(card.title)}</Typography> : null}
          {card.badge ? <Typography typeRole="small" className="forge-report-document-stage-label">{normalizeString(card.badge)}</Typography> : null}
          {String(card.body || '').trim() ? <RuntimeMarkdownBody markdown={String(card.body)}/> : null}
        </article>)}
      </section>)}
    </div> : <Typography as="p" typeRole="body">No pipeline columns configured.</Typography>}
  </RuntimePanel>;
  return (
    <RuntimePanel
      className="forge-report-runtime-kanban-panel"
      title={normalizeString(block?.title || content?.title || "Pipeline")}
      subtitle={normalizeString(content?.description)}
    >
      {columns.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No pipeline columns configured.
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))`,
            gap: 12,
          }}
        >
          {columns.map((column, index) => (
            <div
              key={normalizeString(column?.id || `column_${index + 1}`)}
              style={{
                border: "1px solid var(--forge-report-border, #dbe5ec)",
                borderRadius: 14,
                background: "var(--forge-report-surface-subtle, #fbfdff)",
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 800, color: "var(--forge-report-text, #182026)" }}>
                {normalizeString(column?.title || `Column ${index + 1}`)}
              </div>
              <div style={{ display: "grid", gap: 10 }}>
                {(Array.isArray(column?.cards) ? column.cards : []).map((card, cardIndex) => (
                  <div
                    key={normalizeString(card?.id || `card_${cardIndex + 1}`)}
                    style={{
                      border: "1px solid var(--forge-report-border, #d7e2ee)",
                      borderRadius: 12,
                      background: "var(--forge-report-surface, #fff)",
                      padding: 12,
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    {normalizeString(card?.badge) ? (
                      <span style={{ fontSize: "var(--forge-report-type-caption-size, 10px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #486579)" }}>
                        {normalizeString(card.badge)}
                      </span>
                    ) : null}
                    {normalizeString(card?.title) ? (
                      <div style={{ fontSize: "var(--forge-report-type-body-size, 13px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>{normalizeString(card.title)}</div>
                    ) : null}
                    {String(card?.body || "").trim() ? <RuntimeMarkdownBody markdown={String(card.body || "")} /> : null}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </RuntimePanel>
  );
}

function TimelineBlock({ block = {} }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const events = (Array.isArray(content?.events) ? content.events : [])
    .filter((event) => event && typeof event === "object" && !Array.isArray(event));
  if (documentPresentation) {
    return <RuntimePanel className="forge-report-runtime-timeline-panel" title={normalizeString(block?.title || content?.title || "Timeline")} subtitle={normalizeString(content?.description)}>
      {events.length === 0 ? <Typography as="p" typeRole="body" className="forge-report-document-copy">No timeline events configured.</Typography> :
        <ol className="forge-report-document-timeline">{events.map((event, index) => <li key={normalizeString(event?.id || `event_${index + 1}`)}>
          <Typography as="span" typeRole="metadata">{normalizeString(event?.date || event?.badge || `Event ${index + 1}`)}</Typography>
          <div>
            {normalizeString(event?.badge) && event.badge !== event.date ? <Typography as="span" typeRole="small" className="forge-report-document-badge">{normalizeString(event.badge)}</Typography> : null}
            {normalizeString(event?.title) ? <Typography as="h3" typeRole="label">{normalizeString(event.title)}</Typography> : null}
            {String(event?.body || "").trim() ? <RuntimeMarkdownBody markdown={String(event.body)} /> : null}
          </div>
        </li>)}</ol>}
    </RuntimePanel>;
  }
  return (
    <RuntimePanel
      className="forge-report-runtime-timeline-panel"
      title={normalizeString(block?.title || content?.title || "Timeline")}
      subtitle={normalizeString(content?.description)}
    >
      {events.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No timeline events configured.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {events.map((event, index) => (
            <div
              key={normalizeString(event?.id || `event_${index + 1}`)}
              style={{
                display: "grid",
                gridTemplateColumns: "96px minmax(0, 1fr)",
                gap: 12,
                alignItems: "start",
              }}
            >
              <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, color: "var(--forge-report-text-muted, #486579)", textTransform: "uppercase", letterSpacing: "0.04em", paddingTop: 4 }}>
                {normalizeString(event?.date || event?.badge || `Event ${index + 1}`)}
              </div>
              <div
                style={{
                  border: "1px solid var(--forge-report-border, #dbe5ec)",
                  borderRadius: 12,
                  background: "var(--forge-report-surface, #fff)",
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {normalizeString(event?.badge) ? (
                    <span style={{ fontSize: "var(--forge-report-type-caption-size, 10px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #486579)" }}>
                      {normalizeString(event.badge)}
                    </span>
                  ) : null}
                  {normalizeString(event?.title) ? (
                    <div style={{ fontSize: "var(--forge-report-type-body-size, 14px)", lineHeight: "var(--forge-report-type-body-line-height, normal)", fontWeight: 700, color: "var(--forge-report-text, #182026)" }}>{normalizeString(event.title)}</div>
                  ) : null}
                </div>
                {String(event?.body || "").trim() ? <RuntimeMarkdownBody markdown={String(event.body || "")} /> : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </RuntimePanel>
  );
}


function resolveRuntimeTabGroupConfig(blocks = []) {
  const tabGroupBlock = (Array.isArray(blocks) ? blocks : [])
    .find((block) => normalizeString(block?.kind) === "tabGroupBlock")
    || null;
  if (!tabGroupBlock) {
    return null;
  }
  const sectionIds = Array.isArray(tabGroupBlock?.content?.sectionIds)
    ? tabGroupBlock.content.sectionIds.map((sectionId) => normalizeString(sectionId)).filter(Boolean)
    : (Array.isArray(tabGroupBlock?.sectionIds) ? tabGroupBlock.sectionIds.map((sectionId) => normalizeString(sectionId)).filter(Boolean) : []);
  return {
    id: normalizeString(tabGroupBlock?.id || "tabGroupBlock") || "tabGroupBlock",
    title: normalizeString(tabGroupBlock?.content?.title || tabGroupBlock?.title || "Sections") || "Sections",
    sectionIds,
    includeUnlistedSections: tabGroupBlock?.content?.includeUnlistedSections
      ?? tabGroupBlock?.includeUnlistedSections
      ?? true,
    defaultSectionId: normalizeString(tabGroupBlock?.content?.defaultSectionId || tabGroupBlock?.defaultSectionId),
  };
}

function resolveRuntimeCompositeConfig(blocks = []) {
  const composites = (Array.isArray(blocks) ? blocks : [])
    .filter((block) => normalizeString(block?.kind) === "compositeBlock");
  return { composites, ...resolveReportRuntimeCompositeOwnership(blocks) };
}

function TableBlock({ sourceRows = [], page = {}, onDatasetPageChange = null, onDatasetExpand = null, onDatasetSortChange = null, block = {}, diagnostics = [], dataset = {}, reportSpec = {}, providerActionsByField = new Map(), runtimeHandlers = null, locale = "en-US", onRetryProviderActions = null, providerActionsLoading = false, onRuntimeSelection = null, publicMode = false, displayMode, onDisplayModeChange = null, initialPresentationState = null, onTablePresentationChange = null }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const authoredBlock = (Array.isArray(reportSpec?.blocks) ? reportSpec.blocks : [])
    .find((candidate) => normalizeString(candidate?.id) === normalizeString(block?.id)) || {};
  const tableAccentTone = normalizeString(block?.content?.accentTone || block?.accentTone).toLowerCase();
  const tableAccent = ["blue", "green", "amber", "rose", "slate"].includes(tableAccentTone)
    ? resolveRuntimeAccentPalette(tableAccentTone).accent
    : "";
  const tablePanelStyle = tableAccent ? { borderColor: tableAccent } : {};
  const invalidDiagnostic = (Array.isArray(diagnostics) ? diagnostics : [])
    .find((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() === "error")
    || null;
  const columns = Array.isArray(block?.content?.columns)
    ? block.content.columns
    : (Array.isArray(block?.columns) ? block.columns : []);
  const summaryRow = block.content?.summaryRow
    ? buildRuntimeTableRows({content:{resolvedRows:[block.content.summaryRow]}}, {rows:[]})[0] : null;
  const summaryPresentation = summaryRow ? {summaryRow,summaryLabel:block.summaryRow?.label} : {};
  const collapsible = block?.content?.collapsible === true || block?.collapsible === true;
  const authoredDefaultCollapsed = block?.content?.defaultCollapsed ?? block?.defaultCollapsed;
  const defaultCollapsed = collapsible && authoredDefaultCollapsed !== false;
  const [localCollapsed, setLocalCollapsed] = useState(() => collapsible && defaultCollapsed);
  const [localPaginating, setLocalPaginating] = useState(false);
  const controlled = displayMode !== undefined;
  const collapsed = controlled ? displayMode === "preview" || (displayMode === "default" && defaultCollapsed) : localCollapsed;
  const paginating = controlled ? displayMode === "paginate" : localPaginating;
  const chooseDisplayMode = (mode) => {
    if (controlled) onDisplayModeChange?.(block.id, mode);
    else {
      setLocalCollapsed(mode === "preview");
      setLocalPaginating(mode === "paginate");
    }
  };
  const previousDefaultCollapsedRef = useRef(defaultCollapsed);
  useEffect(() => {
    if (shouldApplyTableDefaultCollapsed(previousDefaultCollapsedRef.current, defaultCollapsed, collapsible)) {
      setLocalCollapsed(true);
    }
    previousDefaultCollapsedRef.current = defaultCollapsed;
  }, [collapsible, defaultCollapsed]);
  const [tablePresentation, setTablePresentation] = useState(() => ({
    rowCount: Number(block?.content?.rowCount ?? dataset?.provenance?.rowCount ?? 0) || 0,
    filter: initialPresentationState?.filter || "",
    sort: initialPresentationState?.sort || null,
    expandedKeys:initialPresentationState?.expandedKeys || authoredBlock.hierarchy?.defaultExpandedKeys || [],
  }));
  const handleTablePresentationChange = useCallback((next = {}) => {
    setTablePresentation((current) => {
      const nextRowCount = Math.max(0, Number(next?.rowCount) || 0);
      const nextFilter = normalizeString(next?.filter);
      const nextSort = next?.sort || null;
      if (
        current.rowCount === nextRowCount
        && current.rootCount === next.rootCount
        && current.visibleRootCount === next.visibleRootCount
        && current.visibleRowCount === next.visibleRowCount
        && current.filter === nextFilter
        && JSON.stringify(current.expandedKeys) === JSON.stringify(next.expandedKeys || [])
        && JSON.stringify(current.sort) === JSON.stringify(nextSort)
      ) {
        return current;
      }
      return { rowCount: nextRowCount, filter: nextFilter, sort: nextSort,expandedKeys:next.expandedKeys || [],rootCount:next.rootCount,visibleRootCount:next.visibleRootCount,visibleRowCount:next.visibleRowCount };
    });
  }, []);
  useEffect(() => {
    onTablePresentationChange?.(block.id, {
      filter: tablePresentation.filter,
      ...(authoredBlock.hierarchy?{expandedKeys:tablePresentation.expandedKeys}:{}),
      sort: tablePresentation.sort ? {key: tablePresentation.sort.key, direction: tablePresentation.sort.direction} : null,
    });
  }, [block.id, tablePresentation.filter, tablePresentation.sort, tablePresentation.expandedKeys, onTablePresentationChange]);
  const handleDatasetSortChange = (sort) => {
    onDatasetSortChange?.({datasetId:dataset.id, blockId:block.id, sort});
    // A producer refresh can unmount this table before its presentation effect
    // runs. Retain the interaction in the host during the same event instead.
    const next = {...tablePresentation, sort};
    setTablePresentation(next);
    onTablePresentationChange?.(block.id, {
      filter: next.filter,
      ...(authoredBlock.hierarchy ? {expandedKeys:next.expandedKeys} : {}),
      sort: sort ? {key:sort.key, direction:sort.direction} : null,
    });
  };
  if (invalidDiagnostic) {
    return (
      <RuntimePanel
        className="forge-report-runtime-table-panel"
        title={normalizeString(block?.title || "Table")}
      subtitle={normalizeString(block?.description || authoredBlock?.description)}
        style={tablePanelStyle}
      >
        <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
        <BlockErrorCallout diagnostic={invalidDiagnostic} />
      </RuntimePanel>
    );
  }
  const refinementFields = resolveReportRuntimeRefinementFields(reportSpec, block);
  const tableInteractionState = buildReportRuntimeTableInteractionState({
    blockId: block.id,
    fields: refinementFields,
    providerActionsByField,
  });
  const runtimeTableRows = authoredBlock.hierarchy || authoredBlock.pivot ? buildAnalyticalRuntimeTableRows({...block,hierarchy:authoredBlock.hierarchy,pivot:authoredBlock.pivot},sourceRows,dataset.rows || []) : buildRuntimeTableRows(block, dataset);
  const hierarchyRootCount=authoredBlock.hierarchy ? runtimeTableRows.filter(row=>row[authoredBlock.hierarchy.parentField]===null).length : 0;
  const collapsedPreviewLimit = Math.min(5, authoredBlock.hierarchy?hierarchyRootCount:runtimeTableRows.length);
  // Display paging is only for a complete result already held by this report.
  // Partial results keep their host-owned ReportDatasetPager below the table.
  const partialDataset = dataset?.provenance?.hasMore === true || dataset?.provenance?.truncated === true || Number(page?.offset) > 0;
  const locallyComplete = dataset?.provenance?.hasMore === false
    && dataset?.provenance?.truncated !== true
    && !(Number(page?.offset) > 0);
  const canPaginate = collapsible && locallyComplete && (authoredBlock.hierarchy?hierarchyRootCount:runtimeTableRows.length) > 25;
  const localPaging = canPaginate && paginating;
  const rowActions = tableInteractionState.actions
    .filter((action) => supportsReportRuntimeExecution(action, runtimeHandlers))
    .map((action) => ({
    ...action,
    onExecute: ({ item }) => {
      const execution = action.resolveExecution(item);
      executeReportRuntimeAction(execution, runtimeHandlers);
    },
  }));
  resolveReportRuntimeSelectionActions(block).forEach((action) => {
    rowActions.push({
      id: action.id,
      kind: "select",
      label: action.label || "Select",
      dimension: action.dimension,
      field: action.dimension,
      publishSelection: false,
      onExecute: ({ item }) => onRuntimeSelection?.(buildReportRuntimeSelection(action, item, block.id)),
    });
  });
  resolveReportRuntimeHostActions(block).forEach((action) => {
    rowActions.push({
      id: action.id,
      kind: "host",
      label: action.label || "Action",
      publishSelection: false,
      onExecute: ({ item }) => executeReportRuntimeAction(
        buildReportRuntimeHostExecution(action, item, block.id),
        runtimeHandlers,
      ),
    });
  });
  return (
    <RuntimePanel
      className="forge-report-runtime-table-panel"
      title={normalizeString(block?.title || "Table")}
      subtitle={normalizeString(block?.description || authoredBlock?.description)}
      style={tablePanelStyle}
      headerAction={collapsible ? (<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          className="forge-report-runtime-table-toggle"
          aria-label={`${collapsed || localPaging ? "Expand" : "Collapse"} ${normalizeString(block?.title || "Table")}`}
          aria-expanded={!collapsed && !localPaging}
          aria-controls={`${normalizeString(block?.id || "tableBlock")}__table_content`}
          onClick={() => {
            const expanding = collapsed || localPaging;
            if (expanding && !locallyComplete && !page.loading && dataset?.id) onDatasetExpand?.({ datasetId: dataset.id });
            chooseDisplayMode(expanding ? "expanded" : "preview");
          }}
          style={{ border: "1px solid var(--forge-report-control-border, #d4dee8)", background: "var(--forge-report-control-surface, #fff)", borderRadius: 8, padding: "5px 9px", cursor: "pointer", color: "var(--forge-report-text-secondary, #30404d)", display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)" }}
        >
          <Icon icon={<ForgeIcon name={collapsed || localPaging ? "chevron-down" : "chevron-up"} className="bp6-icon" size={14}/>} size={14} aria-hidden="true" />
          <span>{collapsed || localPaging ? "Expand" : "Collapse"}</span>
        </button>
        {canPaginate ? <button type="button" className="forge-report-runtime-table-toggle"
          aria-label={`Paginate ${normalizeString(block?.title || "Table")}`}
          aria-pressed={localPaging}
          onClick={() => chooseDisplayMode(localPaging ? "preview" : "paginate")}
          style={{ border: "1px solid var(--forge-report-control-border, #d4dee8)", background: "var(--forge-report-control-surface, #fff)", borderRadius: 8, padding: "5px 9px", cursor: "pointer", color: "var(--forge-report-text-secondary, #30404d)", fontSize: "var(--forge-report-type-small-size, 12px)" }}
        >Paginate</button> : null}
      </span>) : null}
    >
      <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {collapsible && collapsed && !localPaging ? (
        <div className="forge-report-runtime-table-collapsed-summary" aria-live="polite" style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          <span>{authoredBlock.hierarchy
            ? `Showing ${tablePresentation.visibleRootCount ?? collapsedPreviewLimit} of ${tablePresentation.rootCount ?? hierarchyRootCount} root groups (${tablePresentation.visibleRowCount ?? 0} visible rows)`
            : locallyComplete
            ? `Showing ${collapsedPreviewLimit} of ${runtimeTableRows.length} ${runtimeTableRows.length === 1 ? "row" : "rows"}`
            : `Showing ${collapsedPreviewLimit} of ${runtimeTableRows.length} rows on this page${dataset?.provenance?.hasMore === true ? "; more available" : ""}`}</span>
          {tablePresentation.sort ? <span>Sorted by {tablePresentation.sort.label} ({tablePresentation.sort.direction})</span> : null}
          {tablePresentation.filter ? <span>Filter: {tablePresentation.filter}</span> : null}
        </div>
      ) : null}
      {columns.length === 0 ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No table fields selected. Edit this table block in Design to choose at least one field.
        </div>
      ) : (
      <div
        id={`${normalizeString(block?.id || "tableBlock")}__table_content`}
      >
      {authoredBlock.selection?.mode === 'checkbox' ? <ReviewTable
        id={block.id} rows={runtimeTableRows} columns={columns} formatValue={formatDashboardValue} selectionField={authoredBlock.selection.field}
        initialPresentationState={initialPresentationState}
        remoteSort={partialDataset}
        canSortColumn={partialDataset ? column => !!reportDatasetSortField(reportSpec, authoredBlock, column) : null}
        onSortChange={partialDataset && onDatasetSortChange ? handleDatasetSortChange : null}
        loading={page.loading} error={page.error} disabled={page.loading || !!page.error}
        selectionLabelFields={authoredBlock.selection.labelFields}
        onRowsChange={runtimeHandlers?.onTableReviewChange ? rows => runtimeHandlers.onTableReviewChange({
          blockId:block.id, selection:authoredBlock.hierarchy?mergeHierarchySelections(sourceRows,rows,authoredBlock.hierarchy,authoredBlock.selection.field):mergeReportTableSelections(sourceRows, dataset.rows, rows, authoredBlock.selection.field),
        }) : undefined} locale={locale} onPresentationStateChange={handleTablePresentationChange}
        container={{dashboard:{table:{...summaryPresentation,rowActions,quickFilter:true,hierarchy:authoredBlock.hierarchy,analyticsMaterialized:true,hierarchyRootLimit:collapsed&&!localPaging?5:undefined,forceHierarchyExpansion:dataset.rows.length<sourceRows.length,columnGroups:block.content?.columnGroups || authoredBlock.columnGroups}}}}/>
        : <DashboardTableContent
        formatValue={formatDashboardValue}
        container={{
          id: block.id,
          kind: "dashboard.table",
          title: normalizeString(block?.title || "Table"),
          dataSourceRef: normalizeString(dataset?.dataSourceRef || block?.datasetRef),
          ...(documentPresentation ? {tablePresentation:{variant:'document',recordTitleField:authoredBlock.recordTitleField}} : {}),
          dashboard: {
            table: {
              ...summaryPresentation,
              columns,
              quickFilter:!!(authoredBlock.hierarchy || authoredBlock.pivot || authoredBlock.runtime?.quickFilter === true),
              hierarchy:authoredBlock.hierarchy,
              analyticsMaterialized:true,
              pivot:authoredBlock.pivot,
              hierarchyRootLimit:collapsed&&!localPaging?5:undefined,
              forceHierarchyExpansion:dataset.rows.length<sourceRows.length,
              columnGroups:block.content?.columnGroups || authoredBlock.columnGroups,
              density: "compact",
              limit: collapsed
                ? Math.max(1, collapsedPreviewLimit)
                : (locallyComplete ? Math.max(1, runtimeTableRows.length) : Math.max(1, Number(dataset?.provenance?.rowCount || reportSpec?.parameters?.pageSize || 50) || 50)),
              rowActionDisplay: "compact",
              rowActions,
              labelClamp: block?.content?.labelClamp || block?.labelClamp,
              formattingRules: block?.content?.formattingRules
                || block?.formattingRules
                || authoredBlock?.content?.formattingRules
                || authoredBlock?.formattingRules
                || [],
            },
          },
          paging: localPaging ? { enabled: true, size: 25, rangeLabel: "complete", resetKey: dataset?.rows } : undefined,
        }}
        context={createRuntimeContext({
          ...dataset,
          rows: runtimeTableRows,
        }, locale, { publicMode, loading: page.loading, error: page.error })}
        locale={locale}
        initialPresentationState={initialPresentationState}
        remoteSort={partialDataset}
        canSortColumn={partialDataset ? column => !!reportDatasetSortField(reportSpec, authoredBlock, column) : null}
        onSortChange={partialDataset && onDatasetSortChange ? handleDatasetSortChange : null}
        onPresentationStateChange={handleTablePresentationChange}
      />}
      </div>
      )}
      <ReportDatasetPager dataset={dataset} page={page} onPageChange={onDatasetPageChange}/>
    </RuntimePanel>
  );
}

function FilterBarBlock({ block = {}, scopeParams = new Map(), activeScopeSummary = null, presentationMode = "preview", runtimeHandlers = null, availableDatasetRefs = [] }) {
  const params = (Array.isArray(block?.content?.params) ? block.content.params : []).filter(param => !runtimeHandlers?.draftScopeParamIds?.has(param.id));
  const criteria = Array.isArray(block?.content?.criteria) ? block.content.criteria : [];
  const normalizedDatasetRef = resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef;
  const isPrimaryScope = normalizedDatasetRef === "primary";
  const canEditFilterParams = params.some((param) => (
    (runtimeHandlers?.canEditScopeParam?.(param) !== false) && ((normalizeString(param?.type).toLowerCase() === "daterange" && typeof runtimeHandlers?.setScopeParamDate === "function")
    || (Array.isArray(param?.options) && param.options.length > 0 && typeof runtimeHandlers?.toggleScopeParamOption === "function")
    || (['integer', 'number', 'text'].includes(param?.type) && typeof runtimeHandlers?.setScopeParamValue === 'function')
  )));
  return (
    <RuntimePanel
      title={canEditFilterParams
        ? normalizeString(block?.content?.title || block?.title || "Filters")
        : `${normalizeString(block?.content?.title || block?.title || "Filters")} (baseline)`}
      subtitle={canEditFilterParams
        ? (
            normalizeString(presentationMode).toLowerCase() === "report"
              ? ""
              : (isPrimaryScope
              ? "Change these baseline report filters here. Live keep, exclude, and drill changes appear in Active refinements."
              : "Change filters for this block here. These filters apply to this data block only.")
          )
        : (normalizeString(presentationMode).toLowerCase() === "report"
            ? ""
            : "Baseline filters compiled from the live builder state. Live keep, exclude, and drill changes appear in Active refinements.")}
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {params.map((param) => {
          const metadata = scopeParams.get(normalizeString(param?.id)) || {};
          const label = normalizeString(metadata?.label || param?.label || param?.id);
          const description = normalizeString(metadata?.description || param?.description);
          const interactiveFilter = {
            ...metadata,
            ...param,
            id: normalizeString(param?.id),
            label,
            description,
          };
          const canEditDateRange = normalizeString(interactiveFilter?.type).toLowerCase() === "daterange"
            && runtimeHandlers?.canEditScopeParam?.(interactiveFilter) !== false
            && typeof runtimeHandlers?.setScopeParamDate === "function";
          const canEditOptions = Array.isArray(interactiveFilter?.options)
            && runtimeHandlers?.canEditScopeParam?.(interactiveFilter) !== false
            && interactiveFilter.options.length > 0
            && typeof runtimeHandlers?.toggleScopeParamOption === "function";
          const canToggleEnabled = runtimeHandlers?.canToggleScopeParam?.(interactiveFilter) !== false && typeof runtimeHandlers?.setScopeParamEnabled === "function";
          const canEditValue = ['integer', 'number', 'text'].includes(interactiveFilter?.type)
            && runtimeHandlers?.canEditScopeParam?.(interactiveFilter) !== false
            && typeof runtimeHandlers?.setScopeParamValue === 'function';
          const filterEnabled = interactiveFilter?.enabled !== false;
          const wrapFilterControl = (control) => (
            <div key={param?.id} className="forge-report-runtime-filter-control" style={{ display: "inline-flex", alignItems: "flex-start", gap: 6 }}>
              <div style={{ opacity: filterEnabled ? 1 : 0.52, pointerEvents: filterEnabled ? "auto" : "none" }}>{control}</div>
              {canToggleEnabled ? (
                <button
                  type="button"
                  aria-label={`${filterEnabled ? "Disable" : "Enable"} ${label} filter`}
                  aria-pressed={filterEnabled}
                  onClick={() => runtimeHandlers.setScopeParamEnabled(interactiveFilter, !filterEnabled)}
                  style={{ border: "1px solid var(--forge-report-control-border, #d8e1e8)", background: filterEnabled ? "var(--forge-report-selected, #eef4fb)" : "var(--forge-report-control-surface, #fff)", color: "var(--forge-report-text-secondary, #30404d)", borderRadius: 999, padding: "4px 8px", cursor: "pointer", fontSize: "var(--forge-report-type-caption-size, 10px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)" }}
                >
                  {filterEnabled ? "On" : "Off"}
                </button>
              ) : null}
            </div>
          );
          if (canEditDateRange || canEditOptions || canEditValue) {
            return wrapFilterControl(
              <InlineStaticFilterControl
                filter={interactiveFilter}
                value={param?.value}
                commitOnBlur={runtimeHandlers?.scopeControlCommitMode === 'blur'}
                onToggle={(optionValue) => runtimeHandlers.toggleScopeParamOption(interactiveFilter, optionValue)}
                onDateRange={(edge, value) => runtimeHandlers.setScopeParamDate(interactiveFilter, edge, value)}
                onValue={value => runtimeHandlers.setScopeParamValue(interactiveFilter, value)}
              />
            );
          }
          return wrapFilterControl(
            <span
              style={{
                display: "inline-flex",
                alignItems: "flex-start",
                flexDirection: "column",
                gap: 4,
                border: "1px solid var(--forge-report-border, #d4dee8)",
                background: "var(--forge-report-surface-subtle, #f7fafc)",
                borderRadius: 14,
                padding: "6px 10px",
                fontSize: "var(--forge-report-type-small-size, 12px)",
                lineHeight: "var(--forge-report-type-small-line-height, normal)",
                color: "var(--forge-report-text-secondary, #30404d)",
                minWidth: 160,
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <strong style={{ color: "var(--forge-report-text, #182026)" }}>{label}</strong>
                <span>{formatReportRuntimeScopeValue(interactiveFilter)}</span>
              </span>
              {description ? (
                <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.4)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>{description}</span>
              ) : null}
            </span>
          );
        })}
        {params.length === 0 ? <span style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>No report filters.</span> : null}
      </div>
      {criteria.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px dashed var(--forge-report-border, #d8e1e8)", paddingTop: 12 }}>
          <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #738694)" }}>
            Active Targeting
          </div>
          <div style={{ display: "grid", gap: 8 }}>
            {criteria.map((criterion) => (
              <div
                key={normalizeString(criterion?.id || criterion?.label)}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                  border: "1px solid var(--forge-report-border, #d4dee8)",
                  background: "var(--forge-report-surface-subtle, #f7fafc)",
                  borderRadius: 12,
                  padding: "8px 10px",
                  fontSize: "var(--forge-report-type-small-size, 12px)",
                  lineHeight: "var(--forge-report-type-small-line-height, normal)",
                  color: "var(--forge-report-text-secondary, #30404d)",
                }}
              >
                <strong style={{ color: "var(--forge-report-text, #182026)" }}>
                  {normalizeString(criterion?.label || criterion?.filterLabel || criterion?.id)}
                </strong>
                <span>
                  {Array.isArray(criterion?.displayValues) && criterion.displayValues.length > 0
                    ? criterion.displayValues.join(", ")
                    : (Array.isArray(criterion?.rawValues)
                      ? criterion.rawValues.map((value) => String(value ?? "")).filter(Boolean).join(", ")
                      : "—")}
                </span>
                {criterion?.enabled === false ? (
                  <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, color: "var(--forge-report-status-warning-foreground, #8a5d00)" }}>Off</span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <ActiveScopeSummary activeScopeSummary={activeScopeSummary} />
    </RuntimePanel>
  );
}

export function RefinementBarBlock({ block = {}, runtimeHandlers = null }) {
  const refinements = Array.isArray(block?.content?.refinements) ? block.content.refinements : [];
  const actionKinds = Array.isArray(block?.content?.actionKinds) ? block.content.actionKinds : [];
  const hasExplicitActionKinds = Array.isArray(block?.content?.actionKinds);
  const enabledActionKinds = new Set(actionKinds.map((actionKind) => normalizeString(actionKind)).filter(Boolean));
  const canRemoveRefinements = typeof runtimeHandlers?.removeRefinement === "function"
    && (!hasExplicitActionKinds || enabledActionKinds.has("remove"));
  const canClearRefinements = typeof runtimeHandlers?.clearRefinements === "function"
    && (!hasExplicitActionKinds || enabledActionKinds.has("clearAll"));
  const canUndoRefinements = typeof runtimeHandlers?.undoRefinements === "function"
    && (!hasExplicitActionKinds || enabledActionKinds.has("undo"));
  const canRedoRefinements = typeof runtimeHandlers?.redoRefinements === "function"
    && (!hasExplicitActionKinds || enabledActionKinds.has("redo"));
  const undoEnabled = canUndoRefinements && runtimeHandlers?.canUndoRefinements === true;
  const redoEnabled = canRedoRefinements && runtimeHandlers?.canRedoRefinements === true;
  const clearExecution = canClearRefinements && refinements.length > 0
    ? buildReportRuntimeRefinementBarClearExecution({
      blockId: block?.id,
    })
    : null;
  const undoExecution = canUndoRefinements
    ? buildReportRuntimeRefinementBarUndoExecution({
      blockId: block?.id,
    })
    : null;
  const redoExecution = canRedoRefinements
    ? buildReportRuntimeRefinementBarRedoExecution({
      blockId: block?.id,
    })
    : null;
  if (refinements.length === 0 && !undoEnabled && !redoEnabled) {
    return null;
  }
  const refinementBarTitle = normalizeString(block?.content?.title || block?.title) || "Active Refinements";
  return (
    <div className="forge-report-runtime-refinement-block" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="forge-report-runtime-refinement-block__header" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", fontWeight: 700, letterSpacing: "0.02em", color: "var(--forge-report-text, #182026)" }}>
          {refinementBarTitle}
        </span>
        <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, 1.4)", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
          This session — live keep, exclude, and drill changes layered on top of the baseline scope.
        </span>
      </div>
      <div
        className="forge-report-runtime-refinement-strip"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
        }}
      >
      {refinements.map((refinement, index) => {
        const refinementId = normalizeString(refinement?.id);
        const refinementLabel = formatRuntimeRefinementChipLabel(refinement);
        const canRemoveRefinement = canRemoveRefinements && !!refinementId;
        return (
          <span
            key={refinementId || `refinement:${index}:${refinementLabel}`}
            className="forge-report-runtime-refinement-chip"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              fontSize: "var(--forge-report-type-small-size, 12px)",
              lineHeight: "var(--forge-report-type-small-line-height, normal)",
              fontWeight: 600,
              color: "var(--forge-report-action, #21538f)",
              background: "var(--forge-report-selected, #eef4fb)",
              border: "1px solid var(--forge-report-border, #cfdced)",
              borderRadius: 999,
              padding: "6px 10px",
            }}
          >
            {refinementLabel}
            {canRemoveRefinement ? (
              <button
                type="button"
                onClick={() => executeReportRuntimeAction(
                  buildReportRuntimeRefinementBarRemoveExecution({
                    blockId: block?.id,
                    refinement,
                  }),
                  runtimeHandlers,
                )}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--forge-report-action, #21538f)",
                  cursor: "pointer",
                  fontSize: "var(--forge-report-type-small-size, 12px)",
                  lineHeight: "var(--forge-report-type-small-line-height, normal)",
                  fontWeight: 700,
                  padding: 0,
                }}
                aria-label={`Remove refinement ${refinementLabel}`}
              >
                ×
              </button>
            ) : null}
          </span>
        );
      })}
      {canClearRefinements && refinements.length > 0 ? (
        <button
          type="button"
          aria-label="Clear all refinements"
          onClick={() => executeReportRuntimeAction(clearExecution, runtimeHandlers)}
          style={{
            border: "1px solid var(--forge-report-control-border, #d8e1e8)",
            background: "var(--forge-report-control-surface, #ffffff)",
            color: "var(--forge-report-text-secondary, #30404d)",
            borderRadius: 999,
            padding: "4px 10px",
            cursor: "pointer",
            fontSize: "var(--forge-report-type-caption-size, 11px)",
            lineHeight: "var(--forge-report-type-caption-line-height, normal)",
            fontWeight: 600,
          }}
        >
          Clear all
        </button>
      ) : null}
      {canUndoRefinements ? (
        <button
          type="button"
          aria-label="Undo refinement changes"
          disabled={!undoEnabled}
          onClick={() => {
            if (!undoEnabled) {
              return;
            }
            executeReportRuntimeAction(undoExecution, runtimeHandlers);
          }}
          style={{
            border: "1px solid var(--forge-report-control-border, #d8e1e8)",
            background: undoEnabled ? "var(--forge-report-control-surface, #ffffff)" : "var(--forge-report-disabled-surface, #f4f7fa)",
            color: undoEnabled ? "var(--forge-report-text-secondary, #30404d)" : "var(--forge-report-disabled-text, #98a2b3)",
            borderRadius: 999,
            padding: "4px 10px",
            cursor: undoEnabled ? "pointer" : "not-allowed",
            fontSize: "var(--forge-report-type-caption-size, 11px)",
            lineHeight: "var(--forge-report-type-caption-line-height, normal)",
            fontWeight: 600,
          }}
        >
          Undo
        </button>
      ) : null}
      {canRedoRefinements ? (
        <button
          type="button"
          aria-label="Redo refinement changes"
          disabled={!redoEnabled}
          onClick={() => {
            if (!redoEnabled) {
              return;
            }
            executeReportRuntimeAction(redoExecution, runtimeHandlers);
          }}
          style={{
            border: "1px solid var(--forge-report-control-border, #d8e1e8)",
            background: redoEnabled ? "var(--forge-report-control-surface, #ffffff)" : "var(--forge-report-disabled-surface, #f4f7fa)",
            color: redoEnabled ? "var(--forge-report-text-secondary, #30404d)" : "var(--forge-report-disabled-text, #98a2b3)",
            borderRadius: 999,
            padding: "4px 10px",
            cursor: redoEnabled ? "pointer" : "not-allowed",
            fontSize: "var(--forge-report-type-caption-size, 11px)",
            lineHeight: "var(--forge-report-type-caption-line-height, normal)",
            fontWeight: 600,
          }}
        >
          Redo
        </button>
      ) : null}
      </div>
    </div>
  );
}

function shouldRenderRefinementBarBlock(block = {}, runtimeHandlers = null) {
  const refinements = Array.isArray(block?.content?.refinements) ? block.content.refinements : [];
  if (refinements.length > 0) {
    return true;
  }
  return runtimeHandlers?.canUndoRefinements === true || runtimeHandlers?.canRedoRefinements === true;
}

function GeoMapBlock({ block = {}, diagnostics = [], onRetryProviderActions = null, providerActionsLoading = false }) {
  const documentPresentation = React.useContext(DocumentPresentationContext);
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const geo = content?.geo && typeof content.geo === "object" && !Array.isArray(content.geo)
    ? content.geo
    : {};
  const resolvedGeo = content?.resolvedGeo && typeof content.resolvedGeo === "object" && !Array.isArray(content.resolvedGeo)
    ? content.resolvedGeo
    : {};
  const shape = normalizeString(resolvedGeo?.shape || geo?.shape || "us-states");
  const supportedShape = shape === "us-states" || shape === "us-state-tiles" || shape === "world";
  const [selectedRegion, setSelectedRegion] = useState(null);
  const regions = Array.isArray(resolvedGeo?.regions) ? resolvedGeo.regions : [];
  const ranking = Array.isArray(resolvedGeo?.ranking) ? resolvedGeo.ranking : [];
  const regionsByKey = new Map(
    regions
      .map((region) => [normalizeGeoKey(region?.key), region])
      .filter(([key]) => !!key),
  );
  const tileRegions = supportedShape
    ? US_STATE_TILES.map((tile) => ({
      ...tile,
      region: regionsByKey.get(tile.key) || null,
    }))
    : [];
  const activeRegion = selectedRegion || (resolvedGeo?.activeRegion && typeof resolvedGeo.activeRegion === "object" && !Array.isArray(resolvedGeo.activeRegion)
    ? resolvedGeo.activeRegion
    : (ranking[0] || null));
  const legend = resolvedGeo?.legend && typeof resolvedGeo.legend === "object" && !Array.isArray(resolvedGeo.legend)
    ? resolvedGeo.legend
    : null;
  const palette = Array.isArray(legend?.palette) && legend.palette.length > 0
    ? legend.palette
    : DEFAULT_GEO_PALETTE;
  const hasData = ranking.length > 0;
  const invalidDiagnostic = (Array.isArray(diagnostics) ? diagnostics : [])
    .find((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() === "error")
    || null;

  if (shape === 'geojson' && resolvedGeo.geometry) {
    return <RuntimePanel className="forge-report-runtime-geo-panel" title={normalizeString(block.title || 'Region map')}>
      <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {invalidDiagnostic ? <BlockErrorCallout diagnostic={invalidDiagnostic}/> : <GeoGeometryMap resolvedGeo={resolvedGeo} title={block.title} onSelect={setSelectedRegion}/>}
    </RuntimePanel>;
  }
  const rankedWorldMap = shape === "world" && geo.presentation === "ranking";
  if (documentPresentation || rankedWorldMap) {
    const currentRegion = regionsByKey.get(normalizeGeoKey(selectedRegion?.key)) || resolvedGeo?.activeRegion || ranking[0] || null;
    const metricLabel = normalizeString(resolvedGeo?.metricLabel || geo?.metric?.label || "Value");
    const maxValue = Math.max(...ranking.map(region => Number(region?.rawValue) || 0), 0);
    const useSharedPalette = rankedWorldMap && !geo.palette && !geo.color?.palette && !legend?.rules?.length;
    const colors = useSharedPalette ? palette.map((color, index) =>
      'color-mix(in srgb, var(--forge-chart-series-1) ' + ((index + 1) * 100 / palette.length) + '%, var(--forge-surface))') : palette;
    const mapColors = new Map(palette.map((color, index) => [color, colors[index]]));
    const mapRegions = useSharedPalette ? regions.map(region => ({...region, color: mapColors.get(region.color) || region.color})) : regions;
    const rankingColors = rankedWorldMap ? Object.fromEntries(ranking.map(region => [
      region.key, mapColors.get(region.color) || region.color,
    ])) : {};
    const rankingLabels = rankedWorldMap ? new Map(ranking.map(region => [region.key, countryDisplayName(region)])) : null;
    const rankingValues = rankedWorldMap ? new Map(ranking.map(region => [region.rawValue, region.displayValue])) : null;
    const rankingLabel = rankedWorldMap ? normalizeString(block?.title || "Countries") + " by " + metricLabel : undefined;
    const mapLegend = legend ? <div className="forge-report-document-map-legend" aria-label="Map legend">
      {Array.isArray(legend.rules) && legend.rules.length ? legend.rules.map(rule =>
        <Typography as="span" typeRole="caption" key={rule.label || rule.color}><i aria-hidden="true" style={{background: rule.color}}/>{normalizeString(rule.label || rule.color)}</Typography>) : <>
        <Typography as="span" typeRole="caption">{normalizeString(legend.min ?? "-")}</Typography>
        {colors.map((color, index) => <i key={index} aria-hidden="true" style={{background: color}}/>)}
        <Typography as="span" typeRole="caption">{normalizeString(legend.max ?? "-")}</Typography>
      </>}
    </div> : null;
    const panelClass = rankedWorldMap ? "forge-report-runtime-geo-panel forge-report-runtime-geo-panel--ranking" : "forge-report-runtime-geo-panel";
    return <RuntimePanel className={panelClass} title={normalizeString(block?.title || "Geographic distribution")} subtitle={metricLabel}>
      <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {invalidDiagnostic ? <BlockErrorCallout diagnostic={invalidDiagnostic} /> : !supportedShape || !hasData ?
        <Typography as="p" typeRole="body" className="forge-report-document-copy">{supportedShape ? "No geo data." : `Unsupported geo shape: ${shape || "unknown"}.`}</Typography> :
        <div className="forge-report-document-geo">
          <div className="forge-report-document-geo-main">
            {geo.summary !== false && resolvedGeo.summary !== null ? <Typography as="p" typeRole="metadata" className="forge-report-document-geo-summary">{Number(resolvedGeo?.summary?.regionCount || 0)} regions · {normalizeString(resolvedGeo?.summary?.totalValue ?? "-")} total</Typography> : null}
            {shape === "world" ? <WorldCountryMap regions={mapRegions} title={normalizeString(block?.title || "Country map")}
              onSelect={rankedWorldMap ? undefined : setSelectedRegion} ranking={rankedWorldMap} metricLabel={metricLabel}
              legend={rankedWorldMap ? mapLegend : null}/> :
              <div className="forge-report-document-map-scroll" role="region" aria-label="Scrollable state map" tabIndex={0}>
                <div className="forge-report-document-state-map" role="group" aria-label={normalizeString(block?.title || "State map")}>
                  {tileRegions.map(entry => {
                    const region = entry.region;
                    const label = `${normalizeString(region?.label || entry.label || entry.key)} (${entry.key}): ${normalizeString(region?.displayValue ?? "No data")}`;
                    const tileStyle = {gridColumn: entry.col, gridRow: entry.row, ...(region ? {background: region.color, color: resolveGeoTextColor(region.color)} : {})};
                    return region ? <Typography as="button" type="button" typeRole="caption" key={entry.key} className="forge-report-document-map-tile" style={tileStyle} aria-label={label} aria-pressed={normalizeGeoKey(currentRegion?.key) === entry.key} onClick={() => setSelectedRegion(region)}>{entry.key}</Typography> :
                      <Typography as="span" typeRole="caption" key={entry.key} className="forge-report-document-map-tile" style={tileStyle} title={label}>{entry.key}</Typography>;
                  })}
                </div>
              </div>}
            {!rankedWorldMap && mapLegend}
          </div>
          <aside className="forge-report-document-geo-detail" aria-label={ranking.length <= 8 ? rankingLabel : undefined}>
            {rankedWorldMap ? <div className="forge-report-country-ranking">
              <ComparisonBars rows={ranking} series={{value: "rawValue"}} categoryKey="key" colors={rankingColors}
                categoryFormatter={key => rankingLabels.get(key)}
                formatter={value => rankingValues.get(value) ?? formatDashboardValue(value, resolvedGeo.format)}
                label={rankingLabel} viewportRows={8} fillAvailableHeight/>
            </div> : <>
            <div className="forge-report-document-map-selection" role="status" aria-live="polite">
              <Typography as="span" typeRole="metadata">Selected area</Typography>
              <Typography as="h3" typeRole="section">{currentRegion ? `${normalizeString(currentRegion.label || currentRegion.key)} (${normalizeString(currentRegion.key)})` : "-"}</Typography>
              <Typography as="p" typeRole="body">{metricLabel}: {normalizeString(currentRegion?.displayValue ?? "-")}</Typography>
              {normalizeString(currentRegion?.statusLabel) ? <Typography as="span" typeRole="small" style={{color: currentRegion.statusColor}}>{normalizeString(currentRegion.statusLabel)}</Typography> : null}
            </div>
            <Typography as="h3" typeRole="label">Top regions</Typography>
            <ol className="forge-report-document-map-ranking">{ranking.slice(0, 5).map(region => <li key={region.key}>
              <Typography as="span" typeRole="label">{normalizeString(region.key)}</Typography>
              <span className="forge-report-document-map-bar" aria-hidden="true"><i style={{width: `${maxValue > 0 ? Math.max(0, Math.min(100, Number(region.rawValue || 0) / maxValue * 100)) : 0}%`, background: region.color}}/></span>
              <Typography as="span" typeRole="small">{normalizeString(region.displayValue ?? "-")}</Typography>
            </li>)}</ol>
            </>}
          </aside>
        </div>}
    </RuntimePanel>;
  }
  return (
    <RuntimePanel
      className="forge-report-runtime-geo-panel forge-report-runtime-geo-responsive"
      title={normalizeString(block?.title || "Geo Map")}
      subtitle={normalizeString(resolvedGeo?.metricLabel || geo?.metric?.label)
        ? `${normalizeString(resolvedGeo?.metricLabel || geo?.metric?.label)} across ${shape}`
        : `Resolved geographic rollup (${shape})`}
    >
      <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={onRetryProviderActions} providerActionsLoading={providerActionsLoading} />
      {invalidDiagnostic ? (
        <BlockErrorCallout diagnostic={invalidDiagnostic} />
      ) : !supportedShape ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          Unsupported geo shape: {shape || "unknown"}.
        </div>
      ) : !hasData ? (
        <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
          No geo data.
        </div>
      ) : (
        <div className="forge-report-runtime-geo-layout" style={{ display: "grid", gridTemplateColumns: "minmax(496px, 1fr) minmax(220px, 320px)", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {resolvedGeo.summary !== null ? <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
              <span><strong>{Number(resolvedGeo?.summary?.regionCount || 0)}</strong> Regions</span>
              <span><strong>{normalizeString(resolvedGeo?.summary?.totalValue || "-")}</strong> Total</span>
              <span><strong>{normalizeString(resolvedGeo?.summary?.topKey || "-")}</strong> Top Region</span>
            </div> : null}
            {shape === "world" ? <WorldCountryMap regions={regions} title={normalizeString(block?.title || "Country map")} onSelect={setSelectedRegion}/> : <div
              role="list"
              className="forge-report-runtime-geo-tiles"
              aria-label={normalizeString(block?.title || "Geo map")}
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(12, minmax(34px, 1fr))",
                gridTemplateRows: "repeat(8, minmax(34px, 1fr))",
                gap: 8,
              }}
            >
              {tileRegions.map((entry) => {
                const region = entry.region;
                const label = normalizeString(region?.label || entry.label || entry.key);
                const displayValue = normalizeString(region?.displayValue || "-");
                return (
                  <div
                    key={entry.key}
                    role="listitem"
                    title={`${label} (${entry.key}): ${displayValue}`}
                    style={{
                      gridColumn: entry.col,
                      gridRow: entry.row,
                      borderRadius: 10,
                      border: region ? "1px solid var(--forge-border-color, rgba(24,32,38,0.14))" : "1px dashed var(--forge-border-color, rgba(95,107,124,0.22))",
                      background: region?.color || "var(--forge-report-surface-subtle, #eef3f8)",
                      color: region ? resolveGeoTextColor(region.color) : "var(--forge-report-text-muted, #5f6b7c)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "var(--forge-report-type-caption-size, 11px)",
                      lineHeight: "var(--forge-report-type-caption-line-height, normal)",
                      fontWeight: 700,
                    }}
                  >
                    {entry.key}
                  </div>
                );
              })}
            </div>}
            {legend ? (
              Array.isArray(legend?.rules) && legend.rules.length > 0 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
                  {legend.rules.map((rule) => (
                    <span
                      key={`${rule?.label || rule?.color}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <i style={{ width: 10, height: 10, borderRadius: 999, background: rule?.color || "var(--forge-report-border, #d8e1e8)", display: "inline-block" }} />
                      {normalizeString(rule?.label || rule?.color)}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
                  <span>{normalizeString(legend?.min || "-")}</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    {palette.map((color) => (
                      <i key={color} style={{ width: 16, height: 10, borderRadius: 999, background: color, display: "inline-block" }} />
                    ))}
                  </div>
                  <span>{normalizeString(legend?.max || "-")}</span>
                </div>
              )
            ) : null}
          </div>
          <aside className="forge-report-runtime-geo-details" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div
              style={{
                border: "1px solid var(--forge-report-border, #d8e1e8)",
                borderRadius: 12,
                padding: "12px 14px",
                background: "var(--forge-report-surface-subtle, #fbfdff)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
                Selected Area
              </span>
              <strong style={{ fontSize: "var(--forge-report-type-section-size, 15px)", lineHeight: "var(--forge-report-type-section-line-height, normal)", color: "var(--forge-report-text, #182026)" }}>
                {activeRegion ? `${normalizeString(activeRegion.label || activeRegion.key)} (${normalizeString(activeRegion.key)})` : "-"}
              </strong>
              <span style={{ fontSize: "var(--forge-report-type-small-size, 12px)", lineHeight: "var(--forge-report-type-small-line-height, normal)", color: "var(--forge-report-text-secondary, #30404d)" }}>
                {normalizeString(resolvedGeo?.metricLabel || geo?.metric?.label || "Metric")}: {normalizeString(activeRegion?.displayValue || "-")}
              </span>
              {normalizeString(activeRegion?.statusLabel) ? (
                <span style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", color: activeRegion?.statusColor || "var(--forge-report-text-secondary, #30404d)" }}>
                  {normalizeString(activeRegion.statusLabel)}
                </span>
              ) : null}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #5f6b7c)" }}>
                Top Regions
              </div>
              {ranking.slice(0, 5).map((region) => (
                <div
                  key={normalizeString(region?.key)}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "48px minmax(0, 1fr) auto",
                    gap: 10,
                    alignItems: "center",
                    fontSize: "var(--forge-report-type-small-size, 12px)",
                    lineHeight: "var(--forge-report-type-small-line-height, normal)",
                    color: "var(--forge-report-text-secondary, #30404d)",
                  }}
                >
                  <strong style={{ color: "var(--forge-report-text, #182026)" }}>{normalizeString(region?.key)}</strong>
                  <div style={{ height: 8, borderRadius: 999, background: "var(--forge-report-surface-subtle, #eef3f8)", overflow: "hidden" }}>
                    <i
                      style={{
                        width: `${Math.max(4, Math.min(100, Number(activeRegion?.rawValue || 0) > 0 ? (Number(region?.rawValue || 0) / Number(activeRegion?.rawValue || 1)) * 100 : 4))}%`,
                        height: "100%",
                        display: "block",
                        background: region?.color || "var(--forge-report-accent-slate, #9fb3c8)",
                      }}
                    />
                  </div>
                  <span>{normalizeString(region?.displayValue || "-")}</span>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}
    </RuntimePanel>
  );
}

function UnsupportedBlock({ block = {} }) {
  return (
    <RuntimePanel
      title={normalizeString(block?.title || block?.id || "Unsupported Block")}
      subtitle={`Unsupported report block kind '${normalizeString(block?.kind)}'.`}
    />
  );
}

export default function ReportRuntime({
  reportRootRef = null,
  reportSpec = {},
  headerActions = null,
  reportDocument = null,
  reportFill = {},
  title = "",
  subtitle = "",
  locale = "en-US",
  runtimeHandlers = null,
  hostIntent = null,
  presentationMode = "preview",
  sectionPresentation = "tabs",
  sharedSectionBlockIds = [],
  selectedSectionId = "",
  onSectionChange = null,
  onActiveSectionChange = null,
  sectionLoading = false,
  retainEmptySectionContent = false,
  sectionNavigation = null,
  sectionError = "",
  onSectionRetry = null,
  onChartMetricSelectionChange = null,
  datasetPages = {},
  onDatasetPageChange = null,
  onDatasetSortChange = null,
  onDatasetExpand = null,
  tableDisplayModes = null,
  onTableDisplayModeChange = null,
  tablePresentations = null,
  onTablePresentationChange = null,
  showContextSummary = true,
  suppressFilterBarBlocks = false,
  suppressFilterBarBlockDatasetRefs = [],
  showDeveloperDiagnostics = false,
  conditionValues = {},
  defaultContextSummaryOpen = false,
  reportActions = null,
}) {
  const workspacePresentation = useWorkspacePresentation();
  const reportPresentation = normalizeString(presentationMode).toLowerCase() === "report";
  const documentPresentation = normalizeReportViewerSettings(reportSpec?.viewer ?? reportDocument?.viewer)?.appearance === 'document';
  const publicDiagnosticsMode = reportPresentation && !showDeveloperDiagnostics;
  const [selectedChartSelectionsByBlock, setSelectedChartSelectionsByBlock] = useState({});
  const [filterPanelOpen, setFilterPanelOpen] = useState(() => !documentPresentation);
  const [contextSummaryOpen, setContextSummaryOpen] = useState(() => defaultContextSummaryOpen === true);
  const [runtimeSelection, setRuntimeSelection] = useState({});
  const [runtimeViewportWidth, setRuntimeViewportWidth] = useState(() => (
    typeof window !== "undefined" ? Number(window.innerWidth || 0) || 0 : 0
  ));
  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }
    const handleResize = () => {
      setRuntimeViewportWidth(Number(window.innerWidth || 0) || 0);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);
  const runtimeGridColumns = resolveRuntimeLayoutGridColumns(runtimeViewportWidth);
  const suppressedFilterBarDatasetRefs = useMemo(
    () => new Set(
      (Array.isArray(suppressFilterBarBlockDatasetRefs) ? suppressFilterBarBlockDatasetRefs : [])
        .map((entry) => normalizeString(entry))
        .filter(Boolean),
    ),
    [suppressFilterBarBlockDatasetRefs],
  );
  const effectiveReportFill = useMemo(() => {
    if (!runtimeSelection || Object.keys(runtimeSelection).length === 0) {
      return reportFill;
    }
    const payloads = Object.fromEntries(
      (Array.isArray(reportFill?.datasets) ? reportFill.datasets : [])
        .map((dataset) => [normalizeString(dataset?.id), {
          rows: cloneValue(dataset?.rows || []),
          hasMore: dataset?.provenance?.hasMore === true,
          diagnostics: cloneValue(dataset?.provenance?.diagnostics || []),
        }])
        .filter(([id]) => !!id),
    );
    return buildReportFillFromReportSpec(reportSpec, payloads, { runtimeSelection });
  }, [reportFill, reportSpec, runtimeSelection]);
  const datasetIndex = useMemo(() => new Map(
    (Array.isArray(effectiveReportFill?.datasets) ? effectiveReportFill.datasets : [])
      .map((dataset) => [normalizeString(dataset?.id), publicDiagnosticsMode
        ? {
          ...dataset,
          provenance: {
            ...(dataset?.provenance || {}),
            diagnostics: sanitizeReportRuntimeDiagnostics(dataset?.provenance?.diagnostics, true),
          },
        }
        : dataset])
      .filter(([id]) => !!id),
  ), [effectiveReportFill, publicDiagnosticsMode]);
  const availableDatasetRefs = useMemo(
    () => Array.from(datasetIndex.keys()),
    [datasetIndex],
  );
  const scopeSummary = useMemo(
    () => resolveReportRuntimeScopeSummary({
      reportSpec,
      reportDocument,
      title,
    }),
    [reportSpec, reportDocument, title],
  );
  const scopeParamIndex = useMemo(() => new Map(
    (Array.isArray(scopeSummary?.params) ? scopeSummary.params : [])
      .map((param) => [normalizeString(param?.id), param])
      .filter(([id]) => !!id),
  ), [scopeSummary]);
  const activeScopeSummary = useMemo(
    () => resolveReportRuntimeActiveScopeSummary(reportFill?.refinements),
    [reportFill?.refinements],
  );
  const bindingSummary = useMemo(
    () => resolveReportRuntimeBindingSummary({
      reportSpec,
      reportDocument,
      title,
    }),
    [reportSpec, reportDocument, title],
  );
  const allRuntimeBlocks = useMemo(
    () => resolveReportRuntimeBlocks(reportSpec, effectiveReportFill),
    [reportSpec, effectiveReportFill],
  );
  const hasTopLevelFilterBarBlock = useMemo(
    () => allRuntimeBlocks.some((block) => normalizeString(block?.kind) === "filterBarBlock"),
    [allRuntimeBlocks],
  );
  const hasTopLevelRefinementBarBlock = useMemo(
    () => allRuntimeBlocks.some((block) => normalizeString(block?.kind) === "refinementBarBlock"),
    [allRuntimeBlocks],
  );
  const [activeSectionId, setActiveSectionId] = useState("");
  const [providerActionState, setProviderActionState] = useState(() => buildIdleReportRuntimeProviderActionsState());
  const [providerReloadSequence, setProviderReloadSequence] = useState(0);
  const drillMetadataProvider = useMemo(
    () => resolveReportRuntimeDrillMetadataProvider({ reportSpec, runtimeHandlers }),
    [reportSpec, runtimeHandlers],
  );
  const retryProviderActions = () => {
    setProviderReloadSequence((current) => current + 1);
  };
  const runtimeFilterValues = useMemo(
    () => ({
      ...resolveReportRuntimeFilterValues(scopeParamIndex),
      // Hosts may supply values from the completed execution. Authored scope
      // defaults are a fallback for presentation, not a newer execution result.
      ...(conditionValues && typeof conditionValues === "object" && !Array.isArray(conditionValues)
        ? conditionValues
        : {}),
    }),
    [conditionValues, scopeParamIndex],
  );
  const resolveRuntimeDataset = (block = {}) => {
    const resolvedDatasetRef = resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef;
    const dataset = datasetIndex.get(resolvedDatasetRef) || { id: resolvedDatasetRef || block?.datasetRef, rows: [] };
    const rows = resolveReportRuntimeBlockRows(block, dataset?.rows || [], {
      filters: runtimeFilterValues,
      selection: runtimeSelection,
    });
    return {
      ...dataset,
      rows,
      provenance: {
        ...(dataset?.provenance || {}),
        rowCount: rows.length,
      },
    };
  };
  const applyAuthoredSelectionActions = (block = {}, selection = null) => {
    const item = selection?.row && typeof selection.row === "object" ? selection.row : selection;
    const actions = resolveReportRuntimeSelectionActions(block);
    actions.forEach((action) => {
      setRuntimeSelection(buildReportRuntimeSelection(action, item, block?.id));
    });
    resolveReportRuntimeHostActions(block).forEach((action) => {
      executeReportRuntimeAction(
        buildReportRuntimeHostExecution(action, item, block?.id),
        runtimeHandlers,
      );
    });
  };

  useEffect(() => {
    setSelectedChartSelectionsByBlock({});
    setRuntimeSelection({});
  }, [reportFill?.specHash]);

  useEffect(() => {
    if (!drillMetadataProvider) {
      setProviderActionState((current) => settleMissingReportRuntimeProviderActionsState(current));
      return undefined;
    }
    let cancelled = false;
    async function loadProviderActions() {
      setProviderActionState((current) => buildPendingReportRuntimeProviderActionsState(current));
      const {
        providerActionsByField: nextMap,
        providerDiagnostics: nextDiagnostics,
      } = await loadReportRuntimeProviderActions({
        provider: drillMetadataProvider,
        reportSpec,
        blocks: allRuntimeBlocks,
      });
      if (cancelled) {
        return;
      }
      setProviderActionState(buildResolvedReportRuntimeProviderActionsState({
        providerActionsByField: nextMap,
        providerDiagnostics: nextDiagnostics,
      }));
    }
    loadProviderActions();
    return () => {
      cancelled = true;
    };
  }, [drillMetadataProvider, allRuntimeBlocks, reportSpec, providerReloadSequence]);

  const providerActionsByField = providerActionState.providerActionsByField;
  const providerDiagnostics = providerActionState.providerDiagnostics;
  const providerActionsLoading = providerActionState.loading === true;

  const runtimeDiagnostics = useMemo(() => ([
    ...(Array.isArray(reportFill?.diagnostics) ? reportFill.diagnostics : []),
    ...providerDiagnostics,
  ]), [providerDiagnostics, reportFill?.diagnostics]);
  const visibleRuntimeDiagnostics = useMemo(
    () => (publicDiagnosticsMode
      ? resolvePublicReportRuntimeDiagnostics(runtimeDiagnostics, effectiveReportFill)
      : runtimeDiagnostics),
    [effectiveReportFill, publicDiagnosticsMode, runtimeDiagnostics],
  );
  const blockDiagnosticsIndex = useMemo(
    () => buildBlockDiagnosticsIndex(sanitizeReportRuntimeDiagnostics(visibleRuntimeDiagnostics, publicDiagnosticsMode)),
    [publicDiagnosticsMode, visibleRuntimeDiagnostics],
  );

  const setSelectedChartSelection = (blockId, selection) => {
    const normalizedBlockId = normalizeString(blockId);
    if (!normalizedBlockId) {
      return;
    }
    setSelectedChartSelectionsByBlock((previous) => setReportRuntimeChartSelection(previous, normalizedBlockId, selection));
  };

  const clearSelectedChartSelection = (blockId = "") => {
    const normalizedBlockId = normalizeString(blockId);
    if (!normalizedBlockId) {
      return;
    }
    setSelectedChartSelectionsByBlock((previous) => clearReportRuntimeChartSelection(previous, normalizedBlockId));
  };

  const renderFilterBarBlock = (block) => (
    <FilterBarBlock
      key={block.id}
      block={block}
      scopeParams={scopeParamIndex}
      activeScopeSummary={hasTopLevelRefinementBarBlock ? null : activeScopeSummary}
      presentationMode={presentationMode}
      runtimeHandlers={runtimeHandlers}
      availableDatasetRefs={availableDatasetRefs}
    />
  );

  const runtimeCompositeConfig = useMemo(
    () => resolveRuntimeCompositeConfig(allRuntimeBlocks),
    [allRuntimeBlocks],
  );
  const runtimeTheme = useMemo(
    () => resolveRuntimeTheme(reportSpec, reportDocument),
    [reportDocument, reportSpec],
  );
  const runtimeBlockIndex = useMemo(
    () => new Map(
      (Array.isArray(allRuntimeBlocks) ? allRuntimeBlocks : [])
        .map((block) => [normalizeString(block?.id), block])
        .filter(([id]) => !!id),
    ),
    [allRuntimeBlocks],
  );

  const isRuntimeBlockVisible = (block) => isReportRuntimeBlockVisible(block, {
    metrics: resolveRuntimeDataset(block)?.rows?.[0] || {},
    filters: runtimeFilterValues,
    selection: runtimeSelection,
  });

  const renderBlock = (block, standaloneMetric = false) => {
    if (!isRuntimeBlockVisible(block)) {
      return null;
    }
    const kind = normalizeString(block?.kind);
    if (kind === "tabGroupBlock") {
      return null;
    }
    if (kind === "sectionBlock") {
      return <SectionHeaderBlock key={block.id} block={block} headerAction={headerActions?.get(normalizeString(block.id))} />;
    }
    if (kind === "stepperBlock") {
      return <StepperBlock key={block.id} block={block} />;
    }
    if (kind === "infoPanelBlock") {
      return <InfoPanelBlock key={block.id} block={block} theme={runtimeTheme} />;
    }
    if (kind === "calloutBlock") {
      return <CalloutBlock key={block.id} block={block} theme={runtimeTheme} />;
    }
    if (kind === "kanbanBlock") {
      return <KanbanBlock key={block.id} block={block} />;
    }
    if (kind === "timelineBlock") {
      return <TimelineBlock key={block.id} block={block} />;
    }
    if (kind === "markdownBlock") {
      return <MarkdownBlock key={block.id} block={block} />;
    }
    if (kind === "badgesBlock") {
      return <BadgesBlock key={block.id} block={block} locale={locale} theme={runtimeTheme} />;
    }
    if (kind === "kpiBlock") {
      const dataset = datasetIndex.get(resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef) || null;
      return <KpiBlock key={block.id} block={block} standalone={standaloneMetric} diagnostics={resolveDatasetBackedBlockDiagnostics(block, blockDiagnosticsIndex.get(normalizeString(block?.id)) || [], dataset, publicDiagnosticsMode)} locale={locale} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} theme={runtimeTheme} />;
    }
    if (kind === "collectionBlock") {
      const dataset = datasetIndex.get(resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef) || null;
      return <CollectionBlock key={block.id} block={block} diagnostics={resolveDatasetBackedBlockDiagnostics(block, blockDiagnosticsIndex.get(normalizeString(block?.id)) || [], dataset, publicDiagnosticsMode)} locale={locale} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} theme={runtimeTheme} />;
    }
    if (kind === "filterBarBlock") {
      const normalizedDatasetRef = resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef;
      if (suppressFilterBarBlocks || suppressedFilterBarDatasetRefs.has(normalizedDatasetRef) || (reportPresentation && topFilterBarBlocks.length > 0)) {
        return null;
      }
      return renderFilterBarBlock(block);
    }
    if (kind === "refinementBarBlock") {
      if (!shouldRenderRefinementBarBlock(block, runtimeHandlers)) {
        return null;
      }
      return <RefinementBarBlock key={block.id} block={block} runtimeHandlers={runtimeHandlers} />;
    }
    if (kind === "tableBlock") {
      const dataset = resolveRuntimeDataset(block);
      return (
        <TableBlock
          sourceRows={datasetIndex.get(dataset.id)?.rows || []}
          key={block.id}
          block={block}
          diagnostics={resolveDatasetBackedBlockDiagnostics(block, blockDiagnosticsIndex.get(normalizeString(block?.id)) || [], dataset, publicDiagnosticsMode)}
          dataset={dataset}
          page={{...datasetPages[dataset?.id], ...(sectionLoading ? {loading: true} : {}), ...(sectionError ? {error: sectionError} : {})}}
          onDatasetPageChange={onDatasetPageChange}
          onDatasetSortChange={onDatasetSortChange}
          onDatasetExpand={onDatasetExpand}
          displayMode={tableDisplayModes ? (tableDisplayModes[block.id] || "default") : undefined}
          onDisplayModeChange={onTableDisplayModeChange}
          initialPresentationState={tablePresentations?.[block.id]}
          onTablePresentationChange={onTablePresentationChange}
          reportSpec={reportSpec}
          providerActionsByField={providerActionsByField}
          runtimeHandlers={runtimeHandlers}
          locale={locale}
          onRetryProviderActions={retryProviderActions}
          providerActionsLoading={providerActionsLoading}
          onRuntimeSelection={setRuntimeSelection}
          publicMode={publicDiagnosticsMode}
        />
      );
    }
    if (kind === "chartBlock") {
      const sourceDataset = datasetIndex.get(resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef) || null;
      const dataset = resolveRuntimeDataset(block);
      const diagnostics = resolveDatasetBackedBlockDiagnostics(block, blockDiagnosticsIndex.get(normalizeString(block?.id)) || [], dataset, publicDiagnosticsMode);
      const invalidDiagnostic = diagnostics
        .find((diagnostic) => normalizeString(diagnostic?.severity || "info").toLowerCase() === "error")
        || null;
      if (invalidDiagnostic) {
        return (
          <RuntimePanel
            className="forge-report-runtime-chart-panel"
            key={block.id}
            title={normalizeString(block?.title || block?.content?.chartSpec?.title || block?.chartSpec?.title || "Chart")}
          >
            <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} />
            <BlockErrorCallout diagnostic={invalidDiagnostic} />
          </RuntimePanel>
        );
      }
      const chartFields = resolveReportRuntimeChartActionFields(reportSpec, block);
      const selectedDatum = selectedChartSelectionsByBlock[normalizeString(block?.id)] || null;
      const chartSpec = block?.content?.chartSpec || block?.chartSpec || {};
      const chartModel = block?.content?.chartModel || block?.chartModel || null;
      const chartLoading = sectionLoading || datasetPages[dataset?.id]?.loading === true;
      // A compiler may legitimately omit a model for a completed empty result.
      // Do not turn missing, partial, failed or contradictory data into "No data".
      const emptyChart = Array.isArray(sourceDataset?.rows) && Array.isArray(dataset?.rows) && dataset.rows.length === 0
        && !(Number(sourceDataset?.provenance?.rowCount || 0) > 0)
        && !(Number(block?.content?.rowCount || 0) > 0)
        && !(Array.isArray(block?.content?.resolvedChart?.rows) && block.content.resolvedChart.rows.length > 0)
        && !(Array.isArray(block?.content?.resolvedRows) && block.content.resolvedRows.length > 0)
        && dataset?.provenance?.hasMore !== true && dataset?.provenance?.truncated !== true
        && diagnostics.length === 0
        && !runtimeDiagnostics.some((diagnostic) => !normalizeString(diagnostic?.blockId))
        && !chartLoading && !sectionError;
      const chartInteractionSupport = resolveReportRuntimeChartInteractionSupport(chartSpec);
      const authoredSelectionActions = resolveReportRuntimeSelectionActions(block);
      const chartInteractionState = buildReportRuntimeChartInteractionState({
        blockId: block?.id,
        blockTitle: block?.title,
        fields: chartFields,
        selection: selectedDatum,
        providerActionsByField,
        interactionSupport: chartInteractionSupport,
        canClearSelection: chartInteractionSupport.enabled,
      });
      const supportedChartExecutions = chartInteractionState.executions
        .filter((execution) => supportsReportRuntimeExecution(execution, runtimeHandlers));
      // Before the first mark is selected there are no value-bound executions.
      // Use declared field/provider capabilities to admit selection itself.
      const hasPotentialChartAction = chartFields.some(field => {
        const key = resolveReportRuntimeFieldActionKey(block.id, field.valueKey);
        const actions = providerActionsByField.has(key) ? providerActionsByField.get(key)
          : field.runtimeFilterable ? [{kind:'keep'}, {kind:'exclude'}] : [];
        return (actions || []).some(action => supportsReportRuntimeExecution(action, runtimeHandlers)
          && (!['keep','exclude','drill'].includes(action.kind) || field.runtimeFilterable)
          && (action.kind !== 'drill' || action.nextFieldRef)
          && (action.kind !== 'detail' || action.targetRef));
      });
      const effectiveChartInteractionSupport = chartInteractionSupport.enabled && !hasPotentialChartAction
        ? {
          enabled: false,
          reason: "readOnlyRuntime",
          message: "Chart actions are unavailable because this runtime preview is read-only.",
          legendEnabled: false,
        }
        : chartInteractionSupport;
      const chartExternalActions = resolveReportRuntimeExternalActions(block);
      const chartInteractionEnabled = effectiveChartInteractionSupport.enabled || authoredSelectionActions.length > 0 || chartExternalActions.length > 0;
      const supportedChartActions = supportedChartExecutions.map((execution) => ({
        id: execution.id,
        label: execution.label,
        kind: execution.kind,
      }));
      const chartSelectionViewModel = buildReportRuntimeChartSelectionViewModel({
        blockTitle: block?.title,
        selection: selectedDatum,
        actions: supportedChartActions,
        interactionSupport: effectiveChartInteractionSupport,
        canClearSelection: chartInteractionEnabled,
      });
      const chartExecutionsById = new Map(
        supportedChartExecutions.map((execution) => [normalizeString(execution?.id), execution]),
      );
      return (
        <RuntimePanel
          className="forge-report-runtime-chart-panel"
          key={block.id}
          title={documentPresentation && chartModel ? "" : normalizeString(block?.title || block?.content?.chartSpec?.title || block?.chartSpec?.title || "Chart")}
        >
          <BlockDiagnosticsCallout diagnostics={diagnostics} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} />
          {chartModel ? (
            <Chart
              container={{
                id: block.id,
                kind: "dashboard.chart",
                requestFilters: dataset?.request?.filters,
                ...(chartModel.center?.datasetRef ? {centerRows: validateDonutCenterDataset(datasetIndex.get(chartModel.center.datasetRef)), centerInputs: datasetIndex.get(chartModel.center.datasetRef)?.request?.filters} : {}),
                title: normalizeString(block?.title || block?.content?.chartSpec?.title || block?.chartSpec?.title || "Chart"),
                dataSourceRef: normalizeString(dataset?.dataSourceRef || block?.datasetRef),
                chart: {
                  ...chartModel,
                  ...(documentPresentation ? {appearance:'document'} : {}),
                  rowLimit: resolveReportRuntimeChartRowLimit(block),
                },
              }}
              context={createRuntimeContext(dataset, locale, { publicMode: publicDiagnosticsMode })}
              isActive
              embedded={false}
              showControls={!reportPresentation}
              allowTableSwitch={resolveReportChartTableSwitch({reportSpec,reportDocument,chartSpec:block?.chartSpec || block?.content?.chartSpec,presentationMode})}
              comparisonViewportRows={(block?.content?.runtime || block?.runtime)?.comparisonViewportRows}
              onScenarioStateChange={isScenarioType(chartModel.type) ? scenarioScopeHandler(chartModel[scenarioKey(chartModel.type)],reportSpec?.scope?.params,scopeParamIndex,runtimeHandlers) : null}
              onMetricSelectionChange={onChartMetricSelectionChange ? selection => onChartMetricSelectionChange({blockId:block.id,selection}) : null}
              onDatumSelect={chartInteractionEnabled ? ((selection) => {
                setSelectedChartSelection(block.id, selection);
                applyAuthoredSelectionActions(block, selection);
                const link = resolveReportRuntimeExternalSelectionLink({block, selection, rows:dataset?.rows || []});
                if (link) window.open(link.href, link.target, 'noopener,noreferrer');
              }) : null}
              onLegendItemSelect={!reportPresentation && chartInteractionSupport.legendEnabled ? ((selection) => setSelectedChartSelection(block.id, selection)) : null}
            />
          ) : chartLoading ? (
            <div role="status" aria-busy="true">Loading chart…</div>
          ) : sectionError ? (
            <div role="alert">{sectionError}</div>
          ) : emptyChart ? (
            <ChartEmptyState className="forge-report-runtime-chart-empty" chart={chartSpec}
              description="No data for the selected scope." />
          ) : (
            <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
              Chart actions are unavailable because this authored chart does not compile to a runtime chart model.
            </div>
          )}
          {!emptyChart && !chartLoading && !reportPresentation && effectiveChartInteractionSupport.reason !== "readOnlyRuntime" ? (
            <ChartSelectionPanel
              viewModel={chartSelectionViewModel}
              onAction={(actionId) => executeReportRuntimeAction(chartExecutionsById.get(normalizeString(actionId)), runtimeHandlers)}
              onClearSelection={chartInteractionEnabled ? (() => clearSelectedChartSelection(block.id)) : null}
            />
          ) : null}
        </RuntimePanel>
      );
    }
    if (kind === "geoMapBlock") {
      const dataset = datasetIndex.get(resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef) || null;
      return <GeoMapBlock key={block.id} block={block} diagnostics={resolveDatasetBackedBlockDiagnostics(block, blockDiagnosticsIndex.get(normalizeString(block?.id)) || [], dataset, publicDiagnosticsMode)} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} />;
    }
    if (kind === "compositeBlock") {
      const spacerHeight = (block?.content?.runtime || block?.runtime || {}).spacerHeight;
      if (Number.isFinite(spacerHeight) && spacerHeight >= 0) return <div key={block.id} aria-hidden="true" style={{height: spacerHeight}} />;
      const childBlockIds = runtimeCompositeConfig.childrenById.get(normalizeString(block?.id)) || [];
      const childBlocks = childBlockIds
        .map((blockId) => runtimeBlockIndex.get(normalizeString(blockId)) || null)
        .filter(Boolean)
        .filter(isRuntimeBlockVisible);
      const compositeLayout = resolveReportRuntimeCompositeLayout(block);
      const compositeColumns = resolveReportRuntimeCompositeColumns(block, runtimeViewportWidth);
      const bare = compositeBare(block);
      const hasAuthoredCompositeLayout = !!normalizeString(block?.content?.layout || block?.layout);
      const documentMetricGrid = documentPresentation && !hasAuthoredCompositeLayout && childBlocks.length > 0
        && childBlocks.every(child => child.kind === "kpiBlock");
      const summaryMetrics = documentMetricGrid && childBlocks.every(isSummaryMetric);
      return (
        <RuntimePanel
          key={block.id}
          className={bare ? "forge-report-runtime-panel--bare" : undefined}
          style={bare ? {border: 0, padding: 0, background: 'transparent', boxShadow: 'none'} : undefined}
          headerAction={headerActions?.get(normalizeString(block.id))}
          title={bare || documentPresentation && childBlocks.every(child => child.kind === "kpiBlock") ? "" : normalizeString(block?.title || block?.content?.title || "Grouped Panel")}
          subtitle={normalizeString(block?.content?.description || block?.description)}
        >
          {childBlocks.length > 0 ? (
            hasAuthoredCompositeLayout || documentMetricGrid ? <ReportCompositeGrid
              block={block} blocks={childBlocks} columns={compositeColumns} viewportWidth={runtimeViewportWidth} layout={documentMetricGrid ? "documentMetrics" : compositeLayout}
              className={documentMetricGrid ? `forge-report-document-metrics${summaryMetrics ? " is-summary" : ""}` : undefined}
            >
              {childBlocks.map((childBlock) => {
                const rendered = renderBlock(childBlock, summaryMetrics && childBlocks.length === 1);
                if (rendered == null) return null;
                return <div
                  key={`runtime:${normalizeString(block?.id || "composite")}:${childBlock?.id || "block"}`}
                  data-report-runtime-block-id={normalizeString(childBlock?.id)}
                  style={{ minWidth: 0 }}
                >
                  {rendered}
                </div>;
              })}
            </ReportCompositeGrid> : renderLayoutBlockGrid(childBlocks, `runtime:${normalizeString(block?.id || "composite")}`)
          ) : (
            <div style={{ fontSize: "var(--forge-report-type-small-size, 12px)", color: "var(--forge-report-text-muted, #5f6b7c)", lineHeight: "var(--forge-report-type-small-line-height, 1.5)" }}>
              Add one or more child blocks to this grouped panel.
            </div>
          )}
        </RuntimePanel>
      );
    }
    return <UnsupportedBlock key={block?.id || kind} block={block} />;
  };

  const materializedSections = buildRuntimeSections(allRuntimeBlocks, runtimeCompositeConfig.childBlockIdSet)
    .filter((section) => !section.block || isRuntimeBlockVisible(section.block));
  // A streamed projection contains only ready blocks. Pending navigation is
  // declared separately; it must never be evaluated against invented empty rows.
  const runtimeSections = Array.isArray(sectionNavigation)
    ? sectionNavigation.map(item => materializedSections.find(section => section.id === item.id)
      || {id:item.id, navigationLabel:item.label || item.id, title:item.label || item.id, block:null, items:[]})
    : materializedSections;
  const runtimeTabGroup = useMemo(
    () => resolveRuntimeTabGroupConfig(allRuntimeBlocks),
    [allRuntimeBlocks],
  );
  const visibleRuntimeBlocks = runtimeSections.flatMap((section) => (
    section.block ? [section.block, ...section.items] : section.items
  ));
  const resolvedActiveSectionId = [selectedSectionId, activeSectionId, runtimeTabGroup?.defaultSectionId, runtimeSections[0]?.id]
    .map(normalizeString)
    .find(id => runtimeSections.some(section => normalizeString(section?.id) === id)) || "";
  const sectionsAreTabbed = sectionPresentation !== 'stack' && (runtimeSections.length > 1
    || (runtimeTabGroup?.includeUnlistedSections === false && runtimeSections.length > 0));
  const requestedSharedIds = new Set(Array.isArray(sharedSectionBlockIds) ? sharedSectionBlockIds : []);
  const sharedBlocks = sectionsAreTabbed && requestedSharedIds.size > 0
    ? [...new Map(runtimeSections.flatMap(section => section.items)
      .filter(block => requestedSharedIds.has(block.id) && isRuntimeBlockVisible(block))
      .map(block => [block.id, block])).values()]
    : [];
  const sharedBlockIds = new Set(sharedBlocks.map(block => block.id));
  const topFilterBarBlocks = reportPresentation && !suppressFilterBarBlocks
    ? resolveRuntimeSectionFilterBars(allRuntimeBlocks, resolvedActiveSectionId, {
        tabbed: sectionsAreTabbed,
        visibleSectionIds: new Set(runtimeSections.map(section => section.id)),
      }).filter(block => !suppressedFilterBarDatasetRefs.has(
        resolveRuntimeBlockDatasetRef(block, { availableDatasetRefs }).datasetRef,
      ))
    : [];
  const filterToolbarModel = buildReportRuntimeFilterToolbarModel(topFilterBarBlocks);
  const clearableScopeFilters = filterToolbarModel.filters.filter(filter => runtimeHandlers?.canClearScopeParam?.(filter) !== false);
  useEffect(()=>{onActiveSectionChange?.(resolvedActiveSectionId);},[onActiveSectionChange,resolvedActiveSectionId]);
  const changeSection = useCallback((sectionId) => {
    const selected = normalizeString(sectionId);
    setActiveSectionId(selected);
    onSectionChange?.(selected);
  }, [onSectionChange]);

  useEffect(() => {
    if (!Array.isArray(runtimeSections) || runtimeSections.length === 0) {
      setActiveSectionId("");
      return;
    }
    if (!normalizeString(activeSectionId) || runtimeSections.some((section) => normalizeString(section?.id) === normalizeString(activeSectionId))) {
      return;
    }
    setActiveSectionId(resolvedActiveSectionId);
  }, [runtimeSections, resolvedActiveSectionId, activeSectionId]);

  const renderLayoutBlockGrid = (blocks = [], keyPrefix = "runtime") => {
    if (!Array.isArray(blocks) || blocks.length === 0) {
      return null;
    }
    const standaloneMetric = documentPresentation
      && blocks.filter(block => block?.kind === "kpiBlock" && isRuntimeBlockVisible(block)).length === 1;
    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: runtimeGridColumns <= 1
            ? "minmax(0, 1fr)"
            : `repeat(${REPORT_LAYOUT_GRID_COLUMNS}, minmax(0, 1fr))`,
          gap: documentPresentation ? "var(--forge-document-section-gap, 28px) var(--forge-spacing-6, 24px)" : 16,
        }}
        data-report-runtime-layout-columns={runtimeGridColumns}
      >
        {blocks.map((block) => {
          const rendered = renderBlock(block, standaloneMetric);
          if (rendered == null) return null;
          return <div
            key={`${keyPrefix}:${block?.id || "block"}`}
            data-report-runtime-block-id={normalizeString(block?.id)}
            data-report-runtime-layout-span={resolveRuntimeLayoutSpanForBlock(block)}
            style={{
              minWidth: 0,
              gridColumn: resolveResponsiveRuntimeLayoutGridColumn(block, runtimeGridColumns),
            }}
          >
            {rendered}
          </div>;
        })}
      </div>
    );
  };

  const renderTopFilters = () => (topFilterBarBlocks.length > 0 && (!reportPresentation || filterPanelOpen) ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: topFilterBarBlocks.length > 1 ? "repeat(auto-fit, minmax(320px, 1fr))" : "minmax(0, 1fr)",
            gap: 16,
          }}
        >
          {topFilterBarBlocks.map((block) => (
            <div key={block.id} data-report-runtime-block-id={normalizeString(block.id)}>
              {renderFilterBarBlock(block)}
            </div>
          ))}
        </div>
      ) : null);

  return (
    <DocumentPresentationContext.Provider value={documentPresentation}>
    <div ref={reportRootRef} data-forge-report-active-section={resolvedActiveSectionId} data-forge-report-section-state={sectionError?'error':sectionLoading?'loading':'ready'} data-forge-report-appearance={documentPresentation ? 'document' : undefined} style={documentPresentation ? undefined : { display: "flex", flexDirection: "column", gap: 16 }}>
      {documentPresentation && (title || reportDocument?.title || reportSpec?.title || subtitle || reportDocument?.subtitle || reportActions || topFilterBarBlocks.length > 0) ? <header className="forge-report-document-header">
        <div>{title || reportDocument?.title || reportSpec?.title ? <Typography as="h1" typeRole="display">{title || reportDocument?.title || reportSpec?.title}</Typography> : null}{subtitle || reportDocument?.subtitle ? <Typography as="p" typeRole="small">{subtitle || reportDocument.subtitle}</Typography> : null}</div>
        <div className="forge-report-document-actions">{reportActions}{topFilterBarBlocks.length ? <Button variant="ghost" icon="lucide:sliders-horizontal" hideLabel aria-label="Toggle report filters" aria-pressed={filterPanelOpen} onClick={() => setFilterPanelOpen(open => !open)}/> : null}{filterToolbarModel.activeCount > 0 && clearableScopeFilters.length > 0 && typeof runtimeHandlers?.clearScopeParams === 'function' ? <Button variant="link" aria-label="Clear all report filters" onClick={() => runtimeHandlers.clearScopeParams(clearableScopeFilters)}>Clear all</Button> : null}</div>
      </header> : null}
      {showContextSummary && !reportPresentation ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <button
            type="button"
            aria-label={contextSummaryOpen ? "Hide report metadata" : "Show report metadata"}
            aria-expanded={contextSummaryOpen}
            onClick={() => setContextSummaryOpen((open) => !open)}
            style={{
              alignSelf: "flex-start",
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              minHeight: 32,
              padding: "6px 10px",
              border: "1px solid var(--forge-report-control-border, #d8e1e8)",
              borderRadius: 9,
              background: "var(--forge-report-control-surface, #fff)",
              color: "var(--forge-report-text-secondary, #30404d)",
              cursor: "pointer",
              fontSize: "var(--forge-report-type-small-size, 12px)",
              lineHeight: "var(--forge-report-type-small-line-height, normal)",
              fontWeight: 700,
            }}
          >
            <Icon icon={<ForgeIcon name={contextSummaryOpen ? "chevron-up" : "chevron-down"} className="bp6-icon" size={13}/>} size={13} aria-hidden="true" />
            Report metadata
          </button>
          {contextSummaryOpen ? (
            <RuntimePanel
              title={distinctWorkspaceTitle(normalizeString(title || reportDocument?.title || reportSpec?.title || "Report Runtime Preview"), workspacePresentation?.label)}
              subtitle={normalizeString(subtitle)}
            >
              {!reportPresentation ? <BindingChips bindingSummary={bindingSummary} /> : null}
              <BindingDetailsPanel bindingSummary={bindingSummary} presentationMode={presentationMode} />
              {!hasTopLevelFilterBarBlock ? (
                <ScopeDetailsPanel
                  scopeSummary={scopeSummary}
                  activeScopeSummary={hasTopLevelRefinementBarBlock ? null : activeScopeSummary}
                  presentationMode={presentationMode}
                />
              ) : null}
            </RuntimePanel>
          ) : null}
        </div>
      ) : null}
      {!showContextSummary && !reportPresentation ? <CompactBindingChips bindingSummary={bindingSummary} /> : null}
      {reportPresentation && !documentPresentation && filterToolbarModel.visible ? (
        <div className="forge-report-runtime-filter-toolbar" style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            aria-label="Toggle report filters"
            title={`Filters${filterToolbarModel.activeCount > 0 ? ` (${filterToolbarModel.activeCount} active)` : ""}`}
            className={`forge-report-runtime-filter-toggle${workspacePresentation ? " forge-workspace-icon-action" : ""}`}
            aria-pressed={filterPanelOpen}
            onClick={() => setFilterPanelOpen((open) => !open)}
            style={{ padding: workspacePresentation ? 6 : "6px 10px" }}
          >
            <Icon icon={<ForgeIcon name={"filter"} className="bp6-icon" size={13}/>} size={13} aria-hidden="true" />{!workspacePresentation ? <> Filters{filterToolbarModel.activeCount > 0 ? ` (${filterToolbarModel.activeCount})` : ""}</> : null}
          </button>
          {filterToolbarModel.activeCount > 0 && clearableScopeFilters.length > 0 && typeof runtimeHandlers?.clearScopeParams === "function" ? (
            <button type="button" className="forge-report-runtime-filter-clear" aria-label="Clear all report filters" onClick={() => runtimeHandlers.clearScopeParams(clearableScopeFilters)} >
              Clear all
            </button>
          ) : null}
        </div>
      ) : null}
      {!documentPresentation ? renderTopFilters() : null}
      <HostIntentPanel hostIntent={hostIntent} runtimeHandlers={runtimeHandlers} />
      <DiagnosticsPanel diagnostics={visibleRuntimeDiagnostics} developerMode={!reportPresentation || showDeveloperDiagnostics} onRetryProviderActions={retryProviderActions} providerActionsLoading={providerActionsLoading} />
      {sectionsAreTabbed ? (
        <div className="forge-report-runtime-tabbed" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {sharedBlocks.length > 0 && <section className="forge-report-runtime-shared-metrics" aria-label="Report totals">
            {renderLayoutBlockGrid(sharedBlocks, "runtime-shared")}
          </section>}
          {!documentPresentation && distinctWorkspaceTitle(runtimeTabGroup?.title, workspacePresentation?.label) ? (
            <div className="forge-report-runtime-section-label" style={{ fontSize: "var(--forge-report-type-caption-size, 11px)", lineHeight: "var(--forge-report-type-caption-line-height, normal)", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--forge-report-text-muted, #486579)" }}>
              {runtimeTabGroup.title}
            </div>
          ) : null}
          <SectionTabRail
            overflowBehavior="scroll"
            items={runtimeSections.map((section) => ({id: section.id, label: section.navigationLabel}))}
            selectedId={resolvedActiveSectionId}
            onChange={changeSection}
            ariaLabel="Report sections"
          />
          {documentPresentation ? renderTopFilters() : null}
          {runtimeSections.map((section) => {
            if (normalizeString(section?.id) !== resolvedActiveSectionId) {
              return null;
            }
            const sectionHeaderAction = headerActions?.get(normalizeString(section?.block?.id));
            return (
              <WorkspacePresentationProvider
                key={section.id}
                value={{ ...workspacePresentation, sectionLabel: section.navigationLabel }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  {sectionLoading || sectionError ? (
                    <section role={sectionError ? "alert" : "status"} aria-busy={sectionLoading}
                      className="forge-report-runtime-section-transition"
                      style={{minHeight:160,display:"grid",placeItems:"center",padding:24,border:"1px solid var(--forge-report-border, #d8e0e7)",borderRadius:8}}>
                      <div>{sectionError ? <><p>{sectionError}</p>{onSectionRetry ? <button type="button" onClick={onSectionRetry}>Retry section</button> : null}</>
                        : "Loading section…"}</div>
                    </section>
                  ) : null}
                  {retainEmptySectionContent || !(sectionLoading || sectionError) ? <div hidden={!!(sectionLoading || sectionError)} style={sectionLoading || sectionError ? undefined : {display: "contents"}}>
                    {section.block && (!documentPresentation || sectionHeaderAction) && hasSectionHeaderDetail(section.block, sectionHeaderAction, section.navigationLabel)
                      ? renderBlock(section.block)
                      : null}
                    {renderLayoutBlockGrid(sharedBlockIds.size ? section.items.filter(block => !sharedBlockIds.has(block.id)) : section.items, `runtime:${section.id}`)}
                  </div> : null}
                </div>
              </WorkspacePresentationProvider>
            );
          })}
        </div>
      ) : (
        <>
          {documentPresentation ? renderTopFilters() : null}
          {renderLayoutBlockGrid(visibleRuntimeBlocks, "runtime")}
        </>
      )}
    </div>
    </DocumentPresentationContext.Provider>
  );
}
