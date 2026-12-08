import {isScenarioType,scenarioPrintSvg,scenarioPrintPages} from '../components/scenarios/scenarioContract.js';
import {donutCenterSvg,donutCenterDescription,donutCenterPrintDescription} from '../components/donutCenter.js';
import {buildTwoSetOverlap,twoSetOverlapSvg} from '../components/twoSetOverlap.js';
import {buildCategoryRange,categoryRangeSvg,categoryRangePrintPages} from '../components/categoryRange.js';
import {buildHeatmap,heatmapSvg,heatmapPrintPages} from '../components/categoricalHeatmap.js';
import {resolveCategoryColor,resolveChartCategoryColor} from '../components/chartTheme.js';
import { compactReportPrintSequence, wrapReportPrintLabel } from "./reportPrintLabels.js";
import { formatExportNumericValue } from "./reportExportValueFormatter.js";
import { normalizeChartAnnotations, resolveChartAnnotationStrokeDasharray } from "./reportChartAnnotations.js";
import { formatChartXAxisValue, readChartDataValue, isChartNumericValue, buildChartBarPath, applyChartRowLimit, orderHorizontalChartRows } from "../components/chartData.js";

function normalizeString(value = "") {
  return String(value || "").trim();
}

function normalizeNumber(value) {
  return isChartNumericValue(value) ? Number(value) : null;
}

function escapeXml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildPrintLabelLines(value = "", clamp = null, fallbackCharacters = 18) {
  const normalized = normalizeString(value);
  if (!normalized) return [];
  const lineLimit = clamp?.lines === 2 ? 2 : 1;
  const configuredLimit = Math.trunc(Number(clamp?.maxCharacters));
  const characterLimit = Number.isInteger(configuredLimit) && configuredLimit >= 4
    ? configuredLimit
    : fallbackCharacters;
  const clipped = normalized.length > characterLimit
    ? `${normalized.slice(0, Math.max(1, characterLimit - 1)).trimEnd()}…`
    : normalized;
  if (lineLimit === 1 || clipped.length <= Math.ceil(characterLimit / 2)) {
    return [clipped];
  }
  const target = Math.ceil(clipped.length / 2);
  let splitAt = clipped.lastIndexOf(" ", target);
  if (splitAt < Math.floor(target * 0.55)) {
    const nextSpace = clipped.indexOf(" ", target);
    splitAt = nextSpace > 0 ? nextSpace : target;
  }
  return [clipped.slice(0, splitAt).trim(), clipped.slice(splitAt).trim()].filter(Boolean);
}

function renderPrintLabelLines(lines = [], { x = 0, y = 0, anchor = "middle", fill = "#667085" } = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return "";
  const startY = y - ((lines.length - 1) * 6);
  // Separate text nodes keep each line positioned in both browser SVG and the
  // PDF SVG interpreter, which does not implement relative tspan offsets.
  return lines.map((line, index) => `<text x="${x}" y="${startY + index * 12}" text-anchor="${anchor}" font-size="10" fill="${fill}"><tspan>${escapeXml(line)}</tspan></text>`).join("");
}

export const DEFAULT_REPORT_PRINT_CHART_PALETTE = [
  "#137cbd",
  "#0f9960",
  "#d9822b",
  "#8f398f",
  "#c23030",
  "#5c7080",
  "#2965cc",
  "#29a634",
];

function cloneValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function buildChartDiagnostic(code = "", message = "") {
  const normalizedCode = normalizeString(code);
  const normalizedMessage = normalizeString(message);
  if (!normalizedCode || !normalizedMessage) {
    return null;
  }
  return {
    code: normalizedCode,
    severity: "warning",
    message: normalizedMessage,
  };
}

function resolveChartPalette(chartModel = {}) {
  const palette = Array.isArray(chartModel?.series?.palette) ? chartModel.series.palette : [];
  return palette.filter((entry) => normalizeString(entry)).length > 0
    ? palette.map((entry) => normalizeString(entry)).filter(Boolean)
    : DEFAULT_REPORT_PRINT_CHART_PALETTE;
}

