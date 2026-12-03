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
