package types_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/viant/forge/backend/types"
	window "github.com/viant/forge/backend/window/source"
)

// Synthetic library metadata exercises a named dialog and the compiler's
// transitive source bindings without relying on an application window.
func TestCompileReviewedFailureHandler(t *testing.T) {
	const dialog = "extension/forge/dialogs/review.yaml"
	manifest := window.WindowSourceManifest{Version: 1, Binding: window.ResourceBinding{WindowKey: "library", URI: "window://example/library"}, Files: map[string]string{
		"extension/forge/windows/library/main.yaml": "windowKey: library\nresources: {dialogs: [review]}\nview: {content: {id: library}}\n",
		dialog: `id: review
dataSourceRef: draft
content: {id: fields}
actions:
  - id: save
    mutationCommand:
      dataSourceRef: publish
      reviewedScope: [{parameter: bookId, source: collection, dataSourceRef: books, field: '0.id'}]
      receiptWhen: {source: collection, field: '0.saved', equals: true}
      failureHandler: Library.failed
      refresh:
        - dataSourceRef: books
          bypassCache: true
          resetPageOnSuccess: true
          clearSubmittedSelection: {field: id, submittedValues: Ids}
      errorState: {status: rejected}
      indeterminateState: {status: unknown}
`,
	}}
	for _, id := range []string{"draft", "books", "publish"} {
		manifest.Files["extension/forge/datasources/"+id+".yaml"] = "id: " + id + "\nbackend: {kind: inline, rows: []}\n"
	}
	raw, err := window.CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	for _, target := range []types.WindowTarget{{Platform: "web", FormFactor: "desktop"}, {Platform: "ios", FormFactor: "phone"}, {Platform: "android", FormFactor: "phone"}} {
		t.Run(target.Platform, func(t *testing.T) {
			selected, err := types.SelectWindowResource(raw, &target)
			if err != nil {
				t.Fatal(err)
			}
			cmd := selected.Window.Dialogs[0].Actions[0].MutationCommand
			wire, err := json.Marshal(cmd)
			if err != nil || !strings.Contains(string(wire), `"failureHandler":"Library.failed"`) {
				t.Fatalf("failure handler lost: %s, %v", wire, err)
			}
			if len(cmd.Refresh) != 1 || cmd.Refresh[0].DataSourceRef != "books" || !cmd.Refresh[0].BypassCache ||
				!cmd.Refresh[0].ResetPageOnSuccess || cmd.Refresh[0].ClearSubmittedSelection == nil ||
				*cmd.Refresh[0].ClearSubmittedSelection != (types.ReceiptIdentity{Field: "id", SubmittedValues: "Ids"}) {
				t.Fatalf("submitted refresh lost: %s", wire)
			}
			if cmd.ErrorState["status"] != "rejected" || cmd.IndeterminateState["status"] != "unknown" || cmd.ReceiptWhen["field"] != "0.saved" ||
				len(cmd.ReviewedScope) != 1 || cmd.ReviewedScope[0].DataSourceRef != "books" || len(selected.DataSources) != 3 {
				t.Fatal("receipt, reviewed source or static states changed")
			}
		})
	}
	manifest.Files[dialog] = strings.Replace(manifest.Files[dialog], "Library.failed", "''", 1)
	if _, err := window.CompileWindowSource(context.Background(), manifest); err == nil || !strings.Contains(err.Error(), "failureHandler") {
		t.Fatalf("empty named action accepted: %v", err)
	}
}

