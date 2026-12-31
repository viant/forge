# Forge UI primitives

## Goal

Provide a domain-neutral, metadata-driven interaction vocabulary that replaces repeated host JavaScript while preserving authoritative datasource, authorization, validation, and transaction boundaries. Forge interprets presentation and interaction metadata; consuming applications supply data, capabilities, and optional domain-specific payload adapters. Business transactions never move into Forge.

The catalog contains twenty-two primitives: twelve workflow primitives and ten presentation/coordination primitives. The same contracts are intended for web and future native interpreters; renderer implementation details remain platform-specific.

## Returning a result to a parent window

A JavaScript action can open a child and name an exported action on the parent.
The existing pending window owns this callback. Pass the originating context
and keep the parent open. The launch returns a boolean immediately.

```js
function edit({context}) {
    return context.handlers.window.openTarget({context, target: {
        kind: 'window', windowKey: 'chapter', windowTitle: 'Chapter',
        inTab: true, replaceHostedRegion: false,
        parameters: {OwnerId: 7},
        reviewedScope: [{parameter:'OwnerId', source:'windowForm', field:'OwnerId'}],
        onResult: 'Library.returned'
    }})
}
```

Each accepted launch gets a distinct child. In the child, call
`context.handlers.window.commit({payload})` to return an object or
`context.handlers.window.closeWindow({})` to cancel. The caller receives
`{context, result}` at most once. A commit gives `{status:'committed', payload}`.
Cancellation gives `{status:'canceled', canceled:true, reason:'window_closed'}`.
A failed initial load uses `reason:'load_failed'`. Check application-specific
receipt fields before reporting success or requesting a refresh.

A named result cannot be combined with `awaitResult: true` or outbound mappings.
The original parent, its authorization and launching selection must remain
current. Optional `reviewedScope` uses the same parameter comparisons as a
reviewed command. An observed change invalidates the pending return even when
the field later returns to its old value. A disposed parent receives nothing.
The child cannot name a different receiver. A return grants no clipboard or
other user interaction capability. Existing launches without `onResult` keep
their current behavior.

## Shared command execution

Mutation behavior has three distinct concepts:

1. `MutationCommand` is the reusable metadata definition embedded by any mutating primitive.
2. `CommandExecutor` is the single runtime state machine that executes that definition.
3. `mutationCommand` is the optional standalone visual trigger. Other primitives embed the same definition and executor without needing a standalone button.

Every mutating primitive MUST dispatch through `CommandExecutor`. A primitive may own trigger-specific preconditions, input preparation, selection semantics, and presentation, but MUST NOT reimplement command validation, confirmation, active-invocation suppression, timeout classification, writer invocation, result handling, reconciliation, or dependent refresh.

Normative lifecycle:

```text
primitive precondition
  -> acquire command-instance guard
  -> resolve parameters
  -> command validation
  -> confirmation
  -> run eligible preparation writers in order when before is declared
  -> invoke the terminal writer once
     |-> failed: publish failed; no synchronization
     |-> indeterminate: keep guarded; optional authoritative recovery; no result reconciliation
     `-> succeeded: attempt reconciliation and every configured refresh; publish writer/sync status
```

### Independent writes under one confirmation

A mutation command with a `group` and a `commandId` owns the confirmation, terminal state and reader refresh. Each member declares its own command ID, writer and acknowledgement contract. The group has no terminal writer of its own.

```yaml
mutationCommand:
  commandId: applyReviewedChanges
  confirm: Apply the reviewed changes?
  prepare: Editor.prepareReviewedChanges
  group:
    - command:
        commandId: items
        label: Items
        dataSourceRef: update_items
        receiptIdentity: {field: id, submittedValues: change.ids}
    - command:
        commandId: folders
        label: Folders
        dataSourceRef: update_folders
        receiptIdentity: {field: id, submittedValues: change.ids}
  refresh:
    - {dataSourceRef: inventory, bypassCache: true}
```

The optional root preparation runs once after confirmation. For the example, it can return `{items: {change: {ids: [7]}}, folders: {change: {ids: [7]}}}`. A missing member key skips that writer. Without a root preparation, member parameters and optional eligibility conditions use the ordinary command bindings. An enabled member with invalid input or an unavailable writer prevents the group from starting. With `submittedValues`, each submitted identity must be a distinct valid scalar and the returned objects must contain exactly those identities in the declared field.

Eligible members use independent invocation receipts and distinct transports. They may finish in either order. Outcomes are available by command ID in `members`. A confirmed member and a definitively failed member produce `partial_failure`. Any unknown write makes the group `indeterminate`. In both cases the group stays guarded against replay until the caller verifies the authoritative state and explicitly resolves the guard. A wholly rejected group permits correction and retry. Any confirmed write triggers the declared refreshes once while the original scope is current. Successful writes remain acknowledged when a refresh fails.

Primitive predicates control UX. Command validation protects client dispatch. The writer remains authoritative for authorization, concurrency, business validation, persistence, and transaction commit.

The command reports the writer outcome and UI synchronization separately. With ordinary reconciliation, a confirmed writer and a failed UI refresh return `writerStatus: succeeded` and `syncStatus: partial_failure`. Each configured refresh is attempted while its scope is current. Opting into verified readback adds a verification step before success effects. A failure there produces `syncStatus: verification_failed` and a read-only retry. A timeout during the writer itself leaves its outcome indeterminate. The command stays guarded until the caller performs authoritative recovery.

The runtime creates an invocation ID for correlation, carries it through the datasource request envelope/header, and exposes `invocationParameter` only for writers whose declared input contract accepts it. Correlation alone is not writer idempotency; future replay protection requires explicit writer support.

Two guards protect different concerns. A command-instance guard suppresses the same trigger while it is validating, confirming, pending, or indeterminate; it is scoped by concrete runtime context plus `commandId` (falling back to datasource ID). A datasource-transport guard prevents different commands from concurrently overwriting the same datasource input signal or sharing one control transition. Independent commands may run concurrently only when they use distinct target datasource instances, or when a future atomic request API provides isolated request snapshots. Neither guard performs semantic request-body deduplication. Validation failure and confirmation cancellation release the command guard without acquiring transport, invoking, reconciling, refreshing, or reporting writer failure. Indeterminate outcomes retain both relevant guards until explicit authoritative recovery.

Every mutation exposed by `editableCollection`, `assignmentPicker`, `statusWorkflow`, `treeEditor`, `wizard`, `uploadCollection`, `scheduleEditor`, `draftForm`, or mutation-capable actions in `resourceHeader` and `notificationRules` composes this executor. Specialized preparation such as file-byte encoding or timezone normalization occurs before the one writer call. Primitive shorthand such as a status transition's `confirm` is normalized into the embedded `MutationCommand`; the primitive never runs a second confirmation path.

An optional `prepare: Host.prepareParameters` handler supports asynchronous
staging before that writer call. After validation and confirmation, the executor
passes `{context, parameters, extras, signal}` to the handler and awaits a full
parameter map. `parameters` and `extras` are snapshots captured before confirmation;
changing the live draft during preparation does not silently change the submitted
request. The handler can stage attachments and replace their local file values
with returned references. It must return the complete final parameter map and
must not persist the resource itself. No business-specific upload contract is
built into Forge.

The command remains guarded in phase `preparing`. A preparation error, invalid
return value, or timeout does not invoke the writer and releases the guard for
retry. Preparation uses `timeoutMs` (default 30 seconds, minimum 1 second); its
AbortSignal is cancelled on timeout. Handlers should pass that signal to their
transport and avoid applying late results to live form state. Authorization is
checked again before writer invocation. A preparation timeout differs from a
writer timeout: the former has `writerStatus: not_invoked`; the latter retains
the existing indeterminate-outcome guard. Confirmation cancellation performs no
preparation or write.

Forge workflow primitives keep interaction mechanics in the runtime and business rules in datasource contracts. Metadata selects datasources, fields, permissions, transitions, reconciliation, and layout; it does not implement transactions. Mutation datasources should normally set `replayPendingFetchOnRestore: false`.

### Verify persisted fields after a write

### Keep a dialog write in its reviewed scope

A dialog footer can declare `reviewedScope` on its root mutation command. Each match names an original launch argument and a live value. For example, a dialog opened with `ownerId: 7` can require both the active owner and the loaded parent record to retain that ID.

```yaml
mutationCommand:
  commandId: updateRecord
  dataSourceRef: recordPatch
  reviewedScope:
    - {parameter: ownerId, source: windowForm, field: activeOwnerId}
    - {parameter: ownerId, source: collection, dataSourceRef: parentRecord, field: '0.id'}
```

Forge captures the verified subject, issuer and tenant and the declared argument values at opening. `parameter` and `field` are dot-separated selectors. `windowForm` reads the opening window’s live state. `collection`, `metrics` and `selection` read a named, already-loaded datasource and require `dataSourceRef`. A missing value, null or blank string fails the check. Comparisons preserve JSON types, array order and object contents. Use the source’s canonical value for set-like or producer-specific comparisons.

With `prepareSelection`, declare `reviewParameters: [ownerId, ids]` to retain named preparation inputs as private launch evidence. Use the same owner argument in the footer’s `reviewedScope`. Including the selected operation’s `idsParameter` also captures the originating datasource’s ordered record identities. Changing those identities invalidates the reviewed write, including a selection change between opening the dialog and clicking Save. This reuses the prepared selection and its existing reader invocation.

The command rechecks its original presentation, actor and values after preparation or confirmation and at transport admission. Preparation steps, group members and cleanup inherit the root check. A stale queued write sends no request. A write already admitted to the transport keeps its own outcome and invocation identity. A confirmed write cannot be replayed by switching the old presentation back. Reopen to review a new scope. Commands that verify persisted values retain their read-only verification path while the original scope is current.

A host-provided Web datasource transport must advertise `supportsReviewedDispatch: true` to run reviewed writes. It receives a runtime-only `admitWriter` callback alongside `operation` and `options`. Invoke it immediately before each writer fetch, after asynchronous credential or session preparation and again before an eligible retry. Keep it out of serialized requests. An adapter without this capability rejects a reviewed write before dispatch.

Bind the writer’s destination to the reviewed resource and keep ordinary authorization and readiness predicates on the command. The check uses local state and adds no producer reads. Restored presentations without runtime-owned proof require a fresh open.

A root command can opt into verified readback by adding `verify` to its refetch reconciliation. The writer and reader each keep their own authorization and data contracts. This example submits record changes and verifies the persisted caption for each row that included it.

```yaml
mutationCommand:
  commandId: saveRecords
  dataSourceRef: updateRecords
  receiptIdentity: {field: id, submittedRows: changes}
  reconcile:
    mode: refetch
    dataSourceRef: readRecords
    resultPath: '0.data'
    verify:
      idsParameter: ids
      scope:
        - field: ownerId
          parameter: {name: owner, in: windowForm, location: selectedOwner}
          passToReader: true
      fields: {caption: displayCaption}
