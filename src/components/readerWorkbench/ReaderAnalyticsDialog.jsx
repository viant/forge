import StudioIcon from '../Icon.jsx';
import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import {typographyProps} from '../Typography.jsx';
import SelectControl from '../SelectControl.jsx';
import SharedDialogButton from '../Button.jsx';
import {WorkbenchDialog as Dialog} from './WorkbenchMutationContext.jsx';
import React, { useEffect, useState } from 'react';
import {Callout, DialogBody, DialogFooter, Tag, TextArea} from '@blueprintjs/core';
import { LazyEditor as Editor } from './LazyEditor.jsx';
import { ResultPreview } from './NestedDataGrid.jsx';

// ReaderAnalyticsDialog exercises the saved cube-composition contract. Component
// toggles and budgets are authored cohesively in Component settings.
export function ReaderAnalyticsDialog({ isOpen, structure, onClose, onTestCompose }) {
  const report = structure?.component?.settings?.report;
  const cubeEnabled = Boolean(report?.enabled);
  const compose = report?.compose;
  const [error, setError] = useState('');
  const [frames, setFrames] = useState([]);
  const [composeSQL, setComposeSQL] = useState('SELECT * FROM $CubeSQL1');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!isOpen) return;
    setTesting(false); setResult(null); setError('');
    setFrames([emptyFrame(0)]); setComposeSQL(defaultComposeSQL(structure));
  }, [isOpen, structure]);
  const testCompose = async () => {
    let cubes;
    try { cubes=frames.map(frameRequest); } catch(cause) { setError(cause.message); return; }
    if(cubes.length===0||!composeSQL.trim()){setError('Enter at least one cube frame and composition SQL.');return;}
    setTesting(true);setError('');setResult(null);
    try{setResult(await onTestCompose({cubes,sql:composeSQL.trim()}));}catch(cause){setError(cause.message);}finally{setTesting(false);}
  };
  const maxCubes = compose?.maxCubes ?? 8;
  return <Dialog portalClassName="forge-reader-workbench-dialog" className="studio-connector-dialog studio-compose-dialog" isOpen={isOpen} onClose={onClose} title="Composition lab" icon="heatmap" canOutsideClickClose={!testing}>
      <DialogBody className="studio-connector-dialog-body">
        <p className="studio-dialog-lead">Test the saved Datly cube contract with ordered typed frames and composition SQL. First enable Cube and Cube composition in Component settings.</p>
        {error && <Callout intent="danger" role="alert" style={{ marginBottom: 14 }} icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error}</Callout>}
        {!cubeEnabled || !compose?.enabled ? <Callout intent="primary" title="Composition is not enabled" icon={<StudioIcon name={"lucide:info"} className="bp6-icon"/>}>Open Edit component, enable Cube and Cube composition, then save the validated component revision.</Callout> : <section className="studio-compose-playground"><div className="studio-panel-heading"><div><h3>Composition playground</h3><p className="studio-muted">Build ordered typed cube frames, then author SQL only over $CubeSQL1…N and declared output aliases.</p></div><Tag minimal intent={frames.length<=Number(maxCubes)?'success':'danger'}>{frames.length} / {maxCubes} frames</Tag></div><div className="studio-compose-frames">{frames.map((frame,index)=><ComposeFrame key={frame.id} frame={frame} index={index} frames={frames} disabled={testing} onChange={(next)=>setFrames((current)=>current.map((item,itemIndex)=>itemIndex===index?next:item))} onRemove={()=>setFrames((current)=>current.filter((_,itemIndex)=>itemIndex!==index))}/>)}</div><SharedDialogButton variant="secondary" type="button" icon="add" disabled={testing||frames.length>=Number(maxCubes)} onClick={()=>setFrames((current)=>[...current,emptyFrame(current.length)])}>Add cube frame</SharedDialogButton><FormGroup label="Composition SQL" labelFor="compose-sql" helperText="Only $CubeSQL1…N and validated output aliases are available."><div id="compose-sql" className="studio-code-editor"><Editor ariaLabel="Composition SQL source" value={composeSQL} onChange={setComposeSQL} language="sql" height="180px" readOnly={testing}/></div></FormGroup>{result&&<div className="studio-compose-result"><ResultPreview data={result.data}/></div>}</section>}
      </DialogBody>
      <DialogFooter actions={<><SharedDialogButton variant="ghost" onClick={onClose} disabled={testing}>Close</SharedDialogButton>{cubeEnabled && compose?.enabled ? <SharedDialogButton variant="primary" type="button" icon="play"  loading={testing} disabled={frames.length===0||frames.length>Number(maxCubes)} onClick={testCompose}>Run composition</SharedDialogButton> : null}</>} />
  </Dialog>;
}

function emptyFrame(index){return{id:`frame-${Date.now()}-${index}`,filters:'{}',inheritFrom:''};}
function frameRequest(frame){let filters={};try{filters=JSON.parse(frame.filters||'{}');}catch{throw new Error('Every frame filter must be a JSON object.');}if(!filters||Array.isArray(filters)||typeof filters!=='object')throw new Error('Every frame filter must be a JSON object.');const result={filters};if(frame.inheritFrom!=='')result.inheritFrom=Number(frame.inheritFrom);return result;}
function defaultComposeSQL(structure){const columns=structure?.component?.rootView?.columns??[];const projections=columns.map((column)=>String(column.source||column.name||'').trim()).filter(Boolean).map((name)=>`t1.${name}`);return `SELECT ${projections.length?projections.join(', '):'t1.value'}\nFROM $CubeSQL1 AS t1`;}

function ComposeFrame({frame,index,frames,disabled,onChange,onRemove}){const ordinal=index+1;return <section className="studio-compose-frame"><div className="studio-panel-heading"><div><h4>Frame {ordinal}</h4><code>{`$CubeSQL${ordinal}`}</code></div><SharedDialogButton variant="danger" type="button"   icon="trash"  aria-label={`Remove frame ${ordinal}`} disabled={disabled||frames.length===1} onClick={onRemove}/></div><p className="studio-muted">Composition SQL selects this frame’s dimensions and measures.</p><FormGroup label="Inherit filters from" labelFor={`compose-inherit-${ordinal}`}><SelectControl {...typographyProps('body')} data-forge-part="input" id={`compose-inherit-${ordinal}`} aria-label={`Frame ${ordinal} inherited filters`} value={frame.inheritFrom} onChange={(event)=>onChange({...frame,inheritFrom:event.target.value})}  disabled={disabled||index===0}><option value="">No inherited frame</option>{frames.slice(0,index).map((_,candidate)=><option key={candidate} value={candidate+1}>Frame {candidate+1}</option>)}</SelectControl></FormGroup><FormGroup label="Explicit filters" labelFor={`compose-filters-${ordinal}`} helperText="Typed cube filter object; omitted filters do not inherit unrelated request values."><TextArea {...typographyProps('code')} data-forge-part="input" id={`compose-filters-${ordinal}`} aria-label={`Frame ${ordinal} explicit filters`} value={frame.filters} onChange={(event)=>onChange({...frame,filters:event.target.value})} fill rows={2} className="forge-textarea forge-textarea--resizable" disabled={disabled}/></FormGroup></section>;}
