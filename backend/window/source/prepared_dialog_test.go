package window

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/viant/forge/backend/types"
)

// Synthetic shared source. The controller is deliberately separate from the
// view, and neither the reader nor the dialog appears in the controller code.
const preparedMain = "extension/forge/windows/records/shared/main.yaml"
const preparedView = "extension/forge/windows/records/shared/content.yaml"

func preparedDialogManifest() WindowSourceManifest {
	return WindowSourceManifest{Version: 1, Binding: ResourceBinding{WindowKey: "records", URI: "window://example/records"}, Files: map[string]string{
		preparedMain: `windowKey: records
resources: {dataSources: [current, detail], dialogs: [inspect]}
actionRefs: [recordHooks, recordHooks]
view: {content: $import(content.yaml)}
`,
		preparedView: `id: root
items:
  - id: viewDetails
    type: button
    on:
      - event: onClick
        handler: window.openPreparedDialog
        args: [inspect]
        prepareRead:
          dataSourceRef: detail
          owner: {dataSourceRef: current, identityField: id, parameter: recordId}
          prepare: Sample Editor.prepare
          pendingField: waiting
          errorField: readError
`,
		"extension/forge/windows/recordHooks.js":   `({"Sample Editor":{prepare:({owner})=>({inputs:{id:owner.id},parameters:{recordId:owner.id}})}})`,
		"extension/forge/dialogs/inspect.yaml":     "id: inspect\ntitle: Inspect\ncontent: {id: body, dataSourceRef: draft}\n",
		"extension/forge/datasources/draft.yaml":   "id: draft\nbackend: {kind: inline, rows: []}\n",
		"extension/forge/datasources/current.yaml": "id: current\nbackend: {kind: inline, rows: []}\n",
		"extension/forge/datasources/detail.yaml":  "id: detail\ncardinality: object\nbackend: {kind: inline, rows: []}\n",
	}}
}

func TestPreparedDialogSourceBundle(t *testing.T) {
	m := preparedDialogManifest()
	root := t.TempDir()
	for path, code := range m.Files {
		file := filepath.Join(root, path)
		require.NoError(t, os.MkdirAll(filepath.Dir(file), 0700))
		require.NoError(t, os.WriteFile(file, []byte(code), 0600))
	}
	source, compiled, err := CaptureWindowSource(context.Background(), root, m.Binding)
	require.NoError(t, err)
	require.Equal(t, m.Files, source.Files)
	rebuilt, err := CompileWindowSource(context.Background(), source)
	require.NoError(t, err)
	require.Equal(t, compiled, rebuilt)
	for _, target := range []*types.WindowTarget{{Platform: "web", FormFactor: "desktop"}, {Platform: "ios", FormFactor: "phone"}, {Platform: "android", FormFactor: "tablet"}} {
		selected, err := types.SelectWindowResource(compiled, target)
		require.NoError(t, err)
		w := selected.Window
		require.Equal(t, 1, strings.Count(w.Actions.Code, m.Files["extension/forge/windows/recordHooks.js"]))
		action := w.View.Content.Items[0].On[0]
		require.Equal(t, "window.openPreparedDialog", action.Handler)
		require.Equal(t, []any{"inspect"}, action.Arguments)
		require.Equal(t, &types.DialogPrepareRead{DataSourceRef: "detail", Prepare: "Sample Editor.prepare", PendingField: "waiting", ErrorField: "readError", Owner: types.DialogReadOwner{DataSourceRef: "current", IdentityField: "id", Parameter: "recordId"}}, action.PrepareRead)
		refs := CollectWindowReferences(w).YAML
		require.Equal(t, map[string]bool{"current": true, "detail": true, "draft": true}, refs.DataSources)
		require.Equal(t, map[string]bool{"inspect": true}, refs.Dialogs)
	}
}

