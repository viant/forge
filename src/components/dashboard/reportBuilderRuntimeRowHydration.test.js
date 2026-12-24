import assert from "node:assert/strict";

import { hydrateReportBuilderRuntimeRows } from "./reportBuilderRuntimeRowHydration.js";

const requests = [];
const builderContext = {
  Context(dataSourceRef) {
    assert.equal(dataSourceRef, "publisher_lookup");
    return {
      dataSource: {
        selectors: {
          data: "data",
        },
      },
      handlers: {
        dataSource: {
          async fetchRecords({ parameters }) {
            requests.push(parameters);
            return {
              data: [
                { id: 147, name: "FreeWheel" },
                { id: 162, name: "Magnite Streaming (Telaria)" },
              ],
            };
          },
        },
      },
    };
  },
};

const hydrated = await hydrateReportBuilderRuntimeRows({
  builderContext,
  config: {
    dimensions: [
      {
        id: "publisherId",
        key: "publisherId",
        displayKey: "publisherName",
        displayLookup: {
          dataSourceRef: "publisher_lookup",
          batchResolveInput: "PublisherIds",
          resolveInput: "PublisherId",
          valuePath: "id",
          labelPath: "name",
          parameters: {
            Fields: ["id", "name"],
          },
        },
      },
    ],
  },
  request: {
    dimensions: {
      publisherId: true,
    },
  },
  rows: [
    { publisherId: 147, totalSpend: 1200 },
    { publisherId: 162, totalSpend: 900 },
    { publisherId: 508, totalSpend: 750 },
    { publisherId: 147, totalSpend: 300 },
  ],
});

assert.deepEqual(requests, [
  {
    Fields: ["id", "name"],
    PublisherIds: [147, 162, 508],
    Limit: 3,
  },
]);

assert.deepEqual(hydrated, [
  { publisherId: 147, publisherName: "FreeWheel", totalSpend: 1200 },
  { publisherId: 162, publisherName: "Magnite Streaming (Telaria)", totalSpend: 900 },
  { publisherId: 508, publisherName: "Publisher 508", totalSpend: 750 },
  { publisherId: 147, publisherName: "FreeWheel", totalSpend: 300 },
]);

const connectorRequests = [];
const connectorHydrated = await hydrateReportBuilderRuntimeRows({
  builderContext: {
    Context(dataSourceRef) {
      assert.equal(dataSourceRef, "publisher_lookup");
      return {
        dataSource: {
          selectors: {
            data: "data",
          },
        },
        connector: {
          async get({ inputParameters }) {
            connectorRequests.push(inputParameters);
            return {
              data: [
                { id: 147, name: "FreeWheel" },
              ],
            };
          },
        },
        handlers: {
          dataSource: {},
        },
      };
    },
  },
  config: {
    dimensions: [
      {
        id: "publisherId",
        key: "publisherId",
        displayKey: "publisherName",
        displayLookup: {
          dataSourceRef: "publisher_lookup",
          resolveInput: "PublisherId",
          valuePath: "id",
          labelPath: "name",
        },
      },
    ],
  },
  request: {
    dimensions: {
      publisherId: true,
    },
  },
  rows: [
    { publisherId: 147, totalSpend: 1200 },
  ],
});

assert.deepEqual(connectorRequests, [
  {
    PublisherId: 147,
  },
]);
assert.deepEqual(connectorHydrated, [
  { publisherId: 147, publisherName: "FreeWheel", totalSpend: 1200 },
]);

console.log("reportBuilderRuntimeRowHydration ✓ batches lookup-backed display hydration for runtime rows");

// One optional enrichment per result. Keep source rows and the query intact.
const totals = [{count: 2}];
const filterState = {scopeParams:{group:"A"}};
const controller = new AbortController();
let enrichments = 0;
const enriched = await hydrateReportBuilderRuntimeRows({
    builderContext, state: filterState, rows: totals,
    config: {hooks: {hydrateRows: "example.enrich"}},
    request: {measures: {count: true}}, signal: controller.signal,
    resolveHook: (ctx, name) => {
        assert.equal(ctx, builderContext);
        assert.equal(name, "example.enrich");
        return async ({context, state, rows, request, signal}) => {
            enrichments++;
            assert.equal(context, builderContext);
            assert.equal(signal, controller.signal);
            assert.equal(state, filterState);
            assert.deepEqual(request.measures, {count:true});
            return rows.map(row => ({...row, score: row.count * 4}));
        };
    },
});
assert.equal(enrichments, 1);
assert.deepEqual(enriched, [{count:2, score:8}]);
assert.deepEqual(totals, [{count:2}]);
