package types

import (
	"fmt"
	"strings"
)

// ValidateResourceModelStructure validates contracts that do not depend on the
// effective datasource registry. Hosts that merge datasource assets later use
// this during initial window loading, then call ValidateResourceModels once.
func ValidateResourceModelStructure(window *Window) error {
	return validateResourceModels(window, false)
}

// ValidateResourceModels validates the complete effective window, including
// datasource symmetry, before it reaches any renderer.
func ValidateResourceModels(window *Window) error {
	return validateResourceModels(window, true)
}

func validateResourceModels(window *Window, validateDataSources bool) error {
	if window == nil {
		return nil
	}
	for name, schema := range window.Schemas {
		if strings.TrimSpace(name) == "" {
			return fmt.Errorf("resource schema name is required")
		}
		if strings.ToLower(schema.Type) != "object" {
			return fmt.Errorf("resource schema %s must be an object", name)
		}
		if err := validateResourceInvariants(window.Schemas, schema.Properties, schema.Invariants, name); err != nil {
			return err
		}
		for _, field := range append(append([]string{}, schema.Identity...), schema.Required...) {
			if _, ok := schema.Properties[field]; !ok {
				return fmt.Errorf("resource schema %s references undeclared field %s", name, field)
			}
		}
		for field, property := range schema.Properties {
			if err := validateResourceFieldSchema(window.Schemas, name+"."+field, property); err != nil {
				return err
			}
		}
	}
	for name, model := range window.ResourceModels {
		schema, ok := window.Schemas[model.SchemaRef]
		if !ok {
			return fmt.Errorf("resource model %s references unknown schema %s", name, model.SchemaRef)
		}
		for field, binding := range model.Fields {
			fieldSchema, ok := schema.Properties[field]
			if !ok {
				return fmt.Errorf("resource model %s binds undeclared field %s", name, field)
			}
			if err := validateResourceFieldBinding(window, name, field, fieldSchema, binding); err != nil {
				return err
			}
		}
		if err := validateAssociationDestinations(name, schema, model); err != nil {
			return err
		}
		mode := normalizedResourceMode(model.Write)
		if mode != "" && mode != "full" && mode != "overlaybaseline" && mode != "changed" {
			return fmt.Errorf("resource model %s has unsupported write mode %s", name, model.Write.Mode)
		}
		if model.Write != nil && (mode == "" || mode == "changed") {
			for _, identity := range schema.Identity {
				if binding, ok := model.Fields[identity]; ok && binding.Write == "-" {
					return fmt.Errorf("resource model %s changed writer cannot omit identity field %s", name, identity)
				}
			}
		}
		if model.Write != nil && model.Write.Collection && strings.TrimSpace(model.Write.InputPath) == "" {
			return fmt.Errorf("resource model %s collection writer requires inputPath", name)
		}
		for _, ref := range []string{dataSourceRef(model.Read), writeDataSourceRef(model.Write)} {
			if ref != "" && validateDataSources {
				if _, ok := window.DataSource[ref]; !ok {
					return fmt.Errorf("resource model %s references unknown datasource %s", name, ref)
				}
			}
		}
	}
	for name, mapping := range window.ResourceMappings {
		if strings.TrimSpace(name) == "" || len(mapping.Selectors) == 0 || len(mapping.Cases) == 0 {
			return fmt.Errorf("resource mapping %q requires a name, selectors and cases", name)
		}
		for _, selector := range mapping.Selectors {
			if strings.TrimSpace(selector) == "" {
				return fmt.Errorf("resource mapping %s has an empty selector", name)
			}
		}
		validateCase := func(key string, entry ResourceMappingCase) error {
			if strings.TrimSpace(key) == "" || strings.TrimSpace(entry.ModelRef) == "" {
				return fmt.Errorf("resource mapping %s case %q requires a modelRef", name, key)
			}
			if _, ok := window.ResourceModels[entry.ModelRef]; validateDataSources && !ok {
				return fmt.Errorf("resource mapping %s case %q references unknown model %s", name, key, entry.ModelRef)
			}
			return nil
		}
		for key, entry := range mapping.Cases {
			if err := validateCase(key, entry); err != nil {
				return err
			}
		}
		if mapping.Default != nil {
			if err := validateCase("default", *mapping.Default); err != nil {
				return err
			}
		}
	}
	if hasPreparedDialog(window.On) || hasPreparedDialog(window.View.On) || (window.Window != nil && hasPreparedDialog(window.Window.On)) {
		return fmt.Errorf("window.openPreparedDialog requires a button or toolbar item")
	}
	for name, dataSource := range window.DataSource {
		if hasPreparedDialog(dataSource.On) {
			return fmt.Errorf("datasource %s cannot use window.openPreparedDialog", name)
		}
		if dataSource.ResourceModelRef == "" {
			continue
		}
		if _, ok := window.ResourceModels[dataSource.ResourceModelRef]; !ok {
			return fmt.Errorf("datasource %s references unknown resource model %s", name, dataSource.ResourceModelRef)
		}
		if validateDataSources {
			declared := dataSourceRef(window.ResourceModels[dataSource.ResourceModelRef].Read)
			if declared != "" && declared != name {
				return fmt.Errorf("datasource %s cannot use resource model %s declared for reader %s", name, dataSource.ResourceModelRef, declared)
			}
		}
	}
	validation := &resourceModelValidation{window: window, bound: validateDataSources}
	if err := validation.validateContainerResourceModels(window.View.Content, false); err != nil {
		return err
	}
	for index := range window.Dialogs {
		dialog := &window.Dialogs[index]
		if hasPreparedDialog(dialog.On) {
			return fmt.Errorf("dialog %s cannot use window.openPreparedDialog on lifecycle or footer actions", dialog.Id)
		}
		for i := range dialog.Actions {
			action := &dialog.Actions[i]
			if action.hasPreparedDialog() {
				return fmt.Errorf("dialog %s cannot use window.openPreparedDialog on footer actions", dialog.Id)
			}
			if command := action.MutationCommand; command != nil && command.ReviewedScope != nil {
				if err := validateReviewedScope(window, command.ReviewedScope, validateDataSources); err != nil {
					return fmt.Errorf("dialog %s action %s: %w", window.Dialogs[index].Id, action.ID, err)
				}
			}
			if err := validatePreparationSteps(window, "dialog "+window.Dialogs[index].Id+" action "+action.ID, action.ID, action.MutationCommand, validateDataSources); err != nil {
				return err
			}
			if command := action.MutationCommand; command != nil {
				for _, refresh := range command.Refresh {
					if refresh.AfterDialogAction == "" {
						continue
					}
					hasClosingFooter := false
					for _, footer := range dialog.Actions {
						if footer.ID == refresh.AfterDialogAction && footer.Close && footer.MutationCommand == nil {
							hasClosingFooter = true
							break
						}
					}
					if !hasClosingFooter {
						return fmt.Errorf("dialog %s action %s: refresh.afterDialogAction requires a separate closing footer %q", dialog.Id, action.ID, refresh.AfterDialogAction)
					}
				}
			}
			if err := validateCommandResultState(action.MutationCommand); err != nil {
				return fmt.Errorf("dialog %s action %s: %w", window.Dialogs[index].Id, action.ID, err)
			}
		}
		if err := validation.validateContainerResourceModels(dialog.Content, true); err != nil {
			return fmt.Errorf("dialog %s: %w", window.Dialogs[index].Id, err)
		}
	}
	return nil
}

