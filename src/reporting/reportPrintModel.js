import {parseReportMarkdownInline} from './reportMarkdownInline.js';
import {protectReportMarkdownEscapes} from './reportMarkdownEscapes.js';
import {chartTooltipPrintLines} from '../components/chartTooltip.js';
import {compositeChildWeights, compositeBare,compositeWeightedTemplate} from './reportCompositeLayout.js';
import {reportExternalLinks} from './reportExternalLinks.js';
import {qualifiedTableColumnLabel} from './reportTableAnalytics.js';
import {resolveChartBarRadius} from '../components/chartData.js';
import {buildRuntimeSections} from './reportSections.js';
import {buildKpiSparklineSvg} from './reportKpiSparklineModel.js';
import { resolveReportDatasetRefResolution } from "./reportDatasetRefModel.js";
import { compactReportPrintSequence } from "./reportPrintLabels.js";
import { normalizeReportSpecScopeParams } from "./reportSpecModel.js";
import { isReportRuntimeBlockVisible, resolveReportRuntimeFilterValues, resolveReportRuntimeBlockRows } from "./reportBlockRuntimeModel.js";
import { buildReportSpecHash, buildReportFillHash } from "./reportFillModel.js";
import { buildReportPrintChartPages } from "./reportPrintChartSvg.js";
import { buildReportPrintGeoSvg } from "./reportPrintGeoSvg.js";
import { formatExportValue } from "./reportExportValueFormatter.js";
import { normalizePresentationText } from "../utils/presentationText.js";
import { getIconPaths } from "@blueprintjs/icons";
import {
  REPORT_LAYOUT_GRID_COLUMNS,
  resolveReportLayoutSpan,
} from "./reportLayoutModel.js";

function normalizeString(value = "") {
  return String(value || "").trim();
}

