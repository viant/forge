package types

import (
	"fmt"
	"strings"
)

// DialogPrepareRead configures window.openPreparedDialog. The synchronous
// prepare hook maps {context, owner} to reader inputs and dialog parameters.
// The framework owns the read and opens the dialog only for the current owner.
type DialogPrepareRead struct {
	DataSourceRef string          `json:"dataSourceRef" yaml:"dataSourceRef"`
	Owner         DialogReadOwner `json:"owner" yaml:"owner"`
	Prepare       string          `json:"prepare" yaml:"prepare"`
	PendingField  string          `json:"pendingField,omitempty" yaml:"pendingField,omitempty"`
	ErrorField    string          `json:"errorField,omitempty" yaml:"errorField,omitempty"`
}

type DialogReadOwner struct {
	DataSourceRef string `json:"dataSourceRef" yaml:"dataSourceRef"`
	IdentityField string `json:"identityField" yaml:"identityField"`
	// Parameter names the matching windowForm field and dialog parameter.
	Parameter string `json:"parameter" yaml:"parameter"`
}

const openPreparedDialog = "window.openPreparedDialog"

func hasPreparedDialog(actions []*Execute) bool {
	for _, action := range actions {
		if action != nil && (action.PrepareRead != nil || action.Handler == openPreparedDialog) {
			return true
		}
	}
	return false
}

func (item *Item) hasPreparedDialog() bool {
	if item == nil {
		return false
	}
	if hasPreparedDialog(item.On) || (item.MenuItemsFrom != nil && hasPreparedDialog(item.MenuItemsFrom.On)) {
		return true
	}
	for i := range item.MenuItems {
		if item.MenuItems[i].hasPreparedDialog() {
			return true
		}
	}
	return false
}

func (t *Toolbar) hasPreparedDialog() bool {
	if t != nil {
		for i := range t.Items {
			if t.Items[i].hasPreparedDialog() {
				return true
			}
		}
	}
	return false
}

func (v *resourceModelValidation) validateDialogActions(c *Container) error {
	if hasPreparedDialog(c.On) || (c.Table != nil && hasPreparedDialog(c.Table.On)) ||
		(c.Chart != nil && hasPreparedDialog(c.Chart.On)) || (c.Chat != nil && (hasPreparedDialog(c.Chat.On) || c.Chat.Toolbar.hasPreparedDialog())) ||
		(c.Terminal != nil && c.Terminal.Toolbar.hasPreparedDialog()) || (c.Repeat != nil && c.Repeat.Item.hasPreparedDialog()) ||
		(c.Editor != nil && hasPreparedDialog(c.Editor.On)) || (c.HostContent != nil && hasPreparedDialog(c.HostContent.On)) ||
		(c.FileBrowser != nil && hasPreparedDialog(c.FileBrowser.On)) || (c.TreeBrowser != nil && hasPreparedDialog(c.TreeBrowser.On)) ||
		(c.SchemaBasedForm != nil && hasPreparedDialog(c.SchemaBasedForm.On)) {
		return fmt.Errorf("window.openPreparedDialog requires a button or toolbar item")
	}
	if editor := c.ParameterEditor; editor != nil {
		for _, field := range editor.Fields {
			if field.hasPreparedDialog() {
				return fmt.Errorf("window.openPreparedDialog cannot be used on a parameter field")
			}
		}
		for _, section := range editor.Sections {
			for _, field := range section.Fields {
				if field.hasPreparedDialog() {
					return fmt.Errorf("window.openPreparedDialog cannot be used on a parameter field")
				}
			}
		}
	}
	if err := v.validateDialogItems(c.Items, false); err != nil {
		return err
	}
	if c.Toolbar != nil {
		if err := v.validateDialogItems(c.Toolbar.Items, true); err != nil {
			return err
		}
	}
	if c.QueryToolbar != nil {
		if err := v.validateDialogItems(c.QueryToolbar.Items, true); err != nil {
			return err
		}
	}
	if c.Table != nil && c.Table.Toolbar != nil {
		if err := v.validateDialogItems(c.Table.Toolbar.Items, true); err != nil {
			return err
		}
	}
	return nil
}

