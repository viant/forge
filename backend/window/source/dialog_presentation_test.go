package window

import (
	"context"
	"testing"

	"github.com/viant/forge/backend/types"
)

func TestAuthoredDialogKeepsDrawerPresentation(t *testing.T) {
	// Synthetic authored metadata exercises both the new and legacy dialog paths.
	manifest := WindowSourceManifest{
		Version: 1,
		Binding: ResourceBinding{WindowKey: "example", URI: "window://example/example"},
		Files: map[string]string{
			"extension/forge/windows/example/main.yaml": `windowKey: example
resources: {dialogs: [edit, inspect]}
view: {content: {id: root}}
`,
			"extension/forge/dialogs/edit.yaml": `id: edit
title: Edit record
properties:
  presentation: action-drawer
  drawerSize: wide
  portalClassName: example-editor-portal
content: {id: editor}
`,
			"extension/forge/dialogs/inspect.yaml": `id: inspect
title: Inspect record
properties: {searchable: false}
content: {id: inspector}
`,
		},
	}
	compiled, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	for _, formFactor := range []string{"desktop", "phone"} {
		selected, err := types.SelectWindowResource(compiled, &types.WindowTarget{Platform: "web", FormFactor: formFactor, Surface: "browser"})
		if err != nil {
			t.Fatal(err)
		}
		dialogs := make(map[string]*types.DialogProperties)
		for _, dialog := range selected.Window.Dialogs {
			dialogs[dialog.Id] = dialog.Properties
		}
		edit, inspect := dialogs["edit"], dialogs["inspect"]
		if edit == nil || edit.Presentation != "action-drawer" || edit.DrawerSize != "wide" || edit.PortalClassName != "example-editor-portal" {
			t.Fatalf("%s: published editor lost drawer metadata: %+v", formFactor, edit)
		}
		if inspect == nil || inspect.Presentation != "" || inspect.DrawerSize != "" || inspect.PortalClassName != "" ||
			inspect.Searchable == nil || *inspect.Searchable {
			t.Fatalf("%s: ordinary dialog metadata changed: %+v", formFactor, inspect)
		}
	}
}
