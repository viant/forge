# Shared design-system foundation

### Reporting period labels

The web `dateRangePreset` control accepts `properties: {timePrecision: hour}`
for reports through the last complete hour in the declared calendar zone.
For example, Month at 00:24 UTC on June 12 ends June 11 at 23:59.
Week includes seven preceding days plus the current partial day.
The partial-day checkbox refreshes eligible rolling periods in one change.
Custom dates remain inclusive civil days unless both `startTimeField` and
`endTimeField` are bound. With those fields, Apply dates commits civil days
and their separate 24-hour `HH:mm` values together. Controlled dashboards and date-only
controls retain their existing behavior.

Set `monthToDateFirstBrowserDayUsesLastCompletedHour: true` in the hourly
control's `properties` to use the last completed hour for `month_to_date` on
day one in the browser calendar, even with Include Today off. The date range
and cutoff still use the declared calendar zone. The selected preset and
checkbox value remain available as the original request inputs.

Set `properties.resolvedEndTimeField` to a distinct window form field to bind
the resolved named preset's end time alongside its dates. The value uses
`HH:mm`, with `23:59` for a full day. Applying Custom clears the preset field
and commits any configured Custom times to their own fields.

For a bounded Lifetime label, point `lifetimeStartSelector` and
`lifetimeEndSelector` at ISO timestamps in the signed data source metrics.
Use `lifetimeStart: ''` for an unbounded report and an optional `minDate`
for the earliest displayable date. A missing start leaves the label as Lifetime.
The same label and keyboard controls apply across themes. Native date-only
controls do not present the web hour suffix.

Declared planar region maps use the shared `GeoGeometryMap` component with
semantic typography and Button region selectors. See [the geometry contract and
synthetic runnable example](geo-geometry.md) for Point/Polygon/MultiPolygon shapes,
keyboard selection, missing-value states, and matching canonical print paths.
This opt-in map does not change the legacy world or US tile appearance.

Legacy report tile and world maps adapt their detail sidebar to the widget's
container width. A map placed in a narrow dashboard column stacks its selected
area and ranking below the map, even on a wide screen. Compact tile spacing also
follows the widget width; source values, labels and rankings remain unchanged.

The renderer supplies generic behavior, semantic hooks and neutral fallback
recipes. Workspaces supply palettes, font assets, reviewed values, business
content and variant selection. Customer styling never belongs in shared code.

## Checking theme contracts

Shared appearance checks must follow the selected theme's semantic roles. Test
that supplied colors, typography, spacing and control roles reach the rendered
component, including light/dark changes and owned portals. Resolve CSS aliases,
relative units and color serialization in the browser rather than copying a
current palette or pixel value into a general assertion.

Keep role-binding guards independent of fallback values. A supported neutral
fallback may change without removing the primary role; replacing that role with
a fixed component value must still fail. Exact appearance expectations belong
to an explicitly named theme or independently authored fixture, not every theme.
The existing theme preview accepts a theme identifier so the native provider can
be exercised with Baseline, the DS2 profile and contrasting synthetic values.

Keep behavior checks: keyboard and focus, disabled/invalid states, retained edits,
selection, sorting, paging, loading, responsive fit, readable touch targets,
reduced motion and report/data correctness. Authored column widths, synthetic
probe values and accessibility minima are test inputs or behavior contracts;
they are not a universal visual palette. Preserve supported legacy behavior.

`npm run test:workspace-theme` runs the role checks and browser theme matrix;
`npm run test:schema-form-layout` retains form layout coverage. Both already run
in the design-system workflow. These checks supplement the existing CSS color
role guard and focused typography guards; they do not claim an exhaustive lint
of every style declaration.

## Editable theme packages

Use the existing style-resource definition as the portable design package:
`schemaVersion: 1`, `css`, optional `tokens`, embedded `fonts`, and a host-owned
`themeCatalog`. The catalog carries named profiles, Light/Dark mode values,
`defaultTheme`, and `defaultMode`. This is authored data consumed by the existing
runtime, not a separate renderer or a new npm package for each visual theme.

Forge already exports the reusable implementation through `forge/theme`,
`forge/components`, `forge/resources/scopedStyles`, and
`forge/resources/workspaceFonts`. Hosts reuse `prepareResourceStyle` to prepare
the definition, install its fonts, and apply its CSS. `ForgeThemeProvider` and
`ForgeThemeBoundary` propagate the selected profile and mode to content and owned
portals. The host owns package loading, profile selection and publication.

Keep palettes, brand fonts and editable theme values in the host's style resource.
Keep component anatomy, states, interactions and neutral fallback recipes in
Forge. Shared components consume semantic variables such as `--forge-text`,
`--forge-control-bg`, `--forge-table-header-surface`, and the typography roles.
New tables that reuse the native shared implementations inherit the same recipe.
Custom or legacy renderers require explicit adoption; a package cannot change
components that do not consume its roles.
The virtual Markdown grid in chat uses the shared table frame, header, row
colors and typography. Its native grid retains column resizing, formatted
Markdown cells and the original pagination and export behavior.

Design System 2.0 is an opt-in profile. Its visual overrides require the
existing `design-system-2` theme boundary, including owned portals. Other
profiles retain their existing recipes. Profile-specific chart caption sizing
and menu selection treatments use the existing theme context; they do not
change the defaults of Baseline or unthemed consumers. The host's theme picker
selects the complete color, typography and component appearance together.

The root theme provider reuses the shared scrollbar activity handler through
one native scroll capture listener. Design System 2.0 keeps native thumbs thin and transparent at rest,
reveals the semantic thumb during scrolling and fades it afterward. The shared
theme owner covers ordinary, split, overlay and nested scrollers. Baseline and
forced-color behavior retain their existing appearance; no scroll-following or
reading-position model is added.

While scroll events continue, refresh the existing native fade animation instead
of cancelling it and briefly exposing the hidden base style between events.
Overlay thumbs follow native scroll coordinates without a position transition.
Thumb dragging reads the current native range on every pointer move, so appended
rows cannot leave the handle attached to the previous page's range. Hover keeps
an already visible overlay thumb available to grab; leaving it restores the
current shared activity state. The native viewport retains its reading position
and keyboard use.

Primary-button border, fill and label bindings follow the component's own
default, hover, pressed and disabled semantic roles. Enabled borders match their
state fill; disabled retains its independent border. Shared Button and native
toolbar primary actions consume the same mapping, 40px height, 16px inline
padding and button typography. Document the boundary in Button anatomy and show
the active border source alongside fill and label in the catalog variables.

DS2 table-toolbar buttons and header hints reuse Blueprint Tooltip instead of
HTML title popups. Keep native accessible names, sort and menu callbacks and
disabled explanations intact. The shared owned portal supplies the dark hint,
quiet border and typography in either color mode. Other profiles retain their
existing title behavior.
List Page icon hints use “Starred view” and “Filter view”. Its native Customize
and Filter drawers use only Cancel and Apply in the DS2 footer.
Set `properties.clearAppliedFilters: true` on a list page's Filter toolbar item
to show Clear Applied Filters above the filter list when a search or column
filter is active. This button submits `{filter: {}, reset: true}` through
`onApplyFilter`. Applying a blank field omits `reset`. Keep the catalog's
anatomy, active semantic bindings, states, usage and keyboard guidance aligned
with every component change, alongside its actual shared example.



Document composer Tools uses the installed Blueprint Select and shared anchored
menu recipe for Agent, Model and Reasoning only in Design System 2.0. The existing
options, selection callbacks, Default choice and disabled state remain owned by
Composer. These nested listboxes reuse portal placement, keyboard selection,
focus return, scrolling and selected-option styling. Other profiles keep the
existing native SelectControl pickers.
Composer menu actions, including file and camera attachments, use the regular
body weight in Design System 2.0 rather than the button label weight.
The attachment menu fits its content and existing padding, within the native
viewport constraint. Tools retains its field width.

Chart axes, values, legends and tooltip text consume chart text roles rather
than series colors. Category-range labels and heatmap axes follow the same
recipe; heatmap cell labels retain contrast against their individual cells.
Default series consume the six chart-series roles supplied by the workspace.
Explicit producer palettes keep their metadata contract and must be authored
from the approved workspace library. Signed series can optionally declare
`positiveColor` and `negativeColor` beside `pointColorMode: "bySign"`; use
six-digit hex values for matching UI, print/PDF and native XLSX fills. Each
omitted side retains its existing theme/default color. See the
[signed-series example](reporting.md) for authoring and zero/missing states.
Use the native Chart/Table switch when the exact values matter.

Changing supported color, typography, spacing or state values does not require
a Forge code release. Adding a new component, state or semantic capability does.
Review that capability in its owning shared component, release it, then update
the consuming host before activating a package that depends on it. Never publish
private theme data or font assets in this public repository.

An authoring host can version the style definition using its existing working
draft, immutable stamp and selection/release workflow. Saving a draft is distinct
from activating it. Compare the current remote definition before importing a
local package, retain the prior selected revision, and verify both modes plus
hover, focus, pressed, disabled, validation and portal states before activation.

Comparison bars adapt to their own panel width. In narrow dashboard columns,
the label and value remain above a full-width track even on a wide screen.
Wide panels retain the inline label/track/value layout; the existing phone
layout and keyboard selection behavior are unchanged. The neutral comparison
width specimen verifies signed, zero and unavailable values at both sizes.

## Design System 2.0 focus policy

Every existing and future component follows the same opt-in focus policy.
Pointer clicks, touch activation and committed selection do not add a focus
outline, outer ring or glow. Keyboard navigation keeps a visible indicator
inset inside the existing component border, using the semantic focus width and
color. Filled primary actions and checked controls use their contrasting
semantic foreground so the inset remains visible.

The root ForgeThemeProvider reuses Blueprint's installed FocusStyleManager.
The shared foundations.css recipe covers controls and owned portals; do not add
another modality tracker, wrapper or per-component switch. Compound fields and
the chat composer use one indicator on their outer field border while editing,
without a second ring on transparent inner inputs. Hover, selection, validation
and disabled states remain separate. Other profiles keep their native behavior.
The catalog includes this rule in every component's accessibility guidance.

Ghost dropdown triggers remain visibly selected while their owning menu is
open, using the semantic selected background and interaction foreground. The
surface consumes the existing --forge-button-active-bg hook, which preserves
the ghost pressed color when its default selected-background role is transparent.
The
shared recipe reads the native aria-expanded/aria-haspopup state, including
Select's target wrapper; do not add another selected-state flag or click
listener. Pointer movement into the menu does not clear the trigger state.
Native dismissal, option activation and Escape clear it when that menu closes.
Nested selection leaves a containing settings panel selected while it is open.
Hover-only tooltips and disabled triggers do not acquire this treatment.
This rule applies to existing and future Design System 2.0 ghost text and icon
dropdown triggers. It is separate from the keyboard-only inset focus indicator;
Baseline and legacy themes retain their existing appearance.

Report date filters, dashboard date ranges and report rerun dialogs reuse the
registered date widget when Design System 2.0 is selected. Civil dates retain
YYYY-MM-DD values; required/disabled state and existing apply/run callbacks stay
with their owning report. Other profiles keep their previous controls.
Native single-select fields use the browser's customizable select popup where
supported: the shared 8px menu inset, separated full-width options, semantic
hover/selected/disabled colors and quiet rounded border. Their HTML select,
refs, form validation and native keyboard contract remain unchanged. Browsers
without customizable select retain their existing native popup. Listboxes and
multi-select elements retain their own presentation.

## Foundation map

The document Composer reuses its existing showAbort/onAbort action in the Send
position. While showAbort is true, only Stop response is rendered there, using
the same primary button class, dimensions, focus and touch target. Otherwise Send
returns. Draft entry, attachments, queue/steering and the abort callback retain
their existing behavior. DocumentChat.render.test.jsx checks the exclusive action,
callback and retained draft; host browser proof exercises the real specimen.

| Foundation | Existing contract and use |
| --- | --- |
| Colors | Core's surface, text, border, interaction, disabled, validation, status and data roles. Use meaning rather than a palette color name. |
| Typography | Complete portable roles below, including all five properties. HTML semantics remain independent. |
| Spacing | spacing.1 through spacing.6; component insets and gaps consume them. Breakpoints belong to the owning shared pattern. |
| Borders/radii | border.width, control.radius, radius.surface and radius.pill. Ordinary surfaces use quiet borders. |
| Elevation | Existing --forge-overlay-shadow plus --forge-modal-shadow. Neutral recipes live in foundations.css; workspace CSS assets may select reviewed recipes. |
| Icons | Icon from forge/components or forge/theme, with finite lucide: names and currentColor. Known legacy action names retain their meaning using Lucide equivalents; unmapped producer names retain the existing Blueprint fallback. |
| Focus | focus.color, focus.width and focus.offset, including icon actions and controls. |
| Motion | motion.fast and the neutral --forge-motion-easing recipe. Reduced motion removes transitions and loading rotation. |
| Responsive behavior | Wrapping action groups and content-based fields. New variant buttons provide a 44px coarse-pointer target. Legacy pattern geometry remains its owner's migration scope. |

## Components, variants and states

### Shared pattern library

Forge implements shared components and patterns for workspace hosts. Import
reusable components from `forge/components`; import composition patterns from
`forge/patterns`. A pattern owns its markup, variants, interaction behavior,
accessibility contract and semantic variable names. Agently composes these
patterns into the application shell. Each workspace selects them in its own
metadata and publishes its token values.

### Native window selection in an embedded viewer

`WindowManager.workspaceRuntime` forwards the existing runtime panel contract.
An embedded host can provide `{selectedId, onSelect, tabVisibility: 'never'}` to
retain its own selected native window without selecting a top-level application
tab. Omit `selectedId` to retain the original global selection behavior.
`tabVisibility` reuses the runtime's `always` (default), `auto` and `never`
values; a hidden rail retains a named panel without a dangling tab reference.
Admission, resource loading, dirty-close checks, native identity and retention
remain with their existing owners. The host must call native recovery and keep
its outer selection when explicitly opening a new embedded instance.

This is a composition contract, independent of appearance. Use the same native
panels and focus/typography roles across themes. The selection render regression
checks controlled and default global behavior; the workspace runtime render
suite checks hidden-rail accessibility and retained mounted content.

The first public pattern is `SectionPattern`, which supports the semantic
`primary` and `quiet` appearances plus the `flush` content inset. New pages
should use that contract instead of adding page-specific panel CSS. A new
pattern is complete only when its API, states, semantic roles, consumer and
contract checks land together.

Responsive behavior is part of the same library. `responsive.js` owns the
phone/tablet/desktop form-factor contract and the shared roles for touch
targets, page gutters, section gaps and content width. Components use those
roles with container-aware CSS. Hosts can use the same roles in their own
responsive compositions.
### Dashboard composition pattern

`SampleDashboard` is exported from `forge/patterns` for explicitly illustrative
application overviews. The catalog forwards to this same implementation; never
copy its component tree into a host. Its invented portfolio, sample actions and
visible sample disclosure are intentional. It does not read account data,
authorize records or represent live performance. Consumers needing real metrics
must supply their producer-owned data through the existing native components;
do not infer business data in the host or remove the sample disclosure.

The catalog’s **Patterns / Dashboard** is a composition recipe using the existing
`AccessibleSection`, `ReportRuntime` KPI, `Chart`, `DashboardTableContent`,
`ProgressBar` inline appearance, `StatusChip`, `Button`, `SelectControl` and
`DateRangePresetInput`. It introduces no alternate renderer or theme behavior
switch. Start with the reporting period and priority, then summary metrics;
pair completed tasks with planned work, actionable records with goals, and finish
with follow-up cards and supporting signals. The consumer owns records,
authorization and actual destinations.

Use Display for the main Today at a glance heading, Heading for analytical
section titles, Body for explanations and Small for supporting context. Keep
the priority description below the main heading without repeating its title. Retain
native KPI formatting and adaptive Metric values. Group summary KPI cards
without nesting them in another card; related follow-up actions share one
section. Use the existing DocumentPresentationContext for the standalone Chart
so its native heading and trailing Chart/Table control keep their common layout.
The recipe owns page rhythm, column placement and borderless section frames.
Dashboard cards keep the shared semantic surface, radius and spacing in every
theme; field, table and keyboard-focus borders retain their native treatment.
The two analytical columns stretch each row to its tallest card, including the
project table’s existing anchor wrapper. Chart/Table and project scope changes
use the same grid flow. Stacked cards retain their natural content height; do
not add fixed card heights or duplicate measurement state.
All other component paint and fonts remain with the shared components.
Behind Plan and Critical reuse native Segmented Tabs and the existing scope;
the native table panels stay mounted so each retains its own presentation state.
The portfolio grid absorbs the native metric card inset using that same spacing
role, aligning its labels with the section heading without repainting the cards.
KPI changes use the existing secondaryTrend contract and explicit units: positive
values consume success text, negative values consume danger text. Goal comparisons
and gaps use those same semantic text roles without adding a badge background.
Headerless AccessibleSection content retains its native spacing-4 top inset,
including a Chart with its own heading and view switch. Shared Link Button has no
inline padding or inline border width, so its text aligns with adjacent content
in section actions, cards and table cells while retaining its vertical target.

