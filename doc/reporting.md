# Forge Reporting

This is the canonical guide for Forge reports, report-builder authoring, inline
reports, and legacy dashboard compatibility. It replaces the former report
builder, report primitive, and dashboard implementation-plan
documents.

Forge has one reporting runtime:

1. workspace metadata or inline content declares data sources and presentation
2. dashboard metadata, when used, is adapted to canonical report primitives
3. `ReportDocument` is lowered to `ReportSpec`
4. resolved datasets produce `ReportFill`
5. web, mobile, and PDF render from the same resolved content contract

This document covers:

- architecture and ownership boundaries
- report-builder configuration
- canonical report primitives
- inline and progressively assembled reports
- legacy dashboard conversion
- persistence, execution, export, and UI events
- cross-surface verification expectations

See [compound runtime visibility](report-runtime-visibility.md) for composing
independent block conditions consistently across screen and print output.

## Tabbed preview readiness

A tab group with explicit section and block membership loads the selected
section's datasets, including nested blocks and comparison measures. For
example, a trend tab can display daily rows before the user opens a detail
tab. Changing tabs reuses matching reads within the current report run.
Changing identity, filters, revision or run invalidates those results.

A section preview supplies the runtime with the active blocks and the tab
rail. Missing active inputs keep the preview pending. Completed empty inputs
show the normal no-data state. Full report print and export still require
all declared inputs. An incomplete dependency graph retains full report
loading and validation.

## Inline preview cancellation

The builder passes an AbortSignal to primary-row connector requests as well as
its dataset fan-out. A replacement request, disabled preview, or unmount cancels
obsolete row work. Ordinary rerenders retain the active request; React Strict
Mode effect replay restarts work cancelled by cleanup. Cancelled responses cannot
replace the current result or trigger a deferred-cache retry. Cancellation does
not extend resource authority or change the report's requested filters.

## Server dataset execution

The Go report engine executes datasets serially by default. A host with a
concurrency-safe `ResourceDatasetExecutor` can set
`reporting.Options.ResourceDatasetConcurrency` (for example, `4`) to fetch
independent datasets concurrently. The engine caps this at eight workers and
keeps pagination within each dataset sequential. Authored report metadata cannot
change the host's concurrency limit.

A failed fetch cancels sibling work and prevents partial report publication.
The engine retains each dataset's exact descriptor and request, checks the
resource lease around fetches, and revalidates the original resource and dependency
pins before releasing the completed report. Parallel execution does not extend
an authorization lease or cache a permission decision across report operations.

## Architecture And Ownership

Forge owns generic reporting behavior:

- report contracts and validation
- dataset-to-block resolution
- report-builder layout and interaction
- dashboard-to-report conversion
- web, iOS, Android, and PDF rendering
- generic host contracts for execution, persistence, export, and events

The host application owns runtime concerns:

- authentication and effective user identity
- data-source execution and authorization propagation
- database or file-backed report persistence
- artifact storage and downloadable URLs
- browser, mobile, and embedded-shell integration

The workspace owns domain metadata:

- registered data sources and human-readable labels
- presets and preset descriptions
- report families, windows, and workflow semantics
- field types, formats, icons, colors, and lookup behavior
- domain-specific filters, actions, copy, and policy

Forge and its hosts must not infer business meaning from field names or carry
workspace-specific branches. Invalid metadata produces diagnostics rather than
silent fallback behavior.

## Reporting Surfaces

### Report builder

Hosts that already own a native `report-document-v1` definition can embed the
generic `ReportBlockDesigner` from `forge/components`. It accepts authored
`blocks`, explicit dataset/field options, and an `onChange(nextBlocks)` callback;
the host owns persistence, authorization, revision checks, and datasource
execution. The compact editor currently handles table, chart, KPI, and Markdown
blocks through Forge's report model builders. Other block kinds remain visible
and read-only, never silently dropped or converted.

`dashboard.reportBuilder` is the metadata-driven authoring surface. It uses the
same data-source fetch, dialog lookup, window form, chart, table, and report
runtime contracts as the rest of Forge.

Typical layout:

- measure and dimension selection
- chart/table result surface
- unified filter groups
- authored report blocks on a shared 12-column grid

Minimal configuration:

```yaml
kind: dashboard.reportBuilder
id: reportBuilder
title: Report Builder
dataSourceRef: projects
reportBuilder:
  unifiedFamilyRows: true
  measures:
    - id: cost
      key: cost
      label: Cost
      format: currency
      default: true
      paramPath: measures.cost
  dimensions:
    - id: date
      key: date
      label: Date
      chartAxis: true
      default: true
      paramPath: dimensions.date
  result:
    chartCreationMode: explicit
    defaultMode: table
    viewModes: [table, chart]
    pageSize: 50
  request:
    autoFetch: true
    timeoutMs: 300000
```

Builder selections persist under `windowForm`. Requests are shaped from
explicit metadata paths; transcript text and field-name heuristics are not
request inputs.

#### Persistent filters in a hosted report

A hosted list-page report can set `filterPresentation: pinned-left` to keep its
filters beside the report. The shared Filter card is 360 pixels wide and
stacks above the results when the report container narrows. The date range
stays in the page header, Actions stays in the toolbar, and section tabs stick
while results scroll.

```yaml
reportBuilder:
  filterPresentation: pinned-left
  filterSidebar:
    controls:
      - id: audienceType
        appearance: options
      - id: channels
        appearance: options
        allLabel: All channels
        emptyHint: Leave all channels unchecked to include every channel.
      - id: segmentMatching
        appearance: select
        placeholder: Choose match mode
    summaryBlockIds: [reportTotals]
```

Use existing filter IDs for `controls`. Plain single-value and multivalue
options use the shared radio and checkbox controls. `select` uses the shared
dropdown. The targeting drawer runs each existing native picker in place.
When both directions resolve to the same multi-select picker and inputs,
choose values once and cycle each admitted value through Included, Excluded,
and clear. Direction-specific pickers keep their own choices and validation
inside the same drawer. Both directions use one Apply targeting action.
Existing rules can be paused, resumed or removed. Cancel discards the draft
and restores focus to its trigger.
Reset all resets the filters while retaining the date range. Reports that
require explicit refresh keep the Apply filters action.

`summaryBlockIds` places admitted top-level report blocks once above the tabs
while preserving their authored section and data bindings. These blocks are
part of every section's data plan and stay visible during section reads for the
same report scope. Place a composite totals panel here by referencing its ID.

The [report section filters example](../src/demos/theme/ReportSectionFiltersPreview.jsx)
shows the persistent layout with synthetic choices and targeting.

### Unified predicates

Use `predicates` with optional `predicateGroups` to declare filters once.
Forge lowers them to the static and dynamic filter structures used by request
mapping, lookup hydration, persistence, and the live filter UI.

