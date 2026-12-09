# Forge built-in widgets (Blueprint pack)

This page lists the widgets that ship with Forge’s default **Blueprint** pack.  Each widget can be referenced by its *widget key* in form/item descriptors, or is selected automatically by the widget classifier.

| Key               | Renders                             | Notes |
|-------------------|--------------------------------------|-------|
| `text`            | `<InputGroup>`                       | Plain single-line text input. |
| `textarea`        | `<TextArea>`                         | Multi-line text area. |
| `number`          | `<NumericInput>`                     | Accepts numbers; arrow keys to step. |
| `currency`        | `<NumericInput leftIcon="dollar">`  | Same component with currency styling. |
| `checkbox`        | `<Checkbox>`                         | Boolean field. |
| `toggle`          | `<Switch>`                           | Alternative on/off UI. |
| `select`          | `<Select>`                           | Single-select dropdown; options array required. |
| `treeMultiSelect` | `TreeMultiSelect` custom component   | Hierarchical multi-select. |
| `date` / `dateTime` | `<DateInput3>`                     | Chosen automatically when `format: date` etc. |
| `link`            | `<AnchorButton>`                     | Read-only URL link. |
| `label`           | `<Label>`                            | Static label (non-interactive). |
| `button`          | `<Button>`                           | Action button inside forms/toolbars. |
| `progressBar`     | `<ProgressBar>`                      | Read-only progress indicator (0–1). |
| `math`            | `<InputGroup>`                       | Lightweight formula/LaTeX text input. |
| `markdown`        | `MarkdownView`                       | Renders Markdown text; use `type: markdown` or `format: markdown`. |

> **Tip**   You can override any widget or add new ones at runtime – see [widget-runtime.md](widget-runtime.md).

## Example descriptor

```yaml
items:
  - id: firstName
    label: First name
    type: text               # → widget "text"

  - id: role
    label: Role
    widget: select           # explicit widget key
    options:
      - { value: admin,  label: Admin }
      - { value: author, label: Author }

  - id: maths
    label: Favourite formula
    widget: math
```

## Overriding an existing widget

```js
import { registerWidget } from 'forge/runtime/widgetRegistry';
import MyCoolSelect from './MyCoolSelect.jsx';

// Replace Blueprint Select with custom component globally
registerWidget('select', MyCoolSelect, { framework: 'mui' });
```

## Adding a brand-new widget

```js
registerWidget('rating', StarRating);

registerClassifier((item) => {
  if (item.format === 'rating') return 'rating';
});
```

The classifier ensures descriptors that specify `format: rating` automatically
pick up the new widget.

## SchemaBasedForm field tracks

`SchemaBasedForm` keeps its existing two-column renderer unless a form opts in
to the bounded `field-tracks` appearance. Use the opt-in when several fields
should share label, control, helper, and logical row tracks.

```yaml
schemaBasedForm:
  id: campaignEditor
  layout:
    kind: grid
    appearance: field-tracks
    columns: 2
    labels:
      mode: top
      align: start
    collapseAt: phone
  fields:
    - { name: advertiserId, label: Advertiser, widget: lookup }
    - { name: objective, label: Objective, widget: select }
```

The contract is intentionally small:

- `kind` must be `grid` and `appearance` must be `field-tracks`.
- `columns` is clamped to 1 through 12.
- `labels.mode` accepts `left`, `top`, or `none`, and defaults to `top`.
- `labels.align` uses the grid alignment vocabulary from
  [grid-layout.md](grid-layout.md).
- `collapseAt: phone` stacks all label and control cells when the form container
  is 600px wide or narrower. The viewport rule remains as a compatibility
  fallback.
- Field order is preserved. Dense backfilling is disabled for form reading and
  keyboard order.

Forge owns the anatomy and responsive behavior. It emits
`data-forge-part="form|grid|label|control|helper-text|validation-message|form-actions"`,
`data-forge-form-appearance="field-tracks"`, and a shared
`data-forge-field-id` on each label and control cell. Lookup fields use the same
label and control anatomy as every other widget. Themes should use these hooks
instead of field IDs, child positions, or generated Blueprint classes.

