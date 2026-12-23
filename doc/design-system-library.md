# Forge design-system library

Forge implements the shared components and patterns. Host applications compose
them into workspaces and publish their own style definitions.

## Layers

### Foundations

Foundations are semantic roles and cross-platform behavior contracts:

- color: surfaces, text, borders, interaction, feedback and data roles;
- typography: family, size, weight, line height and tracking roles;
- geometry: spacing.1–6, control dimensions, radii, borders and focus;
- responsive behavior: phone/tablet/desktop form factors, touch target minimum,
  page gutters, section gaps and content max width;
- accessibility and motion: focus visibility, reduced motion, announced state,
  keyboard behavior and coarse-pointer targets;
- iconography: the shared Lucide/currentColor contract. See [Icon](iconography.md) for native-control integration, states, accessibility and remaining legacy scope.

The workspace authoring service owns the theme CSS, semantic values, profile
catalog and fonts. Forge consumes the resulting `--forge-*` roles and supplies
neutral fallbacks for standalone previews. Appearance changes belong in the
selected theme; shared anatomy and interactions remain in Forge.

### Theme invariants

Light and Dark are presentation modes, not alternate content variants. A mode
change may alter semantic color values and other explicitly mode-aware tokens,
but it must not alter copy, component order, DOM anatomy, spacing scale, control
dimensions, typography metrics, or responsive breakpoints. The paired review
sheet is guarded by `forge-agently-theme-sheet.contract.test.mjs` so visual
review cannot silently drift into two different experiences.

### Components

Components own markup, anatomy, variants, states, interaction behavior,
accessibility, and semantic variable consumption. Examples include Button,
Typography, Icon, AccessibleSection, tables, dialogs, tabs, Chat and Composer.

### Patterns

Patterns compose components into reusable page-level solutions. They own
composition behavior and responsive rules, but not product data or brand
values. The first public pattern is `SectionPattern`, with `primary` and
`quiet` appearances and a `flush` content inset.

Direct consumers use `<SectionPattern appearance="primary" contentInset="flush" />`.
The public component maps those props to the same semantic attributes used by
authored Container metadata and includes its own pattern CSS. The host supplies
the Light/Dark values through `--forge-*` roles.

New patterns must include:

1. a public API and semantic state contract;
2. web, desktop and mobile behavior;
3. Light and Dark review specimens;
4. a Forge consumer and a product consumer;
5. contract, render and browser verification;
6. a migration note for any legacy consumer it replaces.

#### Details Page

Use this pattern for a record with an identity, related lists and settings.
`DetailsPagePattern` and `DetailsSections` provide the sticky header and
section rail. `DetailsOverview` lays out content cards. Use `DetailsListCard`
with the shared List Page table for related records. Keep data and actions
with their original consumers.

##### Authored windows

A window opts in with `kind: details.page`. Its ordinary Forge children
retain their own data, visibility and events. A direct child with
`role: details-breadcrumbs` or `role: details-period` supplies the corresponding
header slot. Both slots are optional. Set `appearance: fit` on the
`details.breadcrumbs` child to collapse parent links into the overflow menu
as the available width decreases. The home action and current record remain
visible. The overflow menu retains the original parent actions.

Use `details.summary` for a record's identity and main metrics,
`details.overview` for the Overview grid and `details.card` around native
forms, charts and lists. Use `kind: details.empty-state` with `title` and
optional `subtitle` for authored empty guidance in a Details card. A card
with `appearance: related` spans the
related-record columns. An Overview with `appearance: records` uses a grid
for records without delivery reporting. Native tab containers continue to
own selection, visibility and panel loading. For a standalone settings card
in a tab, place it in a one-column grid and use `forge-details-advanced` on
the card. It follows the available width up to the shared limit. Add
`forge-details-advanced-panel--full-width` to the panel when its layout calls
for full-width fields.

Use `kind: details.glance` for an authored Overview chart with the shared
metric picker. Inside the card, mark the existing chart container
`role: details-glance-chart` and declare its available series in
`chart.series.values`. The picker shows when the bound collection has three or
more populated series. It starts with two and supports up to five. Keep the
chart's data source and the card's loading and empty state in the authored
definition. Use a native `radio` field with `appearance: segmented` in
the card's controls. Its existing binding, options and change handler still
own selection. Set `chart.allowTableSwitch: false` when the chart should
offer a chart-only view. `chart.showControls` controls the other chart tools.