```yaml
reportBuilder:
  predicateGroups:
    - id: inventory
      label: Inventory

  predicates:
    - id: dateRange
      label: Date Range
      kind: dateRange
      required: true
      startParamPath: filters.from
      endParamPath: filters.to
      prefill:
        start: from
        end: to

    - id: publisher
      label: Publisher
      group: inventory
      dialogId: publisherPicker
      valueSelector: publisherId
      labelSelector: publisherName
      include:
        paramPath: filters.includePublisherId
      exclude:
        paramPath: filters.excludePublisherId
```

Lowering rules:

- `pinned: true` and date ranges become static filters
- pinned value filters use an explicit `default` without coercion, including typed arrays for multiple selections; `null` clears the default and is omitted from requests
- when a value filter has no explicit default, options marked `default: true` seed the selection
- include/exclude predicates become directional dynamic filters
- neutral predicates use the `scope` bucket unless another bucket is declared
- group membership produces unified filter families
- lookup, dialog, selector, manual-entry, and prefill metadata pass through
- explicit declarations with the same ids take precedence during migration

### Saved reports and presets

Presets are workspace-owned, read-only starters. Saved reports are user-owned
records persisted by the host and gated by effective authenticated user id.
Opening a preset materializes an editable report document; saving creates a
user report rather than mutating the preset.

All sources normalize to the same execution contract:

- `preset`
- saved `report`
- `inline`

Execution and export should accept a source kind plus source identity and
runtime filters instead of exposing separate preset-specific operations.

  ### Workspace report groups

A workspace may organize any number of report families with
`forge.reporting.group` assets under its configured reporting root. Groups are
presentation and routing metadata only; they do not grant data access or let a
client select a server implementation.

```yaml
kind: forge.reporting.group
id: deliveryReports
label: Activity reports # `title` is accepted as an authoring alias
description: Optional catalog copy
icon: chart
order: 20
visibility: visible
builderRef: activityBuilder
catalogRef: ./definitions.json
definitionRef: activityCatalog
catalogDataSourceRef: activity_catalog
definitionDataSourceRef: activity_definition
presetRefs: [activity_overview]
definitionRefs: [overview, detail]
```

`id`, `label` (or `title`), and `builderRef` are required. `description`,
`icon`, `order`, `visibility`, `catalogRef`, `definitionRef`,
`catalogDataSourceRef`, `definitionDataSourceRef`, `presetRefs`, and
`definitionRefs` are optional. The data-source refs name workspace sources that
list authorized rows and resolve one authorized definition respectively; Forge
does not interpret their domain payloads. Builder and preset references are validated
against the same immutable registry snapshot. Definition references remain
opaque because the owning workspace server authorizes and resolves its own
definition catalog. `catalogRef` is resolved relative to the group asset and
must remain inside the configured workspace after symlink evaluation. Inline
`catalog`, `reports`, `definition`, `definitions`, and `fieldCatalog` payloads
are rejected; authorized rows must cross the workspace data-source boundary.

### Inline reports

Inline reports are one-off, progressively assembled reports. The compiler
supports two grammars:

- `report-document-v1`: canonical report primitives
- `dashboard-v1`: legacy dashboard blocks converted to report primitives

Inline datasets accept rows, JSON payloads, or CSV payloads. Materialized data
is already resolved, so its report does not require a Run action. A
`workspaceRef` declaration is resolved through the host `fetchDataset`
boundary and receives the current authorization context.

Canonical example:

```json
{
  "scope": "order-2680567",
  "id": "activity-brief",
  "grammar": "report-document-v1",
  "status": "committed",
  "source": {
    "title": "Activity Brief",
    "datasets": [
      {
        "id": "activity",
        "kind": "workspaceRef",
        "dataSourceRef": "activity_rows",
        "request": { "orderId": 2680567 }
      }
    ],
    "blocks": [
      {
        "id": "activityTable",
        "kind": "tableBlock",
        "title": "Activity",
        "datasetRef": "activity",
        "columns": [
          { "key": "channel", "label": "Channel" },
          { "key": "cost", "label": "Cost", "format": "currency" }
        ]
      }
    ]
  }
}
```

Progressive assembly may add data sources and blocks over several fenced
fragments as long as they share a scope and report id. Only `committed` or
`ready` definitions open in the builder. Static dataset ids use canonical
lowercase letters, numbers, and underscores.

Inline reports with only registered workspace references can be promoted to
saved reports. Reports containing materialized datasets must first map those
datasets to registered workspace data sources; persistence must not silently
turn ephemeral data into a reusable report definition.

## Core Model

The report builder uses a structured model first.

Authors select:

- a dataset
- fields from that dataset
- optional filters or refinement controls
- optional text templates layered on top of resolved data

This keeps:

- field validation
- dataset compatibility checks
- semantic/model-aware authoring
- export/runtime consistency

Text templates are a presentation layer over already-resolved content, not the
source of truth for data selection.

## Dashboard conversion

Dashboard conversion lowers dashboard metadata to the primitives in this
document before runtime rendering. No dashboard-only visual block is embedded
inside a ReportDocument. This guarantees that adapted reports use the same
resolved content model on web, iOS, Android, and PDF.

The adapter also returns conversion metadata alongside the authored blocks:

- `dataSourceRefs`: live workspace sources required by the report
- `datasetFieldHints`: inferred dimension and measure roles for static imports
- `filterDefinitions`: dashboard-authored filter control definitions
- `interactionBindings`: filter, selection, visibility, and action provenance
- `diagnostics`: structured conversion errors for unknown or rejected content

Each adapted block also carries a normalized `runtime` contract. Forge applies
its `filterBindings`, `selectionBindings`, and `visibleWhen` generically on web,
iOS, Android, and while resolving export content. A `dashboardSelect` action
becomes a generic `select` action; any other workspace-authored handler becomes
a `host` action dispatched through the host runtime. These contracts preserve
the source dashboard behavior without making Forge own workspace datasource
configuration, handler implementations, or persistence.

## Report Persistence Boundary

Forge does not own database or workspace bootstrapping.

Forge's responsibility is:

- authored report contracts
- runtime rendering
- export artifacts
- host service contracts for save, list, lifecycle, and export actions

Host/runtime responsibility is:

- choosing whether persistence is file-backed, SQL-backed, or another store
- resolving environment variables, secrets, and workspace defaults
- instantiating report storage only at the host runtime boundary

In the current Agently integration, that persistence wiring belongs in
`agently-core`, not in Forge. Forge should only consume the already-resolved
host services or backend contracts it is given.

## Layout Model

Report document layout uses a shared internal `12`-column grid.

That grid is the source of truth for:

- web authoring layout
- runtime report layout
- PDF print layout
- responsive/mobile reflow decisions

Current friendly width presets:

- `Full` = `12/12`
- `Two-thirds` = `8/12`
- `Half` = `6/12`
- `Third` = `4/12`
- `Quarter` = `3/12`