Themes may set the shared field-track tokens on the opt-in form or a theme
ancestor:

| Token | Default | Purpose |
| --- | --- | --- |
| `--forge-form-column-gap` | `20px` | Space between logical field columns. |
| `--forge-form-row-gap` | `16px` | Space between logical field rows. |
| `--forge-form-label-control-gap` | `8px` | Space between a field label and its control. |
| `--forge-form-control-height` | `40px` | Desktop height for primary data-entry controls. |
| `--forge-form-control-padding-inline` | `12px` | Shared horizontal control inset. |

Container width controls when field tracks stack, while the actual viewport
controls phone-sized geometry. At phone viewport widths, Forge provides 44px
interactive targets and 16px input text. A narrow subsection inside a wide
desktop workspace therefore keeps the 40px desktop control scale instead of
being mistaken for a touch layout.
Labels use native `for` relationships. Required and invalid states are exposed
with `aria-required`, `aria-invalid`, `aria-describedby`, and alert semantics
for validation messages. Text, number, select, date range, boolean pill, and
lookup controls share `--forge-form-control-height` on desktop. Data-entry
controls fill their assigned field track by default; `fill: false` is the
explicit compact escape hatch for metadata that genuinely calls for it.
Field-track number and currency controls omit pointer-sized spinner buttons but
keep native keyboard stepping. Their field-track
appearance uses the existing semantic control, focus, disabled, and danger
tokens. Composite date ranges label the group and keep the visible field label
targeted to the start-date input.

Field-track selects expose stable target, portal, popover, menu, and option
classes owned by Forge. Their trigger text is left-aligned and ellipsized,
selected options use listbox semantics, and lists with ten or more options gain
search and a clear empty-result state. The menu matches the trigger, is bounded
to the viewport, and uses the same semantic surface, text, interaction, focus,
and overlay tokens as the rest of the workspace. Legacy selects remain
unchanged. A browse-only field-track lookup uses the same single-trigger
anatomy, with one outer border, one focus target, and an integrated trailing
caret. Lookups that also accept manual text keep their composite input and
separate browse or commit action because those are distinct interactions.
Dashboard lookup metadata may set `interactionMode: search` for a neutral,
integrated search action. Search mode keeps the text field available while a
request is busy, links loading and error feedback to the field, clears stale
results when the query is cleared, cancels an older request when a newer query
starts, announces selected counts, and labels capped local results truthfully.
Action-bearing results use list and list-item semantics rather than pretending
to be a keyboard-managed listbox. Omitting the mode preserves the legacy
appearance.

Omitting the appearance, using an unsupported appearance, or using a non-grid
kind follows the legacy SchemaBasedForm markup and visuals. This makes the
contract safe for theme-by-theme adoption.

Run `npm run test:schema-form-layout` to verify normalization, semantic hooks,
lookup anatomy, responsive CSS, accessibility state, and legacy fallback.

---

*Last updated: 2026-10-05*

### Disabling an option in a single-select form picker

Set `disabledWhen` on a choice to keep its label visible while preventing a new
selection. In this example a saved Express choice remains visible when the form
switches to pickup. The user can still select Standard. Changing the condition
alone leaves the stored choice intact.

```yaml
- id: serviceLevel
  type: select
  scope: form
  dataField: serviceLevel
  options:
    - {value: standard, label: Standard}
    - value: express
      label: Express
      disabledWhen: {source: form, field: deliveryMode, equals: pickup}
```

### Deferred datasource options for select controls

A datasource-backed `select` or `multiSelect` can opt in to fetching its choices on first keyboard
focus or dropdown open:

```yaml
- id: category
  type: select
  label: Category
  scope: form
  dataField: category
  optionsDataSourceRef: categories
  optionsFetchMode: onFocus
  optionValueField: caption
  optionLabelField: caption
```