function cloneValue(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function buildReportPrintMappedIconSvg(iconName = "", color = "#425a70") {
  const paths = getIconPaths(normalizeString(iconName), 16);
  if (!Array.isArray(paths) || paths.length === 0) {
    return "";
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${paths.map((path) => `<path d="${path}" fill="${color}"/>`).join("")}</svg>`;
}

function resolveReportPrintTheme(reportSpec = {}) {
  const source = reportSpec?.theme && typeof reportSpec.theme === "object" && !Array.isArray(reportSpec.theme)
    ? reportSpec.theme
    : {};
  const accentTone = normalizeString(source?.accentTone).toLowerCase();
  const badgePalette = normalizeString(source?.badgePalette).toLowerCase();
  return {
    accentTone: ["blue", "green", "amber", "rose", "slate"].includes(accentTone) ? accentTone : "blue",
    badgePalette: ["soft", "bold"].includes(badgePalette) ? badgePalette : "soft",
  };
}

function resolveReportPrintAccentPalette(accentTone = "blue") {
  switch (normalizeString(accentTone).toLowerCase()) {
    case "green":
      return { backgroundColor: "#eef8f0", borderColor: "#16a34a", textColor: "#0f6b3a" };
    case "amber":
      return { backgroundColor: "#fff7e1", borderColor: "#d9822b", textColor: "#8a5d00" };
    case "rose":
      return { backgroundColor: "#fff1f0", borderColor: "#d64545", textColor: "#a82a2a" };
    case "slate":
      return { backgroundColor: "#f5f7fa", borderColor: "#5f6b7c", textColor: "#486581" };
    case "blue":
    default:
      return { backgroundColor: "#eef4ff", borderColor: "#2f6de1", textColor: "#2457b8" };
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizeNonNegativeNumber(value, {
  minimum = 0,
  allowZero = true,
} = {}) {
  const normalized = Number(value);
  if (!Number.isFinite(normalized) || normalized < minimum) {
    return null;
  }
  if (!allowZero && normalized === 0) {
    return null;
  }
  return normalized;
}

function normalizePositiveInteger(value) {
  const normalized = Math.trunc(Number(value));
  return Number.isInteger(normalized) && normalized > 0 ? normalized : null;
}

function normalizeEnumValue(value = "", allowed = [], fallback = "") {
  const normalized = normalizeString(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function normalizeReportPrintBox(box = null) {
  if (!isPlainObject(box)) {
    return null;
  }
  const x = normalizeNonNegativeNumber(box.x);
  const y = normalizeNonNegativeNumber(box.y);
  const width = normalizeNonNegativeNumber(box.width);
  const height = normalizeNonNegativeNumber(box.height);
  if (x == null || y == null || width == null || height == null) {
    return null;
  }
  return { x, y, width, height };
}

export const DEFAULT_REPORT_PRINT_PAGE_GEOMETRY = Object.freeze({
  width: 612,
  height: 792,
  marginTop: 36,
  marginRight: 36,
  marginBottom: 36,
  marginLeft: 36,
  headerHeight: 36,
  footerHeight: 24,
});

export function buildReportPrintPageGeometry(value = DEFAULT_REPORT_PRINT_PAGE_GEOMETRY) {
  const source = isPlainObject(value) ? value : DEFAULT_REPORT_PRINT_PAGE_GEOMETRY;
  const width = normalizeNonNegativeNumber(source.width, { minimum: 1, allowZero: false });
  const height = normalizeNonNegativeNumber(source.height, { minimum: 1, allowZero: false });
  const marginTop = normalizeNonNegativeNumber(source.marginTop);
  const marginRight = normalizeNonNegativeNumber(source.marginRight);
  const marginBottom = normalizeNonNegativeNumber(source.marginBottom);
  const marginLeft = normalizeNonNegativeNumber(source.marginLeft);
  const headerHeight = normalizeNonNegativeNumber(source.headerHeight);
  const footerHeight = normalizeNonNegativeNumber(source.footerHeight);
  if (
    width == null
    || height == null
    || marginTop == null
    || marginRight == null
    || marginBottom == null
    || marginLeft == null
    || headerHeight == null
    || footerHeight == null
  ) {
    return null;
  }
  return {
    width,
    height,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    headerHeight,
    footerHeight,
  };
}

function buildReportPrintElementBase(element = {}, expectedKind = "") {
  if (!isPlainObject(element)) {
    return null;
  }
  const id = normalizeString(element.id);
  const box = normalizeReportPrintBox(element.box);
  if (!id || !box || normalizeString(element.kind) !== expectedKind) {
    return null;
  }
  const next = {
    id,
    kind: expectedKind,
    box,
  };
  const zIndex = normalizePositiveInteger(element.zIndex);
  if (zIndex != null) {
    next.zIndex = zIndex;
  }
  return next;
}

function normalizeReportPrintText(value = "") {
  return String(value || "")
    .replace(/\s*\u00e2\u2020\u2019\s*/g, " -> ")
    .replace(/\s*\u2192\s*/g, " -> ")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, "\"")
    .replace(/\u2026/g, "...");
}

export function buildReportPrintTextElement(element = {}) {
  const next = buildReportPrintElementBase({
    ...element,
    kind: "text",
  }, "text");
  const text = normalizeReportPrintText(element?.text);
  if (!next || !text) {
    return null;
  }
  const result = {
    ...next,
    text,
  };
  if(Object.hasOwn(element,'textRuns')){
    if(!Array.isArray(element.textRuns)||!element.textRuns.length||element.textRuns.some(run=>!run||typeof run!=='object'||Array.isArray(run)||typeof run.text!=='string'||!run.text||run.text.includes('\r')||Object.keys(run).some(key=>!['text','fontWeight'].includes(key))||run.fontWeight!==undefined&&typeof run.fontWeight!=='string'))throw new Error('Invalid print text runs.');
    if(element.textRuns.map(run=>run.text).join('')!==String(element.text))throw new Error('Print text runs must concatenate to text.');
    result.textRuns=element.textRuns.map(run=>({text:normalizeReportPrintText(run.text),...(run.fontWeight?{fontWeight:run.fontWeight}:{})}));
    if(result.textRuns.map(run=>run.text).join('')!==text)throw new Error('Print text normalization crosses run boundaries.');
  }
  const fontFamily = normalizeString(element?.fontFamily);
  const fontWeight = normalizeString(element?.fontWeight);
  const color = normalizeString(element?.color);
  const align = normalizeEnumValue(element?.align, ["left", "center", "right"]);
  const verticalAlign = normalizeEnumValue(element?.verticalAlign, ["top", "middle", "bottom"]);
  const fontSize = normalizeNonNegativeNumber(element?.fontSize, { minimum: 1, allowZero: false });
  if (fontFamily) {
    result.fontFamily = fontFamily;
  }
  if (fontSize != null) {
    result.fontSize = fontSize;
  }
  if (fontWeight) {
    result.fontWeight = fontWeight;
  }
  if (color) {
    result.color = color;
  }
  if (align) {
    result.align = align;
  }
  if (verticalAlign) {
    result.verticalAlign = verticalAlign;
  }
  if (element?.wrap === true) {
    result.wrap = true;
  }
  return result;
}

export function buildReportPrintLineElement(element = {}) {
  const next = buildReportPrintElementBase({
    ...element,
    kind: "line",
  }, "line");
  const strokeColor = normalizeString(element?.strokeColor);
  const strokeWidth = normalizeNonNegativeNumber(element?.strokeWidth);
  if (!next || !strokeColor || strokeWidth == null) {
    return null;
  }
  const strokeStyle = normalizeEnumValue(element?.strokeStyle, ["solid", "dashed", "dotted"]);
  return {
    ...next,
    strokeColor,
    strokeWidth,
    ...(strokeStyle ? { strokeStyle } : {}),
  };
}

export function buildReportPrintRectElement(element = {}) {
  const next = buildReportPrintElementBase({
    ...element,
    kind: "rect",
  }, "rect");
  if (!next) {
    return null;
  }
  const fillColor = normalizeString(element?.fillColor);
  const strokeColor = normalizeString(element?.strokeColor);
  const strokeWidth = normalizeNonNegativeNumber(element?.strokeWidth);
  const radius = normalizeNonNegativeNumber(element?.radius);
  return {
    ...next,
    ...(fillColor ? { fillColor } : {}),
    ...(strokeColor ? { strokeColor } : {}),
    ...(strokeWidth != null ? { strokeWidth } : {}),
    ...(radius != null ? { radius } : {}),
  };
}

export function buildReportPrintImageElement(element = {}) {
  const next = buildReportPrintElementBase({
    ...element,
    kind: "image",
  }, "image");
  const mimeType = normalizeString(element?.image?.mimeType);
  const payload = normalizeString(element?.image?.payload);
  if (!next || !mimeType || !payload) {
    return null;
  }
  return {
    ...next,
    image: {
      mimeType,
      payload,
    },
  };
}

export function buildReportPrintSvgElement(element = {}) {
  const next = buildReportPrintElementBase({
    ...element,
    kind: "svg",
  }, "svg");
  const svg = String(element?.svg || "");
  if (!next || !svg) {
    return null;
  }
  const source = element.chartSource;
  let chartSource;
  if (source != null) {
    if (!isPlainObject(source) || !normalizeString(source.blockId)
      || !Number.isInteger(source.rowOffset) || source.rowOffset < 0
      || !Number.isInteger(source.rowCount) || source.rowCount < 1
      || (source.minValue != null && !Number.isFinite(source.minValue))
      || (source.maxValue != null && !Number.isFinite(source.maxValue))
      || (source.minValue != null && source.maxValue != null && source.minValue >= source.maxValue)) return null;
    chartSource = {blockId: normalizeString(source.blockId), rowOffset: source.rowOffset, rowCount: source.rowCount,
      ...(source.minValue != null ? {minValue: source.minValue} : {}), ...(source.maxValue != null ? {maxValue: source.maxValue} : {})};
  }
  return {
    ...next,
    svg,
    ...(chartSource ? {chartSource} : {}),
  };
}

function buildReportPrintTableCellElementBase(element = {}, expectedKind = "") {
  const next = buildReportPrintElementBase({
    ...element,
    kind: expectedKind,
  }, expectedKind);
  const rowKey = normalizeString(element?.rowKey);
  const columnKey = normalizeString(element?.columnKey);
  if (!next || !rowKey || !columnKey) {
    return null;
  }
  return {
    ...next,
    rowKey,
    columnKey,
  };
}

export function buildReportPrintTableCellTextElement(element = {}) {
  const next = buildReportPrintTableCellElementBase(element, "tableCellText");
  const text = String(element?.text || "");
  if (!next || !text) {
    return null;
  }
  const format = normalizeString(element?.format);
  const align = normalizeEnumValue(element?.align, ["left", "center", "right"]);
  const fontSize = normalizeNonNegativeNumber(element?.fontSize, { minimum: 1, allowZero: false });
  const color = normalizeString(element?.color);
  return {
    ...next,
    text,
    ...(format ? { format } : {}),
    ...(align ? { align } : {}),
    ...(fontSize != null ? { fontSize } : {}),
    ...(color ? { color } : {}),
    ...(element?.wrap === true ? { wrap: true } : {}),
  };
}

export function buildReportPrintTableCellDataBarElement(element = {}) {
  const next = buildReportPrintTableCellElementBase(element, "tableCellDataBar");
  const value = normalizeNonNegativeNumber(element?.value, { minimum: Number.NEGATIVE_INFINITY });
  const min = normalizeNonNegativeNumber(element?.min, { minimum: Number.NEGATIVE_INFINITY });
  const max = normalizeNonNegativeNumber(element?.max, { minimum: Number.NEGATIVE_INFINITY });
  const fillColor = normalizeString(element?.fillColor);
  const backgroundColor = normalizeString(element?.backgroundColor);
  if (!next || value == null || min == null || max == null || !fillColor) {
    return null;
  }
  return {
    ...next,
    value,
    min,
    max,
    fillColor,
    ...(backgroundColor ? { backgroundColor } : {}),
  };
}

export function buildReportPrintTableCellToneElement(element = {}) {
  const next = buildReportPrintTableCellElementBase(element, "tableCellTone");
  const tone = normalizeString(element?.tone);
  const label = normalizeString(element?.label);
  const backgroundColor = normalizeString(element?.backgroundColor);
  const borderColor = normalizeString(element?.borderColor);
  const textColor = normalizeString(element?.textColor);
  if (!next || !tone || !label || !backgroundColor) {
    return null;
  }
  return {
    ...next,
    tone,
    label,
    backgroundColor,
    ...(borderColor ? { borderColor } : {}),
    ...(textColor ? { textColor } : {}),
  };
}

export function buildReportPrintTableCellBadgeElement(element = {}) {
  const next = buildReportPrintTableCellElementBase(element, "tableCellBadge");
  const label = normalizeString(element?.label);
  const tone = normalizeString(element?.tone);
  const backgroundColor = normalizeString(element?.backgroundColor);
  const borderColor = normalizeString(element?.borderColor);
  const textColor = normalizeString(element?.textColor);
  if (!next || !label) {
    return null;
  }
  return {
    ...next,
    label,
    ...(tone ? { tone } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
    ...(borderColor ? { borderColor } : {}),
    ...(textColor ? { textColor } : {}),
  };
}

export function buildReportPrintElement(element = {}) {
  const kind = normalizeString(element?.kind);
  switch (kind) {
    case "text":
      return buildReportPrintTextElement(element);
    case "line":
      return buildReportPrintLineElement(element);
    case "rect":
      return buildReportPrintRectElement(element);
    case "image":
      return buildReportPrintImageElement(element);
    case "svg":
      return buildReportPrintSvgElement(element);
    case "tableCellText":
      return buildReportPrintTableCellTextElement(element);
    case "tableCellDataBar":
      return buildReportPrintTableCellDataBarElement(element);
    case "tableCellTone":
      return buildReportPrintTableCellToneElement(element);
    case "tableCellBadge":
      return buildReportPrintTableCellBadgeElement(element);
    default:
      return null;
  }
}

function normalizeReportPrintElementList(elements = []) {
  if (!Array.isArray(elements)) {
    return null;
  }
  const normalized = elements.map((element) => buildReportPrintElement(element));
  return normalized.every(Boolean) ? normalized : null;
}

export function buildReportPrintPage(page = {}) {
  if (!isPlainObject(page)) {
    return null;
  }
  const number = normalizePositiveInteger(page.number);
  const elements = normalizeReportPrintElementList(page.elements || []);
  const headerElements = normalizeReportPrintElementList(page.headerElements || []);
  const footerElements = normalizeReportPrintElementList(page.footerElements || []);
  if (number == null || !elements || !headerElements || !footerElements) {
    return null;
  }
  return {
    number,
    elements,
    headerElements,
    footerElements,
  };
}

export function buildReportPrintBookmark(bookmark = {}) {
  if (!isPlainObject(bookmark)) {
    return null;
  }
  const id = normalizeString(bookmark.id);
  const title = normalizeString(bookmark.title);
  const pageNumber = normalizePositiveInteger(bookmark.pageNumber);
  if (!id || !title || pageNumber == null) {
    return null;
  }
  const next = {
    id,
    title,
    pageNumber,
  };
  const level = normalizePositiveInteger(bookmark.level);
  const elementId = normalizeString(bookmark.elementId);
  const y = normalizeNonNegativeNumber(bookmark.y);
  if (level != null) {
    next.level = level;
  }
  if (elementId) {
    next.elementId = elementId;
  }
  if (y != null) {
    next.y = y;
  }
  return next;
}

export function buildReportPrintDiagnostic(diagnostic = {}) {
  if (!isPlainObject(diagnostic)) {
    return null;
  }
  const code = normalizeString(diagnostic.code);
  const severity = normalizeString(diagnostic.severity);
  const message = normalizeString(diagnostic.message);
  if (!code || !severity || !message) {
    return null;
  }
  const next = {
    code,
    severity,
    message,
  };
  const pageNumber = normalizePositiveInteger(diagnostic.pageNumber);
  const elementId = normalizeString(diagnostic.elementId);
  if (pageNumber != null) {
    next.pageNumber = pageNumber;
  }
  if (elementId) {
    next.elementId = elementId;
  }
  return next;
}

function normalizeSource(source = null) {
  if (!isPlainObject(source)) {
    return null;
  }
  const kind = normalizeString(source.kind);
  const containerId = normalizeString(source.containerId);
  const stateKey = normalizeString(source.stateKey);
  const dataSourceRef = normalizeString(source.dataSourceRef);
  if (!kind || !containerId || !stateKey || !dataSourceRef) {
    return null;
  }
  return {
    kind,
    containerId,
    stateKey,
    dataSourceRef,
  };
}

function stableSerialize(value) {
  return JSON.stringify(value == null ? null : value);
}

export const REPORT_PRINT_THEME = Object.freeze({
  pagePaddingTop: 12,
  pagePaddingBottom: 8,
  blockGap: 16,
  columnGap: 24,
  titleFontSize: 14,
  titleLineHeight: 20,
  bodyFontSize: 12,
  bodyLineHeight: 16,
  kpiValueFontSize: 20,
  kpiValueLineHeight: 24,
  warningFontSize: 11,
  warningLineHeight: 14,
  tableHeaderHeight: 24,
  tableRowHeight: 24,
  tableCellPaddingX: 6,
  tableCellPaddingY: 4,
  titleColor: "#101828",
  bodyColor: "#344054",
  mutedColor: "#667085",
  warningColor: "#b54708",
  dangerColor: "#b42318",
  headerRuleColor: "#d0d5dd",
  tableHeaderBackground: "#f8fafc",
  tableBorderColor: "#d0d5dd",
  dataBarBackground: "#dbeafe",
  dataBarForeground: "#2563eb",
  cardBackground: "#ffffff",
  cardBorderColor: "#d8e2ec",
  cardRadius: 7,
  cardPadding: 10,
});

function buildReportPrintVisibleBlockIds(reportSpec, reportFill) {
  const filters = resolveReportRuntimeFilterValues(normalizeReportSpecScopeParams(reportSpec));
  // Materialized filter-bar values override the stored spec, including false/0.
  for (const block of reportFill.blocks || []) {
    for (const param of block?.content?.params || []) filters[param.id] = cloneValue(param.value);
  }
  const datasets = new Map((reportFill.datasets || []).map((dataset) => [dataset.id, dataset]));
  return new Set((reportFill.blocks || []).filter((block) => {
    const { datasetRef } = resolveReportDatasetRefResolution({ preferredDatasetRef: block.datasetRef, availableDatasetRefs: [...datasets.keys()], fallbackDatasetRef: "primary" });
    const dataset = datasets.get(datasetRef);
    const rows = resolveReportRuntimeBlockRows(block, dataset?.rows || [], { filters });
    return isReportRuntimeBlockVisible(block, { filters, metrics: rows[0] || {} });
  }).map((block) => block.id));
}

function buildOrderedReportFillBlocks(reportSpec = {}, reportFill = {}, visibleBlockIds = new Set((reportFill.blocks || []).map((block) => block.id))) {
  const blocksById = new Map(
    (Array.isArray(reportFill?.blocks) ? reportFill.blocks : [])
      .map((block) => [normalizeString(block?.id), block])
      .filter(([id, block]) => !!id && !!block),
  );
  const compositeChildBlockIds = new Set(
    (Array.isArray(reportFill?.blocks) ? reportFill.blocks : [])
      .filter((block) => normalizeString(block?.kind) === "compositeBlock")
      .flatMap((block) => (
        Array.isArray(block?.content?.childBlockIds)
          ? block.content.childBlockIds
          : (Array.isArray(block?.childBlockIds) ? block.childBlockIds : [])
      ))
      .map((blockId) => normalizeString(blockId))
      .filter(Boolean),
  );
  const ordered = [];
  const seen = new Set();
  (Array.isArray(reportSpec?.layoutIntent?.blockOrder) ? reportSpec.layoutIntent.blockOrder : [])
    .map((blockId) => normalizeString(blockId))
    .filter(Boolean)
    .forEach((blockId) => {
      const block = blocksById.get(blockId);
      if (!block || seen.has(blockId) || compositeChildBlockIds.has(blockId)) {
        return;
      }
      seen.add(blockId);
      if (visibleBlockIds.has(blockId)) ordered.push(block);
    });
  (Array.isArray(reportFill?.blocks) ? reportFill.blocks : []).forEach((block) => {
    const blockId = normalizeString(block?.id);
    if (blockId && (seen.has(blockId) || compositeChildBlockIds.has(blockId))) {
      return;
    }
    if (blockId) {
      seen.add(blockId);
    }
    if (visibleBlockIds.has(blockId)) ordered.push(block);
  });
  const strictTabGroup = (Array.isArray(reportFill?.blocks) ? reportFill.blocks : [])
    .find((block) => (
      normalizeString(block?.kind) === "tabGroupBlock"
      && (block?.content?.includeUnlistedSections ?? block?.includeUnlistedSections) === false
    )) || null;
  if (!strictTabGroup) {
    return ordered;
  }
  const sections=buildRuntimeSections(ordered);
  return [
    ...ordered.filter(block=>normalizeString(block?.kind)==='tabGroupBlock'),
    ...sections.flatMap(section=>section.block?[section.block,...section.items]:section.items),
  ];
}

function buildLayoutSpanByBlockId(reportSpec = {}) {
  return new Map(
    (Array.isArray(reportSpec?.layoutIntent?.items) ? reportSpec.layoutIntent.items : [])
      .map((item) => [normalizeString(item?.blockId), resolveReportLayoutSpan(item)])
      .filter(([blockId]) => !!blockId),
  );
}

// Preserve emphasis while reusing the canonical line-break budget. Runs share
// one line box; PDF positions them with real font advances, never guessed x boxes.
export function wrapReportPrintTextRuns(runs,width,fontSize=REPORT_PRINT_THEME.bodyFontSize){
  const characters=[];
  for(const run of runs)for(const character of run.text.split('')){
    if(/\s/.test(character)){if(characters.length&&characters[characters.length-1].text!==' ')characters.push({text:' ',fontWeight:run.fontWeight||'normal'});}
    else characters.push({text:character,fontWeight:run.fontWeight||'normal'});
  }
  while(characters[characters.length-1]?.text===' ')characters.pop();
  const plain=characters.map(entry=>entry.text).join('');
  if(!plain)return [{text:''}];
  let cursor=0;const output=[];
  for(const wrapped of wrapReportPrintText(plain,width,fontSize)){
    const start=plain.indexOf(wrapped,cursor);const selected=characters.slice(start,start+wrapped.length);cursor=start+wrapped.length;
    const textRuns=[];for(const character of selected){const prior=textRuns[textRuns.length-1];if(prior?.fontWeight===character.fontWeight)prior.text+=character.text;else textRuns.push({...character});}
    const styled=textRuns.some(run=>run.fontWeight!=='normal');
    output.push({text:wrapped,...(styled ? (textRuns.length===1?{fontWeight:textRuns[0].fontWeight}:{textRuns}) : {})});
  }
  return output;
}
export function buildReportPrintMarkdownLines(markdown,width,fontSize=REPORT_PRINT_THEME.bodyFontSize,{paragraphs=false}={}){
  const output=[];
  let paragraph=0;
  let boundary=true;
  for(const rawLine of String(markdown).replace(/\r\n/g,'\n').trim().split('\n')){
    const protectedLine=protectReportMarkdownEscapes(rawLine);
    const line=protectedLine.text.replace(/!?(?:\[([^\]]+)\])\([^\)]+\)/g,'$1').replace(/^\s{0,3}#{1,6}\s*/, '').replace(/^\s*[-*+]\s+/, '').replace(/^\s*\d+\.\s+/, '');
    const runs=parseReportMarkdownInline(line).map(run=>({...run,text:normalizeReportPrintText(protectedLine.restore(run.text))}));
    const wrapped=wrapReportPrintTextRuns(runs,width,fontSize);
    const standalone=/^\s{0,3}#{1,6}\s|^\s*(?:[-*+]|\d+\.)\s/.test(rawLine);
    if(boundary||standalone)paragraph+=1;
    output.push(...wrapped.map(line=>paragraphs && line.text ? {...line,paragraph} : line));
    boundary=!rawLine.trim()||standalone;
  }
  return output;
}

function normalizeMarkdownToPlainText(markdown = "") {
  const escaped = protectReportMarkdownEscapes(markdown || "");
  return escaped.restore(escaped.text
    .replace(/\r\n/g, "\n")
    // Print blocks are text-only; preserve the content without exposing Markdown markers.
    .replace(/!?(?:\[([^\]]+)\])\([^\)]+\)/g, "$1")
    .replace(/\*\*\*([^*]+?)\*\*\*/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "$1")
    .replace(/(?<!_)_([^_]+)_(?!_)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .split("\n")
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s*/, "")
      .replace(/^\s*[-*+]\s+/, "")
      .replace(/^\s*\d+\.\s+/, "")
      .trimEnd())
    .join("\n")
    .trim());
}

function formatReportPrintValue(value, format = "") {
  return normalizePresentationText(formatExportValue(value, format));
}

function formatReportPrintFilterParamValue(param = {}) {
  const value = param?.value;
  const options = Array.isArray(param?.options) ? param.options : [];
  const optionLabel = option => normalizeString(option?.label) || formatReportPrintValue(option?.value);
  const unset = value == null
    || (Array.isArray(value) && value.length === 0)
    || (typeof value === "string" && !value.trim());
  if (unset && param?.multiple === true) {
    const optionLabels = options
      .map(optionLabel)
      .filter(Boolean);
    return optionLabels.length > 0 ? `All (${optionLabels.join(", ")})` : "All";
  }
  if (options.length > 0 && Array.isArray(value)) {
    const selected = options.filter(option => value.some(item => Object.is(item, option?.value)));
    const unknown = value.filter(item => !options.some(option => Object.is(item, option?.value)));
    return [...selected.map(optionLabel), ...unknown.map(item => formatReportPrintValue(item))].join(", ");
  }
  const selected = options.find(option => Object.is(option?.value, value));
  if (selected) return optionLabel(selected);
  return formatReportPrintValue(value);
}

function inferReportPrintNumericFormat(value, format = "") {
  const explicit = normalizeString(format);
  if (explicit) {
    return explicit;
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric) && Number.isInteger(numeric) && Math.abs(numeric) >= 1000) {
    return "compactNumber";
  }
  return "";
}

function trimReportPrintWrapSpace(text) {
  return text.endsWith(" ") ? text.slice(0, -1) : text;
}

function wrapReportPrintText(text = "", width = 0, fontSize = REPORT_PRINT_THEME.bodyFontSize, headerLines = null) {
  const normalized = String(text || "");
  if (!normalized) {
    return [];
  }
  const maxChars = Math.max(1, Math.floor(Math.max(1, width) / Math.max(4, fontSize * 0.56)));
  const wrapped = [];
  const separator = headerLines ? "" : " ";
  (headerLines || normalized.split("\n")).forEach((line) => {
    const tokens = headerLines ? line : line.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      wrapped.push("");
      return;
    }
    let current = "";
    const pushChunk = () => {
      const chunk = headerLines ? trimReportPrintWrapSpace(current) : current;
      if (!chunk) {
        return;
      }
      const characters = headerLines ? Array.from(chunk) : chunk;
      if (characters.length <= maxChars) {
        wrapped.push(chunk);
        return;
      }
      for (let index = 0; index < characters.length; index += maxChars) {
        const part = characters.slice(index, index + maxChars);
        wrapped.push(headerLines ? part.join("") : part);
      }
    };
    tokens.forEach((token) => {
      if (!current) {
        current = token;
        return;
      }
      const candidate = `${current}${separator}${token}`;
      const length = headerLines ? Array.from(trimReportPrintWrapSpace(candidate)).length : candidate.length;
      if (length <= maxChars) {
        current = candidate;
        return;
      }
      pushChunk();
      current = headerLines && token === " " ? "" : token;
    });
    pushChunk();
  });
  return wrapped;
}

function resolveReportPrintBlockTitle(block = {}) {
  const explicit = normalizeString(block?.title || block?.content?.title);
  if (explicit) {
    return explicit;
  }
  const kind = normalizeString(block?.kind);
  switch (kind) {
    case "markdownBlock":
      return "Narrative";
    case "filterBarBlock":
      return "Filters";
    case "refinementBarBlock":
      return "Refinements";
    case "kpiBlock":
      return normalizeString(block?.content?.valueLabel) || "KPI";
    case "badgesBlock":
      return "Signals";
    case "sectionBlock":
      return normalizeString(block?.content?.navigationLabel || block?.title) || "Section";
    case "compositeBlock":
      return normalizeString(block?.content?.title || block?.title) || "Grouped Panel";
    case "tabGroupBlock":
      return normalizeString(block?.content?.title || block?.title) || "Sections";
    case "stepperBlock":
      return "Process";
    case "infoPanelBlock":
      return normalizeString(block?.title || block?.content?.title) || "Info Panel";
    case "calloutBlock":
      return normalizeString(block?.title || block?.content?.title) || "Callout";
    case "kanbanBlock":
      return normalizeString(block?.title || block?.content?.title) || "Pipeline";
    case "timelineBlock":
      return normalizeString(block?.title || block?.content?.title) || "Timeline";
    case "collectionBlock":
      return "Collection";
    case "tableBlock":
      return "Table";
    case "chartBlock":
      return normalizeString(block?.chartSpec?.title || block?.content?.chartSpec?.title) || "Chart";
    case "geoMapBlock":
      return "Geo Map";
    default:
      return normalizeString(block?.id || kind);
  }
}

function buildReportPrintPageShell(pageNumber = 1, title = "", geometry = DEFAULT_REPORT_PRINT_PAGE_GEOMETRY) {
  const contentWidth = geometry.width - geometry.marginLeft - geometry.marginRight;
  const headerY = geometry.marginTop;
  const footerY = geometry.height - geometry.marginBottom - geometry.footerHeight;
  return {
    number: pageNumber,
    elements: [],
    headerElements: [
      buildReportPrintTextElement({
        id: `page_${pageNumber}__header_title`,
        kind: "text",
        box: {
          x: geometry.marginLeft,
          y: headerY,
          width: contentWidth,
          height: geometry.headerHeight - 8,
        },
        text: title,
        fontSize: 18,
        fontWeight: "700",
        color: REPORT_PRINT_THEME.titleColor,
      }),
      buildReportPrintLineElement({
        id: `page_${pageNumber}__header_rule`,
        kind: "line",
        box: {
          x: geometry.marginLeft,
          y: headerY + geometry.headerHeight - 2,
          width: contentWidth,
          height: 0,
        },
        strokeColor: REPORT_PRINT_THEME.headerRuleColor,
        strokeWidth: 1,
      }),
    ].filter(Boolean),
    footerElements: [
      buildReportPrintLineElement({
        id: `page_${pageNumber}__footer_rule`,
        kind: "line",
        box: {
          x: geometry.marginLeft,
          y: footerY + 2,
          width: contentWidth,
          height: 0,
        },
        strokeColor: REPORT_PRINT_THEME.headerRuleColor,
        strokeWidth: 1,
      }),
      buildReportPrintTextElement({
        id: `page_${pageNumber}__footer_page_number`,
        kind: "text",
        box: {
          x: geometry.marginLeft,
          y: footerY + 6,
          width: contentWidth,
          height: geometry.footerHeight - 8,
        },
        text: `Page ${pageNumber}`,
        fontSize: 11,
        align: "right",
        color: REPORT_PRINT_THEME.mutedColor,
      }),
    ].filter(Boolean),
  };
}

function buildReportPrintLayoutState(reportSpec = {}, reportFill = {}, geometry = DEFAULT_REPORT_PRINT_PAGE_GEOMETRY) {
  const normalizedGeometry = buildReportPrintPageGeometry(geometry);
  if (!normalizedGeometry) {
    return null;
  }
  const contentLeft = normalizedGeometry.marginLeft;
  const contentTop = normalizedGeometry.marginTop + normalizedGeometry.headerHeight + REPORT_PRINT_THEME.pagePaddingTop;
  const contentBottom = normalizedGeometry.height
    - normalizedGeometry.marginBottom
    - normalizedGeometry.footerHeight
    - REPORT_PRINT_THEME.pagePaddingBottom;
  const contentWidth = normalizedGeometry.width - normalizedGeometry.marginLeft - normalizedGeometry.marginRight;
  const blocksById = new Map(
    (Array.isArray(reportFill?.blocks) ? reportFill.blocks : [])
      .map((block) => [normalizeString(block?.id), block])
      .filter(([id, block]) => !!id && !!block),
  );
  return {
    reportSpec,
    reportFill,
    reportTheme: resolveReportPrintTheme(reportSpec),
    blocksById,
    visibleBlockIds: buildReportPrintVisibleBlockIds(reportSpec, reportFill),
    renderedBlockIds: new Set(),
    layoutSpanByBlockId: buildLayoutSpanByBlockId(reportSpec),
    geometry: normalizedGeometry,
    contentLeft,
    contentTop,
    contentBottom,
    contentWidth,
    title: normalizeString(normalizeReportPrintText(reportSpec?.title || reportFill?.title || "Report")),
    pages: [],
    bookmarks: [],
    diagnostics: [],
    currentPage: null,
    currentPageIndex: null,
    cursorY: contentTop,
  };
}

function moveToReportPrintPage(state = {}, pageIndex = 0) {
  const normalizedPageIndex = Math.max(0, Math.trunc(Number(pageIndex) || 0));
  while (state.pages.length <= normalizedPageIndex) {
    const nextPageNumber = state.pages.length + 1;
    state.pages.push(buildReportPrintPageShell(nextPageNumber, state.title, state.geometry));
  }
  state.currentPageIndex = normalizedPageIndex;
  state.currentPage = state.pages[normalizedPageIndex] || null;
  state.cursorY = state.contentTop;
  return state.currentPage;
}

function startNextReportPrintPage(state = {}) {
  const nextPageIndex = Number.isSafeInteger(state.currentPageIndex)
    ? state.currentPageIndex + 1
    : 0;
  return moveToReportPrintPage(state, nextPageIndex);
}

function ensureReportPrintPage(state = {}) {
  if (!state.currentPage) {
    moveToReportPrintPage(state, 0);
  }
}

function ensureReportPrintSpace(state = {}, requiredHeight = 0) {
  ensureReportPrintPage(state);
  if (
    state.cursorY + requiredHeight > state.contentBottom
    && state.cursorY > state.contentTop
  ) {
    startNextReportPrintPage(state);
  }
}

function pushReportPrintElement(state = {}, element = null, target = "elements") {
  ensureReportPrintPage(state);
  if (!element) {
    return null;
  }
  state.currentPage[target].push(element);
  return element;
}

function pushReportPrintDiagnostic(state = {}, diagnostic = {}) {
  const normalized = buildReportPrintDiagnostic(diagnostic);
  if (normalized) {
    state.diagnostics.push(normalized);
  }
}

function pushReportPrintBookmark(state = {}, bookmark = {}) {
  const normalized = buildReportPrintBookmark(bookmark);
  if (normalized) {
    state.bookmarks.push(normalized);
  }
}

function renderReportPrintTextLines(state = {}, {
  idPrefix = "text",
  lines = [],
  fontSize = REPORT_PRINT_THEME.bodyFontSize,
  lineHeight = REPORT_PRINT_THEME.bodyLineHeight,
  fontWeight = "",
  color = REPORT_PRINT_THEME.bodyColor,
  align = "",
  x = undefined,
  width = undefined,
  onPageBreak = null,
  sequenceState = null,
} = {}) {
  const ensureLineSpace = (height) => {
    const pageIndex = state.currentPageIndex;
    ensureReportPrintSpace(state, height);
    if (pageIndex != null && state.currentPageIndex !== pageIndex && onPageBreak) {
      onPageBreak();
    }
  };
  const boxX = normalizeNonNegativeNumber(x) ?? state.contentLeft;
  const boxWidth = normalizeNonNegativeNumber(width, { minimum: 1, allowZero: false }) ?? state.contentWidth;
  let sequence = sequenceState?.next || 0;
  let firstElement = null;
  (Array.isArray(lines) ? lines : []).forEach((line) => {
    if (!line && line !== "") {
      return;
    }
    if (line === "" || line?.text === "") {
      ensureLineSpace(lineHeight / 2);
      state.cursorY += lineHeight / 2;
      return;
    }
    const styledLine=line&&typeof line==='object' ? line : null;
    (styledLine ? [styledLine.text] : wrapReportPrintText(line, boxWidth, fontSize)).forEach((wrappedLine) => {
      ensureLineSpace(lineHeight);
      const element = pushReportPrintElement(state, buildReportPrintTextElement({
        id: `${idPrefix}_${sequence}`,
        kind: "text",
        box: {
          x: boxX,
          y: state.cursorY,
          width: boxWidth,
          height: lineHeight,
        },
        text: wrappedLine,
        ...(styledLine?.textRuns ? {textRuns:styledLine.textRuns} : {}),
        fontSize,
        ...(fontWeight ? { fontWeight } : {}),
        ...(styledLine?.fontWeight ? {fontWeight:styledLine.fontWeight} : {}),
        ...(color ? { color } : {}),
        ...(align ? { align } : {}),
      }));
      if (!firstElement && element) {
        firstElement = element;
      }
      state.cursorY += lineHeight;
      sequence += 1;
    });
  });
  if (sequenceState) sequenceState.next = sequence;
  return firstElement;
}

function reportPrintTitleHeight(state, block, layoutNote = "") {
  if(compositeBare(block))return 0;
  return wrapReportPrintText(resolveReportPrintBlockTitle(block), state.contentWidth, REPORT_PRINT_THEME.titleFontSize).length * REPORT_PRINT_THEME.titleLineHeight
    + (layoutNote ? wrapReportPrintText(layoutNote, state.contentWidth, REPORT_PRINT_THEME.warningFontSize).length * REPORT_PRINT_THEME.warningLineHeight : 0) + 4;
}

function renderReportPrintSectionTitle(state = {}, block = {}, {
  layoutNote = "",
  continuation = false,
} = {}) {
  if(compositeBare(block))return null;
  const title = resolveReportPrintBlockTitle(block);
  const blockId = normalizeString(block?.id || block?.kind || "block");
  const idSuffix = continuation ? `_page_${state.currentPage?.number}` : "";
  const firstTitleElement = renderReportPrintTextLines(state, {
    idPrefix: `${blockId}__title${idSuffix}`,
    lines: [title],
    fontSize: REPORT_PRINT_THEME.titleFontSize,
    lineHeight: REPORT_PRINT_THEME.titleLineHeight,
    fontWeight: "600",
    color: REPORT_PRINT_THEME.titleColor,
  });
  if (firstTitleElement && !continuation) {
    pushReportPrintBookmark(state, {
      id: `bookmark.${blockId}`,
      title,
      pageNumber: state.currentPage?.number,
      elementId: firstTitleElement.id,
      level: 1,
      y: firstTitleElement.box?.y,
    });
  }
  if (layoutNote) {
    renderReportPrintTextLines(state, {
      idPrefix: `${blockId}__layout_note${idSuffix}`,
      lines: [layoutNote],
      fontSize: REPORT_PRINT_THEME.warningFontSize,
      lineHeight: REPORT_PRINT_THEME.warningLineHeight,
      color: REPORT_PRINT_THEME.warningColor,
    });
  }
  if (firstTitleElement) {
    state.cursorY += 4;
  }
  return firstTitleElement;
}

function finishReportPrintBlock(state = {}, gap = REPORT_PRINT_THEME.blockGap) {
  ensureReportPrintPage(state);
  if (state.cursorY + gap > state.contentBottom) {
    state.cursorY = state.contentBottom;
    return;
  }
  state.cursorY += gap;
}

function buildScopedReportPrintState(state = {}, {
  contentLeft = 0,
  contentWidth = 0,
  startPageIndex = 0,
  startCursorY = 0,
} = {}) {
  return {
    ...state,
    contentLeft,
    contentWidth,
    currentPageIndex: startPageIndex,
    currentPage: state.pages[startPageIndex] || null,
    cursorY: startCursorY,
  };
}

function resolveReportPrintStatePosition(state = {}) {
  const pageIndex = Number.isSafeInteger(state.currentPageIndex)
    ? state.currentPageIndex
    : (
      Number.isSafeInteger(state.currentPage?.number)
        ? state.currentPage.number - 1
        : -1
    );
  return {
    pageIndex,
    cursorY: normalizeNonNegativeNumber(state.cursorY) ?? state.contentTop,
  };
}

function syncReportPrintStateFromChildren(state = {}, children = []) {
  let nextPosition = resolveReportPrintStatePosition(state);
  (Array.isArray(children) ? children : []).forEach((child) => {
    const candidate = resolveReportPrintStatePosition(child);
    if (candidate.pageIndex > nextPosition.pageIndex) {
      nextPosition = candidate;
      return;
    }
    if (candidate.pageIndex === nextPosition.pageIndex && candidate.cursorY > nextPosition.cursorY) {
      nextPosition = candidate;
    }
  });
  if (nextPosition.pageIndex >= 0) {
    state.currentPageIndex = nextPosition.pageIndex;
    state.currentPage = state.pages[nextPosition.pageIndex] || null;
    state.cursorY = nextPosition.cursorY;
  }
}

function resolveResponsiveReportPrintSpan(state = {}, block = {}, authoredSpan = REPORT_LAYOUT_GRID_COLUMNS) {
  const span = Math.max(1, Math.min(REPORT_LAYOUT_GRID_COLUMNS, Math.trunc(Number(authoredSpan) || REPORT_LAYOUT_GRID_COLUMNS)));
  const kind = normalizeString(block?.kind);
  // A quarter-width desktop KPI is not legible on a portrait page. Reflow it
  // to two cards per row while preserving the authored desktop layout.
  if (kind === "kpiBlock" && state.contentWidth <= 600) {
    return Math.max(6, span);
  }
  return span;
}

function renderReportPrintGridRow(state = {}, entries = []) {
  const rowEntries = (Array.isArray(entries) ? entries : [])
    .filter((entry) => !!entry?.block && Number.isFinite(entry?.span) && entry.span > 0)
    .map((entry) => ({
      block: entry.block,
      span: Math.max(1, Math.min(REPORT_LAYOUT_GRID_COLUMNS, Math.trunc(entry.span))),
      fraction: entry.fraction,
    }));
  if (rowEntries.length === 0) {
    return;
  }
  const previousHeadingHeight = state.sectionHeadingHeight;
  if (state.compositePrefix?.pending && state.compositePrefix.fresh) {
    state.sectionHeadingHeight = Math.max(previousHeadingHeight || 0, state.cursorY - state.contentTop);
  }
  try {
    ensureReportPrintPage(state);
    if (rowEntries.length > 1 && state.cursorY > state.contentTop + (state.sectionHeadingHeight || 0)) {
      // Render the authored row into detached pages first. If either column
      // would spill, move the whole row together; rendering children directly
      // from the old cursor can strand a half-width partner on the next page.
      const probe = {
        ...state, pages: [], bookmarks: [], diagnostics: [], currentPage: null, currentPageIndex: null,
        compositePrefix: state.compositePrefix ? { ...state.compositePrefix, blockIds: new Set(state.compositePrefix.blockIds) } : undefined,
      };
      moveToReportPrintPage(probe, 0);
      probe.cursorY = state.cursorY;
      renderReportPrintGridRowAtCurrentPosition(probe, rowEntries);
      if (probe.currentPageIndex > 0) {
        startNextReportPrintPage(state);
      }
    }
    renderReportPrintGridRowAtCurrentPosition(state, rowEntries);
  } finally {
    state.sectionHeadingHeight = previousHeadingHeight;
  }
}

function renderReportPrintGridRowAtCurrentPosition(state, rowEntries) {
  ensureReportPrintPage(state);
  const startPosition = resolveReportPrintStatePosition(state);
  const unitWidth = Math.max(
    1,
    (state.contentWidth - (REPORT_PRINT_THEME.columnGap * (REPORT_LAYOUT_GRID_COLUMNS - 1))) / REPORT_LAYOUT_GRID_COLUMNS,
  );
  let consumedColumns = 0;
  let consumedWidth = 0;
  const weightedWidth = state.contentWidth - REPORT_PRINT_THEME.columnGap * (rowEntries.length - 1);
  const childStates = rowEntries.map((entry) => {
    const span = Math.max(1, Math.min(REPORT_LAYOUT_GRID_COLUMNS - consumedColumns, entry.span));
    const childState = buildScopedReportPrintState(state, {
      contentLeft: state.contentLeft + (entry.fraction ? consumedWidth : consumedColumns * (unitWidth + REPORT_PRINT_THEME.columnGap)),
      contentWidth: entry.fraction ? weightedWidth * entry.fraction : (unitWidth * span) + (REPORT_PRINT_THEME.columnGap * Math.max(0, span - 1)),
      startPageIndex: startPosition.pageIndex,
      startCursorY: startPosition.cursorY,
    });
    consumedColumns += span;
    if (entry.fraction) consumedWidth += weightedWidth * entry.fraction + REPORT_PRINT_THEME.columnGap;
    return childState;
  });
  childStates.forEach((childState, index) => {
    renderReportPrintBlock(childState, rowEntries[index].block, {});
  });
  syncReportPrintStateFromChildren(state, childStates);
}

function buildFilterBarLines(block = {}, reportSpec = {}) {
  const scopeParams = new Map(normalizeReportSpecScopeParams(reportSpec).map((param) => [param.id, param]));
  const params = (Array.isArray(block?.content?.params) ? block.content.params : []).map(param => ({...scopeParams.get(param.id), ...param})).filter((definition) => {
    return definition.hidden !== true && definition.visible !== false && definition.presentation !== "hidden";
  });
  const criteria = Array.isArray(block?.content?.criteria) ? block.content.criteria : [];
  if (params.length === 0 && criteria.length === 0) {
    return ["No active filter parameters."];
  }
  const linesByGroup = new Map();
  const pushLines = (groupId = "", lines = []) => {
    const normalizedGroupId = normalizeString(groupId || "__ungrouped__") || "__ungrouped__";
    const current = linesByGroup.get(normalizedGroupId) || [];
    current.push(...lines.filter(Boolean));
    linesByGroup.set(normalizedGroupId, current);
  };
  params.forEach((param) => {
    const label = normalizeString(param?.label || param?.id) || "param";
    const description = normalizeString(param?.description);
    pushLines(param?.groupId || param?.id, [
      `${label}: ${formatReportPrintFilterParamValue(param)}`,
      ...(description ? [description] : []),
    ]);
  });
  criteria.forEach((criterion) => {
    const label = normalizeString(criterion?.label || criterion?.filterLabel || criterion?.id) || "criteria";
    const displayValues = Array.isArray(criterion?.displayValues)
      ? criterion.displayValues.map((value) => normalizeString(value)).filter(Boolean)
      : [];
    const rawValues = Array.isArray(criterion?.rawValues) ? criterion.rawValues : [];
    const values = displayValues.length > 0
      ? displayValues.join(", ")
      : rawValues.map((value) => formatReportPrintValue(value)).join(", ");
    const enabledSuffix = criterion?.enabled === false ? " (Off)" : "";
    pushLines(criterion?.groupId || criterion?.id, [`${label}${enabledSuffix}: ${values || "—"}`]);
  });
  const orderedGroups = Array.isArray(block?.content?.groupOrder)
    ? block.content.groupOrder.map((entry) => normalizeString(entry)).filter(Boolean)
    : [];
  const emitted = [];
  orderedGroups.forEach((groupId) => {
    const lines = linesByGroup.get(groupId) || [];
    emitted.push(...lines);
    linesByGroup.delete(groupId);
  });
  Array.from(linesByGroup.values()).forEach((lines) => emitted.push(...lines));
  return emitted;
}

function buildRefinementBarLines(block = {}) {
  const refinements = Array.isArray(block?.content?.refinements) ? block.content.refinements : [];
  if (refinements.length === 0) {
    return [];
  }
  return refinements.map((refinement) => {
    const label = normalizeString(refinement?.label);
    if (label) {
      return label;
    }
    const op = normalizeString(refinement?.op);
    const field = normalizeString(refinement?.field);
    const values = Array.isArray(refinement?.values) ? refinement.values.map((value) => formatReportPrintValue(value)).join(", ") : "";
    return `${op || "refinement"} ${field || "field"}: ${values || "—"}`;
  });
}

function renderReportPrintTextSectionBlock(state = {}, block = {}, lines = [], {
  layoutNote = "",
  paragraphs = false,
  lineIdSuffix = "line",
} = {}) {
  const titleHeight = reportPrintTitleHeight(state, block, layoutNote);
  const bodyHeight = lines.reduce((height, line) => height + (line === "" || line?.text === ""
    ? REPORT_PRINT_THEME.bodyLineHeight / 2
    : (typeof line==='object'?1:wrapReportPrintText(line, state.contentWidth).length) * REPORT_PRINT_THEME.bodyLineHeight), 0);
  // Keep a short narrative/filter context intact when it fits on a fresh page.
  // Oversized sections may split, but every continuation needs its own heading.
  const sectionHeight = titleHeight + bodyHeight;
  ensureReportPrintSpace(state, sectionHeight <= state.contentBottom - state.contentTop
    ? sectionHeight
    : titleHeight + REPORT_PRINT_THEME.bodyLineHeight);
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const idPrefix = `${normalizeString(block?.id || block?.kind || "block")}__${lineIdSuffix}`;
  const onPageBreak = () => renderReportPrintSectionTitle(state, block, { layoutNote, continuation: true });
  if (!paragraphs) {
    renderReportPrintTextLines(state, {idPrefix, lines, onPageBreak});
  } else {
    // Share the emitted-line count across chunks. Blank spacers emit no ID,
    // while unwrapped runtime strings may emit several lines.
    const sequenceState = {next:0};
    const lineHeight = REPORT_PRINT_THEME.bodyLineHeight;
    const continuationHeight = reportPrintTitleHeight(state, block, layoutNote);
    const freshCapacity = Math.max(1, Math.floor((state.contentBottom - state.contentTop - continuationHeight) / lineHeight));
    let index = 0;
    while (index < lines.length) {
      const first = lines[index];
      if (!first?.text || first.paragraph == null) {
        renderReportPrintTextLines(state, {idPrefix, sequenceState, lines:[first], onPageBreak});
        index += 1;
        continue;
      }
      let end = index + 1;
      while (end < lines.length && lines[end].paragraph === first.paragraph) end += 1;
      while (index < end) {
        const remaining = end - index;
        let capacity = Math.max(0, Math.floor((state.contentBottom - state.cursorY) / lineHeight));
        // Keep two lines on both sides when the page can accommodate them.
        // A three-line paragraph therefore moves intact; long paragraphs split.
        let count = Math.min(remaining, capacity);
        if (remaining > count && remaining - count === 1) count -= 1;
        if (count < Math.min(2, remaining) && capacity < freshCapacity) {
          startNextReportPrintPage(state);
          onPageBreak();
          capacity = Math.max(0, Math.floor((state.contentBottom - state.cursorY) / lineHeight));
          count = Math.min(remaining, capacity);
          if (remaining > count && remaining - count === 1) count -= 1;
        }
        // Degenerate page geometry cannot satisfy two-line constraints. Still
        // consume a line rather than creating empty pages or retrying forever.
        count = Math.max(1, count);
        renderReportPrintTextLines(state, {idPrefix, sequenceState, lines:lines.slice(index,index+count), onPageBreak});
        index += count;
      }
    }
  }
  finishReportPrintBlock(state);
}

function renderReportPrintMarkdownBlock(state = {}, block = {}, options = {}) {
  const markdown = String(block?.content?.markdown || block?.markdown || "");
  const title = normalizeString(block?.title || block?.content?.title);
  const heading = /^\s*#{1,2} ([^\r\n]+)(?:\r?\n|$)/.exec(markdown);
  // The print section supplies the heading, including on continuation pages.
  const body = heading && title && normalizeString(heading[1]).toLowerCase() === title.toLowerCase()
    ? markdown.slice(heading[0].length).replace(/^(?:[ \t]*\r?\n)+/, "")
    : markdown;
  const lines = [...(markdown ? buildReportPrintMarkdownLines(body,state.contentWidth,REPORT_PRINT_THEME.bodyFontSize,{paragraphs:true}) : ["No narrative content."]),...reportExternalLinks(block).map(link=>`${link.label}: ${link.url}`)];
  renderReportPrintTextSectionBlock(state, block, lines, {...options, paragraphs:true});
}

function renderReportPrintFilterBarBlock(state = {}, block = {}, options = {}) {
  if ((block?.content?.placement || block?.placement) === "hidden") return;
  renderReportPrintTextSectionBlock(state, block, buildFilterBarLines(block, state.reportSpec), options);
}

function renderReportPrintRefinementBarBlock(state = {}, block = {}, options = {}) {
  const lines = buildRefinementBarLines(block);
  if (lines.length === 0) {
    return;
  }
  renderReportPrintTextSectionBlock(state, block, lines, options);
}

function normalizeReportPrintKpiPresentationMode(block = {}) {
  return normalizeEnumValue(
    block?.content?.presentationMode || block?.presentationMode,
    ["card", "body", "both"],
    "card",
  );
}

function buildReportPrintKpiBodyLines(block = {}) {
  const bodyMarkdown = normalizeMarkdownToPlainText(block?.content?.bodyMarkdown || "");
  return bodyMarkdown ? bodyMarkdown.split("\n").filter((line) => normalizeString(line)) : [];
}

function resolveReportPrintKpiTone(tone = "") {
  switch (normalizeString(tone).toLowerCase()) {
    case "success":
      return { background: "#eef8f0", border: "#cfe7d6" };
    case "warning":
      return { background: "#fff7e1", border: "#f5d28c" };
    case "danger":
      return { background: "#fff1f0", border: "#f5c2c0" };
    case "info":
      return { background: "#eef4ff", border: "#cddcfd" };
    default:
      return { background: REPORT_PRINT_THEME.cardBackground, border: REPORT_PRINT_THEME.cardBorderColor };
  }
}

function renderReportPrintKpiBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  const content = block?.content || {};
  const tone = resolveReportPrintKpiTone(content?.tone || block?.tone);
  const presentationMode = normalizeReportPrintKpiPresentationMode(block);
  // Older persisted filled blocks may omit rowCount; their present value remains usable.
  const hasPrimaryValue = content?.value !== undefined && content?.value !== null;
  if (presentationMode !== "card" && (!hasPrimaryValue
    || (content?.rowCount !== undefined && !(Number(content.rowCount) > 0)))) {
    renderReportPrintSectionTitle(state, block, { layoutNote });
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__kpi_empty`,
      lines: [normalizeString(content?.emptyLabel || "No KPI value available.")],
    });
    finishReportPrintBlock(state);
    return;
  }
  const showCard = presentationMode !== "body";
  const bodyLines = presentationMode !== "card" ? buildReportPrintKpiBodyLines(block) : [];
  const valueFormat = inferReportPrintNumericFormat(
    content?.value,
    content?.valueFormat || content?.format,
  );
  const blockId = normalizeString(block?.id || block?.kind || "block");
  const title = resolveReportPrintBlockTitle(block);
  const valueLabel = normalizeString(content?.valueLabel || content?.valueField || "Value");
  const showValueLabel = !!valueLabel && valueLabel.toLowerCase() !== title.toLowerCase();
  const valueText = `${formatReportPrintValue(content?.value, valueFormat)}${normalizeString(content?.suffix || block?.suffix)}`;
  const detailLines = [];
  if (showCard && normalizeString(content?.secondaryField || content?.secondaryLabel)) {
    detailLines.push(`${normalizeString(content?.secondaryLabel || content?.secondaryField)}: ${formatReportPrintValue(content?.secondaryValue, normalizeString(content?.secondaryFormat))}`);
  }
  if (showCard && normalizeString(content?.description)) {
    detailLines.push(normalizeString(content.description));
  }
  detailLines.push(...bodyLines);
  if (!showCard && detailLines.length === 0) {
    detailLines.push(`${valueLabel}: ${valueText}`);
  }
  const sparklineDetailLines=content.sparkline?.details?.print==='details'?content.sparkline.details.points.map(point=>point.text):[];
  if (!showCard) {
    detailLines.push(...sparklineDetailLines);
    renderReportPrintSectionTitle(state, block, { layoutNote });
    renderReportPrintTextLines(state, {
      idPrefix: `${blockId}__detail`,
      lines: detailLines,
    });
    finishReportPrintBlock(state);
    return;
  }

  const cardPadding = REPORT_PRINT_THEME.cardPadding;
  const innerWidth = Math.max(1, state.contentWidth - (cardPadding * 2));
  const valueFontSize = state.contentWidth < 220 ? 17 : REPORT_PRINT_THEME.kpiValueFontSize;
  const titleLines = wrapReportPrintText(title, innerWidth, 12);
  const valueLines = wrapReportPrintText(valueText, innerWidth, valueFontSize);
  const wrappedDetails = detailLines.flatMap((line) => wrapReportPrintText(line, innerWidth, 10));
  const sparklineSvg = content.sparkline ? buildKpiSparklineSvg(content.sparkline,innerWidth,36) : "";
  const cardHeight = (sparklineSvg ? 44 : 0) + Math.max(
    92,
    (cardPadding * 2)
      + (titleLines.length * 16)
      + (showValueLabel ? 12 : 0)
      + (valueLines.length * 24)
      + (wrappedDetails.length > 0 ? 6 + (wrappedDetails.length * 14) : 0),
  );
  ensureReportPrintSpace(state, cardHeight);
  const cardY = state.cursorY;
  pushReportPrintElement(state, buildReportPrintRectElement({
    id: `${blockId}__card`,
    kind: "rect",
    box: { x: state.contentLeft, y: cardY, width: state.contentWidth, height: cardHeight },
    fillColor: tone.background,
    strokeColor: tone.border,
    strokeWidth: 1,
    radius: REPORT_PRINT_THEME.cardRadius,
  }));
  state.cursorY = cardY + cardPadding;
  const titleElement = renderReportPrintTextLines(state, {
    idPrefix: `${blockId}__title`,
    lines: titleLines,
    x: state.contentLeft + cardPadding,
    width: innerWidth,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600",
    color: REPORT_PRINT_THEME.titleColor,
  });
  if (titleElement) {
    pushReportPrintBookmark(state, {
      id: `bookmark.${blockId}`,
      title,
      pageNumber: state.currentPage?.number,
      elementId: titleElement.id,
      level: 1,
      y: titleElement.box?.y,
    });
  }
  if (showValueLabel) renderReportPrintTextLines(state, {
    idPrefix: `${blockId}__value_label`,
    lines: [valueLabel.toUpperCase()],
    x: state.contentLeft + cardPadding,
    width: innerWidth,
    fontSize: 8,
    lineHeight: 12,
    fontWeight: "600",
    color: REPORT_PRINT_THEME.mutedColor,
  });
  renderReportPrintTextLines(state, {
    idPrefix: `${blockId}__value`,
    lines: valueLines,
    x: state.contentLeft + cardPadding,
    width: innerWidth,
    fontSize: valueFontSize,
    lineHeight: 24,
    fontWeight: "700",
    color: REPORT_PRINT_THEME.titleColor,
  });
  if (wrappedDetails.length > 0) {
    state.cursorY += 4;
    renderReportPrintTextLines(state, {
      idPrefix: `${blockId}__detail`,
      lines: wrappedDetails,
      x: state.contentLeft + cardPadding,
      width: innerWidth,
      fontSize: 10,
      lineHeight: 14,
      color: REPORT_PRINT_THEME.bodyColor,
    });
  }
  if(sparklineSvg)pushReportPrintElement(state,buildReportPrintSvgElement({id:`${blockId}__sparkline`,kind:'svg',box:{x:state.contentLeft+cardPadding,y:cardY+cardHeight-cardPadding-36,width:innerWidth,height:36},svg:sparklineSvg}));
  state.cursorY = cardY + cardHeight;
  if(sparklineDetailLines.length)renderReportPrintTextLines(state,{idPrefix:`${blockId}__sparkline_detail`,lines:sparklineDetailLines,fontSize:9,lineHeight:12});
  finishReportPrintBlock(state);
}

function renderReportPrintBadgesBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  ensureReportPrintSpace(
    state,
    REPORT_PRINT_THEME.titleLineHeight + (REPORT_PRINT_THEME.bodyLineHeight * 2) + 8,
  );
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const items = Array.isArray(block?.content?.items)
    ? block.content.items
    : (Array.isArray(block?.items) ? block.items : []);
  const lines = items.map((item) => {
    const label = normalizeString(item?.label || item?.valueField || item?.id || "Signal");
    const displayValue = normalizeString(item?.displayValue)
      || formatReportPrintValue(item?.value, normalizeString(item?.format));
    return `${label}: ${displayValue || "-"}`;
  });
  renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || "badges")}__signal`,
    lines: lines.length > 0 ? lines : ["No current signals available."],
  });
  finishReportPrintBlock(state);
}

function renderReportPrintSectionBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  ensureReportPrintSpace(
    state,
    reportPrintTitleHeight(state, block, layoutNote),
  );
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const lines = [
    normalizeString(block?.content?.subtitle || block?.subtitle),
    normalizeString(block?.content?.description || block?.description),
  ].filter(Boolean);
  if (lines.length > 0) {
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__section`,
      lines,
    });
  }
  finishReportPrintBlock(state);
}

function resolveReportPrintCompositeChildren(state, block) {
  const childBlockIds = Array.isArray(block?.content?.childBlockIds)
    ? block.content.childBlockIds
    : (Array.isArray(block?.childBlockIds) ? block.childBlockIds : []);
  return childBlockIds
    .filter(blockId => state.visibleBlockIds.has(normalizeString(blockId)))
    .map(blockId => state.blocksById.get(normalizeString(blockId)) || null)
    .filter(Boolean);
}

function renderReportPrintCompositeBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  ensureReportPrintPage(state);
  const blockId = normalizeString(block?.id || "composite");
  const ancestorPrefix = state.compositePrefix?.pending ? state.compositePrefix : null;
  if (ancestorPrefix) {
    ancestorPrefix.blockIds.add(blockId);
    const firstChild = resolveReportPrintCompositeChildren(state, block)[0];
    const spacerHeight = (block?.content?.runtime || block?.runtime || {}).spacerHeight;
    if (firstChild?.kind === "compositeBlock" || (Number.isFinite(spacerHeight) && spacerHeight >= 0)) {
      // The outer group places this chain. Its terminal group still owns the
      // native leaf reservation, preserving a feasible suffix on long chains.
      renderReportPrintCompositeContents(state, block, { layoutNote });
      return;
    }
  }
  const renderContents = (target) => {
    const previousPrefix = target.compositePrefix;
    const prefix = {
      pending: true,
      blockIds: new Set([blockId]),
      fresh: target.cursorY <= target.contentTop + (target.sectionHeadingHeight || 0),
    };
    target.compositePrefix = prefix;
    try {
      renderReportPrintCompositeContents(target, block, { layoutNote });
    } finally {
      target.compositePrefix = previousPrefix;
    }
    return prefix;
  };
  try {
    if (!compositeBare(block) && state.cursorY > state.contentTop) {
      // Consume successful native output instead of rendering it again at
      // every ancestor. Real page indices preserve all IDs and bookmarks.
      const elementCounts = state.pages.map(page => page.elements.length);
      const detachedState = () => {
        const target = {
          ...state,
          pages: state.pages.map(page => ({ ...page, elements: [...page.elements] })),
          bookmarks: [],
          diagnostics: [],
          renderedBlockIds: new Set(state.renderedBlockIds),
        };
        target.currentPage = target.pages[target.currentPageIndex];
        return target;
      };
      const firstContentPage = (target, prefix) => target.pages.findIndex((page, index) =>
        page.elements.slice(elementCounts[index] || 0).some(element =>
          !prefix.blockIds.has(element.id.match(/^([\s\S]*)__(?:title|layout_note|description)_\d+$/)?.[1]),
        ),
      );
      let probe = detachedState();
      const prefix = renderContents(probe);
      if (firstContentPage(probe, prefix) > state.currentPageIndex) {
        const fresh = detachedState();
        ensureReportPrintSpace(fresh, fresh.contentBottom - fresh.cursorY + 1);
        const freshPageIndex = fresh.currentPageIndex;
        const freshPrefix = renderContents(fresh);
        // An oversized prefix cannot be repaired by moving it wholesale.
        // Retain its native terminal reservation instead of retrying ancestors.
        const immediatePrefix = { blockIds: new Set([blockId]) };
        const immediateOrphan = firstContentPage(probe, immediatePrefix) > state.currentPageIndex;
        if (firstContentPage(fresh, freshPrefix) === freshPageIndex
          || (immediateOrphan && firstContentPage(fresh, immediatePrefix) === freshPageIndex)) probe = fresh;
      }
      probe.pages.forEach((page, index) => {
        if (state.pages[index]) {
          state.pages[index].elements.push(...page.elements.slice(elementCounts[index] || 0));
        } else {
          state.pages.push(page);
        }
      });
      state.bookmarks.push(...probe.bookmarks);
      state.diagnostics.push(...probe.diagnostics);
      probe.renderedBlockIds.forEach(id => state.renderedBlockIds.add(id));
      syncReportPrintStateFromChildren(state, [probe]);
      return;
    }
    renderContents(state);
  } finally {
    if (ancestorPrefix) ancestorPrefix.pending = false;
  }
}

