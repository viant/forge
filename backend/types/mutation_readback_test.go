package types_test

import (
	"strings"
	"testing"

	"github.com/viant/forge/backend/types"
)

func TestReceiptSettledFormPatchConfiguration(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*types.MutationCommand)
		want   string
	}{
		{"confirmed receipt", func(*types.MutationCommand) {}, ""},
		{"no watched fields", func(c *types.MutationCommand) { c.SettledFormPatchFields = nil }, ""},
		{"missing receipt", func(c *types.MutationCommand) { c.ReceiptWhen = nil }, "explicit receipt check"},
		{"missing hook", func(c *types.MutationCommand) { c.SettledFormPatch = "" }, "named settledFormPatch"},
		{"duplicate watched field", func(c *types.MutationCommand) { c.SettledFormPatchFields = []string{"file", "file"} }, "distinct"},
		{"unsafe watched field", func(c *types.MutationCommand) { c.SettledFormPatchFields = []string{"file.data"} }, "top-level"},
		{"unspecified source", func(c *types.MutationCommand) { c.SettledFormPatchSource = ""; c.SettledFormPatch = "" }, "requires receipt settlement"},
		{"unknown source", func(c *types.MutationCommand) { c.SettledFormPatchSource = "draft" }, "must be receipt"},
		{"verified readback conflict", func(c *types.MutationCommand) {
			c.Reconcile = &types.ReconcileSpec{Verify: &types.ReadbackVerification{}}
		}, "explicit receipt check"},
	} {
		t.Run(test.name, func(t *testing.T) {
			command := &types.MutationCommand{
				CommandID: "store", DataSourceRef: "publish", SettledFormPatch: "Editor.settle",
				SettledFormPatchSource: "receipt", SettledFormPatchFields: []string{"file", "url"},
				ReceiptWhen: map[string]interface{}{"source": "collection", "field": "0.status", "equals": "completed"},
			}
			test.change(command)
			err := types.ValidateResourceModels(orderedFooter(command))
			if test.want == "" && err != nil || test.want != "" && (err == nil || !strings.Contains(err.Error(), test.want)) {
				t.Fatalf("validation error = %v, want %q", err, test.want)
			}
			if test.want == "" {
				window := orderedFooter(command)
				window.Dialogs[0].Actions = nil
				window.Dialogs[0].Content = &types.Container{Containers: []types.Container{{ID: "store", MutationCommand: command}}}
				if err := types.ValidateResourceModels(window); err != nil {
					t.Fatalf("nested dialog command: %v", err)
				}
				window.View.Content = window.Dialogs[0].Content
				window.Dialogs = nil
				if err := types.ValidateResourceModels(window); err == nil || !strings.Contains(err.Error(), "dialog receipt command") {
					t.Fatalf("outside a dialog: %v", err)
				}
			}
		})
	}
}