Without `optionsFetchMode`, startup behavior is unchanged. `onFocus` defers only
an options datasource used solely by lazy controls in the active window view.
The context/handlers and parameter bindings still initialize normally. An active
eager options, business, default/title or fallback consumer of the same source
wins; neither ordering of controls nor mutation of the shared source definition
changes that decision. Explicit `fetchCollection`/refresh intent is preserved.
Active-only tabs do not mount/fetch inactive options; switching to an eager tab
retains its usual startup read. Inherited datasource parents receive the same
ownership rule.

Focus and pointer/keyboard open share a per-datasource request lock, including
before loading becomes visible. Typing, refocus, an already loading source, or a
completed empty/nonempty result do not cause another request. After an error,
refocus does not silently retry: explicitly reopen the dropdown to retry. The
existing native datasource retains its error state and producer authorization.
Read-only/disabled controls do not request options. A change in bound lookup
parameters defers fresh choices until the next focus/open instead of showing
choices for the previous parameter scope.

In a full-screen dialog, the shared submit check reads the same multi-select
options as the widget, including authored options and datasource filtering.
A required field needs a selection. A selected value must be available and
enabled. If the options are still unresolved, the check reports that they are
not loaded and leaves fetching to the widget's existing lifecycle. Single-select
membership remains with the control and producer. The submit command still owns
business validation and write authorization.

The selected option label is retained when loaded; before options arrive the
select shows its existing bound value rather than a blank placeholder. Supply a
human-readable bound value when that is the required display; this mode does not
guess a label or secondary identifier for an opaque ID. Do not opt a field in if
its current label requires an unavailable full dictionary. Static `options`,
other widgets and existing fallback-source behavior remain unchanged;
fallback references are eager consumers. Lookup dialogs already fetch on opening
and do not need this mode. This is an interaction/performance choice, not an
access-control or business-authority contract.

The lazy datasource-option lifecycle regressions run with `npm run test:lazy-options`
and are included in `npm test`. They exercise real Blueprint selects and mounted
window ownership under JSDOM; browser integration remains a separate host check.

### Bound table date timezones

A date column can read its timezone from an already-mounted datasource:

```yaml
format: dateTime24
timeZoneBinding:
  dataSourceRef: header
  scope: metrics
  dataField: timeZone.ianaTimezoneStr
```

This uses the existing read-only state adapter and makes no datasource request.
The table reacts when that scalar timezone arrives or changes; unrelated edits in
its source do not invalidate cells. Explicit `timeZone` and row-level
`timeZoneSelector` take precedence over the bound fallback. Missing binding values
retain existing formatting defaults. Timestamps remain unchanged; `dateTime24`
uses an h23 clock so midnight displays as00:00.

### Date-range drafts

`dateRangePreset` keeps custom start/end edits local until Apply. Preset context
updates therefore cannot overwrite the edited dates, and typing does not change
datasource parameters. Apply commits both endpoints, granularity and the custom
preset together. Inverted ranges cannot be applied. Closing and reopening the
popup restores the applied range; choosing a preset also commits its range as
one update. The partial-data checkbox retains its independent behavior.

Multi-select dropdowns request options through their native text input on focus
and pointer/keyboard open, using the same per-source lock. Checkbox and pill
appearances expose a keyboard-focusable group when configured for lazy choices.
Selected values remain visible as their bound IDs before labels arrive; loaded
producer labels replace those fallback tags without changing the selection.
Disabled/read-only variants do not request choices. No per-window fetch JavaScript
is needed.

### Conditional filter controls

Table filter sets, template fields and option entries support `visibleWhen` and
`hiddenWhen` using the existing table context and condition evaluator. Conditions
react while the dialog is open. Hidden predicates and selected options that are
no longer displayed are omitted on Apply; unrelated draft values remain intact.
These are UI display rules, not authorization, and issue no permission request.
The producer still authorizes every datasource operation. Dialog spacing and
stacking use `--forge-filter-dialog-spacing` / `--forge-filter-dialog-z-index`
and scoped `forge-filter-dialog__*` classes.

