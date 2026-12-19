// SPDX-License-Identifier: Apache-2.0
// Generic Forge data execution extracted from Viant Agently Core.
package datasource_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/viant/forge/backend/datasource"
	dsproto "github.com/viant/forge/backend/datasource/contract"
	"gopkg.in/yaml.v3"
)

type compositeExecutor struct {
	mu    sync.Mutex
	calls []string
}

func (e *compositeExecutor) Execute(_ context.Context, name string, args map[string]interface{}) (string, error) {
	e.mu.Lock()
	e.calls = append(e.calls, name)
	e.mu.Unlock()
	switch name {
	case "platform:first":
		return `{"data":[{"id":2,"name":"Beta"}]}`, nil
	case "platform:second":
		return `{"data":[{"sourceId":1,"label":"Alpha"}]}`, nil
	case "platform:forbidden":
		return "", &dsproto.UpstreamAuthorizationError{Status: 403}
	case "platform:missing":
		return "", fmt.Errorf("not found or access denied")
	case "platform:seed":
		return `{"data":[{"dimensions":[{"namespace":"category.type","targets":["2"],"exclusions":["3"]},{"namespace":"unsupported.type","targets":["9"]}]}]}`, nil
	case "platform:empty-seed":
		return `{"data":[{"dimensions":[]}]}`, nil
	case "platform:resolve":
		if args["Field"] != "CATEGORY_TYPE" {
			return "", fmt.Errorf("unexpected mapped field: %#v", args["Field"])
		}
		body, _ := args["Body"].(map[string]interface{})
		lookups, _ := body["treeLookupParam"].([]map[string]interface{})
		if len(lookups) != 2 || lookups[0]["namespace"] != "category.type" || lookups[1]["id"] != "3" {
			return "", fmt.Errorf("unexpected lookup list: %#v", body["treeLookupParam"])
		}
		return `{"data":{"map":{"2":{"displayName":"Mobile","displayPath":"Device"},"3":{"displayName":"Desktop","displayPath":"Device"}}}}`, nil
	default:
		return "", fmt.Errorf("unexpected tool %q", name)
	}
}

func TestFetchMCPToolsMapsConstantsAndSorts(t *testing.T) {
	store := datasource.NewMemoryStore()
	store.Put(&dsproto.DataSource{
		ID: "composite",
		Backend: &dsproto.Backend{
			Kind: dsproto.BackendMCPTools,
			Calls: []dsproto.MCPCall{
				{Service: "platform", Method: "first", FieldMap: map[string]string{"id": "id", "name": "name"}, Constants: map[string]interface{}{"type": "one"}},
				{Service: "platform", Method: "second", FieldMap: map[string]string{"id": "sourceId", "name": "label"}, Constants: map[string]interface{}{"type": "two"}},
				{Service: "platform", Method: "missing", IgnoreNotFound: true},
			},
			Sort: []dsproto.SortField{{Field: "name", Direction: "asc"}},
		},
	})
	executor := &compositeExecutor{}
	service := datasource.New(datasource.Options{Store: store, Executor: executor})
	got, err := service.Fetch(aliceCtx(), "composite", nil, datasource.FetchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Rows) != 2 || got.Rows[0]["name"] != "Alpha" || got.Rows[1]["type"] != "one" {
		t.Fatalf("unexpected composite rows: %#v", got.Rows)
	}
}