For contextual help on a field that can be locked, add
`properties.controlHelp: {text: "Explanation"}` to the field. An optional
`when` uses the normal visibility condition syntax. Forge shows the help on
the locked control and keeps the original read-only or disabled state.

List and Details Pages share their top and side insets. Wide layouts
use twice spacing-4, and phone layouts use spacing-4. The Details Page
also uses spacing-4 at the bottom. The header and tabs
share the active theme's canvas. Spacing under the tab rail uses spacing-4.
Cards use spacing-6 on wide layouts and spacing-4 in narrow containers.
A title-only card header uses the title's natural height. Tab labels stay in
the rail. Lists within a tab use the Details Page inset, omit their standalone
page title, and keep their period control when present. Named cards keep
their headings.

Use `forge-details-page--compact` on a Details Page that follows the compact
delivery layout. It uses spacing-4 on narrow layouts and spacing-6 for wide
side insets. The breadcrumb toolbar uses spacing-4 below the controls. A period
field that fills its column can use `forge-details-period--fill` on its existing
period region. These layouts inherit the same shared colors and typography.

For a compact authored breadcrumb trail, use the existing breadcrumb slot
with a grid whose labels use `mode: none`. Keep the current record label last.
Use the same label mode with `forge-details-identity` to keep the identifier
next to the name. Buttons in a `forge-details-card-heading` with labels hidden
show their own captions. Keep editable settings in the shared drawer and
preserve its caller's save, validation and dismissal rules. In an authored
settings drawer, use `bodyClassName: forge-details-drawer-body` for the
shared scrolling body, `forge-details-editor-sections` for its content,
and a titled `details.card` with `forge-details-editor-section` for each
group. Keep the native fields in a one-column grid inside each card.

The same summary and breadcrumb anatomy can bind ordinary native controls:

- A `details.summary` may declare direct `details-summary-name`,
  `details-summary-identifier`, `details-summary-status`,
  `details-summary-description` and `details-summary-action` child roles.
  Saved-value slots use read-only label presentation; an action slot keeps its
  ordinary native controls and command lifecycle. An explicit status appearance
  wins; otherwise the shared status tone map applies to its displayed value.
  An optional `details-summary-pacing` child binds one producer-supplied object
  to the existing summary pacing graphic (`percent`, `timePercent`, `status`,
  `budget`, `day`). Supply `status` and `unavailableReason` for the neutral
  gauge when no valid pacing percentage is available. The pattern supplies
  no budget or schedule calculation. With no gauge, summary metrics and any
  breakdown use the available width. See Details Summary in the catalog.
- A `details-summary-metric` child has a title plus
  `details-metric-current` and optional `details-metric-lifetime` children.
  `details.metrics` renders those same metric roles without another summary.
  Zero is a value; absent current data may use an available lifetime value.
  Empty metric rows are omitted. A `details.metrics` region with no values uses
  the shared empty state, with its optional title/subtitle supplying the copy.
  Native datasource boundaries retain loading, failure and stale handling.
  No totals or comparison values are calculated by the pattern.
- A structured `details-breadcrumbs` region declares home, parent and current
  child roles (`details-breadcrumb-home`, `details-breadcrumb-parent`,
  `details-breadcrumb-current`). Group leading parents in
  `details-breadcrumb-compact` to collapse them before the remaining parents.
  A parent may contain a `details-breadcrumb-label` read-only child when its
  saved display name belongs to a different source from the original action.
  Keep the action's source, arguments and predicates on that original control.
- A `details.card` child with `role: details-card-controls` supplies its existing
  controls to the shared card header. Inside this opt-in composition, native
  report/chart titles follow the containing section label rather than repeat it.
  Legacy cards and unstructured summary/breadcrumb children retain their path.

For example, a saved native metric needs no new expression or formatter:

```yaml
kind: details.metrics
dataSourceRef: recordTotals
fetchData: false
containers:
  - id: amountMetric
    role: details-summary-metric
    title: Amount
    containers:
      - id: amountCurrent
        role: details-metric-current
        items:
          - {id: amountValue, type: label, scope: metrics, dataField: amount, format: currency2}
```