A `link` can build an external URL from a scoped value without an application
JavaScript handler. `hrefTemplateSource` accepts the same scopes as link parameter
bindings (`row`, the default, or `metrics`, `form`, `windowForm`, `input`, `value`,
`filter`, `selection`). This is useful for standalone fields, which have no table
row. It changes only URL interpolation, not the displayed label or window identity.

```yaml
id: recordAudit
label: View audit log
type: link
scope: metrics
dataField: id
className: record-header__audit
link:
  kind: external
  hrefTemplate: records/{{id}}/audit
  hrefTemplateSource: metrics
  baseUrl: https://example.test
  baseUrlSelector: ExternalBaseUrl
  baseUrlSource: windowForm
  text: View audit log
  target: _blank
  rel: noopener noreferrer
```

`baseUrlSelector` optionally overrides the default `baseUrl`; an invalid or
non-HTTP(S) base produces no resolved destination. Existing row-based templates
retain their behavior when `hrefTemplateSource` is omitted. Use the owning CSS
class and workspace tokens for appearance.

### Declared report calendar presets

A report date-range predicate may opt into `datePresets`. The declaration names a
held calendar datasource, one selected identity input, exact identity/timezone
selectors, at most16 case-insensitively unique options and a declared relative default. The
calendar datasource must explicitly set `cache.enabled:false`. Hosts use
`normalizeReportDatePresets`, `reportDatePresetInputs` and
`decodeReportDateCalendar` from `forge/reporting`; one matching row and a valid
named IANA timezone are required; numeric offset strings are not calendar identities. Missing context never becomes browser-local or UTC.

```yaml
datePresets:
  calendar:
    dataSourceRef: calendarContext
    input: {name: Ids, parameter: entityId, array: true}
    identityField: id
    timeZoneField: zone.iana
  default: completedSeven
  options:
    - {value: yesterday, label: Yesterday}
    - {value: last_month, label: Previous month}
    - {value: completedSeven, label: Completed seven days, range: {kind: relativeDays, startOffset: -7, endOffset: -1}}
    - {value: custom, label: Custom}
```

`relativeDays` uses bounded integer civil-day offsets (`-36600..0`, start no
later than end) in the explicit timezone. `yesterday`, `last_month` and
`month_to_date` reuse the existing resolver. Existing window preset aliases keep
their legacy meanings. Labels do not redefine interval semantics.

Optional `calendar.inputs: [{name: basis, parameter: selectedBasis}]` maps
additional producer inputs through the same loader. Missing values are omitted;
explicit null and other values retain producer semantics. Changes invalidate
pending and resolved relative calendar drafts. The singular identity binding and
its response identity check remain unchanged. See the shared lifecycle contract
for array conversion and Apply/Reset behavior.

Optional `calendar.anchorField` reads a strict `YYYY-MM-DD` source civil date
from the same calendar row. Only relative ranges declaring `anchor: sourceDate` use that date; an inclusive
thirty-day source range declares `anchor: sourceDate, startOffset: -29, endOffset: 0`.
Omitting the range anchor retains current-clock resolution in the declared timezone. Missing or invalid
configured anchors fail calendar resolution. See the [shared lifecycle contract](report-date-presets.md)
for source date semantics and applied snapshot behavior.

`DateRangePresetInput` additionally supports controlled `range:{start,end}`,
`onRangeChange(pair)`, `onPresetRequest(option)`, `onDraftChange()` and
`presetPending`. Controlled mode never seeds window-form signals or resolves its
legacy timezone default. The host owns asynchronous context and the one atomic
range commit; the widget delegates relative requests and keeps custom edits
local until Apply dates. It exposes no unbound partial-data checkbox.
`ReportFilterBar` wires this through the registered widget with `onDatePreset`,
`onDateRange` and `onDateDraft`; manual fields stay available if a host cannot
resolve presets. Hosts must invalidate stale context/operation replies, gate
initial relative execution until concrete dates exist, preserve manual values,
and export the applied pair rather than an unsubmitted draft.
