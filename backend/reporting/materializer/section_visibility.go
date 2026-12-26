package materializer

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/dop251/goja"
)

// A single invocation on the existing pooled runtime evaluates only conditions
// from this section. No dataset rows or caller-supplied code enter the evaluator.
func hiddenFilterBlocks(ctx context.Context, scope json.RawMessage, indexed map[string]map[string]any, selected, common map[string]bool) (map[string]bool, error) {
	if len(scope) == 0 {
		return nil, nil
	}
	conditions := map[string]any{}
	for id := range selected {
		b := indexed[id]
		if common[id] || b["kind"] == "filterBarBlock" || b["kind"] == "sectionBlock" || b["kind"] == "tabGroupBlock" {
			continue
		}
		runtime, _ := b["runtime"].(map[string]any)
		if condition := runtime["visibleWhen"]; condition != nil {
			conditions[id] = condition
		}
	}
	if len(conditions) == 0 {
		return nil, nil
	}
	raw, err := json.Marshal(struct {
		Scope      json.RawMessage `json:"scope"`
		Conditions map[string]any  `json:"conditions"`
	}{scope, conditions})
	if err != nil {
		return nil, err
	}
	if len(raw) > 8<<20 {
		return nil, nil
	}
	programOnce.Do(func() { program, programError = goja.Compile("forge-authored-lowerer", bundle, true) })
	if programError != nil {
		return nil, programError
	}
	result, err := runTrustedEntry(ctx, program, "hiddenFilterBlocks", raw)
	if err != nil {
		return nil, fmt.Errorf("section filter visibility: %w", err)
	}
	var ids []string
	if err = json.Unmarshal([]byte(result), &ids); err != nil {
		return nil, fmt.Errorf("section filter result: %w", err)
	}
	hidden := make(map[string]bool, len(ids))
	for _, id := range ids {
		hidden[id] = true
	}
	return hidden, nil
}
