# One section model for screen and print

An exclusive report tab group (`includeUnlistedSections: false`) uses each
section's explicit `blockIds` as membership. The report layout controls order
within that membership; placing a KPI before its section heading in the flat
layout does not remove the KPI from its section.

`src/reporting/reportSections.js` is the shared pure model used by ReportRuntime
and ReportPrint. The previous dashboard import remains as a compatibility
re-export. Legacy sections without explicit membership keep position-based
inference. Unlisted blocks remain excluded, and hidden/composite child blocks
are not emitted twice.

A regression fixture deliberately places a KPI before its section heading.
It verifies the KPI belongs to the screen section, prints after the heading,
retains its sparkline, and excludes an unlisted narrative. All examples use
independently authored synthetic data. Browser visual acceptance remains separate.

## Filter control ownership

In an exclusive tab group, `sectionBlock.blockIds` owns filter bars as well as
content, including controls nested in composite blocks. A bar shared by sections
appears once whenever one of its owners is active. Unowned bars remain global.
The report toolbar and Builder sidebar use this same membership; sidebar fields
not curated into any bar remain available. Hiding a control preserves its stored
value and query bindings when switching tabs. Stacked reports retain bars for
all visible sections.

Legacy nonexclusive reports retain global filter toolbar placement. Preview mode
retains its inline section layout. This change adds no schema field and does not
change canonical print/export selection or report execution inputs.

The independently authored `report-section-filters-preview.html` fixture covers
Operations, Inventory, Quality and an empty section, a shared control and a global
date range. The React checks mount actual Runtime and Builder controls; the Go
projection checks assert both retained bars and their dataset closure.

## Initial section delivery

The stored report runtime can display one authorized section before the full
execution completes. This is opt-in intermediate output on the existing tool
execution stream. `prioritySectionId` is an advisory hint; the admitted server
spec supplies the complete section dependency closure. Unlisted analytical blocks
are excluded from the first wave; unowned global filter bars and root scope
controls retain their declared dependencies. Owned bars follow the selected
section closure. Shared datasets execute
once. The remaining datasets run after the initial snapshot. Ordinary JSON
callers retain the complete-result barrier.

`reportSectionReady` carries its resource binding, a complete projected
`reportSpec`/`reportFill`, the ready `sectionId`, and `sections: [{id, label}]`
for navigation. Unavailable datasets and blocks are absent from that projection.
The projection is provisional and cannot be exported or printed. Authorization
or transport failure removes it; the terminal result replaces it.

Use the existing runtime with declared navigation and explicit pending state:

```jsx
<ReportRuntime
  reportSpec={snapshot.reportSpec}
  reportFill={snapshot.reportFill}
  sectionNavigation={snapshot.sections}
  selectedSectionId={selectedSectionId}
  onSectionChange={setSelectedSectionId}
  sectionLoading={selectedSectionId !== snapshot.sectionId}
/>
```

Changing tabs only changes the local selection. Pending tabs display the shared
loading state and retain the existing tab keyboard/focus behavior. They never
render missing payloads as successful empty data. When the full result arrives,
remove `sectionNavigation` and `sectionLoading`, retaining the selected ID.
Ambiguous ownership graphs use complete execution without a snapshot.

The section materializer/engine tests verify comparison and trend dependencies,
shared reads, first-section ordering, complete-result parity and denied release.
The stored-runtime and empty-chart component tests cover pending navigation,
local tab changes, stale callbacks, terminal failure and unavailable datasets.

### Select one section for an invocation

An authored report can use an explicit invocation parameter to select a single
section for its fill, print, and exports. Declare the selection in the report
envelope's metadata. For example, a compact view can use this declaration.

```json
{
  "metadata": {
    "sectionSelection": {
      "parameter": "compact",
      "value": true,
      "sectionId": "summarySection"
    }
  }
}
```

The value is a JSON string, number, or boolean. Omission and a different value
of the same type keep the ordinary report behavior. An incompatible parameter
type fails before data retrieval. The target must be a tab-owned section with
a complete dataset projection. A matching invocation uses that section's
blocks, datasets, and navigation in full reports, interactive fills and
workbooks. A selected-table export is scoped again to the table's dependencies
inside that section. Conflicting requests fail before datasource execution.

The existing report and datasource permission checks apply on every path. This
setting controls presentation and retrieval work. Hosts can use
`resolveReportSectionSelection(definition, parameters)` and
`scopeReportSectionFilters(definition, sectionId)` before loading filter choices
or choosing a tab, so that the controls follow the invocation's section.