function printColor(value) {
  const color = normalizeString(value);
  const token = /^var\(--[^,()]+,\s*(#[0-9a-fA-F]{3,8})\)$/.exec(color);
  return token ? token[1] : color;
}

function resolveCartesianSeriesDescriptors(chartModel = {}, resolvedChart = {}) {
  const chartType = normalizeString(chartModel?.type || resolvedChart?.type).toLowerCase();
  const palette = resolveChartPalette(chartModel);
  if (normalizeString(resolvedChart?.kind) === "directSeries") {
    const values = Array.isArray(chartModel?.series?.values) ? chartModel.series.values : [];
    return (Array.isArray(resolvedChart?.seriesKeys) ? resolvedChart.seriesKeys : [])
      .map((seriesKey, index) => {
        const normalizedKey = normalizeString(seriesKey);
        const matched = values.find((entry) => normalizeString(entry?.value) === normalizedKey) || null;
        if (!normalizedKey) {
          return null;
        }
        return {
          key: normalizedKey,
          label: normalizeString(matched?.label || normalizedKey),
          type: normalizeString(matched?.type || chartType) || chartType,
          color: printColor(matched?.color || palette[index % palette.length]) || palette[index % palette.length],
          format: normalizeString(matched?.format),
          axis: matched?.axis === "right" ? "right" : "left",
          dataLabels: normalizeString(matched?.dataLabels).toLowerCase(),
          pointColorMode: normalizeString(matched?.pointColorMode),
          positiveColor: printColor(matched?.positiveColor),
          negativeColor: printColor(matched?.negativeColor),
          strokeDasharray: normalizeString(matched?.strokeDasharray),
        };
      })
      .filter(Boolean);
  }
  if (normalizeString(resolvedChart?.kind) === "groupedSeries") {
    return (Array.isArray(resolvedChart?.seriesKeys) ? resolvedChart.seriesKeys : [])
      .map((seriesKey, index) => {
        const normalizedKey = normalizeString(seriesKey);
        if (!normalizedKey) {
          return null;
        }
        return {
          key: normalizedKey,
          label: normalizedKey,
          type: chartType,
          color: printColor(resolveChartCategoryColor(chartModel, normalizedKey, palette[index % palette.length])),
          format: normalizeString(chartModel?.yAxis?.format),
          dataLabels: "",
          pointColorMode: "",
        };
      })
      .filter(Boolean);
  }
  return [];
}

function resolveCategorySlices(resolvedChart = {}) {
  return (Array.isArray(resolvedChart?.rows) ? resolvedChart.rows : [])
    .map((row) => ({
      name: normalizeString(row?.name),
      value: normalizeNumber(row?.value) || 0,
      ...(Object.hasOwn(row||{},"sliceLabel")?{sliceLabel:row.sliceLabel}:{}),
    }))
    .filter((entry) => entry.name);
}

function resolveCartesianRows(resolvedChart = {}) {
  return (Array.isArray(resolvedChart?.rows) ? resolvedChart.rows : [])
    .map((row) => cloneValue(row))
    .filter((row) => row && typeof row === "object" && !Array.isArray(row));
}

function resolveChartSupportedSeriesType(type = "") {
  const normalized = normalizeString(type).toLowerCase();
  if (normalized === "funnel_bar") {
    return "horizontal_bar";
  }
  return ["line", "area", "bar", "horizontal_bar"].includes(normalized) ? normalized : "";
}

function formatAxisTick(value, format = "") {
  const normalizedFormat = normalizeString(format);
  const numeric = normalizeNumber(value);
  const effectiveFormat = !normalizedFormat && numeric != null && Math.abs(numeric) >= 1_000
    ? "compactNumber"
    : normalizedFormat;
  return formatExportNumericValue(value, effectiveFormat, { axis: true });
}

function fitCartesianAxisTicks(width, leftLabels, rightLabels) {
  // Numeric ticks use ten-point print text. Reserve a conservative glyph width
  // plus the existing axis gap, rather than assuming every format is compact.
  const labelWidth = labels => Math.max(0, ...labels.map(label => Array.from(label).length * 6));
  let leftPad = Math.max(52, labelWidth(leftLabels) + 12);
  let rightPad = rightLabels.length ? Math.max(58, labelWidth(rightLabels) + 12) : 16;
  let scale = 1;
  const plotBudget = Math.max(1, width - Math.min(24, width * 0.2));
  if (leftPad + rightPad > plotBudget) {
    // Narrow tiles retain every formatted value. Scale tick text and its gaps
    // together, keeping a plotting area inside the caller's allocation.
    leftPad = labelWidth(leftLabels) + 12;
    rightPad = rightLabels.length ? labelWidth(rightLabels) + 12 : 16;
    scale = Math.min(1, plotBudget / (leftPad + rightPad));
    leftPad *= scale;
    rightPad *= scale;
  }
  return {leftPad, rightPad, tickGap: 8 * scale, tickFontSize: 10 * scale};
}

function formatSeriesDataLabel(value, format = "") {
  const normalizedFormat = normalizeString(format);
  if (!normalizedFormat) {
    const numeric = normalizeNumber(value);
    if (numeric != null) {
      if (Number.isInteger(numeric)) {
        return numeric.toLocaleString("en-US");
      }
      return numeric.toLocaleString("en-US", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
    }
  }
  return formatExportNumericValue(value, normalizedFormat || "number", { axis: false });
}

function resolveSeriesPointColor(series = {}, value, fallbackColor = "") {
  const mode = normalizeString(series?.pointColorMode);
  if (mode !== "bySign") {
    return fallbackColor || series?.color || "#137cbd";
  }
  const numericValue = normalizeNumber(value);
  if (numericValue == null) {
    return fallbackColor || series?.color || "#137cbd";
  }
  if (numericValue > 0) {
    return series?.positiveColor || "#0f9960";
  }
  if (numericValue < 0) {
    return series?.negativeColor || "#db3737";
  }
  return "#98a2b3";
}

function shouldRenderReportPrintSeriesDataLabels(series = {}, chartType = "", rowCount = 0, {
  defaultHorizontal = false,
} = {}) {
  const mode = normalizeString(series?.dataLabels).toLowerCase();
  if (mode === "none") {
    return false;
  }
  if (mode === "always") {
    return true;
  }
  if (mode === "auto") {
    if (chartType === "horizontal_bar" || chartType === "funnel_bar") {
      return rowCount <= 12;
    }
    if (chartType === "bar") {
      return rowCount <= 10;
    }
    if (chartType === "line" || chartType === "area") {
      return rowCount <= 8;
    }
    return false;
  }
  return defaultHorizontal && (chartType === "horizontal_bar" || chartType === "funnel_bar");
}

function computeCartesianValueBounds(rows = [], seriesDescriptors = []) {
  const values = [];
  rows.forEach((row) => {
    seriesDescriptors.forEach((series) => {
      const numeric = normalizeNumber(row?.[series.key]);
      if (numeric != null) {
        values.push(numeric);
      }
    });
  });
  if (values.length === 0) {
    return null;
  }
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(0, ...values);
  return {
    minValue,
    maxValue: maxValue === minValue ? maxValue + 1 : maxValue,
  };
}

function normalizeComparableValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const normalized = normalizeString(value);
  if (!normalized) {
    return null;
  }
  const numeric = Number(normalized);
  if (Number.isFinite(numeric) && /^-?\d+(\.\d+)?$/.test(normalized)) {
    return numeric;
  }
  return normalized;
}

function escapeStrokeDasharray(value = "") {
  const normalized = normalizeString(value);
  return normalized ? ` stroke-dasharray="${escapeXml(normalized)}"` : "";
}

function buildAnnotationTextSvg({
  label = "",
  x = 0,
  y = 0,
  anchor = "start",
  color = "#475467",
} = {}) {
  const normalizedLabel = normalizeString(label);
  if (!normalizedLabel) {
    return "";
  }
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="10" font-weight="600" fill="${escapeXml(color)}">${escapeXml(normalizedLabel)}</text>`;
}

function resolveCategoricalIndex(rows = [], fieldKey = "", value) {
  const normalizedFieldKey = normalizeString(fieldKey);
  const comparableValue = normalizeComparableValue(value);
  if (!normalizedFieldKey || comparableValue == null) {
    return -1;
  }
  return rows.findIndex((row) => normalizeComparableValue(readChartDataValue(row, normalizedFieldKey)) === comparableValue);
}

function resolveCartesianCategoryXPosition(rows = [], xAxisKey = "", xPositions = [], value) {
  const index = resolveCategoricalIndex(rows, xAxisKey, value);
  return index >= 0 ? xPositions[index] ?? null : null;
}

function renderCartesianAnnotationsSvg({
  chartModel = {},
  rows = [],
  xAxisKey = "",
  xPositions = [],
  leftPad = 0,
  plotWidth = 0,
  topPad = 0,
  plotHeight = 0,
  bounds = null,
} = {}) {
  const annotations = normalizeChartAnnotations(chartModel);
  if (annotations.length === 0 || !bounds) {
    return {
      background: "",
      foreground: "",
    };
  }

  const valueRange = bounds.maxValue - bounds.minValue || 1;
  const categoryHalfStep = rows.length > 1
    ? Math.abs((xPositions[1] || leftPad) - (xPositions[0] || leftPad)) / 2
    : Math.max(18, plotWidth * 0.08);
  const resolveY = (value) => {
    const numeric = normalizeNumber(value);
    if (numeric == null) {
      return null;
    }
    return topPad + (((bounds.maxValue - numeric) / valueRange) * plotHeight);
  };

  const background = [];
  const foreground = [];

  annotations.forEach((annotation) => {
    if (annotation?.kind === "band") {
      if (annotation.axis === "y") {
        const y1 = resolveY(annotation.from);
        const y2 = resolveY(annotation.to);
        if (y1 == null || y2 == null) {
          return;
        }
        const y = Math.min(y1, y2);
        const height = Math.max(1, Math.abs(y2 - y1));
        background.push(
          `<rect x="${leftPad}" y="${y}" width="${plotWidth}" height="${height}" fill="${escapeXml(annotation.color)}" fill-opacity="${annotation.opacity ?? 0.12}" />`,
        );
        if (annotation.label) {
          background.push(buildAnnotationTextSvg({
            label: annotation.label,
            x: leftPad + 8,
            y: y + 12,
            color: annotation.color,
          }));
        }
        return;
      }
      const x1 = resolveCartesianCategoryXPosition(rows, xAxisKey, xPositions, annotation.from);
      const x2 = resolveCartesianCategoryXPosition(rows, xAxisKey, xPositions, annotation.to);
      if (x1 == null || x2 == null) {
        return;
      }
      const x = Math.min(x1, x2) - categoryHalfStep;
      const width = Math.max(2, Math.abs(x2 - x1) + (categoryHalfStep * 2));
      background.push(
        `<rect x="${x}" y="${topPad}" width="${width}" height="${plotHeight}" fill="${escapeXml(annotation.color)}" fill-opacity="${annotation.opacity ?? 0.12}" />`,
      );
      if (annotation.label) {
        background.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: x + 8,
          y: topPad + 12,
          color: annotation.color,
        }));
      }
      return;
    }

    if (annotation?.kind === "note") {
      const x = resolveCartesianCategoryXPosition(rows, xAxisKey, xPositions, annotation.x);
      const y = resolveY(annotation.y);
      if (x == null || y == null) {
        return;
      }
      foreground.push(`<circle cx="${x}" cy="${y}" r="4" fill="${escapeXml(annotation.color)}" />`);
      foreground.push(buildAnnotationTextSvg({
        label: annotation.label,
        x: x + 8,
        y: y - 8,
        color: annotation.color,
      }));
      return;
    }

    const dash = escapeStrokeDasharray(resolveChartAnnotationStrokeDasharray(annotation?.lineStyle));
    if (annotation?.kind === "verticalMarker" || (annotation?.kind === "referenceLine" && annotation?.axis === "x")) {
      const x = resolveCartesianCategoryXPosition(rows, xAxisKey, xPositions, annotation.value);
      if (x == null) {
        return;
      }
      foreground.push(`<line x1="${x}" y1="${topPad}" x2="${x}" y2="${topPad + plotHeight}" stroke="${escapeXml(annotation.color)}" stroke-width="2"${dash} />`);
      if (annotation.label) {
        foreground.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: x + 6,
          y: topPad + 12,
          color: annotation.color,
        }));
      }
      return;
    }

    if (annotation?.kind === "referenceLine" && annotation?.axis === "y") {
      const y = resolveY(annotation.value);
      if (y == null) {
        return;
      }
      foreground.push(`<line x1="${leftPad}" y1="${y}" x2="${leftPad + plotWidth}" y2="${y}" stroke="${escapeXml(annotation.color)}" stroke-width="2"${dash} />`);
      if (annotation.label) {
        foreground.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: leftPad + plotWidth - 6,
          y: y - 6,
          anchor: "end",
          color: annotation.color,
        }));
      }
    }
  });

  return {
    background: background.join("\n"),
    foreground: foreground.join("\n"),
  };
}

function renderHorizontalBarAnnotationsSvg({
  chartModel = {},
  rows = [],
  xAxisKey = "",
  leftPad = 0,
  plotWidth = 0,
  topPad = 0,
  plotHeight = 0,
  rowHeight = 0,
  groupGap = 0,
  bounds = null,
} = {}) {
  const annotations = normalizeChartAnnotations(chartModel);
  if (annotations.length === 0 || !bounds) {
    return {
      background: "",
      foreground: "",
    };
  }

  const valueRange = bounds.maxValue - bounds.minValue || 1;
  const resolveX = (value) => {
    const numeric = normalizeNumber(value);
    if (numeric == null) {
      return null;
    }
    return leftPad + (((numeric - bounds.minValue) / valueRange) * plotWidth);
  };
  const resolveCategoryCenterY = (value) => {
    const rowIndex = resolveCategoricalIndex(rows, xAxisKey, value);
    if (rowIndex < 0) {
      return null;
    }
    const groupTop = topPad + (rowIndex * (rowHeight + groupGap));
    return groupTop + (rowHeight / 2);
  };
  const categoryHalfStep = rowHeight / 2;
  const background = [];
  const foreground = [];

  annotations.forEach((annotation) => {
    if (annotation?.kind === "band") {
      if (annotation.axis === "y") {
        const y1 = resolveCategoryCenterY(annotation.from);
        const y2 = resolveCategoryCenterY(annotation.to);
        if (y1 == null || y2 == null) {
          return;
        }
        const y = Math.min(y1, y2) - categoryHalfStep;
        const height = Math.max(2, Math.abs(y2 - y1) + (categoryHalfStep * 2));
        background.push(
          `<rect x="${leftPad}" y="${y}" width="${plotWidth}" height="${height}" fill="${escapeXml(annotation.color)}" fill-opacity="${annotation.opacity ?? 0.12}" />`,
        );
        if (annotation.label) {
          background.push(buildAnnotationTextSvg({
            label: annotation.label,
            x: leftPad + 8,
            y: y + 12,
            color: annotation.color,
          }));
        }
        return;
      }
      const x1 = resolveX(annotation.from);
      const x2 = resolveX(annotation.to);
      if (x1 == null || x2 == null) {
        return;
      }
      const x = Math.min(x1, x2);
      const width = Math.max(2, Math.abs(x2 - x1));
      background.push(
        `<rect x="${x}" y="${topPad}" width="${width}" height="${plotHeight}" fill="${escapeXml(annotation.color)}" fill-opacity="${annotation.opacity ?? 0.12}" />`,
      );
      if (annotation.label) {
        background.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: x + 8,
          y: topPad + 12,
          color: annotation.color,
        }));
      }
      return;
    }

    if (annotation?.kind === "note") {
      const x = resolveX(annotation.x);
      const y = typeof annotation.y === "string"
        ? resolveCategoryCenterY(annotation.y)
        : null;
      if (x == null || y == null) {
        return;
      }
      foreground.push(`<circle cx="${x}" cy="${y}" r="4" fill="${escapeXml(annotation.color)}" />`);
      foreground.push(buildAnnotationTextSvg({
        label: annotation.label,
        x: x + 8,
        y: y - 8,
        color: annotation.color,
      }));
      return;
    }

    const dash = escapeStrokeDasharray(resolveChartAnnotationStrokeDasharray(annotation?.lineStyle));
    if (annotation?.kind === "verticalMarker" || (annotation?.kind === "referenceLine" && annotation?.axis === "x")) {
      const x = resolveX(annotation.value);
      if (x == null) {
        return;
      }
      foreground.push(`<line x1="${x}" y1="${topPad}" x2="${x}" y2="${topPad + plotHeight}" stroke="${escapeXml(annotation.color)}" stroke-width="2"${dash} />`);
      if (annotation.label) {
        foreground.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: x + 6,
          y: topPad + 12,
          color: annotation.color,
        }));
      }
      return;
    }

    if (annotation?.kind === "referenceLine" && annotation?.axis === "y") {
      const y = resolveCategoryCenterY(annotation.value);
      if (y == null) {
        return;
      }
      foreground.push(`<line x1="${leftPad}" y1="${y}" x2="${leftPad + plotWidth}" y2="${y}" stroke="${escapeXml(annotation.color)}" stroke-width="2"${dash} />`);
      if (annotation.label) {
        foreground.push(buildAnnotationTextSvg({
          label: annotation.label,
          x: leftPad + plotWidth - 6,
          y: y - 6,
          anchor: "end",
          color: annotation.color,
        }));
      }
    }
  });

  return {
    background: background.join("\n"),
    foreground: foreground.join("\n"),
  };
}

function buildLegendSvg(seriesDescriptors = [], width = 680, y = 0) {
  const availableWidth = Math.max(1, width - 24);
  const perRow = Math.max(1, Math.min(seriesDescriptors.length, Math.floor(availableWidth / 160)));
  const itemWidth = availableWidth / perRow;
  // Use the same conservative glyph bound as category legends. Every line
  // stays inside its column, including unbroken identifiers and wide glyphs.
  const maxCharacters = Math.max(1, Math.floor((itemWidth - 30) / 11));
  const entries = seriesDescriptors.map(series => ({series, lines: wrapReportPrintLabel(series.label, maxCharacters)}));
  const rowHeights = [];
  entries.forEach((entry, index) => {
    const row = Math.floor(index / perRow);
    rowHeights[row] = Math.max(rowHeights[row] || 18, entry.lines.length * 14 + 4);
  });
  let rowY = y;
  const rowOffsets = rowHeights.map(height => {
    const offset = rowY;
    rowY += height;
    return offset;
  });
  const items = entries.map(({series, lines}, index) => {
    const column = index % perRow;
    const row = Math.floor(index / perRow);
    const itemX = 12 + (column * itemWidth);
    const itemY = rowOffsets[row];
    return `
      <rect x="${itemX}" y="${itemY + 3}" width="12" height="12" rx="2" fill="${escapeXml(series.color)}" />
      ${lines.map((line, lineIndex) => `<text x="${itemX + 18}" y="${itemY + 14 + lineIndex * 14}" font-size="11" fill="#344054">${escapeXml(line)}</text>`).join("")}
    `;
  }).join("\n");
  return {
    svg: items,
    height: rowY - y + 4,
  };
}

// A legend that cannot share a printable page with its plot becomes bounded
// continuation content. Even one unusually long label can span several pages;
// repeat its swatch so every continuation retains the series/color mapping.
function buildLegendContinuationPages(seriesDescriptors, width, maxHeight) {
  const maxCharacters = Math.max(1, Math.floor((width - 42) / 11));
  const pages = [];
  let items = [];
  let y = 0;
  const flush = () => {
    if (!items.length) return;
    const height = Math.max(120, y + 4);
    pages.push({svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${items.join("")}</svg>`, height, diagnostics: [], startNewPage: true});
    items = [];
    y = 0;
  };
  for (const series of seriesDescriptors) {
    const lines = wrapReportPrintLabel(series.label, maxCharacters);
    while (lines.length) {
      const capacity = Math.floor((maxHeight - y - 8) / 14);
      if (capacity < 1) { flush(); continue; }
      const part = lines.splice(0, capacity);
      items.push(`<rect x="12" y="${y + 3}" width="12" height="12" rx="2" fill="${escapeXml(series.color)}" />`);
      items.push(...part.map((line, index) => `<text x="30" y="${y + 14 + index * 14}" font-size="11" fill="#344054">${escapeXml(line)}</text>`));
      y += part.length * 14 + 4;
      if (lines.length) flush();
    }
  }
  flush();
  return pages;
}

