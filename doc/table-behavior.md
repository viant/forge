# Table layout, navigation, and preferences

The shared bindings below apply to Web, Swift and Android. The remaining
layout examples describe the Web table renderer.
For cell and row formatting, see [Table formatting](table-formatting.md).

## Shared table bindings on Web, iOS and Android

Put the selector and its lookup table on the container. The same
[weather station window](../testdata/table-source-binding/window.json)
runs in all three client tests.

```yaml
view:
  content:
    dataSourceRef: measurements
    containers:
      - id: readings
        dataSourceRefSource: windowForm
        dataSourceRefSelector: display.interval
        dataSourceRefs:
          observed: measurements
          predicted: outlook
        fetchData: true
        table:
          columns: [{id: temperature, name: Temperature}]
```

Declare both readers in the window. Changing `display.interval` to
`predicted` selects `outlook`. An absent or unmapped value uses the
declared fallback, here `measurements`. A mapped name must identify a
registered datasource. Native mapped tables stay unbound if that name
is missing. A sibling control can own a writer and never supplies a
fallback for this table. Set the fallback explicitly when initial data
should load before the user makes a selection.

The scope defaults to `windowForm`. For `form`, `input` and `filter`,
declare the base datasource that owns those signals. Keep producer
arguments, grants and field mappings in their existing declarations.
The selected reader owns its paging, status, selection and refresh.

### Display callbacks

Use a synchronous `onValue` for presentation. The [shared hook fixture](../testdata/table-source-binding/hooks.json)
formats a measurement through a named alias and reads a unit from the
window form. The following handler also preserves a numeric zero.

```js
function display({row, col, context}) {
    const value = row[col.id];
    if (value == null) return undefined;
    const unit = context.signals.windowForm.peek().unit;
    return unit ? String(value) + ' ' + unit : value;
}
```

Native renderers evaluate the page in a batch. They expose the source
identity, window key, published authorization, column and row, and
read-only signal snapshots. Handler lookup uses the window's declared
namespace and aliases. There is no per-cell network request. Keep
sorting, selection and writes on the original rows. Put dependent reads
in the owner of the collection. Avoid relying on an independent sibling
change alone to invalidate an already rendered page.

### Reading related records after the table loads

The [tide board fixture](../testdata/table-source-binding/hooks.json)
declares a primary `stations` datasource, a `soundings` reader with
`autoFetch: false`, and a named `onSuccess` handler. The callback requests
levels for the current page in one batch. The handler owns the keys, the
join and the presentation. The host owns transport and authorization.

```js
async function update({context}) {
    const collection = context.signals.collection;
    const rows = collection.peek();
    if (!rows.length) return;
    const reader = context.Context('soundings').handlers.dataSource;
    const result = await reader.fetchRecords({
        parameters: {Codes: rows.map(row => row.code)}
    });
    if (result.error) throw result.error;
    const levels = new Map(result.rows.map(row => [row.code, row.level]));
    collection.value = rows.map(row => ({...row, level: levels.get(row.code)}));
}
```

Use the actual declared reference. A read returns rows to its caller
without replacing the related reader's own selection or collection.
The SDK resumes the original callback after the read. It checks the
source and window state before accepting the response. Registration
alone makes no request. Guard stale page identity in authored callbacks
that run on other clients as well.

This native capability applies to effectful UI actions and successful
datasource loads. Keep column formatting synchronous. Use the regular
command and receipt path for mutations. An arbitrary timer, unrelated
Promise or unregistered transport is outside this callback contract.

## Stable row slots and column widths

```yaml
table:
  density: compact
  minRows: 10
  rowHeight: 32
  fillRemainingWidth: true
  pagination: {pageSize: 10, pageSizeOptions: [10]}
  columns:
    - {id: ID, name: ID, width: 100, sticky: left}
    - {id: Name, name: Name, width: 260, sticky: left}
    - {id: Status, name: Status, width: 140}
```

