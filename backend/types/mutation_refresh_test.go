package types_test

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/viant/forge/backend/types"
)

func TestReviewedRefreshValidation(t *testing.T) {
	for _, tc := range []struct {
		name, want string
		edit       func(*types.MutationCommand)
	}{
		{"reset and legacy clear", "", func(c *types.MutationCommand) { c.Refresh[0].ClearSelection = true }},
		{"submitted alone", "", func(c *types.MutationCommand) {
			c.Refresh[0] = types.RefreshSpec{DataSourceRef: "draft", ClearSubmittedSelection: &types.ReceiptIdentity{Field: "id", SubmittedValues: "Ids"}}
		}},
		{"other selection", "", func(c *types.MutationCommand) {
			c.ReviewedScope[0].Source, c.ReviewedScope[0].DataSourceRef = "selection", "stage"
		}},
		{"self selection", "reviewedScope", func(c *types.MutationCommand) {
			c.ReviewedScope[0].Source, c.ReviewedScope[0].DataSourceRef = "selection", "draft"
			c.Refresh[0].ClearSubmittedSelection = &types.ReceiptIdentity{Field: "id", SubmittedRows: "books"}
		}},
		{"both clears", "cannot be combined with clearSelection", func(c *types.MutationCommand) {
			c.Refresh[0].ClearSelection = true
			c.Refresh[0].ClearSubmittedSelection = &types.ReceiptIdentity{Field: "id", SubmittedRows: "books"}
		}},
		{"missing scope", "reviewedScope", func(c *types.MutationCommand) { c.ReviewedScope = nil }},
		{"missing receipt", "receiptWhen", func(c *types.MutationCommand) { c.ReceiptIdentity = nil }},
		{"ordered", "single writer", func(c *types.MutationCommand) { c.Before = newOrderedCommand().Before }},
		{"group", "single writer", func(c *types.MutationCommand) { c.Group = newGroupedCommand().Group }},
		{"recovery", "single writer", func(c *types.MutationCommand) {
			c.Recovery = &types.MutationRecovery{DataSourceRef: "stage", Parameter: "id"}
		}},
		{"verified", "reconcile.verify", func(c *types.MutationCommand) {
			c.Reconcile = &types.ReconcileSpec{Verify: &types.ReadbackVerification{}}
		}},
		{"deferred", "afterDialogAction", func(c *types.MutationCommand) { c.Refresh[0].AfterDialogAction = "close" }},
		{"writer", "distinct reader", func(c *types.MutationCommand) { c.Refresh[0].DataSourceRef = "publish" }},
		{"unbound", "unknown reader", func(c *types.MutationCommand) { c.Refresh[0].DataSourceRef = "missing" }},
		{"earlier duplicate", "distinct refresh readers", func(c *types.MutationCommand) {
			c.Refresh = append([]types.RefreshSpec{{DataSourceRef: "draft"}}, c.Refresh...)
		}},
		{"duplicate refetch", "duplicates reconcile", func(c *types.MutationCommand) {
			c.Reconcile = &types.ReconcileSpec{Mode: "refetch", DataSourceRef: "draft"}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cmd := &types.MutationCommand{
				DataSourceRef:   "publish",
				ReviewedScope:   []types.ReviewedScopeMatch{{Parameter: "ownerId", Source: "windowForm", Field: "ownerId"}},
				ReceiptIdentity: &types.ReceiptIdentity{Field: "id", Generated: true},
				Refresh:         []types.RefreshSpec{{DataSourceRef: "draft", ResetPageOnSuccess: true}},
			}
			tc.edit(cmd)
			err := types.ValidateResourceModels(orderedFooter(cmd))
			if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
				t.Fatalf("validation = %v, want %q", err, tc.want)
			}
		})
	}
}

func TestClearSubmittedSelectionSelectors(t *testing.T) {
	for _, tc := range []struct {
		spec  types.ReceiptIdentity
		valid bool
	}{
		{types.ReceiptIdentity{Field: "id", SubmittedValues: "body.Ids"}, true},
		{types.ReceiptIdentity{Field: "book.id", SubmittedRows: "body.books"}, true},
		{types.ReceiptIdentity{Field: "id", SubmittedRows: "body.books", SubmittedField: "book.id"}, true},
		{types.ReceiptIdentity{Field: "id"}, false},
		{types.ReceiptIdentity{Field: "id", Generated: true}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedValues: "Ids", EnvelopeField: "records"}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedRows: "books", SubmittedValues: "Ids"}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedValues: "Ids", SubmittedField: "rowId"}, false},
		{types.ReceiptIdentity{Field: "constructor", SubmittedRows: "books"}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedRows: "body..books"}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedValues: "items.prototype"}, false},
		{types.ReceiptIdentity{Field: "id", SubmittedRows: "books", SubmittedField: "key.__proto__"}, false},
	} {
		cmd := &types.MutationCommand{
			DataSourceRef: "publish",
			ReviewedScope: []types.ReviewedScopeMatch{{Parameter: "ownerId", Source: "windowForm", Field: "ownerId"}},
			ReceiptWhen:   map[string]any{"source": "collection", "field": "0.ok", "equals": true},
			Refresh:       []types.RefreshSpec{{DataSourceRef: "draft", ClearSubmittedSelection: &tc.spec}},
		}
		err := types.ValidateResourceModels(orderedFooter(cmd))
		if (err == nil) != tc.valid || err != nil && !strings.Contains(err.Error(), "clearSubmittedSelection") {
			t.Errorf("spec %+v: %v", tc.spec, err)
		}
	}
}

func TestReviewedRefreshOnlyOnRootFooter(t *testing.T) {
	for _, refresh := range []types.RefreshSpec{
		{DataSourceRef: "draft", ResetPageOnSuccess: true},
		{DataSourceRef: "draft", ClearSubmittedSelection: &types.ReceiptIdentity{Field: "id", SubmittedValues: "Ids"}},
	} {
		cmd := &types.MutationCommand{DataSourceRef: "publish", Refresh: []types.RefreshSpec{refresh}}
		body := orderedFooter(nil)
		body.Dialogs[0].Content = &types.Container{ID: "fields", MutationCommand: cmd}
		step := newOrderedCommand()
		step.Before[0].Command.Refresh = cmd.Refresh
		button := &types.Window{View: types.View{Content: &types.Container{
			ID: "editor", Items: []types.Item{{ID: "publish", MutationCommand: cmd}},
		}}}
		for _, w := range []*types.Window{body, orderedFooter(step), button} {
			if err := types.ValidateResourceModelStructure(w); err == nil || !strings.Contains(err.Error(), "root dialog footer") {
				t.Fatalf("expected root dialog footer restriction, got %v", err)
			}
		}
	}
	legacy := &types.MutationCommand{DataSourceRef: "publish", Refresh: []types.RefreshSpec{{DataSourceRef: "draft", ClearSelection: true}}}
	if err := types.ValidateResourceModels(orderedFooter(legacy)); err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(legacy.Refresh[0])
	if err != nil || string(wire) != `{"dataSourceRef":"draft","clearSelection":true}` {
		t.Fatalf("legacy wire = %s, %v", wire, err)
	}
}