func validateResourceFieldSchema(schemas map[string]ResourceSchema, path string, field ResourceFieldSchema) error {
	typeName := strings.ToLower(strings.TrimSpace(field.Type))
	if typeName != "" && typeName != "object" && typeName != "array" && typeName != "string" && typeName != "integer" && typeName != "number" && typeName != "boolean" {
		return fmt.Errorf("resource field %s has unsupported type %s", path, field.Type)
	}
	if len(field.Invariants) > 0 {
		if typeName != "object" || field.Ref != "" {
			return fmt.Errorf("resource field %s declares invariants outside an inline object", path)
		}
		if err := validateResourceInvariants(schemas, field.Properties, field.Invariants, path); err != nil {
			return err
		}
	}
	if field.Ref != "" {
		if _, ok := schemas[field.Ref]; !ok {
			return fmt.Errorf("resource field %s references unknown schema %s", path, field.Ref)
		}
		if typeName != "" || field.Items != nil || len(field.Properties) > 0 {
			return fmt.Errorf("resource field %s cannot combine $ref with an inline shape", path)
		}
	}
	if field.Minimum != nil && field.Maximum != nil && *field.Minimum > *field.Maximum {
		return fmt.Errorf("resource field %s has minimum greater than maximum", path)
	}
	if (field.Minimum != nil || field.Maximum != nil) && typeName != "integer" && typeName != "number" {
		return fmt.Errorf("resource field %s declares numeric bounds without a numeric type", path)
	}
	if (field.MinLength != nil || field.MaxLength != nil) && typeName != "string" {
		return fmt.Errorf("resource field %s declares length bounds without type string", path)
	}
	if (field.MinItems != nil || field.MaxItems != nil) && typeName != "array" {
		return fmt.Errorf("resource field %s declares item bounds without type array", path)
	}
	for _, bound := range []*int{field.MinLength, field.MaxLength, field.MinItems, field.MaxItems} {
		if bound != nil && *bound < 0 {
			return fmt.Errorf("resource field %s has a negative size bound", path)
		}
	}
	if field.MinLength != nil && field.MaxLength != nil && *field.MinLength > *field.MaxLength {
		return fmt.Errorf("resource field %s has minLength greater than maxLength", path)
	}
	if field.MinItems != nil && field.MaxItems != nil && *field.MinItems > *field.MaxItems {
		return fmt.Errorf("resource field %s has minItems greater than maxItems", path)
	}
	if field.Items != nil && typeName != "array" {
		return fmt.Errorf("resource field %s declares items without type array", path)
	}
	if len(field.Properties) > 0 && typeName != "object" {
		return fmt.Errorf("resource field %s declares properties without type object", path)
	}
	for _, required := range field.Required {
		if _, ok := field.Properties[required]; !ok {
			return fmt.Errorf("resource field %s requires undeclared field %s", path, required)
		}
	}
	if field.Items != nil {
		if err := validateResourceFieldSchema(schemas, path+"[]", *field.Items); err != nil {
			return err
		}
	}
	for name, nested := range field.Properties {
		if err := validateResourceFieldSchema(schemas, path+"."+name, nested); err != nil {
			return err
		}
	}
	return nil
}

