package types

import (
	"fmt"
	"strconv"
	"strings"
)

func validatePrepareRead(window *Window, owner string, root *MutationCommand, checkSources bool) error {
	read := root.PrepareRead
	if read == nil {
		return nil
	}
	if strings.TrimSpace(root.Prepare) == "" || strings.TrimSpace(root.DataSourceRef) == "" ||
		root.Group != nil || len(root.Before) != 0 || root.Recovery != nil {
		return fmt.Errorf("%s.prepareRead requires a named prepare hook and one writer", owner)
	}
	if read.Checks == nil {
		return validatePrepareReadCheck(window, owner+".prepareRead", root.DataSourceRef, read.DataSourceRef, read.Parameters, checkSources)
	}
	if read.DataSourceRef != "" || read.Parameters != nil || len(read.Checks) == 0 {
		return fmt.Errorf("%s.prepareRead requires either one reader or a nonempty list of named checks", owner)
	}
	names := make(map[string]bool, len(read.Checks))
	for _, check := range read.Checks {
		if !validResourceSelector(check.Name) || strings.Contains(check.Name, ".") || names[check.Name] {
			return fmt.Errorf("%s.prepareRead checks require distinct safe names", owner)
		}
		names[check.Name] = true
		if err := validatePrepareReadCheck(window, owner+".prepareRead", root.DataSourceRef, check.DataSourceRef, check.Parameters, checkSources); err != nil {
			return fmt.Errorf("preparation check %s: %w", check.Name, err)
		}
	}
	return nil
}

func validatePrepareReadCheck(window *Window, owner, writer, ref string, parameters []*Parameter, checkSources bool) error {
	if strings.TrimSpace(ref) == "" || ref != strings.TrimSpace(ref) || ref == writer {
		return fmt.Errorf("%s requires a distinct reader", owner)
	}
	names := make(map[string]bool, len(parameters))
	for _, param := range parameters {
		if param == nil || !validResourceSelector(param.Name) || names[param.Name] || (param.Direction != "" && param.Direction != "in") {
			return fmt.Errorf("%s requires distinct input parameter names bound to its reader", owner)
		}
		target := param.To
		if target == "" {
			target = param.Kind
		}
		if target != "" && target != ref && target != ref+":parameters" {
			return fmt.Errorf("%s requires distinct input parameter names bound to its reader", owner)
		}
		names[param.Name] = true
	}
	if !checkSources {
		return nil
	}
	reader, ok := window.DataSource[ref]
	if !ok {
		return fmt.Errorf("%s references unknown reader %s", owner, ref)
	}
	if reader.Service != nil {
		switch strings.ToUpper(strings.TrimSpace(reader.Service.Method)) {
		case "", "GET", "POST":
		default:
			return fmt.Errorf("%s requires a reader transport for %s", owner, ref)
		}
	}
	return nil
}

// These options share the same reviewed, single-writer dialog footer lifecycle.
func (command *MutationCommand) reviewedFooterOption() string {
	if command.FailureHandler != nil {
		return "failureHandler"
	}
	for _, refresh := range command.Refresh {
		if refresh.ClearSubmittedSelection != nil {
			return "refresh.clearSubmittedSelection"
		}
		if refresh.ResetPageOnSuccess {
			return "refresh.resetPageOnSuccess"
		}
	}
	return ""
}