func TestUploadDialogReceipt(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*types.MutationCommand)
		want string
	}{
		{"reviewed upload", nil, ""},
		{"missing receipt", func(c *types.MutationCommand) { c.ReceiptWhen = nil }, "explicit receipt check"},
		{"invalid scope", func(c *types.MutationCommand) { c.ReviewedScope[0].Field = "" }, "safe parameter"},
		{"unreviewed mode", func(c *types.MutationCommand) {
			c.SettledFormPatchSource, c.SettledFormPatch = "", ""
		}, "dialog receipt command"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			command := &types.MutationCommand{
				CommandID: "upload", DataSourceRef: "stage",
				ReviewedScope:          []types.ReviewedScopeMatch{{Parameter: "id", Source: "windowForm", Field: "id"}},
				SettledFormPatchSource: "receipt", SettledFormPatch: "Editor.received",
				ReceiptWhen: map[string]interface{}{"source": "collection", "field": "0.confirmed", "equals": true},
			}
			if tc.edit != nil {
				tc.edit(command)
			}
			window := orderedFooter(nil)
			window.Dialogs[0].Actions = nil
			window.Dialogs[0].Content = &types.Container{Containers: []types.Container{{
				ID:               "picker",
				UploadCollection: &types.UploadCollectionSpec{Upload: command, UploadOnSelect: true},
			}}}
			err := types.ValidateResourceModels(window)
			if tc.want != "" {
				if err == nil || !strings.Contains(err.Error(), tc.want) {
					t.Fatalf("expected %q, got %v", tc.want, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			window.View.Content = window.Dialogs[0].Content
			window.Dialogs = nil
			if err := types.ValidateResourceModels(window); err == nil || !strings.Contains(err.Error(), "dialog receipt command") {
				t.Fatalf("outside a dialog: %v", err)
			}
		})
	}
}

func TestVerifiedReadbackConfiguration(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*types.MutationCommand)
		want   string
	}{
		{"scoped update", func(*types.MutationCommand) {}, ""},
		{"optional envelope", func(c *types.MutationCommand) {
			c.ReceiptIdentity.EnvelopeField = "records"
			c.Reconcile.ResultPath = ""
		}, ""},
		{"ambiguous envelope path", func(c *types.MutationCommand) { c.ReceiptIdentity.EnvelopeField = "records" }, "resultPath"},
		{"unsafe envelope name", func(c *types.MutationCommand) { c.ReceiptIdentity.EnvelopeField = "__proto__" }, "envelopeField"},
		{"identity claims envelope", func(c *types.MutationCommand) { c.ReceiptIdentity.EnvelopeField = "id" }, "envelopeField"},
		{"settled dialog projection", func(c *types.MutationCommand) { c.SettledFormPatch = "Editor.settled" }, ""},
		{"unverified projection", func(c *types.MutationCommand) { c.SettledFormPatch = "Editor.settled"; c.Reconcile.Verify = nil }, "verified readback"},
		{"blank projection", func(c *types.MutationCommand) { c.SettledFormPatch = " " }, "named handler"},
		{"generated identity", func(c *types.MutationCommand) {
			c.ReceiptIdentity = &types.ReceiptIdentity{Field: "id", Generated: true}
			c.Reconcile.Verify.SubmittedRows = "records"
		}, ""},
		{"scalar IDs only", func(c *types.MutationCommand) {
			c.ReceiptIdentity = &types.ReceiptIdentity{Field: "id", SubmittedValues: "keys"}
			c.Reconcile.Verify.Fields = nil
		}, ""},
		{"missing receipt", func(c *types.MutationCommand) { c.ReceiptIdentity = nil }, "receiptIdentity"},
		{"writer read", func(c *types.MutationCommand) { c.Reconcile.DataSourceRef = "publish" }, "distinct writer and reader"},
		{"missing reader", func(c *types.MutationCommand) { c.Reconcile.DataSourceRef = "absent" }, "unknown reader"},
		{"writer as refresh", func(c *types.MutationCommand) { c.Refresh = []types.RefreshSpec{{DataSourceRef: "publish"}} }, "refresh datasource"},
		{"duplicate read", func(c *types.MutationCommand) { c.Refresh = []types.RefreshSpec{{DataSourceRef: "draft"}} }, "refresh datasource"},
		{"unsafe receipt path", func(c *types.MutationCommand) { c.Reconcile.ResultPath = "constructor.rows" }, "invalid selector"},
		{"no scope", func(c *types.MutationCommand) { c.Reconcile.Verify.Scope = nil }, "scope binding"},
		{"missing binding", func(c *types.MutationCommand) { c.Reconcile.Verify.Scope[0].Parameter = nil }, "reader field and a parameter"},
		{"parameter collision", func(c *types.MutationCommand) { c.Reconcile.Verify.Scope[0].Parameter.Name = "keys" }, "distinct parameter name"},
		{"invalid field", func(c *types.MutationCommand) { c.Reconcile.Verify.Fields["title"] = "__proto__.caption" }, "invalid submitted or reader selector"},
		{"contradictory update rows", func(c *types.MutationCommand) { c.Reconcile.Verify.SubmittedRows = "other" }, "match receiptIdentity"},
		{"scalar IDs with fields", func(c *types.MutationCommand) {
			c.ReceiptIdentity = &types.ReceiptIdentity{Field: "id", SubmittedValues: "keys"}
		}, "requires submittedRows"},
		{"wrong mode", func(c *types.MutationCommand) { c.Reconcile.Mode = "merge" }, "refetch mode"},
		{"preparation writer as reader", func(c *types.MutationCommand) {
			c.Before = newOrderedCommand().Before
			c.Reconcile.DataSourceRef = "stage"
		}, "preparation or cleanup writer"},
	} {
		t.Run(test.name, func(t *testing.T) {
			command := &types.MutationCommand{
				DataSourceRef:   "publish",
				ReceiptIdentity: &types.ReceiptIdentity{Field: "id", SubmittedRows: "records"},
				Reconcile: &types.ReconcileSpec{Mode: "refetch", DataSourceRef: "draft", ResultPath: "0.data", Verify: &types.ReadbackVerification{
					IDsParameter: "keys", Fields: map[string]string{"caption": "title"},
					Scope: []types.ReadbackScope{{Field: "owner", Parameter: &types.Parameter{Name: "ownerId", In: "windowForm", Location: "currentOwner"}, PassToReader: true}},
				}},
			}
			test.change(command)
			err := types.ValidateResourceModels(orderedFooter(command))
			if test.want == "" {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("got %v, expected %q", err, test.want)
			}
		})
	}
}