func TestReviewedFailureHandlerValidation(t *testing.T) {
	for _, tc := range []struct {
		name, want string
		edit       func(*types.MutationCommand)
	}{
		{"identity and immediate refresh", "", func(c *types.MutationCommand) {
			c.Refresh = []types.RefreshSpec{{DataSourceRef: "draft"}}
		}},
		{"namespace with spaces", "", func(c *types.MutationCommand) { *c.FailureHandler = "Sample Editor.failed" }},
		{"receipt settlement", "", func(c *types.MutationCommand) {
			c.SettledFormPatch, c.SettledFormPatchSource = "Library.saved", "receipt"
			c.SettledFormPatchFields = []string{"title"}
		}},
		{"blank", "failureHandler", func(c *types.MutationCommand) { *c.FailureHandler = " " }},
		{"untrimmed", "failureHandler", func(c *types.MutationCommand) { *c.FailureHandler = " Library.failed" }},
		{"unqualified", "namespace-qualified", func(c *types.MutationCommand) { *c.FailureHandler = "closeDialog" }},
		{"missing namespace", "namespace-qualified", func(c *types.MutationCommand) { *c.FailureHandler = ".failed" }},
		{"missing action", "namespace-qualified", func(c *types.MutationCommand) { *c.FailureHandler = "Library." }},
		{"unsafe path", "namespace-qualified", func(c *types.MutationCommand) { *c.FailureHandler = "Library.__proto__.failed" }},
		{"missing scope", "reviewedScope", func(c *types.MutationCommand) { c.ReviewedScope = nil }},
		{"empty scope", "at least one", func(c *types.MutationCommand) { c.ReviewedScope = []types.ReviewedScopeMatch{} }},
		{"missing receipt", "receiptWhen or receiptIdentity", func(c *types.MutationCommand) { c.ReceiptIdentity = nil }},
		{"writer omitted", "writer datasource", func(c *types.MutationCommand) { c.DataSourceRef = "" }},
		{"writer missing", "unknown datasource", func(c *types.MutationCommand) { c.DataSourceRef = "missing" }},
		{"group", "failureHandler", func(c *types.MutationCommand) { c.Group = newGroupedCommand().Group }},
		{"before", "failureHandler", func(c *types.MutationCommand) { c.Before = newOrderedCommand().Before }},
		{"recovery", "failureHandler", func(c *types.MutationCommand) {
			c.Recovery = &types.MutationRecovery{DataSourceRef: "draft", Parameter: "requestId"}
		}},
		{"refresh writer", "distinct reader", func(c *types.MutationCommand) {
			c.Refresh = []types.RefreshSpec{{DataSourceRef: "draft"}, {DataSourceRef: "publish"}}
		}},
		{"duplicate reader", "distinct refresh readers", func(c *types.MutationCommand) {
			c.Refresh = []types.RefreshSpec{{DataSourceRef: "draft"}, {DataSourceRef: "draft"}}
		}},
		{"blank reader", "distinct reader", func(c *types.MutationCommand) { c.Refresh = []types.RefreshSpec{{DataSourceRef: " "}} }},
		{"unknown reader", "unknown reader", func(c *types.MutationCommand) { c.Refresh = []types.RefreshSpec{{DataSourceRef: "unknown"}} }},
		{"deferred refresh", "refresh.afterDialogAction", func(c *types.MutationCommand) {
			c.Refresh = []types.RefreshSpec{{DataSourceRef: "draft", AfterDialogAction: "close"}}
		}},
		{"verification", "reconcile.verify", func(c *types.MutationCommand) {
			c.Reconcile = &types.ReconcileSpec{Verify: &types.ReadbackVerification{}}
		}},
		{"unsettled fields", "requires receipt settlement", func(c *types.MutationCommand) {
			c.SettledFormPatchFields = []string{"title"}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			handler := "Library.failed"
			cmd := &types.MutationCommand{
				DataSourceRef: "publish", FailureHandler: &handler,
				ReviewedScope:   []types.ReviewedScopeMatch{{Parameter: "bookId", Source: "windowForm", Field: "bookId"}},
				ReceiptIdentity: &types.ReceiptIdentity{Field: "id", Generated: true},
			}
			tc.edit(cmd)
			err := types.ValidateResourceModels(orderedFooter(cmd))
			if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
				t.Fatalf("validation = %v, want %q", err, tc.want)
			}
		})
	}
}

func TestFailureHandlerOnlyOnRootDialogFooter(t *testing.T) {
	handler := "Library.failed"
	cmd := &types.MutationCommand{DataSourceRef: "publish", FailureHandler: &handler}
	step, cleanup, group := newOrderedCommand(), newOrderedCommand(), newGroupedCommand()
	step.Before[0].Command.FailureHandler = &handler
	cleanup.Before[0].Cleanup.FailureHandler = &handler
	group.Group[0].Command.FailureHandler = &handler
	body := orderedFooter(nil)
	body.Dialogs[0].Content = &types.Container{ID: "fields", MutationCommand: cmd}
	for name, w := range map[string]*types.Window{
		"preparation": orderedFooter(step), "cleanup": orderedFooter(cleanup), "group member": orderedFooter(group),
		"dialog body": body,
		"container":   {View: types.View{Content: &types.Container{ID: "book", MutationCommand: cmd}}},
		"button":      {View: types.View{Content: &types.Container{ID: "book", Items: []types.Item{{ID: "save", MutationCommand: cmd}}}}},
	} {
		t.Run(name, func(t *testing.T) {
			if err := types.ValidateResourceModelStructure(w); err == nil || !strings.Contains(err.Error(), "failureHandler") {
				t.Fatalf("expected root dialog footer restriction, got %v", err)
			}
		})
	}
}

func TestFailureHandlerRefreshTransport(t *testing.T) {
	handler := "Library.failed"
	cmd := &types.MutationCommand{
		DataSourceRef: "publish", FailureHandler: &handler,
		ReviewedScope:   []types.ReviewedScopeMatch{{Parameter: "bookId", Source: "windowForm", Field: "bookId"}},
		ReceiptIdentity: &types.ReceiptIdentity{Field: "id", Generated: true},
		Refresh:         []types.RefreshSpec{{DataSourceRef: "books"}},
	}
	w := orderedFooter(cmd)
	if err := types.ValidateResourceModelStructure(w); err != nil {
		t.Fatalf("reader must resolve only after source assembly: %v", err)
	}
	for _, method := range []string{"GET", "POST", "DELETE"} {
		w.DataSource["books"] = types.DataSource{Service: &types.Service{Method: method}}
		err := types.ValidateResourceModels(w)
		if method == "DELETE" {
			if err == nil || !strings.Contains(err.Error(), "reader transport") {
				t.Fatalf("mutating refresh transport accepted: %v", err)
			}
		} else if err != nil {
			t.Fatalf("%s: %v", method, err)
		}
	}
}