func validatePreparationSteps(window *Window, owner, fallbackID string, root *MutationCommand, checkSources bool) error {
	if root == nil {
		return nil
	}
	if err := validatePrepareRead(window, owner, root, checkSources); err != nil {
		return err
	}
	if err := validateWriterReceipt(root, owner); err != nil {
		return err
	}
	verifiedReadback := root.Reconcile != nil && root.Reconcile.Verify != nil
	if handler := root.FailureHandler; handler != nil && (!validResourceSelector(*handler) || !strings.Contains(*handler, ".")) {
		return fmt.Errorf("%s.failureHandler requires a namespace-qualified action name", owner)
	}
	option := root.reviewedFooterOption()
	if option != "" {
		if len(root.ReviewedScope) == 0 || (root.ReceiptWhen == nil && root.ReceiptIdentity == nil) {
			return fmt.Errorf("%s.%s requires reviewedScope and receiptWhen or receiptIdentity", owner, option)
		}
		if root.Group != nil || len(root.Before) > 0 || root.Recovery != nil || verifiedReadback {
			return fmt.Errorf("%s.%s requires a single writer without group, before, recovery or reconcile.verify", owner, option)
		}
		if err := validatePreparationWriter(window, owner, root, checkSources); err != nil {
			return err
		}
	}
	switch root.SettledFormPatchSource {
	case "":
		if root.SettledFormPatch != "" && (strings.TrimSpace(root.SettledFormPatch) != root.SettledFormPatch || !verifiedReadback) {
			return fmt.Errorf("%s.settledFormPatch requires a named handler and verified readback", owner)
		}
		if len(root.SettledFormPatchFields) != 0 {
			return fmt.Errorf("%s.settledFormPatchFields requires receipt settlement", owner)
		}
	case "receipt":
		if root.SettledFormPatch == "" || strings.TrimSpace(root.SettledFormPatch) != root.SettledFormPatch ||
			(root.ReceiptWhen == nil && root.ReceiptIdentity == nil) || verifiedReadback || root.Group != nil {
			return fmt.Errorf("%s receipt settlement requires a named settledFormPatch and explicit receipt check on one writer", owner)
		}
		seen := make(map[string]bool, len(root.SettledFormPatchFields))
		for _, field := range root.SettledFormPatchFields {
			if !validResourceSelector(field) || strings.Contains(field, ".") || seen[field] {
				return fmt.Errorf("%s.settledFormPatchFields requires distinct, safe top-level field names", owner)
			}
			seen[field] = true
		}
	default:
		return fmt.Errorf("%s.settledFormPatchSource must be receipt when specified", owner)
	}
	if recovery := root.Recovery; recovery != nil {
		ref := recovery.DataSourceRef
		if root.SettledFormPatchSource != "receipt" || root.ReceiptWhen == nil || root.ReceiptIdentity != nil || len(root.ReviewedScope) == 0 ||
			strings.TrimSpace(ref) == "" || strings.TrimSpace(ref) != ref || ref == root.DataSourceRef ||
			!validResourceSelector(recovery.Parameter) || strings.Contains(recovery.Parameter, ".") {
			return fmt.Errorf("%s.recovery requires reviewed receipt settlement, a distinct reader and a named correlation parameter", owner)
		}
		for _, step := range root.Before {
			if (step.Command != nil && step.Command.DataSourceRef == ref) || (step.Cleanup != nil && step.Cleanup.DataSourceRef == ref) {
				return fmt.Errorf("%s.recovery cannot use a preparation or cleanup writer", owner)
			}
		}
		if checkSources {
			reader, ok := window.DataSource[ref]
			if !ok {
				return fmt.Errorf("%s.recovery references unknown datasource %s", owner, ref)
			}
			if reader.Service != nil {
				switch strings.ToUpper(strings.TrimSpace(reader.Service.Method)) {
				case "", "GET", "POST":
				default:
					return fmt.Errorf("%s.recovery requires a read transport for %s", owner, ref)
				}
			}
		}
	}
	// Membership detects duplicate readers. The flag marks the readers whose
	// success effects must not invalidate an explicit selection review.
	var reviewedReaders map[string]bool
	var refreshOwner, writer string
	if option != "" && len(root.Refresh) > 0 {
		reviewedReaders = make(map[string]bool, len(root.Refresh))
		refreshOwner, writer = owner+".refresh", strings.TrimSpace(root.DataSourceRef)
	}
	for i, refresh := range root.Refresh {
		if reviewedReaders != nil {
			if refresh.AfterDialogAction != "" {
				return fmt.Errorf("%s.%s cannot be combined with refresh.afterDialogAction", owner, option)
			}
			ref := refresh.DataSourceRef
			if _, exists := reviewedReaders[ref]; exists {
				return fmt.Errorf("%s.%s requires distinct refresh readers", owner, option)
			}
			if err := validatePrepareReadCheck(window, refreshOwner, writer, ref, nil, checkSources); err != nil {
				return err
			}
			if identity := refresh.ClearSubmittedSelection; identity != nil {
				if refresh.ClearSelection {
					return fmt.Errorf("%s.refresh[%d].clearSubmittedSelection cannot be combined with clearSelection", owner, i)
				}
				if identity.Generated || identity.EnvelopeField != "" || !identity.validSelectors() {
					return fmt.Errorf("%s.refresh[%d].clearSubmittedSelection requires a safe field and either submittedValues or submittedRows, without generated or envelopeField", owner, i)
				}
			}
			changed := refresh.ResetPageOnSuccess || refresh.ClearSubmittedSelection != nil
			if changed && root.Reconcile != nil && strings.EqualFold(root.Reconcile.Mode, "refetch") && root.Reconcile.DataSourceRef == ref {
				return fmt.Errorf("%s.refresh[%d] duplicates reconcile refetch of %s", owner, i, ref)
			}
			reviewedReaders[ref] = changed
			continue
		}
		if refresh.AfterDialogAction == "" {
			continue
		}
		if fallbackID == "" || root.Reconcile == nil || root.Reconcile.Verify == nil || len(root.ReviewedScope) == 0 ||
			strings.TrimSpace(refresh.AfterDialogAction) != refresh.AfterDialogAction || refresh.ClearSelection ||
			strings.TrimSpace(refresh.DataSourceRef) == "" {
			return fmt.Errorf("%s.refresh.afterDialogAction requires a dialog footer with verified readback, reviewedScope and a reader, without clearing selection", owner)
		}
		if checkSources {
			if _, ok := window.DataSource[refresh.DataSourceRef]; !ok {
				return fmt.Errorf("%s.refresh.afterDialogAction references unknown datasource %s", owner, refresh.DataSourceRef)
			}
		}
	}
	if len(reviewedReaders) > 0 {
		for i, match := range root.ReviewedScope {
			if match.Source == "selection" && reviewedReaders[match.DataSourceRef] {
				return fmt.Errorf("%s.reviewedScope[%d] cannot review selection changed by refresh of %s", owner, i, match.DataSourceRef)
			}
		}
	}
	if verifiedReadback {
		if err := validateReadbackVerification(window, owner, root, checkSources); err != nil {
			return err
		}
	}
	for field := range root.SuccessFormState {
		if !validResourceSelector(field) || strings.Contains(field, ".") {
			return fmt.Errorf("%s.successFormState requires safe top-level field names", owner)
		}
	}
	var clearFields map[string]bool
	if len(root.ClearFormFields) > 0 {
		clearFields = make(map[string]bool, len(root.ClearFormFields))
		for _, field := range root.ClearFormFields {
			if !topLevelSelectionField(field) || clearFields[field] {
				return fmt.Errorf("%s.clearFormFields requires distinct, safe top-level field names", owner)
			}
			if _, both := root.SuccessFormState[field]; both {
				return fmt.Errorf("%s field %q occurs in both clearFormFields and successFormState", owner, field)
			}
			clearFields[field] = true
		}
	}
	if len(root.Before) == 0 && root.Group == nil {
		return nil
	}
	rootID := root.CommandID
	if rootID == "" {
		rootID = fallbackID
	}
	if rootID == "" {
		rootID = root.DataSourceRef
	}
	rootID = strings.TrimSpace(rootID)
	if root.Group != nil {
		if len(root.Group) == 0 || root.CommandID == "" || !validResourceSelector(root.CommandID) || strings.Contains(root.CommandID, ".") {
			return fmt.Errorf("%s.group requires a commandId and at least one member", owner)
		}
		if root.SettledFormPatch != "" || root.DataSourceRef != "" || root.Payload != nil || root.Reconcile != nil || root.InvocationParameter != "" ||
			len(root.Before)+len(root.CleanupState)+len(root.ResultState)+len(root.SuccessFormState)+len(root.ClearFormFields) != 0 ||
			root.ReceiptIdentity != nil || root.ReceiptWhen != nil || root.RejectedWhen != nil {
			return fmt.Errorf("%s.group: writer inputs, receipts and reconciliation belong to individual writes", owner)
		}
		if err := validateGroupCondition(window, root.ValidateWhen, owner+".validateWhen", checkSources); err != nil {
			return err
		}
	} else if err := validatePreparationWriter(window, owner, root, checkSources); err != nil {
		return err
	}
	ids := map[string]bool{rootID: true}
	validate := func(command *MutationCommand, location string) error {
		if command == nil {
			return fmt.Errorf("%s requires a command", location)
		}
		id := command.CommandID
		if !validResourceSelector(id) || strings.Contains(id, ".") || ids[id] {
			return fmt.Errorf("%s requires a distinct commandId usable as one selector segment", location)
		}
		ids[id] = true
		if option := command.reviewedFooterOption(); option != "" {
			return fmt.Errorf("%s.%s belongs on the root dialog footer", location, option)
		}
		if command.ReviewedScope != nil {
			return fmt.Errorf("%s: reviewedScope belongs on the root dialog footer", owner)
		}
		if command.PrepareRead != nil || command.SettledFormPatch != "" || command.SettledFormPatchSource != "" || len(command.SettledFormPatchFields) > 0 ||
			command.Recovery != nil || command.Group != nil || len(command.Before) > 0 || len(command.ClearFormFields) > 0 || command.Confirm != "" || command.ConfirmSelection != nil || command.SerializationGroup != "" ||
			len(command.PendingState)+len(command.SuccessState)+len(command.SuccessFormState)+len(command.ResultState)+len(command.ErrorState)+len(command.IndeterminateState)+len(command.CleanupState) > 0 ||
			len(command.Refresh) > 0 || command.Reconcile != nil {
			return fmt.Errorf("%s: confirmation, sequencing and result lifecycle belong to the root command", location)
		}
		return validatePreparationWriter(window, location, command, checkSources)
	}
	refs := map[string]bool{}
	for i, member := range root.Group {
		memberLocation := fmt.Sprintf("%s.group[%d]", owner, i)
		location := memberLocation + ".command"
		if err := validateGroupCondition(window, member.When, memberLocation+".when", checkSources); err != nil {
			return err
		}
		if err := validate(member.Command, location); err != nil {
			return err
		}
		if err := validateGroupCondition(window, member.Command.ValidateWhen, location+".validateWhen", checkSources); err != nil {
			return err
		}
		if err := validateWriterReceipt(member.Command, location); err != nil {
			return err
		}
		ref := member.Command.DataSourceRef
		if refs[ref] {
			return fmt.Errorf("%s requires a distinct writer datasource", location)
		}
		refs[ref] = true
	}
	if root.Group != nil {
		readers := make(map[string]bool, len(root.Refresh))
		for _, refresh := range root.Refresh {
			ref := refresh.DataSourceRef
			if strings.TrimSpace(ref) == "" || readers[ref] || refs[ref] {
				return fmt.Errorf("%s.refresh requires distinct reader datasources outside the group writers: %q", owner, ref)
			}
			if _, found := window.DataSource[ref]; checkSources && !found {
				return fmt.Errorf("%s.refresh references unknown datasource %s", owner, ref)
			}
			readers[ref] = true
		}
	}
	for i, step := range root.Before {
		location := fmt.Sprintf("%s.before[%d]", owner, i)
		if err := validate(step.Command, location+".command"); err != nil {
			return err
		}
		if err := validateWriterReceipt(step.Command, location+".command"); err != nil {
			return err
		}
		if field := step.ReuseReceiptForFile; field != "" {
			if !topLevelSelectionField(field) {
				return fmt.Errorf("%s.reuseReceiptForFile requires a safe top-level form field", location)
			}
			if step.Command.ReceiptWhen == nil && step.Command.ReceiptIdentity == nil {
				return fmt.Errorf("%s.reuseReceiptForFile requires receiptWhen or receiptIdentity on the preparation command", location)
			}
			if step.Cleanup != nil {
				return fmt.Errorf("%s.reuseReceiptForFile cannot be combined with cleanup on the same step", location)
			}
			if clearFields[field] {
				return fmt.Errorf("%s.reuseReceiptForFile field %q already occurs in clearFormFields or another preparation step", location, field)
			}
			if clearFields == nil {
				clearFields = make(map[string]bool)
			}
			clearFields[field] = true
		}
		if step.Cleanup != nil {
			if err := validate(step.Cleanup, location+".cleanup"); err != nil {
				return err
			}
			if step.Cleanup.ReceiptIdentity != nil {
				return fmt.Errorf("%s.cleanup.receiptIdentity is only supported on the root or a preparation command", location)
			}
			if step.Cleanup.RejectedWhen != nil {
				return fmt.Errorf("%s.cleanup.rejectedWhen is only supported on the root or a preparation command", location)
			}
			if step.Cleanup.ReceiptWhen != nil {
				if err := validateConditionTree(step.Cleanup.ReceiptWhen, location+".cleanup.receiptWhen", validateReceiptLeaf); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func validateGroupCondition(window *Window, condition map[string]any, owner string, checkSources bool) error {
	if condition == nil {
		return nil
	}
	return validateConditionTree(condition, owner, func(leaf map[string]any, at string) error {
		selectors, operators, bounds := 0, 0, 0
		for key, operand := range leaf {
			switch key {
			case "source":
				source, _ := operand.(string)
				switch strings.ToLower(source) {
				case "authorization", "windowform", "filter", "filters", "selection", "input", "metrics", "collection", "control", "formstatus", "row", "form":
				default:
					return fmt.Errorf("%s.source requires a supported condition scope", at)
				}
				continue
			case "dataSourceRef":
				ref, _ := operand.(string)
				if strings.TrimSpace(ref) == "" {
					return fmt.Errorf("%s.dataSourceRef requires a datasource", at)
				}
				if _, found := window.DataSource[ref]; checkSources && !found {
					return fmt.Errorf("%s references unknown datasource %s", at, ref)
				}
				continue
			case "field", "selector", "key":
				selector, _ := operand.(string)
				if !validResourceSelector(selector) {
					return fmt.Errorf("%s.%s requires a safe selector", at, key)
				}
				selectors++
				continue
			default:
				bound, err := validateInvocationConditionOperand(key, operand, at)
				if err != nil {
					return err
				}
				if bound {
					bounds++
				}
			}
			operators++
		}
		if selectors != 1 || (operators > 1 && operators != bounds) {
			return fmt.Errorf("%s requires one selector and either one predicate or numeric bounds", at)
		}
		return nil
	})
}

// Ordered invocations require a bound writer even when their input is prepared by a hook.
func validatePreparationWriter(window *Window, owner string, command *MutationCommand, checkSources bool) error {
	if strings.TrimSpace(command.DataSourceRef) == "" {
		return fmt.Errorf("%s requires a writer datasource", owner)
	}
	if command.Payload != nil {
		return validateCommandPayload(window, owner, command, checkSources)
	}
	if checkSources {
		if _, ok := window.DataSource[command.DataSourceRef]; !ok {
			return fmt.Errorf("%s references unknown datasource %s", owner, command.DataSourceRef)
		}
	}
	return nil
}

func (identity *ReceiptIdentity) validSelectors() bool {
	if !validResourceSelector(identity.Field) {
		return false
	}
	switch {
	case identity.Generated:
		return identity.SubmittedRows == "" && identity.SubmittedValues == "" && identity.SubmittedField == ""
	case identity.SubmittedValues != "":
		return identity.SubmittedRows == "" && identity.SubmittedField == "" && validResourceSelector(identity.SubmittedValues)
	default:
		return validResourceSelector(identity.SubmittedRows) && (identity.SubmittedField == "" || validResourceSelector(identity.SubmittedField))
	}
}

func validateWriterReceipt(command *MutationCommand, owner string) error {
	if identity := command.ReceiptIdentity; identity != nil {
		if field := identity.EnvelopeField; field != "" {
			if !topLevelSelectionField(field) || strings.Split(identity.Field, ".")[0] == field {
				return fmt.Errorf("%s.receiptIdentity.envelopeField requires a safe top-level field distinct from the identity", owner)
			}
			if command.Reconcile != nil && command.Reconcile.ResultPath != "" {
				return fmt.Errorf("%s.receiptIdentity.envelopeField cannot be combined with reconcile.resultPath", owner)
			}
		}
		if !identity.validSelectors() {
			return fmt.Errorf("%s.receiptIdentity requires a safe field and exactly one of generated, submittedRows or submittedValues", owner)
		}
	}
	if command.ReceiptWhen != nil {
		if err := validateConditionTree(command.ReceiptWhen, owner+".receiptWhen", validateReceiptLeaf); err != nil {
			return err
		}
	}
	if command.RejectedWhen == nil {
		return nil
	}
	if command.ReceiptWhen == nil && command.ReceiptIdentity == nil {
		return fmt.Errorf("%s.rejectedWhen requires receiptWhen or receiptIdentity", owner)
	}
	return validateConditionTree(command.RejectedWhen, owner+".rejectedWhen", validateReceiptLeaf)
}

func validateReceiptLeaf(leaf map[string]any, at string) error {
	if source, ok := leaf["source"].(string); !ok || source != "collection" {
		return fmt.Errorf("%s must use collection scope for the invocation receipt", at)
	}
	selectors, operators, bounds := 0, 0, 0
	for key, operand := range leaf {
		switch key {
		case "source":
			continue
		case "field", "selector", "key":
			selector, _ := operand.(string)
			index, _, _ := strings.Cut(selector, ".")
			n, err := strconv.ParseUint(index, 10, 32)
			if err != nil || strconv.FormatUint(n, 10) != index || !validResourceSelector(selector) {
				return fmt.Errorf("%s.%s requires a row index and an optional dotted path in the invocation receipt", at, key)
			}
			selectors++
			continue
		default:
			bound, err := validateInvocationConditionOperand(key, operand, at)
			if err != nil {
				return err
			}
			if bound {
				bounds++
			}
		}
		operators++
	}
	if selectors != 1 || (operators > 1 && bounds != operators) {
		return fmt.Errorf("%s requires one receipt selector and either one predicate or numeric bounds", at)
	}
	return nil
}

// Invocation conditions share the scalar rules used by authoring invariants
// and also support the two string predicates used by the runtime evaluator.
func validateInvocationConditionOperand(key string, operand any, at string) (bool, error) {
	switch key {
	case "contains":
		if !invariantScalar(operand) {
			return false, fmt.Errorf("%s.contains requires a scalar operand", at)
		}
	case "matches":
		if _, ok := operand.(string); !ok {
			return false, fmt.Errorf("%s.matches requires a string pattern", at)
		}
	default:
		return validateConditionOperand(key, operand, at)
	}
	return false, nil
}

func validateReviewedScope(window *Window, matches []ReviewedScopeMatch, checkSources bool) error {
	if len(matches) == 0 {
		return fmt.Errorf("reviewedScope requires at least one match")
	}
	for i, match := range matches {
		if !validResourceSelector(match.Parameter) || !validResourceSelector(match.Field) {
			return fmt.Errorf("reviewedScope[%d] requires safe parameter and field selectors", i)
		}
		switch match.Source {
		case "windowForm":
			if match.DataSourceRef != "" {
				return fmt.Errorf("reviewedScope[%d]: windowForm cannot reference a datasource", i)
			}
		case "collection", "metrics", "selection", "formStatus":
			if match.Source == "formStatus" && match.Field != "dirty" {
				return fmt.Errorf("reviewedScope[%d]: formStatus requires the dirty field", i)
			}
			if strings.TrimSpace(match.DataSourceRef) == "" {
				return fmt.Errorf("reviewedScope[%d]: %s requires a datasource", i, match.Source)
			}
			if _, exists := window.DataSource[match.DataSourceRef]; checkSources && !exists {
				return fmt.Errorf("reviewedScope[%d]: unknown datasource %s", i, match.DataSourceRef)
			}
		default:
			return fmt.Errorf("reviewedScope[%d]: unsupported source %q", i, match.Source)
		}
	}
	return nil
}
