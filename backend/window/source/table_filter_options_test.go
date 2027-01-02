package window

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/viant/forge/backend/types"
)

// This synthetic window imports one table and binds one options reader for both
// fields. Only the reader is an asset. The projected column names are not.
func TestCompileTableFiltersSharingOptionSource(t *testing.T) {
	manifest := WindowSourceManifest{Version: 1, Binding: ResourceBinding{WindowKey: "inventory", URI: "window://example/inventory"}, Files: map[string]string{
		"extension/forge/windows/inventory/main.yaml": `windowKey: inventory
resources: {dataSources: [inventory, catalog_choices]}
view:
  content:
    id: inventory
    dataSourceRef: inventory
    table: $import(table.yaml)
`,
		"extension/forge/windows/inventory/table.yaml": `filterSets:
  - name: catalog
    default: true
    template:
      - id: BookId
        operator: in
        optionsDataSourceRef: catalog_choices
        optionValueField: id
        optionLabelField: title
      - id: BranchId
        operator: in
        optionsDataSourceRef: catalog_choices
        optionValueField: branch.id
        optionLabelField: branch.name
        visibleWhen: {source: authorization, field: principal.roles, contains: librarian}
`,
		"extension/forge/datasources/inventory.yaml": `id: inventory
backend: {kind: inline, rows: []}
filterSet:
  - name: inventory
    default: true
    template:
      - {id: State, type: 'string[]', operator: in, suppressSelectAll: true}
      - {id: Category, type: 'string[]', operator: in}
`,
		"extension/forge/datasources/catalog_choices.yaml": `id: catalog_choices
cardinality: collection
autoFetch: false
selectors: {data: data, dataInfo: meta}
backend: {kind: inline, rows: []}
`,
	}}
	compiled, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	for _, target := range []types.WindowTarget{{Platform: "web", FormFactor: "desktop"}, {Platform: "ios", FormFactor: "phone"}, {Platform: "android", FormFactor: "phone"}} {
		t.Run(target.Platform, func(t *testing.T) {
			selected, err := types.SelectWindowResource(compiled, &target)
			if err != nil {
				t.Fatal(err)
			}
			window := selected.Window
			if err := ValidatePublishedReferences(window); err != nil {
				t.Fatal(err)
			}
			table := window.View.Content.Table
			if table == nil || len(table.FilterSets) != 1 || len(table.FilterSets[0].Template) != 2 {
				t.Fatal("lost table filters")
			}
			fields := table.FilterSets[0].Template
			for i, want := range []struct{ id, value, label string }{{"BookId", "id", "title"}, {"BranchId", "branch.id", "branch.name"}} {
				field := fields[i]
				if field.ID != want.id || field.OptionsDataSourceRef != "catalog_choices" || field.OptionValueField != want.value || field.OptionLabelField != want.label {
					t.Fatalf("lost option binding: %+v", field)
				}
			}
			guard := fields[1].VisibleWhen
			if guard["source"] != "authorization" || guard["field"] != "principal.roles" || guard["contains"] != "librarian" {
				t.Fatalf("changed role condition: %v", guard)
			}
			choices := window.DataSource["catalog_choices"]
			if len(selected.DataSources) != 2 || window.ResourceDependencies["catalog_choices"] == "" || choices.AutoFetch == nil || *choices.AutoFetch {
				t.Fatal("expected one deferred option reader alongside inventory")
			}
			var producer types.DataSource
			if err := json.Unmarshal(selected.DataSources["catalog_choices"], &producer); err != nil {
				t.Fatal(err)
			}
			if producer.Selectors == nil || producer.Selectors.Data != "data" || producer.Selectors.DataInfo != "meta" ||
				choices.Selectors == nil || choices.Selectors.Data != "rows" || choices.Selectors.DataInfo != "dataInfo" {
				t.Fatal("changed producer or browser selectors")
			}
			var inventory types.DataSource
			if err := json.Unmarshal(selected.DataSources["inventory"], &inventory); err != nil {
				t.Fatal(err)
			}
			if len(inventory.FilterSet) != 1 || len(inventory.FilterSet[0].Template) != 2 {
				t.Fatal("lost datasource filter template")
			}
			filters := inventory.FilterSet[0].Template
			if !filters[0].SuppressSelectAll || filters[1].SuppressSelectAll {
				t.Fatalf("changed Select all opt-in after source compilation and JSON round-trip: %+v", filters)
			}
			if strings.Count(string(selected.DataSources["inventory"]), `"suppressSelectAll"`) != 1 {
				t.Fatal("default filter serialized the opt-in")
			}
			delete(window.DataSource, "catalog_choices")
			if err := ValidatePublishedReferences(window); err == nil || !strings.Contains(err.Error(), "datasource: catalog_choices") {
				t.Fatalf("detached option reader should fail publication: %v", err)
			}
		})
	}
}