function buildPolylinePath(points = []) {
  if (points.length === 0) {
    return "";
  }
  return points.map((point, index) => (
    `${index === 0 ? "M" : "L"}${point.x},${point.y}`
  )).join(" ");
}

function buildMonotonePath(points = []) {
  if (points.length < 3) {
    return buildPolylinePath(points);
  }
  const slopes = points.slice(0, -1).map((point, index) => {
    const next = points[index + 1];
    const deltaX = next.x - point.x;
    return deltaX === 0 ? 0 : (next.y - point.y) / deltaX;
  });
  const tangents = points.map((point, index) => {
    if (index === 0) {
      return slopes[0];
    }
    if (index === points.length - 1) {
      return slopes[slopes.length - 1];
    }
    const previous = slopes[index - 1];
    const next = slopes[index];
    if (previous === 0 || next === 0 || Math.sign(previous) !== Math.sign(next)) {
      return 0;
    }
    return (2 * previous * next) / (previous + next);
  });
  return points.slice(0, -1).reduce((path, point, index) => {
    const next = points[index + 1];
    const deltaX = next.x - point.x;
    const controlOffset = deltaX / 3;
    return `${path} C${point.x + controlOffset},${point.y + (tangents[index] * controlOffset)}`
      + ` ${next.x - controlOffset},${next.y - (tangents[index + 1] * controlOffset)}`
      + ` ${next.x},${next.y}`;
  }, `M${points[0].x},${points[0].y}`);
}