func validateResourceFieldBinding(window *Window, modelName, fieldName string, fieldSchema ResourceFieldSchema, binding ResourceFieldBinding) error {
	path := modelName + "." + fieldName
	if binding.AssociationDelta != nil {
		return validateAssociationDelta(path, fieldSchema, binding)
	}
	codec := strings.ToLower(strings.TrimSpace(binding.Codec))
	if codec != "" && codec != "int" && codec != "integer" && codec != "float" && codec != "number" && codec != "bool" && codec != "boolean" && codec != "string" {
		return fmt.Errorf("resource model field %s has unsupported codec %s", path, binding.Codec)
	}
	if binding.Trim && codec != "string" && strings.ToLower(fieldSchema.Type) != "string" {
		return fmt.Errorf("resource model field %s can trim only strings", path)
	}
	if binding.ModelRef != "" && binding.Collection != nil {
		return fmt.Errorf("resource model field %s cannot declare both modelRef and collection", path)
	}
	ref := binding.ModelRef
	if binding.Collection != nil {
		if strings.ToLower(fieldSchema.Type) != "array" {
			return fmt.Errorf("resource model collection %s requires schema type array", path)
		}
		ref = binding.Collection.ModelRef
		mode := strings.ToLower(strings.TrimSpace(binding.Collection.Mode))
		if mode != "" && mode != "replace" && mode != "merge" {
			return fmt.Errorf("resource model field %s has unsupported collection mode %s", path, binding.Collection.Mode)
		}
	}
	if ref == "" {
		return nil
	}
	nested, ok := window.ResourceModels[ref]
	if !ok {
		return fmt.Errorf("resource model field %s references unknown model %s", path, ref)
	}
	nestedSchema, ok := window.Schemas[nested.SchemaRef]
	if !ok {
		return fmt.Errorf("resource model field %s references model %s with unknown schema %s", path, ref, nested.SchemaRef)
	}
	if binding.Collection != nil {
		if fieldSchema.Items != nil && fieldSchema.Items.Ref != "" && fieldSchema.Items.Ref != nested.SchemaRef {
			return fmt.Errorf("resource model collection %s model schema %s does not match item schema %s", path, nested.SchemaRef, fieldSchema.Items.Ref)
		}
		identities := binding.Collection.Identity
		if len(identities) == 0 {
			identities = nestedSchema.Identity
		}
		if len(identities) == 0 {
			return fmt.Errorf("resource model collection %s requires identity fields", path)
		}
		for _, identity := range identities {
			if _, ok := nestedSchema.Properties[identity]; !ok {
				return fmt.Errorf("resource model collection %s references undeclared identity %s", path, identity)
			}
		}
		if marker := binding.Collection.DeleteMarker; marker != "" {
			field, ok := nestedSchema.Properties[marker]
			if !ok || field.Type != "boolean" || field.ReadOnly || field.Default != nil || nested.Fields[marker].Default != nil || nested.Fields[marker].Write == "-" {
				return fmt.Errorf("resource model collection %s requires a writable boolean deleteMarker field without a default %s", path, marker)
			}
			for _, identity := range identities {
				if identity == marker || nested.Fields[identity].Write == "-" {
					return fmt.Errorf("resource model collection %s deleteMarker requires writable identity %s", path, identity)
				}
			}
		}
		if clientKey := strings.TrimSpace(binding.Collection.ClientKey); clientKey != "" {
			if _, ok := nestedSchema.Properties[clientKey]; !ok {
				return fmt.Errorf("resource model collection %s references undeclared clientKey %s", path, clientKey)
			}
		}
	} else if fieldSchema.Ref != "" && fieldSchema.Ref != nested.SchemaRef {
		return fmt.Errorf("resource model field %s model schema %s does not match field schema %s", path, nested.SchemaRef, fieldSchema.Ref)
	}
	return nil
}