```

Here the writer datasource returns one envelope row containing `data`. The explicit `resultPath` selects its receipt rows for identity checks. A writer that already returns individual rows can omit this path. The command uses the acknowledged IDs in one cache-bypassed read and indexes the returned records by identity. It checks the exact ID set and the bound scope of every row, then compares each submitted field named in `fields`. An explicitly submitted null requires a present null in the returned row. An omitted submitted field requires no comparison.

For creation, declare `receiptIdentity: {field: id, generated: true}`. To compare fields on the new row, also set `verify.submittedRows` to the selector for the submitted single-row array. Leave `passToReader` unset when the reader accepts only IDs. The returned scope value is still checked against the bound value.

If the write is acknowledged and verification fails, the command retains `writerStatus: succeeded` and exposes the read or comparison error with `syncStatus: verification_failed`. **Retry verification** reads the same IDs again in the original scope. A successful verification makes `readbackRows` available to the original caller and runs the declared success effects. The paged UI collection keeps its current rows. Declare a separate refresh if another view needs reloading. Native datasource fetch routes accept ID arrays in their POST body. A direct HTTP reader needs a supported encoding for the entire ID array.

### Dialog footer commands

A footer action can declare `mutationCommand` directly. The action supplies its presentation and the command owns confirmation, payload preparation, the writer and the outcome. Use the action's `id` as the default command ID. A legacy footer that declares only an `onClick` handler continues through the normal action dispatcher.

On iOS and Android, footer commands use the same executor as other native mutation triggers. The executor checks current eligibility before dispatch, including after a confirmation. A window-scoped `serializationGroup` can guard related commands using different writers. An indeterminate outcome retains the guard until the caller reconciles it.

Native preparation handlers and resource-model hooks can read the active draft, selected rows, window state and admitted authorization. Use a synchronous, side-effect-free `prepare` handler that returns the writer parameter object. A missing handler, a promise, an attempted mutation inside preparation, or an invalid result fails before the writer is invoked. Declare post-write work in `resultState`, `reconcile` or `refresh`. Use the dialog’s `onOpen` event for state that must reset on each genuine open.

### Read an object before opening a dialog

Use `window.openPreparedDialog` on a button or toolbar item when a separate
object reader must succeed before the dialog can open. Keep the reader, loaded
owner and dialog draft on distinct datasources. In this synthetic example the
window form holds `recordId` and the current reader has exactly one loaded row.

```yaml
id: editSettings
type: button
label: Edit settings
disabledWhen: {source: windowForm, field: openingSettings, equals: true}
on:
  - event: onClick
    handler: window.openPreparedDialog
    args: [settingsEditor]
    prepareRead:
      owner: {dataSourceRef: current, identityField: id, parameter: recordId}
      dataSourceRef: choices
      prepare: Editor.prepareSettings
      pendingField: openingSettings
      errorField: settingsError
```

Register a synchronous hook in the window's action module. It receives a
detached owner row and the same read-only context as selection preparation.

```js
function prepareSettings({owner}) {
    if (!owner.editable) return null;
    return {
        inputs: {record: owner.id, category: owner.category},
        parameters: {recordId: owner.id, caption: owner.name}
    };
}
```

Return `null` or `false` to suppress the launch. The owner identity must
match both the window value and the returned dialog parameter. A scalar or
single-element array may carry the bound identity. The reader returns one
object or a one-row collection. Empty lists inside that object are valid.
The reader authorizes its request and the eventual writer authorizes the save.

A second click cannot replace an in-flight or open dialog. After reading, Forge
rechecks the actor, owner, scope and hook output. It installs the object in
the ordinary reader before opening the dialog with the returned parameters.
Use `onOpen` for draft initialization. Cancellation, a changed owner or a
failed read leaves the draft closed. Bind the optional pending and error
fields to controls in the opening window. Reopening performs a fresh read.

Enable this action only on targets whose compiler and runtime support it.
Older clients cannot replace it with an ordinary open. Use `prepareSelection`
for selected records requiring per-row identity checks.

### Selection-only lookup

For a single-row chooser, a lookup with `scope: noop` and an authored `onLookup` action can display a selected value while keeping its browse button available. Declare the ID and display-field outputs on the lookup. The native clients apply those outputs to the live form and run the authored action once when the user commits a selection. Cancellation, a replaced parent dialog, or a changed principal discards the pending selection. Keep the producer's authorization decision with its existing reader or writer.

#### Receive multiple rows from a dialog

Use `lookup.multiple: true` on a selection-only dialog lookup to stage several
records without a write. The synthetic example uses a local picker named
`contactPicker` with a multi-select table. Its parent is a different datasource.

```yaml
id: chooseContacts
type: lookup
label: Contacts
scope: noop
lookup:
  dialogId: contactPicker
  multiple: true
on:
  - {event: onLookup, handler: Editor.acceptContacts}
```

The control stays read-only for typing. Use the browse button to open the
picker, check rows and choose Select. A synchronous handler can stage the
selected IDs in the caller's existing draft.

```js
function acceptContacts({context, records}) {
    const draft = context.signals.form;
    draft.value = {...draft.peek(), contactIds: records.map(row => row.id)};
}
```

The callback receives `records` in selection order even when there is just one
row. The dialog can return an array or a `selection` array. A focused
`selected` row does not override the array. This mode applies no scalar
outputs, implicit display change or writer. A canceled, empty, invalid or
superseded selection does not invoke the handler. A parent replacement or
authorization change while the picker is open invalidates the old result.
The application still checks the selected records against its current
eligible rows and submits changes through its own command.

Omit `multiple` for existing single-row callbacks. An explicit multi-row
dialog takes precedence over a searchable dropdown presentation. External
picker resources keep their existing behavior. Use a publisher and
all clients that support the new field before enabling a consuming workflow.
[Mounted example and read count](../src/packs/blueprint/MultiLookup.render.test.jsx)

### Handling a failed reviewed write

A single reviewed dialog footer can name a synchronous `failureHandler`.
Use this when the application needs different feedback or refresh behavior
for a rejected request and an unconfirmed write. The existing command owns
the writer, lease, acknowledgement and any refreshes.

```yaml
mutationCommand:
  commandId: saveBook
  dataSourceRef: save
  reviewedScope: [{parameter: OwnerId, source: windowForm, field: OwnerId}]
  receiptWhen: {source: collection, field: '0.ok', equals: true}
  failureHandler: Library.failed
  errorState: {saving: false}
  indeterminateState: {saving: false, needsVerification: true}
  refresh: [{dataSourceRef: books, bypassCache: true}]
```

The callback receives detached `context` and `form` values and a `result`
with `commandId`, `invocationId`, `status` (`failed` or `indeterminate`),
`httpStatus` and `code`. The last two are nullable. Raw transport errors and
producer response bodies stay outside that evidence. Return null to keep
the static behavior. A returned object can include a `state` patch of
top-level window form values, and boolean `refresh` and `close` flags.

```js
function failed({result}) {
    if (result.httpStatus === 422) {
        return {state:{message:'Check the entered values.'}}
    }
    return {
        state:{message:'Check the current record before trying again.'},
        refresh:true,
        close:result.httpStatus === 409
    }
}
```

The patch overlays the declared failure state. A requested refresh uses
only the command's distinct, immediate reader references. A requested close
applies only to the original dialog after the refresh. The callback cannot
release an unknown-outcome guard. A successful read does not confirm a
write. Secondary failures remain separate from the original cause.

An explicit receipt check and a reviewed scope are required. Grouped writes,
preparation steps, recovery, verified readback and deferred refreshes cannot
use this option. Success, cancellation, a failure before writer admission,
or a superseded presentation do not invoke the callback.

## Resource models and typed marshalling

Resource models are a shared data contract used by primitives; they are not an additional visual primitive and they do not replace ordinary form/datasource binding. Existing windows remain unchanged unless they explicitly declare `resourceModelRef` on a reader or `payload.modelRef` on a `MutationCommand`.

A schema defines the canonical client resource. A resource model maps that canonical shape to asymmetric reader and writer contracts:

```yaml
schemas:
  record:
    type: object
    identity: [id]
    required: [id, name]
    additionalProperties: false
    properties:
      id: {type: integer}
      name: {type: string, minLength: 1, maxLength: 255}
      cap: {type: integer, nullable: true, minimum: 1}
      rows: {type: array, items: {$ref: recordRow}}
  recordRow:
    type: object
    identity: [id]
    properties:
      id: {type: integer}
      amount: {type: number}

resourceModels:
  record:
    schemaRef: record
    read: {dataSourceRef: record_read}
    write: {dataSourceRef: record_patch, inputPath: Records, mode: overlayBaseline, collection: true}
    fields:
      id: {read: id, write: Id, codec: integer}
      name: {read: displayName, write: Name, codec: string}
      cap: {read: dailyCap, write: DailyCap, codec: integer, empty: null}
      rows: {read: rows, write: Rows, collection: {modelRef: recordRow, identity: [id], preserveOrder: true}}
  recordRow:
    schemaRef: recordRow
    fields:
      id: {read: id, write: Id, codec: integer}
      amount: {read: amount, write: Amount, codec: number}
```

Activate read unmarshalling on a datasource:

```yaml
id: record_read
resourceModelRef: record
```

Activate write marshalling on any embedded command:

```yaml
mutationCommand:
  dataSourceRef: record_patch
  payload:
    modelRef: record
    source: {scope: form, dataSourceRef: record_read}
    baseline: {scope: collection, dataSourceRef: record_read, selector: '0'}
    mode: overlayBaseline
  refresh: [{dataSourceRef: record_read, bypassCache: true}]
```

### Explicit collection row removal

Set `collection.deleteMarker` to the canonical boolean field used to mark a
persisted row for removal. Use the nested resource model to map that field and
the declared identity fields to the writer contract.

```yaml
schemas:
  record:
    type: object
    identity: [id]
    properties:
      id: {type: integer}
      rows: {type: array, items: {$ref: row}}
  row:
    type: object
    identity: [id]
    properties:
      id: {type: integer}
      label: {type: string}
      removed: {type: boolean}
