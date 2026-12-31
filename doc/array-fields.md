# Array field editor

`widget: arrayFields` edits an array owned by the current form. It does not fetch
or save data. The parent form retains its normal validation, reset and mutation
contract. Presentation uses `forge-array-fields*` CSS classes and tokens.

```yaml
id: ranges
widget: arrayFields
scope: form
dataField: ranges
properties:
  rowLabel: Range
  addLabel: Add range
  removeLabel: Remove range
  wrapFields: true
  minRows: 1
  maxRows: 5
  newRow: {id: null, start: null, end: null}
  rowReadOnlyWhen: {source: row, field: locked, equals: true}
  removeWhen: {source: row, field: removable, equals: true}
  fields:
    - {field: start, label: Start, type: date, properties: {valueMode: civil}}
    - {field: end, label: End, type: date, properties: {valueMode: civil}}
```

Fields reuse registered Forge input widgets. `readHandler` and `writeHandler` may
name registered source functions receiving `{value, row, field, context}` for
explicit display/storage conversion. The editor preserves unbound row fields.
`rowKey` defaults to `id`; unsaved rows without an ID use their position.
`minRows` limits removal; it does not silently manufacture stored rows.

On web, set `wrapFields` to true to align repeated inputs in equal-width grid
columns. The available panel width determines whether each row has one, two
or three columns. Row numbers and remove actions occupy separate gutters.
Resizing preserves focus and row values. The default keeps single-line rows
above the mobile breakpoint. Spacing and typography follow the active theme.

Supply select choices in `field.properties.options`. The registered select
renders directly in the cell and receives those properties like the other
field controls.

The optional nonnegative integer `maxRows` disables Add when the live row count
reaches the limit. Rows marked for deletion free a slot. Existing rows remain
editable and removable under their usual rules, even above the limit. Omitting
`maxRows` allows unlimited additions.

The normal item `readOnlyWhen` guard applies to the whole editor. Per-field
`readOnlyWhen` and row `rowReadOnlyWhen` constrain editing; `removeWhen` constrains
removal. These are presentation rules, not producer authorization. Parent save
validation must enforce cross-row invariants. Timezones must be supplied or
converted explicitly; this widget does not infer an account timezone.

Widget properties pass through the existing Go `Item.Properties` metadata map;
`TestArrayFieldsWidgetRoundtrip` covers preservation of nested fields, conversion
handlers and row conditions. No application-specific fields are added to Forge.