func TestFetchMCPFanoutResolvesValueSetsAndResultMap(t *testing.T) {
	store := datasource.NewMemoryStore()
	store.Put(&dsproto.DataSource{
		ID: "fanout",
		Backend: &dsproto.Backend{
			Kind: dsproto.BackendMCPFanout,
			Fanout: &dsproto.MCPFanout{
				Seed:          dsproto.MCPCall{Service: "platform", Method: "seed"},
				ItemsSelector: "data.0.dimensions",
				Call: dsproto.MCPCall{
					Service: "platform", Method: "resolve",
					Args:      map[string]string{"Field": "item.namespace", "Body.model.resourceId": "inputs.ResourceId"},
					Pinned:    map[string]interface{}{"Operation": "map"},
					ValueMaps: map[string]map[string]interface{}{"Field": {"category.type": "CATEGORY_TYPE"}},
				},
				ValueSets: []dsproto.ValueSet{
					{Selector: "targets", Constants: map[string]interface{}{"excluded": false}},
					{Selector: "exclusions", Constants: map[string]interface{}{"excluded": true}},
				},
				ListArgument: &dsproto.ListArgument{Target: "Body.treeLookupParam", Fields: map[string]string{"namespace": "item.namespace", "id": "selection.value"}},
				ResultMap:    "data.map", ResultKey: "selection.value", IncludeUnresolved: true,
				UnmappedAsUnresolved: true,
				FieldMap:             map[string]string{"namespace": "item.namespace", "id": "selection.value", "excluded": "selection.excluded", "displayName": "result.displayName"},
			},
			Sort: []dsproto.SortField{{Field: "id", Direction: "asc"}},
		},
	})
	executor := &compositeExecutor{}
	service := datasource.New(datasource.Options{Store: store, Executor: executor})
	got, err := service.Fetch(aliceCtx(), "fanout", map[string]interface{}{"ResourceId": 42}, datasource.FetchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Rows) != 3 {
		t.Fatalf("expected three fanout rows, got %#v", got.Rows)
	}
	if got.Rows[0]["displayName"] != "Mobile" || got.Rows[0]["excluded"] != false || got.Rows[1]["displayName"] != "Desktop" || got.Rows[1]["excluded"] != true {
		t.Fatalf("unexpected fanout rows: %#v", got.Rows)
	}
	if got.Rows[2]["namespace"] != "unsupported.type" || got.Rows[2]["displayName"] != nil {
		t.Fatalf("unmapped value must remain an unresolved row: %#v", got.Rows[2])
	}
}

func TestFetchMCPFanoutPreservesCompletedEmptyCollection(t *testing.T) {
	store := datasource.NewMemoryStore()
	store.Put(&dsproto.DataSource{
		ID: "empty_fanout",
		Backend: &dsproto.Backend{
			Kind: dsproto.BackendMCPFanout,
			Fanout: &dsproto.MCPFanout{
				Seed:          dsproto.MCPCall{Service: "platform", Method: "empty-seed"},
				ItemsSelector: "data.0.dimensions",
				Call:          dsproto.MCPCall{Service: "platform", Method: "resolve"},
			},
		},
	})
	service := datasource.New(datasource.Options{Store: store, Executor: &compositeExecutor{}})
	got, err := service.Fetch(aliceCtx(), "empty_fanout", nil, datasource.FetchOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Rows == nil || len(got.Rows) != 0 {
		t.Fatalf("completed empty fanout must return a non-nil empty collection, got %#v", got.Rows)
	}
	encoded, err := json.Marshal(got.Rows)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != "[]" {
		t.Fatalf("completed empty fanout must serialize as [], got %s", encoded)
	}
}

type fanoutSeedExecutor func(context.Context, string, map[string]interface{}) (string, error)

func (execute fanoutSeedExecutor) Execute(ctx context.Context, name string, args map[string]interface{}) (string, error) {
	return execute(ctx, name, args)
}

func TestFanoutResultRows(t *testing.T) {
	denied := &dsproto.UpstreamAuthorizationError{Status: 403}
	for _, tc := range []struct {
		name, seed, rows    string
		seedErr, childErr   error
		wantRows, wantCalls int
		wantErr             bool
	}{
		{"authorized", `{"data":[{"id":7}]}`, `{"data":[{"key":"a","internal":1},{"key":"b"}]}`, nil, nil, 2, 1, false},
		{"none", `{"data":[]}`, "", nil, nil, 0, 0, false},
		{"denied", "", "", denied, nil, 0, 0, true},
		{"invalid seed", `{"data":[null]}`, "", nil, nil, 0, 0, true},
		{"absent identity", `{"data":[{}]}`, "", nil, nil, 0, 0, true},
		{"missing rows", `{"data":[{"id":7}]}`, `{}`, nil, nil, 0, 1, true},
		{"invalid child", `{"data":[{"id":7}]}`, `{"data":[{"key":"a"},false]}`, nil, nil, 0, 1, true},
		{"empty child", `{"data":[{"id":7}]}`, `{"data":[]}`, nil, nil, 0, 1, false},
		{"cancelled", `{"data":[{"id":7}]}`, "", nil, context.Canceled, 0, 1, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var source dsproto.DataSource
			if err := yaml.Unmarshal([]byte(`id: scoped
cache: {enabled: false}
backend:
  kind: mcp_fanout
  fanout:
    seed: {service: directory, method: visible, args: {id: inputs.requested}}
    itemsSelector: data
    call: {service: analytics, method: rows, args: {filters.ids.0: item.id}}
    resultRows: data
    fieldMap: {owner: item.id, label: result.key}
`), &source); err != nil {
				t.Fatal(err)
			}
			store := datasource.NewMemoryStore()
			store.Put(&source)
			seeds, calls := 0, 0
			executor := fanoutSeedExecutor(func(_ context.Context, name string, args map[string]interface{}) (string, error) {
				if name == "directory:visible" {
					seeds++
					return tc.seed, tc.seedErr
				}
				calls++
				wire, _ := json.Marshal(args)
				if name != "analytics:rows" || string(wire) != `{"filters":{"ids":[7]}}` {
					t.Errorf("unexpected child %s %s", name, wire)
				}
				return tc.rows, tc.childErr
			})
			svc := datasource.New(datasource.Options{Store: store, Executor: executor})
			for i := 1; i <= 2; i++ {
				got, err := svc.Fetch(aliceCtx(), "scoped", map[string]interface{}{"requested": 99, "filters.ids.0": 99}, datasource.FetchOptions{})
				if (err != nil) != tc.wantErr || seeds != i || calls != i*tc.wantCalls {
					t.Fatalf("seed=%d child=%d error=%v", seeds, calls, err)
				}
				if tc.seedErr == denied && !errors.Is(err, dsproto.ErrDatasourceDenied) || tc.childErr != nil && !errors.Is(err, tc.childErr) {
					t.Fatalf("lost cause: %v", err)
				}
				if err == nil {
					if len(got.Rows) != tc.wantRows {
						t.Fatalf("got %d rows", len(got.Rows))
					}
					if tc.wantRows == 2 && (got.Rows[0]["owner"] != float64(7) || got.Rows[0]["label"] != "a" || got.Rows[1]["label"] != "b" || len(got.Rows[0]) != 2) {
						t.Fatalf("bad projection: %v", got.Rows)
					}
				}
			}
		})
	}
}

