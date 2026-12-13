package types

import (
	"encoding/json"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestWorkflowPrimitivesRoundTrip(t *testing.T) {
	data := []byte(`
id: workflow
kind: editableCollection
mutationCommand:
  commandId: save-records
  dataSourceRef: records_patch
  label: Save records
  icon: floppy-disk
  hideLabel: true
  intent: primary
  confirmSelection: {action: Remove, singularLabel: Creative, pluralLabel: Creatives, labelField: name, identityField: id, maxItems: 5, suffix: Inventory is retained.}
  invalidMessage: Complete required fields.
  timeoutMs: 45000
  invocationParameter: RequestId
  prepare: Host.prepareSave
  indeterminateState: {saveOutcome: unknown}
  reconcile: {mode: merge, dataSourceRef: records, identityField: id, resultPath: data}
  refresh: [{dataSourceRef: records, bypassCache: true, clearSelection: true}]
editableCollection:
  dataSourceRef: records
  identityFields: [id]
  selection: {mode: multi, min: 1, max: 20}
  selectionStatus: true
  selectionPrompt: Select one row to continue.
  operations:
    - id: edit
      label: Edit
      tooltip: Disabled until the writer is safe.
      dialogId: recordDraft
      handler: Host.openRecord
      requiresSelection: true
      selection: {mode: single, min: 1, max: 1, every: {source: row, field: editable, equals: true}}
      mutation: {dataSourceRef: records_patch}
assignmentPicker:
  availableDataSourceRef: available
  assignedDataSourceRef: assigned
  identityFields: [id]
  allowMultiple: true
  assign: {dataSourceRef: assignment_patch}
  unassign: {dataSourceRef: assignment_patch}
statusWorkflow:
  appearance: switch
  label: User Status
  activeState: active
  stateLabels: {active: Active, inactive: Inactive}
  stateField: status
  transitions:
    - {id: activate, from: [inactive], to: active, label: Activate, command: {dataSourceRef: status_patch}}
treeEditor:
  dataSourceRef: targeting
  childrenField: children
  identityField: id
  labelField: name
  searchFields: [detail.code]
  selectionMode: includeExclude
  selectedField: targeting.include
  excludedField: targeting.exclude
  searchable: true
  collapsible: true
  defaultExpandedDepth: 2
  initialExpandedField: detail.open
  cascade: descendants
  selectionPolicy:
    inheritSelection: true
    openedBranchesOnly: true
    disabledIdsField: choice.blocked
    storeOppositeChildren: true
    bindDraft: true
    draftRows: {field: targeting.rows, projection: [name, detail.values]}
wizard:
  stateKey: create-record
  steps:
    - {id: details, label: Details, containerId: detailsStep, validWhen: {source: form, field: name, notEmpty: true}}
  submit: {dataSourceRef: records_patch}
uploadCollection:
  accept: [text/csv]
  multiple: true
  maxFiles: 5
  maxBytes: 1048576
  transport: mcpBlob
  blobField: File
  metadataField: Data
  replaceConfirmation: Replace the selected files?
  retainOnSuccess: true
  upload: {dataSourceRef: upload_patch}
derivedDataSource:
  version: v1
  maxRows: 5000
  sources: [records, metrics]
  optionalSources: [metrics]
  pipeline:
    - operation: join
      source: metrics
      on: [id]
      joinType: left
      joinCardinality: one
      projections: [{target: total, source: total}]
    - operation: group
      groupBy: [status]
      measures: [{target: count, operation: count}]
permissionBoundary:
  mode: selection
  dataSourceRef: resource_authorization
  identityField: id
  capability: write
responsiveDataGrid:
  identityColumns: [id, name]
  breakpoints:
    phone: {columns: [id, name, status], stickyColumns: [id], density: compact, rowLayout: cards, readOnlyCards: true, style: {height: 300px}}
historyDiff:
  dataSourceRef: history
  identityField: id
  beforeField: before
  afterField: after
  ignoreFields: [updated]
  fieldLabels: {name: Name}
  redactFields: [credentials.token]
  arrayStrategy: set
  recordLabelField: eventName
scheduleEditor:
  dataSourceRef: schedule
  startField: start
  endField: end
  timeZoneField: timeZone
  allowOverlap: false
  minDuration: 1h
  allowAdd: true
  allowRemove: false
  ambiguousTimePolicy: later
  mutation: {dataSourceRef: schedule_patch}
`)
	var container Container
	if err := yaml.Unmarshal(data, &container); err != nil {
		t.Fatal(err)
	}
	if container.EditableCollection == nil || len(container.EditableCollection.Operations) != 1 {
		t.Fatalf("editable collection missing: %#v", container.EditableCollection)
	}
	if container.EditableCollection.Operations[0].Handler != "Host.openRecord" {
		t.Fatalf("editable collection operation handler missing: %#v", container.EditableCollection.Operations[0])
	}
	if container.EditableCollection.Operations[0].Tooltip != "Disabled until the writer is safe." {
		t.Fatalf("editable collection operation tooltip missing: %#v", container.EditableCollection.Operations[0])
	}
	if container.EditableCollection.Operations[0].Selection == nil || container.EditableCollection.Operations[0].Selection.Max != 1 {
		t.Fatalf("per-operation selection override missing: %#v", container.EditableCollection.Operations[0])
	}
	if container.EditableCollection.Operations[0].Selection.Every["field"] != "editable" {
		t.Fatal("selected-row predicate was truncated")
	}
	if container.MutationCommand == nil {
		t.Fatal("mutation command missing")
	}
	if container.MutationCommand.Prepare != "Host.prepareSave" {
		t.Fatal("async command preparation was truncated")
	}
	if container.MutationCommand.Label != "Save records" || container.MutationCommand.Intent != "primary" {
		t.Fatalf("mutation presentation missing: %#v", container.MutationCommand)
	}
	if container.MutationCommand.Icon != "floppy-disk" || !container.MutationCommand.HideLabel || container.MutationCommand.IndeterminateState["saveOutcome"] != "unknown" {
		t.Fatal("command presentation/indeterminate state missing")
	}
	if confirmation := container.MutationCommand.ConfirmSelection; confirmation == nil || confirmation.LabelField != "name" || confirmation.IdentityField != "id" || confirmation.MaxItems != 5 {
		t.Fatalf("selection confirmation contract missing: %#v", confirmation)
	}
	if container.MutationCommand.InvalidMessage == "" || container.MutationCommand.TimeoutMs != 45000 {
		t.Fatal("mutation validation/timeout contract missing")
	}
	if container.MutationCommand.CommandID != "save-records" || container.MutationCommand.InvocationParameter != "RequestId" {
		t.Fatal("command identity/correlation contract missing")
	}
	if container.AssignmentPicker == nil || container.StatusWorkflow == nil || container.TreeEditor == nil || container.Wizard == nil {
		t.Fatal("assignment/status/tree/wizard primitives were truncated")
	}
	if workflow := container.StatusWorkflow; workflow.Appearance != "switch" || workflow.ActiveState != "active" || workflow.Label != "User Status" || workflow.StateLabels["inactive"] != "Inactive" {
		t.Fatalf("status switch presentation was truncated: %#v", workflow)
	}
	if container.TreeEditor.SelectedField != "targeting.include" || container.TreeEditor.ExcludedField != "targeting.exclude" {
		t.Fatal("tree hydration selectors missing")
	}
	if container.TreeEditor.Searchable == nil || !*container.TreeEditor.Searchable || container.TreeEditor.DefaultExpandedDepth != 2 {
		t.Fatal("tree scale metadata missing")
	}
	if tree := container.TreeEditor; tree.InitialExpandedField != "detail.open" || len(tree.SearchFields) != 1 || tree.SearchFields[0] != "detail.code" {
		t.Fatalf("tree row presentation selectors missing: %#v", tree)
	}
	if policy := container.TreeEditor.SelectionPolicy; policy == nil || !policy.InheritSelection || !policy.StoreOppositeChildren || !policy.OpenedBranchesOnly || policy.DisabledIDsField != "choice.blocked" || !policy.BindDraft {
		t.Fatal("inherited tree draft metadata missing")
	}
	if rows := container.TreeEditor.SelectionPolicy.DraftRows; rows == nil || rows.Field != "targeting.rows" ||
		len(rows.Projection) != 2 || rows.Projection[1] != "detail.values" {
		t.Fatalf("tree selection draft row projection missing: %#v", rows)
	}
	if container.UploadCollection == nil || container.UploadCollection.Transport != "mcpBlob" || container.UploadCollection.Multiple == nil || !*container.UploadCollection.Multiple {
		t.Fatalf("upload contract missing: %#v", container.UploadCollection)
	}
	if container.UploadCollection.ReplaceConfirmation != "Replace the selected files?" || !container.UploadCollection.RetainOnSuccess {
		t.Fatal("upload replacement/retention contract missing")
	}
	if container.DerivedDataSource == nil || len(container.DerivedDataSource.Pipeline) != 2 || container.PermissionBoundary == nil {
		t.Fatal("derived datasource or permission boundary missing")
	}
	if container.DerivedDataSource.Pipeline[0].Projections[0].Target != "total" || container.DerivedDataSource.Pipeline[1].Measures[0].Operation != "count" {
		t.Fatal("typed derived projection/group measures were truncated")
	}
	if container.DerivedDataSource.Version != "v1" || container.DerivedDataSource.MaxRows != 5000 || container.DerivedDataSource.Pipeline[0].JoinCardinality != "one" {
		t.Fatal("derived pipeline governance metadata missing")
	}
	if len(container.DerivedDataSource.OptionalSources) != 1 || container.DerivedDataSource.OptionalSources[0] != "metrics" {
		t.Fatal("derived optional sources were truncated")
	}
	if container.ResponsiveDataGrid == nil || container.HistoryDiff == nil || container.ScheduleEditor == nil {
		t.Fatal("grid/history/schedule primitive missing")
	}
	if !container.ResponsiveDataGrid.Breakpoints["phone"].ReadOnlyCards || container.ScheduleEditor.AmbiguousTimePolicy != "later" {
		t.Fatal("responsive card safety or DST ambiguity policy missing")
	}
	if container.ResponsiveDataGrid.Breakpoints["phone"].Style["height"] != "300px" {
		t.Fatal("responsive grid breakpoint style was truncated")
	}
	if container.HistoryDiff.FieldLabels["name"] != "Name" || container.ScheduleEditor.AllowRemove == nil || *container.ScheduleEditor.AllowRemove {
		t.Fatal("history labels or explicit schedule removal policy was truncated")
	}
	if container.HistoryDiff.ArrayStrategy != "set" || container.HistoryDiff.RecordLabelField != "eventName" || len(container.HistoryDiff.RedactFields) != 1 {
		t.Fatal("history canonical/redaction metadata missing")
	}
	encoded, err := json.Marshal(container)
	if err != nil {
		t.Fatal(err)
	}
	var output map[string]interface{}
	if err := json.Unmarshal(encoded, &output); err != nil {
		t.Fatal(err)
	}
	if output["editableCollection"] == nil || output["scheduleEditor"] == nil {
		t.Fatalf("workflow primitives were not serialized: %s", encoded)
	}
	if output["mutationCommand"].(map[string]interface{})["prepare"] != "Host.prepareSave" {
		t.Fatal("async preparation handler was lost during serialization")
	}
	editable := output["editableCollection"].(map[string]interface{})
	if editable["selectionStatus"] != true || editable["selectionPrompt"] != "Select one row to continue." {
		t.Fatalf("editableCollection selection status metadata was not retained: %#v", editable)
	}
}

func TestWizardStepValidationRoundTrip(t *testing.T) {
	var input WizardStep
	if err := yaml.Unmarshal([]byte("id: basics\nlabel: Basics\nvalidate: Workspace.validateBasics\n"), &input); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	var output map[string]interface{}
	if err = json.Unmarshal(data, &output); err != nil {
		t.Fatal(err)
	}
	if output["validate"] != "Workspace.validateBasics" {
		t.Fatalf("lost step validation: %s", data)
	}
}

func TestMutationCommandResultState(t *testing.T) {
	var window Window
	err := yaml.Unmarshal([]byte(`dialogs:
  - id: create
    actions:
      - id: save
        mutationCommand:
          dataSourceRef: writer
          resultState: {createdId: ['0.entity.id', '0.id']}
`), &window)
	if err != nil {
		t.Fatal(err)
	}
	command := window.Dialogs[0].Actions[0].MutationCommand
	if command == nil || len(command.ResultState["createdId"]) != 2 {
		t.Fatalf("lost result mapping: %#v", command)
	}
	if err := ValidateResourceModelStructure(&window); err != nil {
		t.Fatal(err)
	}
	for _, mapping := range []map[string][]string{{"": {"0.id"}}, {"id": {}}, {"id": {"0..id"}}} {
		command.ResultState = mapping
		if err := ValidateResourceModelStructure(&window); err == nil {
			t.Fatalf("accepted invalid command result mapping %v", mapping)
		}
	}
}

func TestLeafSelectionContractRoundTrip(t *testing.T) {
	var authored TreeEditorSpec
	if err := yaml.Unmarshal([]byte("selectionPolicy:\n  bindDraft: true\n  leafSelection: {exclusiveGroupField: group, exclusiveBranchField: branch}\n"), &authored); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(authored)
	if err != nil {
		t.Fatal(err)
	}
	var compiled TreeEditorSpec
	if err := json.Unmarshal(raw, &compiled); err != nil {
		t.Fatal(err)
	}
	policy := compiled.SelectionPolicy
	if policy == nil || !policy.BindDraft || policy.InheritSelection || policy.LeafSelection == nil {
		t.Fatalf("lost the opt-in leaf policy: %s", raw)
	}
	if policy.LeafSelection.ExclusiveGroupField != "group" || policy.LeafSelection.ExclusiveBranchField != "branch" {
		t.Fatalf("lost group or branch identity: %s", raw)
	}
}

func TestLeafCycleRoundTrip(t *testing.T) {
	var authored TreeEditorSpec
	if err := yaml.Unmarshal([]byte("selectionMode: includeExclude\nselectionPolicy:\n  leafSelection: {cycleIncludeExclude: true}\n"), &authored); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(authored)
	if err != nil {
		t.Fatal(err)
	}
	var compiled TreeEditorSpec
	if err := json.Unmarshal(raw, &compiled); err != nil {
		t.Fatal(err)
	}
	if policy := compiled.SelectionPolicy; policy == nil || policy.LeafSelection == nil || !policy.LeafSelection.CycleIncludeExclude {
		t.Fatalf("lost the leaf cycle option: %s", raw)
	}
}

func TestTreeEditorDatasourceSearchContractRoundTrip(t *testing.T) {
	var authored TreeEditorSpec
	if err := yaml.Unmarshal([]byte("selectionPolicy:\n  shownActions: true\n  searchFilterField: match.term\n"), &authored); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(authored)
	if err != nil {
		t.Fatal(err)
	}
	var compiled TreeEditorSpec
	if err := json.Unmarshal(raw, &compiled); err != nil {
		t.Fatal(err)
	}
	if policy := compiled.SelectionPolicy; policy == nil || !policy.ShownActions || policy.SearchFilterField != "match.term" {
		t.Fatalf("lost the datasource search binding: %s", raw)
	}
}

func TestTreeEditorLazyChildrenContractRoundTrip(t *testing.T) {
	const source = `identityField: key.id
lazyChildren:
  dataSourceRef: children
  parentParameter: ParentID
  hasChildrenField: branch
  parameters:
    - {from: "roots:input", to: "children:parameters", location: parameters.Scope, name: Scope, required: true}
`
	var authored TreeEditorSpec
	if err := yaml.Unmarshal([]byte(source), &authored); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(authored)
	if err != nil {
		t.Fatal(err)
	}
	var compiled TreeEditorSpec
	if err := json.Unmarshal(raw, &compiled); err != nil {
		t.Fatal(err)
	}
	binding := compiled.LazyChildren
	if binding == nil || binding.DataSourceRef != "children" || binding.ParentParameter != "ParentID" ||
		binding.HasChildrenField != "branch" || len(binding.Parameters) != 1 {
		t.Fatalf("lost lazy children binding: %s", raw)
	}
	parameter := binding.Parameters[0]
	if parameter.From != "roots:input" || parameter.To != "children:parameters" ||
		parameter.Location != "parameters.Scope" || parameter.Name != "Scope" || parameter.Required == nil || !*parameter.Required {
		t.Fatalf("lost required scope parameter: %s", raw)
	}
}