The native Chart supplies inspection, Chart/Table access, semantic series and
daily bars for completed tasks and a plan line with a named legend.
The date control uses the library specimen’s standard presets and field width.
The illustrative snapshot defaults to January 1–27, 2027, using the existing
Month to date preset. The control supplies the visible period; the summary
metrics keep their accessible region name without repeating a period heading.
Date edits stay uncommitted until the existing
Apply action; a committed range updates observations and their aggregates
together. Chart and Table use the same native Segmented Tabs, associated panels and
keyboard behavior in both document and legacy presentation. Both views share the
live plot's layout extent. The same plot stays in the layout while Table is selected,
hidden from assistive technology and made inert; the existing size observer still
responds to the container. This preserves fixed and content-sized chart geometry
on resize without storing another height. The native table's existing scroll
region keeps rows scrollable and headings visible. Printing expands its rows.
Completed empty results reuse ChartEmptyState in either view. Live series legends
are absent for empty results and failed reads. Loading reuses the decorative
pending legend and native table skeleton; genuine zero values remain real data.
The older non-document cell and dialog presentation remains compatibility scope;
its admitted view switch now shares the same Segmented Tabs.
The native table retains sortable headers, numeric formatting and
its own horizontal scroll on narrow screens. Collapse the surrounding grid
without hiding columns or changing callbacks. Shared loading, empty and error
primitives handle asynchronous states. The example’s figures and names are
independently invented, and review actions remain local. Source and appearance
contracts are documented in the catalog; brand IDs never choose functionality.

### Guided results

Use `GuidedResult` for an authored finding that needs structured checks and a
next step. It composes the existing AccessibleSection, semantic Tag,
Typography, Icon and Button. `dashboard.guidedResult` exposes the same component
through metadata under `guidedResult`; the Go container and window schema retain
that payload. It does not execute data reads, interpret a result or apply changes.

Supply `title`, `scope`, optional one-sentence `summary`, `status: {label,tone}`,
and `checks: [{id,label,status,tone}]`. Producers own the evidence and status
meaning. Unknown checks use the information tone and explicit unknown text;
color always has a label. `nextStep` has a title, optional description and one
optional `{label,prompt}` action. The host supplies `onAction`; without it, the
action stays disabled. Busy actions prevent duplicate clicks, and errors retain
the result and allow retry. Agently sends the prompt through its existing chat
submission path, including its normal authorization and execution rules.

Descriptions and evidence values reuse the report runtime's existing escaped
Markdown body under document presentation. Write a numbered procedure as one
item per line; it renders semantic `ol`/`li` elements with the shared typography
and spacing. Flat lists, emphasis and literal code retain the report renderer's
current coverage. There is no second parser, step schema, new page CSS or
tracking/link execution. FoundationSpecimen and the mounted regression include
actual list items; ordinary descriptions keep their paragraph behavior.

`example: {label,code,copyValue,highlights,note}` displays escaped, non-clickable
source text. Literal `highlights` are escaped before matching. Copy uses
`copyValue` when display formatting differs, otherwise the displayed code, and
announces success or failure. Supply provenance and explicit redactions rather
than inventing an observed example. The example title wraps while Copy keeps
its full width, including in narrow hosts that wrap long text.
`evidence: {title,items:[{label,value}]}` uses
the existing keyboard-accessible section disclosure, collapsed initially.

For an executed inspection, optional `receipt: {title,subject,detail,tone}`
separates the check header from the finding. The existing `title` remains the
finding beneath it; `scope` can state the supported observation. Supply
`values: [{label,value,tone}]` for compact escaped observed values and `limit`
for a material unchecked stage that stays visible. Values wrap in the host
width; an omitted tone is neutral. Producers supply the actual source/date,
completion state and finding. A success receipt means only that the named
inspection completed. Partial/failed attempts need their own accurate receipt
title/tone; the renderer never infers health or an applied repair.

Set `nextStep.collapsible: true` for already supplied instructions. It reuses
the native section disclosure, independently collapsed alongside evidence;
expansion invokes no host action. Section controls are named from their titles.
Keep actual `{label,prompt}` actions for work or input that has not occurred.
Omitted receipt and collapsible metadata preserve existing saved-result layout
and action behavior. FoundationSpecimen demonstrates both presentations with
neutral synthetic content; the mounted test covers independent disclosures,
value escaping, the visible limit and an incomplete-check state.
The receipt body retains its semantic top inset below the header. Collapsible
supplied steps reuse the native section layout and collapsed geometry; the
ordinary inline next-step grid applies only to non-collapsible steps.
Disclosure headers retain a spacing-1 end inset so the native caret focus
outline fits inside the section's clipping boundary.

FoundationSpecimen mounts a neutral synthetic example with confirmed, warning
and unknown checks, Copy, an action and evidence. The required workspace-theme
runner includes the mounted GuidedResult test for disclosure, escaped content,
copy, action/busy/error states. Host rich-content tests cover canonical saved
parts, the ordinary-chat action and passive foreign backends. No legacy HTML
download is offered for this widget; reports retain their own export action.

Document sections keep their semantic surface, foreground and quiet border
inside a legacy dark ancestor, including when Blueprint CSS loads afterward.
The host typography browser check covers this cascade with the real stylesheet.

| Implementation | Supported contract and scope |
| --- | --- |
| Button | primary, secondary, ghost, link, danger; one default catalog size; hover, active, focus, disabled, readOnly and loading. Icon-only actions require a name. |
| WidgetRenderer/Blueprint pack | Text, number, textarea, select, checkbox, radio and SwitchControl bindings. Required/error/helper associations and availability remain intact. Select and segmented roles reach their controls. |
| StatusChip/Blueprint Callout | Use `StatusChip` for compact status labels with neutral/info/success/warning/danger tones. Callouts retain data-forge-status and a typography role. Include text; dynamic results use role=status or role=alert. |
| Card/AccessibleSection | Existing renderer container anatomy, semantic appearance and keyboard collapse. The same implementations are used by Container. |
| Blueprint Popover/Dialog | Theme-owned portals, raised surface/elevation, focus trapping, initial control via onOpened, Escape and return focus. |
| DashboardTableContent/Chart | Existing data-driven components. Populated/empty/loading/error table states and chart typography are demonstrated. The opt-in document table supplies quiet headers, flexible columns and editable row details. Remaining table/chart migration and accessibility review stay separate. |
| Agently shell | Navigation, history, composer docking/transitions and viewer patterns are Agently-owned. Forge owns the shared Chat/Composer recipe described below. |

Use the shared Forge Dialog for table Customize and Filter dialogs, searchable
lookups, and Toolsets. Side drawers keep their native container and actions while
using the same field labels, search inputs and buttons. The host and producers
retain selection, resize, body scroll, filters, saved views and permission
behavior. Toolsets should expose selection state through the existing named
toggle and present a clear empty result when the search finds no matches. Queued
requests open the shared Dialog from the composer. Edit, save and cancel keep
using the host’s existing queued-turn callback.

For a lookup that searches directly as the user types, set `type: lookup` and
`variant: searchable-dropdown`. Supply the existing `lookup.dataSource` and
`lookup.queryInput` for the producer's search parameter, plus
`optionValueField` and `optionLabelField` for the returned ID and name.
The shared dropdown opens below the field when the user enters a search term.
Focusing the field or clearing the search leaves the menu closed. The field has
no search icon. Keep `lookup.resolveInput`, `lookup.outputs` and authored validation.
Search text stays a draft. A chosen row uses the existing lookup mapping,
and leaving the field without selecting restores the committed display value.
Existing lookup fields keep their picker presentation unless they opt in.
Hosted search and ID resolution both include the lookup datasource's declared
window-form parameters. Required scope must be present before either read.

An authored `validationError` marks its field `aria-invalid="true"` and links the
visible error through `aria-errormessage`, including optional fields. The
semantic error color and message recipe apply in both Light and Dark modes.

`StatusChip` owns the borderless, pill-shaped status treatment. Its neutral,
information, success, warning, and danger tones consume the existing semantic
surface and feedback roles in both modes. Basic tables, nested editable
collections, responsive cards, and dashboard table status values use the same
component. Use the existing status column type or a status heading (for example
System Status). A status badge can keep its authored value and tone maps. A
present value without a known tone uses the neutral chip. Empty values use the
table's standard empty presentation. Links and adjacent warning indicators
remain interactive or descriptive as authored. Generic badges and explicitly
configured report visuals retain their own recipes.
Semantic Callouts use the body typography role. Pass shared icons through the
native `icon` slot with `className="bp6-icon"`; the shared recipe aligns the icon
with the first text line and reserves the semantic gap before the message.
The neutral chip mixes the semantic secondary text and surface roles so it
remains a visible chip inside a subtle card without adding a hard border.
Interactive `FilterChips` is a separate control with selected and disabled
states; its older content-widget color recipe remains a review target.

```jsx
import {Button, Icon, StatusChip, Typography} from 'forge/components';

<Button variant="primary" icon="lucide:check" loading={saving} onClick={save}>
  Save changes
</Button>
<Button variant="ghost" icon="lucide:panel-right" hideLabel
  aria-label="Show panel" onClick={showPanel}/>
<Typography as="h2" typeRole="section">Details</Typography>
<StatusChip tone="warning">Needs review</StatusChip>
```

Widget metadata selects `properties.variant`; toolbar metadata selects `variant`
directly. Both reuse Button. New variants reject inline appearance overrides;
use tokens or extend the shared component. Legacy button style props remain
compatible. Optional --forge-button-hover-bg and --forge-button-active-bg hooks
let a workspace select reviewed states; neutral defaults derive from its palette.
Ghost/link hover and pressed states keep their transparent border. Hover uses a semantic background; only keyboard focus adds the focus ring. Existing Blueprint minimal controls reuse that quiet recipe and preserve callbacks, dimensions, disabled state and intent.

The shared action corner is `--forge-control-radius` for primary, secondary,
ghost, link and danger buttons, including their hover and focus surfaces.
Blueprint minimal actions in a themed boundary use the same radius and
`--forge-icon-size` glyph scale. Regular buttons in the shared catalog use one default size. Icon buttons also
provide a Small size.
Variant icon-only Forge buttons are square, with the side following
`--forge-control-height` and the shared 16px glyph size. Coarse pointers raise
the target to the shared 44px minimum. FoundationSpecimen demonstrates these
same default-size controls.

The existing `compact` Button API selects the Small icon target through
`--forge-icon-button-small-size` (28px neutral fallback). The reviewed semantic
theme maps this to its 32px spacing value. Regular Button examples retain only
the default size. Coarse pointers preserve the shared minimum touch target.

Icon uses the installed `lucide-react` package with one currentColor stroke family. New authored icons must use explicit `lucide:` names from `iconNames`. Keep shared size/stroke tokens; do not mix another icon package or draw replacement control glyphs. The legacy avatar API retains its names using Lucide equivalents; decorative wink/sticker faces share Smile, nervous shares Frown, and group variants use UsersRound.