The native binding, dynamic properties, visibility and permission predicates
remain authoritative. Preserve their original ancestor conditions when moving
controls into slots. Breadcrumbs keep keyboard and pointer activation on the
original callbacks; registered host operations retain strict dispatch and their
read-only/disabled guards. Hiding the current crumb does not turn the last
admitted parent into a current-page label. Overflow uses the shared menu and
focus behavior. Check light/dark, narrow layouts and contrasting theme values
through this same component path; no brand selects different functionality.

Saved Settings may use DetailView or ordinary read-only label fields when
their existing value maps or formatting callbacks are needed. Use a
`forge-details-saved-settings` stack of `forge-details-saved-section` groups,
with `forge-details-saved-fields` on a left-label grid. The grid's label width
is `minmax(0, 1fr)`, row height `auto`, row gap `0px` and column gap spacing-2.
The Settings pattern supplies the same section, row, value and semantic type
treatment as DetailView. Bind these labels to the saved collection or existing
read-only metrics; keep the original option labels, formatting and visibility.
Do not bind a saved summary to the editable form or invent another formatter.

An action drawer with one direct `content.draftForm` and no explicit `actions`
lets that form own its footer. For example:

```yaml
id: recordSettings
title: Record Settings
dataSourceRef: record
properties:
  presentation: action-drawer
  drawerSize: medium
  searchable: false
content:
  id: recordProperties
  dataSourceRef: record
  draftForm:
    wrapContent: true
    validate: Records.validateProperties
    confirmDiscard: Discard unsaved changes?
    submit:
      commandId: record-properties-save
      dataSourceRef: recordWriter
  items:
    - {id: recordName, label: Name, type: text, scope: form, dataField: name}
```

Keep the complete original form specification, model, field guards and save
command. Use the existing `wrapContent: true` to keep fields inside the form's
native pending fieldset. The shared footer places the existing form's Apply beside Cancel;
it does not replace its named/schema validation, defaults lifecycle,
permission predicates, command guard or authoritative synchronization. A
read-only form omits Apply according to its original `submitWhen` rule.

Cancel, the close button, Escape and outside dismissal use the same retained
reset baseline and `onReset`. A declared `confirmDiscard` replaces the footer
with Keep editing and Discard changes in the same drawer. Pending or unresolved
commands block user dismissal; confirmed Apply uses the command executor's
existing presentation check before closing. Existing `onClose` vetoes and
`closeDisabledWhen` remain in force. Explicit dialog footers, table-action
drawers, normal dialogs and standalone page forms retain their existing
ownership and controls. Do not wrap a Settings form in a table editor to gain
footer placement: table-only feedback and required-mark rules stay with tables.

This form behavior is shared across themes. The drawer keeps its native
accessible name, focus trap and return focus; confirmation does not replace the
drawer or backdrop. Review clean, dirty, invalid, read-only, saving, failed and
confirmed success states in Light/Dark and a contrasting theme, plus phone
width and keyboard dismissal. `ViewDialog.drawer.render.test.jsx` exercises
the real authored path alongside the existing form and table-drawer checks.

## Ownership and release flow

Forge changes are reviewed visually first, then released as a versioned
library. Agently updates its Forge dependency and composes the approved
patterns into the application shell. The owning workspace selects patterns in
its metadata and publishes the semantic catalog values. A token-value
change can flow through the catalog without a Forge code release; a component
or pattern behavior change requires a Forge release followed by consumer
updates.

The installed Forge version must be treated as the production truth. Local
worktree previews are review artifacts until the Forge package and consuming
applications are released and verified together.

A host can supply its own style export to inspect its Global → Alias → Semantic
graph, resolved Light/Dark values, typography, and geometry in a local preview.
Keep host token exports and font assets with their owner.

## Local component documentation

`design-system-2-library.html` is the shared library entry point. It contains
106 examples across the retained reference components and Forge-specific
components and patterns. Open Searchable Dropdown as a field or choose In a
prompt to review the inline trigger. This is a
local review website; building it does not publish a site, a package, or a theme.

