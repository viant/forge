package types

import "testing"

func TestReviewOnlyDeclaredDirtyField(t *testing.T) {
	window := &Window{DataSource: map[string]DataSource{"draft": {}}}
	for _, tc := range []struct {
		field, ref string
		valid      bool
	}{
		{"dirty", "draft", true},
		{"dirty", "missing", false},
		{"dirty", "", false},
		{"version", "draft", false},
		{"dirty.text", "draft", false},
	} {
		scope := []ReviewedScopeMatch{{Parameter: "edited", Source: "formStatus", DataSourceRef: tc.ref, Field: tc.field}}
		if err := validateReviewedScope(window, scope, true); (err == nil) != tc.valid {
			t.Errorf("review %q.%s: %v", tc.ref, tc.field, err)
		}
	}
}