func validateCommandResultState(command *MutationCommand) error {
	if command == nil {
		return nil
	}
	for field, selectors := range command.ResultState {
		if !validResourceSelector(field) || strings.Contains(field, ".") || len(selectors) == 0 {
			return fmt.Errorf("command resultState requires a window form field and at least one selector")
		}
		for _, selector := range selectors {
			if !validResourceSelector(selector) {
				return fmt.Errorf("command resultState field %s has an invalid selector", field)
			}
		}
	}
	return nil
}

func validResourceSelector(path string) bool {
	for _, part := range strings.Split(path, ".") {
		if part == "" || strings.TrimSpace(part) != part || strings.ContainsAny(part, ":/[]") {
			return false
		}
		switch part {
		case "__proto__", "constructor", "prototype":
			return false
		}
	}
	return true
}

func associationIDArrayType(schema ResourceFieldSchema) string {
	if schema.Type != "array" || schema.Nullable || schema.Default != nil || schema.Items == nil || schema.Items.Nullable {
		return ""
	}
	switch schema.Items.Type {
	case "integer", "string":
		return schema.Items.Type
	}
	return ""
}

func validateAssociationDelta(path string, schema ResourceFieldSchema, binding ResourceFieldBinding) error {
	delta := binding.AssociationDelta
	if binding.Write != "" || binding.ModelRef != "" || binding.Collection != nil ||
		binding.Codec != "" || binding.Trim || binding.Empty != "" || binding.Default != nil ||
		binding.AlwaysWrite || binding.OmitIfUnchanged || schema.ReadOnly || schema.Nullable || schema.Default != nil {
		return fmt.Errorf("resource model field %s associationDelta cannot combine with another write mapping, transformation, or nullable field", path)
	}
	if !validResourceSelector(delta.Added) || !validResourceSelector(delta.Deleted) {
		return fmt.Errorf("resource model field %s associationDelta requires safe added and deleted paths", path)
	}
	switch delta.Mode {
	case "diff":
		if !validResourceSelector(delta.BaselineComplete) || associationIDArrayType(schema) == "" {
			return fmt.Errorf("resource model field %s diff associationDelta requires a baselineComplete path and an integer or string ID array", path)
		}
	case "explicit":
		added := associationIDArrayType(schema.Properties["added"])
		deleted := associationIDArrayType(schema.Properties["deleted"])
		if delta.BaselineComplete != "" || schema.Type != "object" || len(schema.Properties) != 2 ||
			added == "" || added != deleted || len(schema.Required) != 0 {
			return fmt.Errorf("resource model field %s explicit associationDelta requires an object with matching optional added and deleted ID arrays and no baselineComplete path", path)
		}
	default:
		return fmt.Errorf("resource model field %s associationDelta mode must be diff or explicit", path)
	}
	return nil
}

