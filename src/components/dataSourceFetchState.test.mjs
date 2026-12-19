import {snapshotFetchedPageResult} from './dataSourceFetchState.js';
import assert from "node:assert/strict";

import {
    beginDataSourceFetch,
    isLocalCollectionBinding,
    suppressRepeatedFailedFetch,
    consumeDataSourceFetchRequest,
    reconcileRestoredPendingFetch,
    recoverInterruptedFetchOnMount,
    resolveFetchPage,
    resolveRestoredPendingFetch,
    shouldReplayPendingFetchOnMount,
    snapshotFilter,
    withFetchedPageInfo,
} from "./dataSourceFetchState.js";

const binding = {
    autoFetch:false, autoSelect:false, cardinality:'collection', selectors:{data:'rows'},
    parameters:[{name:'interval'}], on:[{event:'onSuccess', handler:'test.populate'}],
};
assert.equal(isLocalCollectionBinding(binding), true);
for (const change of [{service:{}}, {dataSourceRef:'parent'}, {backend:{kind:'remote'}},
    {autoFetch:true}, {paging:{enabled:true}}, {on:[]}, {parameters:[]}, {selectors:undefined}]) {
    assert.equal(isLocalCollectionBinding({...binding, ...change}), false);
}
assert.equal(isLocalCollectionBinding(binding, {dataConnectorTransport:async () => {}}), false);

const begunRefresh = beginDataSourceFetch({loading: false, loaded: true, error: new Error('old'), stale: true});
assert.deepEqual(begunRefresh, {loading: true, loaded: false, error: null, stale: false});
const failed = {error: new Error('upstream failed'), failedRequestSignature: 'same-query'};
assert.equal(suppressRepeatedFailedFetch(failed, 'same-query'), true, 'automatic duplicate read stays local');
assert.equal(suppressRepeatedFailedFetch(failed, 'changed-query'), false, 'new query can recover');
assert.equal(suppressRepeatedFailedFetch(failed, 'same-query', {bypassCache: true}), false, 'explicit refresh can retry');
assert.equal(suppressRepeatedFailedFetch({failedRequestSignature: 'same-query'}, 'same-query'), false, 'success is not blocked');
assert.deepEqual(
    consumeDataSourceFetchRequest({fetch: true, refresh: false, parameters: {id: 7}}, "fetch"),
    {fetch: false, refresh: false, parameters: {id: 7}},
);
assert.equal(
    consumeDataSourceFetchRequest({fetch: false, refresh: false, parameters: {id: 7}}, "fetch"),
    null,
    "a nested render must not consume the same fetch twice",
);
assert.deepEqual(
    consumeDataSourceFetchRequest({fetch: false, refresh: true, page: 2}, "refresh"),
    {fetch: false, refresh: false, page: 2},
);
assert.deepEqual(
    recoverInterruptedFetchOnMount({}, {fetch: false}, begunRefresh, true),
    {input: {fetch: true, refresh: false}, control: {loading: false, loaded: false, error: null, stale: true}},
    "an interrupted refresh must be replayable after a responsive target remount",
);

assert.equal(shouldReplayPendingFetchOnMount({}, true), true);
assert.equal(shouldReplayPendingFetchOnMount({replayPendingFetchOnRestore: false}, true), false);
assert.equal(shouldReplayPendingFetchOnMount({replayPendingFetchOnRestore: false}, false), true);

assert.deepEqual(
    resolveRestoredPendingFetch(
        {replayPendingFetchOnRestore: false},
        {fetch: true, parameters: {AudienceId: 7396187}, __forgeRestoredPendingFetch: true},
    ),
    {fetch: false, refresh: false, parameters: {AudienceId: 7396187}},
    "a responsive datasource instance must suppress a restored stale request even when it did not remount",
);
assert.deepEqual(
    resolveRestoredPendingFetch(
        {},
        {fetch: true, parameters: {Id: 7396187}, __forgeRestoredPendingFetch: true},
    ),
    {fetch: true, refresh: false, parameters: {Id: 7396187}},
    "ordinary readers must still replay restored requests after the restore marker is consumed",
);
assert.equal(resolveRestoredPendingFetch({}, {fetch: true}), null);

