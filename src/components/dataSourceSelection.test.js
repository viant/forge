import assert from 'node:assert/strict';
import {filterSelectionScope, pageSelectionPolicy, reconcileMultiSelection, reconcileSingleSelection} from './dataSourceSelection.js';

const uniqueKey = (row) => row?.id;

assert.deepEqual(
    reconcileMultiSelection({selection: [{id: 7}]}, [], uniqueKey),
    {selection: []},
);

const refreshed = [{id: 2, name: 'current'}, {id: 3, name: 'new'}];
const result = reconcileMultiSelection(
    {selection: [{id: 1}, {id: 2, name: 'stale'}]},
    refreshed,
    uniqueKey,
);
assert.deepEqual(result, {selection: [{id: 2, name: 'current'}]});
assert.equal(result.selection[0], refreshed[0]);
assert.deepEqual(
    reconcileMultiSelection({selection: [{id: 1, name: 'page one'}, {id: 2, name: 'stale'}]}, refreshed, uniqueKey, {retainMissing: true}),
    {selection: [{id: 1, name: 'page one'}, {id: 2, name: 'current'}]},
);
const query = (page, filter = {}, parameters = {OrderId: [7]}) => JSON.stringify({page, filter, parameters, sort: [], pageSize: 10});
assert.deepEqual(pageSelectionPolicy(query(1), query(2)), {retainMissing: true, clear: false});
assert.deepEqual(pageSelectionPolicy(query(1), query(1)), {retainMissing: false, clear: false});
assert.deepEqual(pageSelectionPolicy(query(1), query(2, {Name: 'other'})), {retainMissing: false, clear: true});
assert.deepEqual(pageSelectionPolicy(query(1), query(2, {}, {OrderId: [8]})), {retainMissing: false, clear: true});
const firstSort = query(1, {}, {scope: 8, order: ['name:asc', 'id:asc']});
const reverseSort = query(1, {}, {scope: 8, order: ['name:desc', 'id:desc']});
assert.deepEqual(pageSelectionPolicy(JSON.stringify({page: 1, sort: []}),
    JSON.stringify({parameters: {order: ['name:asc']}, page: 1, sort: []}), 'order'),
    {retainMissing: true, clear: false});
assert.deepEqual(pageSelectionPolicy(firstSort, reverseSort, 'order'), {retainMissing: true, clear: false});
assert.deepEqual(pageSelectionPolicy(firstSort, firstSort, 'order'), {retainMissing: false, clear: false});
assert.deepEqual(pageSelectionPolicy(firstSort, query(1, {}, {scope: 9}), 'order'), {retainMissing: false, clear: true});
assert.deepEqual(pageSelectionPolicy(firstSort, query(1, {q: 'other'}, {scope: 8}), 'order'), {retainMissing: false, clear: true});
// The append guard still compares the full ordering, even on a page change.
assert.deepEqual(pageSelectionPolicy(firstSort, query(2, {}, {scope: 8, order: ['name:desc']})), {retainMissing: false, clear: true});
const scope = (Field, advertiserId, channelsV2) => filterSelectionScope({Field, Body: {treeModelParam: {advertiserId, channelsV2}}});
assert.equal(scope('DV_A', 7, ['VIDEO']), filterSelectionScope({Body: {treeModelParam: {channelsV2: ['VIDEO'], advertiserId: 7}}, Field: 'DV_A'}));
assert.notEqual(scope('DV_A', 7, ['VIDEO']), scope('DV_B', 7, ['VIDEO']));
assert.notEqual(scope('DV_A', 7, ['VIDEO']), scope('DV_A', 8, ['VIDEO']));
assert.notEqual(scope('DV_A', 7, ['VIDEO']), scope('DV_A', 7, ['CTV']));

console.log('dataSourceSelection ✓ reconciles multi-selection against refreshed rows');

assert.deepEqual(
    reconcileSingleSelection({selected: {id: 7}, rowIndex: 0}, [], uniqueKey),
    {selected: null, rowIndex: -1},
);
assert.deepEqual(
    reconcileSingleSelection({selected: {id: 2, name: 'stale'}, rowIndex: 4}, refreshed, uniqueKey),
    {selected: refreshed[0], rowIndex: 0},
);

console.log('dataSourceSelection ✓ reconciles single-selection by key without shifting rows');