function buildAreaPath(points = [], baselineY = 0, { smooth = false } = {}) {
  if (points.length === 0) {
    return "";
  }
  const line = smooth ? buildMonotonePath(points) : buildPolylinePath(points);
  const closing = [
    `L${points[points.length - 1].x},${baselineY}`,
    `L${points[0].x},${baselineY}`,
    "Z",
  ].join(" ");
  return `${line} ${closing}`;
}

function resolveArcSegmentCount(angle = 0) {
  const fraction = Math.max(0, Math.abs(angle) / (Math.PI * 2));
  return Math.max(6, Math.ceil(fraction * 48));
}

function buildArcPoints({
  cx = 0,
  cy = 0,
  radius = 0,
  startAngle = 0,
  endAngle = 0,
  segmentCount = 12,
} = {}) {
  if (radius <= 0 || segmentCount < 1) {
    return [];
  }
  return Array.from({ length: segmentCount + 1 }, (_, index) => {
    const t = index / segmentCount;
    const angle = startAngle + ((endAngle - startAngle) * t);
    return {
      x: cx + (radius * Math.cos(angle)),
      y: cy + (radius * Math.sin(angle)),
    };
  });
}

function buildClosedPath(points = []) {
  if (points.length === 0) {
    return "";
  }
  return points.map((point, index) => (
    `${index === 0 ? "M" : "L"}${point.x},${point.y}`
  )).join(" ") + " Z";
}