The gallery, searchable sidebar and component routes share
`src/demos/theme/componentCatalog.js`. Each entry records its implementation
owner, documented variants and states, anatomy, usage, practices to avoid,
interaction behavior, keyboard behavior, responsive behavior and semantic roles.
`CatalogExamples.jsx` uses the actual existing Forge/Blueprint components or
explicitly identified semantic HTML compositions. Compositions are not new
public component exports. Dashboard composes the native sections, KPI metrics,
mixed-series Chart with its spend bars, plan line and Chart/Table access, sortable Report
Table, date range control, progress, statuses, Banner and review actions. Its
responsive layout and illustrative local callbacks do not branch on a theme.
The component page includes a live playground,
variant and state examples, source, documentation and resolved theme values.
Chat Layout links to the composer, messages, report and form examples, and
to the list, tabs and count badge used by the starter browser. Chat Composer
links to Searchable Dropdown and Dropdown Option. Review Analytical Report
with the Inline content variant for chart, table, metric and warning output
inside a conversation. Agently owns how prompts bind to authorized lookup
sources and how the host opens a report, handles failure, or retries.
The catalog uses one default control size in its gallery, examples, foundations
and documentation. Icon Button additionally offers Small through the existing
compact icon API, with its target supplied by the semantic theme.

Chat Composer showcases attachments, Tools, microphone and Send/Stop controls.
The Plus menu opens the file chooser with **Upload a file** or the native
camera dialog with **Add a Photo**. Preview attachments are kept locally
and can be removed from the draft.
Its theme can keep these controls compact as the chat narrows into an overlay
or split panel. The tool-activity recipe uses independent native disclosures
for working steps and command output. The shared stylesheet supplies the neutral
`forge-text-shimmer` motion; the selected theme supplies its text colors, size
and duration, with a static treatment for reduced motion and forced colors.

Open **Analytical Report** and select **Inline content** to review the compact
metric card, chart with the Chart and Table switch, sortable Report Table, and
borderless warning together. The example runs through Forge's report compiler
and renderer with synthetic data. Agently's request lifecycle specimen covers
the live chat failure notice and its Retry action.

**Filter Chips** includes a **With icons** example. Each option can supply
a decorative Lucide icon, and authored multi-select fields with
`appearance: pills` use the same control and selection behavior.
**Field** includes Hover and Typing presets alongside its editable example.
The Input examples use the same country picker, currency picker, and HTTPS
prefix as authored fields. Phone and Money choices come from the caller.
An amount with a fixed currency uses the same Money layout.

**Full Screen** uses `FullScreenPattern` from `forge/patterns`. Pass the
title, the existing close handler, the section content and the footer
actions. Sections have stable IDs and can receive error counts from the
form's validation owner. The pattern manages section navigation and
exposes `focusSection(id, field)` for the first-invalid-field flow.
Blueprint Dialog owns modality and focus return, while the consumer
owns validation, drafts and submission.
Authored window dialogs opt into this layout with `forge-fullscreen-dialog`.
Primary mutation actions validate the form before submission, including actions
that close the dialog after a confirmed save.
Keep the dialog's existing data sources, actions, and close conditions. The
dialog renderer places its authored sections inside the shared pattern.
Keep the primary action available while an editable draft is incomplete.
On activation, show inline validation and focus the first invalid field so it
is visible in the form's scroll area. Keep permission and pending-work guards
in the owning action, and run the submit handler only after validation passes.

Routes use `#components/<component-id>`, `#category/<category-id>`, `#variables`,
and `#guidelines`. Foundations use `#foundations` within the same library shell.
The existing broad review specimens remain at `#specimens`;
existing `#foundation-*` and `#ds2-*` specimen links remain supported.

For workspace visual review, launch the library with
`VITE_DESIGN_SYSTEM_THEME_CSS` pointing to the prepared workspace stylesheet.
The stylesheet must resolve in the preview, including its registered fonts.
Without it, the catalog displays the neutral review and cannot demonstrate
the workspace's colors, typography, or surface boundaries.

The existing `VITE_DESIGN_SYSTEM_*` asset inputs supply the host theme. A local
review can load an export of the authoring service's Global CSS working draft;
reviewing that export does not require publishing the resource. Shared
catalog code defines no competing palette, font assets or runtime token source.
The Variables view reads the semantic variables actually emitted by the loaded
theme stylesheets. Component pages show the corresponding source variables
beside their Forge renderer roles. The display follows the active mode and does
not maintain a second token map. It complements the complete Global → Alias →
Semantic visualizer described above.

