import React from 'react';
import assert from 'node:assert/strict';
import {act, create} from 'react-test-renderer';
import {signal} from '@preact/signals-react';
import {DashboardEditableTable} from './DashboardBlocks.jsx';

let rows = [
    {Channel: 'CTV', Allocation_PCT: 30},
    {Channel: 'Video', Allocation_PCT: 25},
];
const selection = {value: {selection: [rows[0]]}};
const collection = {value: rows, peek: () => rows};
const replacements = [];
const dataSource = {
    peekFullCollection: () => rows,
    replaceCollection: ({rows: nextRows, selectAll}) => {
        replacements.push({rows: nextRows, selectAll});
        rows = nextRows;
        if (selectAll) selection.value = {selection: nextRows};
    },
};
const context = {Context: () => ({signals: {collection, selection}, handlers: {dataSource}})};
const container = {
    dataSourceRef: 'channels',
    allowAdd: false,
    allowRemove: false,
    quickFilter: false,
    columns: [
        {key: 'Channel', label: 'Media', editor: false},
        {key: 'Allocation_PCT', label: 'Mix %', editor: {type: 'number'}},
    ],
};

let view;
act(() => { view = create(<DashboardEditableTable container={container} context={context} embedded/>); });
act(() => {
    view.root.findByProps({'aria-label': 'Mix % row 1'}).props.onInput({target: {value: '35'}});
});
assert.equal(replacements.length, 1);
assert.equal(replacements[0].selectAll, false, 'cell edits must not select every row');
assert.equal(replacements[0].rows[0].Allocation_PCT, 35);
assert.deepEqual(selection.value.selection.map((row) => row.Channel), ['CTV'], 'the previously excluded row stays excluded');
act(() => view.update(<DashboardEditableTable container={{
    ...container,
    quickFilter: true,
    mobileCards: {enabled: true, titleField: 'Channel', fields: ['Allocation_PCT']},
}} context={context} embedded/>));
act(() => view.root.findByProps({className: 'forge-editable-collection__filter'}).props.onChange({target: {value: 'missing'}}));
const mobileCards = view.root.findByProps({className: 'forge-editable-collection__cards'});
assert.deepEqual(mobileCards.findByProps({className: 'forge-editable-collection__empty'}).children, ['No matching rows.']);
act(() => view.unmount());

console.log('dashboard editable table selection after edit ✓');

// A host can replace the staged source independently of the table. Leave this
// table mounted without any parent predicate observing the collection.
const externalRows = signal([
    {Channel: 'Audio', Allocation_PCT: 40},
    {Channel: 'Display', Allocation_PCT: 60},
]);
const externalSource = {
    signals: {collection: externalRows},
    handlers: {dataSource: {
        peekFullCollection: () => externalRows.peek(),
        replaceCollection: ({rows: nextRows}) => { externalRows.value = nextRows; },
    }},
};
const externalContext = {Context: () => externalSource};
act(() => {
    view = create(<DashboardEditableTable container={{...container, pageSize: 1}}
        context={externalContext} embedded/>);
});
const allocation = row => view.root.findByProps({'aria-label': 'Mix % row ' + row});
const pagerButton = label => view.root.findAllByType('button').find(button => button.children.includes(label));
act(() => allocation(1).props.onInput({target: {value: '45'}}));
assert.equal(allocation(1).props.value, 45);

act(() => { externalRows.value = [{Channel: 'Audio', Allocation_PCT: 50}, {Channel: 'Display', Allocation_PCT: 50}]; });
assert.equal(allocation(1).props.value, 50, 'external replacement must update the visible editor without a parent render');

act(() => pagerButton('Next').props.onClick());
act(() => allocation(2).props.onInput({target: {value: '55'}}));
act(() => { externalRows.value = [{Channel: 'Audio', Allocation_PCT: 47}, {Channel: 'Display', Allocation_PCT: 53}]; });
assert.equal(allocation(2).props.value, 53, 'external replacement must keep the current page and update its editor');
act(() => pagerButton('Previous').props.onClick());
assert.equal(allocation(1).props.value, 47, 'returning to the other page must show the replaced rows');

act(() => { externalRows.value = []; });
assert.equal(view.root.findAllByProps({'aria-label': 'Mix % row 1'}).length, 0);
assert.deepEqual(view.root.findByProps({className: 'forge-editable-collection__empty'}).children,
    ['No rows yet. Add one to begin.']);
act(() => view.unmount());

console.log('dashboard editable table updates after external collection replacement ✓');
