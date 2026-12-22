package materializer

import (
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/viant/forge/backend/reporting/registry"
	reportspec "github.com/viant/forge/backend/reporting/spec"
	identity "github.com/viant/forge/backend/resource"
)

// Independently authored neutral source. Several logical datasets share a
// producer and a field name; the portable block catalog must retain identity.
func refinementFieldsEnvelope(t *testing.T) registry.ReportEnvelope {
	t.Helper()
	builder := json.RawMessage(`{"kind":"forge.reporting.builder","id":"regionalBuilder","reportBuilder":{"title":"Regional evidence","dataSourceRef":"rows","dimensions":[{"id":"region","key":"region","label":"Global region","paramPath":"dimensions.region","runtimeFilter":{"includeParamPath":"filters.values.globalRegions"}}],"measures":[{"id":"count","key":"count","label":"Count","paramPath":"measures.count","default":true}],"dataSources":[{"id":"regional","dataSourceRef":"rows","columnOptions":[{"key":"region","label":"Region","kind":"dimension","runtimeFilter":{"includeParamPath":"filters.values.regions"}},{"key":"category","label":"Category","kind":"dimension"},{"key":"count","label":"Count","kind":"measure"}],"request":{"limit":25,"offset":0,"filters":{},"dimensions":{"region":true,"category":true},"measures":{"count":true}}},{"id":"comparison","dataSourceRef":"rows","columnOptions":[{"key":"region","label":"Comparison region","kind":"dimension","runtimeFilter":{"includeParamPath":"filters.values.comparisonRegions"}},{"key":"count","label":"Count","kind":"measure"}],"request":{"limit":25,"offset":0,"filters":{},"dimensions":{"region":true},"measures":{"count":true}}}],"result":{"defaultMode":"table","pageSize":10}}}`)
	document := json.RawMessage(`{"version":1,"kind":"reportDocument","title":"Regional evidence","blocks":[{"id":"regionalChart","kind":"chartBlock","datasetRef":"regional","chartSpec":{"type":"bar","xField":"region","yFields":["count"]}},{"id":"regionalTable","kind":"tableBlock","datasetRef":"regional","columns":[{"key":"region","label":"Region"},{"key":"count","label":"Count"}]},{"id":"comparisonChart","kind":"chartBlock","datasetRef":"comparison","chartSpec":{"type":"bar","xField":"region","yFields":["count"]}}]}`)
	source := json.RawMessage(`{"id":"rows","cardinality":"collection","backend":{"kind":"inline","rows":[]}}`)
	return registry.ReportEnvelope{SchemaVersion: 1, Format: registry.AuthoredReportFormat, BuilderRef: "regionalBuilder", BuilderDefinition: builder, ReportDocument: document, State: json.RawMessage(`{"selectedDimensions":["region"],"selectedMeasures":["count"],"viewMode":"table"}`), DataSources: map[string]json.RawMessage{"rows": source}, Dependencies: []registry.ReportDependency{
		{Kind: "builder", ID: "regionalBuilder", ContentFingerprint: identity.ContentFingerprint(builder)},
		{Kind: "datasource", ID: "rows", ContentFingerprint: identity.ContentFingerprint(source)},
		{Kind: "report", ID: "report://example/regional", ContentFingerprint: identity.ContentFingerprint(document)},
	}}
}

func TestRuntimeRefinementFieldsNativeLoweringRoundTrip(t *testing.T) {
	envelope := refinementFieldsEnvelope(t)
	raw, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}
	lowered, err := Lower(t.Context(), raw)
	if err != nil {
		t.Fatal(err)
	}
	typed, err := reportspec.DecodeJSON(lowered)
	if err != nil {
		t.Fatal(err)
	}
	roundtrip, err := json.Marshal(typed)
	if err != nil {
		t.Fatal(err)
	}
	var portable struct {
		Blocks []struct {
			ID, Kind, DatasetRef string
			Runtime              map[string]any `json:"runtime"`
		}
	}
	if err = json.Unmarshal(roundtrip, &portable); err != nil {
		t.Fatal(err)
	}
	found := map[string]bool{}
	for _, block := range portable.Blocks {
		want := ""
		switch block.ID {
		case "regionalChart", "regionalTable":
			want = "filters.values.regions"
		case "comparisonChart":
			want = "filters.values.comparisonRegions"
		default:
			continue
		}
		found[block.ID] = true
		fields, ok := block.Runtime["refinementFields"].([]any)
		if !ok || len(fields) != 1 {
			t.Fatalf("%s lost admitted field metadata: %#v", block.ID, block.Runtime)
		}
		field := fields[0].(map[string]any)
		if field["runtimeFilter"].(map[string]any)["includeParamPath"] != want {
			t.Fatalf("%s borrowed another dataset binding: %#v", block.ID, field)
		}
	}
	if len(found) != 3 {
		t.Fatalf("missing compiled blocks: %#v", found)
	}
	var before, after map[string]any
	if err = json.Unmarshal(lowered, &before); err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(roundtrip, &after); err != nil {
		t.Fatal(err)
	}
	beforeBlocks := before["blocks"].([]any)
	afterBlocks := after["blocks"].([]any)
	for index, block := range beforeBlocks {
		if !reflect.DeepEqual(block.(map[string]any)["runtime"], afterBlocks[index].(map[string]any)["runtime"]) {
			t.Fatalf("native roundtrip lost runtime metadata for block %d", index)
		}
	}
}