assert.deepEqual(
    reconcileRestoredPendingFetch(
        {replayPendingFetchOnRestore: false},
        {fetch: true, parameters: {AudienceId: 7396187}, __forgeRestoredPendingFetch: true},
        {loading: true, loaded: false},
    ),
    {
        input: {fetch: false, refresh: false, parameters: {AudienceId: 7396187}},
        control: {loading: false, loaded: false, stale: false},
    },
    "suppressing a restored request must also settle its orphaned loading state",
);
assert.deepEqual(
    recoverInterruptedFetchOnMount({}, {fetch: false, page: 1}, {loading: true, loaded: false}, true),
    {input: {fetch: true, page: 1, refresh: false}, control: {loading: false, loaded: false, stale: true}},
    "an interrupted reader clears stale loading and replays after remount",
);
assert.deepEqual(
    recoverInterruptedFetchOnMount(
        {replayPendingFetchOnRestore: false},
        {fetch: true, __forgeRestoredPendingFetch: true},
        {loading: true},
        true,
    ),
    {input: {fetch: false, refresh: false}, control: {loading: false, stale: false}},
    "an interrupted mutation clears stale loading without replaying a write",
);
assert.deepEqual(
    recoverInterruptedFetchOnMount(
        {replayPendingFetchOnRestore: false},
        {fetch: true, parameters: {Id: 7396187}},
        {loading: true},
        true,
    ),
    {
        input: {fetch: true, refresh: false, parameters: {Id: 7396187}},
        control: {loading: false, stale: true},
    },
    "orphaned loading recovery must preserve one fresh required-parameter rebound fetch",
);
assert.equal(recoverInterruptedFetchOnMount({}, {fetch: true}, {loading: false}, true), null);
assert.deepEqual(
    recoverInterruptedFetchOnMount({}, {fetch: false}, {loading: true, loaded: true}, true),
    {input: {fetch: true, refresh: false}, control: {loading: false, loaded: true, stale: true}},
    "a remounted reader with prior rows must clear and replay an orphaned loading state",
);

assert.deepEqual(snapshotFilter({
    b: 2,
    a: {
        d: 4,
        c: 3,
    },
}), {
    a: {
        c: 3,
        d: 4,
    },
    b: 2,
});

assert.equal(resolveFetchPage({
    page: 4,
    filter: { market: "north" },
    previousFilter: snapshotFilter({ market: "north" }),
    pagingEnabled: true,
}), 4);

assert.equal(resolveFetchPage({
    page: 4,
    filter: { market: "south" },
    previousFilter: snapshotFilter({ market: "north" }),
    pagingEnabled: true,
}), 1);

assert.deepEqual(withFetchedPageInfo({
    pageCount: 7,
    totalCount: 132,
}, 3, true), {
    pageCount: 7,
    totalPages: 7,
    totalCount: 132,
    recordCount: 132,
    currentPage: 3,
    page: 3,
    hasPrevious: true,
    hasNext: true,
    hasMore: true,
});

assert.deepEqual(withFetchedPageInfo({}, 2, false), {});

assert.deepEqual(withFetchedPageInfo({}, 1, true, {
    returnedCount: 20,
    pageSize: 20,
}), {
    currentPage: 1,
    page: 1,
    returnedCount: 20,
    pageSize: 20,
    hasPrevious: false,
    hasNext: true,
    hasMore: true,
});

assert.deepEqual(withFetchedPageInfo({pageCount: 1, totalCount: 0}, 1, true, {
    returnedCount: 7,
    pageSize: 20,
}), {
    currentPage: 1,
    page: 1,
    returnedCount: 7,
    pageSize: 20,
    hasPrevious: false,
    hasNext: false,
    hasMore: false,
});

assert.deepEqual(withFetchedPageInfo({pageCount: 1, totalCount: 100}, 1, true, {
    returnedCount: 100,
    pageSize: 100,
    openEnded: true,
}), {
    currentPage: 1,
    page: 1,
    returnedCount: 100,
    pageSize: 100,
    hasPrevious: false,
    hasNext: true,
    hasMore: true,
});

console.log("dataSourceFetchState ✓ stabilizes filter snapshots and paging metadata");
// A full transport page can become empty after a presentation filter; it still
// has a next page. Expansion of a partial page must not invent a next page.
const transportRows = Array.from({length: 25}, (_, id) => ({id}));
const fetchedPageResult = snapshotFetchedPageResult(transportRows, {size: 25, openEnded: true});
transportRows.splice(0);
assert.equal(withFetchedPageInfo({}, 1, true, fetchedPageResult).hasMore, true);
assert.equal(withFetchedPageInfo({}, 1, true, snapshotFetchedPageResult([{id: 1}], {size: 25, openEnded: true})).hasMore, false);
