package fenced

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// FillStaticBlock resolves a tableBlock, kpiBlock or badgesBlock against supplied static rows
// using the same column, source/display key, KPI, and badge rules as the fenced compiler.
// It does not fetch data or validate an entire report. The returned block owns a
// JSON clone of the definition; number tokens retain their original precision.
// Unsupported kinds and non-JSON definitions return nil and an error.
func FillStaticBlock(block map[string]any, rows []map[string]any) (map[string]any, error) {
	kind := textValue(block["kind"])
	if kind != "tableBlock" && kind != "kpiBlock" && kind != "badgesBlock" {
		return nil, fmt.Errorf("unsupported static report block kind %q", kind)
	}
	raw, err := json.Marshal(block)
	if err != nil {
		return nil, fmt.Errorf("clone static report block: %w", err)
	}
	var result map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(&result); err != nil {
		return nil, fmt.Errorf("clone static report block: %w", err)
	}
	fillStaticBlock(result, rows)
	return result, nil
}

// fillStaticBlock is shared with buildFillBlocks so its existing lenient
// normalization and field lookup behavior remain unchanged.
func fillStaticBlock(block map[string]any, rows []map[string]any) {
	switch textValue(block["kind"]) {
	case "badgesBlock":
		items := normalizeBadgeItems(block["items"], rows)
		block["items"] = items
		block["content"] = map[string]any{"title": block["title"], "rowCount": len(rows), "items": items}
	case "tableBlock":
		columns := normalizeColumns(block["columns"])
		block["columns"] = columns
		resolved := make([]any, 0, len(rows))
		for index, row := range rows {
			cells := make([]any, 0, len(columns))
			for _, column := range columns {
				key := textValue(column["key"])
				sourceKey := textValue(column["sourceKey"])
				if sourceKey == "" {
					sourceKey = key
				}
				displayKey := textValue(column["displayKey"])
				if displayKey == "" {
					displayKey = sourceKey
				}
				value := row[sourceKey]
				display := value
				if candidate, ok := row[displayKey]; ok {
					display = candidate
				}
				cells = append(cells, map[string]any{"key": key, "sourceKey": sourceKey, "displayKey": displayKey, "value": value, "displayValue": display, "visualState": nil})
			}
			resolved = append(resolved, map[string]any{"rowIndex": index, "cells": cells})
		}
		block["content"] = map[string]any{"columns": columns, "rowCount": len(rows), "resolvedRows": resolved}
	case "kpiBlock":
		field := textValue(block["valueField"])
		secondaryField := textValue(block["secondaryField"])
		if field == "" {
			field = textValue(block["valueKey"])
			delete(block, "valueKey")
			block["valueField"] = field
		}
		value := any(nil)
		secondaryValue := any(nil)
		if len(rows) > 0 {
			value = rows[0][field]
			if secondaryField != "" {
				secondaryValue = rows[0][secondaryField]
			}
		}
		block["content"] = map[string]any{
			"title": block["title"], "description": block["description"],
			"valueField": field, "valueLabel": block["valueLabel"], "valueFormat": block["valueFormat"],
			"suffix": block["suffix"], "tone": block["tone"],
			"value": value, "rowCount": len(rows), "secondaryField": secondaryField,
			"secondaryLabel": block["secondaryLabel"], "secondaryFormat": block["secondaryFormat"],
			"secondaryTrend": block["secondaryTrend"], "secondaryValue": secondaryValue,
		}
	}
}