func TestRuntimeRefinementFieldsNativeAuthoredOptOutAndInjection(t *testing.T) {
	for _, mode := range []string{"empty", "declared", "injected"} {
		t.Run(mode, func(t *testing.T) {
			envelope := refinementFieldsEnvelope(t)
			var document map[string]any
			if err := json.Unmarshal(envelope.ReportDocument, &document); err != nil {
				t.Fatal(err)
			}
			for _, value := range document["blocks"].([]any) {
				block := value.(map[string]any)
				if block["id"] != "regionalChart" && block["id"] != "regionalTable" {
					continue
				}
				fields := []any{}
				if mode != "empty" {
					path := "filters.values.regions"
					if mode == "injected" {
						path = "filters.values.globalRegions"
					}
					fields = append(fields, map[string]any{"key": "region", "runtimeFilter": map[string]any{"includeParamPath": path}})
				}
				block["runtime"] = map[string]any{"refinementFields": fields}
			}
			var err error
			envelope.ReportDocument, err = json.Marshal(document)
			if err != nil {
				t.Fatal(err)
			}
			for index, dependency := range envelope.Dependencies {
				if dependency.Kind == "report" {
					envelope.Dependencies[index].ContentFingerprint = identity.ContentFingerprint(envelope.ReportDocument)
				}
			}
			raw, err := json.Marshal(envelope)
			if err != nil {
				t.Fatal(err)
			}
			lowered, err := Lower(t.Context(), raw)
			if mode == "injected" {
				if err == nil {
					t.Fatal("undeclared explicit binding was accepted")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			typed, err := reportspec.DecodeJSON(lowered)
			if err != nil {
				t.Fatal(err)
			}
			for _, block := range typed.Blocks {
				if block.ID != "regionalChart" && block.ID != "regionalTable" {
					continue
				}
				fields, ok := block.Runtime["refinementFields"].([]any)
				want := 0
				if mode == "declared" {
					want = 1
				}
				if !ok || len(fields) != want {
					t.Fatalf("%s.%s changed authored catalog: %#v", mode, block.ID, block.Runtime)
				}
			}
		})
	}
}

func TestNativeComparisonViewportRetainsAllReportRows(t *testing.T) {
	encode := func(value any) json.RawMessage {
		data, err := json.Marshal(value)
		require.NoError(t, err)
		return data
	}
	envelope := refinementFieldsEnvelope(t)
	var document struct {
		Version int              `json:"version"`
		Kind    string           `json:"kind"`
		Title   string           `json:"title"`
		Blocks  []map[string]any `json:"blocks"`
	}
	require.NoError(t, json.Unmarshal(envelope.ReportDocument, &document))
	regional := document.Blocks[0]
	require.Equal(t, "regionalChart", regional["id"])
	chartSpec := regional["chartSpec"].(map[string]any)
	chartSpec["type"] = "horizontal_bar"
	chartSpec["appearance"] = "document"
	regional["runtime"] = map[string]any{"comparisonViewportRows": 10}
	envelope.ReportDocument = encode(document)
	for index := range envelope.Dependencies {
		if envelope.Dependencies[index].Kind == "report" {
			envelope.Dependencies[index].ContentFingerprint = identity.ContentFingerprint(envelope.ReportDocument)
		}
	}
	lowered, err := Lower(t.Context(), encode(envelope))
	require.NoError(t, err)
	specification, err := reportspec.DecodeJSON(lowered)
	require.NoError(t, err)
	for _, block := range specification.Blocks {
		if block.ID == "regionalChart" {
			require.Equal(t, float64(10), block.Runtime["comparisonViewportRows"])
		} else {
			require.NotContains(t, block.Runtime, "comparisonViewportRows")
		}
	}

	rows := make([]map[string]any, 12)
	for index := range rows {
		rows[index] = map[string]any{"region": fmt.Sprintf("Region %02d", index+1), "category": "Sample", "count": 20 - index}
	}
	payloads := make(map[string]json.RawMessage, len(specification.Datasets))
	for _, dataset := range specification.Datasets {
		resultRows := rows[:1]
		if dataset.ID == "regional" {
			resultRows = rows
		}
		payloads[dataset.ID] = encode(map[string]any{"rows": resultRows})
	}
	artifacts, err := Materialize(t.Context(), lowered, payloads)
	require.NoError(t, err)
	require.Contains(t, string(artifacts.ReportFill), `"comparisonViewportRows":10`)
	require.Contains(t, string(artifacts.ReportFill), "Region 12")
	require.Contains(t, string(artifacts.ReportPrint), "Region 12")
}