resourceModels:
  row:
    schemaRef: row
    fields:
      id: {write: id}
      label: {write: label}
      removed: {read: '-', write: toBeDeleted}
  record:
    schemaRef: record
    fields:
      rows:
        write: records
        collection: {modelRef: row, mode: merge, deleteMarker: removed}
```

For the Web `arrayFields` widget, set its `deleteMarker` property to the same
canonical field and `rowKey` to the persisted row identifier. Removing a
persisted row hides it and records the marker in the draft until Save.
Removing an unsaved row drops it from the draft. Existing form Revert restores
the persisted draft. On Save a marked row emits only its writable identity and
the marker. An omitted persisted row never implies deletion. The producer
continues to own validation and authorization for the removal.

### Group invariants on a resource schema

Use `invariants` for relationships between fields of a single canonical record. The resource-model validator evaluates them after normalization and before writing. A rule can identify the field to highlight with `path`. Rules run in declaration order. A failed assertion produces the supplied message at that path and rejects the write before transport.

```yaml
schemas:
  allocation:
    type: object
    properties:
      mode: {type: string}
      minimum: {type: number, nullable: true}
      maximum: {type: number, nullable: true}
    invariants:
      - when: {field: mode, equals: bounded}
        assert:
          all:
            - {field: minimum, exists: true}
            - {field: maximum, gteField: minimum}
        path: maximum
        message: Supply both limits with the maximum at or above the minimum.
```

`when` is optional. Conditions use `all`, `any`, and `not`, or a `field` selector and one of `equals`, `notEquals`, `in`, `empty`, `notEmpty`, or `exists`. Numeric bounds `gt`, `gte`, `lt`, and `lte` can be combined. For comparison to another field, use the corresponding `gtField`, `gteField`, `ltField`, or `lteField`. Use finite numbers or nonblank decimal numeric strings. The canonical record supplies both operands. Keep business-specific rules in the consumer schema.

The schema loader checks field paths and operators when loading the window. Dotted paths can traverse declared nested objects and explicit array indices. An invariant on an array item is evaluated separately for each object in that array. Use a referenced schema to share a rule across resource models. Missing and null both fail `exists: true`; zero and false satisfy it. Typed equality distinguishes false from zero and explicit null from a missing field. Empty strings, arrays and objects satisfy `empty: true`.

### Paired association IDs

Use `associationDelta` on a resource-model field when one writer accepts separate
add and delete ID lists. The writer declares both relative paths, including any
nesting. The canonical field is optional and omitted from the wire. Forge sends
each nonempty list in first-occurrence order. IDs must be strings or safe
integers, as declared by the array item schema.

```yaml
schemas:
  membership:
    type: object
    identity: [id]
    properties:
      id: {type: integer}
      members: {type: array, items: {type: integer}}
      completeMembership: {type: boolean, readOnly: true}
resourceModels:
  membership:
    schemaRef: membership
    write: {dataSourceRef: membership_patch, inputPath: records, collection: true}
    fields:
      id: {write: id}
      members:
        associationDelta:
          mode: diff
          added: associations.attachIds
          deleted: associations.detachIds
          baselineComplete: completeMembership
```

With `diff`, the draft field is the desired membership. The command must supply
a baseline of the same resource, with its entire persisted ID list and the
configured baseline selector set to boolean `true`. Set that marker only after
loading all usable membership IDs. A paged or filtered set cannot serve as a
complete baseline. An omitted draft field leaves membership untouched. A
present empty array removes all IDs from the complete baseline. Unchanged
membership, including reordered IDs and draft additions removed before Save,
emits neither list. In a nested collection Forge uses the model's declared
identity to match each draft row to its own baseline.

Use `explicit` when the editor tracks user intent without loading a full
baseline. Define the canonical field as an object containing two optional ID
arrays with the same item type.

```yaml
schemas:
  membershipEdit:
    type: object
    identity: [id]
    properties:
      id: {type: integer}
      edits:
        type: object
        writeOnly: true
        properties:
          added: {type: array, items: {type: integer}}
          deleted: {type: array, items: {type: integer}}
resourceModels:
  membershipEdit:
    schemaRef: membershipEdit
    write: {dataSourceRef: membership_patch, inputPath: records, collection: true}
    fields:
      id: {write: id}
      edits:
        associationDelta:
          mode: explicit
          added: associations.attachIds
          deleted: associations.detachIds
```

Explicit mode uses only the supplied draft lists. Omitted and empty lists emit
no changes. If a user reverses an uncommitted addition, remove it from
`added` without adding it to `deleted`. Duplicates on the same list collapse.
An ID on both lists rejects the payload. Both modes leave unrelated fields
under the existing write policy. The command and producer continue to own
dispatch, authorization and validation of the resulting operation.

When one writer object is composed from several declarative sources, use
`payload.fields`. Each map key is a canonical model path. This is mutually
exclusive with the single `source` form:

```yaml
payload:
  modelRef: campaignEventMutation
  fields:
    operation: {scope: constant, value: unassign}
    campaignId: {scope: windowForm, selector: CampaignId.0, codec: integer}
    universalEventIds:
      scope: extras
      selector: selectedRows
      where: {field: eventKind, equals: universalEvent}
      mapSelector: id
      codec: integer
    conversionPixelIds:
      scope: extras
      selector: selectedRows
      where: {field: eventKind, equals: conversionPixel}
      mapSelector: id
      codec: integer
```

Supported source scopes are `constant`, `extras`, `form`, `collection`,
`selection`, and `windowForm`. `where` is intentionally bounded to one
`equals`, `notEquals`, or `in` comparison. `mapSelector` projects every
retained row to a scalar or nested value, and `codec` applies to the scalar or
every projected array entry. Field assignments are composed atomically before
validation, confirmation, and writer invocation. Prepared payloads deep-merge
with declarative command parameters so sibling nested routing values are not
discarded; prepared values win on an exact path collision.

`write.inputPath: '$'` declares that the marshalled model is the complete
writer argument object. Use it for contracts whose canonical root contains
several sibling arguments (for example `Flights` plus `Source`); ordinary
input paths continue to wrap the model under that path.

Supported field codecs are `integer`, `number`, `boolean`, and `string`. String bindings may set `trim: true`. `empty` accepts `preserve`, `null`, or `omit`; unquoted YAML `empty: null` is intentionally decoded as the `null` policy. Nested objects use `modelRef`; nested arrays use `collection.modelRef` plus identity fields.

Nested collections declare `mode: replace|merge`. `replace` treats the draft array as authoritative while still overlaying partial rows on identity-matched baselines. `merge` also retains baseline rows omitted by the draft. With `preserveOrder: true`, draft rows lead in draft order and retained baseline rows follow; with `false`, baseline ordering is retained and new draft identities are appended. Missing and duplicate identities fail before writer invocation. Collections that may contain several unsaved rows with the same server identity (commonly `id: 0`) declare `clientKey`; each new row must carry a unique value for that declared schema field. The client key participates only in local reconciliation and is omitted from the wire when its field binding uses `write: '-'`.

Write modes are:

- `full`: marshal the supplied canonical resource.
- `overlayBaseline`: overlay the draft on the retained canonical baseline, then marshal the complete declared writer shape.
- `changed` (default): emit only declared fields whose canonical draft value differs from the baseline. Schema identity fields are emitted automatically; additional routing fields may set `alwaysWrite: true`.

`changed` describes client serialization only. Forge does not model or expose a backend's field-presence markers, dirty flags, ORM state, or Datly-specific implementation. The destination writer remains responsible for interpreting omitted versus supplied fields. Authors must explicitly select `full` or `overlayBaseline` when the writer uses replace/complete-object semantics.

Schema identity is immutable whenever a baseline exists. A draft or marshal
hook that changes an identity value fails before writer invocation. Routing
fields outside schema identity use `alwaysWrite: true`; authors must derive
that requirement from the authoritative writer contract rather than padding a
sparse payload with guessed values.

The registry validates schema references, declared identity/required fields, model fields, nested model references, datasource references, and command model references before the effective window reaches a renderer. Runtime validation covers required values, nullability, scalar types, enums, bounds, lengths, array sizes, and additional-property policy.

Optional hooks exist only at whole-model boundaries:

```yaml
hooks:
  beforeUnmarshal: Models.beforeRead
  afterUnmarshal: Models.afterRead
  beforeMarshal: Models.beforeWrite
  afterMarshal: Models.afterWrite
```

Hooks receive a deeply cloned, frozen value snapshot and must return synchronously. Returning `undefined` preserves the input. Hooks cannot own transport, authorization, confirmation, reconciliation, refresh, or multi-call transactions. Forge deliberately provides no field-level executable callbacks or arbitrary expression language. If a hook needs to invoke a service or enforce authoritative business rules, that behavior belongs in the writer backend.

The intended round trip is:

```text
reader response -> optional read hooks -> canonical model -> form draft
form draft + canonical baseline -> validation -> optional write hooks
  -> typed writer payload -> CommandExecutor -> authoritative readback
```

Simple symmetric forms should continue using existing bindings and `parameters`. Resource models are for reusable canonical models, asymmetric contracts, nested resources, and whole-resource writers.

## Collection and mutation

```yaml
id: records
dataSourceRef: records
editableCollection:
  identityFields: [id]
  selection: {mode: multi, min: 1, max: 20}
  operations:
    - {id: edit, label: Edit, handler: Host.openEdit, requiresSelection: true, selection: {min: 1, max: 1, every: {source: row, field: editable, equals: true}}}
    - id: remove
      label: Remove
      intent: danger
      requiresSelection: true
      mutation:
        dataSourceRef: records_patch
        confirm: Remove the selected records?
        reconcile: {mode: remove, dataSourceRef: records, identityField: id}
        refresh: [{dataSourceRef: record_summary, bypassCache: true}]
table: {columns: [{id: id, name: ID}, {id: name, name: Name}]}
```

`mutationCommand` can also be placed directly on a container. It provides a standalone trigger and lifecycle presentation while delegating validation, confirmation, writer invocation, reconciliation, and refresh to `CommandExecutor`. `assignmentPicker` declares available/assigned datasources plus assign/unassign command definitions. `statusWorkflow` declares allowed `from` states, destination state, predicates, and command shorthand that is normalized into the shared command definition.

For a two-state status control, `statusWorkflow.appearance: switch` reuses the
same mutation executor, confirmation, validation, duplicate-submit guard, and
authoritative refresh as the default transition buttons. Set `activeState` to
the reader's active value and optionally map reader values with `stateLabels`.
The switch is disabled when no single legal next transition exists, including
unknown or terminal states. Use the **same `commandId` in both directions** so
a readback changing the current state cannot release the pending guard early.
`to` is passed through command extras and can use a different writer encoding
from the reader's state value.

```yaml
statusWorkflow:
  appearance: switch
  label: User Status
  stateField: status
  activeState: ENABLED
  stateLabels: {ENABLED: Active, DISABLED: Inactive}
  transitions:
    - id: deactivate
      from: [ENABLED]
      to: 0
      command:
        commandId: user-status
        dataSourceRef: status_patch
        refresh: [{dataSourceRef: record, bypassCache: true}]
    - id: activate
      from: [DISABLED]
      to: 1
      command:
        commandId: user-status
        dataSourceRef: status_patch
        refresh: [{dataSourceRef: record, bypassCache: true}]