func validateAssociationDestinations(name string, schema ResourceSchema, model ResourceModel) error {
	for field, binding := range model.Fields {
		delta := binding.AssociationDelta
		if delta == nil {
			continue
		}
		for _, identity := range schema.Identity {
			if identity == field {
				return fmt.Errorf("resource model field %s.%s cannot be both identity and associationDelta", name, field)
			}
		}
		for _, required := range schema.Required {
			if required == field {
				return fmt.Errorf("resource model field %s.%s associationDelta must be optional for sparse writes", name, field)
			}
		}
		conflicts := func(path, other string) bool {
			return path == other || strings.HasPrefix(path, other+".") || strings.HasPrefix(other, path+".")
		}
		if conflicts(delta.Added, delta.Deleted) {
			return fmt.Errorf("resource model field %s.%s associationDelta destinations overlap", name, field)
		}
		for otherField, otherSchema := range schema.Properties {
			if otherField == field {
				continue
			}
			other := model.Fields[otherField]
			if other.Write == "-" || (otherSchema.ReadOnly && other.Write == "") {
				continue
			}
			paths := []string{other.Write}
			if other.AssociationDelta != nil {
				paths = []string{other.AssociationDelta.Added, other.AssociationDelta.Deleted}
			} else if other.Write == "" {
				paths[0] = otherField
			}
			for _, path := range paths {
				if conflicts(delta.Added, path) || conflicts(delta.Deleted, path) {
					return fmt.Errorf("resource model field %s.%s associationDelta destination overlaps field %s", name, field, otherField)
				}
			}
		}
	}
	return nil
}

// Index effective dialogs once, only when a prepared selection or action
// needs them after source libraries have been merged.
type resourceModelValidation struct {
	window  *Window
	bound   bool
	dialogs map[string]*Dialog
}

func (v *resourceModelValidation) dialogDraft(owner, id string, allowContentSource bool) (*Dialog, string, error) {
	if v.dialogs == nil {
		v.dialogs = make(map[string]*Dialog, len(v.window.Dialogs))
		for i := range v.window.Dialogs {
			d := &v.window.Dialogs[i]
			v.dialogs[d.Id] = d
		}
	}
	dialog := v.dialogs[id]
	if dialog == nil {
		return nil, "", fmt.Errorf("%s references unknown dialog %q", owner, id)
	}
	draft := dialog.DataSourceRef
	if dialog.Content != nil && dialog.Content.DataSourceRef != "" {
		if draft != "" && draft != dialog.Content.DataSourceRef {
			return nil, "", fmt.Errorf("%s dialog %q declares conflicting draft datasources", owner, id)
		}
		if allowContentSource {
			draft = dialog.Content.DataSourceRef
		}
	}
	if draft == "" {
		return nil, "", fmt.Errorf("%s dialog %q requires a draft datasource", owner, id)
	}
	if _, ok := v.window.DataSource[draft]; !ok {
		return nil, "", fmt.Errorf("%s dialog %q references unknown draft datasource %q", owner, id, draft)
	}
	return dialog, draft, nil
}