Older authored payloads that still use legacy `size: "half"` remain valid and
are normalized onto the same span model.

## Theme Tokens

The report builder now supports a constrained document theme model rather than
raw CSS.

Current supported document theme fields:

- `theme.accentTone`
- `theme.badgePalette`

Supported `accentTone` values:

- `blue`
- `green`
- `amber`
- `rose`
- `slate`

Supported `badgePalette` values:

- `soft`
- `bold`

Current usage:

- runtime KPI accent bars
- default/info callout + info-panel accents
- runtime status/badge pill styling
- print/export tone pill styling

Theme tokens are intentionally small and opinionated:

- they are metadata, not arbitrary CSS
- they preserve safe defaults when omitted
- they can influence runtime and PDF together from the same report contract

## Primitive Kinds

Current authored report block kinds:

- `markdownBlock`
- `filterBarBlock`
- `refinementBarBlock`
- `kpiBlock`
- `badgesBlock`
- `chartBlock`
- `tableBlock`
- `geoMapBlock`
- `sectionBlock`
- `tabGroupBlock`
- `compositeBlock`
- `stepperBlock`
- `infoPanelBlock`
- `calloutBlock`
- `kanbanBlock`
- `timelineBlock`
- `collectionBlock`

## `markdownBlock`

Purpose:

- reader-facing narrative
- summary, context, caveats, next steps

Authoring fields:

- `title`
- `markdown`
- optional `datasetRef`

Runtime behavior:

- markdown is resolved into `content.markdown`
- macros can reference runtime data
- runtime and PDF print consume the resolved markdown, not the raw template

Supported macro style:

- absolute dataset macros like `${primary.entries}`
- dataset-source macros like `${project_activity_report.entries}`
- relative row macros like `${row.category}` when a dataset is bound
- formatter helpers like `${fmt.compact(primary.entries)}`

## `filterBarBlock`

Purpose:

- place and curate the report filter surface inside the authored report

Authoring fields:

- `title`
- `paramIds`
- optional `datasetRef`
- optional `mode`
- optional `placement`
- optional `groupOrder`
- optional `visibleGroups`
- optional `collapsedGroups`

Canonical print/PDF summaries resolve selected values through declared scope
option labels using typed identity: numeric `1` and string `"1"` remain distinct.
Multiple selections print in option declaration order; unmapped values retain
their raw display instead of disappearing. Empty multiple selection retains the
existing `All` summary. Choice metadata missing from a fill can be read from the
matching reportSpec scope parameter; selected values remain those of the fill.

Supported `mode` values:

- `baseline`
- `unified`

Supported `placement` values:

- `inherit`
- `inline`
- `rail-left`
- `hidden`

### Filter Bar Ownership

`filterBarBlock` is no longer the source of truth for which filters exist in the
workspace.

Instead:

- workspace metadata defines available static filters and unified filter families
- `filterBarBlock` controls how that surface is presented in the authored report

That means the block acts as a placement/presentation primitive, not a legacy
filter inventory picker.

### Filter Group Semantics

`visibleGroups`

- controls which groups are shown
- can include both baseline scope params like `dateRange` and unified family ids
  like `inventory`, `location`, or `data`

`groupOrder`

- controls display order in the live surface
- also controls emitted ordering in `reportFill` / `reportPrint`

`collapsedGroups`

- controls which groups start collapsed in the interactive runtime surface
- does not remove them from export; it only affects initial interactive state

`paramIds`

- retained for backward compatibility
- derived from visible baseline/static groups where possible
- older authored documents that only carry `paramIds` still remain valid

Runtime behavior:

- `content.params` contains bound scope/static filter values
- `content.criteria` contains active unified targeting/include/exclude rows when
  unified filter mode is enabled by workspace metadata

Export behavior:

- PDF prints both `params` and unified `criteria`

## `refinementBarBlock`

Purpose:

- show live keep/exclude/drill refinements layered over baseline filters

Authoring fields:

- `title`
- `actionKinds`
- `emptyLabel`

Runtime behavior:

- `content.refinements` is resolved from current runtime refinement state

## `kpiBlock`

Purpose:

- show one resolved row as a card, a markdown body, or both

Authoring fields:

- `title`
- `datasetRef`
- `valueField`
- `valueLabel`
- optional `valueFormat`
- optional `secondaryField`
- optional `secondaryLabel`
- optional `secondaryFormat`
- optional `secondaryDisplayKey`
- optional `secondaryDisplayValueMap`
- optional `description`
- optional `tone`
- optional `emptyLabel`
- optional `rowSelector`
- optional `presentationMode`
- optional `bodyFormat`
- optional `bodyTemplate`

Supported KPI and collection value formats:

- `number`: locale-aware full value with standard digit grouping and up to five fractional digits
- `number5`: locale-aware full value with standard digit grouping and exactly five fractional digits
- `compact` or `compactNumber`: abbreviated magnitude such as `126.3B`
- `currency`
- `percent`
- `percentFraction`

KPI `valueFormat` and `secondaryFormat` accept `number0` for grouped whole
numbers and `number1` for grouped numbers with exactly one decimal place,
including a trailing zero. For example, `1234.26` displays as `1,234` or
`1,234.3`, while `0` displays as `0` or `0.0`. These display formats preserve
source precision in ReportFill and native XLSX numeric cells. Null values keep
the existing unavailable presentation.

KPI `valueFormat` and `secondaryFormat` also accept `date`. They reuse the
calendar-date formatter for date-only and timestamp strings (for example,
`2040-02-29T00:00:00Z` displays as `Feb 29, 2040`). This changes display only:
fill datasets and typed workbook source values retain the original strings.
Null dates retain the authored unavailable state; invalid source strings are
not coerced to a date. Unknown formats remain invalid.

Interactive report tables honor the declared column format in both dashboard and
document appearances: `currency` displays whole units and `currency2` displays
two fractional digits. Numeric source and workbook values retain their precision.
The shared `DashboardTableContent` accepts an optional `formatValue(value, format,
locale, options)` callback; the report runtime supplies its existing native value
formatter for plain cells, explicit cell visuals, mobile records and review tables.
Without a callback, legacy dashboard table currency keeps its two-decimal default.
Explicit 48–111px compact dashboard columns use proportional inline cell padding
to retain readable content space. Normal and unspecified widths keep their existing
padding; document tables retain their own presentation recipe.

### KPI Resolution

KPI data is resolved structurally first:

1. pick the assigned dataset
2. choose the row using `rowSelector`
3. resolve `valueField` and `secondaryField`
4. build resolved content
5. optionally render a markdown body from that resolved content

Supported `rowSelector` values:

- `firstrow`
- `maxbyvalue`
- `minbyvalue`

Supported `presentationMode` values:

- `card`
- `body`
- `both`

Supported `bodyFormat` values:

- `markdown`

### KPI Macro Context

Relative macros:

- `${value}`
- `${valueLabel}`
- `${secondaryValue}`
- `${secondaryLabel}`
- `${row.fieldName}`
- `${dataset.id}`
- `${dataset.label}`
- `${dataset.dataSourceRef}`

Absolute dataset macros:

- `${primary.entries}`
- `${ProjectSnapshot.entries}`
- `${project_activity_report.entries}`
- `${primary.row.category}`

Dataset alias matching is case-tolerant for common authored forms and also
accepts friendly aliases derived from dataset ids / datasource refs such as
`ProjectActivityReport`.

Formatter helpers:

- `${fmt.compact(row.entries)}`
- `${fmt.compactNumber(primary.entries)}`
- `${fmt.currency(row.cost)}`
- `${fmt.percent(row.completionRate)}`
- `${fmt.percentFraction(row.completionRate)}`
- `${fmt.number(row.recordCount)}`

Legacy formatter helper retained:

- `${format(row.entries,compactNumber)}`

### KPI Rendering Modes

`card`

- big value
- optional secondary label/value row
- no markdown body

`body`

- markdown body only
- if no body content resolves, runtime/print fall back to a simple value line

`both`

- card first
- markdown body below it

## `badgesBlock`

Purpose:

- compact pill-style status/readout group

Authoring fields:

- `title`
- `datasetRef`
- `items[]`

Each item can bind:

- `label`
- `valueField`
- optional `displayKey`
- optional `displayValueMap`
- optional `format`
- optional `tone`

## `sectionBlock`

Purpose:

- start a named authored report section
- establish a visible navigation anchor for a later tab group

Authoring fields:

- `title`
- optional `subtitle`
- optional `description`
- `navigationLabel`

Runtime behavior:

- sections split the authored runtime into named views
- if no explicit tab group exists, multiple sections still produce section tabs

## `tabGroupBlock`

Purpose:

- explicitly control section-tab navigation order and default section

Authoring fields:

- `title`
- `sectionIds[]`
- optional `defaultSectionId`
- optional `includeUnlistedSections`; defaults to `true`

Runtime behavior:

- tabs are metadata-driven over existing `sectionBlock`s
- `includeUnlistedSections: false` makes `sectionIds` authoritative and excludes the implicit overview and other unlisted sections
- the block is presentation/navigation only; it does not own child content
- print/export flattens sections in authored order and does not render a tab UI

## `compositeBlock`

Purpose:

- group existing authored blocks into one titled panel

Authoring fields:

- `title`
- optional `description`
- optional `layout`: `stack` or `responsiveGrid`
- optional `runtime`: `desktopColumns` (1–6), `tabletColumns` (1–3), `mobileColumns` (1–3), and `minColumnWidth` for browser grid sizing
- `childBlockIds[]`

Runtime behavior:

- child blocks render inside the grouped panel once
- grouped child blocks are suppressed from the top-level document flow
- omitted `layout` preserves the legacy child-span behavior (which stacks children without authored spans); explicit `stack` forces one full-width child per row
- `responsiveGrid` defaults to three columns above 960px, two columns from 641px through 960px, and one column at 640px or below; explicit runtime column counts override those defaults, subject to `minColumnWidth`
- print/export lowers the grouped children inside the composite panel in order
- print/export lowers unweighted `responsiveGrid` deterministically as three equal columns; browser column counts do not change that print layout
- optional `runtime.childWeights` supplies shared screen and print proportions, keyed by every child block ID; see [proportional report groups](report-composite-layout.md). For a pair of equal chart panels, use two weights of `1`. `runtime.minColumnWidth` controls when these weighted tracks stack on both surfaces

## `collectionBlock`

Purpose:

- repeated card/list presentation from dataset rows

Authoring fields:

- `title`
- `datasetRef`
- `itemTitleField`
- optional `itemTitleLabel`
- optional `valueField`
- optional `valueLabel`
- optional `valueFormat`
- optional `secondaryField`
- optional `secondaryLabel`
- optional `secondaryFormat`
- optional `description`
- optional `emptyLabel`
- `layout`
- `columns`
- `rowLimit`
- optional `bodyTemplate`

Runtime behavior:

- resolves rows in order from the assigned dataset
- supports markdown body templates per repeated item
- export preserves item order and resolved text

## `chartBlock`

Purpose:

- resolved visualization from a selected dataset

Authoring fields:

- `title`
- `datasetRef`
- `chartSpec`
- `chartModel`

Current chart authoring coverage includes:

- grouped and direct cartesian series
- category pie/donut series
- [two-set overlap](two-set-overlap.md), including opt-in labeled region lists with matching UI, paginated PDF and editable XLSX source values
- per-series render type overrides
- per-series axis assignment
- per-series stack groups
- per-series data label rules via `dataLabels`
- per-series conditional point/bar colors via `pointColorMode`
- canonical chart annotations

Supported per-series options in `chartSpec.seriesOptions`:

- `type`
- `axis`
- `stackId`
- `dataLabels`
- `pointColorMode`
- `positiveColor` and `negativeColor` (optional colors for `bySign`)

Supported `dataLabels` values:

- `auto`
- `always`
- `none`

Supported `pointColorMode` values:

- `series`
- `bySign`

For a signed bar, declare the mode and either or both colors on its measure:

```json
{
  "type": "horizontal_bar",
  "xField": "category",
  "yFields": ["change"],
  "preserveCategoryOrder": true,
  "seriesOptions": {
    "change": {
      "pointColorMode": "bySign",
      "positiveColor": "#123456",
      "negativeColor": "#654321"
    }
  }
}
```

The independently invented rows `A: 12`, `B: -7`, `C: 0` retain their
labels, numeric values, signs and declared order. Positive horizontal bars extend
right of zero and negative bars extend left. These options change color only;
they do not reverse axes, negate values or create a stack.

Each omitted color retains its existing positive or negative default independently.
Without either option, UI theme roles retain their green/red fallbacks; canonical
print/PDF and native XLSX retain green `#0f9960` and red `#db3737`.
Use six-digit hex colors for matching browser, print/PDF and XLSX output.
The options use the existing series-color string contract and are copied to
`chartModel.series.values[]` during lowering. They have no effect in `series`
mode. Explicit category colors retain precedence. Zero and missing-value behavior
is unchanged: the browser omits zero-area bars, print uses its neutral zero mark,
and native Excel uses the nonnegative series fill and keeps missing cells blank.
XLSX stores a positive series fill and an editable negative-fill extension, so
changing a source cell across zero retains sign-dependent coloring.

Runtime behavior:

- `content.resolvedChart` is deterministic chart payload for runtime/print/export

## `tableBlock`

Purpose:

- resolved grid/table from a selected dataset

Authoring fields:

- `title`
- `datasetRef`
- `columns[]`
- `summaryRow` (optional `{datasetRef, label?}`)
- `runtime.quickFilter` (optional boolean, enabled only when `true`)

