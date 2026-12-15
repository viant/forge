package types_test

import (
	"context"
	"encoding/json"
	"github.com/viant/forge/backend/types"
	"github.com/viant/forge/backend/window/source"
	"strings"
	"testing"
)

// Synthetic source with two callers sharing the same picker.
func TestLookupMultipleIsScopedToTheAuthoredItem(t *testing.T) {
	raw, err := window.CompileWindowSource(context.Background(), window.WindowSourceManifest{
		Version: 1, Binding: window.ResourceBinding{WindowKey: "example", URI: "window://example/example"},
		Files: map[string]string{
			"extension/forge/windows/example/main.yaml": `windowKey: example
resources: {dialogs: [choices]}
view:
  content:
    id: form
    items:
      - id: many
        type: lookup
        scope: noop
        lookup: {dialogId: choices, multiple: true}
        on: [{event: onLookup, handler: Sample.accept}]
      - id: one
        type: lookup
        lookup: {dialogId: choices}
`,
			"extension/forge/dialogs/choices.yaml": "id: choices\ncontent: {id: items}\n",
		}})
	if err != nil {
		t.Fatal(err)
	}
	selected, err := types.SelectWindowResource(raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	items := selected.Window.View.Content.Items
	if len(items) != 2 || items[0].Lookup == nil || items[1].Lookup == nil || !items[0].Lookup.Multiple || items[1].Lookup.Multiple {
		t.Fatal("lookup multiplicity lost or shared")
	}
	serialized, err := json.Marshal(items[1].Lookup)
	if err != nil || strings.Contains(string(serialized), "multiple") {
		t.Fatalf("legacy lookup changed: %s %v", serialized, err)
	}
}