func (v *resourceModelValidation) validateContainerResourceModels(container *Container, inDialog bool) error {
	if container == nil {
		return nil
	}
	window, validateDataSources := v.window, v.bound
	if err := v.validateDialogActions(container); err != nil {
		return fmt.Errorf("container %s: %w", container.ID, err)
	}
	commands := []*MutationCommand{container.MutationCommand}
	if container.Table != nil {
		for index := range container.Table.Columns {
			if hasPreparedDialog(container.Table.Columns[index].On) {
				return fmt.Errorf("container %s: window.openPreparedDialog requires a button or toolbar item", container.ID)
			}
			commands = append(commands, container.Table.Columns[index].MutationCommand)
			for _, variant := range container.Table.Columns[index].MutationCommands {
				commands = append(commands, variant.Command)
			}
		}
	}
	if container.EditableCollection != nil {
		commands = append(commands, container.EditableCollection.Mutation)
		for index := range container.EditableCollection.Operations {
			op := &container.EditableCollection.Operations[index]
			if op.PrepareSelection != nil {
				if err := v.validateSelection("container "+container.ID+" operation "+op.ID, op); err != nil {
					return err
				}
			}
			commands = append(commands, op.Mutation)
		}
	}
	if container.AssignmentPicker != nil {
		commands = append(commands, container.AssignmentPicker.Assign, container.AssignmentPicker.Unassign)
	}
	if container.StatusWorkflow != nil {
		for index := range container.StatusWorkflow.Transitions {
			commands = append(commands, container.StatusWorkflow.Transitions[index].Command)
		}
	}
	if container.TreeEditor != nil {
		commands = append(commands, container.TreeEditor.Mutation)
	}
	if container.Wizard != nil {
		commands = append(commands, container.Wizard.Submit)
	}
	if container.UploadCollection != nil {
		switch container.UploadCollection.Transport {
		case "", "mcpBlob":
		case "files":
			if container.UploadCollection.Upload == nil || strings.TrimSpace(container.UploadCollection.Upload.Prepare) == "" {
				return fmt.Errorf("file upload transport requires a command preparation handler")
			}
		default:
			return fmt.Errorf("unsupported upload transport %q", container.UploadCollection.Transport)
		}
		commands = append(commands, container.UploadCollection.Upload)
	}
	if container.ScheduleEditor != nil {
		commands = append(commands, container.ScheduleEditor.Mutation)
	}
	if container.ParameterEditor != nil {
		if err := validateDraftLifecycle(window, container.ParameterEditor.Draft, container.ParameterEditor.DataSourceRef, validateDataSources); err != nil {
			return err
		}
	}
	if container.DraftForm != nil {
		if err := validateDraftLifecycle(window, container.DraftForm, container.DataSourceRef, validateDataSources); err != nil {
			return err
		}
		commands = append(commands, container.DraftForm.Submit)
	}
	if container.ResourceHeader != nil {
		for index := range container.ResourceHeader.Actions {
			commands = append(commands, container.ResourceHeader.Actions[index].Mutation)
		}
	}
	if container.NotificationRules != nil {
		for index := range container.NotificationRules.Rules {
			if action := container.NotificationRules.Rules[index].Action; action != nil {
				commands = append(commands, action.Mutation)
			}
		}
	}
	for _, command := range commands {
		if command == nil {
			continue
		}
		if err := validateCommandResultState(command); err != nil {
			return fmt.Errorf("container %s: %w", container.ID, err)
		}
		if option := command.reviewedFooterOption(); option != "" {
			return fmt.Errorf("container %s: %s requires a root dialog footer command", container.ID, option)
		}
		dialogCommand := command == container.MutationCommand ||
			(container.UploadCollection != nil && command == container.UploadCollection.Upload)
		receiptInDialog := inDialog && dialogCommand && command.SettledFormPatchSource == "receipt"
		if command.ReviewedScope != nil {
			if !receiptInDialog {
				return fmt.Errorf("container %s: reviewedScope requires a dialog footer or a dialog receipt command", container.ID)
			}
			if err := validateReviewedScope(window, command.ReviewedScope, validateDataSources); err != nil {
				return fmt.Errorf("container %s: %w", container.ID, err)
			}
		}
		if command.SettledFormPatch != "" && !receiptInDialog {
			return fmt.Errorf("container %s: settledFormPatch requires a dialog footer or a dialog receipt command", container.ID)
		}
		if len(command.SuccessFormState) > 0 {
			return fmt.Errorf("container %s: successFormState requires a dialog footer command", container.ID)
		}
		owner := "container " + container.ID
		if err := validatePreparationSteps(window, owner, "", command, validateDataSources); err != nil {
			return err
		}
		if len(command.Before) == 0 {
			if err := validateCommandPayload(window, owner, command, validateDataSources); err != nil {
				return err
			}
		}
	}
	for index := range container.Containers {
		if err := v.validateContainerResourceModels(&container.Containers[index], inDialog); err != nil {
			return err
		}
	}
	if err := v.validateContainerResourceModels(container.Footer, false); err != nil {
		return err
	}
	return nil
}