```

Each editable operation may override the collection-level `selection` contract. This allows one list to combine exactly-one Edit with independently bounded bulk operations. `selection.every`, `selection.any`, and `selection.none` apply the normal predicate operators to each selected row and fail closed before dispatch.

For a server-paginated multi-select datasource, opt in to `selectionRetention: pages`
when a bulk operation may span pages. Only changing `page` retains selected rows
from earlier pages. While the next page loads, users can still check or
uncheck earlier rows. When the page arrives, Forge keeps those choices by
row key and refreshes the selected row values from the updated collection.
Changing the filter, sort, page size, or parent parameters
clears them. A successful mutation should use `clearSelection: true` on its
list refresh so stale off-page rows cannot be reused after the write. The
default datasource behavior still reconciles selection to the current page.

To have the header checkbox select all server matches, bind the selection
column to the same window action as the toolbar. Use a datasource with a
stable row key, a reliable total count and page selection retention.

```yaml
columns:
  - id: selected
    type: checkbox
    multiSelect: true
    selectionDisabledWhen: {source: windowForm, field: selecting, equals: true}
    on:
      - {event: onSelectAll, handler: Records.selectMatches}
```

Checking the header calls the action once. The action owns the current
authorized query, pending flag, validation of the complete result, stale
response handling and errors. It should publish the selection only on
success. The header checks the result count and visible row keys. Unchecking
clears selection locally. A client-side search stays within its filtered
rows. Without this binding the header keeps its loaded-row behavior.

For a hidden complete-replacement baseline, use bounded page aggregation:

```yaml
paging: {enabled: true, size: 25, aggregate: true, maxPages: 100, parameters: {page: Page, size: Limit}}
# Use explicit offsets when the producer does not implement page numbers:
# paging: {enabled: true, mode: offset, size: 25, aggregate: true, maxPages: 100, parameters: {page: Offset, size: Limit}}
```

Forge requests producer pages sequentially, rejects duplicate identities and
an exhausted page bound, and publishes the collection only after a short or
empty final page proves completion. A later-page failure never exposes a
partial replacement baseline. Keep visible lists on ordinary server paging;
this opt-in is for commands that require the complete relation set.
Only enable it after proving the producer's Page/Limit continuation and total
against representative multi-page data. A producer that falsely reports a
short or empty page can make any client aggregator believe a partial baseline
is complete; the consumer must not use that producer for replacement writes.

### Workflow primitive reference

| Primitive | Required | Important optional fields | Runtime responsibility |
|---|---|---|---|
| `editableCollection` | table plus `operations` or shared `mutation` | `dataSourceRef`, `identityFields`, collection `selection`, operation `selection`, `handler`, `dialogId`, `visibleWhen`, `disabledWhen` | selection bounds, action state, dialog/handler dispatch, mutation reconciliation; composes with responsive grid |
| `assignmentPicker` | `availableDataSourceRef`, `assignedDataSourceRef` | `identityFields`, `labelField`, `allowMultiple`, `assign`, `unassign` | identity-safe dual-list selection, duplicate suppression, assign/unassign lifecycle |
| `mutationCommand` | `dataSourceRef` | `commandId`, `label`, `intent`, `confirm`, `parameters`, typed `payload`, `validateWhen`, `invalidMessage`, `timeoutMs`, `invocationParameter`, lifecycle states, `reconcile`, `refresh` | standalone trigger and writer/sync presentation; optional resource-model payload preparation; composes `MutationCommand` with `CommandExecutor` |
| `statusWorkflow` | `stateField`, `transitions` | transition `from`, `to`, `availableWhen`, `confirm`, `command` | expose legal transitions only; writer still revalidates state |
| `treeEditor` | `dataSourceRef` | child/identity/label fields, include/exclude fields, `searchable`, `searchFields`, `collapsible`, `defaultExpandedDepth`, `initialExpandedField`, `cascade`, `selectionPolicy`, `lazyChildren`, `mutation` | hydrate/reset selections, search/expand hierarchy, descendant cascade, on-demand branch reads, include/exclude accessibility |
| `wizard` | `steps` | `stateKey`, step `containerId`, `visibleWhen`, `validWhen`, `submit` | reactive step validity, step-ID persistence, focus/announcement, submit lifecycle |
| `uploadCollection` | `upload` | `accept`, `multiple`, limits, `transport: mcpBlob`, blob/metadata fields | validate files, encode actual bytes plus filename/MIME, lock pending input, submit one writer |
| `derivedDataSource` | `sources`, `pipeline` | `version`, `maxRows`, projections, group measures, join type/cardinality | bounded declarative client composition; reject malformed/oversized plans and propagate source state |
| `permissionBoundary` | `capability` | `mode: resource|row|selection`, authorization datasource, identity field, denied message | fail closed without hiding selection producers; clear protected stale selection |
| `responsiveDataGrid` | `breakpoints` | `identityColumns`, visible/sticky columns, density, row layout, `readOnlyCards` | preserve table behavior; semantic cards only when the row is explicitly read-only, while declared cell actions retain their normal visibility/read-only/property/click handlers |
| `historyDiff` | before/after fields | ignored/redacted fields, field labels, array strategy, record label | canonical nested diff with sensitive-value masking |
| `scheduleEditor` | start/end fields | timezone field, overlap/minimum duration, add/remove, ambiguity policy, mutation | explicit instant/wall-time conversion, DST gap/fold handling, per-field draft errors, clean payload |

`reconcile` accepts `replace|merge|remove|refetch`, one or multiple identity fields, and `resultPath|rowsPath`. Unknown modes and missing identities fail closed. Multi-call business transactions are not a mutation-command feature: expose one transactional writer, then reconcile or refresh its authoritative result.

## Structured workflows

- `treeEditor`: hierarchical selection with optional descendant cascade and `includeExclude` mode.

Set `searchFields` to include additional string or numeric row values in the local search. Use selectors such as `detail.code`. Search still includes the rendered label, and matching IDs do not change the label or the selection identity.

For a tree that already has its children, set `initialExpandedField` to the selector for a boolean on each row. Rows marked `true` open initially, and other rows start collapsed. This setting takes precedence over `defaultExpandedDepth`. Lazy branches still load when expanded.

On the web, `treeEditor.selectionPolicy` can bind `includeWhen` and `excludeWhen` to predicates on each producer row. An omitted predicate disables that side. Choosing a parent retains that parent and any visible descendants that allow only the opposite side. The editor leaves selections outside the filtered projection intact.

The web tree editor shows one selection control per option in `includeExclude` mode. It cycles through the permitted Target, Exclude and Clear states. Set `role: targeting-value-tree` for a standalone targeting value list with breadcrumb navigation. Branch navigation uses the option label, while the selection control changes the draft. The tree editor owns row eligibility, lazy reads and apply behavior.

Opt in to inclusion-only leaf selection with `treeEditor.selectionPolicy.leafSelection`. Rows with an array in `childrenField` represent categories. A checkable category toggles its complete eligible descendant leaves and keeps its own identity out of the draft. An empty category is disabled. Give terminals no child array. Set `exclusiveGroupField` and `exclusiveBranchField` to sibling-conflict selectors on each leaf. Within one group, selected leaves lock competing branches until the active branch is cleared. Other groups remain independent. Search filters the displayed rows while the rules consider the full loaded tree. Supply a complete eligible projection before enabling category selection, and validate the bound leaf IDs at the writer boundary.

Set `shownActions: true` to enable Select All Shown and Clear All Shown. Select All Shown requires a search and prefers Include when a node permits both sides. Search ancestors that do not match the query remain available for navigation. Set `bindDraft: true` to publish selected and excluded IDs through the existing datasource draft fields without submitting a mutation.

For datasource-backed search, set `selectionPolicy.searchFilterField` to the filter selector used by the datasource quick filter, such as `Search`. The editor uses the returned tree as the search result and applies the authored row predicates to it. Shown actions are unavailable while the datasource read is pending or failed. Previously chosen IDs outside the result remain in the draft.

Set `allActions: true` for Target All, Exclude All in Include/Exclude mode, and Clear All. Target All and Exclude All apply the chosen side to the current tree results and clear the opposite side across the draft. A matching selectable parent represents its whole subtree. The editor reads children through the existing lazy binding when a parent is in the results but cannot be selected. A failed or superseded read leaves the draft intact. Clear All removes both sides, including choices outside the current search.

With `bindDraft: true`, set `draftRows: {field: choice.rows, projection: [name, detail.values]}` to also write one record per explicitly selected node with loaded data. Each record has a string `id` and a `values` object keyed by the declared selectors, with null for missing values. The editor uses loaded rows and retains the projections of selections hidden by a search. Removing a selection removes its projection. Initial IDs without a loaded row or a supplied projection have no record. Keep `draftRows.field` distinct from the included and excluded ID paths. The projection uses the existing draft lifecycle and makes no datasource requests.

Use `selectionPolicy.disabledIdsField` to bind an array of unavailable row IDs from the current form. The editor evaluates those IDs alongside the normal row rules for initial and lazy-loaded choices. Selection actions preserve the previous explicit membership of unavailable IDs. Changing the form updates the choices without refetching the tree.

Set `inheritSelection: true` on an include/exclude selection policy when a selected parent represents its entire subtree. The draft stores explicit IDs. A child inherits Include from its parent and can have an explicit Exclude exception. Clearing the exception restores Include. Excluded parents suppress ordinary child choices. One-way descendants display their permitted side implicitly. Set `storeOppositeChildren: true` with inherited selection to also store the IDs of loaded descendants that allow only the opposite side when a parent is checked. Clearing the parent removes those choices. This option uses the loaded hierarchy without fetching more rows. For a prefetched tree, set `openedBranchesOnly: true` to limit selection and shown actions to roots and children of branches opened in the current result. Initially expanded branches count as opened. Collapsing a branch retains its loaded choices, and a new result resets the traversal. Changing the parent's selection clears explicit descendant choices using the loaded hierarchy, including descendants hidden by local search. Clicking a mixed parent clears it before a subsequent click can choose a side.
Use `lazyChildren` when the datasource returns only roots and a branch should load its immediate children on first expansion. Declare a separate read datasource with `autoFetch: false` and a record-array selector. The reader receives the row's `identityField` value as `parentParameter`, keeping its original type. A boolean `hasChildrenField` marks rows with an expansion control. Scope inputs use the regular datasource parameter bindings. Mark scope bindings required when the reader needs them to perform a scoped read.

```yaml
treeEditor:
  dataSourceRef: roots
  identityField: key.id
  labelField: caption
  searchable: false
  selectionPolicy:
    bindDraft: true
    includeWhen: {source: row, field: selectable, equals: true}
  lazyChildren:
    dataSourceRef: branch
    hasChildrenField: expandable
    parentParameter: ParentID
    parameters:
      - {from: "roots:input", to: "branch:parameters", location: parameters.Scope, name: Scope, required: true}
