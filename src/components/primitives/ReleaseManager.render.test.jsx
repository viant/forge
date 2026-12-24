// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import ReleaseManager from 'forge/release-manager';

const scope = {tenant:'tenant-a', account:'account-a', workspace:'workspace-a', namespace:'sales'};
const rootRef = {uri:'window://sales/overview', kind:'window', version:3, hash:'sha256:window3',title:'Overview'};
const olderRoot = {...rootRef,version:2,hash:'sha256:window2'};
const policy = {resource:{tenant:'tenant-a',kind:'policy',id:'readers',version:2},revision:7,displayName:'Readers'};
const channel = {key:{...scope,name:'poc'},description:'First release',policies:[policy],activeBundleHash:'sha256:old',revision:4};
const main = {key:{...scope,name:'main'},description:'Production',policies:[policy],activeBundleHash:'sha256:main',revision:6};
const history = [{namespace:'sales',hash:'sha256:old',roots:[rootRef],revision:4,description:'First release'},{namespace:'sales',hash:'sha256:older',roots:[olderRoot],revision:2,description:'Earlier release',activatedAt:'2026-10-20T00:00:00Z'}];
const deferred = () => {let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const api = (overrides={}) => ({
  list:vi.fn(async()=>[]),candidates:vi.fn(async()=>[rootRef,olderRoot]),policies:vi.fn(async()=>[policy]),
  history:vi.fn(async()=>history),publish:vi.fn(async()=>({channel:{key:{...scope,name:'poc'},activeBundleHash:'sha256:new',revision:1},status:'active',activated:true})),
  promote:vi.fn(async()=>({channel:{...channel,activeBundleHash:'sha256:older',revision:5},status:'active',activated:true})),...overrides,
});
const render = async (adapter, channelKey=scope, onActivated, publicationSource) => {
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  await act(async()=>{root.render(<ReleaseManager api={adapter} channelKey={channelKey} onActivated={onActivated} publicationSource={publicationSource}/>);});
  return {host,update:async(nextAPI,nextScope,onNextActivated)=>act(async()=>root.render(<ReleaseManager api={nextAPI} channelKey={nextScope} onActivated={onNextActivated}/>)),close:async()=>{await act(async()=>root.unmount());host.remove();}};
};
const text = async(input,value) => act(async()=>{
  const setter=Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set;
  setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));
});
const click = async element => act(async()=>element.click());
const select = async(element,value) => act(async()=>{element.value=value;element.dispatchEvent(new Event('change',{bubbles:true}));});
const button = (host,label) => [...host.querySelectorAll('button')].find(item=>item.textContent.trim()===label);
const addPolicy=async(host)=>{
  await click(button(host,'Add existing'));
  const picker=document.querySelector('.forge-audience-drawer');
  await click(picker.querySelector('input[type=checkbox]'));
  await click(button(picker,'Add selected'));
};
const include = async(host,version=3) => {
  if(!host.querySelector('#release-artifact-0')){
    await click(button(host,'Add resources'));
    const contents=document.querySelector('.forge-list-page-drawer:not(.forge-audience-drawer)');
    await click(contents.querySelector('input[type=checkbox]'));
    await click(button(contents,'Add selected'));
  }
  const input=host.querySelector('#release-artifact-0');
  const option=[...input.options].find(item=>item.textContent.includes(`Revision ${version}`));
  await select(input,option.value);
};

it('resets namespace-scoped edits and ignores an old inventory response after switching scope',async()=>{
  const oldList=deferred(),old=api({list:vi.fn(()=>oldList.promise)});
  const nextScope={...scope,namespace:'other'};
  const next=api({list:vi.fn(async()=>[]),candidates:vi.fn(async()=>[]),policies:vi.fn(async()=>[])});
  const view=await render(old);
  try{
    await view.update(next,nextScope);
    expect(view.host.querySelector('#release-name').value).toBe('');
    expect(view.host.querySelector('#release-channel').value).toBe('');
    await act(async()=>oldList.resolve([channel]));
    expect(view.host.querySelector('#release-channel').options.length).toBe(1);
    expect(view.host.textContent).not.toContain('First release');
  }finally{await view.close();}
});

it('cannot announce an old namespace activation after the host switches scope',async()=>{
  const pending=deferred(),onActivated=vi.fn();
  const old=api({publish:vi.fn(()=>pending.promise)});
  const nextScope={...scope,namespace:'other'};
  const next=api({list:vi.fn(async()=>[]),candidates:vi.fn(async()=>[]),policies:vi.fn(async()=>[])});
  const view=await render(old,scope,onActivated);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    await click(button(view.host,'Publish'));
    expect(old.publish).toHaveBeenCalledOnce();
    await view.update(next,nextScope,onActivated);
    await act(async()=>pending.resolve({channel:{...channel,activeBundleHash:'sha256:new',revision:5},status:'active',activated:true}));
    expect(onActivated).not.toHaveBeenCalled();
    expect(view.host.querySelector('#release-name').value).toBe('');
    expect(view.host.textContent).not.toContain('Release activated.');
  }finally{await view.close();}
});

