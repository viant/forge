import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyClientFilters, buildVisibleColumnSearchIndex, searchVisibleColumns, visibleColumnQuickSearch} from './clientFilters.js';
import {useToolbarControlEvents} from '../../hooks/event.js';

test('existing single-field and set filters work without a transport read', () => {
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
});

test('client numeric bounds select full finite values, combine with membership and clear independently', () => {
    const rows = [null, undefined, '', ' ', false, [2], {}, 'bad', Infinity, NaN, -1, 0, '2', 2.5, 10, 20]
        .map((value, i) => ({details: {value}, team: i === 13 ? 'Other' : 'Blue'}));
    const bounds = {template: [
        {id:'min', field:'details.value', operator:'gte'},
        {id:'max', field:'details.value', operator:'lte'},
        {id:'team', operator:'in'},
    ]};
    const values = filter => applyClientFilters(rows, bounds, filter).map(row => row.details.value);
    assert.deepEqual(values({min:0,max:' 2 '}),[0,'2']);
    assert.deepEqual(values({min:2,max:2}),['2']);
    assert.deepEqual(values({min:2,max:10,team:['Blue']}),['2',10]);
    assert.deepEqual(values({min:10,max:2}),[]);
    assert.deepEqual(values({min:'',max:0}),[-1,0]);
    assert.deepEqual(values({min:2.5,max:' '}),[2.5,10,20]);
    for (const invalid of [true,[2],{},'bad','Infinity',NaN]) assert.deepEqual(values({min:invalid}),[]);
    assert.equal(applyClientFilters(rows,bounds,{min:null,max:''}),rows);
});

test('client numeric comparison aliases use the table rule boundaries', () => {
    const rows = [1,2,3,12].map(id => ({id}));
    for (const [operators,expected] of [
        [['gt','>','greater_than','greater-than'],[3,12]],
        [['gte','>=','greater_or_equal','greater-or-equal'],[2,3,12]],
        [['lt','<','less_than','less-than'],[1]],
        [['lte','<=','less_or_equal','less-or-equal'],[1,2]],
    ]) {
        for (const operator of operators) {
            const result = applyClientFilters(rows, {template:[{id:'id',operator}]}, {id:'2'});
            assert.deepEqual(result.map(row => row.id),expected,operator);
        }
    }
});

test('visible-column search matches ordered literal words in the same formatted cell or an identity', () => {
    const first = {identity: {id: 17487}, name: 'Red summer blue', bid: 4.25, description: 'Internal promotion'};
    const second = {identity: {id: 52341}, name: 'Blue in red', bid: 12, description: 'Other promotion'};
    const split = {identity: {id: 11252}, name: 'Red', bid: 11, description: 'Blue'};
    const rows = [first, second, split];
    const columns = [{id: 'name'}, {id: 'bid', valueMap: {'4.25': '$4.25 floor', 11: 'Blue floor'}}];
    const index = buildVisibleColumnSearchIndex(rows, columns, ['identity.id']);
    const search = query => searchVisibleColumns(rows, index, query, {});
    assert.deepEqual(search('red  blue'), [first]);
    assert.deepEqual(search('blue red'), [second]);
    assert.deepEqual(search('$4.25 FLOOR'), [first]);
    assert.deepEqual(search('Internal promotion'), []);
    assert.deepEqual(search('17487'), [first]);
    assert.deepEqual(search(' '), rows);
});

test('hidden cells cannot match a search', () => {
    const rows = [{id: 1, name: 'Scoped value', showName: false}, {id: 2, name: 'Scoped value', showName: true}];
    const columns = [{id: 'name', visibleWhen: {source: 'row', field: 'showName', equals: true}}];
    const index = buildVisibleColumnSearchIndex(rows, columns, []);
    assert.deepEqual(searchVisibleColumns(rows, index, 'Scoped', {}), [rows[1]]);
});

test('visible label badges participate in the name cell search', () => {
    const rows = [{id: 1, name: 'Inventory', labels: ['Seasonal'], restricted: ['Priority']}];
    const columns = [{
        id: 'name',
        badges: [
            {field: 'labels', each: true},
            {field: 'restricted', each: true, visibleWhen: {source: 'authorization', field: 'allowed', equals: true}},
        ],
    }];
    const index = buildVisibleColumnSearchIndex(rows, columns, []);
    assert.deepEqual(searchVisibleColumns(rows, index, 'inventory seasonal', {}), rows);
    assert.deepEqual(searchVisibleColumns(rows, index, 'priority', {}), []);
    const context = {signals: {authorization: {peek: () => ({allowed: true})}}};
    assert.deepEqual(searchVisibleColumns(rows, index, 'seasonal priority', context), rows);
});

test('the client table keeps ordinary filters and does not enable visible-column search on a server reader', () => {
    const item = {type: 'quickSearch', properties: {field: 'Search', searchVisibleColumns: true, alwaysSearchFields: ['id']}};
    assert.equal(visibleColumnQuickSearch([item], 'server'), null);
    assert.deepEqual(visibleColumnQuickSearch([item], 'client'), {field: 'Search', alwaysSearchFields: ['id']});
    const rows = [{state: 'active'}, {state: 'inactive'}];
    const set = {template: [{id: 'Search'}, {id: 'state', operator: 'equal'}]};
    assert.deepEqual(applyClientFilters(rows, set, {Search: 'match', state: 'active'}, 'Search'), [rows[0]]);
});

test('only an opted-in toolbar click receives the full filtered rows', async () => {
    const rows = [{id: 3}, {id: 7}];
    const seen = [];
    const context = {signals: {}, lookupHandler: () => args => seen.push(args.filteredRows)};
    const actions = useToolbarControlEvents(context, [
        {id: 'filtered', properties: {includeFilteredRows: true}, on: [{event: 'onClick', handler: 'capture'}]},
        {id: 'ordinary', on: [{event: 'onClick', handler: 'capture'}]},
    ], rows);
    actions.filtered.events.onClick({});
    await actions.filtered.events.onClick.operate({});
    actions.ordinary.events.onClick({});
    assert.deepEqual(seen, [rows, rows, undefined]);
});
