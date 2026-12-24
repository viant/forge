package window

import (
	"context"
	"testing"

	"github.com/viant/forge/backend/types"
)

func TestDialogUploadReceiptSourceBundle(t *testing.T) {
	// Synthetic input exercises the complete YAML to selected-window path.
	manifest := WindowSourceManifest{
		Version: 1, Binding: ResourceBinding{WindowKey: "files", URI: "window://example/files"},
		Files: map[string]string{
			"extension/forge/windows/files/main.yaml": `windowKey: files
resources: {dialogs: [attach], dataSources: [draft, stage]}
view: {content: {id: root}}
`,
			"extension/forge/dialogs/attach.yaml": `id: attach
title: Attach files
dataSourceRef: draft
content:
  id: body
  containers:
    - id: picker
      dataSourceRef: draft
      uploadCollection:
        multiple: true
        uploadOnSelect: true
        upload:
          commandId: upload
          dataSourceRef: stage
          reviewedScope: [{parameter: parent, source: windowForm, field: parent}]
          receiptWhen: {source: collection, field: '0.confirmed', equals: true}
          settledFormPatchSource: receipt
          settledFormPatch: Editor.attach
          settledFormPatchFields: [destination]
`,
			"extension/forge/datasources/draft.yaml": "id: draft\nbackend: {kind: inline, rows: []}\n",
			"extension/forge/datasources/stage.yaml": "id: stage\nbackend: {kind: inline, rows: []}\n",
		},
	}
	raw, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	resource, err := types.SelectWindowResource(raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	picker := resource.Window.Dialogs[0].Content.Containers[0].UploadCollection
	if picker == nil || !picker.UploadOnSelect || picker.Upload == nil {
		t.Fatalf("missing automatic upload: %#v", picker)
	}
	cmd := picker.Upload
	if len(cmd.ReviewedScope) != 1 || cmd.ReviewedScope[0].Parameter != "parent" ||
		cmd.ReceiptWhen["field"] != "0.confirmed" || cmd.SettledFormPatchSource != "receipt" ||
		cmd.SettledFormPatch != "Editor.attach" || len(cmd.SettledFormPatchFields) != 1 || cmd.SettledFormPatchFields[0] != "destination" {
		t.Fatalf("compiled upload receipt = %#v", cmd)
	}
}

func TestVerifiedReadbackSourceBundle(t *testing.T) {
	manifest := WindowSourceManifest{
		Version: 1, Binding: ResourceBinding{WindowKey: "records", URI: "window://example/records"},
		Files: map[string]string{
			"extension/forge/windows/records/main.yaml": `windowKey: records
resources: {dataSources: [updateRecords, readRecords]}
view:
  content:
    id: editor
    mutationCommand:
      commandId: update
      dataSourceRef: updateRecords
      receiptIdentity: {field: id, submittedRows: changes}
      reconcile:
        mode: refetch
        dataSourceRef: readRecords
        resultPath: '0.data'
        verify:
          idsParameter: ids
          scope:
            - field: ownerId
              parameter: {name: owner, in: windowForm, location: selectedOwner}
              passToReader: true
          fields: {description: summary}
`,
			"extension/forge/datasources/updateRecords.yaml": "id: updateRecords\nbackend: {kind: inline, rows: []}\n",
			"extension/forge/datasources/readRecords.yaml":   "id: readRecords\nbackend: {kind: inline, rows: []}\n",
		},
	}
	raw, err := CompileWindowSource(context.Background(), manifest)
	if err != nil {
		t.Fatal(err)
	}
	resource, err := types.SelectWindowResource(raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	cmd := resource.Window.View.Content.MutationCommand
	readback := cmd.Reconcile.Verify
	if cmd.Reconcile.ResultPath != "0.data" || readback.IDsParameter != "ids" || len(readback.Scope) != 1 ||
		readback.Scope[0].Parameter.Location != "selectedOwner" || !readback.Scope[0].PassToReader || readback.Fields["description"] != "summary" {
		t.Fatalf("compiled readback = %#v", readback)
	}
}
