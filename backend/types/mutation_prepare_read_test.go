package types

import (
	"encoding/json"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func TestMutationPrepareRead(t *testing.T) {
	const definition = `dataSourceRef: save
prepare: Editor.prepare
prepareRead:
  dataSourceRef: records
  parameters:
    - {name: Id, from: 'draft:form', location: reviewedIds, to: 'records:parameters'}
`
	window := &Window{DataSource: map[string]DataSource{"records": {}, "save": {}}}
	for _, tc := range []struct {
		name  string
		edit  func(*MutationCommand)
		valid bool
	}{
		{"valid", func(*MutationCommand) {}, true},
		{"missing reader", func(c *MutationCommand) { c.PrepareRead.DataSourceRef = "missing" }, false},
		{"same reader and writer", func(c *MutationCommand) { c.PrepareRead.DataSourceRef = "save" }, false},
		{"no hook", func(c *MutationCommand) { c.Prepare = "" }, false},
		{"duplicate binding", func(c *MutationCommand) {
			c.PrepareRead.Parameters = append(c.PrepareRead.Parameters, c.PrepareRead.Parameters[0])
		}, false},
		{"outbound binding", func(c *MutationCommand) { c.PrepareRead.Parameters[0].Direction = "out" }, false},
		{"wrong destination", func(c *MutationCommand) { c.PrepareRead.Parameters[0].To = "save:parameters" }, false},
		{"ordered parent", func(c *MutationCommand) { c.Before = []MutationPreparationStep{{}} }, false},
		{"group", func(c *MutationCommand) { c.Group = []MutationGroupMember{{}} }, false},
		{"recovery", func(c *MutationCommand) { c.Recovery = &MutationRecovery{} }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var command MutationCommand
			if err := yaml.Unmarshal([]byte(definition), &command); err != nil {
				t.Fatal(err)
			}
			tc.edit(&command)
			err := validatePreparationSteps(window, "dialog", "apply", &command, true)
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%v, error=%v", tc.valid, err)
			}
			if !tc.valid {
				return
			}
			wire, err := json.Marshal(command)
			if err != nil || !strings.Contains(string(wire), `"prepareRead":{"dataSourceRef":"records"`) {
				t.Fatalf("prepareRead not encoded: %s, %v", wire, err)
			}
		})
	}
}

func TestNamedMutationPrepareReadChecks(t *testing.T) {
	const definition = `dataSourceRef: save
prepare: Editor.prepare
prepareRead:
  checks:
    - name: records
      dataSourceRef: read
      parameters:
        - {name: Id, from: 'draft:form', location: ids, to: 'read:parameters'}
    - name: policy
      dataSourceRef: readPolicy
`
	window := &Window{DataSource: map[string]DataSource{"read": {}, "readPolicy": {}, "save": {}}}
	for _, tc := range []struct {
		name string
		edit func(*MutationPrepareRead)
		want bool
	}{
		{"valid", func(*MutationPrepareRead) {}, true},
		{"empty", func(r *MutationPrepareRead) { r.Checks = []MutationPrepareReadCheck{} }, false},
		{"duplicate name", func(r *MutationPrepareRead) { r.Checks[1].Name = r.Checks[0].Name }, false},
		{"unsafe name", func(r *MutationPrepareRead) { r.Checks[0].Name = "__proto__" }, false},
		{"nested name", func(r *MutationPrepareRead) { r.Checks[0].Name = "scope.records" }, false},
		{"terminal target", func(r *MutationPrepareRead) { r.Checks[1].DataSourceRef = "save" }, false},
		{"missing reader", func(r *MutationPrepareRead) { r.Checks[1].DataSourceRef = "other" }, false},
		{"mixed forms", func(r *MutationPrepareRead) { r.DataSourceRef = "read" }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var command MutationCommand
			if err := yaml.Unmarshal([]byte(definition), &command); err != nil {
				t.Fatal(err)
			}
			tc.edit(command.PrepareRead)
			if err := validatePreparationSteps(window, "dialog", "apply", &command, true); (err == nil) != tc.want {
				t.Fatalf("valid=%v, error=%v", tc.want, err)
			}
			if tc.want {
				wire, err := json.Marshal(command)
				if err != nil || !strings.Contains(string(wire), `"prepareRead":{"checks":[{"name":"records","dataSourceRef":"read"`) {
					t.Fatalf("prepareRead checks not encoded: %s, %v", wire, err)
				}
			}
		})
	}
}
