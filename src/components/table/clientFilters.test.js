import assert from 'node:assert/strict';
import {applyClientFilters} from './clientFilters.js';

const rows = [
    {id: 1, name: 'Syed Tests', radius: 15},
    {id: 2, name: 'Other', radius: 25},
];
const filterSet = {template: [
    {id: 'Name', field: 'name', operator: 'contains'},
    {id: 'Radius', field: 'radius', operator: 'equal'},
]};

assert.deepEqual(applyClientFilters(rows, filterSet, {Name: 'syed'}).map((row) => row.id), [1]);
assert.deepEqual(applyClientFilters(rows, filterSet, {Radius: '25'}).map((row) => row.id), [2]);
assert.deepEqual(applyClientFilters(rows, filterSet, {}).map((row) => row.id), [1, 2]);

const taggedRows = [
    {id: 1, facets: {tags: ['Blue', 'Large'], group: 'Primary'}},
    {id: 2, facets: {tags: ['Blue', 'Small'], group: 'Secondary'}},
    {id: 3, facets: {tags: ['Gray', 'Green'], group: 'Primary'}},
    {id: 4, facets: {tags: 'green', group: 'Primary'}},
    {id: 5, facets: {tags: [], group: 'Primary'}},
    {id: 6, facets: {group: 'Primary'}},
];
const membership = {template: [
    {id: 'Tags', field: 'facets.tags', operator: 'in'},
    {id: 'Group', field: 'facets.group', operator: 'equal'},
]};

assert.deepEqual(applyClientFilters(taggedRows, membership, {Tags: [' Green ', 'BLUE']}).map((row) => row.id), [1, 2, 3, 4]);
assert.deepEqual(applyClientFilters(taggedRows, membership, {Tags: ['green', 'blue'], Group: 'Primary'}).map((row) => row.id), [1, 3, 4]);
assert.deepEqual(applyClientFilters(taggedRows, membership, {Tags: 'blue, green'}).map((row) => row.id), [1, 2, 3, 4]);
assert.deepEqual(applyClientFilters(taggedRows, membership, {Tags: ['blu']}).map((row) => row.id), []);
assert.deepEqual(applyClientFilters(taggedRows, membership, {Tags: []}).map((row) => row.id), [1, 2, 3, 4, 5, 6]);

console.log('client filters ✓ bounded collections filter without transport');