`minRows` reserves visual slots; it does not add records or change counts,
selection, sorting, or export. Unused slots are blank rather than striped fake
records. `rowHeight` fixes row height; use detail views for expanded content.
`minRows` is clamped to 0–100; fixed row heights to 24–96px (32px by default).

## Empty results on the web

By default, an empty state replaces the table. Set `emptyState.keepHeaders`
to `true` to retain the native column headers and horizontal scroll area
above the empty message. Filtered results inherit the setting and can
provide their own message and action.

```yaml
table:
  columns: [{id: name, name: Name, sortable: true}]
  emptyState:
    keepHeaders: true
    title: No records yet
    filtered:
      title: No matching records
      action:
        id: reset
        label: Clear filters
        on: [{event: onClick, handler: dataSource.setFilter}]
```

The message occupies a single status row. It contributes no selectable
records. Loading, errors, access denials and responsive card renderers
retain their existing behavior.

## Vertical cell alignment

Core runtime tables consume one shared component role:

```css
--forge-table-cell-vertical-align: middle;
```

The default remains `top` for production compatibility. An opt-in theme can set
the role once to center headers, editable controls, read-only values, and row
actions across Basic, dashboard, and editable collection tables. Multiline text
wraps as one centered block. Responsive card layouts keep their own grid
alignment, and report-designer canvases are not affected.

Web tables track the signals referenced by `selectionVisibleWhen`, including
conditions on another datasource. For example, a table with the following
condition shows or hides its selection column when the options record changes.
The displayed rows need no refresh. The producer still authorizes each write.

```yaml
selectionVisibleWhen: {source: collection, dataSourceRef: options, field: '0.enabled', equals: true}
```

Editable collections can opt into authored phone cards with `mobileCards`.
`titleField` identifies each card, optional `metaField` adds compact context,
and `fields` preserves the intended display and editing order. Frequency and
long-text editors keep their desktop input semantics inside phone cards.

Read-only dashboard tables use the same opt-in `mobileCards` contract. Their
desktop table remains unchanged, while phone layouts show the authored fields
as label/value rows. Multi-select tables keep a labeled selection checkbox in
each card so the narrow layout does not remove existing behavior. Omitting
`mobileCards` preserves the table and its horizontal-scroll behavior at every
width.

`fillRemainingWidth: true` keeps the table full width while a non-data trailing
column absorbs unused width. Real column widths are retained. Without that flag,
`fullWidth: true` forces full width; otherwise a naturally narrow table stays
compact, while a table needing at least half the available width expands.
An explicit `table.width` takes precedence.

Column `sticky: left` freezes columns during horizontal overflow. The renderer
limits the frozen region to half the viewport so scrolling data remains reachable.
Headers remain in the table's scroll context. Horizontal-scroll affordances are
separate from page navigation.

## Editing rows in a dashboard table

For a fixed set of rows, set `allowRemove` to `false` on the table. Omitting it keeps the existing remove action. Set `editor.disabledWhen` on a column to disable its editor for a particular row or while a window operation is pending. For example, this table keeps each row and allows quantity changes only when the row is unlocked and the window is ready.

```yaml
kind: dashboard.editableTable
allowRemove: false
columns:
  - key: quantity
    label: Quantity
    editor:
      type: number
      disabledWhen:
        any:
          - {source: row, field: locked, equals: true}
          - {source: windowForm, field: saving, equals: true}
```

## One toolbar

Navigation is placed in the toolbar center by the Basic table renderer. Put
business actions on the left and Customize/Refresh/Filter on the right. The Last
page action cannot be enabled without a known last page. Do not manufacture a
total from the current page's row count.

```yaml
table:
  toolbar:
    density: compact
    layout: responsive
    items:
      - id: exportCsv
        type: tableExport
        label: Export CSV
        icon: export
        hideLabel: true
        tooltip: Export visible rows as CSV
        align: left
        properties: {formats: [csv], filename: delivery, scope: page}
      - id: nameSearch
        type: quickSearch
        align: center
        properties: {field: Name, label: Name contains, requestTrigger: blur}
      - {id: settings, label: Customize, icon: settings, hideLabel: true, align: right}
      - {id: refresh, label: Refresh, icon: refresh, hideLabel: true, align: right}
      - {id: filterList, label: Filter, icon: filter, hideLabel: true, align: right}
```