Coverage status distinguishes an existing component, a composition recipe and
an implementation gap. The remaining Splitter keyboard limitation is outside this catalog.
The removed rich-text entries do not add an editor capability.
Bottom Sheet, Bottom Sheet Switcher, Command Palette, Lightbox and Overlay are removed from the catalog.

Multi Selector and Tokenizer keep their 40px field height when many values are
present. Native OverflowList fits up to three tags and a remaining-count summary;
the existing popover exposes the complete editable collection. Multi Selector
uses native MultiSelect customTarget, items and selectedItems: selected options
are excluded from the available menu and return when their tags are removed.

Navigation examples reuse existing primitives. Breadcrumbs uses the native
breadcrumbRenderer and Select for sibling switching, including the current
document. Pagination defaults to compact ghost arrows and one count. Stepper
is a native button composition with numbered circles, descriptions and
icon-only completion/error feedback; its accessible button name retains status.
Validation belongs to the consuming form. Tab List uses SectionTabRail's native
keyboard and overflow behavior. Its underline appearance, stepper colors and
distinct Top Nav compositions consume the host's semantic theme. Layout contains
only Form Layout.

`ComponentCatalog.render.test.jsx` renders every listed variant and state and
checks actual action availability, switch changes and local field binding.
Run it with the existing runtime Vitest configuration. The catalog browser
check covers the gallery, search, component documentation, live button states,
Light/Dark and phone navigation. The original foundation browser check enters
through `#specimens`.

Drawer examples use the native right-side position and size APIs at 360, 560,
920 and 1200px. Customize View, Filter View with back navigation and Condition
Filter are local compositions of the shared controls. Toast uses native intents
and distinct shared icons for information, success, warning and danger.

Tooltips stay dark in both modes with the shared 8px control corner. A title
and description remain noninteractive; the Learn more example composes the
existing hover Popover so its link can receive focus or pointer input. Neither tooltip nor
popover surfaces display a triangular pointer.

Hover Card uses the existing Popover class slot and shared surface-radius role
for both panel layers. Structured hint typography keeps a semibold heading,
muted supporting text and a separate action. Toast close uses the native minimal
action slot with the shared X icon. Each status also has an auto-dismiss example
with no close action and the native four-second timeout, including native hover
and focus pause behavior.

Charts use the native renderer for every catalog variant and state: bars,
lines, area, stacked bars, long-label comparisons, pie, donut and heatmap.
Choose a type for the question being answered. Keep units, period, complete
labels and the native table view available. The loaded theme supplies the six
series roles and readable primary/secondary chart text. The themed specimens
author their explicit range and matrix palettes from those same loaded values.
Independent fixture palettes and explicit producer metadata remain intact.
Legacy chat chart fences also consume these semantic roles for their default
palette, axes, legend and tooltip. Explicit authored palettes must be selected
from the approved workspace library by their producer.

Charts and Metrics have native examples at full report width, 560px split
width and 320px chat width. Metrics reuse report KPI blocks and distinguish
zero, unavailable, failed and long values. The document report root supplies
the existing container-query boundary so metric groups stack inside narrow
panels independently of the browser width.

Use the Tab List catalog’s Segmented variant for a compact pair of views of
the same content. Apply `forge-segmented-tabs` to the existing Blueprint Tabs
and supply each Tab with its matching panel. In a document report, Chart and
Table use that track and the report’s existing view selection.


### Dropdown panel and options

The outer panel owns a single 1px border. Option rows have an 8px radius and
zero border. A selected and disabled option keeps the selected text color
and uses a softer selected fill. Anchored menus open 4px from their trigger.

### Dropdown option with fields

Use `MenuFields` and `MenuField` to group labeled choices in an anchored
panel. Chat Tools uses this group for Agent, Model and Reasoning. Each field
uses the standard dropdown choices and accepts the same selected value,
disabled items and change callback in every theme. Escape closes the open
choice list first and returns focus to its field.

The default group width is 280px, capped by the panel. The panel inset and
field gap are 12px. An 8px gap separates each Small caption from its field.
The shared `menu-field-*` variables expose these values to the theme.

