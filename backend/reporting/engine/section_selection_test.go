package reporting

import (
	"bytes"
	"context"
	"encoding/json"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/viant/forge/backend/reporting/export/xlsx"
	"github.com/viant/forge/backend/reporting/fill"
	"github.com/xuri/excelize/v2"
)

func TestConfiguredSectionExecutionAndExports(t *testing.T) {
	var calls atomic.Int32
	service, request := sectionExecutionWithMetadata(t, json.RawMessage(`{"sectionSelection":{"parameter":"abbreviated","value":true,"sectionId":"detail"}}`), func(context.Context, string) error { calls.Add(1); return nil })
	ctx := t.Context()
	request.FillOnly = false
	for _, tc := range []struct {
		name       string
		parameters map[string]any
		count      int32
	}{{"omitted", nil, 3}, {"false", map[string]any{"abbreviated": false}, 3}, {"true", map[string]any{"abbreviated": true}, 2}} {
		t.Run(tc.name, func(t *testing.T) {
			calls.Store(0)
			request.Parameters = tc.parameters
			result, err := service.ExecuteResource(ctx, request)
			require.NoError(t, err)
			require.Equal(t, tc.count, calls.Load())
			require.Len(t, result.Datasets, int(tc.count))
			parsed, err := reportfill.DecodeDatasourceJSON(result.ReportFill)
			require.NoError(t, err)
			data, err := xlsx.RenderDashboard(parsed)
			require.NoError(t, err)
			book, err := excelize.OpenReader(bytes.NewReader(data))
			require.NoError(t, err)
			defer book.Close()
			if tc.count == 2 {
				require.Len(t, result.Sections, 1)
				require.Equal(t, "detail", result.Sections[0].ID)
				require.NotContains(t, string(result.ReportPrint), "priorMetric")
				require.NotContains(t, result.Datasets, "comparison")
				require.NotContains(t, book.GetSheetList(), "Overview")
				require.NotContains(t, book.GetSheetList(), "Data comparison")
			} else {
				require.Contains(t, result.Datasets, "comparison")
				require.Contains(t, string(result.ReportPrint), "priorMetric")
				require.Contains(t, book.GetSheetList(), "Overview")
			}
			require.Contains(t, book.GetSheetList(), "Detail")
		})
	}

	request.FillOnly = true
	request.Parameters = map[string]any{"abbreviated": true}
	prepared, err := service.PrepareReport(ctx, &CompileRequest{Resource: request.Resource})
	require.NoError(t, err)
	request.SectionID = "detail"
	calls.Store(0)
	result, err := service.ExecutePreparedReport(ctx, prepared, request)
	require.NoError(t, err)
	require.Len(t, result.Sections, 1)
	require.EqualValues(t, 2, calls.Load())
	request.SectionID = "overview"
	_, err = service.ExecutePreparedReport(ctx, prepared, request)
	require.Error(t, err)
	require.EqualValues(t, 2, calls.Load())
	request.SectionID = ""
	request.DatasetIDs = []string{"daily", "comparison"}
	_, err = service.ExecuteResource(ctx, request)
	require.Error(t, err)
	require.EqualValues(t, 2, calls.Load())
	request.DatasetIDs = nil

	table := "detailTable"
	request.TableBlockID = &table
	calls.Store(0)
	result, err = service.ExecuteResource(ctx, request)
	require.NoError(t, err)
	require.EqualValues(t, 1, calls.Load())
	require.Contains(t, result.Datasets, "daily")

	table = "missingTable"
	_, err = service.ExecuteResource(ctx, request)
	require.Error(t, err)
	require.EqualValues(t, 1, calls.Load())
	request.TableBlockID = nil
	request.Parameters = map[string]any{"abbreviated": "true"}
	_, err = service.ExecuteResource(ctx, request)
	require.Error(t, err)
	require.EqualValues(t, 1, calls.Load())
}

func TestInvalidAuthoredSectionSelectionRejectsBeforeFetch(t *testing.T) {
	for _, raw := range []string{
		`{"sectionSelection":null}`,
		`{"sectionSelection":{"parameter":"mode","sectionId":"detail","value":{}}}`,
		`{"sectionSelection":{"parameter":"mode","sectionId":"detail","extra":1,"value":true}}`,
		`{"sectionSelection":{"parameter":"mode","sectionId":"missing","value":true}}`,
	} {
		t.Run(raw, func(t *testing.T) {
			service, req := sectionExecutionWithMetadata(t, json.RawMessage(raw), func(context.Context, string) error { t.Error("unexpected datasource fetch"); return nil })
			req.Parameters = map[string]any{"mode": true}
			out, err := service.ExecuteResource(t.Context(), req)
			require.Error(t, err)
			require.Nil(t, out)
		})
	}
}

func TestConfiguredSectionRejectsExistingTableFromAnotherSection(t *testing.T) {
	service, request := sectionExecutionWithMetadata(t, json.RawMessage(`{"sectionSelection":{"parameter":"mode","value":"compact","sectionId":"overview"}}`), func(context.Context, string) error { t.Fatal("unexpected fetch"); return nil })
	request.Parameters = map[string]any{"mode": "compact"}
	table := "detailTable"
	request.TableBlockID = &table
	out, err := service.ExecuteResource(t.Context(), request)
	require.Error(t, err)
	require.Nil(t, out)
}
