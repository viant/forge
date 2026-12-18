package fenced

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestStaticBadgesShareNativeCompilerSemantics(t *testing.T) {
	for _, rows := range [][]map[string]any{nil, {}, {{"state": "ready", "value": nil}}, {{"state": "ready"}, {"state": "other"}}} {
		block := map[string]any{"id": "badges", "kind": "badgesBlock", "title": "Checks", "datasetRef": "rows", "items": []any{
			map[string]any{"id": "state", "label": "State", "valueField": "state", "value": "literal", "rules": []any{map[string]any{"value": "ready", "label": "Available", "tone": "success"}}},
			map[string]any{"id": "fixed", "label": "Fixed", "value": "unchanged"},
			map[string]any{"id": "missing", "label": "Missing", "valueField": "absent"},
			map[string]any{"id": "explicit", "label": "Explicit", "value": true, "displayValue": "Yes"},
			map[string]any{"id": "money", "label": "Amount", "value": 12.5, "format": "currency"},
			map[string]any{"id": "identifier", "label": "Identifier", "value": "0009007199254740993", "displayValue": "0009007199254740993"},
		}}
		before, _ := json.Marshal(block)
		beforeRows, _ := json.Marshal(rows)
		filled, err := FillStaticBlock(block, rows)
		require.NoError(t, err)
		native := buildFillBlocks([]map[string]any{block}, []any{map[string]any{"id": "rows", "rows": rows}})
		require.Equal(t, native[0], filled)
		items := filled["content"].(map[string]any)["items"].([]any)
		require.Equal(t, "unchanged", items[1].(map[string]any)["displayValue"])
		require.Equal(t, "—", items[2].(map[string]any)["displayValue"])
		require.Equal(t, "Yes", items[3].(map[string]any)["displayValue"])
		require.Equal(t, "$12.50", items[4].(map[string]any)["displayValue"])
		require.Equal(t, "0009007199254740993", items[5].(map[string]any)["displayValue"])
		if len(rows) > 0 {
			require.Equal(t, "Available", items[0].(map[string]any)["displayValue"])
			require.Equal(t, "success", items[0].(map[string]any)["tone"])
		}
		after, _ := json.Marshal(block)
		afterRows, _ := json.Marshal(rows)
		require.Equal(t, before, after)
		require.Equal(t, beforeRows, afterRows)
	}
}