function renderCategoryChartSvg({
  chartModel = {},
  resolvedChart = {},
  width = 680,
} = {}) {
  const center=chartModel.type==="donut"?resolvedChart.center:null;
  if(chartModel.appearance==='document') {
    const values=(resolvedChart.rows||[]).map(row=>row.value).filter(value=>typeof value==='number'&&Number.isFinite(value));
    const negative=values.some(value=>value<0);
    const allZero=values.length>0&&values.every(value=>value===0);
    if(negative || (allZero&&!center)) {
      const message=negative?'Pie and donut charts require non-negative values. Use a bar chart to compare negative values.':'All values are zero for the selected period.';
      return {svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 48" width="${width}" height="48"><text x="0" y="20" font-size="12" fill="#344054">${negative?'Invalid negative category values.':'All category values are zero.'}</text></svg>`,height:48,labelDetails:[message],diagnostics:negative?[buildChartDiagnostic('invalidReportPrintCategoryValue',message)]:[]};
    }
  }
  const slices = resolveCategorySlices(resolvedChart);
  if (slices.length === 0&&!center) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block has no category rows to lower into ReportPrint."),
      ].filter(Boolean),
    };
  }
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (total <= 0&&!center) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block category values are empty for ReportPrint."),
      ].filter(Boolean),
    };
  }
  const palette = resolveChartPalette(chartModel);
  const chartType = normalizeString(chartModel?.type || resolvedChart?.type).toLowerCase();
  const size = Math.min(width, Math.max(180, Math.min(240, Math.floor(width * 0.42))));
  const belowLegend = width - size - 38 < 160;
  const cx = belowLegend ? width / 2 : size / 2;
  const cy = size / 2;
  const r = size * 0.36;
  const innerRadius = chartType === "donut" ? r * (center?0.7:0.56) : 0;
  let startAngle = -Math.PI / 2;
  const paths = slices.map((slice, index) => {
    const fraction = slice.value / total;
    const angle = fraction * 2 * Math.PI;
    const endAngle = startAngle + angle;
    const fill = printColor(resolveChartCategoryColor(chartModel, slice.name, palette[index % palette.length]));
    const outerPath = (() => {
      if (slices.length === 1) {
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${escapeXml(fill)}" />`;
      }
      const segmentCount = resolveArcSegmentCount(angle);
      const outerArcPoints = buildArcPoints({
        cx,
        cy,
        radius: r,
        startAngle,
        endAngle,
        segmentCount,
      });
      if (innerRadius > 0) {
        const innerArcPoints = buildArcPoints({
          cx,
          cy,
          radius: innerRadius,
          startAngle: endAngle,
          endAngle: startAngle,
          segmentCount,
        });
        return `<path d="${buildClosedPath([...outerArcPoints, ...innerArcPoints])}" fill="${escapeXml(fill)}" />`;
      }
      return `<path d="${buildClosedPath([{ x: cx, y: cy }, ...outerArcPoints])}" fill="${escapeXml(fill)}" />`;
    })();
    startAngle = endAngle;
    return outerPath;
  }).join("\n");
  const legendX = belowLegend ? 12 : size + 20;
  const legendY = belowLegend ? size + 12 : 18;
  // Conservative glyph-width budget keeps arbitrary producer labels inside the
  // available SVG column. Keep every line rather than clipping or eliding text.
  const labelCharacters = Math.max(1, Math.floor((width - legendX - 26) / 11));
  let legendBottom = legendY;
  const legend = chartModel.showLegend === false ? "" : slices.map((slice, index) => {
    const fill = printColor(resolveChartCategoryColor(chartModel, slice.name, palette[index % palette.length]));
    const pct = ((slice.value / total) * 100).toFixed(0);
    const suffix = chartModel.sliceLabel ? (slice.sliceLabel == null ? "" : ` — ${slice.sliceLabel}`) : ` — ${pct}%`;
    const lines = wrapReportPrintLabel(`${slice.name}${suffix}`, labelCharacters);
    const y = legendBottom;
    legendBottom += Math.max(20, lines.length * 14 + 6);
    return `<rect x="${legendX}" y="${y}" width="12" height="12" rx="2" fill="${escapeXml(fill)}" />` +
      lines.map((line, lineIndex) => `<text x="${legendX + 18}" y="${y + 11 + lineIndex * 14}" font-size="11" fill="#344054">${escapeXml(line)}</text>`).join("");
  }).join("\n");
  const centerGraphic=center?donutCenterSvg(center,cx,cy,innerRadius):null;
  const donutHole = innerRadius > 0
    ? `<circle cx="${cx}" cy="${cy}" r="${innerRadius}" fill="#ffffff" />`
    : "";
  const height = chartModel.showLegend === false ? size : Math.max(size, legendBottom + 6);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      ${total>0?paths:`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#d8e1e8"/>`}
      ${donutHole}
      ${centerGraphic?.svg||""}
      ${legend}
    </svg>`,
    height,
    ...(center?{labelDetails:[...(centerGraphic?.needsDetails?[donutCenterPrintDescription(center)]:[]),...(slices.length===0?["No slice data."]:[])]}:{}),
    diagnostics: [],
  };
}

function renderCartesianChartSvg({
  chartModel = {},
  resolvedChart = {},
  width = 680,
  omitLegend = false,
} = {}) {
  const rows = resolveCartesianRows(resolvedChart);
  const seriesDescriptors = resolveCartesianSeriesDescriptors(chartModel, resolvedChart)
    .filter((series) => rows.some((row) => normalizeNumber(row?.[series.key]) != null));
  if (rows.length === 0 || seriesDescriptors.length === 0) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block has no cartesian rows to lower into ReportPrint."),
      ].filter(Boolean),
    };
  }
  const unsupportedSeries = seriesDescriptors.filter((series) => !resolveChartSupportedSeriesType(series.type));
  if (unsupportedSeries.length > 0) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic(
          "unsupportedReportPrintChartType",
          `ReportPrint chart lowering does not yet support series types: ${unsupportedSeries.map((series) => series.type).join(", ")}.`,
        ),
      ],
    };
  }
  const leftSeries = seriesDescriptors.filter(series=>series.axis !== "right");
  const rightSeries = seriesDescriptors.filter(series=>series.axis === "right");
  const bounds = computeCartesianValueBounds(rows, leftSeries.length ? leftSeries : seriesDescriptors);
  const rightBounds = computeCartesianValueBounds(rows, rightSeries);
  if (!bounds) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block has no numeric series values to lower into ReportPrint."),
      ].filter(Boolean),
    };
  }

  const topPad = 16;
  const plotHeight = 180;
  const valueRange = bounds.maxValue - bounds.minValue || 1;
  const yTicks = Array.from({length: 4}, (_, index) => ({
    value: bounds.maxValue - index / 3 * valueRange,
    y: topPad + index / 3 * plotHeight,
  })).map(tick => ({...tick, label: formatAxisTick(tick.value, (leftSeries[0] || seriesDescriptors[0])?.format)}));
  const rightAxisTicks = rightBounds ? Array.from({length: 4}, (_, index) => ({
    value: rightBounds.maxValue - index / 3 * (rightBounds.maxValue - rightBounds.minValue),
    y: topPad + index / 3 * plotHeight,
  })).map(tick => ({...tick, label: formatAxisTick(tick.value, rightSeries[0]?.format)})) : [];
  const {leftPad, rightPad, tickGap, tickFontSize} = fitCartesianAxisTicks(
    width, yTicks.map(tick => tick.label), rightAxisTicks.map(tick => tick.label),
  );
  const xAxisLabel = normalizeString(
    chartModel?.xAxis?.label
    || chartModel?.xAxis?.sourceDataKey
    || chartModel?.xAxis?.dataKey
    || resolvedChart?.xAxisKey,
  );
  const bottomPad = xAxisLabel ? 50 : 34;
  // The caller owns the grid allocation; a minimum plot width must not
  // extend a narrow dashboard tile into its neighbor or beyond the page.
  const plotWidth = Math.max(1, width - leftPad - rightPad);
  const xAxisKey = normalizeString(resolvedChart?.xAxisKey);
  const baselineY = topPad + ((bounds.maxValue - 0) / valueRange) * plotHeight;
  const barSeries = seriesDescriptors.filter((series) => resolveChartSupportedSeriesType(series.type) === "bar");
  const categoryWidth = plotWidth / Math.max(rows.length, 1);
  const xPositions = rows.map((row, index) => {
    // Bars occupy category bands. Centering edge categories on the axis itself
    // places half of their bars over tick labels or beyond the plotting area.
    if (barSeries.length > 0) {
      return leftPad + ((index + 0.5) * categoryWidth);
    }
    if (rows.length === 1) {
      return leftPad + (plotWidth / 2);
    }
    return leftPad + (index * (plotWidth / (rows.length - 1)));
  });
  const labelStep = Math.max(1, Math.ceil(rows.length / 6));
  const legend = omitLegend || chartModel.showLegend === false ? {svg: "", height: 0} : buildLegendSvg(seriesDescriptors, width, plotHeight + bottomPad + 4);
  const height = topPad + plotHeight + bottomPad + legend.height + 12;
  const annotations = renderCartesianAnnotationsSvg({
    chartModel,
    rows,
    xAxisKey,
    xPositions,
    leftPad,
    plotWidth,
    topPad,
    plotHeight,
    bounds,
  });

  const gridLines = yTicks.map((tick) => `
    <line x1="${leftPad}" y1="${tick.y}" x2="${leftPad + plotWidth}" y2="${tick.y}" stroke="#eaecf0" stroke-width="1" />
    <text x="${leftPad - tickGap}" y="${tick.y + 4}" text-anchor="end" font-size="${tickFontSize}" fill="#667085">${escapeXml(tick.label)}</text>
  `).join("\n");

  const rightTicks = rightAxisTicks.map(tick=>{
    return `<text data-report-print-axis="right" x="${leftPad+plotWidth+tickGap}" y="${tick.y+4}" text-anchor="start" font-size="${tickFontSize}" fill="#667085">${escapeXml(tick.label)}</text>`;
  }).join("\n");

  const xTicks = rows.flatMap((row, index) => {
    if (index % labelStep !== 0 && index !== rows.length - 1) return [];
    const label = formatChartXAxisValue(
      readChartDataValue(row, xAxisKey),
      normalizeString(chartModel?.xAxis?.tickFormat),
      normalizeString(chartModel?.xAxis?.valueMode),
    );
    const lines = buildPrintLabelLines(label, chartModel?.xAxis?.categoryLabel, 14);
    const halfWidth = Math.max(0, ...lines.map(line => line.length * 2.8));
    return [{lines, halfWidth, x: Math.max(halfWidth, Math.min(width - halfWidth, xPositions[index]))}];
  });
  // Keep both endpoints, then fit intermediate ticks to the actual tile width.
  // A forced last tick can be much closer than the normal periodic spacing.
  const visibleXTicks = [];
  const lastXTick = xTicks.at(-1);
  const ticksApart = (left, right) => right.x - left.x >= left.halfWidth + right.halfWidth + 8;
  for (const tick of xTicks) {
    if (tick !== lastXTick && visibleXTicks.length && !ticksApart(tick, lastXTick)) continue;
    if (visibleXTicks.length && !ticksApart(visibleXTicks.at(-1), tick)) continue;
    visibleXTicks.push(tick);
  }
  const xAxisLabels = visibleXTicks.map(tick => renderPrintLabelLines(
    tick.lines, {x: tick.x, y: topPad + plotHeight + 18},
  )).join("\n");
  const xAxisTitle = xAxisLabel
    ? `<text x="${leftPad + (plotWidth / 2)}" y="${topPad + plotHeight + 36}" text-anchor="middle" font-size="11" font-weight="600" fill="#475467">${escapeXml(xAxisLabel)}</text>`
    : "";

  const groupWidth = Math.min(48, categoryWidth * 0.56);
  const barWidth = barSeries.length > 0 ? groupWidth / barSeries.length : 0;
  const drawnBarWidth = Math.max(0, barWidth - Math.min(1, barWidth * 0.12));

  const renderedSeries = seriesDescriptors.map((series) => {
    const supportedType = resolveChartSupportedSeriesType(series.type);
    const seriesBounds = series.axis === "right" && rightBounds ? rightBounds : bounds;
    const seriesRange = seriesBounds.maxValue-seriesBounds.minValue || 1;
    const seriesBaselineY=topPad+(seriesBounds.maxValue/seriesRange)*plotHeight;
    const pointSlots = rows.map((row, rowIndex) => {
      const value = normalizeNumber(row?.[series.key]);
      if (value == null) {
        return null;
      }
      const x = xPositions[rowIndex];
      const y = topPad + (((seriesBounds.maxValue - value) / seriesRange) * plotHeight);
      return { x, y, value, rowIndex };
    });
    const points=pointSlots.filter(Boolean);
    const segments=[];let segment=[];
    for(const point of pointSlots){if(point)segment.push(point);else if(segment.length){segments.push(segment);segment=[];}}
    if(segment.length)segments.push(segment);

    if (supportedType === "bar") {
      const barOffset = barSeries.findIndex((entry) => entry.key === series.key);
      const bars = points.map((point) => {
        const x = point.x - (groupWidth / 2) + (barOffset * barWidth);
        const y = Math.min(point.y, seriesBaselineY);
        const barHeight = Math.max(1, Math.abs(seriesBaselineY - point.y));
        const fillColor = resolveSeriesPointColor(series, point.value, series.color);
        const label = shouldRenderReportPrintSeriesDataLabels(series, supportedType, rows.length)
          ? `<text x="${x + (drawnBarWidth / 2)}" y="${y - 4}" text-anchor="middle" font-size="10" fill="#667085">${escapeXml(formatSeriesDataLabel(point.value, series.format))}</text>`
          : "";
        return `
          <path class="forge-chart-bar" d="${buildChartBarPath({x,y,width:drawnBarWidth,height:barHeight,value:point.value,orientation:"vertical"})}" fill="${escapeXml(fillColor)}" />
          ${label}
        `;
      }).join("\n");
      return bars;
    }

    const smoothPath = supportedType === "line" || supportedType === "area";
    const strokeDasharray = normalizeString(series?.strokeDasharray);
    const dashAttribute = escapeStrokeDasharray(strokeDasharray);
    const path = segments.map(segment => smoothPath ? buildMonotonePath(segment) : buildPolylinePath(segment)).join(" ");
    const markers = points.map((point) => `
      <circle cx="${point.x}" cy="${point.y}" r="2.5" fill="${escapeXml(resolveSeriesPointColor(series, point.value, series.color))}" />
    `).join("\n");
    const labels = shouldRenderReportPrintSeriesDataLabels(series, supportedType, rows.length)
      ? points.map((point) => `
      <text x="${point.x}" y="${point.y - 6}" text-anchor="middle" font-size="10" fill="#667085">${escapeXml(formatSeriesDataLabel(point.value, series.format))}</text>
    `).join("\n")
      : "";
    if (supportedType === "area") {
      return `
        <path d="${segments.map(segment=>buildAreaPath(segment,seriesBaselineY,{smooth:true})).join(" ")}" fill="${escapeXml(series.color)}" fill-opacity="0.18" stroke="none" />
        <path d="${path}" fill="none" stroke="${escapeXml(series.color)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${dashAttribute} />
        ${markers}
        ${labels}
      `;
    }
    return `
      <path d="${path}" fill="none" stroke="${escapeXml(series.color)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${dashAttribute} />
      ${markers}
      ${labels}
    `;
  }).join("\n");

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      ${gridLines}${rightTicks ? "\n      " + rightTicks : ""}
      ${annotations.background}
      <line x1="${leftPad}" y1="${baselineY}" x2="${leftPad + plotWidth}" y2="${baselineY}" stroke="#98a2b3" stroke-width="1" />
      <line x1="${leftPad}" y1="${topPad}" x2="${leftPad}" y2="${topPad + plotHeight}" stroke="#98a2b3" stroke-width="1" />
      ${renderedSeries}
      ${annotations.foreground}
      ${xAxisLabels}
      ${xAxisTitle}
      ${legend.svg}
    </svg>`,
    height,
    diagnostics: [],
  };
}