Chat Starter and Recent conversations use `List` and `ListItem` for their
native button and link rows. Task categories use Contained tabs with
`CountBadge`. Task search uses the shared text field, including the clear
action and focus return.

### DS2 export menus

When an authored List Page supplies Actions and a native export, compose Export
inside Actions. Keep Actions available without selection while row operations
retain their original permission and selection rules. Export, CSV and XLSX are
text-only options; Export keeps its trailing Lucide chevron, vertically centered
with the label in the standard menu row. Standalone Export also uses text and a
trailing chevron. Preserve native hover/focus submenus, the shared anchored-panel
gap, keyboard-only inset focus, and pointer activation without a ring or shadow.
Keep the native exporter mounted through menu dismissal and preserve formats,
scope, file naming, column order, limits and error announcements. Baseline keeps
its existing icons and presentation.

### Shared action-menu trigger adoption

Dropdown Menu composes the existing Secondary Button for outlined action
triggers. Pages reuse that variant’s default, hover, pressed/open and disabled
semantic colors and borders, content width, 40px control height, 8px radius,
16px inline padding and 8px icon gap. Native aria-expanded retains the pressed
appearance until the owning menu closes. Ghost and field selectors retain their
own documented variants; List Page must not stretch Actions to field width.
Creation and Actions use spacing-4 (16px), including grouped operations.
Pointer/touch adds no focus decoration; native keyboard modality retains the
shared inset indicator in both modes. Baseline and legacy remain unchanged.

Table Export reuses native MenuItem and the shared 4px panel gap. Its native
collision handling prefers right, then left; vertical shifting keeps the options
within a short viewport before vertical fallback is considered. This setting
belongs to Table Export only; ordinary menu limits and navigation rules stay
with their own components. The transparent hover surface keeps constant geometry
during a flip; only the inner panel aligns to its opening direction. Blueprint’s
300ms hover-close delay permits pointer transit to CSV/XLSX without a second
listener, state owner or timing mechanism. Leaving both surfaces closes the
submenu normally. Keep native option activation, disabled admission, Escape
and focus return. Catalog and consumers load the exact exported Global CSS
definition and retain its revision/hash receipt.

### Left-navigation flyout limits and foreground

In DS2 only, direct destinations and menu categories share the navigation
semantic default foreground for both Lucide icon and label. Hover, current
destination, open, disabled and inset keyboard focus retain their independent
native states. An unselected category retains hover styling while its menu is open.
Only its native current destination selects it.

Only left-navigation flyouts remove the shared menu row cap. Show every current
category destination together while retaining the existing outer viewport
constraint and native collision placement. Other menus, field selectors,
filters and date pickers keep their defined limits. Verify both color modes,
real pointer and Tab/Shift+Tab, and restoration of Baseline and legacy themes.

### Left-navigation state contract

Side Nav exposes Fixed rail with one level of category options. There is no
nested-menu variant in this component.

Default, hover and selected are distinct states. Default uses a transparent
background and navigation foreground. Hover uses the neutral navigation
background with semantic blue for both Lucide icon and label. An unselected
category retains that hover treatment while its menu is open. Only the native
current destination (`aria-current`) selects its category after a destination
is chosen; opening or focusing its menu does not select it. The current category
keeps its selected treatment when another category is open.

This is a left-navigation category exception to the ordinary ghost-dropdown
open-state policy. Other dropdowns and settings panels retain their own
documented behavior. Keep the shared 2px menu-row gap; only left-navigation
flyouts omit the ordinary row cap, retaining the outer viewport constraint.

Check default, hover, pressed, open, selected, disabled, validation and keyboard
states wherever the component supports them. Compare each component with its
own catalog specification on the actual consumer in both color modes; retain
the native pointer and inset keyboard-focus behavior and every other theme.

### Navigation flyout sizing

NavigationFlyout's content fills the complete anchored panel, including when
its trigger makes the panel wider than the preferred menu width. The heading
and options share that content width; menu options retain their normal inset,
row height, typography and states in both modes. The host's compact workspace
rail remains the same width inside its existing phone drawer; its own native
modal lifecycle and conversation-history width stay with Agently.