it('publishes exact roots and policy references within the host-bound namespace',async()=>{
  const adapter=api();const view=await render(adapter);
  try{
    expect(view.host.querySelector('section[aria-label="Releases"]')).toBeTruthy();
    expect(view.host.querySelector('label[for="release-name"]').textContent.trim()).toBe('Name');
    expect(view.host.querySelector('label[for="release-description"]').textContent.trim()).toBe('Description');
    expect(view.host.querySelector('legend').textContent).toBe('Release audience');
    expect(view.host.textContent).toContain('Included resources');
    await text(view.host.querySelector('#release-name'),'poc');
    await text(view.host.querySelector('#release-description'),'First release');
    await addPolicy(view.host);
    await include(view.host);
    expect(view.host.textContent).toContain('Overview');
    expect(view.host.querySelector('details').open).toBe(false);
    expect([...view.host.querySelectorAll('details code')].some(code => code.title === rootRef.hash)).toBe(true);
    await click(button(view.host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledOnce();
    expect(adapter.publish).toHaveBeenCalledWith({key:{...scope,name:'poc'},description:'First release',roots:[{uri:rootRef.uri,kind:rootRef.kind,version:rootRef.version,hash:rootRef.hash}],policies:[{resource:policy.resource,revision:7}],expectedRevision:0});
    expect(view.host.textContent).toContain('Release activated.');
  }finally{await view.close();}
});

it('keeps edits after a server error and blocks a duplicate in-flight publication',async()=>{
  const pending=deferred();const adapter=api({publish:vi.fn(()=>pending.promise)});const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'main');
    await addPolicy(view.host);
    await include(view.host);
    const publish=button(view.host,'Publish');
    await click(publish);
    await click(publish);
    expect(adapter.publish).toHaveBeenCalledOnce();
    await act(async()=>pending.resolve(Promise.reject(new Error('Revision changed. Reload before publishing.'))));
    expect(view.host.querySelector('[role="alert"]').textContent).toContain('Revision changed');
    expect(view.host.querySelector('#release-name').value).toBe('main');
    expect(view.host.querySelector('#release-artifact-0').selectedOptions[0].textContent).toBe('Revision 3');
    expect(view.host.textContent).not.toContain('Release activated.');
  }finally{await view.close();}
});

it('keeps edits but blocks publication when one inventory refresh fails',async()=>{
  const original=api(),view=await render(original);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    expect(button(view.host,'Publish').disabled).toBe(false);
    const failed=api({policies:vi.fn(async()=>{throw new Error('Policy inventory unavailable');})});
    await view.update(failed,scope);
    expect(view.host.querySelector('[role="alert"]').textContent).toContain('Policy inventory unavailable');
    expect(view.host.querySelector('#release-name').value).toBe('poc');
    expect(view.host.querySelector('#release-artifact-0').selectedOptions[0].textContent).toBe('Revision 3');
    expect(button(view.host,'Publish').disabled).toBe(true);
    await click(button(view.host,'Publish'));
    expect(failed.publish).not.toHaveBeenCalled();
    await view.update(api(),scope);
    expect(button(view.host,'Publish').disabled).toBe(false);
  }finally{await view.close();}
});

it('chooses only one exact revision for an artifact URI',async()=>{
  const adapter=api();const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'main');
    await addPolicy(view.host);
    await include(view.host,3);
    await include(view.host,2);
    await click(button(view.host,'Publish'));
    expect(adapter.publish.mock.calls[0][0].roots).toEqual([{uri:olderRoot.uri,kind:olderRoot.kind,version:2,hash:olderRoot.hash}]);
  }finally{await view.close();}
});

it('promotes the source channel bundle to a target channel using the target revision and policies',async()=>{
  const adapter=api({list:vi.fn(async()=>[channel,main]),promote:vi.fn(async()=>({channel:{...main,activeBundleHash:channel.activeBundleHash,revision:7},status:'active',activated:true}))});const view=await render(adapter);
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    expect(view.host.querySelector('#release-name').value).toBe('poc');
    expect(view.host.textContent).toContain('Current release revision 4');
    expect(view.host.querySelector('[aria-label="Remove Readers"]')).toBeTruthy();
    await select(view.host.querySelector('#release-promotion-target'),'main');
    await click(button(view.host,'Promote to main'));
    expect(adapter.promote).toHaveBeenCalledWith({key:main.key,expectedRevision:6,bundleHash:'sha256:old'});
    expect(adapter.promote.mock.calls[0][0]).not.toHaveProperty('policies');
  }finally{await view.close();}
});

it('rolls back to a readable retained release on the same channel',async()=>{
  const adapter=api({list:vi.fn(async()=>[channel])});const view=await render(adapter);
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    const options=[...view.host.querySelector('#release-rollback-target').options];
    expect(options[1].textContent).toContain('Earlier release · Revision 2');
    expect(options[1].textContent).not.toContain('sha256:older');
    await select(view.host.querySelector('#release-rollback-target'),'sha256:older');
    await click(button(view.host,'Roll back poc'));
    expect(adapter.promote).toHaveBeenCalledWith({key:channel.key,expectedRevision:4,bundleHash:'sha256:older'});
  }finally{await view.close();}
});

