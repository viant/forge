package fenced

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/stretchr/testify/require"
)

// Fixtures are authored synthetic examples of the shared report contracts.
func TestFillStaticBlockTableKeysAndFormats(t *testing.T) {
	block := map[string]any{
		"kind": "tableBlock", "id": "detail", "title": "Details", "datasetRef": "rows",
		"columns": []any{
			map[string]any{"key": "record", "sourceKey": "recordId", "displayKey": "recordName", "label": "Record", "format": "integer"},
			map[string]any{"key": "ratio", "format": "number5"},
			map[string]any{"key": "amount", "sourceKey": "rawAmount", "displayKey": "absentDisplay", "format": "currency"},
		},
	}
	rows := []map[string]any{{"recordId": json.Number("9007199254740993"), "recordName": "Record α", "ratio": 0.123456, "rawAmount": 12.5}}
	filled, err := FillStaticBlock(block, rows)
	require.NoError(t, err)
	content := filled["content"].(map[string]any)
	require.Equal(t, 1, content["rowCount"])
	columns := content["columns"].([]map[string]any)
	require.Equal(t, "integer", columns[0]["format"])
	require.Equal(t, "number5", columns[1]["format"])
	require.Equal(t, "currency", columns[2]["format"])
	resolved := content["resolvedRows"].([]any)
	row := resolved[0].(map[string]any)
	require.Equal(t, 0, row["rowIndex"])
	cells := row["cells"].([]any)
	require.Equal(t, map[string]any{
		"key": "record", "sourceKey": "recordId", "displayKey": "recordName", "value": json.Number("9007199254740993"), "displayValue": "Record α", "visualState": nil,
	}, cells[0])
	require.Equal(t, 0.123456, cells[1].(map[string]any)["displayValue"])
	require.Equal(t, 12.5, cells[2].(map[string]any)["displayValue"])
	// Filling retains raw display values and authored formats; presentation uses
	// the same formatter as the existing compiler and exports.
	require.Equal(t, "0.12346", FormatValue(cells[1].(map[string]any)["displayValue"], columns[1]["format"].(string)))
	require.Equal(t, "$12.50", FormatValue(cells[2].(map[string]any)["displayValue"], columns[2]["format"].(string)))
	native := buildFillBlocks([]map[string]any{block}, []any{map[string]any{"id": "rows", "rows": rows}})
	require.Equal(t, native[0], filled)
}

func TestFillStaticBlockKPIValueAndSecondary(t *testing.T) {
	block := map[string]any{
		"id": "count", "kind": "kpiBlock", "title": "Count", "datasetRef": "summary", "valueKey": "count", "valueFormat": "integer", "suffix": " items",
		"secondaryField": "change", "secondaryLabel": "Change", "secondaryFormat": "percentFraction", "secondaryTrend": true,
	}
	rows := []map[string]any{{"count": 1200, "change": 0.08}, {"count": 99, "change": -0.5}}
	filled, err := FillStaticBlock(block, rows)
	require.NoError(t, err)
	_, legacyKey := filled["valueKey"]
	require.False(t, legacyKey)
	require.Equal(t, "count", filled["valueField"])
	content := filled["content"].(map[string]any)
	require.Equal(t, 1200, content["value"])
	require.Equal(t, 0.08, content["secondaryValue"])
	require.Equal(t, 2, content["rowCount"])
	require.Equal(t, "integer", content["valueFormat"])
	require.Equal(t, " items", content["suffix"])
	require.Equal(t, "percentFraction", content["secondaryFormat"])
	require.Equal(t, "Change", content["secondaryLabel"])
	require.Equal(t, true, content["secondaryTrend"])
	require.Equal(t, "8.0%", FormatValue(content["secondaryValue"], content["secondaryFormat"].(string)))
	native := buildFillBlocks([]map[string]any{block}, []any{map[string]any{"id": "summary", "rows": rows}})
	require.Equal(t, native[0], filled)
	require.Equal(t, "count", block["valueKey"], "legacy normalization must not mutate the input definition")
	_, mutated := block["valueField"]
	require.False(t, mutated)
}