```

Use distinct identities throughout the tree. Expansion and selection are separate controls. The row-predicate policy in the example treats both parents and children as explicit selections. Provide a complete eager tree for descendant cascade, inherited selection, or leaf-selection policies that operate on an entire subtree. Changing the local search clears branch data. Use a root datasource filter for server-backed search. Forge keeps children for the current tree scope while it is open, reuses a completed read on collapse and reopen, and discards branch state when the root query or scope changes. An unsuccessful read presents a branch-level retry.

- `wizard`: visible/valid step predicates, step container IDs, Back/Next state, and a final command.
- `uploadCollection`: accepted types, file/byte limits, single/multiple selection, MCP JSON blob encoding (base64 bytes plus filename/MIME metadata), blob field, metadata field, and upload command. Set `uploadOnSelect: true` to run the same upload command once for each accepted file selection after client validation and preparation. The picker preserves replacement confirmation, and the command still owns progress, errors, and confirmation. A failed attempt requires another selection or the command's existing recovery action. The default uses an explicit Upload button. Multipart is intentionally not claimed by this primitive; it requires a connector-level upload API with progress and cancellation.
- `scheduleEditor`: start/end/time-zone fields, overlap and minimum-duration validation, add/remove policy, and save command.

## Read composition and presentation

- `derivedDataSource`: typed `projections`, joins, filters, unions, sorting, and grouped `measures` (`count|sum|min|max|first|list`) over named source datasources. Declare non-critical enrichment inputs in `optionalSources`; a terminal optional error settles as an empty input plus one warning without replacing the primary datasource's loaded/error state.
- `permissionBoundary`: fail-closed resource/capability visibility with an explicit denied message.
- `responsiveDataGrid`: breakpoint-specific visible/sticky columns, density, and table/card row layout.
- `historyDiff`: before/after selectors, ignored fields, and semantic field labels.

## Presentation primitives

### `draftForm`

Adds generic draft lifecycle controls around authored form items or nested containers.

```yaml
draftForm:
  dataSourceRef: record_draft
  saveLabel: Save
  resetLabel: Reset
  validWhen: {source: form, field: name, notEmpty: true}
  submit:
    dataSourceRef: record_patch
    reconcile: {mode: merge, dataSourceRef: records, identityField: id}
```

Optional fields: `dirtyWhen`, `confirmDiscard`. The renderer compares current form state with the loaded baseline, exposes unsaved state, resets safely, and delegates persistence to the shared `MutationCommand`/`CommandExecutor` contract.

For `appearance: edit-review`, a draft normally counts changed top-level fields.
When one logical edit also updates derived fields, set `draftForm.countField`
to the producer's positive integer count in `windowForm`, for example
`countField: review.edits`. This uses the same selector as a collection review.
The dirty predicate still decides when to show the actions. A missing or invalid
count while dirty shows one change. Clean drafts ignore the count. Validation,
submission and reset use the complete draft in either mode.

A details form can set the container's existing `appearance` to `edit-review`.
The shared edit toolbar appears after an edit and uses the same Apply command,
Revert operation, validation, and permissions as the default draft actions.
The inline drawer retains its own Apply footer.

### `queryToolbar`

Reuses the generic toolbar item contract for filtering, presets, sorting, paging, customization, export, and host-defined actions.

```yaml
queryToolbar:
  dataSourceRef: records
  density: compact
  layout: responsive
  items:
    - {id: filterList, label: Filter, type: filter}
    - {id: settings, label: Customize, type: settings}
```

Optional fields: `dataSourceRef`, `density`, and `layout`; items use the existing toolbar-item contract. Query execution, persistence, and supported filter/sort/page arguments remain datasource-owned.

Tables may declare the reusable export control without a host callback:

```yaml
table:
  toolbar:
    items:
      - id: export
        label: Export
        type: tableExport
        properties:
          filename: records
          formats: [csv, xlsx]
          scope: filtered # filtered (default) or page
          maxRows: 50000
          maxCells: 500000
          maxBytes: 16777216
```

`tableExport` exports the current sorted/filtered loaded rows and Customize-visible data columns; `scope: page` limits output to the rendered page. Selection and button columns are excluded. CSV neutralizes formula-like string cells while preserving numeric types; XLSX uses typed numeric/boolean/inline-string cells. Synchronous generation is guarded by row, cell, aggregate-byte, Excel cell-length, and hard 64 MiB limits, exposes busy/error state, and cancels queued work after unmount. Native interpreters must preserve the same scope, safety, filename, format, and accessibility semantics using their platform export facilities.

### `stableTabs`

Uses the existing tab renderer with stable metadata IDs, permission pruning, active-panel-only mounting, persistence, and overflow behavior.

```yaml
stableTabs:
  defaultSelectedTabId: properties
  appearance: section
  compact: true
  renderActiveTabPanelOnly: true
containers: [$import(tabs/properties.yaml), $import(tabs/history.yaml)]
```

Optional fields: `dataSourceFetchMode`, `keepVisitedTabPanelsMounted`. Tab IDs, not ordinal positions, are the persisted contract.

### `resourceHeader`

```yaml
resourceHeader:
  dataSourceRef: record
  titleField: name
  subtitleField: description
  fields: [{label: ID, field: id, format: id}, {label: Status, field: status}]
  actions:
    - {id: watch, label: Watch, icon: star, hideLabel: true, handler: Host.toggleWatch}
```

Actions support `visibleWhen`, `disabledWhen`, a non-persistent host callback, or one `MutationCommand`. Authorization remains generic predicate input. Any action that changes persistent state MUST use `MutationCommand`; callbacks are limited to navigation, dialog opening, and local presentation adaptation.

### `dataStateBoundary`

```yaml
dataStateBoundary:
  dataSourceRefs: [records, summary]
  allowPartial: true
  loadingMessage: Loading records…
  emptyMessage: No records
  errorMessage: Records are unavailable.
  staleMessage: Showing cached records.
```

It distinguishes loading, empty, partial, error, stale, and ready without hiding its datasource fetchers.

### `relationDrill`

```yaml
relationDrill:
  dataSourceRef: record
  countField: childCount
  singularLabel: child
  pluralLabel: children
  emptyText: No children
  link: {windowKey: childList, parameters: {ParentId: {source: row, selector: id, wrap: array}}}
```

Zero relations are non-actionable. Links may target a generic window or dialog.

### `notificationRules`

```yaml
notificationRules:
  rules:
    - id: missing-input
      intent: warning
      message: Complete the required input.
      visibleWhen: {source: form, field: inputId, empty: true}
```

Optional actions use the same header-action callback/mutation contract. Rules are presentation prerequisites, never business authorization.

### `metricSummary`

```yaml
metricSummary:
  dataSourceRef: summary
  columns: 4
  metrics:
    - {id: spend, label: Spend, field: spend, format: currency2, currencyField: currency, comparisonField: spendDelta, comparisonFormat: currency2, betterWhen: lower}
```

Metrics support labels, fields, formats, row/resource currency, empty text, formatted comparison values, `betterWhen: higher|lower|neutral` sentiment, physical direction, and responsive layout. Missing or non-numeric comparisons render no trend rather than `NaN`.

### `detailView`

Renders semantic read-only resource fields without host layout code. It owns grouping, labels, formatting, presentation predicates, null/empty display, typed links, copy affordances, stable IDs, and responsive column count. It does not authorize, mutate, transform data, or replace the resource header/data-state boundary.

```yaml
detailView:
  dataSourceRef: record
  columns: 2
  responsiveColumns: {narrow: 2, phone: 1}
  emptyText: —
  sections:
    - id: general
      label: General
      fields:
        - {id: id, label: ID, field: id, format: id, copyable: true}
        - {id: name, label: Name, field: name}
        - id: account
          label: Account
          field: accountName
          link: {windowKey: accountDetail, parameters: {AccountId: {source: row, selector: accountId, wrap: array}}}
```

Sections support `id`, `label`, `description`, `visibleWhen`, and fields. Fields support `id`, `label`, `field`, `format`, `currencyField`, `emptyText`, `span`, `copyable`, `visibleWhen`, and the existing generic link contract. Presentation predicates are not authorization; protected fields must be removed by authoritative data filtering or permission pruning before render.

### `masterDetail`

Coordinates one stable master selection with a dependent detail container. It owns identity persistence/revalidation, typed detail parameter binding, selection invalidation, stale-binding suppression, responsive split/drill representation, drill-back focus, and protected detail clearing. Master/detail children remain ordinary containers and own their own data, state boundaries, permissions, and commands.

```yaml
masterDetail:
  stateKey: selectedRecord
  identityFields: [id]
  master: {containerId: recordList}
  detail:
    containerId: recordDetail
    parameters: {RecordId: {source: row, selector: id, wrap: array}}
  emptyDetail: {message: Select a record}
  selectionInvalidation: clear
  responsive: {wide: split, narrow: drill}
containers:
  - {id: recordList, dataSourceRef: records, table: {columns: [{id: name, name: Name}]}}
  - {id: recordDetail, dataSourceRef: record, detailView: {dataSourceRef: record, fields: [{id: name, label: Name, field: name}]}}