it('publishes edits to an existing channel with its current revision and retained exact roots',async()=>{
  const adapter=api({list:vi.fn(async()=>[channel]),publish:vi.fn(async()=>({channel:{...channel,activeBundleHash:'sha256:new',revision:5},status:'active',activated:true}))});
  const view=await render(adapter);
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    await text(view.host.querySelector('#release-description'),'Updated description');
    await click(button(view.host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledWith({key:channel.key,description:'Updated description',roots:[{uri:rootRef.uri,kind:rootRef.kind,version:rootRef.version,hash:rootRef.hash}],policies:[{resource:policy.resource,revision:7}],expectedRevision:4});
  }finally{await view.close();}
});

it('does not replace an existing bundle when the server omits its active artifact closure',async()=>{
  const adapter=api({list:vi.fn(async()=>[channel]),history:vi.fn(async()=>[{hash:'sha256:old',revision:4}])});
  const view=await render(adapter);
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    expect(button(view.host,'Add resources').closest('fieldset').disabled).toBe(true);
    expect(view.host.textContent).toContain('has not supplied the active release’s included artifacts');
    expect(button(view.host,'Publish').disabled).toBe(true);
    expect(adapter.publish).not.toHaveBeenCalled();
  }finally{await view.close();}
});

it('does not report success when the adapter returns an unactivated proposal',async()=>{
  const adapter=api({publish:vi.fn(async()=>({channel:{key:{...scope,name:'poc'},revision:0,activeBundleHash:''},status:'pending',activated:false}))});const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    await click(button(view.host,'Publish'));
    expect(view.host.querySelector('[role="status"]').textContent).toContain('Publishing is in progress');
    expect(view.host.textContent).not.toContain('Release activated.');
    expect(view.host.querySelector('#release-name').value).toBe('poc');
  }finally{await view.close();}
});

it('keeps confirmed activation visible when the subsequent list refresh fails',async()=>{
  const adapter=api({list:vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('List unavailable'))});
  const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    await click(button(view.host,'Publish'));
    expect(view.host.querySelector('[role="status"]').textContent).toContain('Release activated.');
    expect(view.host.querySelector('[role="alert"]').textContent).toContain('current list could not refresh');
  }finally{await view.close();}
});

it('reports a pending publication as active only after an authoritative refreshed list confirms it',async()=>{
  const published={key:{...scope,name:'poc'},description:'Review',policies:[policy],activeBundleHash:'sha256:published',revision:1,releaseStatus:'active',activated:true,bundle:{roots:[rootRef]}};
  const adapter=api({list:vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([published]),publish:vi.fn(async()=>({status:'pending',activated:false,channel:{...published,activeBundleHash:''}}))});
  const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    await click(button(view.host,'Publish'));
    expect(view.host.textContent).toContain('Publishing is in progress');
    expect(view.host.textContent).not.toContain('Release activated.');
    await click(button(view.host,'Refresh releases'));
    expect(view.host.textContent).toContain('Release activated.');
    expect(view.host.textContent).not.toContain('Publishing is in progress');
  }finally{await view.close();}
});

it('explains an empty assignable policy list without offering publication',async()=>{
  const view=await render(api({policies:vi.fn(async()=>[])}));
  try{
    expect(view.host.textContent).toContain('No policies are available for this release');
    expect(view.host.textContent).toContain('Create an account policy in Security');
    expect(button(view.host,'Publish').disabled).toBe(true);
  }finally{await view.close();}
});

it('surfaces policy candidate errors without pretending the inventory is empty',async()=>{
  const view=await render(api({policies:vi.fn(async()=>{throw new Error('Release policy choices could not load.');})}));
  try{
    expect(view.host.querySelector('[role="alert"]').textContent).toContain('Release policy choices could not load.');
    expect(view.host.textContent).not.toContain('No policies are available for this release');
    expect(button(view.host,'Publish').disabled).toBe(true);
  }finally{await view.close();}
});

it('shows a previously selected policy removed from candidates but will not republish it',async()=>{
  const view=await render(api({list:vi.fn(async()=>[channel]),policies:vi.fn(async()=>[])}));
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    expect(view.host.textContent).toContain('Unavailable for new releases');
    expect(view.host.textContent).toContain('Remove unavailable policies before publishing');
    expect(button(view.host,'Publish').disabled).toBe(true);
  }finally{await view.close();}
});

