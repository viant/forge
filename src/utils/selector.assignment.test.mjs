import assert from 'node:assert/strict';
import {setSelector, assertSafeAssignmentPath, resolveSelectorParts} from './selector.js';
import {applyParameterCodec, resolveParameters} from '../hooks/parameters.js';
import {hasResolvedDependencies} from '../components/dataSourceDependencies.js';

const base={query:{offset:0},rows:[{name:'old'}]};
assert.equal(resolveSelectorParts(base, ['rows', 'length'], true), 1);
assert.equal(resolveSelectorParts(base, ['rows', '0', 'name', '0'], true), 'o');
assert.equal(resolveSelectorParts(base, ['rows', 'length'], true, true), undefined);
assert.equal(resolveSelectorParts(base, ['rows', '0', 'name', '0'], true, true), undefined);
assert.equal(resolveSelectorParts(base, ['rows', '0', 'name'], true, true), 'old');
assert.equal(resolveSelectorParts({length: 0}, ['length'], false, true), 0);
assert.equal(resolveSelectorParts({}, ['toString'], false, true), undefined);
const changed=setSelector(base,'query.request.limit',50);
assert.deepEqual(changed.query,{offset:0,request:{limit:50}});
assert.deepEqual(base.query,{offset:0},'normal nested assignment must preserve immutability');
assert.deepEqual(setSelector(base,'rows.0.name','new').rows,[{name:'new'}]);
const groups = [[{id: 1, amount: 400}, {id: 2, amount: 600}]];
const edited = setSelector(groups, '0.0.amount', 400.75);
assert.deepEqual(edited, [[{id: 1, amount: 400.75}, {id: 2, amount: 600}]]);
assert.equal(groups[0][0].amount, 400);
assert.equal(edited[0][1], groups[0][1]);
assert.deepEqual(setSelector(groups, '0.1', null), [[groups[0][0], null]]);
assert.deepEqual(resolveParameters([{name:'query.request',default:'{"filters":{"ids":[1,2]}}',codec:{name:'json'}}],{}),{query:{request:{filters:{ids:[1,2]}}}});

for(const path of ['__proto__.portablePolluted','query.__proto__.portablePolluted','constructor.prototype.portablePolluted','prototype','[]__proto__','records:input/__proto__.portablePolluted']){
    assert.throws(()=>assertSafeAssignmentPath(path),/Unsafe assignment path/);
    assert.throws(()=>setSelector({},path,true),/Unsafe assignment path/);
    assert.throws(()=>resolveParameters([{name:path,default:'true'}],{}),/Unsafe assignment path/);
    assert.throws(()=>hasResolvedDependencies([{name:path,default:'true'}],{},{}),/Unsafe assignment path/);
}
const attack='{"__proto__":{"portablePolluted":true}}';
assert.throws(()=>applyParameterCodec(attack,{name:'json'}),/Unsafe assignment path/);
assert.throws(()=>resolveParameters([{name:'...',default:JSON.parse(attack)}],{}),/Unsafe assignment path/);
assert.equal(Object.prototype.portablePolluted,undefined,'unsafe metadata must never mutate Object.prototype');
assert.equal(({}).portablePolluted,undefined);
console.log('Metadata assignment prototype guards preserve ordinary nested requests.');