func TestPreparedDialogRejectsInvalidSources(t *testing.T) {
	for _, tc := range []struct{ name, before, after, want string }{
		{"unguarded", "window.openPreparedDialog", "window.openDialog", "prepareRead"},
		{"wrong event", "onClick", "onLoad", "onClick"},
		{"missing read", "prepareRead:", "ignored:", "prepareRead"},
		{"extra arguments", "args: [inspect]", "args: [inspect, options]", "one dialog ID"},
		{"invalid ID", "args: [inspect]", "args: [1]", "one dialog ID"},
		{"unknown dialog", "args: [inspect]", "args: [other]", "unknown dialog"},
		{"unknown reader", "dataSourceRef: detail", "dataSourceRef: missing", "unknown reader"},
		{"unknown owner", "dataSourceRef: current", "dataSourceRef: missing", "unknown owner"},
		{"same reader and owner", "dataSourceRef: detail", "dataSourceRef: current", "distinct reader"},
		{"invalid selector", "identityField: id", "identityField: parent.__proto__", "identityField"},
		{"missing parameter", ", parameter: recordId", "", "parameter"},
		{"hook", "prepare: Sample Editor.prepare", "prepare: ''", "prepare hook"},
		{"status collision", "errorField: readError", "errorField: waiting", "distinct"},
		{"scope collision", "pendingField: waiting", "pendingField: recordId", "distinct"},
		{"unsafe field", "pendingField: waiting", "pendingField: prototype", "safe"},
		{"mutation", "type: button", "type: button\n    mutationCommand: {commandId: save}", "mutation"},
		{"close", "type: button", "type: button\n    close: true", "close"},
		{"callback", "args: [inspect]", "args: [inspect]\n        onDone: Records.done", "callbacks"},
		{"fallback", "on:\n", "on:\n      - {event: onClick, handler: window.openDialog, args: [inspect]}\n", "only onClick"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			m := preparedDialogManifest()
			m.Files[preparedView] = strings.Replace(m.Files[preparedView], tc.before, tc.after, 1)
			_, err := CompileWindowSource(context.Background(), m)
			require.ErrorContains(t, err, tc.want)
		})
	}
	for _, tc := range []struct{ path, before, after, want string }{
		{preparedMain, "actionRefs: [recordHooks, recordHooks]", "", "requires controller"},
		{preparedMain, "dialogs: [inspect]", "dialogs: []", "resources.dialogs"},
		{"extension/forge/datasources/detail.yaml", "cardinality: object", "cardinality: collection", "object cardinality"},
		{"extension/forge/dialogs/inspect.yaml", ", dataSourceRef: draft", "", "requires a draft"},
		{"extension/forge/dialogs/inspect.yaml", "dataSourceRef: draft", "dataSourceRef: unknown", "unknown draft"},
		{"extension/forge/dialogs/inspect.yaml", "dataSourceRef: draft", "dataSourceRef: current", "distinct owner"},
		{"extension/forge/dialogs/inspect.yaml", "dataSourceRef: draft", "dataSourceRef: detail", "distinct owner"},
		{"extension/forge/dialogs/inspect.yaml", "id: inspect", "id: inspect\nactions: [{id: open, close: true, on: [{event: onClick, handler: window.openPreparedDialog}]}]", "footer actions"},
	} {
		t.Run(tc.want, func(t *testing.T) {
			m := preparedDialogManifest()
			m.Files[tc.path] = strings.Replace(m.Files[tc.path], tc.before, tc.after, 1)
			_, err := CompileWindowSource(context.Background(), m)
			require.ErrorContains(t, err, tc.want)
		})
	}
}

func TestPreparedDialogToolbarAndLegacyOpen(t *testing.T) {
	m := preparedDialogManifest()
	m.Files["extension/forge/dialogs/inspect.yaml"] = "id: inspect\ndataSourceRef: draft\ncontent: {id: body}\n"
	m.Files[preparedView] = `id: list
table:
  toolbar:
    items:
      - id: more
        menuItems:
          - id: open
            dataSourceRef: current
            on:
              - event: onClick
                handler: window.openPreparedDialog
                args: [inspect]
                prepareRead:
                  dataSourceRef: detail
                  owner: {dataSourceRef: current, identityField: record.id, parameter: recordId}
                  prepare: Sample Editor.prepare
      - id: ordinary
        on: [{event: onClick, handler: window.openDialog, args: [inspect, {awaitResult: true}]}]
`
	raw, err := CompileWindowSource(context.Background(), m)
	require.NoError(t, err)
	selected, err := types.SelectWindowResource(raw, nil)
	require.NoError(t, err)
	items := selected.Window.View.Content.Table.Toolbar.Items
	require.Equal(t, "record.id", items[0].MenuItems[0].On[0].PrepareRead.Owner.IdentityField)
	ordinary := items[1].On[0]
	require.Nil(t, ordinary.PrepareRead)
	require.Equal(t, []any{"inspect", map[string]any{"awaitResult": true}}, ordinary.Arguments)
	m.Files[preparedView] = strings.Replace(m.Files[preparedView], "prepare: Sample Editor.prepare", "prepare: ''", 1)
	_, err = CompileWindowSource(context.Background(), m)
	require.ErrorContains(t, err, "prepare hook")
}
