import StudioIcon from '../Icon.jsx';
import Button from "../Button.jsx";import SelectControl from "../SelectControl.jsx";import { TextInput } from "../../packs/blueprint/index.jsx";import FormGroup from "../../packs/blueprint/ForgeFormGroup.jsx";import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Callout, Spinner, TextArea, Checkbox } from '@blueprintjs/core';
import './ReleaseManager.css';
import ReleaseMove from './ReleaseMove.jsx';
import {otherAssignments,applyMove} from './releaseAssignments.js';
import ReleaseContents from './ReleaseContents.jsx';
import {ReleasePolicies, PolicyRules, policyHeads, currentPolicy, rankedAudiences, priorityOf, priorityConflict} from './ReleasePolicies.jsx';

const policyAccessDenied = Symbol();
const rows = (value, field) => Array.isArray(value) ? value : value?.[field] || [];
const rootID = (root) => `${root.uri}\u0000${root.kind}\u0000${root.version}\u0000${root.hash}`;
const policyID = (policy) => `${policy.resource?.tenant || ''}\u0000${policy.resource?.kind || ''}\u0000${policy.resource?.id || ''}\u0000${policy.resource?.version || ''}\u0000${policy.revision}`;
const policyLabel = (policy) => policy.displayName || policy.name || policy.resource?.id || 'Policy';
const shortHash = (hash) => hash?.length > 14 ? `${hash.slice(0, 12)}…` : hash;
const historyEntry = (item) => item.bundle ? { ...item.bundle, revision: item.revision ?? item.channelRevision, description: item.description, activatedAt: item.activatedAt || item.publishedAt } : item;
const historyLabel = (item) => [item.description, item.revision != null ? `Revision ${item.revision}` : '', item.activatedAt ? new Date(item.activatedAt).toLocaleDateString() : ''].filter(Boolean).join(' · ') || `Retained release ${item.hash?.slice(0, 8) || ''}`;
const channelName = (channel) => channel.key?.name || channel.name || '';
const activated = (result, expectedRevision) => {
  if (result?.status !== 'active' || result?.activated !== true) return null;
  const channel = result.channel;
  return channel?.activeBundleHash && Number(channel.revision) > Number(expectedRevision) ? channel : null;
};

// The host supplies the verified namespace scope. This component only submits
// exact server-provided references; it never computes membership or admission.
// renderValidation({roots, disabled}) may render a host-owned, optional check.
// Its result never changes publish, promotion, or rollback eligibility.
// Optional publicationSource: {label, ready, render({disabled}), publish(input)}.
// Hosts own complete source selection and publication through their native API.
// publish receives key, description, policies and expectedRevision (no fabricated
// roots), and returns the same Result as api.publish. Admission stays server-owned.
export default function ReleaseManager({ api, channelKey, disabled = false, onActivated, renderValidation, publicationSource, initialChannel, onEditInNamespace }) {
  const scopeID = JSON.stringify([channelKey?.tenant, channelKey?.account, channelKey?.workspace, channelKey?.namespace, channelKey?.scope]);
  return <ScopedReleaseManager key={scopeID} api={api} channelKey={channelKey} disabled={disabled} onActivated={onActivated} renderValidation={renderValidation} publicationSource={publicationSource} initialChannel={initialChannel} onEditInNamespace={onEditInNamespace} />;
}