func TestFillStaticBlockEmptyAndNullValuesRemainLenient(t *testing.T) {
	for _, rows := range [][]map[string]any{nil, {}, {nil}, {{"value": nil}}} {
		filled, err := FillStaticBlock(map[string]any{"kind": "kpiBlock", "valueField": "value", "secondaryField": "change"}, rows)
		require.NoError(t, err)
		content := filled["content"].(map[string]any)
		require.Nil(t, content["value"])
		require.Nil(t, content["secondaryValue"])
		require.Equal(t, len(rows), content["rowCount"])
		require.Equal(t, "—", FormatValue(content["value"], "currency"))
	}
	block := map[string]any{"kind": "tableBlock", "datasetRef": "rows", "columns": []any{map[string]any{"key": "value", "displayKey": "display"}, "ignored non-map column"}}
	rows := []map[string]any{{"value": 1, "display": nil}, {}}
	filled, err := FillStaticBlock(block, rows)
	require.NoError(t, err)
	content := filled["content"].(map[string]any)
	require.Len(t, content["columns"], 1)
	for _, raw := range content["resolvedRows"].([]any) {
		cells := raw.(map[string]any)["cells"].([]any)
		require.Nil(t, cells[0].(map[string]any)["displayValue"])
	}
	native := buildFillBlocks([]map[string]any{block}, []any{map[string]any{"id": "rows", "rows": rows}})
	require.Equal(t, native[0], filled)
	filled, err = FillStaticBlock(map[string]any{"kind": "tableBlock"}, nil)
	require.NoError(t, err)
	content = filled["content"].(map[string]any)
	require.Empty(t, content["columns"])
	require.Empty(t, content["resolvedRows"])
	require.Equal(t, 0, content["rowCount"])
}

func TestFillStaticBlockClonePreservesNumberTokensAndInputs(t *testing.T) {
	block := map[string]any{
		"kind": "tableBlock", "title": "Details",
		"columns": []map[string]any{{"key": "count", "label": "Count", "cellVisual": map[string]any{"kind": "dataBar", "max": json.Number("9007199254740993")}}},
	}
	rows := []map[string]any{{"count": json.Number("9007199254740993")}}
	beforeBlock, err := json.Marshal(block)
	require.NoError(t, err)
	beforeRows, err := json.Marshal(rows)
	require.NoError(t, err)
	filled, err := FillStaticBlock(block, rows)
	require.NoError(t, err)
	columns := filled["columns"].([]map[string]any)
	visual := columns[0]["cellVisual"].(map[string]any)
	require.Equal(t, json.Number("9007199254740993"), visual["max"])
	filled["title"] = "Changed returned definition"
	columns[0]["label"] = "Changed returned label"
	visual["max"] = json.Number("1")
	afterBlock, err := json.Marshal(block)
	require.NoError(t, err)
	afterRows, err := json.Marshal(rows)
	require.NoError(t, err)
	require.Equal(t, beforeBlock, afterBlock)
	require.Equal(t, beforeRows, afterRows)
}

func TestFillStaticBlockErrorsReturnNoPartialResult(t *testing.T) {
	for _, block := range []map[string]any{
		nil,
		{},
		{"kind": "chartBlock"},
		{"kind": "kpiBlock", "valueKey": "count", "unsupported": func() {}},
		{"kind": "tableBlock", "unsupported": math.NaN()},
	} {
		filled, err := FillStaticBlock(block, []map[string]any{{"count": 1}})
		require.Error(t, err)
		require.Nil(t, filled)
		if block != nil && block["kind"] == "kpiBlock" {
			require.Equal(t, "count", block["valueKey"])
			_, mutated := block["valueField"]
			require.False(t, mutated)
		}
	}
}
