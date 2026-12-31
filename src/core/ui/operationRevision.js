import {activeWindows,getMetadataSignal,getInputSignal,getFormSignal,getSelectionSignal,getCollectionSignal,getControlSignal,getViewSignal,getFormStatusSignal,getDialogSignal} from '../store/signals.js';
import {getOperationRegistryEpoch} from './controlActions.js';
import {getSensitiveStateFields} from './sensitiveFields.js';
const secret=/password|passwd|secret|token|credential|authorization|cookie|apikey|privatekey|localStateOwner|authorityBinding|executionProof|dependencyPins/i;
// Only the hash leaves this helper. Sensitive fields are excluded entirely.
function safe(value,seen=new WeakSet(),sensitive=new Set()) {
  if(value instanceof Date)return Number.isFinite(value.getTime())?value.toISOString():null;
  if(typeof value==='bigint')return value.toString();
  if(typeof value==='string' && /^(?:Bearer\s|Basic\s|eyJ[A-Za-z0-9_-]+\.)/i.test(value))return '[redacted]';
  if(value==null || ['string','boolean','number'].includes(typeof value))return value;
  if(typeof value!=='object')return null;
  if(seen.has(value))return null;seen.add(value);
  if(Array.isArray(value))return value.map(item=>safe(item,seen,sensitive));
  return Object.fromEntries(Object.keys(value).sort().filter(key=>!secret.test(key) && !sensitive.has(key.toLowerCase())).map(key=>[key,safe(value[key],seen,sensitive)]));
}
const revisionCache = new Map();
activeWindows.subscribe(windows=>{const active=new Set((windows || []).map(window=>window.windowId));for(const key of revisionCache.keys())if(!active.has(key))revisionCache.delete(key);});
const objectIdentities=new WeakMap();let nextObjectIdentity=0;
const objectIdentity=value=>{if(!objectIdentities.has(value))objectIdentities.set(value,++nextObjectIdentity);return objectIdentities.get(value);};
function collectionStructure(value,sensitive) {
  if(!Array.isArray(value))return value;
  return JSON.stringify(value.map(row=>row && typeof row==='object'?[objectIdentity(row),Object.keys(row).sort().filter(key=>!secret.test(key)&&!sensitive.has(key.toLowerCase())).map(key=>[key,row[key]&&typeof row[key]==='object'?objectIdentity(row[key]):safe(row[key])])]:safe(row)));
}
// Read admission never publishes a definition or runs controls. Compare only
// the mounted window and the intent of this read, not other sources' state.
export function captureReadIntent(windowId, dataSourceRef) {
  const id = `${windowId}DS${dataSourceRef}`;
  const metadata = getMetadataSignal(windowId).peek();
  const snapshot = () => {
    const window = activeWindows.peek()?.find(item => item.windowId === windowId);
    if (!window || !metadata?.dataSource?.[dataSourceRef] || getMetadataSignal(windowId).peek() !== metadata) return null;
    const {fetch, refresh, formSynchronization, ...input} = getInputSignal(id).peek() || {};
    return JSON.stringify(safe([window.windowKey, window.conversationId, window.parameters, window.resourceRef,
      window.providerIdentity, window.resourceTarget, getViewSignal(windowId).peek(), getFormSignal(windowId + ':windowForm').peek(),
      input, getSelectionSignal(id, {}).peek(), getFormSignal(id).peek(), getFormStatusSignal(id).peek()?.dirty],
      new WeakSet(), getSensitiveStateFields(metadata)));
  };
  const initial = snapshot();
  return () => {
    if (initial == null || snapshot() !== initial) {
      throw Object.assign(new Error('The data request changed. Refresh the current view.'), {code:'request_superseded'});
    }
  };
}

// Metadata publication preserves loaded rows and request lifecycle state. Its
// internal fence still guards every current edit/input and registered capability.
// No transport parameter can select this purpose.
export function getOperationRevision(windowId,purpose='operation') {
  const metadataRefresh=purpose==='metadata-refresh',cachePurpose=metadataRefresh?'metadata-refresh':'operation';
  const window=(activeWindows.peek()||[]).find(item=>item.windowId===windowId);
  if(!window)throw new Error(`window not found: ${windowId}`);
  const metadata=getMetadataSignal(windowId).peek() || {};
  const sensitive = getSensitiveStateFields(metadata);
  // Small mutable form/input snapshots are compared by value, including in-place
  // edits; large collection and definition payloads retain identity-based reuse.
  const small = value => JSON.stringify(safe(value,new WeakSet(),sensitive));
  const refs = [metadataRefresh?small(window):window, metadata, getOperationRegistryEpoch(windowId,purpose), small(getViewSignal(windowId).peek()), small(getFormSignal(`${windowId}:windowForm`).peek())];
  const sourceRefs = Object.keys(metadata.dataSource || {}).sort();
  for(const ref of sourceRefs) {
    const id=`${windowId}DS${ref}`;
    const input=getInputSignal(id).peek();
    let relevantInput=input;
    if(metadataRefresh){const {fetch,refresh,invocationId,formSynchronization,...intent}=input || {};relevantInput=intent;}
    refs.push(small(getFormSignal(id).peek()),small(relevantInput),small(getSelectionSignal(id,{}).peek()));
    if(metadataRefresh)refs.push(small({dirty:getFormStatusSignal(id).peek()?.dirty}));
    else refs.push(getCollectionSignal(id).peek(),collectionStructure(getCollectionSignal(id).peek(),sensitive),small(getControlSignal(id).peek()),small(getFormStatusSignal(id).peek()));
  }
  for(const dialog of metadata.dialogs || [])if(dialog?.id)refs.push(small(getDialogSignal(`${windowId}Dialog${dialog.id}`).peek()));
  const cache=revisionCache.get(windowId),cached=cache?.get(cachePurpose);
  if(cached && refs.length===cached.refs.length && refs.every((value,index)=>Object.is(value,cached.refs[index])))return cached.revision;
  const state=refs.map(value=>safe(value,new WeakSet(),sensitive));
  let revision=2166136261;for(const char of JSON.stringify(state))revision=Math.imul(revision^char.charCodeAt(0),16777619)>>>0;
  const revisions=cache || new Map();revisions.set(cachePurpose,{refs,revision});revisionCache.set(windowId,revisions);
  return revision;
}
export function assertOperationTarget(params,purpose='operation') {
  const window=(activeWindows.peek()||[]).find(item=>item.windowId===params.windowId);
  if(!window)throw new Error(`window not found: ${params.windowId}`);
  if(params.conversationId && params.conversationId!==window.conversationId)throw new Error('window is outside the current conversation');
  // Canonical resource headers live on mounted metadata; ordinary window
  // frames need not duplicate them. Legacy frames may retain their own header.
  const mountedTarget=getMetadataSignal(params.windowId).peek()?.resourceTarget || window.resourceTarget;
  if(params.resourceTarget && JSON.stringify(safe(params.resourceTarget))!==JSON.stringify(safe(mountedTarget)))throw new Error('pinned window target does not match');
  const revision=getOperationRevision(params.windowId,purpose);
  if(params.expectedRevision!=null && params.expectedRevision!==revision)throw new Error('stale UI operation revision; read current UI state before retrying');
  return revision;
}
