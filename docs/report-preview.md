# Report preview and workbook reads

Use `reportBuilder.hydrateRowsParams` for display inputs consumed by
`hooks.hydrateRows` that do not change the underlying query. For example,
a unit selector can recalculate a displayed measurement from the current
total without another dataset read.

```yaml
reportBuilder:
  hooks:
    hydrateRows: summary.formatTotal
  hydrateRowsParams: [unit]
```

The hook receives the original rows, current state and abort signal.
Return new rows with the same cardinality. A changed display input
cancels the pending enrichment. On failure the original values remain
available. Query changes, manual reruns and account or resource changes
require a fresh result. Builders without the option retain their existing
fetch and hydration lifecycle.

In a tabbed preview with a loaded primary result, an interactive XLSX
submission can request the remaining authorized datasets. Previously
loaded sections are reused only within the same run. Changing the section,
filters, display inputs or host context cancels the pending submission.
The host must support submitting a complete report snapshot. Server-side
current-window export retains its own validation and table selection.

### Optional browser workbook prototype

A host supporting current-window export can provide
`reportExport.exportPreviewWorkbook({containerId, reportFill, reportPrint}, {signal})`.
Forge uses this method only for an interactive draft XLSX with a browser
request hook. It waits for all admitted sections and passes the matched
artifacts directly to the host. Reset table-specific overrides first.
Selected tables, conventional windows and exact historical runs retain
their existing contracts.

Run `scripts/build-report-workbook.sh /path/to/local/assets` to build the
renderer and matching Go runtime. In an isolated worker, set
`reportFillJSON` and `reportPrintJSON` on the worker global from the
unmodified artifacts using `JSON.stringify`. The compact workbook requires
typed builder requests so filters and scope stay visible on data sheets.
It rejects incomplete rows and mismatched print artifacts. Run the
module once. Transfer
`reportWorkbook` only if the renderer returned a byte array. Terminate
the worker on success, failure and abort. Keep all data local and check
current export authority before rendering and again before returning an
`immediateReportExport` with XLSX bytes. Only the compiled module may be
shared across renders.