func validateCommandPayload(window *Window, owner string, command *MutationCommand, checkSources bool) error {
	if command.Payload == nil {
		return nil
	}
	model, ok := window.ResourceModels[command.Payload.ModelRef]
	if !ok {
		return fmt.Errorf("%s command references unknown resource model %s", owner, command.Payload.ModelRef)
	}
	return validateResourcePayload(window, owner, command, model, checkSources)
}

func validateResourcePayload(window *Window, owner string, command *MutationCommand, model ResourceModel, validateDataSources bool) error {
	payload := command.Payload
	mode := strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(payload.Mode), "-", ""), "_", ""))
	if mode != "" && mode != "full" && mode != "overlaybaseline" && mode != "changed" {
		return fmt.Errorf("%s command has unsupported payload mode %s", owner, payload.Mode)
	}
	if model.Write == nil {
		return fmt.Errorf("%s resource payload model requires a write binding", owner)
	}
	effectiveMode := mode
	if effectiveMode == "" {
		effectiveMode = normalizedResourceMode(model.Write)
	}
	if effectiveMode == "" {
		effectiveMode = "changed"
	}
	if effectiveMode == "changed" {
		schema := window.Schemas[model.SchemaRef]
		for _, identity := range schema.Identity {
			if binding, ok := model.Fields[identity]; ok && binding.Write == "-" {
				return fmt.Errorf("%s changed payload cannot omit identity field %s", owner, identity)
			}
		}
	}
	if model.Write != nil {
		if declared := strings.TrimSpace(model.Write.DataSourceRef); declared != "" && declared != command.DataSourceRef {
			return fmt.Errorf("%s command datasource %s does not match resource model writer %s", owner, command.DataSourceRef, declared)
		}
		if target := strings.TrimSpace(payload.Target); target != "" && model.Write.InputPath != "" && target != model.Write.InputPath {
			return fmt.Errorf("%s payload target %s does not match resource model inputPath %s", owner, target, model.Write.InputPath)
		}
	}
	if validateDataSources {
		if _, ok := window.DataSource[command.DataSourceRef]; !ok {
			return fmt.Errorf("%s command references unknown datasource %s", owner, command.DataSourceRef)
		}
	}
	if strings.TrimSpace(payload.Target) == "" && (model.Write == nil || strings.TrimSpace(model.Write.InputPath) == "") {
		return fmt.Errorf("%s resource payload requires a target or model inputPath", owner)
	}
	if len(payload.Fields) > 0 {
		if resourceValueSourceConfigured(payload.Source) {
			return fmt.Errorf("%s resource payload cannot combine source and fields", owner)
		}
		for target, source := range payload.Fields {
			if strings.TrimSpace(target) == "" {
				return fmt.Errorf("%s resource payload field target is required", owner)
			}
			if err := validateResourceValueSource(window, owner+" payload field "+target, source, validateDataSources, "extras"); err != nil {
				return err
			}
		}
	} else if err := validateResourceValueSource(window, owner+" payload source", payload.Source, validateDataSources, "extras"); err != nil {
		return err
	}
	if payload.Baseline != nil {
		if err := validateResourceValueSource(window, owner+" payload baseline", *payload.Baseline, validateDataSources, "collection"); err != nil {
			return err
		}
	} else if (mode == "overlaybaseline" || mode == "changed" || (mode == "" && normalizedResourceMode(model.Write) != "full")) && (model.Read == nil || model.Read.DataSourceRef == "") {
		return fmt.Errorf("%s resource payload mode requires a baseline or model reader", owner)
	}
	return nil
}

