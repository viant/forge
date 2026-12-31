# Table edit review bar

`TableEditReview` is exported from `forge/components`. It reuses Forge Button,
Icon, Body typography, the managed review surface and the native input-modality
owner. Palettes and fonts remain workspace-owned semantic values.

```jsx
import {TableEditReview} from 'forge/components';

<div className="forge-list-page-review">
  {/* Existing table content */}
  <TableEditReview changeCount={pendingCellCount} phase={savePhase}
    onRevert={revertEdits} onApply={applyEdits}
    revertDisabled={revertUnavailable} applyDisabled={applyUnavailable}
    validationMessage={validationMessage}/>
</div>
```

The producer owns the pending-cell count, draft, validation, permissions, request
and authoritative operation outcome. The component reflects its existing
`idle`, `pending` and `succeeded` phases; it never guesses success from a resolved
callback or a timeout. Bind failure/unknown outcomes to the existing producer
error and recovery path and retain their drafts. Do not replace native command
execution, guards or reporting with a parallel save implementation.

- **Default:** show 1 unsaved change or N unsaved changes, including filtered or
  hidden pending cells, with Ghost Revert all and Primary Apply changes. Singular
  copy and action availability are content and native restrictions, not separate
  catalog states. Zero changes in idle renders no bar.
- **Changes Applying:** pending keeps the current counter and both buttons.
  Revert all is disabled; Apply changes uses the existing Button loading state,
  retaining its label while adding the native spinner and aria-busy. The native
  disabled behavior prevents duplicate activation. No replacement progress panel
  or second loader implementation is added.
- **Changes Applied Successfully:** only confirmed success shows the registered
  Lucide checkmark and Changes Applied Successfully. Remove the counter and
  actions from layout so the surface hugs its content. Keep the same outer
  padding, border, radius and elevation as the default review bar. Feedback stays
  for 4000ms, then dismisses; its presentation timer clears on phase change or
  unmount. After this feedback, any outstanding inline edits return to the
  review bar. Bulk Edit shows the same success feedback at the bottom center
  of the viewport, above the open drawer's backdrop.

`revertDisabled` and `applyDisabled` retain independent producer availability.
Optional `validationMessage` still supplies existing guidance and describes
Apply; it neither creates validation rules nor introduces a catalog error state.

The anatomy is one named floating review surface, changed-cell status, Ghost and
Primary actions, applying feedback and success feedback. Body roles own the
counter and status; buttons keep their Label roles. The shared Button owns
loading appearance, animation, disabled semantics and reduced-motion behavior.

The existing host recipe gives 16px from status to actions and 8px between
buttons. At widths of 600px or below, idle and pending center the counter above
the centered action pair. Success uses natural content width and the same outer
padding, with no invisible controls reserving extra space. Its copy may wrap
within a narrow viewport. The table remains scrollable behind the bar.

Success content uses opacity and a spacing-1 vertical settle over 1.5 times the
shared motion-fast duration with the existing easing. The existing Blueprint
FocusStyleManager class gates this entry, so keyboard activation remains
immediate. Reduced motion removes the transition. Pending reuses the existing
Button spinner and its reduced-motion recipe. No width/height animation, motion
dependency, input-modality listener or extra layout-measurement mechanism is used.

Accessibility: the named region stays mounted through the save. The counter is
polite; a separate atomic polite status announces applying and success once.
Pending buttons remain exposed with their original names and native unavailable
semantics; Apply changes has aria-busy. Success removes the controls and keeps
its visual checkmark decorative. Do not autofocus feedback. Keyboard focus
retains the shared inset-border policy, and pointer/touch adds no ring. Other
themes retain their native shared Button behavior.

The **Components / Table / Table Edit Review Bar** page has Default, Changes
Applying and Changes Applied Successfully states, with full, 560px and 320px
contexts in either color mode. Apply demonstrates an independently authored
1.2-second sample save followed by the real component's four-second success
presentation. It makes no business request. The applying preset stays pending
for inspection; Replay interaction returns to the editable sample.