// Horizontal bar height depends on category/series counts and the legend,
// never on values or label text. Share those metrics with pagination so fitting
// a page does not construct and discard a full SVG for every rejected row count.
function horizontalBarChartMetrics(rowCount, seriesCount) {
  const topPad = 16;
  const bottomPad = 34;
  const groupGap = 8;
  const rowHeight = Math.max(24, seriesCount * 18);
  const plotHeight = Math.max(80, (rowCount * rowHeight) + (Math.max(0, rowCount - 1) * groupGap));
  return {topPad, bottomPad, groupGap, rowHeight, plotHeight, height:topPad + plotHeight + bottomPad + 12};
}

function renderHorizontalBarChartSvg({
  chartModel = {},
  resolvedChart = {},
  width = 680,
  valueBounds = null,
  categoryOffset = 0,
  omitLegend = false,
} = {}) {
  const rows = resolveCartesianRows(resolvedChart);
  const seriesDescriptors = resolveCartesianSeriesDescriptors(chartModel, resolvedChart);
  if (rows.length === 0 || seriesDescriptors.length === 0) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block has no cartesian rows to lower into ReportPrint."),
      ].filter(Boolean),
    };
  }
  const unsupportedSeries = seriesDescriptors.filter((series) => resolveChartSupportedSeriesType(series.type) !== "horizontal_bar");
  if (unsupportedSeries.length > 0) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic(
          "unsupportedReportPrintChartType",
          `ReportPrint chart lowering does not yet support series types: ${unsupportedSeries.map((series) => series.type).join(", ")}.`,
        ),
      ],
    };
  }
  const bounds = valueBounds || computeCartesianValueBounds(rows, seriesDescriptors);
  if (!bounds) {
    return {
      svg: "",
      height: 0,
      diagnostics: [
        buildChartDiagnostic("emptyReportPrintChart", "Chart block has no numeric series values to lower into ReportPrint."),
      ].filter(Boolean),
    };
  }

  const xAxisKey = normalizeString(resolvedChart?.xAxisKey);
  // Web tooltip clamps are unsuitable for paper. Wrap complete compact labels,
  // and use numbered keys with printable details when two lines cannot hold them.
  const labelDetails = [];
  const labelCharacters = Math.max(12, Math.floor((width * 0.38 - 28) / 6));
  const categoryLabelLines = rows.map((row, index) => {
    const label = compactReportPrintSequence(formatChartXAxisValue(
      readChartDataValue(row, xAxisKey),
      normalizeString(chartModel?.xAxis?.tickFormat),
      normalizeString(chartModel?.xAxis?.valueMode),
    ));
    const lines = wrapReportPrintLabel(label, labelCharacters);
    if (lines.length <= 2) return lines;
    const key = `Category ${categoryOffset + index + 1}`;
    labelDetails.push(`${key}: ${label}`);
    return [key];
  });
  const longestCategoryLine = categoryLabelLines.reduce((longest, lines) => Math.max(
    longest,
    ...lines.map((line) => line.length),
  ), 0);
  const categoryPad = Math.min(Math.floor(width * 0.38), Math.max(116, 20 + (longestCategoryLine * 6)));
  // Value labels need their own lanes outside the signed plot. In particular,
  // the minimum negative value must not print into the category-label gutter.
  // Reuse the numeric-axis fitter, including its narrow-allocation scaling,
  // so complete formatted values remain on the page and off the colored bars.
  const negativeLabels = [];
  const positiveLabels = [];
  const initialPlotWidth = Math.max(1, width - categoryPad - 66);
  const valueRange = bounds.maxValue - bounds.minValue || 1;
  let labelsOverflow = false;
  seriesDescriptors.forEach((series) => {
    if (!shouldRenderReportPrintSeriesDataLabels(series, "horizontal_bar", rows.length)) return;
    rows.forEach((row) => {
      const value = normalizeNumber(row?.[series.key]);
      if (value == null) return;
      const label = formatSeriesDataLabel(value, series.format);
      (value < 0 ? negativeLabels : positiveLabels).push(label);
      const valueX = categoryPad + ((value - bounds.minValue) / valueRange) * initialPlotWidth;
      const labelWidth = Array.from(label).length * 6;
      labelsOverflow ||= value < 0 ? valueX - 6 - labelWidth < categoryPad : valueX + 6 + labelWidth > width;
    });
  });
  const labelLayout = labelsOverflow
    ? fitCartesianAxisTicks(width - categoryPad,
      [...negativeLabels, formatAxisTick(bounds.minValue, seriesDescriptors[0]?.format)],
      [...positiveLabels, formatAxisTick(bounds.maxValue, seriesDescriptors[0]?.format)])
    : null;
  const leftPad = categoryPad + (labelLayout?.leftPad || 0);
  const rightPad = labelLayout?.rightPad ?? 66;
  const valueLabelSize = labelLayout?.tickFontSize ?? 10;
  const valueLabelGap = 6 * valueLabelSize / 10;
  const {topPad, bottomPad, groupGap, rowHeight, plotHeight, height:baseHeight} = horizontalBarChartMetrics(rows.length, seriesDescriptors.length);
  const plotWidth = Math.max(1, width - leftPad - rightPad);
  const baselineX = leftPad + (((0 - bounds.minValue) / valueRange) * plotWidth);
  const perSeriesHeight = Math.max(10, Math.floor((rowHeight - (Math.max(0, seriesDescriptors.length - 1) * 4)) / Math.max(seriesDescriptors.length, 1)));
  const legend = omitLegend || chartModel.showLegend === false ? {svg: "", height: 0} : buildLegendSvg(seriesDescriptors, width, topPad + plotHeight + bottomPad + 4);
  const height = baseHeight + legend.height;
  const annotations = renderHorizontalBarAnnotationsSvg({
    chartModel,
    rows,
    xAxisKey,
    leftPad,
    plotWidth,
    topPad,
    plotHeight,
    rowHeight,
    groupGap,
    bounds,
  });

  const makeTicks = (count) => Array.from({ length: count }, (_, index) => {
    const fraction = index / (count - 1);
    const value = bounds.minValue + (fraction * valueRange);
    const x = leftPad + (fraction * plotWidth);
    return {
      value,
      x,
      labelX: labelLayout && index === 0 ? x - valueLabelGap : labelLayout && index === count - 1 ? x + valueLabelGap : x,
      anchor: labelLayout && index === 0 ? "end" : labelLayout && index === count - 1 ? "start" : "middle",
      label: formatAxisTick(value, seriesDescriptors[0]?.format),
    };
  });
  // Half-width dashboard bars can leave less than 100px for the value axis.
  // Retain the exact bounds while reducing tick density to fit formatted labels.
  let xTicks = makeTicks(4);
  const ticksFit = (ticks) => ticks.every((tick, index) => {
    if (index === 0) return true;
    const previous = ticks[index - 1];
    if (!labelLayout) return tick.x - previous.x >= ((tick.label.length + previous.label.length) * 2.8) + 8;
    const glyphWidth = 6 * valueLabelSize / 10;
    const previousRight = previous.labelX + previous.label.length * glyphWidth * (previous.anchor === "end" ? 0 : previous.anchor === "middle" ? 0.5 : 1);
    const tickLeft = tick.labelX - tick.label.length * glyphWidth * (tick.anchor === "start" ? 0 : tick.anchor === "middle" ? 0.5 : 1);
    return tickLeft - previousRight >= 8 * valueLabelSize / 10;
  });
  for (const count of [3, 2]) {
    if (ticksFit(xTicks)) break;
    xTicks = makeTicks(count);
  }

  const gridLines = xTicks.map((tick) => `
    <line x1="${tick.x}" y1="${topPad}" x2="${tick.x}" y2="${topPad + plotHeight}" stroke="#eaecf0" stroke-width="1" />
    <text x="${tick.labelX}" y="${topPad + plotHeight + 18}" text-anchor="${tick.anchor}" font-size="${valueLabelSize}" fill="#667085">${escapeXml(tick.label)}</text>
  `).join("\n");

  const categoryLabels = rows.map((row, rowIndex) => {
    const groupTop = topPad + (rowIndex * (rowHeight + groupGap));
    return renderPrintLabelLines(categoryLabelLines[rowIndex], {
      x: categoryPad - 8,
      y: groupTop + (rowHeight / 2) + 4,
      anchor: "end",
      fill: "#344054",
    });
  }).join("\n");

  const renderedSeries = seriesDescriptors.map((series, seriesIndex) => (
    rows.map((row, rowIndex) => {
      const value = normalizeNumber(row?.[series.key]);
      if (value == null) {
        return "";
      }
      const groupTop = topPad + (rowIndex * (rowHeight + groupGap));
      const barY = groupTop + (seriesIndex * (perSeriesHeight + 4));
      const valueX = leftPad + (((value - bounds.minValue) / valueRange) * plotWidth);
      const x = Math.min(baselineX, valueX);
      const barWidth = Math.max(1, Math.abs(valueX - baselineX));
      const labelX = value >= 0 ? valueX + valueLabelGap : valueX - valueLabelGap;
      const labelAnchor = value >= 0 ? "start" : "end";
      const fillColor = printColor(resolveChartCategoryColor(chartModel, readChartDataValue(row, xAxisKey), resolveSeriesPointColor(series, value, series.color)));
      const valueLabel = shouldRenderReportPrintSeriesDataLabels(series, "horizontal_bar", rows.length)
        ? `<text x="${labelX}" y="${barY + perSeriesHeight - 2}" text-anchor="${labelAnchor}" font-size="${valueLabelSize}" fill="#667085">${escapeXml(formatSeriesDataLabel(value, series.format))}</text>`
        : "";
      return `
        <path class="forge-chart-bar" d="${buildChartBarPath({x,y:barY,width:barWidth,height:perSeriesHeight,value})}" fill="${escapeXml(fillColor)}" />
        ${valueLabel}
      `;
    }).join("\n")
  )).join("\n");

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      ${gridLines}
      ${annotations.background}
      <line x1="${baselineX}" y1="${topPad}" x2="${baselineX}" y2="${topPad + plotHeight}" stroke="#98a2b3" stroke-width="1" />
      ${categoryLabels}
      ${renderedSeries}
      ${annotations.foreground}
      ${legend.svg}
    </svg>`,
    height,
    diagnostics: [],
    labelDetails,
  };
}

// Screen charts limit the aggregated cohort before ordering horizontal bars.
// Do the same before pagination so native workbook ranges and print pages agree.
function resolvePrintDisplayRows(chartModel, resolvedChart, rowLimit) {
  const rows = applyChartRowLimit(resolvedChart?.rows, rowLimit);
  const type = normalizeString(chartModel?.type || resolvedChart?.type).toLowerCase();
  return ["horizontal_bar", "funnel_bar"].includes(type)
    ? orderHorizontalChartRows(rows, resolvedChart?.seriesKeys?.[0], chartModel?.preserveCategoryOrder === true)
    : rows;
}

export function buildReportPrintChartSvg({
  chartModel = {},
  resolvedChart = {},
  width = 680,
  rowLimit = 0,
} = {}) {
  if(isScenarioType(resolvedChart?.kind)) return scenarioPrintSvg(chartModel,resolvedChart,width);
  if(resolvedChart?.kind === "two-set-overlap") return twoSetOverlapSvg(buildTwoSetOverlap(chartModel.twoSetOverlap,resolvedChart.rows),width,{print:true,colors:resolveChartPalette(chartModel).map(printColor)});
  if(resolvedChart?.kind === "category-range") return categoryRangeSvg(buildCategoryRange(chartModel.categoryRange,resolvedChart.rows),width);
  if(resolvedChart?.kind === "heatmap") return heatmapSvg(buildHeatmap(chartModel.heatmap,resolvedChart.rows),width);
  // Resolved rows already contain complete category aggregations. Limit marks,
  // never source rows, so duplicate categories retain their complete values.
  resolvedChart = { ...resolvedChart, rows: resolvePrintDisplayRows(chartModel, resolvedChart, rowLimit) };
  const kind = normalizeString(resolvedChart?.kind);
  if (kind === "category") {
    return renderCategoryChartSvg({ chartModel, resolvedChart, width });
  }
  if (kind === "directSeries" || kind === "groupedSeries") {
    const normalizedChartType = normalizeString(chartModel?.type || resolvedChart?.type).toLowerCase();
    if (normalizedChartType === "horizontal_bar" || normalizedChartType === "funnel_bar") {
      return renderHorizontalBarChartSvg({ chartModel, resolvedChart, width });
    }
    return renderCartesianChartSvg({ chartModel, resolvedChart, width });
  }
  return {
    svg: "",
    height: 0,
    diagnostics: [
      buildChartDiagnostic(
        "unsupportedReportPrintChartPayload",
        `ReportPrint chart lowering does not support resolved chart kind ${kind || "unknown"}.`,
      ),
    ].filter(Boolean),
  };
}

export function buildReportPrintChartPages({ chartModel = {}, resolvedChart = {}, width = 680, maxHeight = 620, firstMaxHeight = maxHeight, rowLimit = 0 } = {}) {
  if(isScenarioType(resolvedChart?.kind)) return scenarioPrintPages(chartModel,resolvedChart,{width,maxHeight,firstMaxHeight});
  if(resolvedChart?.kind === "two-set-overlap") {
    const model=buildTwoSetOverlap(chartModel.twoSetOverlap,resolvedChart.rows);
    const render=rows=>twoSetOverlapSvg(buildTwoSetOverlap(chartModel.twoSetOverlap,rows),width,{print:true,colors:resolveChartPalette(chartModel).map(printColor)});
    const unavailable=()=>({svg:'',width,height:0,diagnostics:[{code:'twoSetOverlapPrintLayoutUnavailable',severity:'warning',message:'Two-set overlap and complete labels need a wider or taller print area. Shorten labels or use a larger page.'}]});
    if(width<240)return [unavailable()];
    if(model.config.mode!=='region-list'||model.empty){const graphic=render(resolvedChart.rows);return graphic.height>maxHeight?[unavailable()]:[{...graphic,startNewPage:graphic.height>firstMaxHeight}];}
    const pages=[];let offset=0;
    while(offset<resolvedChart.rows.length){
      const available=pages.length?maxHeight:firstMaxHeight;
      let count=0,graphic;
      while(offset+count<resolvedChart.rows.length){const candidate=render(resolvedChart.rows.slice(offset,offset+count+1));if(candidate.height>available)break;graphic=candidate;count++;}
      let startNewPage=pages.length>0;
      if(!count){
        startNewPage=true;
        while(offset+count<resolvedChart.rows.length){const candidate=render(resolvedChart.rows.slice(offset,offset+count+1));if(candidate.height>maxHeight)break;graphic=candidate;count++;}
      }
      if(!count)return [...pages,unavailable()];
      pages.push({...graphic,startNewPage,sourceRowOffset:offset,sourceRowCount:count});offset+=count;
    }
    return pages;
  }
  if(resolvedChart?.kind === "category-range") return categoryRangePrintPages(buildCategoryRange(chartModel.categoryRange,resolvedChart.rows),{width,maxHeight,firstMaxHeight});
  if(resolvedChart?.kind === "heatmap") return heatmapPrintPages(buildHeatmap(chartModel.heatmap,resolvedChart.rows),{width,maxHeight,firstMaxHeight});
  resolvedChart = { ...resolvedChart, rows: resolvePrintDisplayRows(chartModel, resolvedChart, rowLimit) };
  const type = normalizeString(chartModel?.type || resolvedChart?.type).toLowerCase();
  if (!["horizontal_bar", "funnel_bar"].includes(type) || !["directSeries", "groupedSeries"].includes(resolvedChart?.kind)) {
    const result = buildReportPrintChartSvg({ chartModel, resolvedChart, width });
    if (chartModel.showLegend !== false && result.svg && result.height > maxHeight && ["directSeries", "groupedSeries"].includes(resolvedChart?.kind)) {
      const plot = renderCartesianChartSvg({chartModel, resolvedChart, width, omitLegend: true});
      if (plot.height <= maxHeight && maxHeight >= 120) {
        const descriptors = resolveCartesianSeriesDescriptors(chartModel, resolvedChart)
          .filter(series => resolvedChart.rows.some(row => normalizeNumber(row?.[series.key]) != null));
        return [{...plot, sourceRowOffset: 0, sourceRowCount: resolvedChart.rows.length}, ...buildLegendContinuationPages(descriptors, width, maxHeight)];
      }
    }
    return [{...result, sourceRowOffset: 0, sourceRowCount: resolvedChart.rows.length}];
  }
  const rows = resolveCartesianRows(resolvedChart);
  if (!rows.length) return [buildReportPrintChartSvg({ chartModel, resolvedChart, width })];
  const descriptors = resolveCartesianSeriesDescriptors(chartModel, resolvedChart);
  const valueBounds = computeCartesianValueBounds(rows, descriptors);
  const hasLayout = valueBounds && descriptors.length > 0
    && descriptors.every((series) => resolveChartSupportedSeriesType(series.type) === "horizontal_bar");
  const fullLegendHeight = hasLayout && chartModel.showLegend !== false ? buildLegendSvg(descriptors, width, 0).height : 0;
  const minimumPlotHeight = horizontalBarChartMetrics(1, descriptors.length).height;
  const omitLegend = hasLayout && maxHeight >= 120 && minimumPlotHeight <= maxHeight && minimumPlotHeight + fullLegendHeight > maxHeight;
  const legendHeight = omitLegend ? 0 : fullLegendHeight;
  // A chart that fits on one complete page should not leave an orphaned
  // continuation merely because preceding content reduced the first allocation.
  // Oversized charts retain the existing complete, shared-axis pagination.
  if (hasLayout) {
    const completeHeight = horizontalBarChartMetrics(rows.length, descriptors.length).height + fullLegendHeight;
    if (completeHeight <= maxHeight && completeHeight > firstMaxHeight) {
      return [{...renderHorizontalBarChartSvg({chartModel, resolvedChart, width, valueBounds}),
        sourceRowOffset: 0, sourceRowCount: rows.length, sourceValueBounds: valueBounds, startNewPage: true}];
    }
  }
  const pages = [];
  let offset = 0;
  while (offset < rows.length) {
    const availableHeight = offset === 0 ? firstMaxHeight : maxHeight;
    let count = 1;
    let upper = rows.length - offset;
    // Height is monotonic. Find the same largest fitting prefix as the former
    // decrement scan, retaining its one-row fallback when no row can fit.
    while (count < upper) {
      const middle = Math.ceil((count + upper) / 2);
      const height = hasLayout ? horizontalBarChartMetrics(middle, descriptors.length).height + legendHeight : 0;
      if (height <= availableHeight) count = middle;
      else upper = middle - 1;
    }
    pages.push({...renderHorizontalBarChartSvg({ chartModel, resolvedChart: { ...resolvedChart, rows: rows.slice(offset, offset + count) }, width, valueBounds, categoryOffset: offset, omitLegend }), sourceRowOffset:offset, sourceRowCount:count, sourceValueBounds:valueBounds});
    offset += count;
  }
  return omitLegend ? [...pages, ...buildLegendContinuationPages(descriptors, width, maxHeight)] : pages;
}