func validateResourceValueSource(window *Window, path string, source ResourceValueSource, validateDataSources bool, defaultScope string) error {
	scope := strings.ToLower(strings.TrimSpace(source.Scope))
	if scope == "" {
		scope = defaultScope
	}
	if scope != "constant" && scope != "extras" && scope != "form" && scope != "collection" && scope != "selection" && scope != "metrics" && scope != "input" && scope != "windowform" {
		return fmt.Errorf("%s has unsupported scope %s", path, source.Scope)
	}
	if source.DataSourceRef != "" && (scope == "constant" || scope == "extras" || scope == "windowform") {
		return fmt.Errorf("%s scope %s cannot declare dataSourceRef", path, scope)
	}
	if scope == "constant" && (source.Selector != "" || source.Where != nil || source.MapSelector != "") {
		return fmt.Errorf("%s constant scope cannot declare selector, where, or mapSelector", path)
	}
	codec := strings.ToLower(strings.TrimSpace(source.Codec))
	if codec != "" && codec != "int" && codec != "integer" && codec != "float" && codec != "number" && codec != "bool" && codec != "boolean" && codec != "string" {
		return fmt.Errorf("%s has unsupported codec %s", path, source.Codec)
	}
	if source.Where != nil {
		if strings.TrimSpace(source.Where.Field) == "" {
			return fmt.Errorf("%s where field is required", path)
		}
		comparisons := 0
		if source.Where.Equals != nil {
			comparisons++
		}
		if source.Where.NotEquals != nil {
			comparisons++
		}
		if len(source.Where.In) > 0 {
			comparisons++
		}
		if comparisons != 1 {
			return fmt.Errorf("%s where requires exactly one comparison", path)
		}
	}
	if validateDataSources && source.DataSourceRef != "" {
		if _, ok := window.DataSource[source.DataSourceRef]; !ok {
			return fmt.Errorf("%s references unknown datasource %s", path, source.DataSourceRef)
		}
	}
	return nil
}

func resourceValueSourceConfigured(source ResourceValueSource) bool {
	return strings.TrimSpace(source.Scope) != "" || strings.TrimSpace(source.DataSourceRef) != "" ||
		strings.TrimSpace(source.Selector) != "" || source.Value != nil || source.Where != nil ||
		strings.TrimSpace(source.MapSelector) != "" || strings.TrimSpace(source.Codec) != ""
}

func normalizedResourceMode(binding *ResourceWriteBinding) string {
	if binding == nil {
		return ""
	}
	return strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(binding.Mode), "-", ""), "_", ""))
}

func modelRef(binding *ResourceCollectionBinding) string {
	if binding == nil {
		return ""
	}
	return binding.ModelRef
}

func dataSourceRef(binding *ResourceReadBinding) string {
	if binding == nil {
		return ""
	}
	return binding.DataSourceRef
}

func writeDataSourceRef(binding *ResourceWriteBinding) string {
	if binding == nil {
		return ""
	}
	return binding.DataSourceRef
}
