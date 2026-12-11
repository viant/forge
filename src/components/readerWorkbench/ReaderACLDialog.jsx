import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import {typographyProps} from '../Typography.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import Icon from '../Icon.jsx';
import SwitchControl from '../SwitchControl.jsx';
import SharedDialogButton from '../Button.jsx';
import {WorkbenchDialog as Dialog, WorkbenchAlert as Alert} from './WorkbenchMutationContext.jsx';
import React, { useEffect, useState } from 'react';
import {ButtonGroup, Callout, DialogBody, DialogFooter, Tag} from '@blueprintjs/core';

const blank = () => ({ subjectType: 'user', subjectId: '', canView: true, canRun: false, canEdit: false, canPublish: false, canUseDql: false, etag: 0 });
const presets={viewer:{canView:true,canRun:false,canEdit:false,canPublish:false,canUseDql:false},operator:{canView:true,canRun:true,canEdit:false,canPublish:false,canUseDql:false},author:{canView:true,canRun:true,canEdit:true,canPublish:false,canUseDql:false},advanced:{canView:true,canRun:true,canEdit:true,canPublish:false,canUseDql:true},publisher:{canView:true,canRun:true,canEdit:false,canPublish:true,canUseDql:false}};

export function ReaderACLDialog({ isOpen, api, report, onClose }) {
  const [entries, setEntries] = useState([]);
  const [draft, setDraft] = useState(blank);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [revoke, setRevoke] = useState(null);
  const [query,setQuery]=useState('');
  const [conflict,setConflict]=useState(false);
  const load = async () => {
    if (!report?.id) return;
    setLoading(true); setError(''); setConflict(false);
    try { setEntries(await api.listACL(report.id)); }
    catch (cause) { setError(cause.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (isOpen) { setDraft(blank()); setRevoke(null); setQuery(''); load(); } }, [isOpen, report?.id]);
  const save = async () => {
    if (!draft.subjectId.trim()) { setError('Subject ID is required.'); return; }
    setSaving(true); setError(''); setConflict(false);
    try {
      await api.upsertACL({ reportId: report.id, ...draft, subjectId: draft.subjectId.trim() });
      setDraft(blank()); await load();
    } catch (cause) { setConflict(cause?.code==='conflict');setError(cause.message); }
    finally { setSaving(false); }
  };
  const remove = async () => {
    if (!revoke) return;
    setSaving(true); setError(''); setConflict(false);
    try { await api.deleteACL(report.id, revoke.subjectType, revoke.subjectId, revoke.etag); setRevoke(null); await load(); }
    catch (cause) { setConflict(cause?.code==='conflict');setError(cause.message); }
    finally { setSaving(false); }
  };
  const choose = (entry) => setDraft({ subjectType: entry.subjectType, subjectId: entry.subjectId, canView: entry.canView, canRun: entry.canRun, canEdit: entry.canEdit, canPublish: entry.canPublish, canUseDql: entry.canUseDql, etag:entry.etag||0 });
  const setCapability=(name,value)=>setDraft((current)=>normalizeCapabilities({...current,[name]:value},name));
  const filtered=entries.filter((entry)=>`${entry.subjectId} ${capabilityNames(entry).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()));

  return <Dialog portalClassName="forge-reader-workbench-dialog" className="studio-connector-dialog studio-acl-dialog" isOpen={isOpen} onClose={onClose} title="Reader permissions" icon="lock" canOutsideClickClose={!saving}>
    <DialogBody className="studio-connector-dialog-body">
      <p className="studio-dialog-lead">Give a verified JWT subject access to this component. These permissions cover component authoring and reader use. Owners keep their access and cannot be changed here.</p>
      {error&&!conflict && <Callout intent="danger" role="alert" icon={<Icon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error}</Callout>}
      {conflict&&<Callout intent="warning" title="Permission policy changed elsewhere" role="alert" icon={<Icon name={"lucide:triangle-alert"} className="bp6-icon"/>}>No access change was applied. Reload the current grants before reviewing and retrying.<SharedDialogButton variant="ghost" size="compact" icon="lucide:refresh-cw" onClick={load}>Reload permissions</SharedDialogButton></Callout>}
      <section className="studio-acl-list"><div className="studio-panel-heading"><div><h3>Current access</h3><p className="studio-muted">Delegated JWT subjects only; owner authority is implicit.</p></div>{entries.length>0&&<SharedDialogButton variant="secondary"  icon="add" onClick={()=>setDraft(blank())}>New grant</SharedDialogButton>}</div>{entries.length>6&&<TextInput {...typographyProps('body')} data-forge-part="input" type="search" leftIcon={<Icon name="lucide:search" className="bp6-icon"/>} aria-label="Search permission grants" placeholder="Find subject or capability" value={query} onChange={(value) =>setQuery(value)}/>} {loading && <span className="studio-muted">Loading permissions…</span>}{!loading && entries.length === 0 && <Callout intent="primary" icon={<Icon name={"lucide:info"} className="bp6-icon"/>}>No delegated access. The component owner retains full control.</Callout>}{!loading&&entries.length>0&&filtered.length===0&&<div className="studio-empty-compact">No grants match this search.</div>}<div className="studio-acl-entry-list">{filtered.map((entry) => <div key={`${entry.subjectType}:${entry.subjectId}`} className={`studio-acl-entry ${draft.subjectId===entry.subjectId?'selected':''}`}><SharedDialogButton variant="ghost" type="button" className="studio-dialog-choice" onClick={() => choose(entry)}><strong>{entry.subjectId}</strong><small>JWT subject · revision {entry.etag||'—'}</small></SharedDialogButton><div className="studio-acl-tags"><PermissionTags entry={entry}/><SharedDialogButton variant="ghost" className="studio-destructive-action" size="compact" hideLabel icon="lucide:trash-2" aria-label={`Revoke ${entry.subjectId}`} onClick={() => setRevoke(entry)}/></div></div>)}</div></section>
      <section className="studio-acl-form"><div className="studio-panel-heading"><div><h3>{draft.etag?`Edit ${draft.subjectId}`:'Grant access'}</h3><p className="studio-muted">Start with a least-privilege role, then adjust only what this person needs.</p></div></div><div className="studio-acl-presets" aria-label="Permission presets"><ButtonGroup minimal>{Object.entries({viewer:'Viewer',operator:'Operator',author:'SQL author',advanced:'Advanced author',publisher:'Publisher'}).map(([key,label])=><SharedDialogButton variant="ghost" type="button"  key={key} onClick={()=>setDraft((current)=>({...current,...presets[key]}))}>{label}</SharedDialogButton>)}</ButtonGroup></div><FormGroup label="JWT subject" labelFor="acl-subject-id" helperText="Exact sub claim from the user’s verified token; immutable after the grant is created." required><TextInput {...typographyProps('body')} data-forge-part="input" id="acl-subject-id" value={draft.subjectId} onChange={(value) => setDraft({ ...draft, subjectId: value })} disabled={saving||draft.etag>0} placeholder="user-subject"/></FormGroup><div className="studio-acl-capability-groups"><fieldset><legend>Data access</legend><label className="studio-switch-field"><SwitchControl value={draft.canView} aria-label="View component and catalog" onChange={(value)=>setCapability('canView',value)}/><span>View component and catalog</span></label><label className="studio-switch-field"><SwitchControl value={draft.canRun} aria-label="Run reader and previews" onChange={(value)=>setCapability('canRun',value)}/><span>Run reader and previews</span></label></fieldset><fieldset><legend>Authoring</legend><label className="studio-switch-field"><SwitchControl value={draft.canEdit} aria-label="Edit SQL and structured settings" onChange={(value)=>setCapability('canEdit',value)}/><span>Edit SQL and structured settings</span></label><label className="studio-switch-field"><SwitchControl value={draft.canUseDql} aria-label="Use advanced structural DQL" onChange={(value)=>setCapability('canUseDql',value)}/><span>Use advanced structural DQL</span></label></fieldset><fieldset><legend>Release</legend><label className="studio-switch-field"><SwitchControl value={draft.canPublish} aria-label="Validate and publish runtime" onChange={(value)=>setCapability('canPublish',value)}/><span>Validate and publish runtime</span></label></fieldset></div><div className="studio-acl-effective"><span>Effective grant</span><PermissionTags entry={draft}/></div></section>
    </DialogBody>
    <DialogFooter actions={<><SharedDialogButton variant="ghost" onClick={onClose} disabled={saving}>Close</SharedDialogButton><SharedDialogButton variant="primary" loading={saving} onClick={save}>{draft.etag?'Update grant':'Create grant'}</SharedDialogButton></>}/>
    <Alert portalClassName="forge-reader-workbench-dialog" isOpen={Boolean(revoke)} intent="danger" icon="trash" confirmButtonText="Revoke access" cancelButtonText="Cancel" onCancel={() => setRevoke(null)} onConfirm={remove} canEscapeKeyCancel canOutsideClickCancel>
      Revoke all delegated capabilities for <strong>{revoke?.subjectId}</strong>?
    </Alert>
  </Dialog>;
}

function PermissionTags({ entry }) {
  return <>{entry.canView && <Tag minimal>view</Tag>}{entry.canRun && <Tag minimal>run</Tag>}{entry.canEdit && <Tag minimal>edit</Tag>}{entry.canPublish && <Tag minimal intent="warning">publish</Tag>}{entry.canUseDql && <Tag minimal>dql</Tag>}</>;
}
function capabilityNames(entry){return [['view',entry.canView],['run',entry.canRun],['edit',entry.canEdit],['publish',entry.canPublish],['dql',entry.canUseDql]].filter(([,enabled])=>enabled).map(([name])=>name);}
function normalizeCapabilities(value,changed){const next={...value};if(changed==='canView'&&!next.canView){next.canRun=false;next.canEdit=false;next.canPublish=false;next.canUseDql=false;}if(next.canRun||next.canEdit||next.canPublish||next.canUseDql)next.canView=true;if(next.canUseDql)next.canEdit=true;if(!next.canEdit)next.canUseDql=false;return next;}