func TestMutationRecoveryConfiguration(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*types.MutationCommand, *types.Window)
		want   string
	}{
		{"valid", func(*types.MutationCommand, *types.Window) {}, ""},
		{"writer", func(c *types.MutationCommand, _ *types.Window) { c.Recovery.DataSourceRef = "publish" }, "distinct reader"},
		{"unsafe parameter", func(c *types.MutationCommand, _ *types.Window) { c.Recovery.Parameter = "nested.id" }, "correlation parameter"},
		{"missing reader", func(c *types.MutationCommand, _ *types.Window) { c.Recovery.DataSourceRef = "absent" }, "unknown datasource"},
		{"missing reviewed scope", func(c *types.MutationCommand, _ *types.Window) { c.ReviewedScope = nil }, "reviewed receipt settlement"},
		{"mutating verb", func(_ *types.MutationCommand, w *types.Window) {
			reader := w.DataSource["session"]
			reader.Service.Method = "DELETE"
		}, "read transport"},
	} {
		t.Run(test.name, func(t *testing.T) {
			command := &types.MutationCommand{
				CommandID: "store", DataSourceRef: "publish", SettledFormPatch: "Editor.settle", SettledFormPatchSource: "receipt",
				ReceiptWhen:   map[string]interface{}{"source": "collection", "field": "0.status", "equals": "completed"},
				ReviewedScope: []types.ReviewedScopeMatch{{Parameter: "project", Source: "windowForm", Field: "project"}},
				Recovery:      &types.MutationRecovery{DataSourceRef: "session", Parameter: "RequestId"},
			}
			window := orderedFooter(command)
			window.DataSource["session"] = types.DataSource{Service: &types.Service{Method: "GET"}}
			test.change(command, window)
			err := types.ValidateResourceModels(window)
			if test.want == "" && err != nil || test.want != "" && (err == nil || !strings.Contains(err.Error(), test.want)) {
				t.Fatalf("validation error = %v, want %q", err, test.want)
			}
		})
	}
}

func TestVerifiedReadbackRejectsMutationHTTPMethod(t *testing.T) {
	command := &types.MutationCommand{
		DataSourceRef: "publish", ReceiptIdentity: &types.ReceiptIdentity{Field: "id", Generated: true},
		Reconcile: &types.ReconcileSpec{Mode: "refetch", DataSourceRef: "draft", Verify: &types.ReadbackVerification{
			IDsParameter: "keys", Scope: []types.ReadbackScope{{Field: "owner", Parameter: &types.Parameter{Name: "owner", In: "windowForm", Location: "owner"}}},
		}},
	}
	window := orderedFooter(command)
	window.DataSource["draft"] = types.DataSource{Service: &types.Service{Method: "DELETE", URI: "/records"}}
	if err := types.ValidateResourceModels(window); err == nil || !strings.Contains(err.Error(), "read transport") {
		t.Fatalf("verification reader with DELETE method: %v", err)
	}
}

func TestVerifiedRefreshRequiresClosingFooter(t *testing.T) {
	for _, test := range []struct {
		name string
		edit func(*types.Window, *types.MutationCommand)
		want string
	}{
		{"verified footer", func(*types.Window, *types.MutationCommand) {}, ""},
		{"unverified", func(_ *types.Window, c *types.MutationCommand) { c.Reconcile.Verify = nil }, "verified readback"},
		{"unreviewed", func(_ *types.Window, c *types.MutationCommand) { c.ReviewedScope = nil }, "reviewedScope"},
		{"unknown reader", func(w *types.Window, _ *types.MutationCommand) { delete(w.DataSource, "roster") }, "unknown datasource"},
		{"wrong footer", func(w *types.Window, _ *types.MutationCommand) { w.Dialogs[0].Actions[1].Close = false }, "separate closing footer"},
		{"selection reset", func(_ *types.Window, c *types.MutationCommand) { c.Refresh[0].ClearSelection = true }, "without clearing selection"},
	} {
		t.Run(test.name, func(t *testing.T) {
			command := &types.MutationCommand{
				DataSourceRef:   "publish",
				ReceiptIdentity: &types.ReceiptIdentity{Field: "id", Generated: true},
				ReviewedScope:   []types.ReviewedScopeMatch{{Parameter: "owner", Source: "windowForm", Field: "owner"}},
				Refresh:         []types.RefreshSpec{{DataSourceRef: "roster", AfterDialogAction: "done"}},
				Reconcile: &types.ReconcileSpec{Mode: "refetch", DataSourceRef: "draft", Verify: &types.ReadbackVerification{
					IDsParameter: "ids", Scope: []types.ReadbackScope{{Field: "owner", Parameter: &types.Parameter{Name: "owner", In: "windowForm", Location: "owner"}}},
				}},
			}
			window := orderedFooter(command)
			window.DataSource["roster"] = types.DataSource{}
			window.Dialogs[0].Actions = append(window.Dialogs[0].Actions, types.Item{ID: "done", Close: true})
			test.edit(window, command)
			err := types.ValidateResourceModels(window)
			if test.want == "" {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("got %v, expected %q", err, test.want)
			}
		})
	}
}