```

Persistence stores identity values, never row positions. Restored identity is provisional until the authoritative master collection contains it. No selection shows `emptyDetail`; detail loading/error remains the detail's `dataStateBoundary`. A removed, filtered, or permission-pruned identity clears selection and protected detail state rather than silently selecting another row. `masterDetail` performs no mutation or authorization.

### Presentation primitive reference

| Primitive | Primary reduction | Composition |
|---|---|---|
| `draftForm` | dirty/reset/save callback glue | authored items, wizard, mutation command, notification rules |
| `queryToolbar` | repeated filter/customize/preset/export toolbars | tables, editable collections, stable tabs |
| `stableTabs` | tab persistence/lazy-mount/permission glue | any nested containers |
| `resourceHeader` | identity/status/breadcrumb/action headers | permission boundary, status workflow, notifications |
| `dataStateBoundary` | inconsistent loading/empty/error/stale branches | wraps visual content but not fetch activation |
| `relationDrill` | repeated count/link/zero-state code | headers, tables, metric summaries |
| `notificationRules` | imperative prerequisite/warning branches | forms, headers, status workflows |
| `metricSummary` | repeated KPI/trend card markup | query toolbar, data-state boundary |
| `detailView` | repeated read-only field grids and detail-dialog layout | resource header, data-state boundary, relation drill, stable tabs |
| `masterDetail` | selection persistence, dependent binding, split/drill and stale-detail callback glue | editable collection/grid master plus arbitrary detail composition |

## Cross-platform interpreter contract

Metadata, predicates, state transitions, mutation inputs, validation rules, identity semantics, and test vectors are platform-neutral. Web, Android, and iOS implement separate native renderers. A renderer must preserve accessibility, permission pruning, loading/error truthfulness, stable IDs, mutation idempotency, and responsive/adaptive semantics; it must not embed host-specific business rules.

These contracts are intentionally domain-neutral. Host callbacks may translate selected rows into an existing business-specific dialog or datasource payload, while generic Forge code must not know the consuming application, resource type, or backend tool name.

### Portable user actions

The [shared user-action window](../testdata/table-source-binding/user-actions.json) exercises two UUID calls, a copy button and a second button that reads the current record before copying. These actions use the browser API names directly. The host supplies the platform operations. A window definition contains no native service credentials or clipboard handles.

**Request IDs.** Call `crypto.randomUUID()` for a fresh version 4 UUID. Preserve that value for the lifetime of the operation when the producer uses it for idempotency. The native hosts preserve an available system implementation. Swift otherwise calls Foundation for each ID. On Android engines without native UUID support the [bounded fallback](../android/README.md#uuids-in-authored-hooks) reserves 64 OS-generated IDs for one invocation, including resumed steps. Exceeding the reserve fails explicitly. Avoid generating an ID for every display cell.

**Copy buttons.** Await `navigator.clipboard.writeText(text)` inside a direct button action and show success only after it resolves. A read of the declared detail source may precede the write. Check the current record and operation result before copying. Keep sensitive text out of window state, diagnostics, event arguments and operation receipts.

The native capability is write-only and single-use. It belongs to the actual foreground user interaction. A window opening, a lifecycle notification, a timer, an action name or an invocation constructed in script cannot grant it. A disabled control or expired dialog cannot complete a pending copy. The platform may still decline a write. Handle the rejection in the original action.

## Proof gate

Broad host-application adoption is gated by four checks:

1. `go test ./backend/types` proves every primitive survives YAML to Go to JSON without losing explicit values.
2. `workflowModels.test.js`, `editableCollectionModel.test.js`, and `scheduleTimeZone.test.js` prove deterministic behavior, mutation safety, and timezone/DST semantics.
3. Workflow and presentation renderer/model suites prove all twenty-two render or produce accessible semantic output and state why each removes repeated host glue. `commandExecutor.test.js` covers invalid, cancelled, succeeded, failed, indeterminate, synchronization-warning, concurrency, and correlation paths.
4. `npm run build`, consumer-runtime integration tests, metadata registry loading, and independent UX review prove integration. A consuming application may adopt a primitive only after its own live datasource, permission, mutation, responsive, and rollback evidence still passes.

All twenty-two primitives require an independent architecture/UX verdict before release. Reviewers must verify the primitive removes generic host logic, preserves datasource and authorization truth, composes with sibling primitives, remains usable at narrow widths, and does not absorb business transaction behavior.

Run the reproducible workflow gate with:

```sh
npm run verify:workflow-primitives
```

The command proves the twelve workflow primitives at the framework boundary: typed YAML/Go/JSON round-trip, deterministic models, shared command lifecycle, rendered semantics, upload byte encoding, timezone/DST behavior, and a production build. It deliberately does not claim host-product adoption. A primitive's product value is proven separately by a real consumer retaining its authoritative datasource, permission, mutation/readback/rollback, and responsive evidence.

### Value-proof ledger

| Primitive | Framework value demonstrated by the gate | Host proof required before broad migration |
|---|---|---|
| `editableCollection` | one identity/selection/operation/reconciliation contract | real collection operations and stale-selection recovery |
| `assignmentPicker` | deterministic, duplicate-safe assignment state | authoritative available/assigned readers plus assign/unassign rollback |
| `mutationCommand` | one fail-closed writer lifecycle with correlation and partial-sync truth | exact writer payload, committed readback, failure and indeterminate recovery |
| `statusWorkflow` | only legal metadata transitions are exposed | backend transition revalidation and reversible status evidence |
| `treeEditor` | hierarchical include/exclude selection and descendant cascade | authoritative tree identity, hydration, mutation, and denied-row behavior |
| `wizard` | visible/valid step navigation and stable step identity | real multi-step draft preservation and one transactional submit writer |
| `uploadCollection` | actual file bytes, MIME/name metadata, and preflight limits | real blob writer, size/type rejection, success readback, and retry behavior |
| `derivedDataSource` | bounded deterministic join/group composition | real source ownership, loading/error propagation, and cardinality evidence |
| `permissionBoundary` | resource/row/selection capability checks fail closed | live permitted/denied personas and protected-state clearing |
| `responsiveDataGrid` | breakpoint projection with semantic read-only cards | desktop/1024/390 evidence without lost actions, identity, or paging |
| `historyDiff` | semantic nested diff, noise suppression, and redaction | authoritative before/after records and sensitive-field review |
| `scheduleEditor` | overlap validation plus explicit DST gap/fold conversion | resource-timezone writer, readback/rollback, and ambiguous-time UX |

The ledger is intentionally asymmetric: a green framework gate makes a primitive eligible for a host proof; it does not make an unadopted primitive production-proven.

### Draft form composition

A container with `draftForm.wrapContent: true` renders its actions above its fields/child containers. Omit this opt-in to preserve the existing standalone/footer placement.
Those children are disabled for the entire guarded command, including confirmation,
synchronization and an indeterminate write outcome. Standalone draft forms remain
supported. `draftForm.validate` optionally names a synchronous application handler
receiving `{context, form}` and returning an empty string/true for valid data or an
error message/false for invalid data. Missing or asynchronous validators fail closed.
The validation is UX feedback; the resource model/writer must still validate writes.
Reset uses the latest clean baseline, including asynchronously loaded reader data.

Readiness predicates can reference a specific datasource without a JavaScript
window-state mirror. For example,
`{source: control, dataSourceRef: baseline, field: loaded, equals: true}`
reads and subscribes to that datasource's control signal. Combine it with
`loading: false` and an empty `error` predicate before a full-replacement
mutation. Other leaf scopes also honor an explicit `dataSourceRef`.

### Table button cell mutations

A basic table `type: button` column can declare `mutationCommand` using the same
command contract as standalone buttons. It reuses `MutationCommand` and the
existing command executor for confirmation, payload preparation, async `prepare`,
writer invocation, reconciliation, refresh and lifecycle presentation.

```yaml
dataSource:
  records:
    uniqueKey: [{field: id}]
view:
  content:
    id: recordsTable
    dataSourceRef: records
    table:
      columns:
        - id: remove
          name: Remove record
          type: button
          icon: trash
          mutationCommand:
            dataSourceRef: recordPatch
            prepare: Records.prepareRemoval
            confirm: Remove this record?
            refresh: [{dataSourceRef: records, bypassCache: true}]
```

The independently invented example names no application or service. The host's
prepare handler receives `{context, parameters, extras, signal}`; `extras` contains
`row`, `value`, `rowIndex` and `columnId` from the activated cell. Return the writer's
parameter map from `prepare`, or use the existing typed `payload` contract with
`source: {scope: extras, selector: row}`. Without payload/prepare, these extras use
the executor's ordinary parameter merge semantics. They are not permission facts.
The command uses the clicked row directly and does not select it first.

Declare a complete datasource `uniqueKey`. Compound keys use their ordered,
typed field values; zero and false are valid. Missing/null/empty or non-scalar key
components disable the action with an explanatory title. There is no row-index
fallback. A row's lifecycle follows its identity when sorting or paging, and
separate window instances retain separate command state. Authored `commandId`
is a namespace within the derived window/datasource/column/row identity, rather
than a replacement for that identity.

When `mutationCommand` is present, it owns activation and takes precedence over
legacy cell `onClick` handlers. Other button appearance and availability policies
remain in effect. Without it, the existing event path is unchanged. The button
has an accessible action name, native keyboard activation, disabled/pending
presentation and the shared polite lifecycle status. Confirmation uses the shared
accessible dialog; cancellation never invokes preparation or the writer.

A second activation of a guarded command cannot write again. Different rows
sharing a writer also use the existing datasource transport guard, preventing
concurrent input replacement; the second row reports that the datasource is busy.
Failures remain visible and retryable; a remounted terminal failure resets its
presentation through the existing primitive. An unknown writer outcome remains
guarded across remounts and requires the existing authoritative resolution path;
it is never automatically retried. No new lock, backend service or mutation
lifecycle is introduced. Independently authored component and native source
capture/recompile tests cover this contract. Host integration and real writer
persistence require their own qualification.

A cell can choose between fixed commands using `mutationCommands`. Conditions use
the existing predicate vocabulary, evaluated against the clicked row. Exactly
one matching entry selects its command. Multiple matches disable activation;
zero matches use the optional singular `mutationCommand` fallback or disable the
button when no fallback exists. The selected variant retains its own lifecycle
identity within the row.

```yaml
mutationCommands:
  - when: {source: row, field: mode, equals: primary}
    command:
      dataSourceRef: primaryPatch
      serializationGroup: recordChanges
      prepare: Records.preparePrimary
  - when: {source: row, field: mode, equals: secondary}
    command:
      dataSourceRef: secondaryPatch
      serializationGroup: recordChanges
      prepare: Records.prepareSecondary
