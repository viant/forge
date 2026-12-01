package window

import (
	"context"
	"encoding/json"
	"github.com/viant/forge/backend/types"
	"testing"
)

// Synthetic source goes through the same compiler used by native authoring.
// Theme selection must not be required to retain these existing renderer fields.
func TestCommonTableBindingsSurviveSourceCompilation(t *testing.T) {
	manifest := WindowSourceManifest{Version: 1, Binding: ResourceBinding{WindowKey: "records", URI: "window://example/records"}, Files: map[string]string{
		"extension/forge/windows/records/main.yaml": `windowKey: records
resources: {dataSources: [rows]}
view:
  content:
    id: list
    dataSourceRef: rows
    editableCollection:
      operations: [{id: save, handler: Records.save}, {id: reset, handler: Records.reset}]
    table:
      title: Records
      presentation: list-page
      filterSets:
        - name: quick
          default: true
          template: [{id: name, field: name, operator: contains, options: []}]
      operationToolbar:
        primary: create
        menu: {label: Actions, operations: [upload]}
        editReview: {apply: save, revert: reset, countField: changedCells, phaseField: savePhase}
      columns:
        - {id: id, name: ID, displayName: Record ID}
        - {id: status, name: Status, badge: {field: status, appearance: status}}
      toolbar:
        items:
          - {id: create, label: New record, variant: primary}
          - {id: reset, label: Revert all, variant: ghost}
          - {id: period, type: dateRangePreset, minWidth: 300}
          - {id: actions, label: Actions, menuItems: [{id: export, label: Export, type: tableExport}]}
          - {id: exportOwner, label: Actions, menuItems: []}
          - {id: viewControl, type: select, dataField: viewMode, field: viewMode, scope: windowForm, options: [{value: all}, {value: starred}]}
`,
		"extension/forge/datasources/rows.yaml": "id: rows\nuniqueKey: [{field: id}]\nbackend: {kind: inline, rows: []}\n",
	}}
	compiled, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	selected, err := types.SelectWindowResource(compiled, nil)
	if err != nil {
		t.Fatal(err)
	}
	table := selected.Window.View.Content.Table
	if table.Title != "Records" || len(table.FilterSets) != 1 || table.FilterSets[0].Template[0].ID != "name" {
		t.Fatal("title/filter configuration lost")
	}
	review := table.OperationToolbar["editReview"].(map[string]interface{})
	if review["phaseField"] != "savePhase" || review["countField"] != "changedCells" {
		t.Fatal("existing review lifecycle bindings lost")
	}
	if table.Columns[0].DisplayName != "Record ID" || table.Columns[1].Badge.Appearance != "status" {
		t.Fatal("column presentation lost")
	}
	if table.Toolbar.Items[0].Variant != "primary" || table.Toolbar.Items[1].Variant != "ghost" || table.Toolbar.Items[2].MinWidth == nil || len(table.Toolbar.Items[3].MenuItems) != 1 {
		t.Fatal("toolbar presentation lost")
	}
	if table.Toolbar.Items[5].DataField != "viewMode" {
		t.Fatal("canonical select binding lost")
	}
	if table.Toolbar.Items[4].MenuItems == nil || table.FilterSets[0].Template[0].Options == nil {
		t.Fatal("explicit empty menu/option declarations lost")
	}
	raw, err := json.Marshal(table)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]interface{}
	if err = json.Unmarshal(raw, &wire); err != nil {
		t.Fatal(err)
	}
	items := wire["toolbar"].(map[string]interface{})["items"].([]interface{})
	viewControl := items[5].(map[string]interface{})
	if viewControl["field"] != "viewMode" || viewControl["dataField"] != "viewMode" {
		t.Fatal("source compilation must preserve the existing select field alias alongside its canonical binding")
	}
	var roundtrip types.Table
	if err = json.Unmarshal(raw, &roundtrip); err != nil {
		t.Fatal(err)
	}
	if roundtrip.Toolbar.Items[5].DataField != "viewMode" || roundtrip.Toolbar.Items[5].Field != "viewMode" {
		t.Fatal("JSON roundtrip lost canonical select binding or its existing field alias")
	}
	if roundtrip.OperationToolbar == nil || roundtrip.Columns[1].Badge.Appearance != "status" || roundtrip.Toolbar.Items[4].MenuItems == nil || roundtrip.FilterSets[0].Template[0].Options == nil {
		t.Fatal("JSON roundtrip lost common bindings")
	}
}
