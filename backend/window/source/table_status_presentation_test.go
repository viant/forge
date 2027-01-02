package window

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/viant/forge/backend/types"
)

func TestCompileTableStatusPresentation(t *testing.T) {
	manifest := WindowSourceManifest{
		Version: 1,
		Binding: ResourceBinding{WindowKey: "catalog", URI: "window://example/catalog"},
		Files: map[string]string{
			"extension/forge/windows/catalog/main.yaml": `windowKey: catalog
view:
  content:
    id: catalog
    table:
      columns:
        - {id: automatic, name: Original Status}
        - id: plain
          name: Access Status
          statusPresentation: text
          badge: {field: plain, appearance: status, valueMap: {Available: Available}}
        - {id: explicit, name: Availability, statusPresentation: chip}
`,
		},
	}
	compiled, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	selected, err := types.SelectWindowResource(compiled, &types.WindowTarget{Platform: "web", FormFactor: "desktop"})
	if err != nil {
		t.Fatal(err)
	}
	columns := selected.Window.View.Content.Table.Columns
	if len(columns) != 3 || columns[0].StatusPresentation != "" || columns[1].StatusPresentation != "text" || columns[2].StatusPresentation != "chip" {
		t.Fatalf("status presentation lost or default changed: %+v", columns)
	}
	if columns[1].Badge == nil || columns[1].Badge.Appearance != "status" {
		t.Fatal("explicit badge lost when automatic chip presentation is off")
	}
	encoded, err := json.Marshal(columns)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(encoded), `"statusPresentation"`) != 2 {
		t.Fatalf("unexpected status presentations in browser metadata: %s", encoded)
	}
}