function ScopedReleaseManager({ api, channelKey, disabled, onActivated, renderValidation, publicationSource, initialChannel, onEditInNamespace }) {
  const scopeID = JSON.stringify([channelKey?.tenant, channelKey?.account, channelKey?.workspace, channelKey?.namespace, channelKey?.scope]);
  const [usePublicationSource, setUsePublicationSource] = useState(false);
  const source = usePublicationSource ? publicationSource : null;
  const [channels, setChannels] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [availablePolicies, setAvailablePolicies] = useState([]);
  const [policyDenied, setPolicyDenied] = useState(false);
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [roots, setRoots] = useState([]);
  const [moving,setMoving] = useState(null);
  const [settings,setSettings]=useState(false);
  const [policies, setPolicies] = useState([]);
  const [publicAudience, setPublicAudience] = useState(false);
  const [promotionTarget, setPromotionTarget] = useState('');
  const [rollbackHash, setRollbackHash] = useState('');
  const [loading, setLoading] = useState(true);
  const [inventoryReady, setInventoryReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [pendingAction, setPendingAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [progress, setProgress] = useState('');
  const request = useRef(0);
  const alive = useRef(true);
  const submitLock = useRef(false);
  const initialSelection = useRef(initialChannel);
  const pendingChannelID = useRef('');
  const pendingRevision = useRef(0);
  const globalScope = channelKey?.scope === 'global';
  const channelID = (key) => globalScope ? JSON.stringify([key.namespace, key.name]) : key.name;
  const channelLabel = (channel) => globalScope ? `${channelName(channel)} · ${channel.key.namespace}` : channelName(channel);
  const selectedChannel = (id) => channels.find((channel) => channelID(channel.key) === id);
  const current = selectedChannel(selected);
  const canPublishHere = !current || !globalScope || current.key.namespace === channelKey.namespace;
  const expectedRevision = current?.revision ?? 0;
  const key = (releaseName) => ({ ...channelKey, name: releaseName });

  const load = async () => {
    const ticket = ++request.current;
    setLoading(true);
    setInventoryReady(false);
    setError('');
    try {
      const [nextChannels, nextCandidates, nextPolicies] = await Promise.all([
      api.list(channelKey), api.candidates(channelKey), Promise.resolve().then(() => api.policies(channelKey)).catch((cause) => {
        if (channelKey.scope && (cause?.status === 403 || cause?.code === 'forbidden')) return policyAccessDenied;
        throw cause;
      })]
      );
      if (ticket !== request.current) return;
      const listed = rows(nextChannels, 'channels');
      setChannels(listed);
      setCandidates(rows(nextCandidates, 'roots'));
      setPolicyDenied(nextPolicies === policyAccessDenied);
      setAvailablePolicies(nextPolicies === policyAccessDenied ? [] : rows(nextPolicies, 'policies'));
      setInventoryReady(true);
      if (initialSelection.current) {
        const targetKey = initialSelection.current;
        const match = listed.find((channel) => ['tenant', 'account', 'workspace', 'namespace', 'name'].every(
          (field) => !targetKey[field] || channel.key[field] === targetKey[field]));
        if (!match || match.key.namespace !== channelKey.namespace) {
          throw new Error('This release is no longer available in the selected namespace.');
        }
        initialSelection.current = null;
        await choose(channelID(match.key), match,true);
      } else if (pendingChannelID.current) {
        const outcome = listed.find((channel) => channelID(channel.key) === pendingChannelID.current);
        if (outcome?.releaseStatus === 'active' && outcome.activated === true && outcome.activeBundleHash && Number(outcome.revision) > Number(pendingRevision.current)) {
          setSelected(channelID(outcome.key));setName(channelName(outcome));setDescription(outcome.description || '');setPolicies(outcome.policies || []);setPublicAudience(outcome.public === true);
          setRoots(outcome.bundle?.roots || []);
          setProgress('');setNotice('Release activated.');pendingChannelID.current = '';
        } else if (outcome?.releaseStatus === 'failed') {
          setProgress('');setError('The release failed to activate. Your selections are preserved.');pendingChannelID.current = '';
        }
      }
    } catch (cause) {
      if (ticket === request.current) setError(cause?.message || 'Releases could not load.');
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  };
  useEffect(() => {alive.current = true;load();return () => {alive.current = false;request.current++;};}, [api, scopeID]);

  const choose = async (id, channel = selectedChannel(id), reload=false) => {
    if (pending&&!reload) return;
    const ticket = ++request.current;
    setSelected(id);setSettings(false);
    setName(channel ? channelName(channel) : '');
    setDescription(channel?.description || '');
    setPolicies(channel?.policies || []);setPublicAudience(channel?.public === true);
    setRoots([]);
    setHistory([]);
    setPromotionTarget('');
    setRollbackHash('');
    setError('');
    setNotice('');
    setProgress('');
    if (!channel) return;
    setLoading(true);
    try {
      const value = rows(await api.history(channel.key), 'bundles').map(historyEntry);
      if (ticket !== request.current) return;
      setHistory(value);
      setRoots(channel.bundle?.roots || value.find((bundle) => bundle.hash === channel.activeBundleHash)?.roots || []);
    } catch (cause) {
      if (ticket === request.current) setError(cause?.message || 'Release history could not load.');
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  };
  const toggle = (list, setList, item, identity) => {
    const id = identity(item);
    setList(list.some((value) => identity(value) === id) ? list.filter((value) => identity(value) !== id) : [...list, item]);
    setNotice('');
  };
  const refreshAfterActivation = async (channel, message, selectedRoots) => {
    if (!alive.current) return;
    setChannels((previous) => [...previous.filter((item) => channelID(item.key) !== channelID(channel.key)), channel]);
    setSelected(channelID(channel.key));
    setName(channelName(channel));
    setDescription(channel.description || '');
    setPolicies(channel.policies || []);setPublicAudience(channel.public === true);
    setRoots(selectedRoots || []);
    setNotice(message);
    try {onActivated?.(channel);}
    catch (cause) {setError(`Release activated, but the host could not update: ${cause?.message || 'try reloading.'}`);}
    try {
      const next = rows(await api.list({...channelKey,channelName:channel.key.name}), 'channels');
      if (!alive.current) return;
      const listed = next.find((item) => channelID(item.key) === channelID(channel.key));
      const active = listed?.activeBundleHash === channel.activeBundleHash && Number(listed.revision) >= Number(channel.revision) ? listed : channel;
      setChannels((previous) => [...previous.filter((item) => channelID(item.key) !== channelID(channel.key)), active]);
      const nextHistory = rows(await api.history(active.key), 'bundles').map(historyEntry);
      if (!alive.current) return;
      setHistory(nextHistory);
      if (active.bundle?.roots) setRoots(active.bundle.roots);
    } catch (cause) {
      if (alive.current) setInventoryReady(false);
      if (alive.current) setError(`Release activated, but its current list could not refresh: ${cause?.message || 'try reloading.'}`);
    }
  };
  const move = async plan=>{
    if(submitLock.current||pending||disabled||!inventoryReady)return;
    submitLock.current=true;setPending(true);setPendingAction('move');setError('');setNotice('');
    try{
      await applyMove(api,plan,channelKey.scope);
      if(!alive.current)return;
      initialSelection.current=current.key;
      await load();
      if(alive.current)setNotice('Revision moved. Resource versions are unchanged.');
    }catch(cause){
      if(alive.current){setError(cause.message);setInventoryReady(false)}
    }finally{
      submitLock.current=false;
      if(alive.current){setPending(false);setMoving(null);setPendingAction('')}
    }
  };
  const submit = async (mode) => {
    if (submitLock.current || disabled || loading || !inventoryReady || mode === 'publish' && !canPublishHere) return;
    const releaseName = name.trim();
    const target = mode === 'promote' ? selectedChannel(promotionTarget) : current;
    const chosenRollback = history.find((bundle) => bundle.hash === rollbackHash);
    if (!releaseName || mode === 'publish' && (collision || !contentReady || !audienceValid) || mode === 'promote' && (!current?.activeBundleHash || !target || target === current || target.key.namespace !== current.key.namespace) || mode === 'rollback' && !chosenRollback) return;
    submitLock.current = true;
    setPending(true);
    setPendingAction(mode);
    setError('');
    setNotice('');
    setProgress('');
    try {
      if (mode === 'publish' && emptying) {
        let confirmed;
        await applyMove(api, [{
          key:current.key, description:current.description || '', policies:current.policies,
          roots:[], inactive:true, expectedRevision
        }], channelKey.scope, (item)=>{ confirmed=item; });
        if (!alive.current) return;
        setChannels(previous=>previous.map(item=>channelID(item.key)===selected?confirmed:item));
        await choose(selected,confirmed,true);
        if (alive.current) setNotice('Release inactive. Audience and priority retained.');
        return;
      }
      const input = mode === 'publish' ?
      { key: key(releaseName), description: description.trim(), ...(source ? {} : { roots: roots.map(({ uri, kind, version, hash }) => ({ uri, kind, version, hash })) }), ...(publicAudience ? { public: true } : {}), policies: publicAudience ? [] : policies.map(({ resource, revision }) => ({ resource, revision })), expectedRevision } :
      { key: target.key, expectedRevision: target.revision, bundleHash: mode === 'promote' ? current.activeBundleHash : rollbackHash };
      const result = await (mode === 'publish' ? source ? source.publish(input) : api.publish(input) : api.promote(input));
      if (!alive.current) return;
      if (result?.status === 'pending' && result?.activated === false) {
        pendingChannelID.current = channelID(input.key);
        pendingRevision.current = input.expectedRevision;
        setProgress(`${mode === 'publish' ? 'Publishing' : mode === 'promote' ? 'Promoting' : 'Rolling back'} is in progress. Refresh releases to check activation.`);
        return;
      }
      if (result?.status === 'failed') throw new Error('The release failed to activate. Your selections are preserved.');
      const channel = activated(result, input.expectedRevision);
      if (!channel || channelID(channel.key) !== channelID(input.key) || mode !== 'publish' && channel.activeBundleHash !== input.bundleHash) throw new Error('The release has not been confirmed active. Reload its current state before trying again.');
      await refreshAfterActivation(channel, mode === 'publish' ? 'Release activated.' : mode === 'promote' ? `Promoted to ${input.key.name}.` : `Rolled back ${input.key.name}.`, result.bundle?.roots || (mode === 'rollback' ? chosenRollback.roots : roots));
    } catch (cause) {
      if (alive.current) setError(cause?.message || 'The release did not activate. Your selections are preserved.');
    } finally {
      submitLock.current = false;
      if (alive.current) {setPending(false);setPendingAction('');}
    }
  };
  const heads = useMemo(()=>policyHeads(availablePolicies),[availablePolicies]);
  const audiences = useMemo(()=>rankedAudiences(channels,heads),[channels,heads]);
  const policyChoices = [...availablePolicies, ...policies.filter((policy) => !availablePolicies.some((candidate) => policyID(candidate) === policyID(policy)))].sort((a,b)=>(priorityOf(b)??-Infinity)-(priorityOf(a)??-Infinity));
  const matchesSavedAudience = Boolean(current && publicAudience === (current.public === true) &&
  policies.length === (current.policies || []).length && policies.every((policy) =>
  current.policies?.some((original) => policyID(original) === policyID(policy))) && (publicAudience || policies.length > 0));
  const sameAudience = Boolean(channelKey.scope && matchesSavedAudience);
  const policiesAssignable = policies.every((policy) => availablePolicies.some((candidate) => policyID(candidate) === policyID(policy)));
  const audienceValid = policyDenied ? sameAudience : publicAudience || policies.length > 0 && (sameAudience || policiesAssignable);
  const currentRootsKnown = !current?.activeBundleHash || Array.isArray(current?.bundle?.roots) || history.some((bundle) => bundle.hash === current.activeBundleHash && Array.isArray(bundle.roots));
  const others = useMemo(()=>otherAssignments(channels,channelKey.namespace,selectedChannel(selected)?.key.name),[channels,channelKey.namespace,selected]);
  const collision = useMemo(()=>source?null:priorityConflict(roots,others,heads,policies,publicAudience),[source,roots,others,heads,policies,publicAudience]);
  const original = current?.bundle?.roots || history.find(bundle=>bundle.hash===current?.activeBundleHash)?.roots || [];
  const emptying = !source && current?.releaseStatus==='active' && current.activated===true &&
    !current.public && !publicAudience && original.length>0 && !roots.length &&
    current.policies?.length>0 && policies.length===current.policies.length &&
    policies.every((p,i)=>policyID(p)===policyID(current.policies[i])) &&
    (current.description || '')===description;
  const contentReady = source ? source.ready : currentRootsKnown && (roots.length>0 || emptying);
  const priorReleases = history.filter((bundle) => !bundle.inactive && bundle.hash !== current?.activeBundleHash);
  const selectedTarget = selectedChannel(promotionTarget);
  const promotionChannels = current && current.releaseStatus!=='inactive' ? channels.filter((channel) => channelID(channel.key) !== selected && channel.key.namespace === current.key.namespace) : [];

  return <section className="forge-release-manager" aria-label="Releases">
    <div className="forge-release-controls"><h2>Releases</h2>
      <ReleasePolicies key={selected} api={api} rows={audiences} heads={heads} name={name} selected={policies}
        disabled={disabled||loading||pending||!inventoryReady||!canPublishHere||policyDenied}
        onSelect={policy=>{setAvailablePolicies(previous=>[...previous,policy]);setPolicies([policy]);setPublicAudience(false);setNotice('Policy saved. Publish to apply it to this release.')}}/>
    </div>
    {!current&&<p>Choose a release or create one to start adding resources.</p>}
    {loading && <div role="status"><Spinner size={16} /> Loading releases…</div>}
    {error && <Callout intent="danger" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error} <Button disabled={pending} onClick={load} variant="ghost">Reload</Button></Callout>}
    {pending && <div role="status"><Spinner size={16} /> {pendingAction==='move'?'Moving revision…':pendingAction === 'publish' ? 'Publishing release…' : pendingAction === 'promote' ? 'Promoting release…' : 'Rolling back release…'}</div>}
    {notice && <Callout intent="success" role="status" icon={<StudioIcon name={"lucide:circle-check"} className="bp6-icon"/>}>{notice}</Callout>}
    {progress && <Callout intent="primary" role="status" icon={<StudioIcon name={"lucide:info"} className="bp6-icon"/>}>{progress} <Button disabled={pending} onClick={load} variant="ghost">Refresh releases</Button></Callout>}
    {current?.releaseStatus === 'pending' && <Callout intent="primary" role="status" icon={<StudioIcon name={"lucide:info"} className="bp6-icon"/>}>This channel has a release in progress. Refresh releases to check activation.</Callout>}
    <div className="forge-release-controls forge-release-channel">
    <FormGroup label="Release channel" labelFor="release-channel">
      <SelectControl id="release-channel" value={selected} disabled={disabled || pending || loading || !inventoryReady} onChange={(event) => choose(event.target.value)}>
        <option value="">New release</option>
        {channels.map((channel) => <option key={channelID(channel.key)} value={channelID(channel.key)}>{channelLabel(channel)} · revision {channel.revision}</option>)}
      </SelectControl>
    </FormGroup>
    {current&&<Button variant="secondary" aria-expanded={settings} onClick={()=>setSettings(!settings)}>{settings?'Hide settings':'Edit settings'}</Button>}
    </div>
    {!canPublishHere && <Callout intent="primary" icon={<StudioIcon name={"lucide:info"} className="bp6-icon"/>}>
      Select the {current.key.namespace} namespace to publish changes to this channel.
      {onEditInNamespace && <Button onClick={async () => {
        try {await onEditInNamespace(current.key);}
        catch (cause) {if (alive.current) setError(cause?.message || 'Could not open the source namespace.');}
      }} disabled={disabled || pending || loading} variant="secondary">Edit assets in {current.key.namespace}</Button>}
    </Callout>}
    {current?.releaseStatus==='inactive'&&<Callout>Inactive · This release has no resources. Its audience and priority are saved. Add a resource and publish to reactivate it.</Callout>}
    {current&&!settings&&<div className="forge-release-summary">
      <strong>{publicAudience?'Public access':'Release access'}</strong>
      {!publicAudience&&policies.map(ref=>{
       const head=currentPolicy(heads,ref);
       return <div key={policyID(ref)}>{head?.policies?<PolicyRules policy={head}/>:policyLabel(head||ref)+' · Policy details unavailable'}</div>
      })}
      {!publicAudience&&!policies.length&&<span>Choose an audience in settings.</span>}
    </div>}
    <div hidden={Boolean(current)&&!settings}>
    <FormGroup label="Name" labelFor="release-name">
      <TextInput id="release-name" value={name} disabled={disabled || pending || loading || Boolean(current)} onChange={(nextValue) => {setName(nextValue);setNotice('');}} />
    </FormGroup>
    <FormGroup label="Description" labelFor="release-description">
      <TextArea id="release-description" fill value={description} disabled={disabled || pending || loading || !canPublishHere} onChange={(event) => {setDescription(event.target.value);setNotice('');}} className="forge-textarea" data-forge-part="input" data-forge-type="body" />
    </FormGroup>
    <fieldset disabled={disabled || pending || loading || !inventoryReady || !canPublishHere || policyDenied}><legend>Who can use this?</legend>
      <FormGroup label="Audience" labelFor="release-audience">
        <SelectControl id="release-audience" value={publicAudience ? 'public' : 'policies'} onChange={(event) => {setPublicAudience(event.target.value === 'public');setNotice('');}}>
          <option value="policies">Selected policy members</option><option value="public">Public</option>
        </SelectControl>
      </FormGroup>
      {publicAudience ? <p>Anyone can read the published contents. Editing and publishing still require permission.</p> : policyChoices.length ? policyChoices.map((policy) => <Checkbox key={policyID(policy)} className="forge-release-manager-choice" checked={policies.some((item) => policyID(item) === policyID(policy))} disabled={!availablePolicies.some((candidate) => policyID(candidate) === policyID(policy)) && !policies.some((item) => policyID(item) === policyID(policy))} onChange={() => toggle(policies, setPolicies, policy, policyID)}>
        <span>{policyLabel(policy)}<PolicyRules policy={currentPolicy(heads,policy)}/>{!policyDenied && !availablePolicies.some((candidate) => policyID(candidate) === policyID(policy)) ? ' · Unavailable for new releases' : ''}</span>
      </Checkbox>) : !error && !policyDenied && <p>No policies are available for this release. Create an account policy in Security, then reload.</p>}
    </fieldset>
    </div>
    {policyDenied && <Callout>{current ? 'The current audience is retained when you publish asset changes.' : 'Policy access is required to create a release.'}</Callout>}
    {!policyDenied && !publicAudience && !sameAudience && !policiesAssignable && <Callout intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>Remove unavailable policies before publishing. The server will verify every chosen policy again.</Callout>}
    {publicationSource && <FormGroup label="Release contents" labelFor="release-contents">
      <SelectControl id="release-contents" value={usePublicationSource ? 'source' : 'artifacts'} disabled={disabled || pending || loading || !inventoryReady || !canPublishHere} onChange={(event) => {setUsePublicationSource(event.target.value === 'source');setError('');setNotice('');}}>
        <option value="artifacts">Stamped artifacts</option>
        <option value="source">{publicationSource.label}</option>
      </SelectControl>
    </FormGroup>}
    {source ? source.render({ disabled: disabled || pending || loading || !inventoryReady || !canPublishHere }) : <ReleaseContents key={JSON.stringify([selected,expectedRevision])} candidates={candidates} roots={roots} original={original} others={others}
      onMove={current?.activated&&promotionChannels.length&&description===(current.description||'')&&matchesSavedAudience&&audienceValid&&!publicAudience?setMoving:undefined}
      disabled={disabled || pending || loading || !inventoryReady || !canPublishHere || !currentRootsKnown}
      onChange={next=>{setRoots(next);setNotice('')}}/>}
    {collision&&<Callout intent="warning" role="alert">Priority {collision.rank} also selects a different revision of {collision.resource} in {collision.channel}. Assign distinct priorities before publishing so a caller with both roles gets one version.</Callout>}
    {moving&&<ReleaseMove source={current} others={others} targets={promotionChannels} heads={heads} root={moving} busy={pending} onConfirm={move} onClose={()=>setMoving(null)}/>}
    {!source && renderValidation?.({ roots, disabled: disabled || pending || loading || !inventoryReady || !currentRootsKnown })}
    {!source && !currentRootsKnown && <Callout intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>This server has not supplied the active release’s included artifacts. Refresh its history before changing the bundle.</Callout>}
    {emptying && <Callout intent="warning">Removing all resources will make this release inactive. Its audience and priority will stay configured.</Callout>}
    {current && <p>Current release revision {current.revision}</p>}
    <details key={selected}><summary>Technical details</summary>
      {current?.activeBundleHash && <p>Active bundle hash: <code title={current.activeBundleHash}>{shortHash(current.activeBundleHash)}</code></p>}
      {!!policies.length && <ul>{policies.map((policy) => <li key={policyID(policy)}>{policyLabel(policy)} · {policy.resource?.kind}:{policy.resource?.id} · resource v{policy.resource?.version} · policy revision {policy.revision}</li>)}</ul>}
      {!source && !!roots.length && <ul>{roots.map((root) => <li key={rootID(root)}>{root.kind} · {root.uri} · revision {root.version} · hash <code title={root.hash}>{shortHash(root.hash)}</code></li>)}</ul>}
    </details>

    {current && <section aria-label="Promotion and rollback">
      <h3>Promotion and rollback</h3>
      <FormGroup label="Promote to…" labelFor="release-promotion-target">
        <SelectControl id="release-promotion-target" value={promotionTarget} disabled={disabled || pending || loading || !inventoryReady || !promotionChannels.length} onChange={(event) => setPromotionTarget(event.target.value)}>
          <option value="">Choose a channel</option>
          {promotionChannels.map((channel) => <option key={channelID(channel.key)} value={channelID(channel.key)}>{channelLabel(channel)}{channel.description ? ` · ${channel.description}` : ''}</option>)}
        </SelectControl>
      </FormGroup>
      <Button disabled={disabled || pending || loading || !inventoryReady || !promotionTarget || !current.activeBundleHash} loading={pendingAction === 'promote'} onClick={() => submit('promote')} variant="secondary">Promote to {selectedTarget ? channelLabel(selectedTarget) : 'channel'}</Button>
      <FormGroup label="Roll back to…" labelFor="release-rollback-target">
        <SelectControl id="release-rollback-target" value={rollbackHash} disabled={disabled || pending || loading || !inventoryReady || !priorReleases.length} onChange={(event) => setRollbackHash(event.target.value)}>
          <option value="">Choose a prior release</option>
          {priorReleases.map((bundle) => <option key={bundle.hash} value={bundle.hash}>{historyLabel(bundle)}</option>)}
        </SelectControl>
      </FormGroup>
      <Button disabled={disabled || pending || loading || !inventoryReady || !rollbackHash} loading={pendingAction === 'rollback'} onClick={() => submit('rollback')} variant="secondary">Roll back {channelLabel(current)}</Button>
    </section>}
  <footer className="forge-release-manager-footer"><Button loading={pendingAction === 'publish'} disabled={disabled || pending || loading || !inventoryReady || !canPublishHere || !contentReady || !name.trim() || !audienceValid || Boolean(collision)} onClick={() => submit('publish')} variant="primary">{emptying?'Make inactive':'Publish'}</Button></footer></section>;
}
