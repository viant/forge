import assert from 'node:assert/strict';
import {test} from 'node:test';
import {metricColumnRules, tableCellPolicy} from './tableCellPolicy.js';

test('only complete metric predicates apply to a whole column', () => {
    const allowed = {source:'metrics', field:'enabled', equals:true};
    const blocked = {source:'metrics', field:'restricted', equals:true};
    const row = {source:'row', field:'present', equals:true};
    const nested = {all:[allowed, {not:blocked}]};
    const columns = [
        {id:'regular'},
        {id:'total', visibleWhen:nested},
        {id:'other', hiddenWhen:{any:[blocked, {not:allowed}]}},
        {id:'mixed', visibleWhen:{all:[nested, row]}},
        {id:'independent', hiddenWhen:blocked, visibleWhen:row},
        {id:'editor', visibleWhen:{source:'windowForm', field:'active', equals:true}},
    ];
    const rules = metricColumnRules(columns);
    assert.deepEqual(rules.map(rule => rule.id), ['total', 'other', 'independent']);
    const facts = {enabled:true};
    const context = {signals:{metrics:{peek:() => facts}}};
    const visible = () => rules.filter(rule => tableCellPolicy(rule, undefined, context).visible).map(rule => rule.id);
    assert.deepEqual(visible(), ['total', 'other', 'independent']);
    assert.equal(tableCellPolicy(columns[3], {present:true}, context).visible, true);
    assert.equal(tableCellPolicy(columns[3], {present:false}, context).visible, false);
    assert.equal(tableCellPolicy(columns[4], {present:false}, context).visible, false);
    facts.restricted = true;
    assert.deepEqual(visible(), []);
    assert.equal(tableCellPolicy(columns[3], {present:true}, context).visible, false);
});