Icon accepts `name` and optional `label`. Informative standalone icons have a
label; button icons are decorative because their action supplies its name.
Unsupported Lucide names and variants fail explicitly. The finite registry uses
named imports from pinned [Lucide React](https://lucide.dev/guide/react/), with
no CDN or dynamic download. Extend it with an example and test in this owner.

For owned drawing assets, `Icon` also accepts `iconSvg={{viewBox: [0, 0, 24, 24],
paths: ['M3 4L18 4L10 19Z'], fill: 'currentColor', stroke: 'none'}}`.
The portable geometry supports path strings and rectangles (`x`, `y`, `width`,
`height`, optional `rx`). Omitted paint fields retain stroke-icon defaults:
`fill: 'none'`, `stroke: 'currentColor'`, rounded strokes of width 2. Paint fields
accept only `none` or `currentColor`; markup, URLs and arbitrary attributes are
never forwarded. Invalid geometry renders nothing. An authored `name` retains
precedence, and labels follow the same accessibility contract as named icons.
Geometry inherits the shared icon size and stroke-width tokens. Asset ownership
and conversion to drawing coordinates remain with the authoring workspace.

The existing theme-preview.html now includes FoundationSpecimen plus the complete
TypographySpecimen. Browser checks cover real actions, selection, dialog focus,
table states, reduced motion and role propagation at desktop and phone widths.
Render checks reject customer branding in the new shared source and inline
appearance on new variants. The specimen runs with neutral shared fixtures or
externally supplied workspace assets. This is bounded foundation evidence, not
a claim that every legacy control, table interaction or device has migrated.

## Existing component appearance

Existing tab rails, container/form chrome, chips, lookup controls, tree browsers,
chat, content actions, terminal chrome, dashboard/catalog/builder panels, workflow
primitives, reader authoring and window editors consume the same surface, text,
border, interaction, focus, disabled and feedback roles. Code-like UI text uses
the existing code-family role; the host chooses its font. Component geometry,
producer metadata and callbacks remain unchanged.

Literal values inside `var()` remain neutral fallback recipes for unthemed
consumers. Central Blueprint defaults, camera/document backing and image opacity
masks retain their distinct purpose. Authored data palettes, contrast calculated
from data colors, syntax highlighting and canonical print output remain owned by
their existing renderers. They are not interface surface selections.

`semanticStyles.contract.test.mjs` checks all source stylesheets for direct paint
outside those bounded exceptions. The normal workspace-theme check includes it;
new component chrome must consume existing semantic roles too.

## Shared web table styling

### Contextual server ordering

When a mapped server sort requires another input, declare a synchronous
`table.on` handler for `onApplySort`. The web table sends the same
`columnId`, `direction`, `parameter`, `value` and `fetch` arguments as
`dataSource.setSort`, with `restoring` set for saved preferences.
The handler sets any related inputs, calls `dataSource.setSort` once and
returns `true`. A rejected choice leaves the current order and preferences
intact. An exact order already seeded by the caller needs no second read.

For example, a score may only be sortable for a selected comparison.
Set `disabledWhen: {source: windowForm, field: comparison, empty: true}`
on that sortable column. Its heading stays visible when the comparison is
cleared. The window should clear the related server order and inputs in
the same change. Row-specific conditions continue to affect individual
cells. Tables without the handler keep the standard server sort behavior.

List tables, editable collections, report tables and report editing tables share
`src/components/table/tableTheme.css`. Their common geometry and appearance
consume workspace roles documented in [Table behavior](table-behavior.md).
Update that shared recipe when a pattern changes; do not create a separate table
renderer or page-specific styling copy. Workspace CSS owns brand values.
Producer-declared data formatting, permissions and interactions retain their owners.

Shared table toolbar and pagination controls consume the same workspace surface,
text, hover, disabled and font roles as other controls while retaining their native
dimensions and callbacks. Danger actions can select `--forge-danger-hover-bg` for an exact workspace-owned
state color; otherwise the existing neutral recipe remains.

## Anchored panels stay visible

The Action catalog's **Dropdown option** page is the shared option specimen.
It renders the same Blueprint `MenuItem` used by action menus, the calendar's
month/year lists and Complex Selector. Review its leading/trailing icons,
descriptions, scrolling, hover, selected and disabled states there. Workspace
Global CSS owns the shared menu inset, option gap, full-width highlights and
container/option radii; individual consumers must not copy those recipes.
The native Select owns listbox navigation and selection. The native Popover
owns dismissal; nested calendar menus use its existing `captureDismiss` option.

Use `Popover` from `forge/components` (or `forge/theme`) for anchored menus,
settings panels and contextual content. Library-owned Select panels receive
`anchoredPopoverProps(existingProps)`. The preferred placement describes intent;
it never forces a panel outside the visible viewport.

- Try the preferred side, then available bottom/top/right/left alternatives.
- Keep at least 12px from viewport edges and a 4px gap from the trigger when
  space permits. Shift inside those edges if no side fits completely.
- Render through the existing theme-owned portal using fixed positioning so
  scroll containers and headers cannot crop the panel.
- Limit oversized panels to the viewport with internal scrolling. Every action
  remains reachable; never hide overflow or shrink text to make a menu fit.
- Reposition on scroll, viewport resize and content-size changes through the
  existing positioning engine. Keep Escape, outside-click dismissal, trigger
  focus return, disabled states and nested controls working.
- Neighboring menus in one toolbar share a vertical placement decision based on
  the tallest menu before either opens. If it cannot fit above, both open below;
  if neither side fits, both use the roomier side with internal scrolling.
  Recompute together on content, layout, scroll and viewport changes. The shared
  document composer implements this for its attachment and Tools controls.
  Individual horizontal shifting and natural panel sizes remain intact; child
  popovers do not independently flip away from the group's chosen direction.
- Native browser select menus keep browser positioning and keyboard behavior.
  Tooltips and modal dialogs retain their distinct semantics. Do not implement
  anchored panels with absolute top/bottom offsets or import raw Blueprint
  Popover in application/component code.

```jsx
import {Popover, Button} from 'forge/components';

<Popover minimal popupKind="dialog" placement="top-start" shouldReturnFocusOnClose
  content={<div role="dialog" aria-label="Options">...</div>}>
  <Button variant="secondary">Options</Button>
</Popover>
```

The shared composer, registered controls, record/media previews, report menus,
table controls and host popovers use this path. The neutral anchored-panel
specimen demonstrates all preferred directions and oversized content. The
existing required workspace-theme command checks viewport edges, clipped
parents, scrolling, resize and Escape/focus, and rejects new raw Popover imports.
This is web behavior; native applications retain their platform interaction.

## Global Search Bar

Use `GlobalSearchBar` from `forge/components` for a persistent search field with an
anchored panel and vertical result categories. Compose it into the host's header or
navigation. The component reuses the shared search input, theme portal, tab list and
buttons. Arrow Down moves focus to the categories. Escape dismisses the panel and
returns focus to the input.

The closed input uses the pill radius and the shared field hover border. When the panel opens, the exposed input
and panel corners use the shared menu radius and meet at a square seam. Category
tabs and result buttons use the Dropdown Option visual recipe for row padding,
corners and state fills, with their native tab and button interactions.

Connect `query`, `onQueryChange`, optional `onSubmit`, `categories`, `category`
and `onCategoryChange` to the existing search. Pass visible `groups` with
`{id, label, results, hasMore}` and results with `{id, label, identifier, disabled}`.
Supply the producer's `status`, `message` and optional `onRetry`. Use
`onSelectResult(groupId, result)` to open the authorized destination and
`onShowMore(groupId)` to select or expand a category. Search requests, result
ordering, permissions and page navigation belong to the host and producer.

## Semantic typography

Forge consumes the existing portable workspace contract. Workspace theme values
arrive as `--forge-type-<role>-family`, `-size`, `-weight`, `-line-height`, and
`-letter-spacing`. Agently receives corresponding `--agently-theme-type-*`
variables. `src/components/typography.css` contains the single neutral fallback
scale, reused by Blueprint's existing size aliases. Workspace profiles own their
values. No vendor font is packaged by Forge.

`Typography` and `typographyProps` are exported through `forge/theme` and
`forge/components`. Example:

```jsx
<Typography as="h2" typeRole="section">Delivery overview</Typography>
```

`as` retains document semantics. `typeRole` changes appearance and accepts the
finite roles caption, small, body, section, heading, title, metric, display,
code, label, and metadata. Unknown roles throw. A role is not an ARIA role and
does not choose a heading level. Code and metric use tabular numerals.

Existing widgets opt in with `properties.typographyRole`. `WidgetRenderer`
validates the role and forwards `data-forge-type` to the actual control, not a
mockup. The Blueprint wrapper applies label typography to the existing accessible
label. Bindings, required/error associations, disabled/read-only behavior,
wrappers and event handling remain intact. Role consumers must not also supply
font size, family, weight, leading or tracking in metadata or inline style.
Legacy widgets retain their current font behavior when the property is absent.

A valid, resolved searchable select in the Details Settings drawer uses the
shared dropdown surface and focus treatment. Its dictionary binding and
required validation continue to belong to the field. Legacy lookup surfaces
retain their resolved fill outside this drawer.

`Chart` reads the active caption/small family, weight, size, leading and tracking
for axis, legend and tooltip text. Category measurement uses that same family,
weight, size and tracking. Theme/CSS/font changes refresh measurements without
clearing the selected series. The non-chart legacy UI and annotations are not
claimed as migrated.

## Document charts

Select `chart.appearance: document` on an existing Chart or `chartSpec.appearance`
on an authored report. Omit it to preserve the legacy rendering. This recipe
uses the existing semantic typography and palette, shared native selectors,
shared actions and token-based plot/tooltip geometry. Unknown appearances/layouts
and inline typography/stroke/bar appearance overrides fail explicitly.

| Property | Contract |
| --- | --- |
| appearance | Optional `document`; neutral shared defaults, workspace-owned reviewed values |
| layout | `small-multiples` gives each line or area series a common value extent. `summary-trend` shows the first and last observed category on a line or area chart and hides its value axes. |
| stacked | Optional boolean for vertical or horizontal bar series; direct series may retain existing stackId selections |
| rowLimit | Existing authored block limit. Positive values retain rank limits; document zero means all already-returned rows. Legacy horizontal/funnel defaults remain ten |
| chartBlock.runtime.comparisonViewportRows | Optional positive integer for a document horizontal bar chart with one series. Sets the number of initially visible comparison rows. |

A chart with more rows than `comparisonViewportRows` uses the shared `ScrollArea`
inside the card. The title stays with the card. The named region supports native
wheel, touch and keyboard scrolling and measures the visible rows again when
labels wrap or the card resizes. Short lists retain their natural height. The
setting preserves every returned row and has no effect on export or data limits.

Use `chart.layout: summary-trend` for a compact time series alongside other
record metrics. Keep the existing date format and value-mode bindings on
`chart.xAxis`. A single observation gets one label, and each available point
retains the same hover, keyboard and table inspection behavior. The endpoints
reflect observations rendered by the chart. Missing buckets keep their places
in the series. This layout uses the same semantic chart typography in light,
dark and other workspace themes.

The [fixed two-set overlap chart](two-set-overlap.md) uses independently bound
scalar regions, complete wrapped value lanes, an assistive table and canonical
PDF/XLSX geometry. Its equal circles never encode quantity. ChartSpecimen includes
independently invented monitoring counts/percentages and checks per device.

Line, vertical bar, horizontal/funnel bar, area, pie, donut and composed series
remain the supported families. Document comparisons have complete wrapped labels,
exact formatted quantities, signed extents and inert rows unless selection is
provided. Sparse trends preserve gaps and single observations. Document pie/donut
states distinguish missing data, zero and invalid negative slices. Column width
is capped by the theme and adapts to its category band at narrow widths.

ChartPoint keeps one keyboard stop per series. Arrow keys/Home/End move among
available observations; Enter/Space select. Its transparent pointer target is
44px. Small plots translate selection back through the original parent rows,
preserving business field bindings. Document chart legends reuse ChartLegend's
read-only named labels and swatches in both Chart and Table views. They are not
buttons, do not toggle series or dispatch selection, and add no keyboard stops.
Existing dedicated series controls retain selection; legends describe only the
visible series. Unmarked non-document selection callbacks remain compatibility
scope. Chart data can be read with the existing Table switch. Existing
CSV and print payload behavior is retained; export styling is separate from the
browser recipe and needs release-specific verification.

Shared document horizontal charts use that same single read-only legend. Automatic
horizontal labels account for the number of rendered series as well as categories;
dense comparisons leave exact values in the tooltip and Table. Stacked document
bars omit automatic segment labels; explicit `dataLabels: always` and `none` retain
their existing meaning. Stack only additive quantities, never rates. Use the native
categorical heatmap for separate row/column rates. Table columns inherit their value
axis format when the series has no explicit format, preserving source precision
and nulls. ChartSpecimen includes independently invented dense and stacked examples.

Overlapping point targets inspect/select the nearest rendered mark among native
pointer hits in that chart. Equal-distance hits retain native paint order;
keyboard activation stays with the focused observation. Click/tap focuses the
selected point and updates its series tab stop; hover preserves focus. Active-dot decoration
does not intercept the point targets. The tooltip browser check exercises close
series and adjacent categories, resize/scroll, touch and keyboard selection.

Workspace CSS may set --forge-chart-line-width, --forge-chart-point-radius,
--forge-chart-point-stroke-width, --forge-chart-column-size, --forge-chart-bar-size,
--forge-chart-plot-height, --forge-chart-small-plot-height, --forge-chart-axis-width,
--forge-chart-inset-top/right/bottom and --forge-chart-axis-line-height. Existing
chart colors and caption/small/body roles supply text, guides, series and surfaces.
Use the existing portable control and data tokens instead of duplicating their
values in component overrides. SelectControl supplies a low-specificity native
field recipe beneath the existing settings and document-table recipes.

ChartSpecimen in theme-preview.html shows ten configurations, seven states,
metric selectors/two axes and actual shared components. The existing workspace
theme command now includes report schema round trips and negative recipe checks,
browser family/state/role/selection checks and existing control/table regressions.
The existing CI Go command additionally tests the report-spec decoding boundary.
External host fixtures may supply authored report charts and reference assertions;
customer metadata, fonts and palette expectations remain outside this repository.

The existing `theme-preview.html` specimen renders `TypographySpecimen`, real
`WidgetRenderer` controls and the actual data-driven Chart. It includes all type
roles, empty/editable/disabled/invalid controls, an icon action, and the existing
portal/dialog examples. The action has local specimen data only. The portable
spacing, border, focus, icon size and motion hooks apply to role-selected
controls. Reduced motion removes their transition. Existing SchemaBasedForm
menus use `--forge-overlay-shadow` and `--bp-surface-shadow-2` as fallback.

Run `npm run test:workspace-theme`. Its existing render check covers actual role
selection and rejects new inline typography in the shared text component. Its
browser check verifies computed roles, changes all five role properties, checks
chart refresh and portal inheritance, and retains controls/state across desktop,
phone, mode changes and boundary cleanup. These checks supplement the existing
component/state tests; they do not prove all historical Forge components or
native screens have migrated.


## Contributing and extending

The versioned root README and AGENTS.md point to this guide. Compose supported
components before adding a new pattern. A shared extension includes its API,
variants, keyboard/focus and data states, specimen, product consumer, migration
limit and existing contract/component checks in the same change. PR evidence
identifies those items for the existing shared-component owner's review. Never
silently enlarge a legacy allowance or move canonical values into a page.

The repository now supplies versioned entry points for Codex, Claude Code and
Cursor, linked below. The design-system workflow runs the owning contract,
component and browser checks. GitHub policy verification found no merge-required
shared checks. An administrator must require `Design system contracts` before
team-wide merge enforcement can be claimed.


## Document table variant

`Container.tablePresentation.variant: document` opts DashboardTableContent and
DashboardEditableTable into the shared document table recipe. Existing tables
retain legacy rendering when absent. Columns retain authored order. Use one
`flex: true` column with numeric `minWidth`, and numeric `width` for compact
columns; `align: right` keeps quantities aligned. A text editor may explicitly
select `type: multiline` so long names remain editable without clipping.

Editable tables may also select `tablePresentation.rowDetails: {field, label?}`.
The field must be an existing column with `editor: false`; otherwise rendering
fails instead of silently removing an editable control. Its content stays under
the complete record and within the scroll viewport. It remains searchable.
Document tables use horizontal scrolling on narrow screens; their legacy
mobile-card metadata is inactive for this variant. Editing, replacement,
filtering, paging and remove handlers retain the existing implementation.
`tablePresentation.removeIcon` accepts the shared Icon names. Include the action
name through the existing removeRowLabel contract.

Forge Table supplies the shared HTML grid for Basic lists, chat and reports. Document tables use content-based column sizing unless metadata declares a width. Exports and row interactions retain each caller’s existing permissions.

The document table consumes full body, metadata and label typography roles.
Optional component recipes are --forge-table-border, -header-surface,
-header-size, -header-weight, -header-line-height, -cell-padding-block,
-control-border, -control-radius, -control-padding, -details-line-height and
-details-padding-block. Body values and first-column labels follow all five
properties of their semantic role without per-table type-size recipes. Their fallback roles are generic; a workspace owns
reviewed values. --forge-icon-stroke-width complements the portable icon.size
and keeps the original 24px Lucide viewBox. Old icon names stay compatible.

FoundationSpecimen demonstrates the actual read-only document table and accepts
workspace-supplied icon examples. The generic Agently proof accepts externally
authored editable tables and reference-style assertions. Existing theme checks
cover authored order, narrow scrolling, full row detail, metadata round-trip,
real component rendering and unchanged legacy behavior. This foundation does
not migrate shell icons, lookup/pager anatomy, all tables or all screen layouts.

## Side drawer interaction

Use the shared Forge side drawer for a workflow. Open the drawer once and
keep its shell, backdrop and focus trap mounted until the user leaves the
workflow. Within the drawer, update the title, content and actions in place
when the user chooses an option, goes back, validates a field or saves.
Render loading and error states in the same drawer. Filter drill-down and
Bulk Edit's field list and editor are examples of this pattern.

Preserve the workflow's draft, validation and save behavior. Update the
accessible dialog name as the view changes, keep keyboard focus in the
drawer, and return focus to the original trigger when it closes. Use the
shared opening and closing motion for the whole drawer.

When reviewing a new drawer, verify in light and dark that moving between
views, showing validation and returning after Apply keep the same drawer
and backdrop nodes. Check keyboard Back and Escape and the layout at phone
width. The shared Bulk Edit test exercises drawer and backdrop identity.

A drawer tree with the `targeting-value-tree` role opens a category's
contents in the same drawer and shows the category path above the list.
Use `targeting-exclude-tree` for an exclusion-only editor whose selection
stores the checked values in one lane. The path links return to ancestor
groups without discarding selections. Rows use one control for the
permitted Target, Exclude and Clear states, including inherited trees.
Enable tree bulk actions through the authored `shownActions` or `allActions`
policy. The toolbar operates on eligible choices at the current level.
Native lookup Clear all invokes the datasource reset when that level has
a selection. Keep the authored eligibility rules and save action. Use
the shared search input for browsing and the shared textarea for
comma-separated postal codes.

In an authored action drawer, add `forge-drawer-footer-form` to the
existing draft form container's `className` to place Reset at the start of the
shared footer and the primary save action at the end. The header close button
remains available, and any additional authored footer actions sit between
Reset and Save. The form announces unsaved changes once the draft is edited.
The DraftForm still owns validation, reset confirmation, submission and
mutation results.


## AI contributor entry points

The team uses Codex, Claude Code and Cursor. Root `AGENTS.md` links this guide;
`CLAUDE.md` imports that entry point, and `.cursor/rules/design-system.mdc` is an
always-applied thin pointer to this same guide. These files are versioned so a
fresh checkout has the usage path. Instructions guide contributors; the contract
and component checks reject defined violations. Neither replaces design review.

Mechanisms verified against [Claude Code project memory](https://code.claude.com/docs/en/memory)
and [Cursor project rules](https://cursor.com/docs/rules). The Cursor rule uses
`.mdc` frontmatter and `alwaysApply: true`; no user/team settings are changed.

Document table values are plain at rest. Only an editable field under the pointer
reveals its control; keyboard focus or one tap enters it and keeps it visible.
Read-only values have no editor. Headers have no edit icons. Escape restores the
field's pre-focus value, Enter finishes a single value/name, and Tab advances.
Multiline text retains newline entry and Ctrl/Cmd+Enter to finish. Edits preserve
selection, reusing the existing table-integrity fix from Forge PR 11. Coarse
pointers receive 44px editor targets. Native selects retain one-click activation
and a shared Lucide chevron with reserved padding. The column pattern uses normal
read-only columns; rowDetails remains a compatible optional alternative.

Role-selected Typography and WidgetRenderer reject competing inline font values,
including local type-token overrides. Legacy controls without a role remain
compatible. Labels and feedback select their own roles; helper/error typography
is checked across wrapper modes and in browser token-perturbation assertions.


## Shared native select indicator

`SelectControl` is exported from forge/components and forge/theme. It keeps a
real native select, including label/id, name, required/disabled, selection,
change events, ref and keyboard behavior. A decorative, pointer-transparent
Lucide chevron shares one frame with the select. The neutral geometry reserves
32px at the inline end, with a 16px icon inset 10px. Workspaces can supply
--forge-select-indicator-space, -size and -inset; icon stroke inherits the normal
workspace icon hook. Control appearance and semantic type roles still use the
existing owning pattern's tokens. Role plus inline typography is rejected.

```jsx
<SelectControl {...typographyProps('body')} aria-label="View" value={view}
  onChange={event => setView(event.target.value)}>
  <option value="all">All records</option>
</SelectControl>
```

FoundationSpecimen's table-state chooser and the actual document-table select
editors reuse this frame. Agently's real appearance settings consume it through
the public export. Legacy table rendering is retained. Read-only table cells
remain text rather than a disabled edit affordance. Existing render/browser
checks verify native attributes, selection, disabled behavior, role validation,
indicator size/inset/padding and table cancellation.


The installed Lucide registry also exposes bell, gauge and log-out for shared
shell utilities. They use the same currentColor, decorative/accessibly named
Icon contract. Agently owns shell-specific geometry and placement; workspace
assets continue to own branding. The navigation and header specimens exercise
these exports without adding a customer-specific icon package.

Response actions can use `lucide:thumbs-up`, `lucide:thumbs-down` and
`lucide:ellipsis` through the same Icon and Button contracts. FoundationSpecimen
includes these glyphs; selected state remains the consumer's semantic state,
without a separate filled-icon API or dependency.

### Document chat consumers

`chat.appearance: document` uses the actual shared composer and task browser.
Message input and queue previews consume body; task titles consume label,
descriptions consume small and optional outcome captions consume caption.
The Contained category tabs use body metrics and the active tab uses the section
weight. Count badges use caption. Browse and the prepared task's return action
consume small. Other action labels consume label, and queue status uses metadata.
The host's document messages also consume body, including
rich prose inheritance. See [chat composer](chat-composer.md#document-presentation)
for behavior, activation, compatibility and verification. Workspace fonts and
palette remain outside Forge. Existing legacy presentation remains available.

The document Home question uses `Typography as="h1" typeRole="display"`.
The starting canvas uses the canvas role; the composer keeps its surface role.
Ordinary task rows and the composer use the quiet border role, selected categories
use selected background, and fields use the strong border role. Keep those meanings
separate when supplying workspace tokens. Shared Home geometry uses 76px 36px
50px padding, changing to 48px 24px 36px at 760px and below. Workspace assets may
select a reviewed responsive display-role value without copying this geometry.

Suggestions take the first available task in each authored category, respecting
task and category order; without category groups they fall back to the first
five available tasks. The full catalog remains in the library. Priority belongs
to workspace or host metadata ordering, never product task IDs in Forge.
Actual-app fixture checks supplement the shared component/browser checks;
neither proves authenticated report saving or complete legacy report/chat
migration.

Chat owns the Home/library transition and accepts the host's `renderHomeRecent`
slot after task discovery. Library mode hides the Home question, composer and
recent slot; prepared-task Back preserves the mounted browser's filters and
the editable draft. The actual native Chat Home is rendered in Agently's
ChatSpecimen, so the existing desktop/touch typography runner checks its short
content allocation as well as the separate composer/task consumers. The browser
checks cover the category tabs' accessible names and body metrics, all five
small-role properties on task descriptions, and the message body role. Keep
workspace-selected sizes, palettes, fonts and task wording outside this shared
recipe.

Chat Home and the task library use Display for the page title, Heading for
sections and task groups, Body for guidance, and Label for task titles. Task
descriptions use Small with the secondary text role. Keep guidance within a
68ch measure when space permits.

The selected starter and task library use `Button variant="ghost"` with the
standard Label role and `forge-task-back` geometry. A content-width frame aligns
the compact action with the Home heading without stretching its hit area across
the page. Both return paths keep the 44px target, keyboard focus and independent
Home/starter drafts; returning from a library selection retains search and filters.
The native Chat Home specimen and existing host browser checks exercise these
states at desktop and phone widths. Selection and return never submit a request.

### Compound editors in document tables

The existing `tablePresentation.variant: document` supports fixed identity and
numeric columns plus one flexible explanation column. Field hover/focus reveals
the native editor without moving the row; read-only columns remain text. The
frequency editor groups count, interval and unit in a shared four-track grid.
Its copy and unit select inherit the body role, and the unit reuses SelectControl
with the same indicator inset and reserved space as other document selects.
The existing disabledWhen guard applies to all three frequency fields.

Escape restores the focused field's pre-focus value while retaining sibling
edits. Single-line inputs finish on Enter. A multiline name column can declare
`editor: {type: multiline, commitOnEnter: true}` to finish on Enter. Other
multiline editors retain Enter for newlines and Ctrl/Cmd+Enter to finish.
Document numeric editors suppress legacy data-bar backgrounds, while retaining
the authored value/format/visual metadata and legacy rendering outside this
variant. No workspace branding belongs in these shared rules.

FoundationSpecimen renders the actual frequency editor in its populated/editing
states. The existing workspace-theme render/browser runner covers disabled
controls, shared selects, five-property body inheritance, no compound overlap,
decimal input and field-scoped cancellation on desktop and phone. Host report
composition and product save/publish behavior need their owning integration.

### Reading documents and paired dates

`Container.appearance: document` selects the shared bounded reading surface.
Use `layout.appearance: document-flow` for vertically spaced peer sections,
`document-header` for identity beside a wrapping action toolbar, and
`dashboard.summary` with `appearance: document-scope` or `document-summary` for
semantic definition lists instead of metric cards. Summary items may select an
existing `dataSourceRef` independently; they retain the source's actual values.
No datasource, permission or business action is created by an appearance.

The document consumes body, title, section, label and metadata roles. Its default
maximum width is1150px, desktop padding30/36/48px, and phone padding20/16/24px.
Geometry can be supplied through the `--forge-document-*` semantic variables in
`documentPresentation.css`. Selected appearances reject container inline styles.
Keep fonts, palettes, product labels and bindings in the workspace owner.

Schema fields explicitly forward `x-ui-properties` to widget properties and
`x-ui-hide-label` to label ownership. A paired native date control selects
`x-ui-widget: dateRange`, `x-ui-properties: {appearance: document}`,
`x-ui-hide-label: true`, and a two-column span. Each edge retains its own label,
native date picker, range bounds, disabled/read-only and invalid semantics.
Unselected date ranges keep the legacy rendering. Field-track forms use the
control-only wrapper even when a group owns its own labels.

Named actions remain visible when `hideLabel: false` is explicit, including
workspace-forwarded export actions. Document headers use the existing action
variants and Lucide registry, and wrap rather than collapse named actions into
unexplained icons. The shared DocumentSpecimen uses the actual Container,
SchemaBasedForm, paired dates and summary implementation. Existing required
workspace-theme checks verify retained edits, date constraints, all five role
properties, native focus, responsive geometry and legacy opt-out. Go metadata
roundtrips and the existing schema mapper test cover serialization/activation.

Within an active document Container, AccessibleSection exposes an h3 with the
complete section role. Its existing legacy heading stays unchanged outside that
scope. Blueprint header-size defaults yield to an explicit semantic role. Paired
date groups use the group part; their two native inputs own the input part and
body role. The group has no enclosing control border or padding. Labels consume
muted metadata with the same alignment as adjacent fields. Required browser
checks perturb these consumers and reject a return of enclosing group chrome.

### Analytical documents and input modality

Report authors can select `viewer: {appearance: document}` on the existing report
document. The viewer setting survives compilation/lowering and backend JSON;
`allowChartTableSwitch` remains independent, including legacy defaults when it
is omitted. `ReportRuntime` provides the shared title/action header, quiet panels,
compact metric records, semantic narrative roles, document tables and
relative-date controls. Document KPIs also retain secondary comparisons, body/both
presentations and authored sparklines. Missing or diagnostic values keep their
existing meaning. Comparisons use signed values and status tokens. Paragraphs,
inline code and code blocks apply their complete semantic roles.

Use the actual analytical document in `FoundationSpecimen`, not a copied HTML
example. The required workspace-theme browser check exercises section changes,
filters/presets, read-only tables and all five typography properties. Report
category color maps are validated in both compiled spec and fill artifacts, so
an existing authored map does not invalidate an export request.

The Blueprint pack separates input modality for non-text actions, tabs and links
within application/workspace/portal boundaries. A mouse click retains focus with
no outline; keyboard navigation uses the theme focus width/color/offset. Do not
blur controls or suppress text-entry focus. The specimen/browser checks use real
clicks followed by Tab/Shift+Tab/ArrowRight and preserve the selected underline.
Document mobile form size/leading aliases the body role through existing form
tokens, preventing the legacy mobile fallback from overriding explicit roles.

Document numeric axes reserve the measured formatted tick width with the existing
axis margin, including stack extrema and authored common small-multiple domains.
The axis-width token remains a minimum. Static dataset normalization preserves
an explicitly authored column `format` in column/chart field options, allowing
the existing compiler to retain currency and percentFraction units. Formatting
changes presentation only; do not infer units from field names or alter values.
The compiler regression is imported by the existing required theme contract.

### Analytical assessments and read-only records

Document `infoPanelBlock` and `calloutBlock` use the shared quiet assessment
surface, real icons, semantic tones and heading/body/metadata roles. Workspaces
may select reviewed values for the complete heading role at this boundary. Badges use
small; repeated collections use label/body/metadata/metric as appropriate.
Warning assessments use a borderless status tint, a label-sized heading and
supporting copy aligned with the heading. The leading icon stays centered on
the first line when the heading wraps.
List collections remain compact, while grid collections stack by container size.
Omitting the document viewer preserves legacy presentation.

### Structured output in chat

The Analytical Report catalog's Inline content example uses the same Forge
`ReportRuntime` as report documents and structured output in a conversation.
A lone summary metric uses the compact card. The chart uses the existing
Chart and Table tabs, and an authored `tableBlock` uses the sortable Report
Table. Authors declare the layout and table width alongside the report data.

Agently composes the chat transcript, including reply prose, inline forms,
and failed-request notices. Its host specimen exercises the Retry action
against the native composer. Both libraries use the same semantic surface,
type, status, border, and focus roles. Existing Markdown pipe tables and legacy
chart fences retain their renderers, including rich cells and generated-file
links in Markdown tables.

A canonical read-only `tableBlock` can select `recordTitleField` using one of its
existing column keys. In the document viewer, each row becomes a native details
disclosure with the title in its summary and every remaining column in a
definition list. Formatting, links, display maps, filtering and paging use the
existing DashboardTableContent path. A table with row actions or multi-selection
retains its interactive table, so the record presentation cannot hide controls.
The title key must exist. Keyboard Enter/Space toggles the native disclosure;
keyboard focus remains visible, while pointer clicks do not add an outline.

Canonical columns now carry the existing table layout fields `width`, `minWidth`
and `flex` through normalization, spec/fill schema and backend decoding. Widths
must be at least 48. Give long names/explanations flexible space and align
quantities right. These fields choose layout, never typography or brand values.
Export retains all record columns as an ordinary table; it does not depend on
which disclosures are open. Backend decoding also preserves existing column
display/icon maps. No client-specific business decision lives in this renderer.

The actual analytical specimen exercises the richer metric, assessment, warning,
badge, stage list and read-only records. The required theme command includes
real disclosure keyboard/pointer checks, all five typography properties,
interactive-table fallbacks, schema/format regressions and materialized-sparkline
validation. Static sparklines validate fields against the snapshot column keys;
they never add backend query fields to an immutable materialized request.

### Document geographic evidence and timelines

The existing document viewer also selects shared map/timeline presentation.
State tiles use complete caption roles, selectable buttons and visible keyboard
focus; absent states remain inert. The selected region is announced, while
ranking and legend values retain their authored data. A local horizontal map
scroller preserves state geometry on narrow screens; touch tiles are 44px.
Details stack below the map when its container is narrow. World-map zoom/reset
uses the shared Button and its attribution uses caption. Data colors stay in the
existing geographic contract, not a workspace-specific map renderer.

Timeline events use an ordered list, metadata dates, label headings and existing
body markdown. Empty timelines and geographic errors/empty data use complete
roles. Legacy report appearance remains compatible. Existing neutral specimen
and required theme checks cover selection, pointer/keyboard focus, zero/empty
geography and role application.

Canonical tables may include `description` for coverage, units or source limits.
It survives normalization, spec/fill/backend decoding and print. The actual table
header displays it through metadata. Do not drop caveats when choosing a document
table or when splitting a wide table for print. Existing compiler/schema/backend
round-trip tests cover this optional field. Existing external table links use
`link: {kind: 'external', urlField: 'url'}`; shared validation admits HTTP/HTTPS
only and keeps missing/invalid destinations inert.
For row-derived destinations, `link: {kind: 'external', hrefTemplate:
'https://example.invalid/records/{{recordId}}'}` uses the shared table-link
template grammar. Nested row selectors are supported. Substitutions are literal:
they do not evaluate expressions or URL-encode components. Template fields must belong
to the table's dataset catalog and are retained by its existing request planner.
A previously unselected identifier therefore requests that native field. Destination
formatting creates no computed URL fields in exported rows. Missing/null/blank fields
and non-HTTP(S) resolved destinations remain inert. When both destination forms
are supplied, `urlField` retains precedence. Report templates use row data;
window-form template sources remain part of the ordinary window-table contract.

### Selectable review reports

`ReviewTable` composes the existing `DashboardTableContent`, shared actions and
metadata role. `tableBlock.selection: {mode: "checkbox", field: "selected"}`
opts a canonical table into local review choices. It does not authorize a save.
Checkboxes retain native semantics inside a 32px label target with a 16px visual
indicator (`--forge-selection-target-size`, `--forge-selection-indicator-size`).
Editable text-field geometry excludes checkbox/radio inputs. Pointer focus stays
quiet and keyboard focus remains visible. Wide review tables expose scroll guidance.

The host applies only full-source boolean choices through
`applyInlineReportTableSelections`; filtered rows map by source identity, so two
rows sharing a business ID remain distinct. Evidence and requests stay unchanged.
Current choices reach CSV and print snapshots, including an explicit Selected
column. Equal report content/revision must retain edits; new source revisions
reset them. The neutral specimen and existing workspace-theme runner exercise it.

Compound checkbox names use optional selection.labelFields; partial bulk selection uses the native indeterminate property and mixed ARIA state.


### Authored analytical documents

Document `stepperBlock` uses an ordered list with body copy and label-role headings.
Document `kanbanBlock` uses read-only grouped stages with label headings, small-role
badges and existing body markdown. Neither implies task mutation or drag behavior.
The neutral ReportDocumentSpecimen exercises both, including empty-state roles.

A document composite containing only KPI blocks defaults to a responsive metric
grid when no layout was authored. Detailed metrics use three, two or one columns
based on the report container. Plain summaries fit readable tracks to available
width, with a 220px default minimum and 128px below 600px. A standalone
stat-only card caps at 16rem and shrinks with the containing report. An
explicit `stack` or `responsiveGrid` keeps its declared arrangement.

KPI value typography scales with the card content width at 15cqi, capped by
the theme metric size and floored at 1rem. The sizing leaves room for common
count and currency values across platform system fonts in six-column layouts.
Longer values wrap at the readable floor without truncation or lost precision.
The neutral KPI width specimen checks desktop, tablet and phone layouts.

Document-table defaults give a non-identifier dimension the flexible column when
no `flex` was authored. Explicit flex selections keep priority; width applies
to bounded columns, while the flexible column uses minWidth. Measures and
identifiers stay bounded so readable names can grow. Legacy tables are unchanged.

Document reports use Display for the report title, Heading for top-level report
sections, Section for narrative subheads, Body for prose and Small for dates and
section descriptions. KPI labels use Label and the values keep their Metric
formatting. Prose uses a 75ch maximum with paragraph spacing and relaxed leading.
Tables and charts retain their available width.

The Chart and Table choices in a document chart use native Tabs with the
Segmented appearance. The two related views share a rounded track. A filled
surface marks the selected tab. Arrow keys move focus and Enter or Space opens the
associated panel. Table uses the same document table as authored report sections.
Its values come from the chart's rows and keep their declared formats.
Unformatted measures show full numbers in the table.

Inline static datasets named `primary` resolve their own field catalog, like other
static dataset IDs. This supports both populated and empty primary charts without
weakening validation or modifying their rows. Live primary datasets retain the
existing builder context. Existing workspace-theme, compiler and model tests cover
these boundaries; no private branding belongs in these shared contracts.

### Independent viewer settings

Changing the chart/data switching policy must retain independent viewer settings.
`updateReportChartTableSwitch` validates the current viewer, updates only
`allowChartTableSwitch`, and removes only that property when returning to Default.
It preserves `appearance: document`; an empty legacy viewer still normalizes to
null. The production ReportBuilder and neutral analytical specimen use this same
helper. Existing required theme checks cover Allow, Hide and Default transitions
and confirm the specimen retains its actual document root and heading semantics.

### Review locking and local form changes

ReviewTable accepts optional `disabled` and `showDownload` (default true).
Disabled review keeps the full evidence and selected state, disables native
checkboxes through DashboardTableContent's readOnly flag, and ignores selection
updates. Hiding download omits that action without adding a replacement. Existing
required theme checks and the host's actual neutral review specimen exercise it.
The icon catalog includes the same neutral Lucide help/pause/loading/link/retry
glyphs used by the host's request lifecycle; no workspace brand glyphs are added.

SchemaBasedForm forwards changed local values to its existing onChange prop.
Previously local controls updated their visible state without notifying that
caller. Notifications track value identity, so an inline callback change does
not repeat the event. Initial values and form-scope datasource behavior retain
their existing paths. The disabled prop reaches field-track controls, legacy
checkbox groups/lookups and submit actions. Ordinary legacy WidgetRenderer fields
retain their existing behavior and do not inherit the whole-form disabled prop.
Existing form layout/render checks and the host's mounted
approval test verify the actual field value reaches the saved decision payload.
This does not alter backend authorization, submit routing or business validation.

Field-track grids reuse their current context when no datasource is authored,
including local approval forms. Explicit datasource references still resolve
through Context and missing named sources still raise the existing error.
The schema-form render contract verifies a local form against the real strict
Context, rather than an always-successful context stub.

## Scoped document profiles

`ForgeThemeBoundary presentation="document"` marks only that renderer boundary
and its owned portal. It keeps the existing theme identity, mode and portal
ownership. Core's optional theme `presentations.document` mapping can supply an
existing workspace-owned profile at that marker. Omitting it retains the selected
theme. Native document-chat metadata marks its window; hosted document reports
and authored document Tool Feeds select their respective boundary. Legacy windows
remain unmarked. Use the existing optional contract rather than duplicating role
values in a component. Shared field-track select and lookup triggers use the same
Lucide chevron as SelectControl; legacy triggers keep their existing icon.

## Shared report filters

`ReportFilterBar` uses shared controls with lazy lookup loading, Apply/Reset,
required inputs, loading and retry states. Place it before report content inside
`forge-report-filter-layout`. Its `placement` accepts `top` (default), `left`,
or `right`; legacy `rail-left` and `rail-right` aliases are accepted. Both side
rails stack above the report below 760px. Hosts read the authored
`builderDefinition.reportBuilder.filterPresentation` so preview and hosted
reports use the same placement. Changing placement must preserve filter values.

```jsx
<div className="forge-report-filter-layout">
  <ReportFilterBar placement="right" controls={controls} values={values}
    onChange={setValue} onApply={apply} onReset={reset} loadChoices={loadChoices}/>
  <ReportContent/>
</div>
```

Date ranges show their authored caption once in the legend and concise From/To
labels; accessible names retain the full range caption. Endpoints stay together
when the row wraps, with the preset and other controls aligned at their bottom
edges. Rails keep vertically stacked, full-width dates. The independently
authored `report-filter-preview.html` covers short/long captions, presets, custom
dates, failures and manual dates. Run `node scripts/test-report-filter-browser.mjs`
for desktop, wrapped and phone checks of all three placements; this browser
regression also runs in the existing `npm run test:workspace-theme` CI command.

These controls do not change producer authorization or query semantics. Legacy
ReportBuilder drawer and sheet presentations remain outside this host migration.

### Authored tooltip details

Authored `chartSpec.tooltip` fields use the shared `ChartTooltip` body for pointer
inspection and the native detail selector for keyboard/touch access. Labels and
values consume label/body/metadata roles, wrap safely, and retain explicit
null/missing/grouped states. See [the tooltip contract and synthetic example](chart-tooltips.md)
for admitted field dependencies and the default paginated print detail policy.

### Categorical matrix charts

`chartSpec.type: heatmap` selects the shared categorical matrix primitive. Its
explicit row/column domains and numeric scale are producer-authored; browser and
canonical print share the matrix, colors and labels. The owning ChartSpecimen
includes independently invented occupancy and signed-temperature examples.
Cells consume the small role, retain complete accessible descriptions and keyboard
focus, and scroll locally at narrow widths. See [the heatmap contract and limits](categorical-heatmap.md).

### Category-local range charts

`chartSpec.type: category-range` opts into declared scalar bars, intervals and
comparator markers per category. The shared ChartSpecimen includes independently
invented room temperatures and signed offsets in both orientations. All marks
share one numeric extent; null endpoints remain unavailable. Labels and exact
values use the small role, wrap and scroll locally, with complete accessible
names and keyboard selection. Browser and canonical print use the same geometry.
See [the range contract and migration limits](category-range.md).

### Donut-center content

Optional donut `center` binds an explicit dataset measure with declared `scalar`
or `sum` semantics. The center consumes existing small/caption chart roles and
wraps within the hole; complete visible details follow the chart if the text does
not fit. Zero/unavailable states and canonical PDF use the same resolved value
and formatting. The shared specimen includes synthetic library and occupancy
examples. See [the contract, scope and limits](donut-center.md).

### Analytical table structure

`tableBlock.hierarchy` extends DashboardTableContent with keyed inline disclosure;
`tableBlock.pivot` materializes an explicitly declared categorical matrix into the
same table. Native grouped headers and shared buttons retain semantic typography,
focus, selection and local scrolling. The laboratory example is entirely invented.
See [table analytics](table-analytics.md) for totals, filter/sort/page semantics,
complete evidence exports and migration limits.

### Bound standalone report scope controls

Published native report windows now carry each dataset's explicit `queryPath` in
`datasetBindings`. A scope parameter can declare `filterBindings`, each with a
`datasetRef` and `path` relative to that dataset request's `filters`. Optional
`valuePath` selects a part of the control value, for example `start`/`end` for two
independent date inputs. Paths reject prototype traversal and overlapping writes.
Unbound scope parameters remain descriptive. Shared bindings must agree on the
current value for each value path; conflicting datasets fail rather than display
one arbitrary dataset's scope.

The existing inline filter control handles declared options, date ranges, and
scalar `integer`, `number`, or `text` values. Scalar fields use the shared input
part and label/body roles, commit on blur or Enter, and retain native required
and numeric validation. Each change batches all targeted inputs per datasource,
resets query offset and source page, and refreshes through the ordinary datasource
handlers. Fixed request/actor inputs remain intact. Pending, error, denied, and
empty results retain the ordinary report binding states; prior rows are hidden
before input mutation.

`report-scope-controls-preview.html` is an independently invented fixture of the
actual native renderer with a deliberately simulated datasource. Its Endly
workflow is `e2e/report-scope-controls/run.yaml`. It is UI contract evidence, not
an external producer or authorization integration claim. Existing ReportBuilder
controls and producer authorization remain separate owners; option discovery and
provider-specific input paths must come from authored producer metadata.

Document reports expose the same filter toggle with or without a section tab
rail, including stacked and single-section documents. The mounted controls
regression uses document appearance and opens the actual header toggle before
editing. Refresh keeps the renderer mounted with an empty pending fill: selected
tabs, open filters, and table sort survive while old rows and metric values are
removed. Local table pagination resets alongside request offset and source page.

Bound standalone date fields commit on blur or Enter, so a refresh cannot remove
the field halfway through typing. This opt-in uses the existing date input helper
in both document and legacy presentation. Relative presets still commit directly.
The expanded fixture checks declared `start`/`end` bindings, required multi-select
protection, optional multi-select clearing, and preservation of unrelated inputs.

Bound control defaults must satisfy required-value rules. Native validation and
the converter reject numeric values outside JavaScript's safe range before JSON
reaches the browser; a larger identifier requires a producer-declared string
input, never an implicit numeric-to-string conversion. Converter output runs the
native report validator before materialization, including overlapping-binding
checks. Split date inputs reconstruct explicit endpoint values without carrying
stale preset or expression metadata from their original defaults.

Editable bound controls report invalid drafts inline with `role="alert"`,
`aria-invalid`, and an associated description. Clearing an optional integer or
number commits explicit null; clearing a required field, entering an unsafe
integer, or entering an invalid/inverted date range preserves the effective
request and performs no fetch. Valid corrections clear the draft error. The
native browser fixture covers these real input/blur paths in the same Endly run.

Pending and failed bound reports pass their lifecycle state to both charts and
tables, so only a successful empty response displays “No data.” Tab contents
use `retainEmptySectionContent` only with an empty pending fill while the
transition is visible; hidden DOM
contains no previous rows or metric values. Missing datasource control handlers
produce the neutral unavailable state and leave scope inputs descriptive.

Optional text and date-edge clears preserve the shared input convention of an
empty string; numeric clears use null, and multi-select clears use an empty
array. These values are not coerced across producer types. Split date bindings
carry endpoints only, so preset buttons do not retain a pressed selection;
reapplying a preset can refresh its resolved dates.

An explicit static `reportFill` without populated `datasetBindings` remains a static
preview, including when its authored scope carries filter bindings. Those bound
inputs stay descriptive even if the host supplies legacy editing callbacks;
legacy scopes without filter bindings keep their existing host behavior. Missing
runtime bindings, handlers, or request defaults use the unavailable state;
malformed authored paths and non-object requests still fail explicitly. Bound
reports may show both an outer status banner and an inline chart/table status.

Bound controls do not delegate bulk clear or enable toggles to legacy host
callbacks. Mixed reports pass only legacy unbound filters to host Clear all.
Toggle permission is independent of value-edit permission, preserving existing
read-only-value controls whose host still permits enabling or disabling them.

Independent donut center datasets and explicit pie slice labels use the same
shared Chart and small/caption typography. Conditional centers retain exact
numeric formats and labels from the same admitted request, including null and
empty results. See [donut center and slice labels](donut-center.md) for complete
scalar input requirements and the independently invented native specimen.

### Source-bound narrative text

Native `markdownBlock` accepts an explicit `datasetRef` and optional
`templateRequestInputs`, whose aliases reuse the typed request-label mapping
contract. `${input.choice}` reads only that dataset's admitted request filters;
it never substitutes a workbook's saved default. Missing inputs, undeclared
aliases and unmatched typed values are errors. Request label text and
`${format(row.field,text)}` are escaped literal text, with no HTML execution or
template re-evaluation. The limited native Markdown renderer and canonical print
path preserve escaped punctuation identically. Null/missing row values use the
existing em-dash placeholder; they do not become a zero or a current date.

A static narrative may still omit datasetRef. Source date text without an authored
format retains the producer's display string. A freshness token must bind to an
actual producer freshness field; rendering time is not a substitute. Formatted
source text can preserve bold/italic spans and literal explanatory help, while
fonts and colors remain owned by the shared presentation system. Unsupported
source format patterns, nontext channels and plotted axes remain explicit
conversion responsibilities. The source-text checks run with
`npx vite-node src/reporting/reportTemplateRequestInputs.render.test.mjs`.

Repeated collection labels can retain authored numeric units through
`templateFieldDisplayMap[field].numericFormat`, reusing the shared numeric
format contract. Optional `markerColors` maps exact item-title categories to
six-digit hex swatches. The existing collection renderer places a small decorative
square beside its semantic label; the text remains readable without color.
Resolved marker colors and formatted text follow the same canonical print path.

KPI sparklines can opt into explicit point detail metadata and print policy.
The shared sparkline supplies keyboard, hover and tap access with caption-role
status text and a shared Dismiss action. See [sparkline point details](kpi-sparkline-details.md)
for the neutral reading-trend fixture and compatibility limits.


### Window viewport scrolling

`WindowManager` keeps rendered content in a bounded, scrollable frame. Custom
renderers such as reports can exceed the viewport without being clipped.
A window root declaring `sizingMode: content` scrolls at the window layout;
explicit fill-sized and split layouts retain their own internal scrolling.
The frame remains mounted across tab visits and docking changes.


Window hosts can place the existing runtime tabs in their header using
`workspaceRuntime.tabMount` on `WindowManager`. The same tabs control the
retained panels; keyboard selection and close admission remain shared.
Optional `tabListClassName`, `tabItemClassName`, and `renderTabLabel` adapt the
host's header appearance without creating a second navigation state.

## Document report presentation follow-up

Document prose follows the reading measure inside its padding. Empty Markdown lines
do not add spacer rows; flat numbered and bullet sequences retain semantic lists,
inline emphasis and original priorities. Fenced code stays literal. Nested lists
and continuation blocks are outside this bounded parser. Legacy prose retains its
existing spacing. Missing metric labels prefer an authored title through both the
browser compiler and embedded materializer; explicit labels remain authoritative.
Unavailable metrics retain their readable caption, and zero remains a value.

Document tables show horizontal-scroll guidance only when measured content
overflows. Sorting and row values survive resizing. Document section navigation
selects SectionTabRail overflowBehavior=menu: tabs remain when they fit, then a
labeled native select preserves section identity and disabled choices. Editable
or reorderable rails retain their existing scrolling controls. The native select
uses shared body roles and a 44px minimum height on narrow screens.

The maintained DocumentSpecimen and ReportDocumentSpecimen exercise these
capabilities with independently invented data. Existing required render/browser
checks cover wide/narrow composition, large/missing values, paragraph spacing,
list semantics, table overflow, section switching and legacy compatibility.


## Chat attachments

The legacy Chat attachment action opens AttachmentDialog using the shared
foundation overlay, Button variants and body/section/metadata roles. Its native
multiple-file picker, selection identity (name, size and modification time),
removal, upload callback and fresh-open reset remain unchanged. File names wrap
in a flexible list instead of competing with fixed progress columns. The body
scrolls within the viewport while Close and Upload remain available.

The picker receives initial keyboard focus; Tab stays within the Blueprint
dialog, Escape closes it and focus returns to the trigger. File picker and
icon actions retain coarse-pointer targets. Progress has an accessible value;
failed, completed and canceled states include text. Workspace palette, type,
spacing, focus, border and radius tokens determine appearance in both modes.
FoundationSpecimen's attachment example uses local files and a simulated failure,
never a network upload. Existing workspace-theme component/browser checks cover
selection, deduplication, removal, callbacks, progress, focus, token consumption
and narrow widths. Other chat dialogs and upload service behavior are outside
this migration.

Document Composer's optional `onDropFiles` callback uses the existing Chat upload
pipeline when uploads are available. The message shell shows a pointer-transparent,
label-role drop hint using selected-surface/text/interaction tokens. Files upload
without submitting or editing the message. Disabled and non-upload configurations
reject file drops while ordinary text drags retain native behavior. The picker
stays available for keyboard and touch. FoundationSpecimen's real Composer
demonstrates this with local files, and the existing component/browser checks
cover nested enter/leave, multiple files, draft retention, disabled drops and
the existing 16px phone textarea exception. Legacy composer rendering is unchanged.

AttachmentDialog also accepts drops over its body, including the native chooser
and selected file list. Its spacious chooser shows a paperclip, a plain drop
instruction and the complete Browse files action. Both native choices and drops
use the same selection merger, retaining exact-file deduplication by name, size
and modification time. A drop adds files for review; only Upload invokes the
existing upload callback. The selected-file count is announced politely. The
active drag follows selected-surface/interaction roles and takes precedence over
hover. Browse remains a native keyboard/touch file control with its focus ring.
The shared useFileDrop hook owns drag depth, file-only handling and reset for
both this modal and DocumentComposer. Closing the modal clears drag state and
reopening clears selection. No file policies, folder traversal or service change.
The real FoundationSpecimen and existing component/browser checks exercise both
consumers, mixed selection, repeated drops, manual Upload, dark mode and narrow
widths. Shared defaults stay neutral; workspaces retain their fonts and palette.


Authored file fields and upload collections use the same file picker. A
single-file collection shows its filename and clear action in the field.
Multi-file collections retain individual removal controls. The shared
secondary Upload button invokes the collection's existing command, which
owns file validation and transfer.

### Direct picker and visible upload lifecycle

Document Chat's Add photos or files action opens its native multiple-file picker
synchronously from the button gesture. Canceling the picker keeps the draft and
existing files. Opening it again does not reset or abort other uploads. Its
hidden input resets after each selection so the same file can be selected again.
The legacy presentation retains its separately documented dialog behavior.

Picker, drop, camera and audio files share useUpload. It stages files before
optional async preparation, then exposes preparing, uploading, finishing and
failed states to the real Composer through UploadChips. Each visible file has
progress and cancel; failures retain the file and offer Retry or remove. A transfer at 100%
still says Finishing upload until a valid response supplies a file URI.
Network/preparation/service/invalid-response failures remain visible rather than
being presented as successful attachments. Cancel/reset/unmount prevent pending
preparation and late responses from starting or restoring a canceled transfer.
Existing plain extraFields callers and synchronous returned IDs remain supported.

The draft stays editable. Button and keyboard submission wait for unresolved
uploads, including failures, so a message cannot silently omit an intended file.
Ready attachments keep their existing canonical payload and removal behavior.
Retry reruns normal preparation and permissions; no automatic retry, file policy,
new service or backend contract is added. UploadChips uses the existing small/
metadata roles, shared actions and palette, with reduced-motion behavior.
FoundationSpecimen exposes all upload stages through the real Composer. Existing
workspace checks include hook races/failures, state rendering, responsive and dark
presentation, motion, and unchanged legacy dialog behavior.


### Stable attachment cards

Document Composer uses one keyed UploadChips list for preparing, uploading,
finishing and ready attachments. A card retains its width and identity through
completion. The progress row is removed when the file is ready, so the card can
become shorter. Ready cards show the file type, announce Ready to send to
assistive technology, and retain the existing remove action. Long filenames
truncate with the full name available on the filename and remove control.
Chat keeps an internal, non-enumerable uploadId on ready files to preserve card
identity and selection order when uploads finish out of order; the message
payload fields stay unchanged. Canonical attachment indices still drive removal.
The real specimen and existing desktop and phone browser checks assert stable
card identity and width, alongside component coverage for out-of-order completion
and correct removal. No size animation, dependency or service change is added.

### Draft initialization and defaults

The existing DraftForm accepts opt-in [data-driven lifecycle metadata](draft-lifecycle.md)
for fresh dialog/parent baselines and optional native datasource defaults. Loading
uses a polite status; failed defaults retain edits and expose an alert and shared
Retry button. Existing Save/Reset actions, discard confirmation and form controls
keep their semantics. Synthetic mounted tests exercise two independent windows,
reset/cancel and native read completion. Persistent editors without lifecycle
metadata retain their existing save synchronization; consumer migrations and
browser/business persistence qualification remain separate.

### Named release assignment controls

ReleaseManager searches the complete artifact inventory by title, kind or URI and
pages artifact families at 25 per page, preserving exact selections across searches.
`forge/release-manager/assignments` accepts a verified adapter and producer-resolved
exact artifact roots. It reviews then explicitly publishes affected named releases
with original CAS revisions, policies and unrelated roots. Checkboxes alone never
publish. Missing roots, incomplete inventories, inactive releases and empty bundles
fail closed. A multi-release update is sequential; partial success is visible and
a failure requires reload. Component IDs must not be passed as artifact identities.
Reader workbenches may opt into the host-owned `onReleases` action; the framework
does not map native component versions to managed resource roots.


### Dropdown menu inset

The existing `DropdownMenu` / menu popover recipe uses `--forge-spacing-2`
for padding on all four sides of the menu container. In the reviewed semantic
theme this resolves to 8px. The shared menu CSS owns this inset; callers do not
add their own container padding.


Dropdown selection examples use the native listbox/listoption API. The selected
row retains the selected background and interaction foreground through hover
and focus; the workspace theme maps those roles to the semantic menu selected
pair. Text dropdown triggers align the label to the start and the shared chevron
to the end, using the same control inset at either edge. Extra width goes between
them. Icon-only More Menu triggers retain their centered ellipsis.

### Reader version deletion

`ReaderBuilder` accepts the host's current `subject` alongside the existing
component `report.ownerId`. It presents **Delete version vN** only for a matching
owner when `api.deleteVersion` is declared. The authored `readerWorkbench` panel
reads `subject` from its form (`subjectField` can select an existing host field).
Omitting that operation preserves older Studio behavior.

Hosts bind `deleteVersion(componentId, versionNo, expectedSourceRevision)` through
`operations` with `mutation: true`; Forge does not import a Studio SDK or infer
backend versions. Confirmation snapshots the displayed target and revision.
Cancellation performs no request; pending submission is guarded; backend errors
remain verbatim and do not enter the source-revision conflict dialog. Successful
deletion invokes the existing `onBack` lifecycle so the host returns to and
refreshes its catalog, including empty components, without selecting another
draft. Direct React embedders must provide this same callback.

The existing Blueprint workbench action and confirmation recipe remains in use.
Catalog actions and whole-component confirmation belong to the consuming host's
authored window metadata; older hosts omit them. Other workbench actions retain
their existing legacy styling scope.

For example, a host can declare the existing native version operation without
adding an SDK dependency to Forge:

```yaml
readerWorkbench:
  subjectField: subject
  operations:
    deleteVersion:
      dataSourceRef: delete_version
      mutation: true
      parameters:
        reportId: {arg: 0}
        versionNo: {arg: 1}
        expectedSourceRevision: {arg: 2}
```

The host owns `delete_version`'s transport and declares this binding only when
its deployed Studio supports deletion. `ReaderBuilder.deletion.render.test.jsx`
checks the confirmation, pending, error, owner and absent-operation states.

### Inline warmup authoring and execution

ReaderCacheDialog labels its form and estimate **Inline warmup plan**. The form
edits the inline component plan; **Run all effective plans** uses the existing host binding for
the inspected saved version and executes its effective policies, including
host-named policies. Unsaved form values and inline case validation do not decide
execution availability. Native initialization owns policy resolution and errors.

Run history owns the persisted evidence. Selecting an older run changes the
inspected evidence only: active work continues polling and keeps Run disabled
until the producer reports a terminal state. Diagnostics remain producer-owned,
including failures persisted after a run was accepted. The existing Blueprint
button loading state protects pending submissions. Mounted checks cover named
root/child outcomes, inline plans, saved-version binding, permissions, submission,
active history browsing and asynchronous failures. Cache storage and inline plan
authoring retain their existing legacy workbench recipes.

### Effective warmup inspection

ReaderCacheDialog uses its existing `inspectVersion` call to display the native
`effectiveWarmup` envelope before execution. Each scheduled target retains its
own row, even when policies are shared between root and child views. Expand
**Settings** to inspect supplied index settings, dimension names/value counts,
exclude-default flags and limits. Explicit row limit zero is **Unlimited**;
omitted limits and connector overrides are **Native default**. Nested population
entries are details of a target, not additional scheduled calls. Origin and
policy reference display the supplied native metadata; absent provenance is
**Not supplied** on older producers. Neither provenance nor case values are inferred.

Effective metadata is read-only and reflects current host configuration. The
inline editor remains separate and starts collapsed when no inline plan exists.
**Run all effective plans** uses the existing saved-version operation and omits
unsaved edits. Loading, unavailable metadata with producer diagnostics and Retry,
and a resolved empty target list remain distinct states. Component/version/source
revision changes immediately hide old metadata; late responses are discarded.
Retry reuses inspection without resetting the inline draft or run history.

Mounted synthetic checks exercise root/child targets, shared policies, optional
settings, read-only details, Retry, revision changes and stale responses through
the existing dialog. The shared Blueprint table and native details elements reuse
the existing workbench recipe; the surrounding cache editor remains legacy scope.

The effective plans section appears first. **Target view** selects the root or a
child for separate storage-reference and inline-plan actions. **Cache storage**
lists only Studio’s supplied `availableCaches` names. An unchanged selection
submits nothing; an existing editable `use_cache` uses its native occurrence and
exact expected arguments, while an absent binding uses `addFunction`. Ambiguous
or unaddressable bindings remain read-only. Multiple views can reference the
same name without copying host configuration. A component-level named reference
is displayed without automatically adding a duplicate root binding.

Existing component cache declarations, including inline settings, are visible
read-only under **Authored component cache**. This form does not create or edit
providers, locations, TTLs or backend settings. Resolved cache name/backend come
only from the matching saved-version effective evidence; configuration names
never imply backend, connectivity or capacity. An empty supplied catalog offers
an explanation and no fallback. A current name missing from the catalog stays
visible as authored metadata and is not inserted into the selectable inventory.

Storage and plan edits have separate save/cancel controls and preserve each
other. Pending saves prevent duplicate submission and dialog dismissal. Source
revision checks, conflicts, native validation, saved-version execution and
revision-scoped metadata refresh keep their existing owners and lifecycle.
The component-level root plan editor remains a separate legacy form.

Run `node scripts/test-reader-cache-browser.mjs` for the synthetic desktop/tablet
proof. `FORGE_CACHE_NATIVE_URL` may point at an isolated Studio ea15902-or-later
fixture with the existing SDK gateway and test-only component/source, reset,
cache-revocation and conflict controls. Native verification covers root/child
save and reopen, shared bindings, plan preservation, existing component/inline
declarations, empty catalogs, denied edits, conflicts and native validation
failures. Screenshots stay in ignored `output/playwright/reader-cache`.

### Root inline warmup actions

The separate **Root inline warmup plan** editor offers Add only when effective
inspection resolves successfully with no root target and authoring metadata has
no root reference. An existing inline plan remains editable/removable. Missing
or unavailable effective metadata is not treated as an empty root.

**Replace root reference with inline…** requires an explicit authored root
`source.bindings.cacheWarmup` plus one matching native `cache_warmup` function
occurrence for the root namespace. Resolved policy names do not identify the
reference. The user enters the inline definition; resolved summaries do not
supply private case values. Review/confirmation captures the reference arguments
and saved version/revision, then submits the existing native batch: remove that
exact function with `expectedArgs`, and set component `cache_warmup`. Reader
Builder supplies the existing source-revision concurrency token and edit
capability (`canEdit`). No cache storage writer or child-reference removal is
included. A successful save re-inspects the effective plans; errors retain the
draft and do not retry. Cancellation does not write.

Native authoring reuses either component-level cache settings or the existing
root view cache binding. Forge preserves that binding and submits only the inline
plan mutation; it does not duplicate storage into component settings. Older
producers that lack native support report their existing authoring error.

Mounted synthetic checks cover Add, Edit/Remove, exact root occurrence selection,
confirmation cancellation, duplicate submissions, conflicts, revision changes,
permission presentation and storage supplied only by a root view binding. A Reader Builder
integration checks the guarded batch request and adoption of the saved inline
revision. Existing shared Alert, native details and workbench controls retain
their established appearance and pending behavior.

### Reader Builder version selection

The header's shared HTMLSelect opens the exact numbered version through the
existing inspection loader. Options display native state, the component's
current-draft designation and the active publication designation separately.
An unpublished record's retained former version is not labeled Published.
**Load older versions** uses the native page limit/offset; list failures remain
visible and can be retried without disabling the loaded version.

Refresh, conflict reload and unpublish preserve the selected version. Creating
an editable draft deliberately opens the new version. Native creation/deletion
refresh the list; deletion returns to Components without choosing a survivor.
Version selection retains the existing owner, permission and mutation guards.

Switching with SQL drafts or an open contract editor reuses the existing discard
confirmation. Canceling preserves the selection and edits. The old editors stay
mounted while inspection is pending; failure leaves their version and edits
usable and names the requested version in the error. Successful switching resets
editor tabs, dialogs, temporary execution inputs, results and errors. The reset
identity follows the accepted inspection: allocating the first draft keeps the
initial Root SQL form and pending submission mounted. Native compilation errors
retain the SQL, and retry reuses that allocated draft. Preview
and relation reads from the preceding selection cannot populate the new context.

Run `node scripts/test-reader-versions-browser.mjs` for the synthetic browser
proof of version-specific preview, validation, resources, warmup and publication,
unsaved-edit handling, failures, published restrictions and delayed responses.
`FORGE_VERSIONS_NATIVE_URL` may point at a disposable local Studio test fixture
providing the existing SDK gateway and `/proof/component` bootstrap response;
the native browser pass also inspects two distinguishable versions, cancels
removal, deletes only the older version, and checks the surviving native list.
Fixtures are independently authored; no host data or source is included.
Screenshots stay in ignored `output/playwright/reader-versions`. The surrounding
workbench retains its existing legacy layout and native control styling.

### Deferred execution inspection

Reader Builder graph inspection explicitly disables column discovery, preview
input and effective warmup projections on open, reopen, refresh and version
switch. Column/contract discovery requests columns only; release comparisons
also omit both execution projections. The shared Studio inspection operation
continues to own compilation, permissions and source redaction.

Ordinary **Run preview** first requests only `includePreviewInput`. Loading has
its own status, followed by the producer's parameter contract or unavailable
diagnostic with **Refresh parameters**. Loading metadata never runs a preview.
A resolved empty object schema still offers **Run with parameters**; after its
contract has resolved, another Run preview can use the existing empty-input
execution path. Execution retries retain the submitted input snapshot.

Opening **Cache & warmup** requests only `includeEffectiveWarmup`, without column
discovery. Loading, resolved plans (including an empty list) and unavailable
producer diagnostics remain distinct. Retry, execution, polling and persisted
history keep their existing lifecycle.

Deferred responses are scoped to component, version and source revision; late
or mismatched responses cannot display another revision's metadata. Projection
responses update their own UI state without replacing graph/source metadata,
so omitted fields in partial responses cannot clear unrelated data. Version or
revision changes reset temporary preview inputs through the existing identity.

Run `node scripts/test-reader-metadata-browser.mjs` for the synthetic browser
proof. An optional `FORGE_METADATA_NATIVE_URL` points to the same disposable
native SDK fixture contract used by the version browser proof, with native
preview/warmup inspection configured. The proof records each inspection's
selectors and elapsed time, checks open/reopen and delayed version switches,
contrasts unavailable/empty contracts and verifies navigation neither executes
preview/warmup nor changes stored source. Timing JSON and screenshots remain
ignored under `output/playwright/reader-metadata`. Shared buttons, native status
text and the existing workbench styles cover the new loading state; surrounding
legacy layout remains unchanged.

### Stored warmup run targets

Operation evidence reads the selected persisted run, independently of current
effective-plan inspection. Nonempty `target.scheduledTargets` always takes
precedence, including a single target with multiple population entries. Native
**Run targets** details retain separate scheduled rows and their nested
**Population** work. Recorded view paths (empty means Root), policy names,
references, origins, connector overrides, logical caches/backends and index
settings are read-only. An unnamed policy is **Inline plan** only when native
origin is inline; an absent inline policy reference is hidden. Unknown provenance
and other missing evidence remain **Not supplied**. An omitted connector override
is **Use view connector** (**View connector** in the effective-plan table), without
claiming a resolved connector name. Explicit names, references and overrides stay
visible. These labels also apply to nested population and selected-view effective
summaries. Recorded evidence never borrows current inspection settings. No resolved
connector or per-target outcome is inferred. Detail values wrap in the existing
narrow evidence panel instead of truncating the recorded settings.

When scheduled evidence is empty/absent, supplied singular cache/connector/index
fields retain their compact legacy summary. A root view name alone does not
prove resolved target settings. Without either form of evidence, display
**Target metadata unavailable**, regardless of operation status. Status, cases,
entries, duration, budgets and diagnostics remain at operation level; work
entries never become additional scheduled targets or execution counts.

Mounted synthetic checks cover eight targets, single-target expanded work,
legacy/partial fields, missing evidence on pending/terminal runs, and history
whose settings differ from current inspection. Run
`node scripts/test-warmup-evidence-browser.mjs` for the corresponding synthetic
browser proof at desktop and tablet widths; screenshots remain ignored under
`output/playwright/warmup-evidence`. Shared native details, lists and
the existing workbench typography retain their established keyboard behavior;
the surrounding cache editor remains legacy scope.


## DS2 List Page loading

`ListPagePattern` composes a title, optional period control, action bar, native
table and summary. A native Basic table opts in with `table.presentation:
list-page` only under Design System 2.0. Its existing data context, permissions,
selection, search, sorting and column preferences remain authoritative. Header
toolbar items use `placement: header`; the existing two-option View selector can
use `appearance: starred-toggle`, and quick search can use `appearance: field`.
Customize and Filter both use the same 360px right-side Drawer, with 24px side
padding, a fixed header, independently scrolling content and a footer pinned to
the bottom when actions are present. Filter categories drill down through the
producer's declared fields and options; the pattern does not invent filters or
change authorization. The catalog's List Page and table drawer examples use
these native implementations. Generic drawers retain 360/560/920/1200px sizes.
DS2 List Pages use the native table scroll container to request the next admitted
page as the reader approaches the end. The datasource's existing collection owns
appended records; transport, cursor admission, authorization, selection and query
bindings remain authoritative. Page/offset/cursor modes use the existing completed
page metadata to stop. Client-paged collections already in memory render together.
A new search, filter or view query replaces the collection from its first page;
leaving DS2 restores replacement paging. A failed append retains loaded rows and
offers a retry inside the table summary.

Search, Starred view, filters and first loads show content-shaped skeleton cells
inside the existing table. Headers, the action bar and the search field stay
mounted. Appended loads retain existing rows and put skeletons beneath them.
The summary remains inside the table card and announces loading once; no floating
refresh badge is shown. Shared skeletons consume semantic surface roles and the
existing reduced-motion policy. A disabled period control is appropriate when a
host has no date-filter binding; it must not imply that data has been filtered.
Keyboard focus follows the shared inset-border policy; pointer activation adds
no focus ring. Other themes retain the original table layout and dialogs.


### Shared DS2 scroll activity and List Page availability

The root ForgeThemeProvider installs the existing scroll-activity recipe once
while DS2 is selected. It covers arbitrary scrollable elements, the document,
and owned portals; components must not attach their own activity listeners.
The native thumb consumes the shared border color, appears during scrolling
and fades after activity stops. Keep the track transparent. Forced colors use
the native scrollbar. Switching profiles removes the listener and cancels its
active animations. Preserve native keyboard, pointer and touch scrolling.

A DS2 List Page keeps its declared primary action visible but disabled when its
existing visibility guard makes it unavailable. The native toolbar still owns
availability, disabled event admission and permission-dependent presentation;
the producer retains business authorization. Other themes and ordinary toolbars
keep their existing hide behavior. Authors must disable unbound actions.

The page owns 32px desktop padding on every side. Its workspace wrapper adds no
extra gutter or bottom padding. The header and summary share a distinct semantic
surface, selected rows retain their selection surface, and selected-row hover
uses the table selected-hover role. Surface values belong to the host package.
DS2 control and popup surfaces use quiet borders without box shadows. Keyboard
focus remains the shared inset outline. Default borders, dividers and scrollbar
thumbs follow the same semantic border role as fields; validation remains distinct.

List Page drawers use one fixed header height in root and detail views. Center
option labels inside their existing row height for default, selected and hover
states. Frozen table columns use an opaque row surface and a thin semantic
divider at the frozen edge; never add an elevation shadow on horizontal scroll.

The native advanced column disclosure uses the shared Lucide chevron and the
same section-label typography as Views and Columns. Native details/open owns
its expanded state; do not replace it with another click or selection model.

### Targeted inline warmup authoring

Reader Builder’s Cache & warmup dialog uses the inspected view tree for the
Target view selector, including views with no inline plan. View inline warmup
plans consumes native `structure.targetedWarmups`: authored settings are shown
separately from effective policies, and the producer’s `editable` and diagnostic
fields control contributor-based editing. A definition reuses the existing
index, connector, optional budget and case-dimension form controls. Multiple
contributing definitions remain separate so case groups and shared `CaseRefs`
are never flattened from effective metadata. Empty budgets retain native
defaults; explicit zero remains zero. An empty index is supported.

For example, select a child view, choose Add view inline plan, enter its index
and options, then Save view inline plan. Existing plans offer Edit and Remove;
removal requires confirmation and removes only producer-associated contributors
in descending native occurrence order. Existing source-revision checks and
native option validation remain authoritative. Cancellation submits nothing.
Conflicts retain the editor’s entered values. Read-only provenance displays the
native diagnostic; unavailable effective metadata retains authored editing and
the existing metadata Retry action. Saving preserves the selected view and
refreshes metadata for the returned saved revision.

Run all effective plans remains independent from this editor and uses the saved
version, excluding unsaved edits. Cache storage, host references, shared case
definitions and component-level plans are independent. The existing
component-level root plan editor remains a separate legacy form; this change
does not migrate that form or other workbench controls to a new theme API.

`test-targeted-warmup-browser.mjs` exercises the actual Reader Builder controls.
Its optional isolated Studio gateway mode verifies native contributor round
trips, fallback restoration and root/child execution; generated evidence stays
untracked under `output/playwright`.

### Recurring warmup schedules

Cache & warmup shows one **Schedule** section for the exact saved numbered
version, outside the selected-view editor. Existing publish-level warmup
capability admits schedule management and dialog access on published versions;
authoring controls retain their own edit guards. A host without the three
schedule operation bindings shows unavailable configuration, not an absent
schedule. Only a successful schedule Get establishes absence and revision zero.

The form reuses shared inputs, checkbox, buttons, status and confirmation
controls. Intervals are authored in exact seconds. First-run date/time uses
native date and time inputs through Blueprint InputGroup, following the existing
ScheduleEditor input pattern. The date defaults to today in the browser's named
timezone; entering only a time retains that selected date. Saved first-run and
next-due evidence display in local time with the timezone visible.

Reuse `scheduleTimeZone` conversion for edited wall times. Incomplete input and
nonexistent spring-forward times remain editable with an error and send no save.
Repeated fall-back times require an explicit earlier/later occurrence choice.
Past selections show an explanation without changing the date or executing work;
native scheduling owns missed occurrences. The producer's loaded timestamp stays
unchanged, including fractional seconds and its exact DST occurrence, until the
date or time is edited. Interval/enabled-only saves never convert that timestamp
through JavaScript Date. Backend schedule validation remains authoritative; local
input checks do not replace native malformed-timestamp validation. No interval
rounding, browser scheduling timer or credential storage is introduced.
**Schedule enabled** records a preference and does not claim scheduler health.

Schedule reads/mutations are owned by the dialog lifecycle so closing portal
animations cannot retain live request state. Namespace/component/version scope
and request generations reject stale responses. Reader source revision and view
changes do not discard schedule drafts. Source and schedule revisions remain
separate; native schedule admission can itself advance the schedule revision.
Conflicts preserve entered values, offer an explicit discard/reload confirmation,
and never resubmit automatically. Pending schedule mutations reuse the workbench
busy lifecycle. Ignoring a late mutation response does not cancel its server
commit: reopening always gets the persisted schedule again.

The producer's exact `lastRunId` resolves through existing run lookup, history,
evidence and active-run polling, even when absent from the first history page.
Linked-run refresh cannot reload the schedule or change its draft/revision.
Missing run evidence remains an error, not another run or a missing schedule.
Manual **Run all effective plans** remains independent; saving does not execute
warmup, and disable/removal does not cancel accepted work or clear run history.

`ReaderWarmupSchedule.render.test.jsx` covers the state and request lifecycle.
Run `node scripts/test-warmup-schedule-browser.mjs` for the synthetic browser
flow. `FORGE_SCHEDULE_NATIVE_URL` may select an isolated migrated Studio fixture
providing its authored Workbench bindings and SDK gateway, plus test-only source,
reset and admission controls. Native proof checks cadence, revision conflicts,
exact argument serialization, delayed committed save/removal, fresh reopen and
unchanged reader source. Screenshots remain untracked under `output/playwright`.
Studio deployment owns migration 030 and its service credential provider; this
UI neither configures nor verifies that service. Surrounding legacy reader
forms and layout remain outside this change's theme scope.

## Inline section composition

`AccessibleSection` is exported from `forge/components`. Use the existing
section with `appearance="document"`, `collapsible={false}` and an optional
`actions` React-node slot to place a form in a reading flow. Compose the
existing `SchemaBasedForm`, `Button` and `Typography` inside it. A collapsible
evidence section may use `collapseProps={{defaultIsOpen:false}}`; its button
retains expanded state, keyboard activation and the controlled/uncontrolled API.
Titles use the section typography role, while the owning form supplies labels,
validation, busy/disabled controls and errors. Actions wrap at narrow widths.
Omitting appearance and actions preserves existing container behavior.

FoundationSpecimen shows the actual static form section, wrapping actions and
collapsed evidence. The existing section and grid render checks cover semantic
titles and the action slot. Agently's ordinary-question consumer exercises
unselected answers, validation, submit/skip/cancel, failures and continuation.
No workspace brand values or business schemas are part of this component.

### Unanswered radio choices

Required radio groups start on the neutral surface with no selection. The
required label and `aria-required` remain present. The existing form validation
marks the group invalid after an attempted submission or an explicit authored
validation error; an unanswered initial question is not an error state. This
shared state treatment applies to every radio widget without page-specific CSS.

## Overlay scroll areas in Design System 2.0

Use the shared `ScrollArea` for a named region that needs draggable scrollbars
without a reserved gutter. List Pages use this same component. Document report
tables reuse it too, including the native Chart Table view and loading rows.
Keep the existing viewport classes, region name, focus, row state and sticky
headers. Chart layout still bounds the viewport to the live plot; the scrollbar
must not reserve another row or column or change the card footprint.

```jsx
<ScrollArea className="records-viewport" tabIndex={0} aria-label="Records">
  {children}
</ScrollArea>
```

The viewport keeps native wheel, trackpad and keyboard scrolling. The theme
provider owns one activity listener; components must not add their own timers
or activity listeners. Both thumbs use current native geometry as content grows,
stay available during hover or a captured drag, and otherwise follow the shared
activity fade. Semantic border/text roles style the thumb. Forced colors retain
native scrollbars, and other themes retain the prior native viewport. Pointer
activation has no focus ring; keyboard focus stays inside the existing border.

## Zero-valued bar categories

Bar and horizontal bar charts may declare `chartSpec.showZeroCategories: true`
(native `chart.showZeroCategories`) to keep category labels and values visible
when all measured values are zero. The default remains the all-zero message.
For example, `{type: "horizontal_bar", xField: "category", yFields: ["rate"],
showZeroCategories: true}` uses the declared measure format unchanged;
`percentFraction` displays a genuine zero as `0.0%`. This presentation option
does not create rows or turn missing/null values into zero. Empty, loading,
error, mixed-value and non-bar charts retain their existing behavior.
It does not change data retrieval, table data or export values.

### Shared action-menu trigger adoption

Dropdown Menu composes the existing Secondary Button for outlined action
triggers. Pages reuse that variant’s default, hover, pressed/open and disabled
semantic colors and borders, content width, 40px control height, 8px radius,
16px inline padding and 8px icon gap. Native aria-expanded retains the pressed
appearance until the owning menu closes. Ghost and field selectors retain their
own documented variants; List Page must not stretch Actions to field width.
Creation and Actions use spacing-4 (16px), including grouped operations.
Pointer/touch adds no focus decoration; native keyboard modality retains the
shared inset indicator in both modes. The List Page uses this trigger for
authored Actions, editable collection Actions, standalone Export and
labelled toolbar selectors. Existing option handlers, permissions, and
icon-only controls retain their native behavior. Baseline and legacy remain unchanged.

Table Export reuses native MenuItem and the shared 4px opening gap.
Dropdown option panels use 8px outer inset, 8px option padding and 2px between
40px option rows. Trailing icons share the same 8px end padding. Blueprint’s
300ms hover-close delay permits pointer transit to CSV/XLSX without a second
listener, state owner or timing mechanism. Leaving both surfaces closes the
submenu normally. Keep native option activation, disabled admission, Escape
and focus return. Catalog and consumers load the exact exported Global CSS
definition and retain its revision/hash receipt.

### Left-navigation flyout limits and foreground

Category flyouts open directly on their options. The tile shows the category
name, and the menu keeps its accessible name without a repeated visible heading.
When there is room beside the rail, a tall menu stays on that side and slides
vertically to fit the viewport. Native fallback placement still handles narrow screens.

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


### Shared table edit review

Web tables can opt a text column into a single edit per change with
`type: editableText` and `cellProperties: {commitOnBlur: true}`. Use the
column's `onClick` for the existing record action and `onChange` for the
accepted text. The pencil edits the value locally. Enter or blur sends one
changed value. Escape restores the source value. Invalid text never invokes
the writer. A read-only row retains its permitted record action. A disabled
cell has neither action. Omit the option for immediate change notifications.
The native mobile renderers retain their existing editing behavior.

For a formatted editable value, set `cellProperties.useColumnDisplay` to
`true` to show the column's existing formatted text before editing. The
input still receives its raw edit value. If an `onValue` handler stages a
different value, disable this option in `onProperties` while the edit is
pending so the new value is visible.

For an inline choice on web, use the existing native select inside an
editable cell. For example, declare `type: editableText` and
`cellProperties: {type: select, options: [{value: 0, label: Small}, {value: 1, label: Large}]}`.
Use distinct scalar values with the same type as the bound field. The cell
sends one typed `onChange` for a different enabled option and waits for the
producer to accept the value. Tab follows normal table navigation.
For row-specific choices, return `options` from `onProperties`. A declared
`onClick` shows the edit pencil while options are absent. Use `title` for
the current label and an empty array for explicitly unavailable choices.
Disabled, read-only and retired values remain visible.

DS2 staged tables reuse the native review region: Ghost Revert all and Primary
Apply changes, retaining their producer handlers, permissions, validation and
disabled states. Authored query toolbars and editable collections consume the
same exported host CSS recipe. Show only one review region and one operation
bar; preserve all unrelated controls and explicitly unavailable actions.

Use the existing Body role for the counter, 16px from status to actions and 8px
between actions. Narrow contexts center the status above the centered action
pair. Producer onProperties supplies the existing pending-cell hook and previous
value description. The native field owns its border; transparent wrappers add
no second box. Reverting restores original values without a second confirmation
when the producer binds its existing reset handler directly. Keep validation and
service errors visible without redundant edit/reset housekeeping messages.

Pointer activation remains ringless; Tab and Shift+Tab use the shared inset
indicator, including owned menus. Verify both modes and native read-only and
invalid states. Other themes retain their authored presentation.


The [Table edit review bar](table-edit-review.md) is now a separate public
`TableEditReview` component and catalog entry. Table and List Page specimens
reuse it with their native handlers. Its dedicated state review does not migrate
existing authored page toolbars or change their operation ownership.

## Shared behavior and brand appearance

A workspace's registered Global CSS package may opt into the existing shared
component system once with the resource token --forge-component-system: shared.
The host reads this prepared resource token and forwards componentSystem through
ForgeThemeProvider. Individual theme profiles remain color, typography and visual
values; switching profiles never selects another set of handlers or permissions.
Owned portals inherit the same component system and selected appearance. Older
packages retain the established compatibility boundary and native contracts.

Author common table structure on the base table: presentation: list-page,
operationToolbar, toolbar items, editable columns and native guards. The
EditableCollection and ResponsiveDataGrid honor this declared presentation without
a theme-name gate. Do not put operations, callbacks, validation, query controls,
editing permissions or column availability in theme overrides. Existing legacy
theme-override APIs remain supported; new page bindings use the common definition.
A brand changes semantic visual values, while the producer keeps data access,
authoritative save outcomes and eligibility. Reuse TableEditReview for the save
lifecycle. Verify alternate brand identifiers in both modes and keep native
read-only/disabled, error/retry, keyboard and compact-layout checks.


The native page schema retains the existing base-table title, filterSets and
operationToolbar, column displayName, status-badge appearance, and toolbar
variant/minWidth. Explicit empty menuItems and filter options survive source
compilation: an empty Actions owner differs from an absent menu, and an empty
option list differs from a free-text filter. The schema remains lenient within
its existing generic metadata maps; no theme or account validation is added.

```yaml
view:
  content:
    id: records
    dataSourceRef: rows
    editableCollection:
      operations:
        - {id: apply, handler: Records.apply}
        - {id: revert, handler: Records.revert}
    table:
      presentation: list-page
      operationToolbar:
        editReview:
          apply: apply
          revert: revert
          countField: changedCells
          phaseField: savePhase
      columns:
        - {id: name, name: Name, type: editableText}
```

The producer continues to own save callbacks, eligibility, validation and the
confirmed save phase. The shared component does not infer success or add a
permission path. Chat/composer controls, dock placement, date initialization and
row-command icons receive the same component-system context in every brand.
`compileWindowFormDatePresets(metadata, themeId, componentSystem)` forwards that
existing context; its two-argument legacy calls keep their native behavior.

The component catalog inherits the host's native ForgeThemeProvider context and
keeps its current specimen state across brand and mode changes. Its standalone
preview retains the existing Design System 2.0 default when there is no host
provider. Do not force an inner brand boundary inside shared specimens.

Toolbar selects use the existing native `dataField` binding for their current
value and change callback, including Starred view. The legacy `field`/`bind`
aliases remain accepted. Common authored tables must not need an untyped theme
override to retain the same field binding after native compilation.

The native Item schema also preserves an authored `field` alias beside
`dataField`. This retains the existing toolbar wire contract for older browser
sessions during rollout; the producer does not synthesize aliases or change
binding precedence. New common metadata should use canonical `dataField`, and
retain an already-authored alias when older consumers still require it.


## Numeric typography

Numeric values use the existing `--forge-font-family-monospace` semantic family,
with native monospace fallbacks, plus `font-variant-numeric: tabular-nums`.
Tabular figures in the body font alone do not satisfy the monospace requirement.
This includes identifiers, amounts, number inputs, counts, totals, metrics and
date/time values in shared components and their owned portals. Themes must map
the monospace token to a real monospace stack; never alias it to the body font.
Numeric renderers expose declared values through `data-forge-value-type="number"`;
do not guess business fields from names, rewrite arbitrary mixed text or change
the data to apply typography. Keep sizes, weights, colors and states bound to
their existing roles. Legacy unmarked numeric text needs explicit adoption in
its owning component; this rule does not claim automatic text-node migration.


### Calendar header controls

Calendar previous/next buttons occupy the left and right edges of one header
row, with the month/year controls centered together between them. Keep the header
free of a divider. All controls use the existing small square action height and
16px Lucide glyphs.
Date and week numerals, the displayed year, year options and date/time input
values consume the shared monospace numeric family. Month names and weekday
labels retain the body/label family. The same contract applies in both modes.
Keep 2px between native date cells horizontally and vertically, using the shared
spacing scale. Preserve native table semantics, day target sizes and weekday
alignment; the spacing applies to inline and input-popover calendars alike.
The dropdown lists retain the standard 40px option rows and 4px opening gap.
The shared calendar owns its existing six-row/viewport menu cap and overflow;
QueryList must scroll its own menu element without requiring a theme stylesheet.
Date inputs keep the existing no-automatic-return-focus default in every profile: returning focus to their input would immediately reopen the calendar. Caller popover overrides remain supported.
On each opening, the current month or year is activated and positioned by the
native list before its first painted frame. Clear native activity only after
closing and retain stable option identity during internal keyboard updates.
Preserve the normal popover transition; opening must not reveal a later scroll. Arrow-key browsing remains separate from the committed
selection; choosing an option keeps the original native change callback. A month
or year changed through the calendar arrows is the starting point on reopening.
Header controls use the control-text role and menu-hover surface, with the
standard action corners. Coarse pointers keep the existing 44px touch target;
long month captions may ellipsize in constrained headers while their full native
option remains available. The native DayPicker slots own month
navigation, bounds, disabled dates, labeling and keyboard handling. Caller-provided
slot overrides remain supported. Inline and input-popover calendars consume the
same slot map and CSS; no second calendar implementation is introduced.

## Empty and recovery guidance

EmptyState descriptions use the Body role. EmptyState and RuntimeErrorPage use text-secondary for descriptions in both color modes. The native action slots remain unchanged.


## AI Studio authoring composition

AI Studio reuses the public shared fields, SearchableDropdown, Button, Typography,
Editor and native Basic table. Page metadata supplies columns and existing actions;
producer-owned state, permissions and save callbacks remain authoritative. Brands
supply semantic colors and typography without changing those components. The
AI Studio catalog page contains only generic examples of these same primitives.

Single-select triggers keep their value at the leading inset and their chevron at
the trailing inset. Preserve an explicitly authored alignment. SearchableDropdown
owns option filtering, no-results content, dismissal and focus return; do not add
a page-local search or selection store. SelectControl owns its native indicator
reservation, so generic field styles must not overwrite its inline-end padding.

A parent Container allocation honors the child's existing authored minHeight.
A short viewport scrolls without allowing a table to cover its following footer.
Fixed-row tables clamp stacked title and supporting text to their native slots;
the shared fixed-slot cell rule owns vertical padding so generic authored cell
padding cannot enlarge a reserved row. Content-sized rows retain wrapping.
Column relationships and horizontal scrolling
stay inside the shared table instead of widening the document.

CodeMirror appearance follows the existing Forge theme context in both modes.
The shared Editor owns syntax, surface, gutter and code typography. Preserve its
read-only state, parsing, selection and change callback.

The standalone named-source editor and source tree resolve text, supporting text,
borders, selection and focus from the existing semantic roles even when mounted
without the full window editor wrapper. Existing editor-local role overrides
remain supported. The AI Studio catalog page mounts this native standalone path
with synthetic files so both themes and keyboard file selection can be reviewed.

Catalog tables keep their cell padding and native density while the outer frame
has no extra inset. External native table toolbars retain the shared 16px gap.
Report supporting instructions use the readable secondary text role. The code
editor keeps native syntax distinctions and maps bright literal/error tokens to
its existing semantic foreground override so light and dark remain readable.

Header-only workspace summaries do not reserve a second line for empty actions
or a trailing section gap. On phones, native external table actions wrap inside
their available width with the existing control size and callbacks preserved.

The shared native select protects its existing inline-end indicator reservation
from containing form padding resets. Keep this structural rule with SelectControl;
brands continue to supply the same indicator space, size, inset and appearance
roles. The Selector library includes native content-sized and full-width examples
alongside its existing popover composition, with the same states and native value,
label, disabled, validation and keyboard contracts. Do not add page-specific
padding fixes or another selection state.
### Hosted report toolbar and drawer

Resource reports keep one page heading followed by ReportOutputActions. Its
native SelectControl uses an accessible Export table name without a repeated
visible label. Actions opens the shared DropdownMenu: Export contains PDF, CSV
and XLSX. A Print Preview ghost icon sits immediately before Filters; it changes
to Close Print Preview (Lucide ×) while preparing or open. Closing during
preparation uses the existing cancellation path and ignores late results. Native controls retain the same
IDs and export callbacks. Menu actions are registered while their native menu
is mounted; open Actions and its Export submenu before operating a format.
One table or the complete workbook follows the existing producer contract;
selecting/exporting an arbitrary subset together remains unsupported.

ReportResourceRuntime accepts a filters composition in its toolbar end slot.
The host supplies its existing controlled ReportFilterBar with placement drawer.
Only one Filter view ghost icon is shown, using the same Lucide funnel as the
List Page. The optional isOpen/onOpenChange props let that icon and the native
Empty State action open the same drawer; standalone callers retain uncontrolled
behavior. The native Blueprint Drawer owns
backdrop, motion, focus containment, Escape and trigger focus return. Its named
shared header and close button surround an independently scrolling form body
and fixed footer: secondary Reset, primary Apply. Reset changes the host draft
through the original callback; Apply submits only when the original rules allow
it and closes the drawer. Closing without Apply retains the controlled draft. If Apply removes the
initial empty-state opener, native onClosed returns focus to the stable Filters
icon after the Drawer has attempted its ordinary opener restoration.
All options, date logic, lazy loading and producer permissions stay native.

The existing suppressFilterBarBlocks option also suppresses the report runtime's
top scope toolbar, avoiding a duplicate filter toggle when the hosted form owns
those inputs. Standalone runtime callers retain their original inline filters.
Report sections use the existing SectionTabRail scrolling behavior with overflow
cues and arrow/Home/End keyboard access, even when every label cannot fit at once.
Chart/Table, authored section order, data, measurements and print layout remain
unchanged. The toolbar wraps in DOM order; the 360px drawer caps at viewport width.

Appearance reuses the existing control-height, control-padding-inline, spacing,
drawer-title/border, text, focus, menu and typography roles across themes. No
new token, permission mechanism or export contract is introduced. The Analytical
Report component page includes the same anatomy, roles, native controls and a
clearly labelled local callback example. Real output/admission stays in the host.


### Report empty, preparing and print-preview states

Before the first explicit run of a filtered resource report, use the shared
Empty State with “Apply filters to view this report”, a short explanation and a
primary Filters action. That action only opens the same controlled drawer; it
never runs a request. Reports without filters keep their existing Run action.
ReportResourceRuntime retains its producer execution/progress lifecycle. Before
first data, four metric Skeletons and a chart SoftBlock reserve the reading
surface; once data arrives, the original progress message stays quiet above it.
Initial metadata loading uses the same native Skeleton building blocks.

ReportPrintPreview reuses native Card (zero elevation), ScrollArea, Typography,
Button and SelectControl. Its rounded border contains one scrollable canonical
page and a separate persistent pagination footer: previous, page selector,
recorded page count, next and Actual size/Fit width. The center page position
stays between the arrow controls on narrow containers; the visible Page label
can disappear because the selector retains its accessible Print page name.
Pagination wraps as a group, independently of document scrolling. The same
frame reserves space during preparation, showing Skeletons and disabled page
controls without inventing a page or count. The toolbar × remains available to
cancel preparation and to restore the selected report section afterward.

The surrounding frame uses radius-surface, border-width/border-color,
surface-raised/surface-subtle, text, existing spacing and numeric-family roles.
Buttons and fields retain their own native control states. Keyboard Tab reaches
the preview toggle, Filters, canvas, page controls and sizing action in reading
order; native select keyboard navigation changes pages. Page changes announce
the current page politely and reset only the new page canvas. The original
backend page geometry, elements, page numbers and escaping remain canonical.
Declared custom element fonts and colors remain authoritative. The preview
paper uses the selected workspace's Light mode inside the current mode's frame,
through the existing ForgeThemeProvider and ForgeThemeBoundary. This keeps a
readable paper surface in both modes without changing the producer's print model.
Default titles, headings, body, table labels and numeric cells consume existing
typography roles at the recorded print size. Declared numeric table formats use
the numeric family with tabular figures; text identifiers remain text. Header
alignment reuses the corresponding formatted column cell and its recorded box.
Native table-header and summary backgrounds share table-header-surface; borders
consume border-color. No values, totals or column widths are inferred/recomputed.

Embedded charts remain isolated SVG image documents. The preview resolves the
existing Chart typography, series, grid and line-width roles in the paper scope
and applies them to a private parsed copy of the native SVG. Path data, points,
domains, labels, coordinate boxes and canonical source strings stay unchanged.
Unknown authored paints and explicit font families retain precedence. The same
registered WOFF2 faces accompany the isolated image through the existing font
resource owner and its validation; there is no new font request, loader or cache.
WorkspaceStyleProvider passes its currently admitted global font definitions
through ForgeThemeProvider, with the same replacement/withdrawal lifecycle.
The library reads those registered embedded faces from its existing loaded
stylesheets and supplies the same provider contract. It does not ship a private
font copy. No active SVG/HTML insertion, iframe or report-specific style gate is
introduced. The original export generator, requests and validation are unchanged.


The Analytical Report library example uses compileInlineReport's native
reportPrint through useReportOutput and this same preview. Its sample data and
export notices remain explicitly illustrative; product output uses the admitted
producer path. Light/dark and container-width previews share one implementation.


#### Existing export scope

Preserve the host's current export capability and selector behavior. CSV uses
the selected table. When workbookExport is available, XLSX exports the full
workbook independently of that CSV selection; existing table-only XLSX callers
keep their original behavior. PDF and Print Preview use the complete report.
These layout and loading refinements do not change export scope or add
selected-table PDF support.


### Report section headers and KPI cards

A document report keeps its native KPI blocks as a related card group, followed
by named report sections. RuntimePanel titles use the existing Heading role.
For an actual chart model, the shared Chart renders the same authored title once
inside its report composition; RuntimePanel does not repeat it. The existing
DocumentPresentationContext and WorkspacePresentation title deduplication keep
this distinct from an embedded chart or a navigation label. No caller flag,
new view state or producer metadata is introduced.

The native Chart/Table Tab list aligns at the far inline end of that heading,
centered vertically. Its existing Tabs owner retains selection, panels, ARIA IDs,
arrow-key focus and Enter/Space activation. CSS grid only lays out the existing
heading, tab list and full-width content; legends and metric selectors remain
below the header. A long title wraps; in a narrow section card, the view control moves below the
heading and remains aligned at the far inline end.
Loading, empty, error and stale-data feedback retain their original owners; a
stale status stays in normal flow so it cannot cover the header control. An
authored disabled/hidden Chart/Table switch stays unavailable. The existing
legacy shared-component-system gate for the segmented appearance is unchanged;
this layout does not migrate unshared legacy chart controls or gate a new feature
on a theme name. The same heading structure and native state apply across themes.

KPI cards retain their original definition-list labels, formatted values,
comparisons, trends, diagnostics and numeric roles. Their surface background,
surface radius and spacing-4 padding come from the existing design system.
Report sections use the same surface family with their own spacing-6 inset,
reduced to spacing-4 in smaller containers. Borders and shadows remain absent.
The native report metric grid and its smaller-layout wrapping remain intact.
Chart data, table values, filters, calculations, print models and export callbacks
are unchanged. The Analytical Report and Metrics pages document the same owner.


### Completed empty chart results

Chart and ReportRuntime reuse ChartEmptyState for a successful empty response,
including a valid completed dataset that has no compiled chart model. The
existing ChartSilhouette supplies the matching muted chart shape, followed by
the native no-data message in Body typography. The silhouette is decorative;
one status region exposes the message. No legend of actual series, shimmer,
fabricated values or data-sized blank viewport is retained in this state.

Use the shared spacing roles, chart-small-plot-height and chart placeholder/text
colors. The silhouette fits its container up to 420px; the empty block uses its
existing compact minimum instead of inheriting a populated plot's height.
An explicitly authored emptyHeight still takes precedence. The same component
serves current and future themes, including light, dark and contrasting palettes.

Keep pending requests, producer errors, genuine zero values, cleared series,
summary/conditional donut totals and populated results on their existing native
paths. Chart/Table tabs, data access, queries and exports are unchanged. The
measurement and empty-runtime render checks cover recovery to populated content.
Specialized heatmaps, category ranges, overlaps and scenarios keep their native
empty axes/cells, configuration errors and controls; conditional donut centers
keep their existing summary representation. Legacy loading/populated-presentation
gates remain outside this completed-empty change.


### WorkspaceSummary responsive action groups

WorkspaceSummary keeps its native title/body roles, full action labels, semantic
button variants and callbacks. Its action group wraps within the available host
width rather than forcing horizontal page overflow. The heading can wrap long
text independently. Pointer, keyboard focus and disabled state retain the
owning Button contract; no theme chooses different available actions.


## Access pages

`AccessPage` from `forge/components` is the shared sign-in and entry-recovery
layout. Mount it in the host’s existing application boundary or
`ForgeThemeProvider`/`ForgeThemeBoundary`, so the shared typography roles receive
the host’s startup values. It owns the responsive frame, title, description,
busy/error feedback and primary action spacing. The host supplies `brand`, `title`, `description`, optional
`note`/`error`/`busy`, and its existing `actionLabel`/`onAction`. Use the `action`
slot for an existing native navigation link; keep its href and browser semantics.
Optional children retain host-specific recovery controls. Brand artwork, font
assets and semantic appearance values stay in the host's startup appearance.

```jsx
<AccessPage brand={<strong>Workspace</strong>} title="Sign in to your workspace"
  description="Sign in to continue where you left off."
  actionLabel="Sign in" onAction={beginExistingSignIn}/>
```

Busy and failed sign-in callbacks use the same page, with a status note or alert
detail respectively. Full-page HTTP failures instead reuse `RuntimeErrorPage`
(404, 401, 403, 500 and 503). Content-level empty results still use `EmptyState`.
These shared presentations do not check identity, select providers, initiate
requests, grant access, or choose routes. Existing legacy host entry screens
remain outside this component until explicitly migrated.


## Shared dropdown navigation

Forge's internal Select owner configures the installed Blueprint Select/QueryList;
MenuField, SearchableDropdown, widget selectors, inline selectors and catalog
examples reuse it. MultiSelect uses the same navigation binding. Calendar headers
retain their existing native date-selection owner and selected-date opening
contract. Keep
native queries, option predicates, item equality, disabled behavior, creation
callbacks, portals, refs and producer pagination in their existing owners.

Reopening makes the current committed option active through the native API and
lets QueryList reveal it. Fresh equivalent options or appended pages do not
scroll back to the active row. Arrow keys and an entered query retain native
active-option scrolling; Escape retains native dismissal and return focus.
Pointer opening does not paint the default keyboard option as if it were
hovered. Actual CSS hover, committed selection and keyboard activity remain
distinct. Use the existing FocusStyleManager container and native key/query
callbacks; add no global modality listener, private cache or brand gate.

This component cannot locate a selected record absent from the supplied page.
A server-backed field must keep its existing query, selected record and page
binding coherent; it must not reset its source independently of the visible
query. Do not infer permissions, bypass a predicate, fetch every page or invent
a selected option in the visual component. Native browser SelectControl and
external SDK pickers retain their own navigation owner. Type-to-search input
composition keeps its existing QueryList and draft/commit contract.


### Pending dropdown options

Registered select and multiSelect fields pass the existing producer-owned
`optionsFetchStatus` to the shared native Select owner. While it is `loading`,
reuse SoftSkeleton inside three ordinary-height menu rows. Initial loading
replaces the empty-results message. An appended page keeps the same options,
Menu, refs, scroll position and search focus, with one Skeleton row immediately
below its scrolling viewport inside the popover. Keep that pending-page row
visible instead of adding it past the visible end of a long list.
Use Blueprint's itemListRenderer/renderFilteredItems slot and preserve native
create-item ordering. Decorative placeholders are not options or focus targets;
announce loading once and mark the native list busy. Reduced motion leaves
static placeholders. Clear them immediately when the existing request ends;
empty, error and retry remain with the current field/source owner.

Selector, Complex Selector and Multi Selector catalog Loading/Loading more
states use this same path with independently authored sample options. No request,
cache, timer, brand condition or producer rule is added. An explicit custom
itemListRenderer retains its rendering contract. Native browser selects and the
SearchableDropdown type-to-search/SDK lookup compositions retain their existing
status slots; they do not infer a loading phase from message text.

## Compact choice and grouped selection

Authored selection workspaces can use `className: forge-compact-selection` on choice-browser
and grouped-selection containers. The choice viewport reserves ten standard
rows independent of query results and scrolls its full list. Details retain
hover, keyboard focus and Escape dismissal. The grouped editor uses an inline
details target and one drag grip per editable item. To move without dragging, activate a grip and choose another grip or a group.
The grip accepts Up and Down to reorder, and Alt with Up or Down to move to an adjacent expanded group.
The named action still decides whether the proposed move is allowed.

When a section has multiple groups, its text action emits `toggleSection`
with the section identity. The authored handler owns the resulting collapse
state. Existing group and item operations and read-only inspection retain
their action contracts. The default appearance retains its existing controls.

Use the selection-workspace layout classes around the paired browser and
groups to keep their scroll areas independent and aligned. A narrow workspace
stacks the panes without changing their inputs or actions.

### Ordered tags in a multi-select

Use `type: multiSelect` with `appearance: orderedTags` when array order changes
the output. For example, a field with options A, B, C and value [C, A] displays
C first. Drag a tag onto another position, or focus the tag and use Alt+Left
or Alt+Right. Removing or moving a tag emits the updated array through the
normal change handler. Read-only and disabled fields display the selection
without editing controls. The default dropdown retains its compact summary.

### Release contents and audience review

The shared ReleaseManager shows the channel's included resources as compact
rows. The Add resources drawer searches eligible resource families, excludes
included identities across every page, and stages multiple exact versions.
Changing a version, removing an item and undoing a change affect the local
selection. A Move operation publishes the destination first and verifies its
exact bundle before updating the source. Removing the final source assignment
through Move explicitly marks that named channel inactive. Keep its roles and
priority for the next assignment.

Pass the existing host policy operation through the release adapter to enable
role assignment. For example,

```js
createReleaseMCPAdapter({
  namespace, scope, callTool,
  listPolicies: () => api.listReleasePolicies(),
  createNamedPolicy: (id, definition) => api.createNamedPolicy(id, definition),
});
```

A new audience is saved separately and selected for publication. The editor
does not edit a shared policy in place. The ordered view reads each policy
head's execute priority. A numeric rank or a displayed role grants no access.
Complex restrictions remain with the policy editor. Busy, unavailable and
inactive states are separate. Older hosts without policy details can retain
their stored references. Keyboard selection, exclusion, undo and inactive
readback are covered in the release suite. The optional component access drawer
uses declared host operations and the exact component ID. It never matches a
release by label.

#### Selecting and creating release policies

The release audience lists only assigned references. **Add existing** searches
the authorized inventory by policy name and role. It excludes selected policy
identities across revisions and retains checked items while filtering or
showing another 25 choices. Removing a reference affects this release only.
**Undo** restores its original reviewed revision. Publication sends the
selected references and the release revision through the existing adapter.

**Create policy** adds a separate policy without removing the existing audience.
For a simple role policy, **Copy** replaces just that reference with a new
definition. For example, choose two roles, **All roles (AND)** and priority
300. The same rule applies to discover, describe, open and execute. Only
execution carries the ranking priority. Creating a policy saves it immediately.
Publishing the release applies the assignment. Shared definitions stay intact.

**Test access** compares one included resource against its active alternatives
in the same namespace. It shows the selected revision, lower matches and
priority conflicts. The simulation uses example roles and explicit subjects.
Unavailable rules, scopes and complex requirements stay unknown. A staged
bundle without exact roots cannot be simulated. The server owns every actual
decision. No simulated role or identity is submitted.

The release drawer uses the shared shell for review, creation and picking.
The existing public audience, advanced Security editor and legacy revision
shortcuts keep their prior behavior. Run `npm run test:releases` and
`npm run test:releases:browser` for synthetic desktop and phone checks.
