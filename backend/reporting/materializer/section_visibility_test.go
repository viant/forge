package materializer

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAppliedFilterSectionClosure(t *testing.T) {
	const fixture = `{
 "scope":{"params":[{"id":"mode","value":"current"},{"id":"metric","value":2}]},
 "datasets":[{"id":"current"},{"id":"prior"},{"id":"shared"},{"id":"detail"}],
 "blocks":[
 {"id":"tabs","kind":"tabGroupBlock","sectionIds":["summary","details"],"includeUnlistedSections":false},
 {"id":"summary","kind":"sectionBlock","title":"Summary","blockIds":["one","two","sharedChart"]},
 {"id":"one","kind":"kpiBlock","datasetRef":"current"},
 {"id":"two","kind":"containerBlock","childBlockIds":["priorChart","sharedChart"]},
 {"id":"priorChart","kind":"kpiBlock","datasetRef":"prior"},
 {"id":"sharedChart","kind":"kpiBlock","datasetRef":"shared"},
 {"id":"details","kind":"sectionBlock","title":"Details","blockIds":["detailChart"]},
 {"id":"detailChart","kind":"kpiBlock","datasetRef":"detail"}]}`
	for _, tc := range []struct {
		name, condition string
		hidden          bool
	}{
		{"applied filters", `{"all":[{"source":"filters","field":"mode","equals":"previous"},{"source":"filters","field":"metric","notEquals":1}]}`, true},
		{"visible", `{"source":"filters","field":"mode","equals":"current"}`, false},
		{"no input", `{"source":"filters","field":"missing","equals":"previous"}`, false},
		{"unresolved metric", `{"all":[{"source":"filters","field":"mode","equals":"previous"},{"source":"metrics","field":"available","equals":true}]}`, false},
		{"client state", `{"selector":"dashboard.selection.mode","equals":"previous"}`, false},
		{"type mismatch", `{"source":"filters","field":"metric","equals":"2"}`, false},
		{"malformed group", `{"all":[]}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var spec map[string]any
			require.NoError(t, json.Unmarshal([]byte(fixture), &spec))
			spec["blocks"].([]any)[3].(map[string]any)["runtime"] = map[string]any{"visibleWhen": json.RawMessage(tc.condition)}
			raw, err := json.Marshal(spec)
			require.NoError(t, err)
			plan, err := PlanInteractiveSection(t.Context(), raw, "summary")
			require.NoError(t, err)
			require.NotNil(t, plan)
			full := []string{"current", "prior", "shared"}
			require.Equal(t, full, PlanExplicitSection(raw, "summary").DatasetIDs)
			if !tc.hidden {
				require.Equal(t, full, plan.DatasetIDs)
				return
			}
			require.Equal(t, []string{"current", "shared"}, plan.DatasetIDs)
			require.NotContains(t, string(plan.Spec), `"two"`)
			require.NotContains(t, string(plan.Spec), "priorChart")
			require.Contains(t, string(plan.Spec), "sharedChart")
			require.Len(t, plan.Sections, 2)
		})
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := PlanInteractiveSection(ctx, []byte(fixture), "summary")
	require.ErrorIs(t, err, context.Canceled)
}