Plain `tableBlock` authors can set `runtime.quickFilter: true` to expose the
existing shared table search. For example, a service-usage evidence table can
filter its already-returned rows by a displayed date or category. Omission keeps
the existing plain-table behavior; hierarchical and pivot tables retain their
existing search behavior. This local presentation filter does not issue a source
query, change authorization, or search unloaded pages. It reuses the shared table's
page reset and empty/recovery behavior. The setting survives report-document
normalization and lowering into the runtime ReportSpec.

A `summaryRow` binds one complete row from an **existing report dataset** to
this table's columns. It does not sum visible detail rows or issue an aggregation
query. Repeated tables and KPIs share one declared summary dataset within an
execution; binding the row does not add a second read of that same dataset.
For example:

```json
{"id":"observations","kind":"tableBlock","datasetRef":"details",
 "columns":[{"key":"day","label":"Date","format":"date"},
            {"key":"count","label":"Count","format":"number"}],
 "summaryRow":{"datasetRef":"summary","label":"Grand Total"}}
```

The summary uses each column's existing key/source/display mappings and native
formatters. An optional `label` replaces the first column with plain text, even
when that column ordinarily formats dates, IDs or links. With no label, its
source value is used. Genuine zero and null values retain their normal cell
semantics. [The neutral runnable data example](examples/report-table-summary.json)
intentionally gives the summary a different value from the detail-row sum.

The footer stays outside detail sorting, quick filtering, row counts, selection
and paging. It describes the summary dataset's declared scope, including when the
detail table displays a partial page. Author the appropriate scope on that
existing dataset. A missing, failed, partial, empty or multirow summary is omitted
with a distinct block-scoped diagnostic; other source errors retain their causes.
The framework does not pick an arbitrary row or fabricate zero. Table exports
require a usable bound summary. CSV, editable table XLSX and print include it;
raw dataset XLSX sheets retain the original source rows. Rendering/exporting an
already complete fill uses its existing resolved summary with no producer read.
A fresh or stateless selected-table execution must retrieve both its detail and
summary dependencies; compared with an unbound table, this can add one source
read. A host that deliberately reexecutes exports for fresh authorization/data
retains that behavior. This feature adds no cross-operation data cache or
authority reuse. The XLSX table filter
excludes the footer. `BuildTableSnapshot`, which receives only detail rows,
requires full report execution for summary-bound tables.

Runtime behavior:

- `content.resolvedRows` contains resolved cells
- optional cell visuals include:
  - badges
  - tone
  - data bars
  - progress bars
  - stacked share bars
  - delta chips
  - rank chips
  - spark bars

### Printed table row identity

An authored table column may set `rowIdentity: true`. All marked columns lead
every horizontal continuation band in authored order. Without a print row
reference, mark the complete composite key needed to identify a row.

For wide composite keys, a table may opt into `runtime.printRowReference: true`.
Print adds a clearly labeled `Row (print)` ordinal, numbered 1 through N from the
complete, already filtered and ordered table. It repeats with the marked readable
anchors in every band and keeps its number across vertical pages. Keep all
business-key columns in the table, but mark only the readable anchors, such as
a group ID and item label. The remaining key fields and metrics print once
in their respective bands. The ordinal connects those bands within this printed
table only. It is not a persisted business ID and restarts for each table.

The generated column and cells exist only in print layout. Source, ReportFill,
screen columns, CSV, XLSX, filtering, ordering, and dataset requests are unchanged.
Unmarked tables retain their first-column anchor, including in row-reference
mode. With the option absent, all legacy print behavior is unchanged.

Bands are planned once, including when an identity set is wider than the page;
the existing layout wraps cells without reducing the font or discarding columns.
Table row density is unchanged.

### Table Visual Kinds

Current authored `cellVisual.kind` values:

- `dataBar`
- `progressBar`
- `shareBar`
- `delta`
- `rank`
- `badge`
- `tone`

`dataBar`

- full-width in-cell quantitative bar
- uses `valueField`
- supports `range`
- supports `palette`

`progressBar`

- compact horizontal progress treatment
- uses `valueField`
- supports `range`
- supports `palette`

`shareBar`

- stacked share treatment across multiple measure fields
- uses `segments[]`
- each segment supports `valueField`, optional `label`, optional `color`

`delta`

- signed change chip for a single measure
- uses `valueField`
- optional `positiveIsGood: false`

`rank`

- dense-rank chip for a single numeric measure
- uses `valueField`

`badge` / `tone`

- rule-driven pill styles for categorical values
- support optional authored `label`
- support optional authored `tone`
- support optional authored `color` / `background`

### Table Visual State

Resolved runtime/export state uses one canonical `visualState` model:

- bar-family visuals resolve numeric `value`, `percent`, and `palette`
- share bars resolve `segments[]`
- pill-family visuals resolve `tone`, `label`, and optional explicit colors

That same resolved state is used by:

- hosted runtime
- authored runtime preview
- PDF print lowering

## `geoMapBlock`

Purpose:

- resolved geographic summary from a selected dataset

Authoring fields:

- `title`
- `datasetRef`
- `geo`

Runtime behavior:

- `content.resolvedGeo` drives runtime and export rendering
- Set `geo.shape: world` and `geo.presentation: ranking` for a map with the
  full country ranking at its right. The ranking keeps eight rows in view
  before scrolling and moves below the map in narrow columns. The legend and
  zoom controls share the map footer.
- Hover a country or focus its native SVG row to inspect the reported value.
  Press Escape to dismiss the tooltip. The shared tooltip draws a single border.
  At higher zoom levels, use the arrow
  keys on the map to pan. Use Reset map to restore the starting view.
- The ranking uses the report's resolved rows and metric format. When the
  author supplies no palette, the interactive view uses the shared chart
  series color across the map, legend and bars. See the country distribution
  in the Analytical document example for the runnable pattern.

## `stepperBlock`

Purpose:

- ordered process, journey, or explainer steps

Authoring fields:

- `title`
- optional `description`
- `steps[]`

Each step supports:

- `title`
- `body`
- optional `tone`

## `infoPanelBlock`

Purpose:

- framed explainer panel with optional eyebrow and tone

Authoring fields:

- `title`
- optional `eyebrow`
- optional `description`
- optional `tone`
- `body`

## `calloutBlock`

Purpose:

- business callout / alert / launch update with a stronger visual frame

Authoring fields:

- `title`
- optional `icon`
- optional `description`
- optional `tone`
- optional `badges[]`
- `body`

## `kanbanBlock`

Purpose:

- pipeline / stage board for authored business workflow summaries

Authoring fields:

- `title`
- optional `description`
- `columns[]`

Each column supports:

- `title`
- optional `tone`
- `cards[]`

Each card supports:

- `title`
- optional `body`
- optional `badge`
- optional `tone`

## `timelineBlock`

Purpose:

- milestone / event timeline

Authoring fields:

- `title`
- optional `description`
- `events[]`

Each event supports:

- `date`
- `title`
- optional `body`
- optional `badge`
- optional `tone`

## Unified Filters

Workspace metadata can enable a unified report-surface filter mode via:

- `reportSurfaceFilterMode: unified`

When enabled:

- web runtime shows active metadata-defined targeting/filter rows on the report
  surface
- `reportFill.filterBarBlock.content.criteria` carries those same resolved rows
- `reportPrint` includes them in PDF output

This keeps the same visible criteria model across:

- authored runtime preview
- hosted report runtime
- exported PDF

## Request Mapping

The request compiler follows authored param paths directly.

Current behavior:

- static filters write to the configured `startParamPath`, `endParamPath`, or
  `paramPath`
- dynamic filter groups write to each filter's configured `paramPath`
- measure and dimension selections write to their configured `paramPath`
  values when present, otherwise to canonical `measures.*` / `dimensions.*`
  locations

Important constraint:

- the builder does **not** synthesize extra snake_case, camelCase, or lowercase
  alias keys just because a related path exists elsewhere

That means request shape should be treated as metadata-driven:

- if a workspace needs `filters.order_id`, configure that exact `paramPath`
- if a workspace needs `filters.groupIds`, configure that exact `paramPath`
- if both are genuinely required, author both explicitly in workspace metadata

This avoids fallback alias behavior leaking into the canonical report-builder
request contract.

## Dataset Scope And Relative Windows

Published datasets can reuse one datasource with independent local scope. The
supported modes are `inherit`, `append`, `override`, and `exclude`. An
`override` still carries inherited entity and categorical values, then replaces
the configured local request paths.

Published date dimensions may own their chart tick formatting. Forge preserves
the optional `tickFormat` while deriving column and chart field catalogs and
copies it to the generated chart `xAxis`:

```yaml
dataSources:
  - id: daily_activity
    dataSourceRef: dailyActivitySource
    dimensions:
      - id: eventDate
        key: eventDate
        label: Date
        chartAxis: true
        tickFormat: MMM d
```

Use `relativeDateRange` for reusable calendar windows:

```yaml
scope:
  mode: override
  relativeDateRange:
    preset: yesterday
    startParamPath: filters.From
    endParamPath: filters.To
```

Supported presets are `today`, `yesterday`, `last3Days`, `last7Days`, and
`last30Days` (plus `3d`, `7d`, and `30d` aliases). Dates are resolved when the
report request is compiled, so saved presets do not contain stale calendar
dates. The explicit paths keep request casing and backend contracts entirely
metadata-driven.

For broader semantic time expressions, use `startExpression` and
`endExpression` instead of `preset`:

```yaml
relativeDateRange:
  startExpression: 6 days ago in UTC
  endExpression: today in UTC
  startParamPath: filters.From
  endParamPath: filters.To
```

Narrative and KPI markdown also support dynamic time macros:

- `${time.today}`
- `${time.yesterday}`
- `${time.last7Days.start}` / `${time.last7Days.end}`
- `${timeAt("2 days ago in UTC")}`
- `${timeAt("50 hours ahead", "dateTime")}`

## Markdown Rendering

Runtime markdown rendering is intentionally lightweight.

Supported behavior:

- headings
- paragraphs
- simple list handling
- block quotes
- inline emphasis for common authoring patterns

PDF export lowers markdown to plain text for deterministic print output.

## Macro Resolution Notes

Macros are a presentation layer, not a query-definition layer.

Current behavior:

- unresolved macros collapse to an empty string
- missing values render as `—` when they flow through value formatting helpers
- body-only KPI blocks without resolved body content fall back to a simple
  value line in runtime and print/export

Authoring guidance:

- prefer formatter helpers for user-visible numeric output
- prefer dataset-qualified macros in narrative blocks when multiple datasets
  are in play

## PDF Text Safety

The PDF renderer uses core PDF fonts such as Helvetica. Those fonts do not
reliably support all Unicode punctuation.

Before export, unsupported punctuation is normalized to ASCII-safe text, for
example:

- `·` -> ` - `
- smart quotes -> plain quotes
- en/em dashes -> `-`

This avoids mojibake such as `Â·` in exported PDFs.

## Recommended Authoring Guidance

Prefer:

- structured field binding for data selection
- markdown templates for reader-facing presentation
- formatter helpers for user-visible numeric output

Avoid:

- making raw macros the primary data-selection mechanism
- embedding HTML as the primary body format

The intended hybrid model is:

1. resolve dataset + row + fields structurally
2. produce a resolved content object
3. render card, body, or both from that resolved content

## Legacy Dashboard Compatibility

The dashboard grammar remains supported for existing metadata and inline
content, but it is not a second report runtime. Use
`adaptDashboardToReportDocument()` to convert dashboard metadata into the
canonical primitives above.

The adapter accepts:

- `dashboard.summary`
- `dashboard.kpiTable`
- `dashboard.compare`
- `dashboard.timeline`
- `dashboard.composition`
- `dashboard.dimensions`
- `dashboard.geoMap`
- `dashboard.status`
- `dashboard.filters`
- `dashboard.feed`
- `dashboard.table`
- `dashboard.report`
- `dashboard.detail`, including recursive children
- `dashboard.messages`
- `dashboard.badges`

Conversion preserves source order, 12-column layout, data-source references,
field-role hints, filter definitions, interactions, visibility conditions, and
nested groups. Unknown kinds produce structured diagnostics and are never
silently discarded.

For a direct KPI table, declare units in the column metadata. For example,
`{key: "completionRate", label: "Completion", format: "percent"}` displays a
numeric value already expressed in percentage points. Use `percentFraction`
when the producer supplies a ratio. String column names use the default value
formatter.

Legacy dashboard UI commands remain available for compatibility:

- discovery: `ui.dashboard.capabilities`, `ui.dashboard.listDemos`,
  `ui.dashboard.getDemo`
- opening and export: `ui.dashboard.openDemo`, `ui.dashboard.exportHtml`,
  `ui.dashboard.exportFromContainer`, `ui.dashboard.exportWindow`
- state: `ui.dashboard.filter.set`, `ui.dashboard.filter.clear`,
  `ui.dashboard.selection.set`, `ui.dashboard.selection.clear`,
  `ui.dashboard.state.get`, `ui.dashboard.state.reset`
- demo artifacts: `ui.dashboard.listDemoArtifacts`,
  `ui.dashboard.generateDemoArtifacts`

New work should prefer `report-document-v1`. Use `dashboard-v1` when importing
or progressively replacing existing dashboard metadata.

## Execution, Export, And Events

Execution resolves registered workspace data sources with explicit runtime
filters and produces `ReportFill`. Materialized inline data skips execution
because its fill is already present.