func TestFetchMCPFanoutEmptyItemsWhen(t *testing.T) {
	unavailable := errors.New("upstream unavailable")
	for _, tc := range []struct {
		name, payload, errorText string
		upstream, wantError      error
		legacy, abort            bool
		wantRow                  bool
	}{
		{name: "explicit null", payload: `{"data":[{"type":"custom","items":null}]}`},
		{name: "omitted", payload: `{"data":[{"type":"custom"}]}`},
		{name: "ordinary empty", payload: `{"data":[{"type":"standard","items":[]}]}`},
		{name: "present items still resolve", payload: `{"data":[{"type":"custom","items":[{"id":"7"}]}]}`, wantRow: true},
		{name: "standard missing", payload: `{"data":[{"type":"standard"}]}`, errorText: "did not resolve"},
		{name: "missing seed row", payload: `{"data":[]}`, errorText: "did not resolve"},
		{name: "missing discriminator", payload: `{"data":[{"items":null}]}`, errorText: "did not resolve"},
		{name: "wrong discriminator type", payload: `{"data":[{"type":["custom"]}]}`, errorText: "did not resolve"},
		{name: "scalar items", payload: `{"data":[{"type":"custom","items":false}]}`, errorText: "array of objects"},
		{name: "mixed items", payload: `{"data":[{"type":"custom","items":[{},null]}]}`, errorText: "array of objects"},
		{name: "invalid JSON", payload: `{"data":[`, errorText: "decode result"},
		{name: "denied", upstream: &dsproto.UpstreamAuthorizationError{Status: 403}, wantError: dsproto.ErrDatasourceDenied},
		{name: "unavailable", upstream: unavailable, wantError: unavailable},
		{name: "canceled during seed", payload: `{"data":[{"type":"custom"}]}`, abort: true, wantError: context.Canceled},
		{name: "default retains missing error", payload: `{"data":[{"type":"custom"}]}`, legacy: true, errorText: "did not resolve"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(aliceCtx())
			defer cancel()
			fanout := &dsproto.MCPFanout{
				Seed:           dsproto.MCPCall{Service: "platform", Method: "seed"},
				ItemsSelector:  "data.0.items",
				Call:           dsproto.MCPCall{Service: "platform", Method: "resolve"},
				EmptyItemsWhen: &dsproto.SeedStringMatch{Selector: "data[0].type", Equals: "custom"},
				ResultMap:      "data",
				ResultKey:      "item.id",
				FieldMap:       map[string]string{"label": "result.label"},
			}
			if tc.legacy {
				fanout.EmptyItemsWhen = nil
			}
			store := datasource.NewMemoryStore()
			store.Put(&dsproto.DataSource{ID: "fanout", Backend: &dsproto.Backend{Kind: dsproto.BackendMCPFanout, Fanout: fanout}})
			var calls []string
			executor := fanoutSeedExecutor(func(_ context.Context, name string, _ map[string]interface{}) (string, error) {
				calls = append(calls, name)
				if name == "platform:resolve" {
					return `{"data":{"7":{"label":"Seven"}}}`, nil
				}
				if tc.abort {
					cancel()
				}
				return tc.payload, tc.upstream
			})
			service := datasource.New(datasource.Options{Store: store, Executor: executor})
			if tc.wantError != nil || tc.errorText != "" {
				got, err := service.Fetch(ctx, "fanout", nil, datasource.FetchOptions{})
				if got != nil || err == nil || (tc.wantError != nil && !errors.Is(err, tc.wantError)) || !strings.Contains(err.Error(), tc.errorText) {
					t.Fatalf("got result %#v, error %v, want %v %q", got, err, tc.wantError, tc.errorText)
				}
			} else {
				wantRows := "[]"
				if tc.wantRow {
					wantRows = `[{"label":"Seven"}]`
				}
				for _, hit := range []bool{false, true} {
					got, err := service.Fetch(ctx, "fanout", nil, datasource.FetchOptions{})
					if err != nil {
						t.Fatal(err)
					}
					encoded, err := json.Marshal(got.Rows)
					if err != nil || string(encoded) != wantRows || got.Cache == nil || got.Cache.Hit != hit {
						t.Fatalf("want %s and cache hit=%t, got %s (%v), cache %#v", wantRows, hit, encoded, err, got.Cache)
					}
				}
			}
			wantCalls := "platform:seed"
			if tc.wantRow {
				wantCalls += ",platform:resolve"
			}
			if strings.Join(calls, ",") != wantCalls {
				t.Fatalf("want cold calls %s, got %v", wantCalls, calls)
			}
		})
	}
}