func (v *resourceModelValidation) validateDialogItems(items []Item, toolbar bool) error {
	for i := range items {
		item := &items[i]
		if item.MutationCommand != nil {
			if option := item.MutationCommand.reviewedFooterOption(); option != "" {
				return fmt.Errorf("item %s: %s requires a root dialog footer command", item.ID, option)
			}
		}
		if item.MenuItemsFrom != nil && hasPreparedDialog(item.MenuItemsFrom.On) {
			return fmt.Errorf("item %s: window.openPreparedDialog requires a literal dialog argument", item.ID)
		}
		if len(item.MenuItems) > 0 {
			if err := v.validateDialogItems(item.MenuItems, toolbar); err != nil {
				return err
			}
		}
		var prepared *Execute
		clicks := 0
		for _, action := range item.On {
			if action == nil {
				continue
			}
			if action.Event == "onClick" {
				clicks++
			}
			if action.Handler != openPreparedDialog && action.PrepareRead == nil {
				continue
			}
			if prepared != nil {
				return fmt.Errorf("item %s: only one window.openPreparedDialog action is allowed", item.ID)
			}
			prepared = action
		}
		if prepared != nil {
			if (!toolbar && item.Type != "button" && item.Widget != "button") || item.MutationCommand != nil || item.Close || item.Link != nil || item.Lookup != nil {
				return fmt.Errorf("item %s: window.openPreparedDialog requires a button or toolbar item without a mutation, close, link or lookup", item.ID)
			}
			if clicks > 1 {
				return fmt.Errorf("item %s: window.openPreparedDialog must be the only onClick action", item.ID)
			}
			if err := v.validatePreparedDialog("item "+item.ID, prepared); err != nil {
				return err
			}
		}
	}
	return nil
}

func (v *resourceModelValidation) validatePreparedDialog(owner string, action *Execute) error {
	read := action.PrepareRead
	if action.Handler != openPreparedDialog || action.Event != "onClick" || read == nil {
		return fmt.Errorf("%s: prepareRead requires onClick with window.openPreparedDialog", owner)
	}
	if action.Async || len(action.Parameters) != 0 || len(action.State) != 0 || action.Init != "" ||
		action.OnError != "" || action.OnDone != "" || action.OnSuccess != "" {
		return fmt.Errorf("%s: window.openPreparedDialog cannot combine with async, execution parameters, state or callbacks", owner)
	}
	var id string
	if len(action.Arguments) == 1 {
		id, _ = action.Arguments[0].(string)
	}
	if id == "" || strings.TrimSpace(id) != id {
		return fmt.Errorf("%s: window.openPreparedDialog requires one dialog ID argument", owner)
	}
	scope := read.Owner
	if scope.DataSourceRef == "" || strings.TrimSpace(scope.DataSourceRef) != scope.DataSourceRef || !validResourceSelector(scope.IdentityField) || !topLevelSelectionField(scope.Parameter) {
		return fmt.Errorf("%s.prepareRead.owner requires dataSourceRef, a safe identityField and a top-level parameter", owner)
	}
	if !validResourceSelector(read.Prepare) {
		return fmt.Errorf("%s.prepareRead requires a named prepare hook", owner)
	}
	for _, field := range []string{read.PendingField, read.ErrorField} {
		if field != "" && (!topLevelSelectionField(field) || field == scope.Parameter || read.PendingField == read.ErrorField) {
			return fmt.Errorf("%s.prepareRead pendingField and errorField must be distinct safe top-level fields separate from owner.parameter", owner)
		}
	}
	if err := validatePrepareReadCheck(v.window, owner+".prepareRead", scope.DataSourceRef, read.DataSourceRef, nil, v.bound); err != nil {
		return err
	}
	if !v.bound {
		return nil
	}
	if _, ok := v.window.DataSource[scope.DataSourceRef]; !ok {
		return fmt.Errorf("%s.prepareRead references unknown owner datasource %q", owner, scope.DataSourceRef)
	}
	if cardinality := v.window.DataSource[read.DataSourceRef].Cardinality; cardinality != "" && cardinality != "object" {
		return fmt.Errorf("%s.prepareRead reader %q requires object cardinality", owner, read.DataSourceRef)
	}
	_, draft, err := v.dialogDraft(owner+".prepareRead", id, true)
	if err != nil {
		return err
	}
	if draft == scope.DataSourceRef || draft == read.DataSourceRef {
		return fmt.Errorf("%s.prepareRead requires distinct owner, reader and draft datasources", owner)
	}
	if v.window.Actions == nil || strings.TrimSpace(v.window.Actions.Code) == "" {
		return fmt.Errorf("%s.prepareRead requires controller code for %q", owner, read.Prepare)
	}
	return nil
}