PDF export uses `ReportSpec`, `ReportFill`, and `ReportPrint` together. The
backend request kind is `reportExportRequest`; the source contract identifies
the originating preset, saved payload, saved view, published snapshot, or
inline artifact. A successful export returns an artifact identity and a
downloadable target whose filename and content type match the exported format.

Set `targetOverrides.web.dashboard.reportBuilder.workbookDownload` to
`{title: Projects, titleField: projectName, includeDateRange: true}`
to start one XLSX download when the requested workbook is ready. The optional
form field supplies a saved name. The browser sanitizes that name and appends
the applied date or date range locally. Changing the selection cancels the
pending download. A stalled job offers a retry after two minutes. History,
individual table exports and reports without this setting retain manual download.

Interactive controls are runtime-only unless their state affects report
content. PDF renders tab contents as report sections rather than printing the
tab selector itself. Charts, table visuals, themes, severity colors, number
formats, and resolved filter values must be derived from the same report
content model on screen and in export.

Forge emits report lifecycle events through
`builderContext.handlers.reportEvents.emit`:

- `report.run_start` when an executable report run begins
- `report.run` after the current run succeeds
- `report.export_start` before the export request is submitted
- `report.export_complete` after export succeeds with an artifact id

The event envelope includes `windowId`, `windowKey`, and `conversationId`.
Event detail includes the report name/id, normalized source kind
(`preset`, `report`, or `inline`), effective filters and refinements, and the
run/export identifiers available at that stage. Successful run events include
`runId`, status, and row count. Successful export events include `jobId`,
`artifactId`, format, and target URL when the host artifact service provides
one.

Materialized inline reports do not emit run events because no execution is
needed, but their exports use the same export lifecycle with
`sourceKind: "inline"`.

Event delivery is best-effort: a missing or failing event handler never blocks
report execution or export. The host owns event timestamps, storage, querying,
and authorization. Forge owns the generic event shape and emission points;
workspace metadata may add domain context without introducing domain-specific
Forge logic.

## Verification

Changes to reporting should be verified at the narrowest relevant layers:

- model and validation tests for authored blocks, filters, and request mapping
- runtime tests for dataset resolution, macros, tables, charts, and actions
- adapter tests covering every accepted dashboard kind
- inline compiler tests for JSON, CSV, workspace references, and promotion
- PDF tests for every primitive, formatting, page layout, and visual parity
- browser checks for authoring, drag/drop, execution, import/export, and file
  download
- iOS and Android checks for primitive support, responsive reflow, and native
  tab behavior
- host integration checks for authenticated data access, user-scoped saved
  reports, artifact download, and event propagation

For workspace-specific report families, run the same critical scenarios in the
development UI and the embedded host. A development-only render is not
sufficient evidence of integration parity.

## Inline report transactions

An inline report is assembled from fenced messages; it does not require a
registered workspace window. For uploaded data, read the actual attachment before
choosing measures or emitting datasets. Label fabricated examples as synthetic.
Do not mix dashboard-v1 block shapes with report-document-v1 block shapes.

The following complete transaction uses synthetic data:

```forge-data
{"version":2,"scope":"support_example","reportRef":"support_weekly","id":"weekly_rows","sequence":1,"format":"json","mode":"replace","data":[{"week":"2026-09-01","completed":12},{"week":"2026-09-08","completed":18}]}
```

```forge-report
{"version":1,"scope":"support_example","id":"support_weekly","sequence":2,"mode":"start","grammar":"dashboard-v1","title":"Support activity — synthetic example","blocks":[{"id":"week_filter","kind":"dashboard.filters","title":"Week","items":[{"id":"week","field":"week","label":"Week","options":[{"label":"September 1","value":"2026-09-01"},{"label":"September 8","value":"2026-09-08"}]}]},{"id":"weekly_detail","kind":"dashboard.table","title":"Weekly detail","dataSourceRef":"weekly_rows","filterBindings":{"week":"week"},"columns":[{"key":"week","label":"Week"},{"key":"completed","label":"Completed"}]}]}
```

```forge-report
{"version":1,"scope":"support_example","id":"support_weekly","sequence":3,"mode":"commit"}
```

Keep `scope` stable, `forge-data.reportRef` equal to `forge-report.id`, and each
block's `dataSourceRef` equal to a dataset ID. Sequences increase across the data,
start, and commit frames. An inline filter uses `dashboard.filters.items`; every
affected block needs top-level `filterBindings`. A visible control alone does not
filter rows. After a committed report, prefer a complete replacement with a new
report ID/scope unless the host explicitly supports continued assembly.

PDF export availability depends on the host reporting/export configuration.
Rendering a fence successfully does not prove that data was read correctly,
filters work, or exports match the current scope: test those actions separately.

## Executing a report in a workspace window

Hosted report execution is a separate route from inline fences. The host registers
a window whose content uses `kind: dashboard.reportBuilder`, a datasource, and a
`reportBuilderRef`. It supplies parameters such as scoped IDs and dates through
the [window parameter contract](window-parameter-passing.md).

For authored reports, `executeOnOpen: true` requires an execution identity and
authored report blocks, for example a `reportStarterId` selecting a catalog preset
with `documentPatch.blocks`. A plain exploratory builder without authored blocks
can open at Ready to run instead. Historical reopening restores state rather than
blindly rerunning an old command.