Reuse toolbar definitions through parameterized `$import(...)` rather than
copying subtly different actions across tabs. Imports are resolved by the host's
metadata loader, not by CSS.

`tableExport` exports visible data columns from loaded, filtered and sorted
rows. `properties.scope: page` limits the default to the rendered page.
Set `properties.preferSelection: true` to export checked rows when there is a
selection.

Web tables that retain selection across server pages can also declare
`properties.selectionRead` with a `dataSourceRef`, `idsParameter`,
`identityField`, and any `parameters` and `scopeFields` needed by the reader.
The reader receives one fresh request for the checked IDs, using the same
identity and scope checks as selected-record dialogs. A missing, duplicate,
or out-of-scope record stops the download. An optional `prepare` handler can
project those records with authorized reads for derived visible columns. The
selection, scope and caller are checked again before the file is created.

Declare `properties.filteredRead` with `dataSourceRef`, `parameters` and an
optional `prepare` to export all matching rows from a server-paged table.
The datasource must declare offset paging, its page and size parameters,
and the total-count selector. Bind the applied filters and sort in
`parameters`. Forge requests the first matching row through the browser
export limit plus one. The download requires the producer's total to match
the returned rows and fit the export limits. The same scope and caller must
remain current. With `preferSelection`, checked rows use the configured
selection export and an empty selection uses the filtered read.

Use `exportColumns` on a visible column to project it into one or more
download columns. Each entry declares an `id` and `name`, and can use
`valueField` to read a different field from the exported record and
`format` with `exportFormat: display` for display formatting. A separately
visible column with the same ID supplies its own export definition.

Refresh without an explicit event handler uses the table datasource refresh
behavior.

## Search request timing

`quickSearch.properties.requestTrigger` accepts `blur` (default) or `change`.

An opt-in Web table search can send displayed column IDs with the text. Set
`quickSearch.properties.visibleFields` to
`{queryParameter: Search, parameter: SearchFields, columns: [name, contact]}`.
Bind those filter inputs to the datasource's search term and field list. Forge
intersects the declared IDs with the displayed columns, refreshes the first
page when that set changes during a search, and clears both values together.
The producer owns matching and field admission.

For numeric ranges on a table with `filterMode: client`, give each bound a
separate filter ID and point both at the same field. For example, use
`{id: minimum, field: id, operator: gte}` and
`{id: maximum, field: id, operator: lte}`. Use `gt` or `lt` for strict bounds.
Filters combine before client pagination. Blank input clears a bound. A
non-numeric bound or a missing, blank or non-finite row value never matches.

For a datasource with `filterMode: client`, set
`quickSearch.properties.searchVisibleColumns: true` to search the formatted
text of visible data columns in the loaded collection. A cell matches when it
contains every whitespace-delimited term in order, ignoring case.
`quickSearch.properties.alwaysSearchFields` may list additional fields already
present in those records, such as a row ID. A toolbar button with
`properties.includeFilteredRows: true` receives the filtered raw records in
`filteredRows`, before client pagination. Typing uses the current collection.

Enter commits immediately. Escape, or the magnifying-glass close action, clears
and closes search. Committing resets pagination to page 1. `field` identifies the
datasource filter key; the backend determines matching semantics such as contains.

This is distinct from the older `quickFilter`/`quickFilterInputs` filter-set
control, which debounces changes by 350ms and flushes pending edits on blur.
Do not assume the two controls share request-timing configuration.

Typed text lookups use `item.lookup.requestTrigger: blur | change`, defaulting to
blur. Resolution also requires `lookup.dataSource` and `lookup.resolveInput`.
Opening a lookup picker is a separate action. Stale asynchronous resolutions are
ignored when the input changes.

## Preference adapter