```

Optional `serializationGroup` on any `MutationCommand` shares one guard across
commands in the same context/window, even when they use different writers. The
executor acquires it before validation, confirmation and preparation. Another
activation reports that the group is busy and performs no preparation or write.
Cancellation, validation/preparation errors, writer failure and acknowledged
completion release the invocation's own lease. Unknown outcomes retain it until
`resolveIndeterminateCommand` resolves that command after authoritative readback.
Another row cannot release the lease. Separate windows and ungrouped commands
keep their independent behavior. The existing target transport guard still
serializes commands sharing one writer. This is optional concurrency control,
not authorization, automatic queuing or retry.

A dialog footer with both `mutationCommand` and `close: true` dismisses its
originating dialog after the writer returns a confirmed receipt and the
configured synchronization completes. A valid empty receipt can confirm a
write that returns no generated ID. Refresh warnings remain part of the save
result. The ordinary dialog close handler and close guard still apply.
Cancellation, a rejected write, an unknown outcome or replacement of the
originating presentation leaves the active dialog open.

## Prepare an edit dialog from a fresh selection

An `editableCollection` dialog operation can opt in to one fresh read before
opening. Declare a local draft datasource on the target dialog and turn off the
draft's automatic, open and content fetches when the preparation owns its seed.

```yaml
operations:
  - id: editRecords
    label: Edit selected records
    dialogId: recordEditor
    requiresSelection: true
    selection: {min: 1, max: 100}
    parameters:
      - {name: Parent, in: windowForm, location: parentId}
    prepareSelection:
      dataSourceRef: recordDetails
      idsParameter: IDs
      identityField: id
      scopeFields: {parentId: Parent}
      mappingRef: recordKinds
      prepare: Records.prepareEditDraft
      pendingField: openingEditor
      errorField: editorError
```

The reader receives the existing operation parameters and the selected IDs.
Each `scopeFields` entry binds a returned row field to a scalar or single-value
parameter. Every selected ID must be distinct and have exactly one matching
row in scope. Rows are delivered to the preparation in selection order. The
reader result belongs to this invocation and does not replace the reader's
displayed collection.

The synchronous `prepare` handler receives the invocation ID, exact parameters,
ordered `rows`, and the destination's optional `draftModel`. A `mappingRef`
adds one descriptor per distinct selected case, a `rowCases` index per row, and
the mapping's field order and upload declarations. The handler returns a
complete local draft record. The runtime checks the originating selection,
authorization and scope before applying it. A second activation while the
same dialog is being prepared performs no read. The optional pending and error
fields expose the operation state to authored controls.

### Show common and mixed values in a prepared draft

Set `commonFields: true` beside `mappingRef` under `prepareSelection` to receive
an ordered `commonFields` array in the synchronous hook. The mapping needs a
nonempty `fieldOrder` of distinct top-level property names. Only properties
declared and readable in every selected case appear. The projection skips
write-only properties, disabled reads (`read: '-'`) and explicit association
deltas. It uses each model's read path on the verified rows, before defaults
or coercion. No additional fetch runs. Omitting the option preserves the
original hook arguments.

For example, two models can read `title` from `label` and `details.title`.
With `fieldOrder: [title, enabled, notes, quantity, tag]`, a hook might receive
the following array.

```json
[
  {"name":"title","state":"mixed"},
  {"name":"enabled","state":"value","value":false},
  {"name":"notes","state":"value","value":null},
  {"name":"quantity","state":"value","value":0},
  {"name":"tag","state":"absent"}
]
```

An absent field is missing on every row. A missing path on one row and an
explicit null on another are mixed. Comparison preserves JSON types, ignores
object key order and respects array order. A mixed or absent entry has no
`value`. Keep the original rows for per-record changes. The application still
chooses which fields are editable and which changes to submit. Require an
explicit edit before sending a clear.

### Prepare a create dialog from its parent

For a create operation, bind the parent's identity through an operation parameter and use `parentParameter` to name that parameter. The reader receives the declared scalar or singleton-array value. The hook receives the verified parent as its sole row and the same draft model used by selected-row preparation.

```yaml
operations:
  - id: newDocument
    label: New document
    dialogId: documentEditor
    parameters:
      - {name: FolderID, in: windowForm, location: folderId}
    prepareSelection:
      dataSourceRef: folderRecord
      parentParameter: FolderID
      identityField: id
      prepare: Documents.prepareDraft
```

A current single-record read for the same input, window revision and authorization can supply the parent directly. A cold or stale parent requires one reader request. The operation checks the returned identity, declared scope, presentation conditions and current authorization before seeding the draft. Changing the parent during the read suppresses the open. Child selection limits and row permission predicates still apply when the operation declares them. Use either `parentParameter` or `idsParameter` on an operation.

A parent operation can also bind a named field from a collection in the same window to its destination draft. For a dialog backed by `documentDraft`, the following operation parameters keep local availability separate from the folder reader's request.

```yaml
parameters:
  - {name: FolderID, in: windowForm, location: folderId}
  - {name: available, from: 'folderCapacity:collection', location: '0.available', to: 'documentDraft:parameters'}
```

The synchronous preparation hook receives the folder ID in `parameters` and the local value in `draftParameters.available`. The binder reads the current collection without fetching it. Declare any required source readiness in the operation's presentation conditions. If either set of bound values changes during a pending parent read, the operation discards the result. A missing field is omitted, and an explicitly null field retains its null value.

## Ordered preparation on a mutation command

A command opts in by declaring a nonempty `before` list. An omitted list and
`before: []` use the single-writer lifecycle. There is no window-wide switch.

```yaml
mutationCommand:
  commandId: saveDocument
  dataSourceRef: documentWriter
  prepare: Documents.prepareSave
  before:
    - when: {source: windowForm, field: hasAttachment, equals: true}
      command:
        commandId: stageAttachment
        dataSourceRef: attachmentWriter
        prepare: Documents.prepareAttachment
        invocationParameter: requestId
      cleanup:
        commandId: removeAttachment
        dataSourceRef: attachmentRemoval
        prepare: Documents.prepareRemoval
        receiptWhen: {source: collection, field: '0.removed', equals: true}
```

Root confirmation precedes every writer. The executor processes eligible steps
in declaration order. A subsequent preparation handler can read the earlier
invocation's ID and normalized rows at `extras.steps.stageAttachment`. The
executor supplies this map itself and sends only the parameters prepared for
the current writer. Without a receipt condition, a confirmed empty array is a valid receipt.

A root writer or a forward preparation step can opt into `receiptIdentity` when its
response must identify the submitted rows. For example, a writer that takes
`body.items` and returns one record per item can declare:

```yaml
receiptIdentity: {submittedRows: body.items, submittedField: id, field: id}
```

Forge captures the identities from the final prepared request before dispatch.
For identity-checked writes, the datasource’s response selector determines the receipt rows before display hooks or collection updates. Result mappings read those same rows.
Each submitted ID must appear exactly once in the invocation’s returned rows,
in any order. Missing, additional, duplicate and type-mismatched IDs leave the
outcome indeterminate. IDs may be nonblank strings or safe JSON integers.
For a create, `receiptIdentity: {generated: true, field: id}` requires exactly
one returned row with a valid ID. `receiptWhen` can further restrict the value,
for example to a positive integer. A matching `rejectedWhen` takes precedence.

A root write or preparation step can require a positive `receiptWhen` and
optionally declare `rejectedWhen`. For example, a producer can confirm a write
with `{source: collection, field: '0.accepted', equals: true}` and reject it
with `{source: collection, field: '0.accepted', equals: false}`. The executor
uses only that invocation’s returned records. A proven rejection takes precedence
and preserves the first row’s nonblank `message` when available. Missing fields
are unknown, including inside a negation. Numeric bounds require a finite JSON
number in the receipt. An `any` group can still match a
different branch with positive evidence. An unconfirmed outcome holds the write
guard and skips later writers, success effects and compensation until the
application verifies the outcome. A definite rejection follows normal failure
handling, including compensation for previously confirmed preparation steps.

After a definitive failure, the executor runs the declared cleanup for each
acknowledged step in reverse order. A cleanup error is a secondary warning on
the original failure. A cleanup can opt in to `receiptWhen` to check its own
normalized rows. For the example above, a missing or false `removed` value
produces a warning and the runtime continues earlier cleanup steps. An unknown write outcome holds the guard for authoritative
readback. A confirmed terminal write can still have a refresh warning. This
sequence spans individual producer calls, each with its own commit boundary.

The root owns confirmation, state updates, result mapping and refresh. An
optional `cleanupState` patches the originating window form while compensation
is running. Closing and reopening a dialog creates a new presentation scope.

A dialog footer command can set `successFormState: {saved: true, message: "Saved."}`.
After the writer acknowledges that invocation, Forge merges the declared literal
values into the source form of the submitting dialog. It checks the actor, the
original open presentation, and the presence and value of each submitted field.
A change to any of those fields skips the entire patch. Other form edits survive.
A rejected or unknown write leaves the source form available for recovery.
Declare window-wide work through the existing `successState` and `refresh`
options. Each top-level form field can belong to either `successFormState` or
`clearFormFields` in one command.

A configured field verifier can set `multipleRequests: true` when one edit requires several checks against the same reader. Its request adapter returns an ordered array of distinct request objects. Declare the identity fields and a record field that distinguishes draft openings. An empty array represents an inapplicable check. Each member uses its own configured retries. The verifier gathers the decisions and asks for one acknowledgement when the group has warnings that require review. A blocking error prevents acknowledgement. Grouped descriptors leave `resultField` and `outputSource` unset. Use the existing validate action again at submission to check the current draft and receipt.

A single-request verifier that only checks reachability can set `browserProbe: {urlField: url, timeoutMs: 1000}`. The browser attempts an HTTPS load without credentials. A completed request proves reachability, including an opaque response. Failure or timeout uses the configured reader with the original request. Native clients use the reader directly. Leave `resultField` and `outputSource` unset because a browser load supplies no field data.

For this web path, a typed reader failure uses the existing datasource error formatter. An unclassified error uses the descriptor's `messages.failed` text so raw diagnostics stay out of the form.

Set `reuseVerified: true` to reuse a positive verdict for the same record and request identity within the current form and authorization scope. A changed request, form invalidation, or changed authorization requires a fresh verdict. The window still uses the configured validation action before submission. Use the datasource mapping to forward only the producer's declared arguments.

For a reader in a command’s `refresh` list, native SDKs honor explicitly required parameters before loading it. For example, declaring `required: true` on a picker’s owner ID lets a save refresh an initialized picker and skip one whose owner input is missing. Zero and false are valid inputs. A deferred refresh preserves the writer acknowledgement and the reader’s existing collection.

For writers that return either flat records or one wrapped collection, set `receiptIdentity.envelopeField` to the wrapper’s row field. A singleton wrapper may carry sibling warning fields. A wrapper with its own row identity, extra outer records, nested wrappers, and missing or repeated identities leave the outcome unconfirmed. Identity checks and readback use the admitted rows; receipt conditions and settlement still receive the original writer records. Leave `reconcile.resultPath` unset when using this option.

On Web, a dialog command can retain its raw identity acknowledgement when its datasource renderer detaches. Forge checks the original invocation's records and releases its writer after confirmation. Form, list and feedback effects still require the submitting presentation and scope. This detached path applies to direct, completed responses that can be checked without resource mapping, row hooks or a deferred cache result.

A dialog footer that uses verified readback can declare `settledFormPatch: Editor.applyReadback`. Forge calls this synchronous handler after an acknowledged write reaches `succeeded` or `verification_failed`. It receives detached `form` and `result` snapshots. The result carries `status`, `invocationId`, `writerRecords`, `readbackRows`, `warnings`, and `error`. A handler can use the original receipt to display producer warnings even when the read fails. A successful verification retry supplies fresh rows while retaining the same write receipt.

A command in a live dialog can use its confirmed writer receipt as the settlement evidence. Set `settledFormPatchSource: receipt`, name a `settledFormPatch` handler, and declare `receiptWhen` or `receiptIdentity`. The web renderer supports dialog footers, `mutationCommand` containers and `uploadCollection.upload` in the dialog body. The handler runs after a confirmed write and receives `result.commandId` and read-only `result.writerRecords` from that invocation. It returns the same plain top-level form patch as a verified-readback handler.

Use `settledFormPatchFields` to name the draft values that must stay current through dispatch and settlement. Include the selected file field and any writable target field whose edits should supersede the response. Forge checks the original dialog, actor, reviewed scope, and selection. A file selection change takes effect before decoding completes. Merely watching a field preserves its value on rejection and while the outcome is unknown. The handler can clear the file together with the confirmed data in one patch. Existing `clearFormFields` has its own lifecycle.

```yaml
id: storeAttachment
dataSourceRef: attachmentDraft
mutationCommand:
  commandId: storeAttachment
  dataSourceRef: storeAttachment
  receiptWhen: {source: collection, field: '0.status', equals: completed}
  settledFormPatch: Editor.applyAttachmentReceipt
  settledFormPatchSource: receipt
  settledFormPatchFields: [file, attachmentUrl]