func TestBackendCompositeYAMLRoundTrip(t *testing.T) {
	raw := []byte(`
kind: mcp_fanout
sort: [{field: namespace, direction: asc}]
fanout:
  seed: {service: platform, method: seed}
  itemsSelector: data.0.dimensions
  emptyItemsWhen: {selector: data.0.type, equals: custom}
  call:
    service: platform
    method: resolve
    valueMaps: {Field: {category.type: CATEGORY_TYPE}}
  valueSets: [{selector: targets, constants: {excluded: false}}]
  listArgument: {target: Body.treeLookupParam, fields: {id: selection.value}}
  resultMap: data.map
  resultKey: selection.value
  includeUnresolved: true
  unmappedAsUnresolved: true
  fieldMap: {id: selection.value, displayName: result.displayName}
`)
	var backend dsproto.Backend
	if err := yaml.Unmarshal(raw, &backend); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(&backend)
	if err != nil {
		t.Fatal(err)
	}
	if backend.Kind != dsproto.BackendMCPFanout || backend.Fanout == nil || backend.Fanout.Seed.Method != "seed" || len(backend.Fanout.ValueSets) != 1 || !backend.Fanout.IncludeUnresolved || !backend.Fanout.UnmappedAsUnresolved {
		t.Fatalf("composite metadata was not retained: %s", encoded)
	}
	if !strings.Contains(string(encoded), `"emptyItemsWhen":{"selector":"data.0.type","equals":"custom"}`) {
		t.Fatalf("seed discriminator was not retained: %s", encoded)
	}
}

func TestFetchCompositeForbiddenFallbackKeepsOtherProviderRows(t *testing.T) {
	for _, enabled := range []bool{false, true} {
		store := datasource.NewMemoryStore()
		store.Put(&dsproto.DataSource{ID: "legacy-segments", Backend: &dsproto.Backend{Kind: dsproto.BackendMCPTools, Calls: []dsproto.MCPCall{
			{Service: "platform", Method: "forbidden", EmptyOnForbidden: enabled},
			{Service: "platform", Method: "first", FieldMap: map[string]string{"id": "id", "name": "name"}},
		}}})
		service := datasource.New(datasource.Options{Store: store, Executor: &compositeExecutor{}})
		got, err := service.Fetch(aliceCtx(), "legacy-segments", nil, datasource.FetchOptions{})
		if !enabled {
			if err == nil {
				t.Fatal("403 must remain an error without explicit opt-in")
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if len(got.Rows) != 1 || got.Rows[0]["name"] != "Beta" {
			t.Fatalf("other provider rows lost: %#v", got.Rows)
		}
	}
}