Dashboard tables preserve declared column order and freeze the first column by
default. An explicit column `frozen: true` selects the leading frozen column;
the remaining columns retain their relative order. Keys, labels and print
`rowIdentity` metadata do not select or reorder frozen columns. Compact widths
use explicit column widths (clamped to 76–280px), otherwise the neutral 148px
default. Document tables retain their separate non-frozen presentation.

Browser storage is the default. A host may inject an asynchronous adapter through
`services.tablePreferences`:

```js
const tablePreferences = {
  async get(key) { /* return version-1 preferences or null */ },
  async set(key, preferences) { /* persist validated preferences */ },
  async reset(key) { /* remove this table's preferences */ },
};
```

A version-1 payload contains `columns` (stable IDs, visibility, width, displayName,
tooltip, alignment), optional `sort: {columnId, direction: 'asc' | 'desc'}`,
`density: 'compact' | 'normal'`, and `frozenColumnIds`. Column order follows the
saved `columns` order. Unknown columns are ignored; newly added columns remain
available; `nonExcludable` columns stay visible. Payloads are limited to 64KiB.

`connectorConfig.tablePreferences.namespace` scopes the browser adapter.
The table key comes from `context.tableSettingKey(container.id)` when supplied,
otherwise from window/datasource/container identity. Hosts should provide stable,
workspace-scoped keys. Writes are serialized and stale hydration must not replace
newer edits. Storage errors are surfaced instead of silently pretending to save.

An external MCP preference service is a host integration: agently-core defines
its contract/configuration; Forge does not ship that server. When a non-browser
adapter is configured but unavailable, Forge reports an error rather than silently
switching storage providers.

Implementation references: [sizing](../src/components/table/tableSizing.js),
[toolbar](../src/components/table/basic/Toolbar.jsx),
[quick search](../src/components/table/basic/QuickSearch.jsx),
[preferences](../src/core/preferences/tablePreferences.js).

## Image and label columns

