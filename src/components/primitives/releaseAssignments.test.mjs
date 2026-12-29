import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assignmentPlan,movePlan,applyMove} from './releaseAssignments.js';
const root={uri:'window://demo/records',kind:'window',version:2,hash:'exact-two'};
const connection={uri:'mcp://demo/producer',kind:'mcp',version:7,hash:'connection-seven'};
const unrelated={uri:'report://demo/summary',kind:'report',version:3,hash:'summary-three'};
const policies=[{resource:{tenant:'team',kind:'policy',id:'readers',version:'logical'},revision:4}];
const channel=(name,roots)=>({key:{namespace:'demo',name},revision:6,description:'Retain description',policies,bundle:{roots},releaseStatus:'active',activated:true});
test('assignment updates only the exact selected family while retaining policies, connections and other revisions',()=>{
 const older={...root,version:1,hash:'exact-one'};
 const input=channel('main',[connection,older,unrelated]);
 const [change]=assignmentPlan([input],root,['main']);
 assert.deepEqual(change.roots,[connection,unrelated,root]);assert.equal(change.policies,policies);assert.equal(change.expectedRevision,6);assert.equal(input.bundle.roots[1],older);
});
test('deselect and reassign use both original channel revisions without fabricating roots',()=>{
 const changes=assignmentPlan([channel('preview',[connection,root]),channel('main',[unrelated])],root,['main']);
 assert.deepEqual(changes.map(item=>[item.key.name,item.roots]),[['preview',[connection]],['main',[unrelated,root]]]);
});
test('unknown roots, missing inventories, inactive channels and last artifact removal fail closed',()=>{
 assert.throws(()=>assignmentPlan([],{},[]),/exact/);
 assert.throws(()=>assignmentPlan([channel('main',[root])],root,[]),/empty/);
 assert.throws(()=>assignmentPlan([{...channel('main',[root]),bundle:undefined}],root,[]),/unavailable/);
 assert.throws(()=>assignmentPlan([{...channel('main',[connection]),activated:false}],root,['main']),/not active/);
 assert.throws(()=>assignmentPlan([],root,['invented']),/no longer exists/);
});

test('unselected older artifact revisions in other releases are preserved',()=>{
 const old={...root,version:1,hash:'exact-one'};
 const preview=channel('preview',[connection,old]);
 const main=channel('main',[unrelated]);
 const changes=assignmentPlan([preview,main],root,['main']);
 assert.equal(changes.length,1);assert.equal(changes[0].key.name,'main');assert.deepEqual(preview.bundle.roots,[connection,old]);
 assert.deepEqual(assignmentPlan([preview],root,[]),[]);
});

test('moving the final draft item confirms production before deactivating the draft',async()=>{
 const draft=channel('draft',[root]),target=channel('production',[connection,{...root,version:1,hash:'old'}]);
 const plan=movePlan(draft,target,root);
 assert.equal(plan[0].key.name,'production');
 assert.deepEqual(plan[0].roots,[connection,root]);
 assert.equal(plan[1].inactive,true);
 assert.deepEqual(plan[1].roots,[]);
 const current=new Map();
 const calls=[];
 const api={
  publish:async input=>{
   calls.push(input.key.name);
   const saved={...input,revision:7,activeBundleHash:'hash',bundle:{roots:input.roots},releaseStatus:input.inactive?'inactive':'active',activated:!input.inactive};
   current.set(input.key.name,saved);
   return {channel:saved,status:saved.releaseStatus,activated:saved.activated}
  },list:async()=>Array.from(current.values())
 };
 await applyMove(api,plan,'namespace');
 assert.deepEqual(calls,['production','draft']);
 calls.length=0;
 await assert.rejects(()=>applyMove({...api,list:async()=>[]},plan,'namespace'),/not confirmed/);
 assert.deepEqual(calls,['production']);
 calls.length=0;
 await assert.rejects(()=>applyMove({...api,list:async()=>[{...current.get('production'),policies:[]}]},plan,'namespace'),/not confirmed/);
 assert.deepEqual(calls,['production']);
});

test('public assignments require an explicit audience and verify it before withdrawing the source', async () => {
 const target = {...channel('community',[connection]),public:true,policies:undefined};
 const draft = channel('draft',[root]);
 assert.throws(()=>assignmentPlan([{...target,public:false}],root,['community']),/verified audience/);
 assert.throws(()=>assignmentPlan([{...target,policies}],root,['community']),/verified audience/);
 assert.throws(()=>assignmentPlan([{...target,bundle:{roots:[root]}}],root,[],{allowInactive:true}),/empty/);
 const plan=movePlan(draft,target,root);
 assert.equal(plan[0].public,true);
 assert.deepEqual(plan[0].policies,[]);
 const writes=[];
 const api={
   publish:async input=>{
     writes.push(input.key.name);
     return {status:'active',activated:true,channel:{...input,revision:7,activeBundleHash:'saved'}};
   },
   list:async()=>[{...target,public:false,revision:7,activeBundleHash:'saved',bundle:{roots:[connection,root]}}],
 };
 await assert.rejects(()=>applyMove(api,plan,'namespace'),/readback does not match/);
 assert.deepEqual(writes,['community']);
});
