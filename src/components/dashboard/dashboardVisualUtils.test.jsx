import assert from "node:assert/strict";

import React from "react";
import { formatDashboardValue } from "./dashboardUtils.js";
import { renderToStaticMarkup } from "react-dom/server";

import {
  formatDashboardTableCellText,
  renderDashboardTableCell,
  renderExplicitReportTableCellVisual,
} from "./dashboardVisualUtils.jsx";

assert.equal(formatDashboardTableCellText(11.03573785, {}, { format: "currency" }, "en-US"), "$11.04");
assert.equal(formatDashboardTableCellText(11.03573785, {}, { format: "compactNumber" }, "en-US"), "11");
for (const [value, whole, cents] of [[130.4, "$130", "$130.40"], [-70.2, "-$70", "-$70.20"], [0, "$0", "$0.00"]]) {
  assert.equal(formatDashboardTableCellText(value, {}, {format:"currency"}, "en-US", formatDashboardValue), whole);
  assert.equal(formatDashboardTableCellText(value, {}, {format:"currency2"}, "en-US", formatDashboardValue), cents);
  assert.equal(formatDashboardTableCellText(value, {}, {format:"currency"}, "en-US"), cents);
}

const badgeHtml = renderToStaticMarkup(
  renderExplicitReportTableCellVisual(
    "Display",
    { channelV2: "Display" },
    {
      key: "channelV2",
      label: "Channel",
      cellVisual: {
        kind: "badge",
        rules: [
          { value: "Display", tone: "info", label: "Display" },
        ],
      },
    },
    "en-US",
  ),
);

assert.ok(badgeHtml.includes("forge-dashboard-table-cell-visual"));
assert.ok(badgeHtml.includes("forge-dashboard-table-cell-visual--badge"));
assert.ok(badgeHtml.includes("forge-dashboard-table-cell-visual--info"));
assert.ok(badgeHtml.includes("data-visual-kind=\"badge\""));
assert.ok(badgeHtml.includes("data-visual-tone=\"info\""));
assert.ok(badgeHtml.includes('data-forge-status="info"'));
assert.ok(!badgeHtml.includes('border:1px solid'));
assert.ok(badgeHtml.includes("Display"));

const toneHtml = renderToStaticMarkup(
  renderExplicitReportTableCellVisual(
    "watch",
    { pacing: "watch" },
    {
      key: "pacing",
      label: "Pacing",
      cellVisual: {
        kind: "tone",
        rules: [
          { value: "watch", tone: "warning", label: "Watch" },
        ],
      },
    },
    "en-US",
  ),
);

assert.ok(toneHtml.includes("forge-dashboard-table-cell-visual--tone"));
assert.ok(toneHtml.includes("forge-dashboard-table-cell-visual--warning"));
assert.ok(toneHtml.includes("data-visual-kind=\"tone\""));
assert.ok(toneHtml.includes("Watch"));
assert.ok(toneHtml.includes("--forge-status-warning-background"));
assert.ok(toneHtml.includes("--forge-status-warning-foreground"));

const customBadgeHtml = renderToStaticMarkup(
  renderExplicitReportTableCellVisual(
    "healthy",
    { status: "healthy" },
    {
      key: "status",
      label: "Status",
      cellVisual: {
        kind: "badge",
        rules: [
          { value: "healthy", tone: "success", label: "Healthy", color: "#0f4c81", background: "#d9f2ff" },
        ],
      },
    },
    "en-US",
  ),
);

assert.ok(customBadgeHtml.includes("#d9f2ff"));
assert.ok(customBadgeHtml.includes("#0f4c81"));

const dataBarHtml = renderToStaticMarkup(
  renderExplicitReportTableCellVisual(
    240,
    { spend: 240 },
    {
      key: "spend",
      label: "Spend",
      cellVisual: {
        kind: "dataBar",
        valueField: "spend",
        palette: ["#dbeafe", "#2563eb"],
      },
      cellVisualRuntime: {
        range: { min: 120, max: 240 },
      },
    },
    "en-US",
  ),
);

assert.ok(dataBarHtml.includes("forge-dashboard-table-cell-visual--data-bar"));
assert.ok(dataBarHtml.includes("data-visual-kind=\"dataBar\""));
assert.ok(dataBarHtml.includes("240"));
assert.equal((dataBarHtml.match(/border-radius:999px/g)||[]).length,2,"Both track and fill have pill ends");

const plainTextHtml = renderToStaticMarkup(
  React.createElement("div", null, renderDashboardTableCell("Plain", {}, { key: "label", label: "Label" }, "en-US")),
);

assert.ok(plainTextHtml.includes("forge-dashboard-table-cell-text"));
assert.ok(plainTextHtml.includes("Plain"));

const statusHtml = renderToStaticMarkup(
  renderDashboardTableCell("on_track", {status: "on_track"}, {key: "status", label: "Status"}, "en-US"),
);
assert.ok(statusHtml.includes('class="forge-status-chip"'));
assert.ok(statusHtml.includes('data-forge-status="success"'));
assert.ok(statusHtml.includes('on track'));
assert.ok(!statusHtml.includes('border:1px solid'));

const linkedStatusHtml = renderToStaticMarkup(renderDashboardTableCell(
  "Ready for review",
  {id: 7},
  {key: "state", label: "Review Status", link: {kind: "external", hrefTemplate: "https://example.test/records/{{id}}"}},
  "en-US",
));
assert.ok(linkedStatusHtml.includes('href="https://example.test/records/7"'));
assert.ok(linkedStatusHtml.includes('data-forge-status="neutral"'));
assert.ok(linkedStatusHtml.includes('Ready for review'));

console.log("dashboardVisualUtils ✓ exposes stable classes for explicit table visuals while preserving plain-text fallback rendering");
