# Report filter choice presence

`ReportFilterBar` choice controls may declare `emptySelection: 'none'` when the
host and producer distinguish a supplied empty array from an omitted filter:

```jsx
<ReportFilterBar
  controls={[{id: 'items', label: 'Available items', kind: 'choice',
    dataSourceId: 'itemChoices', emptySelection: 'none'}]}
  values={{items: []}}
  onChange={onChange}
  loadChoices={loadChoices}
/>
```

An explicitly present `[]` displays `(None)`, preserving the existing opted-in
summary for both optional and required controls. For optional controls, omitted,
undefined and null values display `(All)`; required controls retain the existing
`Choose available items` prompt for those values. A nonempty selection retains
its selected count. Controls without the policy keep their existing appearance.
Loading and error states keep their existing text and retry behavior. The summary
always retains the full control label as its accessible name, and opening or
reopening the picker does not edit its controlled value.

The host owns preserving presence on Apply and omitting dependent selections on
context reset. The producer owns empty-set filtering and validation. This display
policy does not supply defaults, change choice domains, relax required choices,
or grant execution authority.


## Drawer presentation

Use placement="drawer" to present the same controlled filters in the native
360px right drawer. Its single Filters ghost icon belongs at the right end of
the report toolbar. ReportResourceRuntime's filters composition and
ReportOutputActions' toolbarEnd slot allow the host to supply this existing form
without moving report execution or export ownership. The header and footer stay
fixed while the fields scroll. Reset invokes onReset without applying data;
Apply submits through onApply only when enabled, then closes. Close and Escape
preserve the controlled values and return focus to the trigger. No separate
filter state, producer request or validation schema is introduced by the host.
The same presentation works across themes; current variables supply appearance.


The optional `isOpen` and `onOpenChange` props expose the native drawer's
controlled state. Omit `isOpen` to keep the established internal open state.
Hosted filtered reports supply one state so the toolbar icon and the shared
Empty State's Filters action open the same drawer. Opening never applies or
executes filters. The icon uses Lucide `funnel`, matching the List Page.
Native Drawer retains Escape, focus containment and opener restoration; if
Apply removes the initial empty-state opener, `onClosed` restores focus from
the departing overlay/focus sentinels to the stable Filters icon. Focus moved
to another surviving control is preserved.
