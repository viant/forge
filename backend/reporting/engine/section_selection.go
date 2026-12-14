package reporting

import (
	"bytes"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"

	"github.com/viant/forge/backend/reporting/materializer"
)

// A definition may narrow its presentation for an explicit invocation value.
// Selection cannot add a datasource or change the report's immutable authority.
type sectionSelection struct {
	Parameter string `json:"parameter"`
	Value     any    `json:"value"`
	SectionID string `json:"sectionId"`
}

func readSectionSelection(metadata json.RawMessage) (*sectionSelection, error) {
	metadata = bytes.TrimSpace(metadata)
	if len(metadata) == 0 || metadata[0] != '{' {
		return nil, nil
	}
	var fields struct {
		Selection json.RawMessage `json:"sectionSelection"`
	}
	if err := json.Unmarshal(metadata, &fields); err != nil {
		return nil, err
	}
	if fields.Selection == nil {
		return nil, nil
	}
	var rule sectionSelection
	decoder := json.NewDecoder(bytes.NewReader(fields.Selection))
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(&rule); err != nil {
		return nil, fmt.Errorf("invalid report section selection: %w", err)
	}
	if rule.Parameter == "" || strings.TrimSpace(rule.Parameter) != rule.Parameter || rule.SectionID == "" || strings.TrimSpace(rule.SectionID) != rule.SectionID {
		return nil, fmt.Errorf("report section selection requires a parameter and section ID")
	}
	switch rule.Value.(type) {
	case string, bool, json.Number:
		return &rule, nil
	default:
		return nil, fmt.Errorf("report section selection requires a scalar value")
	}
}

func (rule *sectionSelection) matches(parameters map[string]any) (bool, error) {
	if rule == nil {
		return false, nil
	}
	value, supplied := parameters[rule.Parameter]
	if !supplied {
		return false, nil
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return false, err
	}
	var scalar any
	if err := decodeNativeScopeJSON(encoded, &scalar); err != nil {
		return false, err
	}
	if reflect.TypeOf(rule.Value) != reflect.TypeOf(scalar) {
		return false, fmt.Errorf("invalid parameter type for report section selection %q", rule.Parameter)
	}
	return sameNativeScopeValue(rule.Value, scalar), nil
}

func exactSectionPlan(spec json.RawMessage, sectionID string) (*materializer.SectionPlan, error) {
	plan := materializer.PlanExplicitSection(spec, sectionID)
	if plan == nil || plan.SectionID != sectionID {
		return nil, fmt.Errorf("report section is unavailable")
	}
	return plan, nil
}
