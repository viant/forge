# Forge Android

This folder contains two modules:

- `sdk`: the reusable Forge Android runtime + UI renderers (library module).
- `sample`: a simple demo app that depends on `sdk`.

## Build the SDK

```
./gradlew -p android :sdk:assemble
```

## Run the sample app

```
./gradlew -p android :sample:assembleDebug
```

## Notes

- The `sample` module is intended for demo/development and is ignored from git by `android/.gitignore`.
- The Go mock backend lives under `android/mock-backend`.

## Conditional form choices

A native single-choice form option can declare `disabledWhen` using the same
condition syntax as the field. The picker displays the disabled option, including
an existing selection, while rejecting attempts to select it. Use `visibleWhen`
or `hiddenWhen` to control whether a choice appears.

```yaml
type: select
dataField: selection
options:
  - {value: standard, label: Standard}
  - value: advanced
    label: Advanced
    disabledWhen: {source: collection, dataSourceRef: settings, field: '0.lockAdvanced', equals: true}
```

The ordinary form picker reads the named datasource from the window's existing
collection state. Configure fetches through the datasource binding. Specialized
lookup and link-decorated controls have their own selection paths.

## Selecting a table reader

A table container can use `dataSourceRefSelector` and `dataSourceRefs` to switch
between declared readers. In the [weather station fixture](../testdata/table-source-binding/window.json),
the nested window form field `display.interval` selects `measurements` for
`observed` and `outlook` for `predicted`.

`dataSourceRefSource` defaults to `windowForm`. The `form`, `filter` (or
`filters`) and `input` scopes read the fallback datasource's existing signals.
An absent or unmapped value uses the explicit table or nearest inherited
reference, then the view, content or title-binding reference. A mapped
reference missing from the current metadata leaves the table unbound.
Only a static table may use the window's sole datasource implicitly.

Changing readers replaces the table's row, selection, error and toolbar
subscriptions. The container owns the initial fetch. A window-form select
stores its value before dispatching `onChange` with `event.target.value`.
Manual refresh and retry use the selected reader.

Legacy window lifecycle handlers, header actions and branches without tables
retain the first child context when available. Table bindings never use
that sibling lookup. Existing chart and item selectors keep their own rules.

## UUIDs in authored hooks

The JavaScript host preserves the engine's native `crypto.randomUUID()` when available.
The aliases `window.crypto.randomUUID()` and `globalThis.crypto.randomUUID()` work
across dependent reads as well. AndroidX has no synchronous host callback, so
an engine without that API receives 64 independent UUIDs from
`java.util.UUID.randomUUID()` per invocation. This includes all rows in a display
batch and any resumed steps. A 65th request throws. Unused UUIDs are discarded
on completion, error, or cancellation. The native generator has no such limit.

## Copying text from a native button

An enabled form button, plain-list button or plain dialog footer can call
`await navigator.clipboard.writeText(text)` from its first directly activated
`onClick` handler. The same action may await declared `fetchRecords` work before
copying. Keep the write in the returned promise chain. See the shared
[user-action fixture](../testdata/table-source-binding/user-actions.json).

Each click allows one write. Preview surfaces, programmatic dispatch, ordinary
menu actions, lifecycle callbacks, timers and detached work receive no grant.
Changing the actor, owner, draft or dialog, losing foreground focus, or cancelling
the operation prevents a pending write. Hooks have no clipboard read capability.
The SDK tests use a fake receiver only.