A table column with `type: image` displays a neutral `{src, label}` value, where
`src` is the provider image URL and `label` is its display name. A plain string
value is also accepted as an image URL. Desktop tables and responsive cards
use the same renderer. Images load lazily; missing or failed images preserve
the label (or the column's `emptyText` when no label exists). The renderer
retries when a later value supplies a different image URL. Provider-specific
logo selection and fallback assets belong in the resource's portable data
preparation, rather than in Forge.

## Saved view actions

Native definitions can bind the existing saved-view controls to authored actions:

```yaml
table:
  savedViews:
    key: shared-record-grid
    actions:
      list: views.list
      save: views.save
      remove: views.remove
```

The normal window context resolves each handler when invoked. `list` receives
`{context, key}` and returns an array of `{id, name, preferences}`. `save` receives
`{context, key, input}`; creation omits `input.id`, while updating includes it.
`remove` receives `{context, key, id}`. Preferences use the validated version-1
contract above. List/readback follows mutations through the serialized view
session. Missing mutation bindings disable their controls. Missing list/context
or handler failures remain visible; authored bindings do not silently fall back
to a host provider.

Without `actions`, existing `services.tableViews` adapters remain supported.
Applications own wire-format and column-ID conversion. Transport and trusted
actor scope remain in the host's normal data boundary; these controls contain no
producer tool names or authorization policy. Hosts must replace context/adapter
identity when the actor changes so disposed sessions cannot publish stale data.
Saved presets do not by themselves configure active table-preference persistence.

## Shared workspace table styling

Basic list tables, editable collections (through Basic), dashboard/report tables, and report editable tables consume `src/components/table/tableTheme.css`. Select table styling once
in the workspace theme; existing and future tables using these renderers inherit
it without a per-page appearance switch. The renderer does not change fields,
queries, totals, selection, permissions, paging, or actions.

The recipe consumes the existing table surface, header, muted, hover, border,
radius, text, link, selection, and typography roles. Additional geometry roles
are `--forge-table-header-height`, `--forge-table-header-padding-block`,
`--forge-table-cell-min-height`, `--forge-table-cell-padding-block`,
`--forge-table-cell-padding-inline`, and `--forge-table-cell-vertical-align`.
Header type roles are `--forge-table-header-size`,
`--forge-table-header-weight`, and `--forge-table-header-line-height`.
`--forge-table-divider` and `--forge-table-toolbar-surface` select quiet
dividers and toolbar surfaces. Keep reviewed brand values in the workspace.

Explicit cell/row formatting continues to carry producer-declared meaning.
Responsive cards retain their authored field order and behavior; export and
print layouts are separate renderers and are not restyled by this web recipe.


## Profile-specific List Page composition

Authored tables reuse targetOverrides["theme:design-system-2"] for reviewed DS2
settings. Column overrides match existing IDs; they cannot add or reorder
producer columns. Nested maps use the native metadata merge and preserve
unspecified validation, links and read-only settings; arrays replace. Device
selection retains theme targets for the live table. Switching profiles restores
the original producer settings.

List Page headers reuse saved preferences for dragging and Alt+Left/Right
reordering while retaining frozen and selection groups. Icon-only headers have
accessible labels. Only the sorted header shows its directional indicator.
Applied filter chips remove their category through the native filter handler
and honor its query-disabled predicate.
Set `suppressSelectAll: true` on a multi-select filter template field to hide
the web drawer's Select all option. Users can still choose values individually.

Editable cells use existing native fields and constraints. A pencil opens the
field; row hover exposes pencils on editable cells. Unchanged historical values
remain ordinary content. Invalid edits use the existing red border and an owned
floating hint without changing row height. Producers own required, length,
email, phone, numeric and other business constraints; servers remain authoritative.
Read-only fields may retain native detail links; disabled cells cannot open links.
Header, cell and summary alignment reuse each column's alignment and numeric roles.

Authored actions reuse validation.controlValue, validation.cellValue,
validation.resource, resources.marshal, resources.prepare, mutations.execute
and mutations.state. Do not copy validation, marshalling, permissions or mutation
admission into a page. Stage edits in the native window-form draft and resource
model, retain only changed fields, and clear drafts after confirmed command
success. Reads needing returned records use the existing fetchCollection
completion contract with result "records" and an invocationId.

Keep colors, typography, geometry and states in the exported host style package.
The catalog and consuming page load that same definition and retain a hash.
Pointer interaction adds no focus ring. Keyboard navigation retains the shared
inset indicator, including owned hints and menus. Check light/dark, Tab/Shift+Tab,
disabled/read-only admission and switching back to the original profile.
Private producer schemas and data stay outside this public framework.


### Actions and export

Shared Actions menus render every admitted entry with its text label and no
leading icon, including entries in submenus. Declare row prerequisites with
`enableWhenSelection` on toolbar menu items or `requiresSelection` and
`selection` on editable collection operations. Use `disabledWhen` for
temporary conditions such as pending work. These rules keep the entry visible
and disable it until it can run. Reserve `visibleWhen` and `onVisible` for
whether the entry belongs in the current view or is available to the account.
A row-selection requirement belongs in a disabled rule.

To place an authored group such as Bulk Edit in the shared field drawer, put
the item in Actions and set its existing appearance to `drawer`. Its
`menuItems` supply the available fields. Show the chooser even for one
option. Open the editor after the user selects that option, using its existing
dialog-opening handler and validation. Record editors opened by these fields use the right
drawer; Back and a successful close return to the field list. Existing editor
dialogs that already contain the fields use `properties.presentation:
action-drawer`. Set `properties.drawerSize: medium` for a 520px drawer or
`wide` for 560px. Both fit narrower viewports. Omitting the size uses the 360px default. An authored footer action with
`intent: danger` uses the shared danger variant and retains its existing command guards.
`properties.portalClassName` sets a class on the existing portal. Filter,
Customize and Bulk Edit keep their existing list drawer frame, body and footer.

A page can open a form owned by another window through `window.openOwnedForm`.
In the owning window, set `properties.allowOwnedForm: true` on the existing
toolbar button that opens the form. Leave its normal visibility, disabled rules
and click handler in place. Only opt in buttons that open interactive forms.
The caller identifies the owner window and control using the standard window
parameter mapping shown below.

```yaml
on:
  - event: onClick
    handler: window.openOwnedForm
    args:
      - windowKey: window://example/records
        windowTitle: Records
        controlId: newRecord
    parameters:
      - {name: ParentId, in: windowForm, location: ParentId, codec: {name: 'int[]'}}
```

Forge opens the owner's admitted window and uses the live control's regular
guards and handler. Closing the form removes the temporary owner and returns
focus to the calling page. A hidden, read-only, disabled or unregistered
control cannot open a form through this action.
The field chooser uses the same search control as Filter.
Keep search above the scroll area so the full list below it scrolls as one
region. For single-field updates, use the shared Field Label with the caption
Value, the field’s native control, and the shared Apply action. Give a scalar
field the full drawer content width. Omit the visual required mark for a single
field in the drawer editor and keep its native required semantics. Include units
in the label when needed.
Keep the producer's native validation and write the chosen field through the
existing operation. After confirmed success, return to the field list and show
the shared success toast. Present confirmed save failures in the same toast
position and keep the drawer and its draft open for retry. An authored Apply
handler that calls the native mutation executor can return its failed outcome
to the drawer. Return `false` for field validation so that feedback stays
inline. Compound values such as a schedule retain the inputs and review steps
their producer needs.

An editable collection can open the same chooser for an existing operation.
Keep its ID in `operationToolbar.menu.operations` and set
`operationToolbar.menu.drawerLabels` to a map from operation ID to option
label. Selecting the option invokes that operation with its live selection,
permission boundary and existing preparation. Opening the chooser leaves
the editor unopened and the selection unprepared.

A declared export composes into the List Page Actions menu as its native nested
CSV/XLSX options. Export has a trailing Lucide chevron to identify its submenu.
Native focus, dismissal and download ownership stay with the existing
exporter, which remains mounted when the menus close. The producer-bound
heading period updates its original field and invokes its change callback once.
Editable collection Actions use the same exporter and preserve native
permissions, selection limits, row-writability checks and pending edit review.
For an authored Export submenu with producer-owned commands, set
`appearance: export` on its parent menu item. It shares the native Export
chevron. Its nested commands continue to run their declared handlers.

DS2 row-mutation buttons use the shared Icon renderer, including pressed and
unpressed watch icons. Native `aria-pressed`, disabled and pending state remain
authoritative; the shared semantic selected recipe supplies the accent/fill.
Keyboard focus stays inside the existing border, while pointer activation has
no outer ring. Verify both color modes and switching to Baseline, whose prior
icon rendering and operation-bar placement remain unchanged.


An open window keeps its admitted presentation profile while the native
responsive grid changes width. A DS2 list-page theme override must resolve before
phone column projection so its authored editable fields remain reachable through
native horizontal scrolling. Drafts stay in the existing state owner across
desktop/phone layout changes. Explicit delivery targets and resource, actor,
parameter or authorization changes retain fresh admission and clearing rules.


## List viewport and icon columns

The list composition reserves space for its heading, actions and summary. Only
its row viewport grows or scrolls with large collections. Short hosts retain
outer scrolling to reach controls. Initial load and refresh reset the row
viewport without scrolling the outer page forward past a visible heading.
Explicit scroll preservation and append behavior remain native.

Unnamed icon columns center header and row icons through one shared alignment
rule. Explicit producer alignment remains authoritative. Named columns and
selection checkboxes preserve their existing layout. Legacy `star-empty`,
`star` and `lucide:star` resolve to the shared Lucide geometry; the semantic
pressed-state recipe owns selected fill. Button size, icon size, labels,
permissions, inherited/disabled states and callbacks remain unchanged.

These are shared component rules across brands and color modes. Pointer
activation retains the native modality policy and keyboard navigation retains
the existing inset focus indicator. Verify actual large lists and constrained
hosts, both modes, frozen columns, filtering, sorting and summary visibility.