Native EditableCollection list pages bind the component through the existing
`table.operationToolbar.editReview` configuration: `apply` and `revert` identify
the original operations; `countField` reads the producer's pending-cell count.
Optional `phaseField` reads its existing windowForm save phase. A missing phase
remains idle, so existing consumers keep their pending-edit behavior. The
renderer does not wrap, await or replace those handlers and does not infer success.
Keep phase pending through the complete write batch, set succeeded only in its
authoritative completion callback, and return to idle on a new edit or Revert.
Failures and unknown outcomes retain native messages, guards and remaining drafts.
A review-only operationToolbar preserves the table's existing toolbar and exporter.
Other themes keep their previous native operation bar; their future adoption is
separate from the DS2 page migration.

```yaml
# Within the existing list-page table override; names reference producer state.
operationToolbar:
  editReview:
    apply: save
    revert: reset
    countField: pendingCellCount
    phaseField: savePhase
```

Toolbar action menus can declare another `menuItems` list on an item.
Selecting a leaf runs its existing `onClick` handler with the authored
`args`. A parent can require a selection or use the standard visibility and
disabled conditions. The same menu works across web themes.

Add `menuItemsFrom` to a toolbar or submenu item to combine its authored
children with an already-loaded window form array. The menu observes the
array and performs no datasource fetch. Set `field` to its dot-separated
window form path and declare the executions in `on`. Each row supplies a
unique string `id` and nonblank string `label`, with optional `value`,
`icon`, `tooltip`, integer `priority` and Boolean `disabled`. Executions
receive the ID and value after any authored arguments. A missing value uses
the ID. Authored entries win on duplicate IDs. Within an opted-in branch,
the merged items sort by ascending priority (zero by default) and then by
case-insensitive label with natural numeric ordering. Static entries in that
branch use `menuPriority`.

```yaml
toolbar:
  items:
    - id: actions
      label: Actions
      type: menu
      menuItems:
        - id: editFields
          label: Edit fields
          requiresSelection: true
          menuItems:
            - id: editColor
              label: Color
              on:
                - {event: onClick, handler: Records.openFieldEditor, args: [color]}
```

On an editable list page, put the same item definitions under
`operationToolbar.menu.menuItems` to place them in the Actions menu alongside
the existing collection operations and exporter. Shared table Actions menus
sort their top-level options together by label, using case-insensitive natural
ordering. This applies to both authored toolbars and editable collections in
every theme. Data-bound options retain explicit producer priority and sort
by label within each priority. Submenus retain their declared order.
An optional `onOpen` event on
a nested menu item runs when its submenu opens by pointer or keyboard.

Use `menu.operations` to list the IDs of existing collection mutations as
well as handler and dialog operations. An operation with a handler or dialog
continues to use that path. Unlisted mutations keep their existing inline
controls. The menu item retains the operation's selection and visibility rules,
the mutation's validation, and its disabled explanation. The native mutation
stays mounted with the collection so confirmation, status, recovery and refresh
continue after the Actions menu closes.

An editable collection can disable the entire Actions trigger with the existing
`menu.disabledWhen` condition, including when the menu contains Export. For a
selection-only menu, set `disabledWhen: {source: selection, field: selection,
empty: true}` on `operationToolbar.menu`. Without a menu rule, Export and
operations that need no rows remain available. Each item still enforces its
own visibility, selection and permission rules.

```yaml
operationToolbar:
  menu:
    label: Actions
    operations: [archive]
    menuItems:
      - id: editFields
        label: Edit fields
        requiresSelection: true
        on: [{event: onOpen, handler: Records.prepareFieldChoices}]
        menuItems:
          - id: editColor
            label: Color
            on: [{event: onClick, handler: Records.openFieldEditor, args: [color]}]
```
