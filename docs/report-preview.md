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