function renderReportPrintCompositeContents(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  const spacerHeight = (block?.content?.runtime || block?.runtime || {}).spacerHeight;
  if (Number.isFinite(spacerHeight) && spacerHeight >= 0) {
    ensureReportPrintPage(state);
    ensureReportPrintSpace(state, spacerHeight);
    state.cursorY = Math.min(state.contentBottom, state.cursorY + spacerHeight);
    return;
  }
  if (!compositeBare(block)) renderReportPrintSectionTitle(state, block, { layoutNote });
  const description = normalizeString(block?.content?.description || block?.description);
  if (description) {
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "composite")}__description`,
      lines: [description],
      color: REPORT_PRINT_THEME.mutedColor,
    });
    state.cursorY += 4;
  }
  const childBlocks = resolveReportPrintCompositeChildren(state, block);
  if (childBlocks.length === 0) {
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "composite")}__empty`,
      lines: ["No child blocks are assigned to this grouped panel."],
      color: REPORT_PRINT_THEME.mutedColor,
    });
    finishReportPrintBlock(state);
    return;
  }
  const authoredLayout = normalizeString(block?.content?.layout || block?.layout);
  const weights = compositeChildWeights(block, childBlocks);
  if (weights) {
    if(compositeWeightedTemplate(block,childBlocks,state.contentWidth)==='minmax(0, 1fr)'){
      childBlocks.forEach(child=>renderReportPrintBlock(state,child,{}));
      finishReportPrintBlock(state);
      return;
    }
    renderReportPrintGridRow(state, childBlocks.map((child, index) => ({block: child, span: 1, fraction: weights[index]})));
    finishReportPrintBlock(state);
    return;
  }
  const layout = authoredLayout === "responsiveGrid" ? "responsiveGrid" : "stack";
  if (authoredLayout === "stack") {
    childBlocks.forEach((childBlock) => renderReportPrintBlock(state, childBlock, {}));
    finishReportPrintBlock(state);
    return;
  }
  let pendingRow = [];
  let pendingSpan = 0;
  const flushPendingRow = () => {
    if (pendingRow.length === 0) {
      return;
    }
    renderReportPrintGridRow(state, pendingRow);
    pendingRow = [];
    pendingSpan = 0;
  };
  childBlocks.forEach((childBlock) => {
    const blockId = normalizeString(childBlock?.id);
    const span = layout === "responsiveGrid"
      ? REPORT_LAYOUT_GRID_COLUMNS / 3
      : resolveResponsiveReportPrintSpan(
        state,
        childBlock,
        resolveReportLayoutSpan(state.layoutSpanByBlockId.get(blockId)),
      );
    if (span >= REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
      renderReportPrintBlock(state, childBlock, {});
      return;
    }
    if (pendingRow.length > 0 && (pendingSpan + span) > REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
    }
    pendingRow.push({ block: childBlock, span });
    pendingSpan += span;
    if (pendingSpan >= REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
    }
  });
  flushPendingRow();
  finishReportPrintBlock(state);
}

function renderReportPrintTabGroupBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const description = normalizeString(block?.content?.description || block?.description);
  if (description) {
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "tabGroup")}__description`,
      lines: [description],
      color: REPORT_PRINT_THEME.mutedColor,
    });
  }
  finishReportPrintBlock(state);
}

function renderReportPrintStepperBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const steps = Array.isArray(block?.content?.steps) ? block.content.steps : [];
  const lines = [];
  if (normalizeString(block?.content?.description || block?.description)) {
    lines.push(normalizeString(block?.content?.description || block?.description));
    lines.push("");
  }
  steps.forEach((step, index) => {
    const title = normalizeString(step?.title || `Step ${index + 1}`);
    lines.push(`${index + 1}. ${title}`);
    const body = normalizeMarkdownToPlainText(step?.body || "");
    if (body) {
      lines.push(body);
    }
    if (index < steps.length - 1) {
      lines.push("");
    }
  });
  if (lines.length === 0) {
    lines.push("No process steps configured.");
  }
  renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__stepper`,
    lines,
  });
  finishReportPrintBlock(state);
}

function renderReportPrintInfoPanelBlock(state = {}, block = {}, options = {}) {
  const introductions = [
    normalizeString(block?.content?.eyebrow || block?.eyebrow),
    normalizeString(block?.content?.description || block?.description),
  ].filter(Boolean);
  const lines = introductions.flatMap((text,index) => wrapReportPrintTextRuns([{text}],state.contentWidth).map(line=>({...line,paragraph:-(index+1)})));
  const body = String(block?.content?.body || block?.body || "");
  if (body.trim()) lines.push(...buildReportPrintMarkdownLines(body,state.contentWidth,REPORT_PRINT_THEME.bodyFontSize,{paragraphs:true}));
  renderReportPrintTextSectionBlock(state, block, lines, {
    ...options, paragraphs:true, lineIdSuffix:"info",
  });
}

function renderReportPrintCalloutBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  ensureReportPrintSpace(
    state,
    REPORT_PRINT_THEME.titleLineHeight + (REPORT_PRINT_THEME.bodyLineHeight * 2) + 8,
  );
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const icon = normalizeString(content?.icon || block?.icon);
  const description = normalizeString(content?.description || block?.description);
  const badges = (Array.isArray(content?.badges) ? content.badges : Array.isArray(block?.badges) ? block.badges : [])
    .map((badge) => normalizeString(badge))
    .filter(Boolean);
  const bodyLines = normalizeMarkdownToPlainText(content?.body || block?.body || "")
    .split("\n")
    .map((line) => normalizeString(line))
    .filter(Boolean);
  const lines = [
    ...(icon ? [`Icon: ${icon}`] : []),
    ...(description ? [description] : []),
    ...(badges.length > 0 ? [`Badges: ${badges.join(", ")}`] : []),
    ...bodyLines,
  ];
  renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || "callout")}__line`,
    lines,
    color: REPORT_PRINT_THEME.bodyColor,
  });
  finishReportPrintBlock(state);
}

function renderReportPrintKanbanBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const columns = Array.isArray(block?.content?.columns) ? block.content.columns : [];
  const lines = [];
  if (normalizeString(block?.content?.description || block?.description)) {
    lines.push(normalizeString(block?.content?.description || block?.description));
    lines.push("");
  }
  columns.forEach((column, columnIndex) => {
    const title = normalizeString(column?.title || `Column ${columnIndex + 1}`);
    lines.push(`## ${title}`);
    const cards = Array.isArray(column?.cards) ? column.cards : [];
    if (cards.length === 0) {
      lines.push("No cards.");
    } else {
      cards.forEach((card, cardIndex) => {
        const badge = normalizeString(card?.badge);
        const titleText = normalizeString(card?.title || `Card ${cardIndex + 1}`);
        lines.push(`- ${badge ? `[${badge}] ` : ""}${titleText}`);
        const body = normalizeMarkdownToPlainText(card?.body || "");
        if (body) {
          lines.push(body);
        }
      });
    }
    if (columnIndex < columns.length - 1) {
      lines.push("");
    }
  });
  if (lines.length === 0) {
    lines.push("No pipeline content available.");
  }
  renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__kanban`,
    lines,
  });
  finishReportPrintBlock(state);
}

function renderReportPrintTimelineBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  ensureReportPrintSpace(
    state,
    REPORT_PRINT_THEME.titleLineHeight + (REPORT_PRINT_THEME.bodyLineHeight * 2) + 8,
  );
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const events = Array.isArray(block?.content?.events) ? block.content.events : [];
  const lines = [];
  if (normalizeString(block?.content?.description || block?.description)) {
    lines.push(normalizeString(block?.content?.description || block?.description));
    lines.push("");
  }
  events.forEach((event, index) => {
    const title = normalizeString(event?.title || `Event ${index + 1}`);
    const date = normalizeString(event?.date);
    const badge = normalizeString(event?.badge);
    lines.push(`${date ? `${date} — ` : ""}${badge ? `[${badge}] ` : ""}${title}`);
    const body = normalizeMarkdownToPlainText(event?.body || "");
    if (body) {
      lines.push(body);
    }
    if (index < events.length - 1) {
      lines.push("");
    }
  });
  if (lines.length === 0) {
    lines.push("No timeline events configured.");
  }
  renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__timeline`,
    lines,
  });
  finishReportPrintBlock(state);
}

function renderReportPrintCollectionBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const content = block?.content && typeof block.content === "object" && !Array.isArray(block.content)
    ? block.content
    : {};
  const items = Array.isArray(content?.items) ? content.items : [];
  if (items.length === 0) {
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || block?.kind || "block")}__collection_empty`,
      lines: [normalizeString(content?.emptyLabel || "No collection items available.")],
    });
    finishReportPrintBlock(state);
    return;
  }

  const blockId = normalizeString(block?.id || block?.kind || "block");
  const requestedColumns = Math.max(1, Math.trunc(Number(content?.columns) || 1));
  const columns = state.contentWidth >= 480 ? Math.min(2, requestedColumns) : 1;
  const gap = 10;
  const cardWidth = (state.contentWidth - (gap * (columns - 1))) / columns;
  const padding = REPORT_PRINT_THEME.cardPadding;
  const rows = [];
  for (let index = 0; index < items.length; index += columns) {
    rows.push(items.slice(index, index + columns));
  }
  rows.forEach((rowItems, rowIndex) => {
    const layouts = rowItems.map((item, columnIndex) => {
      const innerWidth = Math.max(1, cardWidth - (padding * 2));
      const toneLabel = normalizeString(item?.toneLabel || item?.tone).toUpperCase();
      const titleWidth = Math.max(80, innerWidth - (toneLabel ? 58 : 0) - (item.markerColor?16:0));
      const titleLines = wrapReportPrintText(normalizeString(item?.title || `Item ${(rowIndex * columns) + columnIndex + 1}`), titleWidth, 11);
      const detailLines = [];
      if (normalizeString(item?.valueField || item?.valueLabel)) {
        detailLines.push(`${normalizeString(item?.valueLabel || item?.valueField || "Value")}: ${formatReportPrintValue(item?.value, normalizeString(item?.valueFormat || item?.format))}`);
      }
      if (normalizeString(item?.secondaryField || item?.secondaryLabel)) {
        detailLines.push(`${normalizeString(item?.secondaryLabel || item?.secondaryField)}: ${formatReportPrintValue(item?.secondaryValue, normalizeString(item?.secondaryFormat))}`);
      }
      const bodyLines = [
        ...detailLines.flatMap(line=>wrapReportPrintText(line,innerWidth,9).map(text=>({text}))),
        ...(String(item?.bodyMarkdown||'').trim()?buildReportPrintMarkdownLines(item.bodyMarkdown,innerWidth,9):[]),
      ];
      return {
        item,
        toneLabel,
        titleLines,
        bodyLines,
        height: Math.max(70, (padding * 2) + (titleLines.length * 14) + 5 + (bodyLines.length * 13)),
      };
    });
    const rowHeight = Math.max(...layouts.map((layout) => layout.height));
    ensureReportPrintSpace(state, rowHeight);
    const rowY = state.cursorY;
    layouts.forEach((layout, columnIndex) => {
      const item = layout.item;
      const cardX = state.contentLeft + (columnIndex * (cardWidth + gap));
      const backgroundColor = normalizeString(item?.backgroundColor) || REPORT_PRINT_THEME.cardBackground;
      const borderColor = normalizeString(item?.borderColor) || REPORT_PRINT_THEME.cardBorderColor;
      const accentColor = normalizeString(item?.textColor) || borderColor;
      pushReportPrintElement(state, buildReportPrintRectElement({
        id: `${blockId}__card_${rowIndex}_${columnIndex}`,
        kind: "rect",
        box: { x: cardX, y: rowY, width: cardWidth, height: rowHeight },
        fillColor: backgroundColor,
        strokeColor: borderColor,
        strokeWidth: 1,
        radius: REPORT_PRINT_THEME.cardRadius,
      }));
      pushReportPrintElement(state, buildReportPrintRectElement({
        id: `${blockId}__card_${rowIndex}_${columnIndex}__accent`,
        kind: "rect",
        box: { x: cardX, y: rowY, width: 3, height: rowHeight },
        fillColor: accentColor,
        radius: 2,
      }));
      let textY = rowY + padding;
      if(item.markerColor)pushReportPrintElement(state,buildReportPrintRectElement({id:`${blockId}__marker_${rowIndex}_${columnIndex}`,kind:'rect',box:{x:cardX+padding,y:textY+2,width:10,height:10},fillColor:item.markerColor}));
      layout.titleLines.forEach((line, lineIndex) => {
        pushReportPrintElement(state, buildReportPrintTextElement({
          id: `${blockId}__card_${rowIndex}_${columnIndex}__title_${lineIndex}`,
          kind: "text",
          box: { x: cardX + padding + (item.markerColor?16:0), y: textY, width: cardWidth - (padding * 2) - (layout.toneLabel ? 58 : 0) - (item.markerColor?16:0), height: 14 },
          text: line,
          fontSize: 11,
          fontWeight: "600",
          color: normalizeString(item?.textColor) || REPORT_PRINT_THEME.titleColor,
        }));
        textY += 14;
      });
      if (layout.toneLabel) {
        pushReportPrintElement(state, buildReportPrintTextElement({
          id: `${blockId}__card_${rowIndex}_${columnIndex}__tone`,
          kind: "text",
          box: { x: cardX + cardWidth - padding - 54, y: rowY + padding, width: 54, height: 12 },
          text: layout.toneLabel,
          fontSize: 8,
          fontWeight: "700",
          color: accentColor,
          align: "right",
        }));
      }
      textY += 5;
      layout.bodyLines.forEach((line, lineIndex) => {
        pushReportPrintElement(state, buildReportPrintTextElement({
          id: `${blockId}__card_${rowIndex}_${columnIndex}__body_${lineIndex}`,
          kind: "text",
          box: { x: cardX + padding, y: textY, width: cardWidth - (padding * 2), height: 13 },
          ...line,
          fontSize: 9,
          color: REPORT_PRINT_THEME.bodyColor,
        }));
        textY += 13;
      });
    });
    state.cursorY = rowY + rowHeight + gap;
  });
  finishReportPrintBlock(state);
}

function resolveReportPrintTableColumnAlign(column = {}, cell = {}) {
  const explicit = normalizeEnumValue(column?.align, ["left", "center", "right"]);
  if (explicit) {
    return explicit;
  }
  if (normalizeString(column?.kind) === "measure" || typeof cell?.value === "number") {
    return "right";
  }
  return "left";
}

function buildReportPrintDataBarRanges(block = {}) {
  const rows = Array.isArray(block?.content?.resolvedRows) ? block.content.resolvedRows : [];
  const ranges = new Map();
  rows.forEach((row) => {
    (Array.isArray(row?.cells) ? row.cells : []).forEach((cell) => {
      if (normalizeString(cell?.visualState?.kind) !== "dataBar" || typeof cell?.visualState?.value !== "number") {
        return;
      }
      const key = normalizeString(cell?.key);
      const current = ranges.get(key) || {
        min: cell.visualState.value,
        max: cell.visualState.value,
      };
      current.min = Math.min(current.min, cell.visualState.value);
      current.max = Math.max(current.max, cell.visualState.value);
      ranges.set(key, current);
    });
  });
  return ranges;
}

function resolveReportPrintTonePalette(tone = "", theme = {}) {
  const normalized = normalizeString(tone).toLowerCase();
  const bold = theme?.badgePalette === "bold";
  switch (normalized) {
    case "success":
      return { backgroundColor: bold ? "#d5f0dc" : "#eef8f0", borderColor: "#0f9960", textColor: "#0a6640" };
    case "danger":
    case "critical":
      return { backgroundColor: bold ? "#f8d0cc" : "#fdecea", borderColor: "#db3737", textColor: "#a82a2a" };
    case "warning":
      return { backgroundColor: bold ? "#ffe2a8" : "#fff5d6", borderColor: "#f5c542", textColor: "#8a5d00" };
    case "info":
      return resolveReportPrintAccentPalette(theme?.accentTone);
    case "reviewed":
      return { backgroundColor: "#eff8ff", borderColor: "#175cd3", textColor: "#175cd3" };
    case "certified":
      return { backgroundColor: "#eef8f0", borderColor: "#0f9960", textColor: "#0a6640" };
    default:
      return bold ? resolveReportPrintAccentPalette(theme?.accentTone) : { backgroundColor: "#f2f4f7", borderColor: "#d0d5dd", textColor: "#344054" };
  }
}

function resolveReportPrintTableCellText(column = {}, cell = {}) {
  return compactReportPrintSequence(formatReportPrintValue(
    cell?.displayValue !== undefined && cell?.displayValue !== null && cell?.displayValue !== ""
      ? cell.displayValue
      : cell?.value,
    normalizeString(column?.format),
  ));
}

// Layout measures and renders each cell repeatedly. This resolver lives only
// for one print build, so neither cell text nor values survive another request.
function createReportPrintTableCellTextResolver() {
  const byCell = new WeakMap();
  const byFormat = new Map();
  return (column = {}, cell = {}) => {
    const format = normalizeString(column?.format);
    const value = cell?.displayValue !== undefined && cell?.displayValue !== null && cell?.displayValue !== ""
      ? cell.displayValue
      : cell?.value;
    // Primitive values can share their final text within this print. Preserve
    // negative zero, which Map otherwise equates with zero but Intl distinguishes.
    if ((value === null || typeof value !== "object") && typeof value !== "function") {
      let values = byFormat.get(format);
      if (!values) {
        values = new Map();
        byFormat.set(format, values);
      }
      const key = Object.is(value, -0) ? negativeZeroPrintValue : value;
      if (!values.has(key)) values.set(key, resolveReportPrintTableCellText(column, cell));
      return values.get(key);
    }
    let formats = byCell.get(cell);
    if (!formats) {
      formats = new Map();
      byCell.set(cell, formats);
    }
    if (!formats.has(format)) formats.set(format, resolveReportPrintTableCellText(column, cell));
    return formats.get(format);
  };
}
const negativeZeroPrintValue = Symbol("negative zero");

function prepareReportPrintTableColumn(column, groups, index) {
  const label = normalizeString(qualifiedTableColumnLabel(column, groups)) || `Column ${index + 1}`;
  const paragraphs = label.replace(/\r\n|<br[ \t\n\f\r]*\/?>/gi, "\n").split("\n").map(normalizeReportPrintText);
  const normalizedLabel = paragraphs.join("\n");
  let longestHeaderWord = 0;
  // Match the native textwrap.Lines break points and whitespace. Keep the
  // delimiters on their tokens so width measurement and wrapping agree.
  const headerLines = paragraphs.map((paragraph) => {
    const line = paragraph.replace(/[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g, " ").replace(/^ +| +$/g, "");
    const tokens = line.match(/[^ >-]*[ >-]|[^ >-]+$/g) || [];
    for (const token of tokens) {
      longestHeaderWord = Math.max(longestHeaderWord, Array.from(trimReportPrintWrapSpace(token)).length);
    }
    return tokens;
  });
  return { ...column, label: normalizedLabel.trim() ? normalizedLabel : label, headerLines, longestHeaderWord };
}

// Size compact evidence from its displayed content rather than a fixed column count.
// Reserve room for whole header words up to the same width cap as cell text.
// Very long words still wrap within bounded columns.
function minimumReportPrintColumnWidths(state = {}, block = {}, columns = [], resolveText = resolveReportPrintTableCellText) {
  const rows = Array.isArray(block?.content?.resolvedRows) ? block.content.resolvedRows : [];
  const padding = REPORT_PRINT_THEME.tableCellPaddingX * 2;
  const cap = Math.min(128, state.contentWidth / 2);
  return columns.map((column) => {
    const key = normalizeString(column?.key);
    const longestWord = column.longestHeaderWord;
    let characters = Math.max(6, longestWord);
    rows.slice(0, 50).forEach((row) => {
      const cell = (row?.cells || []).find((entry) => normalizeString(entry?.key) === key);
      characters = Math.max(characters, resolveText(column, cell).length);
    });
    const width = characters * 9 * 0.56 + padding;
    // Give newly widened headers a whole-point minimum so rounding in the
    // wrap calculation cannot put the last character on a line of its own.
    const minimumWidth = longestWord > 12 && longestWord === characters ? Math.ceil(width) : width;
    return Math.min(cap, Math.max(44, minimumWidth));
  });
}

function buildReportPrintTableColumnLayout(state = {}, block = {}, columns = [], resolveText = resolveReportPrintTableCellText) {
  const rows = Array.isArray(block?.content?.resolvedRows) ? block.content.resolvedRows : [];
  const weights = columns.map((column) => {
    const key = normalizeString(column?.key);
    const numeric = normalizeString(column?.kind) === "measure" || rows.some((row) => {
      const cell = (Array.isArray(row?.cells) ? row.cells : []).find((entry) => normalizeString(entry?.key) === key);
      return typeof cell?.value === "number";
    });
    let longest = numeric ? Math.min(12, column.label.length) : column.label.length;
    rows.slice(0, 50).forEach((row) => {
      const cell = (Array.isArray(row?.cells) ? row.cells : []).find((entry) => normalizeString(entry?.key) === key);
      longest = Math.max(longest, resolveText(column, cell).length);
    });
    return Math.max(7, Math.min(numeric ? 18 : 30, longest));
  });
  const totalWeight = Math.max(1, weights.reduce((sum, weight) => sum + weight, 0));
  const minimumWidths = minimumReportPrintColumnWidths(state, block, columns, resolveText);
  const minimumTotal = minimumWidths.reduce((sum, width) => sum + width, 0);
  const scale = Math.min(1, state.contentWidth / Math.max(1, minimumTotal));
  const flexibleWidth = Math.max(0, state.contentWidth - minimumTotal);
  const widths = weights.map((weight, index) => minimumWidths[index] * scale + (flexibleWidth * (weight / totalWeight)));
  const offsets = [];
  widths.reduce((left, width) => {
    offsets.push(left);
    return left + width;
  }, 0);
  const headerHeight = Math.max(
    REPORT_PRINT_THEME.tableHeaderHeight,
    ...columns.map((column, index) => (
      (wrapReportPrintText(
        column.label,
        Math.max(1, widths[index] - (REPORT_PRINT_THEME.tableCellPaddingX * 2)),
        9,
        column.headerLines,
      ).length * 12) + (REPORT_PRINT_THEME.tableCellPaddingY * 2)
    )),
  );
  return { widths, offsets, headerHeight };
}

function resolveReportPrintTableRowHeight(columns = [], row = {}, widths = [], resolveText = resolveReportPrintTableCellText) {
  const cells = new Map((Array.isArray(row?.cells) ? row.cells : []).map((cell) => [normalizeString(cell?.key), cell]));
  return Math.max(
    REPORT_PRINT_THEME.tableRowHeight,
    ...columns.map((column, index) => {
      const text = resolveText(column, cells.get(normalizeString(column?.key)));
      const lines = wrapReportPrintText(
        text,
        Math.max(1, (widths[index] || 1) - (REPORT_PRINT_THEME.tableCellPaddingX * 2)),
        9,
      );
      return (Math.max(1, lines.length) * 12) + (REPORT_PRINT_THEME.tableCellPaddingY * 2);
    }),
  );
}

function renderReportPrintTableHeader(state = {}, block = {}, columns = [], rowY = 0, columnLayout = {}) {
  const widths = Array.isArray(columnLayout?.widths) ? columnLayout.widths : [];
  const offsets = Array.isArray(columnLayout?.offsets) ? columnLayout.offsets : [];
  const headerHeight = Number(columnLayout?.headerHeight) || REPORT_PRINT_THEME.tableHeaderHeight;
  pushReportPrintElement(state, buildReportPrintRectElement({
    id: `${normalizeString(block?.id || "table")}__header_bg__page_${state.currentPage?.number}`,
    kind: "rect",
    box: {
      x: state.contentLeft,
      y: rowY,
      width: state.contentWidth,
      height: headerHeight,
    },
    fillColor: REPORT_PRINT_THEME.tableHeaderBackground,
    strokeColor: REPORT_PRINT_THEME.tableBorderColor,
    strokeWidth: 1,
  }));
  columns.forEach((column, columnIndex) => {
    pushReportPrintElement(state, buildReportPrintTextElement({
      id: `${normalizeString(block?.id || "table")}__header__${normalizeString(column?.key || columnIndex)}__page_${state.currentPage?.number}`,
      kind: "text",
      box: {
        x: state.contentLeft + (offsets[columnIndex] || 0) + REPORT_PRINT_THEME.tableCellPaddingX,
        y: rowY + REPORT_PRINT_THEME.tableCellPaddingY,
        width: Math.max(1, (widths[columnIndex] || 1) - (REPORT_PRINT_THEME.tableCellPaddingX * 2)),
        height: headerHeight - (REPORT_PRINT_THEME.tableCellPaddingY * 2),
      },
      text: column.label,
      fontSize: 9,
      fontWeight: "600",
      color: REPORT_PRINT_THEME.titleColor,
      align: resolveReportPrintTableColumnAlign(column, {}),
      wrap: true,
    }));
  });
}

function renderReportPrintTableRow(state = {}, block = {}, columns = [], row = {}, rowPosition = 0, rowSequence = 0, columnLayout = {}, rowHeight = REPORT_PRINT_THEME.tableRowHeight, dataBarRanges = new Map(), resolveText = resolveReportPrintTableCellText) {
  const widths = Array.isArray(columnLayout?.widths) ? columnLayout.widths : [];
  const offsets = Array.isArray(columnLayout?.offsets) ? columnLayout.offsets : [];
  const rowKey = row._summary === true ? "summary" : `row_${normalizePositiveInteger(row?.rowIndex + 1) || rowSequence}`;
  const cellByKey = new Map(
    (Array.isArray(row?.cells) ? row.cells : [])
      .map((cell) => [normalizeString(cell?.key), cell])
      .filter(([key]) => !!key),
  );
  pushReportPrintElement(state, buildReportPrintLineElement({
    id: `${normalizeString(block?.id || "table")}__row_rule_${rowSequence}`,
    kind: "line",
    box: {
      x: state.contentLeft,
      y: rowPosition + rowHeight,
      width: state.contentWidth,
      height: 0,
    },
    strokeColor: REPORT_PRINT_THEME.tableBorderColor,
    strokeWidth: 1,
  }));
  columns.forEach((column, columnIndex) => {
    const columnKey = normalizeString(column?.key || columnIndex);
    const cell = cellByKey.get(columnKey) || null;
    const cellX = state.contentLeft + (offsets[columnIndex] || 0);
    const cellWidth = widths[columnIndex] || 1;
    const cellInnerX = cellX + REPORT_PRINT_THEME.tableCellPaddingX;
    const cellInnerY = rowPosition + REPORT_PRINT_THEME.tableCellPaddingY;
    const cellInnerWidth = Math.max(1, cellWidth - (REPORT_PRINT_THEME.tableCellPaddingX * 2));
    const cellInnerHeight = rowHeight - (REPORT_PRINT_THEME.tableCellPaddingY * 2);
    const visualState = cell?.visualState || null;
    if (["dataBar", "progressBar", "sparkBar"].includes(normalizeString(visualState?.kind)) && typeof visualState?.value === "number") {
      const range = dataBarRanges.get(columnKey) || {
        min: visualState.value,
        max: visualState.value,
      };
      const palette = Array.isArray(visualState?.palette) ? visualState.palette : [];
      const fillWidth = Math.max(0, cellInnerWidth * Math.max(0, Math.min(1, Number(visualState?.percent) || 0)));
      const normalizedVisualKind = normalizeString(visualState?.kind);
      const trackHeight = normalizedVisualKind === "progressBar"
        ? Math.max(6, Math.min(10, cellInnerHeight - 6))
        : normalizedVisualKind === "sparkBar"
          ? Math.max(10, Math.min(12, cellInnerHeight - 4))
        : cellInnerHeight;
      const trackY = normalizedVisualKind === "progressBar" || normalizedVisualKind === "sparkBar"
        ? cellInnerY + Math.max(0, (cellInnerHeight - trackHeight) / 2)
        : cellInnerY;
      const trackWidth = normalizedVisualKind === "sparkBar"
        ? Math.min(cellInnerWidth, 40)
        : cellInnerWidth;
      const trackRadius = resolveChartBarRadius(trackWidth, trackHeight);
      pushReportPrintElement(state, buildReportPrintRectElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__${normalizedVisualKind === "progressBar" ? "progress_track" : normalizedVisualKind === "sparkBar" ? "spark_track" : "bar_track"}`,
        kind: "rect",
        box: {
          x: cellInnerX,
          y: trackY,
          width: trackWidth,
          height: trackHeight,
        },
        fillColor: normalizeString(palette[0]) || REPORT_PRINT_THEME.dataBarBackground,
        radius: trackRadius,
      }));
      pushReportPrintElement(state, buildReportPrintTableCellDataBarElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__${normalizedVisualKind === "progressBar" ? "progress" : normalizedVisualKind === "sparkBar" ? "spark" : "bar"}`,
        kind: "tableCellDataBar",
        box: {
          x: cellInnerX,
          y: trackY,
          width: fillWidth > 0 ? Math.min(trackWidth, Math.max(6, normalizedVisualKind === "sparkBar" ? Math.round(trackWidth * Math.max(0, Math.min(1, Number(visualState?.percent) || 0))) : fillWidth)) : 0,
          height: trackHeight,
        },
        rowKey,
        columnKey,
        value: visualState.value,
        min: range.min,
        max: range.max,
        fillColor: normalizeString(palette[1]) || REPORT_PRINT_THEME.dataBarForeground,
        backgroundColor: normalizeString(palette[0]) || REPORT_PRINT_THEME.dataBarBackground,
      }));
    } else if (normalizeString(visualState?.kind) === "shareBar") {
      const segments = Array.isArray(visualState?.segments) ? visualState.segments : [];
      const trackRadius = Math.min(cellInnerHeight / 2, 8);
      pushReportPrintElement(state, buildReportPrintRectElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__share_track`,
        kind: "rect",
        box: {
          x: cellInnerX,
          y: cellInnerY + Math.max(0, (cellInnerHeight - 8) / 2),
          width: Math.min(cellInnerWidth, 72),
          height: 8,
        },
        fillColor: "#e5edf5",
        radius: trackRadius,
      }));
      let left = 0;
      const trackWidth = Math.min(cellInnerWidth, 72);
      segments.forEach((segment, index) => {
        const width = Math.max(0, trackWidth * Math.max(0, Math.min(1, Number(segment?.percent) || 0)));
        pushReportPrintElement(state, buildReportPrintRectElement({
          id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__share_${index}`,
          kind: "rect",
          box: {
            x: cellInnerX + left,
            y: cellInnerY + Math.max(0, (cellInnerHeight - 8) / 2),
            width,
            height: 8,
          },
          fillColor: normalizeString(segment?.color) || "#137cbd",
          radius: trackRadius,
        }));
        left += width;
      });
      pushReportPrintElement(state, buildReportPrintTableCellTextElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__share_text`,
        kind: "tableCellText",
        box: {
          x: cellInnerX + trackWidth + 8,
          y: cellInnerY,
          width: Math.max(1, cellInnerWidth - trackWidth - 8),
          height: cellInnerHeight,
        },
        rowKey,
        columnKey,
        text: segments.map((segment) => `${normalizeString(segment?.label)} ${formatReportPrintValue(Number(segment?.percent) || 0, "percentFraction")}`).join(" · "),
        align: "left",
      }));
      return;
    } else if (normalizeString(visualState?.kind) === "badge") {
      const colors = resolveReportPrintTonePalette(visualState?.tone, state.reportTheme);
      pushReportPrintElement(state, buildReportPrintTableCellBadgeElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__badge`,
        kind: "tableCellBadge",
        box: {
          x: cellInnerX,
          y: cellInnerY,
          width: Math.max(32, Math.min(cellInnerWidth, (normalizeString(visualState?.label).length * 7) + 20)),
          height: cellInnerHeight,
        },
        rowKey,
        columnKey,
        label: normalizeString(visualState?.label),
        tone: normalizeString(visualState?.tone),
        backgroundColor: normalizeString(visualState?.backgroundColor) || colors.backgroundColor,
        borderColor: normalizeString(visualState?.borderColor) || colors.borderColor,
        textColor: normalizeString(visualState?.textColor) || colors.textColor,
      }));
      return;
    } else if (["tone", "delta", "rank"].includes(normalizeString(visualState?.kind))) {
      const colors = resolveReportPrintTonePalette(visualState?.tone, state.reportTheme);
      pushReportPrintElement(state, buildReportPrintTableCellToneElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__${normalizeString(visualState?.kind) || "tone"}`,
        kind: "tableCellTone",
        box: {
          x: cellInnerX,
          y: cellInnerY,
          width: Math.max(32, Math.min(cellInnerWidth, (normalizeString(visualState?.label).length * 7) + 20)),
          height: cellInnerHeight,
        },
        rowKey,
        columnKey,
        tone: normalizeString(visualState?.tone),
        label: normalizeString(visualState?.label),
        backgroundColor: normalizeString(visualState?.backgroundColor) || colors.backgroundColor,
        borderColor: normalizeString(visualState?.borderColor) || colors.borderColor,
        textColor: normalizeString(visualState?.textColor) || colors.textColor,
      }));
      return;
    }
    const mappedIcon = column?.displayIconMap && typeof column.displayIconMap === "object"
      ? normalizeString(column.displayIconMap[String(cell?.value ?? "")])
      : "";
    const mappedIconSvg = mappedIcon ? buildReportPrintMappedIconSvg(mappedIcon) : "";
    const iconWidth = mappedIconSvg ? 14 : 0;
    if (mappedIconSvg) {
      pushReportPrintElement(state, buildReportPrintSvgElement({
        id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__icon`,
        kind: "svg",
        zIndex: 3,
        box: {
          x: cellInnerX,
          y: cellInnerY + Math.max(0, (cellInnerHeight - 12) / 2),
          width: 12,
          height: 12,
        },
        svg: mappedIconSvg,
      }));
    }
    pushReportPrintElement(state, buildReportPrintTableCellTextElement({
      id: `${normalizeString(block?.id || "table")}__${rowKey}__${columnKey}__text`,
      kind: "tableCellText",
      box: {
        x: cellInnerX + iconWidth,
        y: cellInnerY,
        width: Math.max(1, cellInnerWidth - iconWidth),
        height: cellInnerHeight,
      },
      rowKey,
      columnKey,
      text: resolveText(column, cell),
      ...(row._summary ? {fontWeight:"600"} : {}),
      ...(normalizeString(column?.format) ? { format: normalizeString(column.format) } : {}),
      align: resolveReportPrintTableColumnAlign(column, cell),
      fontSize: 9,
      wrap: true,
    }));
  });
}

// This reference belongs only to this printed table. Resolve it from the final
// fill order once, before horizontal bands are planned; never change the fill.
function withReportPrintRowReference(block, columns, rows) {
  const keys = new Set();
  const reserve = (entry) => [entry?.key, entry?.sourceKey, entry?.displayKey]
    .map((value) => normalizeString(value)).filter(Boolean).forEach((key) => keys.add(key));
  columns.forEach(reserve);
  rows.forEach((row) => (row?.cells || []).forEach(reserve));
  const prefix = "__forge_print_row_reference";
  let key = prefix;
  let suffix = 1;
  while (keys.has(key)) key = `${prefix}_${suffix++}`;
  const hasIdentity = columns.some((column) => column?.rowIdentity === true);
  const sourceColumns = hasIdentity ? columns : columns.map((column, index) => (
    index === 0 ? { ...column, rowIdentity: true } : column
  ));
  return {
    ...block,
    content: {
      ...block.content,
      columns: [{ key, label: "Row (print)", format: "id", align: "right", rowIdentity: true }, ...sourceColumns],
      resolvedRows: rows.map((row, index) => ({
        ...row,
        rowIndex: index,
        cells: [{ key, sourceKey: key, displayKey: key, value: row._summary ? null : index + 1, displayValue: row._summary ? null : index + 1 }, ...(row?.cells || [])],
      })),
    },
  };
}

// Plan each payload column exactly once. Explicit identity columns lead every
// band; unmarked legacy tables retain their original first-column anchor.
// A band always admits one payload column, even when its anchors exceed the
// width budget. The existing width allocator wraps those cells at the same font.
function partitionReportPrintTableColumns(columns, minimumWidths, contentWidth) {
  let identityIndexes = columns.flatMap((column, index) => column?.rowIdentity === true ? [index] : []);
  if (identityIndexes.length === 0) identityIndexes = [0];
  const identities = new Set(identityIndexes);
  const payloadIndexes = columns.map((_, index) => index).filter((index) => !identities.has(index));
  if (payloadIndexes.length === 0) return [columns];
  const anchorWidth = identityIndexes.reduce((sum, index) => sum + minimumWidths[index], 0);
  const groups = [];
  let payload = [];
  let width = anchorWidth;
  const appendGroup = () => groups.push([...identityIndexes, ...payload].map((index) => columns[index]));
  for (const index of payloadIndexes) {
    if (payload.length > 0 && width + minimumWidths[index] > contentWidth) {
      appendGroup();
      payload = [];
      width = anchorWidth;
    }
    payload.push(index);
    width += minimumWidths[index];
  }
  appendGroup();
  return groups;
}

function renderReportPrintTableBlock(state = {}, block = {}, {
  layoutNote = "",
  columnBand = false,
  firstRowProbe = false,
} = {}) {
  const description = normalizeString(block?.description);
  if (description && !layoutNote.includes(description)) layoutNote = [description, layoutNote].filter(Boolean).join("\n");
  const authoredColumns = Array.isArray(block?.content?.columns) ? block.content.columns : [];
  let columns = block.selection && !authoredColumns.some(column => column.key === block.selection.field)
    ? [...authoredColumns,{key:block.selection.field,label:'Selected'}] : authoredColumns;
  if (block?.content?.summaryRow) {
    const summary = {...block.content.summaryRow,_summary:true};
    // Consume once before column-band or page planning, retaining native cell
    // values and the same row-height/wrapping path as ordinary table rows.
    block = {...block,content:{...block.content,summaryRow:undefined,resolvedRows:[...(block.content.resolvedRows || []),summary]}};
  }
  let rows = Array.isArray(block?.content?.resolvedRows) ? block.content.resolvedRows : [];
  if (!columnBand && block?.runtime?.printRowReference === true && columns.length > 0 && rows.length > 0) {
    block = withReportPrintRowReference(block, columns, rows);
    columns = block.content.columns;
    rows = block.content.resolvedRows;
  }
  if (!columnBand) {
    const groups = block.content?.columnGroups || block.columnGroups || [];
    columns = columns.map((column, index) => prepareReportPrintTableColumn(column, groups, index));
  }
  block={...block,columnGroups:undefined,content:{...block.content,columnGroups:undefined}};
  const resolveText = state.resolveTableCellText;
  const minimumWidths = minimumReportPrintColumnWidths(state, block, columns, resolveText);
  if (!columnBand && rows.length > 0 && columns.length > 2 && minimumWidths.reduce((sum, width) => sum + width, 0) > state.contentWidth) {
    const groups = partitionReportPrintTableColumns(columns, minimumWidths, state.contentWidth);
    if (groups.length > 1) {
      const renderedGroups = firstRowProbe ? groups.slice(0, 1) : groups;
      renderedGroups.forEach((groupColumns, index) => {
        const title = `${resolveReportPrintBlockTitle(block)} (${index + 1}/${groups.length})`;
        renderReportPrintTableBlock(state, {
          ...block,
          id: `${block.id}__columns_${index + 1}`,
          selection: undefined,
          title,
          content: { ...block.content, title, columns: groupColumns },
        }, { layoutNote, columnBand: true, firstRowProbe });
      });
      return;
    }
  }
  const pathwayDetails = [];
  rows = rows.map((row, rowIndex) => ({
    ...row,
    cells: (row.cells || []).map((cell) => {
      const column = columns.find((entry) => entry.key === cell.key);
      if (!column) return cell;
      const text = resolveText(column, cell);
      if (!text.includes(" -> ") || text.length <= 110) return cell;
      const key = `Pathway ${rowIndex + 1}`;
      pathwayDetails.push(`${key}: ${text}`);
      return { ...cell, displayValue: `${key} (${String(cell.displayValue || cell.value).split(/->|→|â†’/).length} touchpoints; see details)` };
    }),
  }));
  if (columns.length === 0) {
    renderReportPrintSectionTitle(state, block, { layoutNote });
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "table")}__empty`,
      lines: ["No table columns are available for print."],
      color: REPORT_PRINT_THEME.warningColor,
    });
    finishReportPrintBlock(state);
    return;
  }
  if (rows.length === 0) {
    renderReportPrintSectionTitle(state, block, { layoutNote });
    renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "table")}__empty_rows`,
      lines: ["No rows are available for print."],
      color: REPORT_PRINT_THEME.mutedColor,
    });
    finishReportPrintBlock(state);
    return;
  }
  const columnLayout = buildReportPrintTableColumnLayout(state, block, columns, resolveText);
  const dataBarRanges = buildReportPrintDataBarRanges(block);
  const firstRowHeight = resolveReportPrintTableRowHeight(columns, rows[0], columnLayout.widths, resolveText);
  const headingHeight = reportPrintTitleHeight(state, block, layoutNote);
  ensureReportPrintSpace(state, headingHeight + columnLayout.headerHeight + firstRowHeight);
  renderReportPrintSectionTitle(state, block, { layoutNote });
  let rowIndex = 0;
  while (rowIndex < rows.length) {
    const nextRowHeight = resolveReportPrintTableRowHeight(columns, rows[rowIndex], columnLayout.widths, resolveText);
    ensureReportPrintSpace(state, columnLayout.headerHeight + nextRowHeight);
    const headerY = state.cursorY;
    renderReportPrintTableHeader(state, block, columns, headerY, columnLayout);
    state.cursorY += columnLayout.headerHeight;
    while (rowIndex < rows.length) {
      ensureReportPrintPage(state);
      const rowHeight = resolveReportPrintTableRowHeight(columns, rows[rowIndex], columnLayout.widths, resolveText);
      if (state.cursorY + rowHeight > state.contentBottom && state.cursorY > state.contentTop) {
        startNextReportPrintPage(state);
        renderReportPrintSectionTitle(state, { ...block, title: `${resolveReportPrintBlockTitle(block)} (continued)`, content: { ...block.content, title: `${resolveReportPrintBlockTitle(block)} (continued)` } }, { continuation: true });
        break;
      }
      renderReportPrintTableRow(
        state,
        block,
        columns,
        rows[rowIndex],
        state.cursorY,
        rowIndex,
        columnLayout,
        rowHeight,
        dataBarRanges,
        resolveText,
      );
      state.cursorY += rowHeight;
      rowIndex += 1;
      // Section pairing consumes only the first row rule. Widths and ranges
      // still use every row, exactly as the complete table does.
      if (firstRowProbe) return;
    }
  }
  if (pathwayDetails.length) {
    renderReportPrintTextSectionBlock(state, { id: `${block.id}__pathway_details`, title: `${resolveReportPrintBlockTitle(block)} - pathway details` }, pathwayDetails);
  }
  finishReportPrintBlock(state);
}

function renderReportPrintChartBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  const datasetRef = normalizeString(block?.datasetRef);
  const declared = (Array.isArray(state.reportSpec?.datasets) ? state.reportSpec.datasets : []).some(dataset => dataset?.id === datasetRef);
  const dataset = (Array.isArray(state.reportFill?.datasets) ? state.reportFill.datasets : []).find(dataset => dataset?.id === datasetRef);
  const provenance = dataset?.provenance;
  // An admitted, complete empty dataset is ordinary no-data. Missing datasets,
  // incomplete pages and producer diagnostics must retain their failure path.
  if (!block?.content?.resolvedChart?.center && block?.content?.resolvedChart?.kind !== "heatmap" && declared && block?.content?.rowCount === 0 && provenance?.hasMore === false
    && provenance?.truncated === false && Array.isArray(provenance?.diagnostics)
    && provenance.diagnostics.length === 0) {
    ensureReportPrintSpace(state, reportPrintTitleHeight(state, block, layoutNote) + REPORT_PRINT_THEME.bodyLineHeight);
    renderReportPrintSectionTitle(state, block, {layoutNote});
    renderReportPrintTextLines(state, {idPrefix: `${normalizeString(block.id)}__empty`, lines: ["No data for the selected scope."], color: REPORT_PRINT_THEME.mutedColor});
    const requestDetails=chartTooltipPrintLines(block?.content?.chartModel?.tooltip,block?.content?.resolvedChart?.tooltipEntries);
    if(requestDetails.length)renderReportPrintTextLines(state,{idPrefix:`${block.id}__tooltip_details`,lines:requestDetails,fontSize:9,lineHeight:12});
    finishReportPrintBlock(state);
    return;
  }
  const titleHeight = reportPrintTitleHeight(state, block, layoutNote);
  const continuationBlock = { ...block, title: `${resolveReportPrintBlockTitle(block)} (continued)`, content: { ...block.content, title: `${resolveReportPrintBlockTitle(block)} (continued)` } };
  const continuationTitleHeight = reportPrintTitleHeight(state, continuationBlock, layoutNote);
  const chartPages = buildReportPrintChartPages({
    chartModel: block?.content?.chartModel || block?.chartModel || {},
    resolvedChart: block?.content?.resolvedChart || null,
    rowLimit: block?.content?.rowLimit ?? block?.rowLimit ?? 0,
    width: state.contentWidth,
    maxHeight: state.contentBottom - state.contentTop - Math.max(titleHeight, continuationTitleHeight),
    firstMaxHeight: state.contentBottom - state.cursorY - titleHeight >= 180
      ? state.contentBottom - state.cursorY - titleHeight
      : state.contentBottom - state.contentTop - titleHeight - (state.sectionHeadingHeight || 0),
  });
  for (const [pageIndex, svgResult] of chartPages.entries()) {
    if(svgResult?.startNewPage && state.cursorY > state.contentTop) startNextReportPrintPage(state);
    const pageBlock = pageIndex === 0 ? block : continuationBlock;
    const pageTitleHeight = pageIndex === 0 ? titleHeight : continuationTitleHeight;
    const chartHeight = svgResult?.svg ? Math.max(120, Number(svgResult.height) || 0) : REPORT_PRINT_THEME.bodyLineHeight;
    ensureReportPrintSpace(state, pageTitleHeight + chartHeight);
    renderReportPrintSectionTitle(state, pageBlock, { layoutNote, continuation: pageIndex > 0 });
    if (!svgResult?.svg) {
      const placeholder = renderReportPrintTextLines(state, {
        idPrefix: `${normalizeString(block?.id || "chart")}__unsupported`,
        lines: [(svgResult?.diagnostics || []).some(diagnostic=>diagnostic.code==='emptyReportPrintChart')
          ? "No measurements are available for this chart in the selected scope."
          : "Chart output is not available for this ReportPrint block."],
        color: REPORT_PRINT_THEME.warningColor,
      });
      (Array.isArray(svgResult?.diagnostics) ? svgResult.diagnostics : []).forEach((diagnostic) => {
        pushReportPrintDiagnostic(state, {
          ...diagnostic,
          pageNumber: state.currentPage?.number,
          elementId: placeholder?.id,
        });
      });
      finishReportPrintBlock(state);
      return;
    }
    ensureReportPrintSpace(state, chartHeight);
    const svgElement = pushReportPrintElement(state, buildReportPrintSvgElement({
      id: `${normalizeString(block?.id || "chart")}__svg_page_${state.currentPage?.number}`,
      kind: "svg",
      box: {
        x: state.contentLeft,
        y: state.cursorY,
        width: state.contentWidth,
        height: chartHeight,
      },
      svg: svgResult.svg,
      ...(Number.isInteger(svgResult.sourceRowCount) && svgResult.sourceRowCount > 0
        && (chartPages.length > 1 || svgResult.sourceRowCount < (block?.content?.resolvedChart?.rows?.length || 0))
        ? {chartSource: {blockId: block.id, rowOffset: svgResult.sourceRowOffset || 0, rowCount: svgResult.sourceRowCount,
          ...(svgResult.sourceValueBounds ? {minValue: svgResult.sourceValueBounds.minValue, maxValue: svgResult.sourceValueBounds.maxValue} : {})}}
        : {}),
    }));
    state.cursorY += chartHeight;
    (Array.isArray(svgResult?.diagnostics) ? svgResult.diagnostics : []).forEach((diagnostic) => {
      pushReportPrintDiagnostic(state, {
        ...diagnostic,
        pageNumber: state.currentPage?.number,
        elementId: svgElement?.id,
      });
    });
    if (svgResult.labelDetails?.length) {
      renderReportPrintTextLines(state, { idPrefix: `${block.id}__labels_${pageIndex}`, lines: svgResult.labelDetails.flatMap(line=>typeof line==='string'?line:wrapReportPrintTextRuns(line.textRuns||[{text:line.text,fontWeight:line.fontWeight}],state.contentWidth,9)), fontSize: 9, lineHeight: 12 });
    }
    finishReportPrintBlock(state);
  }
  const tooltipLines=chartTooltipPrintLines(block?.content?.chartModel?.tooltip,block?.content?.resolvedChart?.tooltipEntries);
  if(tooltipLines.length) {
    renderReportPrintTextLines(state,{idPrefix:`${block.id}__tooltip_details`,lines:tooltipLines,fontSize:9,lineHeight:12});
    finishReportPrintBlock(state);
  }
}

function renderReportPrintGeoBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  const svgResult = buildReportPrintGeoSvg({
    resolvedGeo: block?.content?.resolvedGeo || null,
    width: state.contentWidth,
  });
  const titleHeight = REPORT_PRINT_THEME.titleLineHeight + (layoutNote ? REPORT_PRINT_THEME.warningLineHeight : 0) + 8;
  const geoHeight = svgResult?.svg ? Math.max(140, Number(svgResult.height) || 0) : REPORT_PRINT_THEME.bodyLineHeight;
  ensureReportPrintSpace(state, titleHeight + geoHeight);
  renderReportPrintSectionTitle(state, block, { layoutNote });
  if (!svgResult?.svg) {
    const placeholder = renderReportPrintTextLines(state, {
      idPrefix: `${normalizeString(block?.id || "geo")}__unsupported`,
      lines: ["Geo output is not available for this ReportPrint block."],
      color: REPORT_PRINT_THEME.warningColor,
    });
    (Array.isArray(svgResult?.diagnostics) ? svgResult.diagnostics : []).forEach((diagnostic) => {
      pushReportPrintDiagnostic(state, {
        ...diagnostic,
        pageNumber: state.currentPage?.number,
        elementId: placeholder?.id,
      });
    });
    finishReportPrintBlock(state);
    return;
  }
  ensureReportPrintSpace(state, geoHeight);
  const svgElement = pushReportPrintElement(state, buildReportPrintSvgElement({
    id: `${normalizeString(block?.id || "geo")}__svg_page_${state.currentPage?.number}`,
    kind: "svg",
    box: {
      x: state.contentLeft,
      y: state.cursorY,
      width: state.contentWidth,
      height: geoHeight,
    },
    svg: svgResult.svg,
  }));
  state.cursorY += geoHeight;
  (Array.isArray(svgResult?.diagnostics) ? svgResult.diagnostics : []).forEach((diagnostic) => {
    pushReportPrintDiagnostic(state, {
      ...diagnostic,
      pageNumber: state.currentPage?.number,
      elementId: svgElement?.id,
    });
  });
  if (svgResult.labelDetails?.length) {
    renderReportPrintTextLines(state, {idPrefix: `${block.id}__labels`, lines: svgResult.labelDetails, fontSize: 9, lineHeight: 12});
  }
  finishReportPrintBlock(state);
}

function renderUnsupportedReportPrintBlock(state = {}, block = {}, {
  layoutNote = "",
} = {}) {
  const kind = normalizeString(block?.kind || "block");
  renderReportPrintSectionTitle(state, block, { layoutNote });
  const placeholder = renderReportPrintTextLines(state, {
    idPrefix: `${normalizeString(block?.id || kind)}__unsupported`,
    lines: [`Unsupported ${kind} print lowering. This block remains outside the current deterministic ReportPrint subset.`],
    color: REPORT_PRINT_THEME.dangerColor,
  });
  pushReportPrintDiagnostic(state, {
    code: "unsupportedReportPrintBlock",
    severity: "warning",
    message: `ReportPrint lowering does not yet support ${kind}.`,
    pageNumber: state.currentPage?.number,
    elementId: placeholder?.id,
  });
  finishReportPrintBlock(state);
}

function renderReportPrintBlock(state = {}, block = {}, options = {}) {
  state.renderedBlockIds?.add(normalizeString(block?.id));
  const kind = normalizeString(block?.kind);
  if (kind !== "compositeBlock" && state.compositePrefix?.pending) {
    state.compositePrefix.pending = false;
  }
  switch (kind) {
    case "markdownBlock":
      renderReportPrintMarkdownBlock(state, block, options);
      return;
    case "filterBarBlock":
      renderReportPrintFilterBarBlock(state, block, options);
      return;
    case "refinementBarBlock":
      renderReportPrintRefinementBarBlock(state, block, options);
      return;
    case "kpiBlock":
      renderReportPrintKpiBlock(state, block, options);
      return;
    case "badgesBlock":
      renderReportPrintBadgesBlock(state, block, options);
      return;
    case "sectionBlock":
      renderReportPrintSectionBlock(state, block, options);
      return;
    case "compositeBlock":
      renderReportPrintCompositeBlock(state, block, options);
      return;
    case "tabGroupBlock":
      renderReportPrintTabGroupBlock(state, block, options);
      return;
    case "stepperBlock":
      renderReportPrintStepperBlock(state, block, options);
      return;
    case "infoPanelBlock":
      renderReportPrintInfoPanelBlock(state, block, options);
      return;
    case "calloutBlock":
      renderReportPrintCalloutBlock(state, block, options);
      return;
    case "kanbanBlock":
      renderReportPrintKanbanBlock(state, block, options);
      return;
    case "timelineBlock":
      renderReportPrintTimelineBlock(state, block, options);
      return;
    case "collectionBlock":
      renderReportPrintCollectionBlock(state, block, options);
      return;
    case "tableBlock":
      renderReportPrintTableBlock(state, block, options);
      return;
    case "chartBlock":
      renderReportPrintChartBlock(state, block, options);
      return;
    case "geoMapBlock":
      renderReportPrintGeoBlock(state, block, options);
      return;
    default:
      renderUnsupportedReportPrintBlock(state, block, options);
  }
}

function keepReportPrintSectionWithNext(state, blocks, index) {
  if (blocks[index]?.kind !== "sectionBlock") return;
  let probe = { ...state, pages: [], bookmarks: [], diagnostics: [], currentPage: null, currentPageIndex: null, cursorY: state.contentTop };
  let next = index;
  while (blocks[next]?.kind === "sectionBlock") {
    renderReportPrintBlock(probe, blocks[next], {});
    next += 1;
  }
  const sectionProbe = probe;
  const firstContent = next;
  // Short introductions belong with the first analytical block, rather than
  // allowing a section title and its context to strand on the previous page.
  for (let introductions = 0; introductions < 2 && blocks[next]?.kind === "markdownBlock"; introductions += 1) {
    const candidate = { ...probe, pages: [], bookmarks: [], diagnostics: [], currentPage: null, currentPageIndex: null };
    moveToReportPrintPage(candidate, 0);
    candidate.cursorY = probe.cursorY;
    renderReportPrintBlock(candidate, blocks[next], {});
    if (candidate.currentPageIndex > 0 || candidate.cursorY - candidate.contentTop > (state.contentBottom - state.contentTop) / 3) break;
    probe = candidate;
    next += 1;
  }
  if (!blocks[next]) {probe = sectionProbe; next = firstContent;}
  const headingHeight = probe.cursorY - probe.contentTop;
  state.sectionHeadingHeight = Math.max(state.sectionHeadingHeight || 0, headingHeight);
  if (!blocks[next]) return;
  const contentProbe = { ...probe, sectionHeadingHeight: headingHeight, pages: [], bookmarks: [], diagnostics: [], currentPage: null, currentPageIndex: null, cursorY: state.contentTop };
  if (blocks[next].kind === "tableBlock") {
    renderReportPrintTableBlock(contentProbe, blocks[next], { firstRowProbe: true });
  } else {
    renderReportPrintBlock(contentProbe, blocks[next], {});
  }
  const firstPageElements = contentProbe.pages[0]?.elements || [];
  const firstContentHeight = Math.max(0, ...firstPageElements.map((element) => element.box.y + element.box.height - state.contentTop));
  const firstRowRule = firstPageElements.find(element => element.id.includes("__row_rule_0"));
  const chartType = normalizeString(blocks[next]?.content?.chartModel?.type || blocks[next]?.chartModel?.type).toLowerCase();
  const paginatedChart = blocks[next].kind === "chartBlock" && ["horizontal_bar", "funnel_bar"].includes(chartType) && contentProbe.pages.length > 1;
  const contentHeight = blocks[next].kind === "tableBlock" && firstRowRule
    ? firstRowRule.box.y - state.contentTop
    : paginatedChart ? Math.min(reportPrintTitleHeight(state, blocks[next]) + 180, firstContentHeight) : firstContentHeight;
  ensureReportPrintSpace(state, Math.min(state.contentBottom - state.contentTop, headingHeight + contentHeight));
}

export function buildReportPrintFromReportFill({
  reportSpec = null,
  reportFill = null,
  pageGeometry = DEFAULT_REPORT_PRINT_PAGE_GEOMETRY,
} = {}) {
  if (
    !isPlainObject(reportSpec)
    || !isPlainObject(reportFill)
    || normalizeString(reportSpec?.kind) !== "reportSpec"
    || normalizeString(reportFill?.kind) !== "reportFill"
  ) {
    return null;
  }
  const state = buildReportPrintLayoutState(reportSpec, reportFill, pageGeometry);
  if (!state) {
    return null;
  }
  state.resolveTableCellText = createReportPrintTableCellTextResolver();
  const orderedBlocks = buildOrderedReportFillBlocks(reportSpec, reportFill, state.visibleBlockIds);
  let pendingRow = [];
  let pendingSpan = 0;
  const flushPendingRow = () => {
    if (pendingRow.length === 0) {
      return;
    }
    renderReportPrintGridRow(state, pendingRow);
    pendingRow = [];
    pendingSpan = 0;
  };
  for (let index = 0; index < orderedBlocks.length; index += 1) {
    const block = orderedBlocks[index];
    const blockId = normalizeString(block?.id);
    const span = resolveResponsiveReportPrintSpan(
      state,
      block,
      resolveReportLayoutSpan(state.layoutSpanByBlockId.get(blockId)),
    );
    if (span >= REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
      keepReportPrintSectionWithNext(state, orderedBlocks, index);
      renderReportPrintBlock(state, block, {});
      if (block.kind !== "sectionBlock") state.sectionHeadingHeight = 0;
      continue;
    }
    if (pendingRow.length > 0 && (pendingSpan + span) > REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
    }
    pendingRow.push({ block, span });
    pendingSpan += span;
    if (pendingSpan >= REPORT_LAYOUT_GRID_COLUMNS) {
      flushPendingRow();
    }
  }
  flushPendingRow();
  if (state.pages.length === 0) {
    startNextReportPrintPage(state);
    renderReportPrintTextLines(state, {
      idPrefix: "report_print_empty",
      lines: ["No print-ready blocks were produced."],
      color: REPORT_PRINT_THEME.warningColor,
    });
  }
  return buildReportPrintArtifact({
    reportSpec,
    reportFill,
    title: reportSpec?.title,
    pageGeometry: state.geometry,
    pages: state.pages,
    bookmarks: state.bookmarks,
    diagnostics: state.diagnostics,
    visibleBlockIds: [...state.renderedBlockIds],
  });
}

export function buildReportPrintArtifact({
  reportSpec = null,
  reportFill = null,
  title = "",
  pageGeometry = DEFAULT_REPORT_PRINT_PAGE_GEOMETRY,
  pages = [],
  bookmarks = [],
  diagnostics = [],
  visibleBlockIds = undefined,
} = {}) {
  if (
    !isPlainObject(reportSpec)
    || !isPlainObject(reportFill)
    || normalizeString(reportSpec.kind) !== "reportSpec"
    || normalizeString(reportFill.kind) !== "reportFill"
  ) {
    return null;
  }
  if (visibleBlockIds !== undefined) {
    const known = new Set((reportFill.blocks || []).map(block => block.id));
    if (!Array.isArray(visibleBlockIds) || new Set(visibleBlockIds).size !== visibleBlockIds.length
      || visibleBlockIds.some(id => typeof id !== "string" || !id.trim() || !known.has(id))) return null;
  }
  const specVersion = normalizePositiveInteger(reportSpec.version);
  const fillVersion = normalizePositiveInteger(reportFill.version);
  const fillSpecVersion = normalizePositiveInteger(reportFill.specVersion);
  const specHash = buildReportSpecHash(reportSpec);
  const recordedSpecHash = normalizeString(reportFill.specHash);
  const fillHash = buildReportFillHash(reportFill);
  const normalizedSource = normalizeSource(reportFill.source || reportSpec.source);
  const normalizedTitle = normalizeString(title || reportSpec.title);
  const normalizedGeometry = buildReportPrintPageGeometry(pageGeometry);
  const normalizedPages = Array.isArray(pages) ? pages.map((page) => buildReportPrintPage(page)) : null;
  const normalizedBookmarks = Array.isArray(bookmarks) ? bookmarks.map((bookmark) => buildReportPrintBookmark(bookmark)) : null;
  const normalizedDiagnostics = Array.isArray(diagnostics) ? diagnostics.map((entry) => buildReportPrintDiagnostic(entry)) : null;
  const specSource = normalizeSource(reportSpec.source);
  const fillSource = normalizeSource(reportFill.source);
  if (
    specVersion == null
    || fillVersion == null
    || fillSpecVersion == null
    || fillSpecVersion !== specVersion
    || !specHash
    || !recordedSpecHash
    || recordedSpecHash !== specHash
    || !normalizedSource
    || !normalizedTitle
    || !normalizedGeometry
    || !normalizedPages
    || normalizedPages.length === 0
    || normalizedPages.some((page) => !page)
    || !normalizedBookmarks
    || normalizedBookmarks.some((bookmark) => !bookmark)
    || !normalizedDiagnostics
    || normalizedDiagnostics.some((entry) => !entry)
  ) {
    return null;
  }
  if (
    specSource
    && fillSource
    && stableSerialize(specSource) !== stableSerialize(fillSource)
  ) {
    return null;
  }
  return {
    version: 1,
    kind: "reportPrint",
    specVersion,
    specHash,
    fillVersion,
    fillHash,
    source: cloneValue(normalizedSource),
    title: normalizedTitle,
    ...(visibleBlockIds !== undefined ? {visibleBlockIds: [...visibleBlockIds]} : {}),
    pageGeometry: normalizedGeometry,
    pages: normalizedPages.map((page) => cloneValue(page)),
    bookmarks: normalizedBookmarks.map((bookmark) => cloneValue(bookmark)),
    diagnostics: normalizedDiagnostics.map((entry) => cloneValue(entry)),
  };
}