Report materialization and export can fetch datasources independently of the
visible table's `onFetch` hook. Apply authoritative filtering in the datasource
backend so rendering and export use the same scope. Do not use a UI-only filter
to imply the backend excluded rows. Agently's opt-in inline fixture filtering is
covered in [Datasource backends](data-source.md#parameterized-inline-fixtures-agently-host).

The host owns chat/workspace placement, maximization, and restoration. A generated
inline report should not be described as a registered workspace window.

### Embed a live report inside an ordinary window tab

`dashboard.reportRuntime` can bind a workspace-authored `reportSpec` to existing
window datasource signals. This does not create a report builder, execute SQL,
or require an Advanced Reporting subscription. Normal Forge fetch/authorization
and date/parameter invalidation remain responsible for data loading.

```yaml
kind: dashboard.reportRuntime
dataSourceRef: collection_overview
dashboard:
  reportRuntime:
    presentationMode: report
    sectionPresentation: stack
    showContextSummary: false
    datasetBindings:
      summary: {selector: '0.summary'}
      trend: {selector: '0.trend'}
    reportSpec: $import(report.yaml)
```

Each binding accepts `dataSourceRef` (defaults to the surrounding datasource),
`scope: collection|metrics`, and an optional selector. An object becomes one row;
a missing value becomes an empty dataset. Loading/error states suppress previous
rows so a pending scope change cannot display the previous collection's values.
The containing tab should supply a normal `dataStateBoundary` with Retry.

Use `sectionPresentation: stack` for an overview page that shows all report
sections together; the default remains `tabs`. Compiled chart blocks need both
the authored `chartSpec` and its native `chartModel`. Ordinary UI tabs, forms and
window links can surround this embedded report.

Charts may declare `showLegend: false` in `chartSpec` to hide static series or
category legends in the browser, PDF and XLSX. The canonical `chartModel` retains
the boolean. Omission and `true` preserve existing behavior; axis labels, native
series selectors, chart/table controls and exported data remain available. This
setting does not hide geographic or heatmap color scales.

Runtime panel appearance is controlled by shared classes and
`--forge-report-panel-{radius,background,shadow,padding,gap}` tokens in workspace
styles. Product-specific values belong in the workspace theme, not React styles.

Table blocks support `formattingRules` for conditional cell or row classes. Numeric
`between` ranges are inclusive; missing/blank numbers never match numeric rules.
Rules can overlap; use workspace stylesheet ordering to give urgent classes priority.

```yaml
formattingRules:
  - field: daysRemaining
    operator: between
    values: [0, 7]
    target: cell
    className: example-value-warning
```

For whole-row highlighting, use `target: row` and a workspace row class such as
`example-row-warning`. Keep thresholds in metadata and colors in semantic CSS tokens.

### Explicit MCP argument projection

A datasource `backend` with `kind: mcp_tool` may declare `args`, mapping exact
transport argument paths to `inputs.*` selectors over its pinned-merged logical request. This
uses the existing datasource selector and dotted indexed-argument machinery;
service, method and exact component identity remain fixed admitted metadata.
Both ordinary MCP tools and pinned component calls use the same projection.
Absent or empty `args` keeps existing pass-through behavior.

```yaml
selectors:
  data: data
  dataInfo: .
backend:
  kind: mcp_tool
  service: authorized-producer
  method: compose
  mcpRequest:
    queryPath: query
    hasMorePath: hasMore
  args:
    cubes.0.filters: inputs.query.filters
  pinned:
    sql: SELECT * FROM cube(1) UNION ALL SELECT * FROM cube(2) LIMIT 100
    cubes.1.inheritFrom: 1
```

The example is a neutral declaration, not a deployed producer. Component-owned
producers also require their admitted exact `component` pin. Report requests
remain typed logical queries under `query`; scope edits still change
`query.filters`. Only mapped arguments and authored pinned values reach the
producer. Logical request metadata exclusions apply before projection, so an
alias cannot forward an excluded credential field. Admission and cache input
identity continue to use the logical request. A projection change invalidates
cached results. Exact pinned targets override a mapping; overlapping parent and
child targets or conflicting object/array shapes fail before dispatch. Indexed
segments use canonical nonnegative integers no larger than 4095.

A missing selector omits its target. Explicit null, false, zero and empty arrays
remain present and typed. Producer-required inputs must still be declared and
validated by the datasource/producer contract; omission does not synthesize a
scope, credential or default. Author mappings only for inputs the producer
actually accepts.

Unlike row-concatenating composite calls, this single-tool path preserves the
producer envelope. `dataInfo: .` retains columns and `hasMore`, `complete`,
`truncated`, `limit` and `offset` when present, including false and zero. A tail
page can have `hasMore: false` while remaining `truncated: true`; it must not be
represented as a complete report. The current native compose request accepts
`cubes` and `sql`; pagination comes from the validated SQL literals. This example
does not apply report `limit`/`offset` dynamically. Dynamic report pagination
requires an explicit producer pagination contract, not extra undeclared tool
arguments or `completeResult: true`.

For single-tool `args`, missing selectors are omitted; existing composite
`MCPCall.Args` retains its historical null-for-missing behavior. Metadata-named
targets are excluded again after projection. Indexed paths can create null gaps
in sparse arrays; the producer validates whether its input allows those gaps.

### Rows from a scoped fanout

Use `resultRows` for a child tool that returns an array of objects. Each
row can read `item.*` from the selected seed and `result.*` from the child.
Disable the datasource cache when the seed must check current access on every
request. Bind the child identity from the seed. Project only the intended fields.

```yaml
cache: {enabled: false}
backend:
  kind: mcp_fanout
  fanout:
    seed: {service: directory, method: visible, args: {id: inputs.requested}}
    itemsSelector: data
    call: {service: analytics, method: rows, args: {filters.ids.0: item.id}}
    resultRows: data
    fieldMap: {owner: item.id, label: result.key}
```

An empty seed issues no child calls. A missing `item.*` argument fails
before dispatch for that item. An empty child array is a valid result.
Malformed rows and upstream failures fail the read. Use `fieldMap` with
this mode and omit key, list and value-set selection options.

### Conditional KPI comparisons

`kpiBlock.secondaryVisibleWhen` accepts the existing report runtime condition
object, such as `{source: "filters", field: "periodMode", equals: "completed"}`.
It is evaluated against the materialized report scope, using the same condition
semantics as block visibility. A false condition omits the secondary value, label,
format and trend together from the canonical fill; the browser, PDF and XLSX consume
that resolved fill. Primary values and sparklines retain their existing behavior.
An absent condition preserves comparisons. Keep source-specific conditions and
parameter domains in authored assets. Combine this with an explicitly committed
preset binding when the source treats manual periods differently from named ones;
endpoint lengths do not identify the user's selected period.

### Calendar-backed bound scope drafts

Canonical date-range scope parameters can opt into the existing `datePresets`
declaration. The native bound window reuses shared draft/apply host controls,
calendar loading and resolution; legacy declarations retain the immediate
bound-window control path through the same reporting and datasource engine.
The declared preset selection travels with endpoints in the applied request,
including when manual dates equal a named range. See
[calendar-backed report date drafts](report-date-presets.md#canonical-bound-windows)
for declaration, binding, reset, optional-clear and export semantics.


## Namespace report catalogs

A `dashboard.reportCatalog` window lists authorized report resources from the namespace in its window URI. Set `reportCatalog.namespace` to select another namespace explicitly. A producer can offer a context tab by declaring the report parameter and its window input bindings.

```yaml
reportCatalog:
  namespace: records
  scope:
    key: collection
    label: Current collection
    parameters: [selectedCollection]
```

Here the tab sends `{"namespace":"records","scope":{"key":"collection","value":"western"}}` to `reporting:list_reports` when the window parameter `selectedCollection` is `"western"`. Each report publishes its eligible values under `reportSpec.scope.params`, for example `{"id":"collection","value":["western","central"]}`. An authored report can supply `reportDocument.scope.params` when the compiled specification has no scope declaration. Matching uses JSON scalar types and accepts any shared array member. An undeclared parameter does not match. Authorization is still checked by the provider.

Consume `nextCursor` even when a scoped page has zero matches. Subsequent requests use the same namespace, search and scope. A filter change starts a new search. Send scope filters in the named `scope` object. The report tool rejects unrecognized selector fields.

Open and run use the report's current publisher and resource reference. Editing requires a producer-declared `builderWindow`, `builderWindowByRef`, or `defaultBuilderWindow`. Duplicating from the catalog requests a personal copy from the owning service.