```

In this synthetic dialog example, choosing files stages them once. Open the dialog with the reviewed `parent` parameter matching the current `windowForm.parent`. The preparation handler maps `extras.files` to the writer input. The settlement handler returns the verified reference for a separate Apply action.

```yaml
id: attachments
dataSourceRef: draft
uploadCollection:
  multiple: true
  transport: mcpBlob
  uploadOnSelect: true
  upload:
    commandId: stage
    dataSourceRef: stageFiles
    prepare: Editor.prepareFiles
    reviewedScope: [{parameter: parent, source: windowForm, field: parent}]
    receiptWhen: {source: collection, field: '0.confirmed', equals: true}
    settledFormPatchSource: receipt
    settledFormPatch: Editor.acceptFiles
    settledFormPatchFields: [destination]
```

The standard file picker retains keyboard and focus behavior. Keep Apply disabled until the reference is confirmed. A changed parent during encoding prevents dispatch. A late result cannot patch a replacement dialog. Omit `uploadOnSelect` for manual staging. Standalone upload controls cannot use dialog receipt settlement. This example covers the web runtime only.

An ordered command can carry its preparation receipt to the writer through the existing `steps` bindings. Receipt settlement uses the final writer's acknowledgement and issues zero verification calls. Verified readback remains available on commands that require an authoritative reader before applying the result.

A reviewed receipt-settlement command can declare `recovery: {dataSourceRef: attachmentSession, parameter: RequestId}` when its producer offers a read-only lookup by the exact request ID. The reader and the final writer must use the same named scalar parameter. Forge captures that value from the final prepared input. The reader must return at most one record and provide the same completion evidence that the command checks with `receiptWhen`. A query made with an obsolete or missing ID must return no completion evidence.

An ambiguous final write enables **Check outcome** in the original dialog. It makes one uncached reader call with the captured parameter. A confirmed result follows the original settlement and synchronization path. Empty, unconfirmed, rejected and failed reads keep the write guarded. A new presentation, an actor or scope change, or a replacement of a watched value prevents the original form from receiving the result. Recovery sends no preparation or writer requests, and a confirmed writer receipt needs no recovery read.

Return a plain object of top-level form fields to update, or null for no update. Use fields owned by the result display and merge verified rows by their identities when the selection contains unchanged rows. Forge applies the patch only while the original presentation and scope are current. An invalid result or missing handler records a settlement warning and preserves the acknowledgement.

For a file field, choosing a replacement starts an edit immediately. The form
receives the new file once its read has finished. Submitting a command that targets this
field with `successFormState` or `clearFormFields` requires a completed file
read. If the choice changes while a write
is in flight, its receipt preserves the replacement and any newer form edits.
Canceling the picker leaves the current file intact.

A root command can also opt in to `clearFormFields: [attachment, attachments]`
with or without preparation steps. The executor remembers the submitted source
form values for those top-level fields. After a confirmed save or a definitive
failure following dispatch and cleanup, it clears the still-matching fields.
Lists become empty lists and single values become null. Missing fields, later
edits and sibling drafts are preserved. An unknown outcome retains the files
for authoritative recovery. This local edit performs no datasource read.

### Reuse a confirmed upload receipt on retry

Set `reuseReceiptForFile` on a `before` step when the producer allows a
confirmed upload to be used again after a later writer fails. In this library
example, if the cover upload succeeds and the book save is rejected, retrying
the unchanged draft sends only the book save. The save handler reads the
original upload receipt from `extras.steps.uploadCover`.

```yaml
mutationCommand:
  commandId: saveBook
  dataSourceRef: publish
  prepare: Library.prepareSave
  before:
    - reuseReceiptForFile: cover
      command:
        commandId: uploadCover
        dataSourceRef: upload
        prepare: Library.prepareCover
        receiptIdentity: {field: id, generated: true}
```

Name one top-level file field in the source form. The child command must
declare `receiptWhen` or `receiptIdentity`. A step with `cleanup` cannot reuse
its receipt. Give each such step a distinct field and keep it out of the root
command's `clearFormFields`. Other steps retain their existing cleanup behavior.

The command executor keeps the file on definitive failure. It can reuse a
confirmed receipt only for the same actor, source, window and presentation,
with the same draft, file selection revision and prepared upload request.
Authorization and dispatch checks still apply. A draft edit, reset, file
reselection, stale or unknown outcome, or closing the presentation ends reuse.
An unknown write outcome still requires verification before retrying.

After confirmed root success, the executor discards the receipt and clears
only the still-matching file field. A replacement chosen during the save
survives. Omitting `reuseReceiptForFile` preserves the usual per-attempt
upload behavior and the existing `clearFormFields` lifecycle.

## Opt-in resource mappings

A window can select a resource model from the first nonempty string at its declared selectors. Cases use exact matches. An optional default handles an unknown or absent discriminator. Each case references an existing resource model and can declare presentation values. The mapping adds no datasource or window-open request.

```yaml
resourceMappings:
  inspection:
    selectors: [kind]
    cases:
      brief: {modelRef: summaryRecord}
      detailed: {modelRef: detailRecord}
    default: {modelRef: summaryRecord}
    fieldOrder: [title, description]
```

The web window context exposes `resolveMappedResource('inspection', row)`. Its result contains the selected resource contract, case values, and the mapping. The source compiler attaches referenced models and their schemas through the usual dependency resolution. A missing case without a default fails at selection. A missing model fails effective-window validation. The iOS and Android resource runtimes expose the same case selection through `ResourceModelRuntime.mappedCase`.

## Project a writer receipt into dialog state

A command can declare `resultState`. Each key is a top-level window form field. Its selectors are evaluated in order against the normalized rows returned by that invocation. The first present value wins, including zero, false and explicit null.

```yaml
mutationCommand:
  dataSourceRef: create_record
  pendingState: {createdId: null}
  successState: {saved: true}
  resultState: {createdId: ['0.record.id', '0.id']}
```

After an acknowledged write the command applies the projected fields with its success state. If a selector list finds no value, the field becomes null and the command records a synchronization warning. A failed write never publishes a success projection. A timeout leaves the write outcome unknown and keeps the command guarded until reconciliation.

## Read current records before saving a draft

Use `mutationCommand.prepareRead` when Save must compare a reviewed draft with
current records. Bind the reader's request explicitly. The named preparation
hook receives its response as `extras.prepareRead.rows` and returns the writer
parameters.

```yaml
mutationCommand:
  commandId: saveReviewedItems
  dataSourceRef: saveItems
  prepare: Editor.compareAndPrepare
  prepareRead:
    dataSourceRef: readItems
    parameters:
      - {name: ids, from: 'draft:form', location: reviewedIds, to: 'readItems:parameters'}
```

A confirmed submission reads once with cache bypass. The hook can reject a
missing or changed record before dispatch. A failed read leaves the writer
uninvoked and permits retry. A successful read belongs to the original
submission. Changing the draft, caller, or reviewed selection while the read
is pending invalidates it. The writer retains its normal receipt and refresh
behavior after dispatch. A producer revision check is still needed when a
concurrent write between comparison and commit must be rejected atomically.

Declare this binding on a single root writer with a named preparation hook.
The compiler rejects combinations with command groups, ordered write steps
or recovery.

When the same submission needs several independent checks, declare their readers
in `prepareRead.checks` with distinct names. Bind each reader's inputs to the
same submitting context. The prepare hook receives each response in
`extras.prepareRead.checks.<name>.rows`.

```yaml
mutationCommand:
  commandId: saveReviewedItems
  dataSourceRef: saveItems
  prepare: Editor.compareAndPrepare
  prepareRead:
    checks:
      - name: records
        dataSourceRef: readItems
        parameters:
          - {name: ids, from: 'draft:form', location: reviewedIds, to: 'readItems:parameters'}
      - name: policy
        dataSourceRef: readPolicy
```

Named checks run in declaration order within one preparation read deadline. Each
uses its own request bindings and bypasses cache. Read failure or a changed
submission stops the remaining checks and leaves the writer uninvoked. A
successful set of checks still goes through the writer's normal authorization
and receipt handling. Existing single-reader commands continue to receive
`extras.prepareRead.rows`.