it('offers an optional validation slot with the current exact selection without gating publish',async()=>{
  const adapter=api();
  const host=document.createElement('div');document.body.append(host);const view=createRoot(host);
  const validation=vi.fn(({roots,disabled})=><div aria-label="Validation extension">{roots.map(root=>root.uri).join(',')}:{String(disabled)}</div>);
  try {
    await act(async()=>view.render(<ReleaseManager api={adapter} channelKey={scope} renderValidation={validation}/>));
    expect(host.querySelector('[aria-label="Validation extension"]')).not.toBeNull();
    expect(validation.mock.calls.at(-1)[0]).toMatchObject({roots:[],disabled:false});
    await include(host);
    expect(validation.mock.calls.at(-1)[0].roots).toEqual([rootRef]);
    await text(host.querySelector('#release-name'),'review');
    await addPolicy(host);
    expect(button(host,'Publish').disabled).toBe(false);
    await click(button(host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledOnce();
  } finally {await act(async()=>view.unmount());host.remove();}
});

it('searches the complete artifact inventory and keeps selections through 25-row pages',async()=>{
 const many=Array.from({length:123},(_,i)=>({...rootRef,uri:`window://sales/resource-${String(i).padStart(3,'0')}`,title:`Resource ${String(i).padStart(3,'0')}`}));
 const adapter=api({candidates:vi.fn(async()=>many)}),view=await render(adapter);
 expect(view.host.querySelectorAll('.forge-release-manager-artifact')).toHaveLength(0);
 await click(button(view.host,'Add resources'));
 const drawer=document.querySelector('.forge-list-page-drawer');
 expect(drawer.querySelectorAll('.forge-release-manager-artifact')).toHaveLength(25);
 await click(drawer.querySelector('input[type=checkbox]'));
 await click(button(drawer,'Next'));expect(drawer.textContent).toContain('Page 2 of 5');
 await text(drawer.querySelector('#release-add-query'),'Resource 122');
 expect(drawer.querySelectorAll('.forge-release-manager-artifact')).toHaveLength(1);
 await click(drawer.querySelector('input[type=checkbox]'));
 await click(button(drawer,'Add selected'));
 expect(view.host.querySelectorAll('.forge-release-manager-artifact')).toHaveLength(2);
 await text(view.host.querySelector('#release-artifact-query'),'Resource 122');
 expect(view.host.querySelectorAll('.forge-release-manager-artifact')).toHaveLength(1);
 expect(view.host.textContent).toContain('Resource 122');
 expect(adapter.publish).not.toHaveBeenCalled();await view.close();
});


it('an optional complete source reuses channel and policy controls without manufacturing roots',async()=>{
  const adapter=api({list:vi.fn(async()=>[channel])});
  const completion=deferred();
  const source={label:'Captured collection',ready:true,render:({disabled})=><button disabled={disabled}>Choose captured collection</button>,publish:vi.fn(()=>completion.promise)};
  const view=await render(adapter,scope,undefined,source);
  try {
    await select(view.host.querySelector('#release-channel'),'poc');
    await select(view.host.querySelector('#release-contents'),'source');
    expect(view.host.querySelector('#release-artifact-0')).toBeNull();
    await click(button(view.host,'Publish'));
    expect(source.publish).toHaveBeenCalledWith({key:channel.key,description:'First release',policies:[{resource:policy.resource,revision:policy.revision}],expectedRevision:4});
    expect(adapter.publish).not.toHaveBeenCalled();
    expect(button(view.host,'Choose captured collection').disabled).toBe(true);
    expect(view.host.textContent).toContain('Publishing release…');
    await act(async()=>completion.resolve({status:'failed',activated:false}));
    expect(view.host.textContent).toContain('The release failed to activate.');
    expect(view.host.textContent).not.toContain('Release activated.');
  } finally {await view.close();}
});

it('a complete source must be ready and switching back preserves stamped publication',async()=>{
  const adapter=api();
  const source={label:'Captured collection',ready:false,render:()=> <p>Loading captured collection…</p>,publish:vi.fn()};
  const view=await render(adapter,scope,undefined,source);
  try {
    await text(view.host.querySelector('#release-name'),'poc');
    await addPolicy(view.host);
    await include(view.host);
    await select(view.host.querySelector('#release-contents'),'source');
    expect(button(view.host,'Publish').disabled).toBe(true);
    await select(view.host.querySelector('#release-contents'),'artifacts');
    expect(button(view.host,'Publish').disabled).toBe(false);
    await click(button(view.host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledOnce();
    expect(source.publish).not.toHaveBeenCalled();
  } finally {await view.close();}
});


it('a pending source cannot mistake the previous active revision for its own success',async()=>{
  const old={...channel,releaseStatus:'active',activated:true,bundle:{roots:[rootRef]}};
  const adapter=api({list:vi.fn(async()=>[old])});
  const source={label:'Captured collection',ready:true,render:()=> <p>Complete collection</p>,publish:vi.fn(async()=>({status:'pending',activated:false}))};
  const view=await render(adapter,scope,undefined,source);
  try {
    await select(view.host.querySelector('#release-channel'),'poc');
    await select(view.host.querySelector('#release-contents'),'source');
    await click(button(view.host,'Publish'));
    await click(button(view.host,'Refresh releases'));
    expect(view.host.textContent).not.toContain('Release activated.');
    expect(view.host.textContent).toContain('Publishing is in progress.');
    adapter.list.mockResolvedValue([{...old,revision:5,activeBundleHash:'sha256:new'}]);
    await click(button(view.host,'Refresh releases'));
    expect(view.host.textContent).toContain('Release activated.');
  } finally {await view.close();}
});

it('publishes an explicit public audience without requiring or sending named policies',async()=>{
  const adapter=api({policies:vi.fn(async()=>[])});const view=await render(adapter);
  try{
    await text(view.host.querySelector('#release-name'),'poc');
    await include(view.host);
    expect(button(view.host,'Publish').disabled).toBe(true);
    await select(view.host.querySelector('#release-audience'),'public');
    expect(view.host.textContent).toContain('Anyone can read the published contents.');
    expect(button(view.host,'Publish').disabled).toBe(false);
    await click(button(view.host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledWith(expect.objectContaining({public:true,policies:[]}));
  }finally{await view.close();}
});


it('distinguishes global channels with the same name and routes rollback to the selected origin',async()=>{
  const remote={...channel,key:{...channel.key,namespace:'analytics'}};
  const adapter=api({
    list:vi.fn(async()=>[channel,remote,main]),
    promote:vi.fn(async()=>({channel:{...remote,revision:5,activeBundleHash:'sha256:older'},status:'active',activated:true})),
  });
  const view=await render(adapter,{...scope,scope:'global'});
  try{
    const picker=view.host.querySelector('#release-channel');
    const opts=[...picker.options];
    expect(opts.map(opt=>opt.textContent)).toEqual(expect.arrayContaining(['poc · sales · revision 4','poc · analytics · revision 4']));
    await select(picker,opts.find(opt=>opt.textContent.startsWith('poc · analytics')).value);
    expect(adapter.history).toHaveBeenCalledWith(remote.key);
    expect(button(view.host,'Publish').disabled).toBe(true);
    expect(view.host.querySelector('#release-promotion-target').disabled).toBe(true);
    await select(view.host.querySelector('#release-rollback-target'),'sha256:older');
    await click(button(view.host,'Roll back poc · analytics'));
    expect(adapter.promote).toHaveBeenCalledWith({key:remote.key,bundleHash:'sha256:older',expectedRevision:4});
    expect(adapter.publish).not.toHaveBeenCalled();
  }finally{await view.close();}
});

it.each(['namespace','global'])('edits the exact retained assets in a %s channel and keeps its stored audience',async scopeKind=>{
  const nextRoot={...rootRef,uri:'window://sales/detail',title:'Detail'};
  const removed={...rootRef,uri:'window://sales/summary',title:'Summary'};
  const original={...channel,bundle:{roots:[olderRoot,removed]}};
  const adapter=api({
    list:vi.fn(async()=>[original]),
    candidates:vi.fn(async()=>[rootRef,olderRoot,removed,nextRoot]),
    policies:vi.fn(async()=>{throw Object.assign(new Error('Policy management forbidden'),{status:403});}),
  });
  const view=await render(adapter,{...scope,scope:scopeKind});
  try {
    const picker=view.host.querySelector('#release-channel');
    await select(picker,picker.options[1].value);
    expect(view.host.querySelector('#release-audience').closest('fieldset').disabled).toBe(true);
    const assetSelects=[...view.host.querySelectorAll('select[id^="release-artifact-"]')];
    expect(assetSelects).toHaveLength(2); const [edit]=assetSelects;
    const option=(el,n)=>[...el.options].find(o=>o.textContent.startsWith('Revision '+n)).value;
    await select(edit,option(edit,3)); await click(view.host.querySelector('[aria-label="Remove window · Summary"]'));
    await click(button(view.host,'Add resources'));
    const drawer=document.querySelector('.forge-list-page-drawer');
    expect(drawer.textContent).not.toContain('Overview');
    expect(drawer.textContent).toContain('Summary');
    await click(drawer.querySelector('[aria-label="Select window · Detail"]'));
    await click(button(drawer,'Add selected'));
    await click(button(view.host,'Publish'));
    expect(adapter.publish).toHaveBeenCalledOnce();
    expect(adapter.publish.mock.calls[0][0]).toEqual(expect.objectContaining({
      key:{...scope,scope:scopeKind,name:'poc'},expectedRevision:4,
      roots:[rootRef,nextRoot].map(({uri,kind,version,hash})=>({uri,kind,version,hash})),
      policies:[{resource:policy.resource,revision:7}],
    }));
  } finally {await view.close();}
});

it('opens a foreign channel for editing through the namespace owner and reloads the exact current revision',async()=>{
  const remote={...channel,key:{...channel.key,namespace:'finance'}};
  const refreshed={...remote,revision:8};
  const initialAPI=api({list:vi.fn(async()=>[channel,remote])});
  const targetAPI=api({list:vi.fn(async()=>[channel,refreshed])});
  const switchOrigin=vi.fn();
  const host=document.createElement('div'); document.body.append(host);
  const root=createRoot(host);
  try{
    await act(async()=>root.render(<ReleaseManager channelKey={{...scope,scope:'global'}} api={initialAPI} onEditInNamespace={switchOrigin}/>));
    const picker=host.querySelector('#release-channel');
    await select(picker,[...picker.options].find(o=>o.textContent.includes('finance')).value);
    await click(button(host,'Edit assets in finance'));
    expect(switchOrigin).toHaveBeenCalledWith(remote.key);
    expect(initialAPI.publish).not.toHaveBeenCalled();
    await act(async()=>root.render(<ReleaseManager channelKey={{...scope,namespace:'finance',scope:'global'}} api={targetAPI} initialChannel={switchOrigin.mock.calls[0][0]} onEditInNamespace={switchOrigin}/>));
    expect(targetAPI.candidates).toHaveBeenCalledOnce();
    expect(targetAPI.policies).toHaveBeenCalledOnce();
    expect(targetAPI.history).toHaveBeenCalledWith(refreshed.key);
    expect(host.querySelector('#release-channel').selectedOptions[0].textContent).toContain('poc · finance · revision 8');
    await click(button(host,'Publish'));
    expect(targetAPI.publish).toHaveBeenCalledWith(expect.objectContaining({key:{...scope,namespace:'finance',scope:'global',name:'poc'},expectedRevision:8}));
  } finally {await act(async()=>root.unmount());host.remove();}
});

it('keeps scoped creation unavailable after policy denial and reports service errors on inventory refresh',async()=>{
  const scoped={...scope,scope:'namespace'};
  const forbidden=api({policies:vi.fn(async()=>{throw Object.assign(new Error('denied'),{code:'forbidden'});})});
  const view=await render(forbidden,scoped);
  try{
    await text(view.host.querySelector('#release-name'),'new-channel');
    await include(view.host,3);
    expect(view.host.querySelector('#release-audience').closest('fieldset').disabled).toBe(true);
    expect(button(view.host,'Publish').disabled).toBe(true);
    const down=api({list:vi.fn(async()=>[channel]),policies:vi.fn(async()=>{throw Object.assign(new Error('Policy service unavailable'),{status:503});})});
    await view.update(down,scoped);
    expect(view.host.querySelector('[role="alert"]').textContent).toContain('Policy service unavailable');
    expect(button(view.host,'Publish').disabled).toBe(true);
    expect(down.publish).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('orders real policy priorities and assigns a separate OR policy without writing to the shared policy',async()=>{
 const shared={...policy,policies:{execute:{mode:'protected',rule:{kind:'role',value:'viewer'}}}};
 const test={...shared,displayName:'Testers',resource:{...shared.resource,id:'test'},policies:{execute:{...shared.policies.execute,priority:300}}};
 const created={...policy.resource,id:'test-new'};
 const adapter=api({list:vi.fn(async()=>[main,{...channel,policies:[test]}]),policies:vi.fn(async()=>[shared,test]),
  createNamedPolicy:vi.fn(async(id,def)=>({...def,resource:created,revision:1}))});
 const view=await render(adapter);
 try{
   await select(view.host.querySelector('#release-channel'),'poc');
   await click(button(view.host,'Release policies'));
   const drawer=document.querySelector('.forge-list-page-drawer');
   expect([...drawer.querySelectorAll('.forge-release-order-row')].map(row=>row.firstElementChild.textContent)).toEqual(['300','0']);
   await click(button(drawer,'Assign roles'));
   await text(drawer.querySelector('input[type=number]'),'125');
   await text(drawer.querySelector('[aria-label="Role name"]'),'reviewer');
   await click(button(drawer,'Add role'));
   await click(button(drawer,'Create and select policy'));
   expect(adapter.createNamedPolicy).toHaveBeenCalledOnce();
   const definition=adapter.createNamedPolicy.mock.calls[0][1];
   expect(definition.policies.execute).toEqual({mode:'protected',priority:125,rule:{kind:'any',rules:[{kind:'role',value:'viewer'},{kind:'role',value:'reviewer'}]}});
   expect(adapter.publish).not.toHaveBeenCalled();
   expect(view.host.textContent).toContain('viewer OR reviewer');
   await click(button(view.host,'Publish'));
   expect(adapter.publish.mock.calls[0][0].policies).toEqual([{resource:created,revision:1}]);
 }finally{await view.close()}
});

it('keeps release membership distinct from the catalog across all 73 resources',async()=>{
  const inventory=Array.from({length:73},(_,i)=>({...rootRef,uri:'window://sales/r'+i,title:'Example '+i}));
  const original={...channel,bundle:{roots:inventory.slice(0,68)}};
  const variant={...main,releaseStatus:'active',activated:true,bundle:{roots:[{...inventory[0],version:5,hash:'newer'}]}};
  const view=await render(api({list:vi.fn(async()=>[original,variant]),candidates:vi.fn(async()=>inventory)}));
  try{
    await select(view.host.querySelector('#release-channel'),'poc');
    expect(view.host.textContent).toContain('main · v5');
    expect(view.host.textContent).toContain('Included resources (68)');
    await click(button(view.host,'Add resources'));
    const drawer=document.querySelector('.forge-list-page-drawer');
    expect(drawer.querySelectorAll('input[type=checkbox]')).toHaveLength(5);
    expect(drawer.textContent).not.toContain('Example 67');
    await click(drawer.querySelector('[aria-label="Select window · Example 72"]'));
    await click(button(drawer,'Add selected'));
    expect(view.host.textContent).toContain('Included resources (69)');
    expect(view.host.textContent).toContain('Review changes (1)');
    await click(button(view.host,'Undo change'));
    expect(view.host.textContent).toContain('Included resources (68)');
  } finally {await view.close()}
});

it('shows conflicting priority before sending an ambiguous publication',async()=>{
 const entry={...policy,policies:{execute:{mode:'protected',rule:{kind:'role',value:'viewer'},priority:100}}};
 const adapter=api({list:vi.fn(async()=>[{...main,releaseStatus:'active',activated:true,bundle:{roots:[olderRoot]}}]),policies:vi.fn(async()=>[entry])});
 const view=await render(adapter);
 try{
  await text(view.host.querySelector('#release-name'),'preview');
  await addPolicy(view.host);
  await include(view.host,3);
  expect(view.host.textContent).toContain('Priority 100 also selects a different revision');
  expect(button(view.host,'Publish').disabled).toBe(true);
  expect(adapter.publish).not.toHaveBeenCalled();
  await include(view.host,2);
  expect(button(view.host,'Publish').disabled).toBe(false);
 }finally{await view.close()}
});

it('removes the final Draft item only on explicit deactivation and verifies the retained policy',async()=>{
  const draft={...channel,key:{...scope,name:'draft'},releaseStatus:'active',activated:true,bundle:{roots:[rootRef]}};
  const inactive={...draft,releaseStatus:'inactive',activated:false,revision:5,activeBundleHash:'empty',bundle:{roots:[],inactive:true}};
  const adapter=api({
    list:vi.fn(async input=>input?.channelName?[inactive]:[draft]),
    publish:vi.fn(async()=>({channel:inactive,status:'inactive',activated:false})),
  });
  const view=await render(adapter,{...scope,scope:'namespace'});
  try {
    await select(view.host.querySelector('#release-channel'),'draft');
    await click(view.host.querySelector('[aria-label^="Remove window"]'));
    expect(view.host.textContent).toContain('make this release inactive');
    expect(adapter.publish).not.toHaveBeenCalled();
    await click(button(view.host,'Make inactive'));
    expect(adapter.publish).toHaveBeenCalledWith(expect.objectContaining({inactive:true,roots:[],expectedRevision:4,policies:[{resource:policy.resource,revision:policy.revision}]}));
    expect(view.host.textContent).toContain('Audience and priority retained.');
    expect(view.host.textContent).toContain('Add a resource and publish to reactivate');
    expect(button(view.host,'Publish').disabled).toBe(true);
  } finally {await view.close()}
});

it('blocks a move that would put two different revisions at the same priority',async()=>{
  const assignments=['draft','production','variant'].map((name,i)=>({
    ...channel,key:{...scope,name},releaseStatus:'active',activated:true,
    bundle:{roots:[{...rootRef,version:i+1,hash:'v'+(i+1)}]}
  }));
  const adapter=api({
    list:vi.fn(async()=>assignments),
    policies:vi.fn(async()=>[{...policy,policies:{execute:{mode:'protected',rule:{kind:'role',value:'reader'},priority:200}}}]),
  });
  const view=await render(adapter);
  try {
    await select(view.host.querySelector('#release-channel'),'draft');
    await click(view.host.querySelector('[aria-label^="Move window"]'));
    const drawer = document.querySelector('.forge-list-page-drawer');
    await select(drawer.querySelector('select'),'production');
    expect(drawer.textContent).toContain('Priority 200 conflicts with variant');
    expect(button(drawer,'Move revision').disabled).toBe(true);
    expect(adapter.publish).not.toHaveBeenCalled();
  } finally {await view.close()}
});

it('indexes exact policy identities, excludes assigned policies and keeps multi-selection through search and paging', async () => {
  const entries = Array.from({ length: 61 }, (_, i) => ({
    ...policy,
    displayName: 'Audience ' + i,
    resource: { ...policy.resource, id: 'audience-' + i },
    policies: {
      execute: { mode: 'protected', rule: { kind: 'role', value: 'TEST_ROLE_' + i }, priority: i },
    },
  }));
  const previous = { ...entries[50], revision: 6 };
  const adapter = api({
    list: vi.fn(async () => [{ ...channel, policies: [previous], bundle: { roots: [rootRef] } }]),
    policies: vi.fn(async () => entries),
  });
  const view = await render(adapter, { ...scope, scope: 'namespace' });
  try {
    await select(view.host.querySelector('#release-channel'), 'poc');
    expect(view.host.querySelectorAll('.forge-policy-row:not(.forge-policy-head)')).toHaveLength(1);
    expect(view.host.textContent).toContain('Reviewed v6');
    await click(button(view.host, 'Add existing'));
    const panel = document.querySelector('.forge-audience-drawer');
    const search = panel.querySelector('input[type=search]');
    expect(panel.querySelectorAll('input[type=checkbox]')).toHaveLength(25);
    await text(search, 'TEST_ROLE_50');
    expect(panel.textContent).toContain('No matching policies');
    await text(search, 'TEST_ROLE_60');
    await click(panel.querySelector('input[type=checkbox]'));
    await text(search, '');
    await click(button(panel, 'Show more policies'));
    expect(panel.querySelectorAll('input[type=checkbox]')).toHaveLength(50);
    await click(panel.querySelector('[aria-label="Select Audience 20"]'));
    await click(button(panel, 'Add selected'));
    expect(view.host.querySelectorAll('.forge-policy-row:not(.forge-policy-head)')).toHaveLength(3);
    expect(button(view.host, 'Publish').disabled).toBe(true);
    await click(view.host.querySelector('[aria-label="Remove Audience 50"]'));
    await click(button(view.host, 'Publish'));
    expect(adapter.publish.mock.calls[0][0].policies.map((p) => p.resource.id)).toEqual([
      'audience-60',
      'audience-20',
    ]);
    expect(adapter.policies).toHaveBeenCalledOnce();
  } finally {
    await view.close();
  }
});

it('preserves existing policy references on creation and displays complex conditions without flattening them', async () => {
  const complex = {
    ...policy,
    policies: {
      execute: {
        mode: 'protected',
        priority: 500,
        requiredScopes: ['reports.use'],
        rule: { kind: 'group', value: 'finance' },
      },
    },
  };
  const adapter = api({
    list: vi.fn(async () => [{ ...channel, bundle: { roots: [rootRef] } }]),
    policies: vi.fn(async () => [complex]),
    createNamedPolicy: vi.fn(async (id, def) => ({
      ...def,
      resource: { ...policy.resource, id: 'added' },
      revision: 1,
    })),
  });
  const view = await render(adapter);
  try {
    await select(view.host.querySelector('#release-channel'), 'poc');
    expect(view.host.textContent).toContain('reports.use');
    expect(view.host.querySelector('[aria-label^="Copy Readers"]')).toBeNull();
    await click(button(view.host, 'Create policy'));
    const panel = document.querySelector('.forge-audience-drawer');
    for (const name of ['a', 'b']) {
      await text(panel.querySelector('[aria-label="Role name"]'), name);
      await click(button(panel, 'Add role'));
    }
    await click(button(panel, 'All roles (AND)'));
    expect(panel.textContent).toContain('Some conditions require a verified user');
    await click(button(panel, 'Create and select policy'));
    const definition = adapter.createNamedPolicy.mock.calls[0][1];
    for (const action of ['discover', 'open', 'execute', 'describe'])
      expect(definition.policies[action].rule).toEqual({
        kind: 'all',
        rules: [
          { kind: 'role', value: 'a' },
          { kind: 'role', value: 'b' },
        ],
      });
    expect(adapter.publish).not.toHaveBeenCalled();
    await click(button(view.host, 'Publish'));
    expect(adapter.publish.mock.calls[0][0].policies).toEqual([
      { resource: policy.resource, revision: 7 },
      { resource: { ...policy.resource, id: 'added' }, revision: 1 },
    ]);
  } finally {
    await view.close();
  }
});

it('simulates only the selected resource and compares author, draft and production without service calls', async () => {
  const subject = {
    ...policy,
    displayName: 'Author only',
    resource: { ...policy.resource, id: 'mine' },
    policies: { execute: { mode: 'protected', priority: 400, rule: { kind: 'subject', value: 'writer' } } },
  };
  const viewers = {
    ...policy,
    policies: { execute: { mode: 'protected', priority: 0, rule: { kind: 'role', value: 'viewer' } } },
  };
  const released = (base, name, ref, root) => ({
    ...base,
    key: { ...scope, name },
    policies: [ref],
    activated: true,
    releaseStatus: 'active',
    bundle: { roots: [root] },
  });
  const special = { ...rootRef, uri: 'window://sales/second', title: 'Second' };
  const adapter = api({
    list: vi.fn(async () => [
      released(channel, 'Author only', subject, { ...rootRef, version: 5, hash: 'author' }),
      released(main, 'Production', viewers, olderRoot),
    ]),
    candidates: vi.fn(async () => [rootRef, olderRoot, special]),
    policies: vi.fn(async () => [subject, viewers]),
    createNamedPolicy: vi.fn(),
  });
  const view = await render(adapter);
  try {
    await text(view.host.querySelector('#release-name'), 'Draft');
    await click(button(view.host, 'Add resources'));
    const picker = document.querySelector('.forge-list-page-drawer');
    for (const el of picker.querySelectorAll('input[type=checkbox]')) await click(el);
    await click(button(picker, 'Add selected'));
    await click(button(view.host, 'Create policy'));
    const panel = document.querySelector('.forge-audience-drawer');
    expect(panel.querySelector('input[type=number]').value).toBe('300');
    await text(panel.querySelector('[aria-label="Role name"]'), 'viewer');
    await click(button(panel, 'Add role'));
    await click(panel.querySelector('.forge-audience-checks input'));
    expect(panel.textContent).toContain('Gets Draft · v3');
    expect(panel.textContent).toContain('Production also matches');
    const [resource, principal] = panel.querySelectorAll('select');
    await select(principal, 'writer');
    expect(panel.textContent).toContain('Gets Author only · v5');
    await text(panel.querySelector('input[type=number]'), '0');
    expect(button(panel, 'Create and select policy').disabled).toBe(true);
    await text(panel.querySelector('input[type=number]'), '250');
    await select(resource, resource.options[1].value);
    expect(panel.textContent).toContain('Gets Draft');
    expect(panel.textContent).not.toContain('Author only');
    expect(adapter.createNamedPolicy).not.toHaveBeenCalled();
    expect(adapter.list).toHaveBeenCalledOnce();
    expect(adapter.policies).toHaveBeenCalledOnce();
  } finally {
    await view.close();
  }
});

it('keeps the authored rule on a failed creation, prevents duplicate writes and leaves the release unchanged', async () => {
  const request = deferred();
  const adapter = api({ createNamedPolicy: vi.fn(() => request.promise) });
  const view = await render(adapter);
  try {
    await text(view.host.querySelector('#release-name'), 'Draft');
    await click(button(view.host, 'Create policy'));
    const panel = document.querySelector('.forge-audience-drawer');
    expect(panel.textContent).toContain('Add a resource');
    await text(panel.querySelector('[aria-label="Role name"]'), 'reviewer');
    await click(button(panel, 'Add role'));
    const save = button(panel, 'Create and select policy');
    await act(async () => {
      save.click();
      save.click();
    });
    expect(adapter.createNamedPolicy).toHaveBeenCalledOnce();
    await act(async () => request.resolve(Promise.reject(new Error('Create denied'))));
    expect(panel.textContent).toContain('Create denied');
    expect(panel.textContent).toContain('reviewer');
    expect(view.host.querySelectorAll('.forge-policy-row')).toHaveLength(0);
    expect(adapter.publish).not.toHaveBeenCalled();
  } finally {
    await view.close();
  }
});
