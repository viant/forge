# Report chart/table switching

Authors can control the Chart/Table switch independently of chart metric selection,
series selection and interaction actions. ReportDocument and ReportSpec accept:

```yaml
viewer:
  allowChartTableSwitch: false
```

An individual chart can override the report default:

```yaml
chartSpec:
  allowTableSwitch: true
```

Explicit booleans apply equally in preview and report presentation. When both
settings are absent, legacy presentation behavior is retained: preview shows the
switch and report presentation hides it. Setting false is distinct from omission.
The report editor exposes Legacy host default, Hide switch and Allow switch.

Disabling the switch while the table is selected restores the chart. This setting
changes presentation only; it grants no data or export permission. Metric controls
and the existing host permission boundary are unchanged. Persist the report-level
setting through reportDocumentViewer in builder state; compilation emits viewer
in ReportSpec. The shared Go materializer bundle must be rebuilt with compiler changes.

## Hosted List Page actions

A hosted report with the List Page presentation can add existing window actions
under **Actions**. Set `placement: actions` on the report builder container’s
`toolbar`. Use its `items` and optional `dataSourceRef` as for other authored
toolbars. For example

```yaml
toolbar:
  placement: actions
  items:
    - id: saveView
      label: Save View
      visibleWhen: {source: windowForm, field: canSave, equals: true}
      on: [{event: onClick, handler: Report.saveView}]
```

The shared menu renders the admitted commands with the existing **Export**
submenu. The native toolbar evaluates visibility, disabled states and callbacks
against the authored datasource and window context. Hosted reports without this
placement keep their standard menu.
