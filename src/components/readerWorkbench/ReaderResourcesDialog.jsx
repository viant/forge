import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import {typographyProps} from '../Typography.jsx';
import Icon from '../Icon.jsx';
import RemovableChip from '../RemovableChip.jsx';
import '../Container.css';
import SelectControl from '../SelectControl.jsx';
import SharedDialogButton from '../Button.jsx';
import {WorkbenchDialog as Dialog, WorkbenchAlert as Alert} from './WorkbenchMutationContext.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import {ButtonGroup, Callout, Code, DialogBody, DialogFooter, Tab, Tabs, Tag, TextArea} from '@blueprintjs/core';
import { LazyEditor as Editor } from './LazyEditor.jsx';
import { skillToolNames, withSkillTools } from './skillFrontmatter.js';
import { cloneReaderDraft } from './cloneReaderDraft.js';

export function ReaderResourcesDialog({ isOpen, mode = 'all', initialAction = '', initialSkillId = '', api, report, version, structure, onClose, onChanged, onDraftCreated }) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState('');
  const namespace = `${report?.ownerPackage || 'user'}.docs`;
  const skillPrefix = `skill://${api.namespaceId || report?.namespaceId || report?.namespace || 'general'}/components/${report?.id || 'reader'}/${version?.versionNo || 1}/guide/`;
  const [file, setFile] = useState({ namespace, resourcePath: 'guide/SKILL.md', content: skillTemplate(report) });
  const [folder, setFolder] = useState({ namespace, rootPath: 'guide', uriPrefix: skillPrefix });
  const [skill, setSkill] = useState({ folderId: '', skillRoot: '.' });
  const [pendingDelete, setPendingDelete] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [partialFailure, setPartialFailure] = useState('');
  const [mcpTools, setMCPTools] = useState([]);
  const [toolToAdd, setToolToAdd] = useState('');
  const [toolsLoading, setToolsLoading] = useState(false);
  const [toolsError, setToolsError] = useState('');
  const [activeTab, setActiveTab] = useState('skills');
  const [dirty, setDirty] = useState({});
  const [pendingTransition, setPendingTransition] = useState(null);
  const requestTransition = (action, scopes = ['file', 'folder', 'skill']) => {
    if (saving) return;
    if (scopes.some((scope) => dirty[scope])) setPendingTransition({action, scopes});
    else action();
  };
  const editFile = (next) => { setFile(next); setDirty((current)=>({...current,file:true})); };
  const editFolder = (next) => { setFolder(next); setDirty((current)=>({...current,folder:true})); };
  const requestClose = () => requestTransition(onClose);
  const discardChanges = () => {
    const transition = pendingTransition;
    setPendingTransition(null);
    setDirty((current)=>Object.fromEntries(Object.entries(current).filter(([scope])=>!transition.scopes.includes(scope))));
    transition.action?.();
  };
  const openFile = (item) => requestTransition(() => {
    setFile({resourceId:item.resourceId,namespace:item.namespace,resourcePath:item.resourcePath,mediaType:item.mediaType||'',content:item.content||''});
  }, ['file', 'skill']);
  const openFolder = (item) => requestTransition(() => {
    setFolder({folderId:item.folderId,namespace:item.namespace,rootPath:item.rootPath,uriPrefix:item.uriPrefix,ordinal:item.ordinal||0});
  }, ['folder']);
  const editable = !version?.state || version.state === 'draft';
  const createDraft = async () => {
    if (!report?.id || !version?.versionNo || cloning) return;
    setCloning(true); setError('');
    try {
      const draft = await cloneReaderDraft(api, report.id, version.versionNo);
      onDraftCreated?.(draft);
    } catch (cause) {
      setError(cause.message);
    } finally { setCloning(false); }
  };
  const useFolderForNewSkillFile = (current, parent) => parent && !current.resourceId && current.resourcePath === 'guide/SKILL.md'
    ? { ...current, namespace: parent.namespace, resourcePath: `${parent.rootPath}/SKILL.md` }
    : current;

  const selectSkillFrom = (item, folderItems, fileItems) => {
    setSkill({skillId:item.skillId,folderId:item.folderId,skillRoot:item.skillRoot,ordinal:item.ordinal||0});
    const parent=folderItems.find((folderItem)=>folderItem.folderId===item.folderId);
    if(!parent)return;
    const relative=item.skillRoot==='.'?'':`${item.skillRoot}/`;
    const resourcePath=`${parent.rootPath}/${relative}SKILL.md`;
    const existing=fileItems.find((fileItem)=>fileItem.namespace===parent.namespace&&fileItem.resourcePath===resourcePath);
    setFile(existing?{resourceId:existing.resourceId,namespace:existing.namespace,resourcePath:existing.resourcePath,mediaType:existing.mediaType||'',content:existing.content||''}:{namespace:parent.namespace,resourcePath,content:skillTemplate(report,item.skillRoot==='.'?parent.rootPath:item.skillRoot)});
  };

  const load = async () => {
    if (!report || !version) return;
    setLoading(true); setError(''); setConflict(null); setPartialFailure('');
    try {
      const next = await api.getResources(report.id, version.versionNo);
      setSnapshot(next); setDirty({});
      const savedFolder = (next.folders ?? []).find((item)=>item.folderId===folder.folderId) || next.folders?.[0];
      setFolder(savedFolder ? {folderId:savedFolder.folderId,namespace:savedFolder.namespace,rootPath:savedFolder.rootPath,uriPrefix:savedFolder.uriPrefix,ordinal:savedFolder.ordinal||0} : {namespace,rootPath:'guide',uriPrefix:skillPrefix});
      if (mode === 'resources') {
        const source = (next.files ?? []).find((item) => /\.(dql|sql)$/i.test(item.resourcePath));
        setFile(source ? {resourceId:source.resourceId,namespace:source.namespace,resourcePath:source.resourcePath,mediaType:source.mediaType||'',content:source.content||''} : {namespace,resourcePath:'sql/view.sql',content:''});
      } else if(initialAction==='newSkill'&&next?.folders?.[0]){
        const parent=next.folders[0];let index=(next.skills?.length??0)+1;let name=`skill-${index}`;const used=new Set((next.skills??[]).map((item)=>item.skillRoot));while(used.has(name)){index++;name=`skill-${index}`;}
        setSkill({folderId:parent.folderId,skillRoot:name,ordinal:next.skills?.length??0});setFile({namespace:parent.namespace,resourcePath:`${parent.rootPath}/${name}/SKILL.md`,content:skillTemplate(report,name)});
      } else if (initialSkillId || next?.skills?.[0]) {
        const chosen = initialSkillId ? next.skills?.find(item => item.skillId === initialSkillId) : next.skills?.find(item => item.skillId === skill.skillId) || next.skills[0];
        if (!chosen) throw new Error('The selected skill is no longer available in this component version. Close the editor and refresh Skills.');
        selectSkillFrom(chosen, next.folders ?? [], next.files ?? []);
      }
      else if (!skill.folderId && next?.folders?.[0]?.folderId) {
        setSkill((current) => ({ ...current, folderId: next.folders[0].folderId }));
        setFile((current) => useFolderForNewSkillFile(current, next.folders[0]));
      }
    } catch (cause) { if(cause?.code==='conflict')setConflict(cause);else setError(cause.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (isOpen) { setPendingDelete(null); setPendingTransition(null); setActiveTab(mode==='resources'?'files':'skills'); load(); } }, [isOpen, mode, report?.id, version?.versionNo, initialSkillId]);
  useEffect(() => { setFile((current) => ({ ...current, namespace })); setFolder((current) => ({ ...current, namespace, uriPrefix: skillPrefix })); }, [namespace, report?.ownerPackage]);
  const loadMCPTools = () => {
    if (!api?.listMCPTools) return;
    let cancelled = false;
    setToolsLoading(true); setToolsError('');
    api.listMCPTools(api.namespaceId,api.namespaceName).then((tools) => { if (!cancelled) setMCPTools(tools); }).catch((cause) => { if (!cancelled) setToolsError(cause.message || 'Unable to load live MCP tools.'); }).finally(() => { if (!cancelled) setToolsLoading(false); });
    return () => { cancelled = true; };
  };
  useEffect(() => { if (!isOpen) return; return loadMCPTools(); }, [api, isOpen]);

  const apply = async (action, savedFields = []) => {
    setSaving(true); setError(''); setConflict(null); setPartialFailure('');
    let intermediate = null;
    try {
      const next = await action((saved) => { intermediate = saved; });
      setSnapshot(next); setDirty((current)=>Object.fromEntries(Object.entries(current).filter(([scope])=>!savedFields.includes(scope))));
      onChanged?.(next.version);
      if (savedFields.includes('file')) {
        const savedFile = next.files?.find(item => item.namespace === file.namespace && item.resourcePath === file.resourcePath);
        if (savedFile) setFile(current => ({ ...current, resourceId: savedFile.resourceId }));
      }
      if (savedFields.includes('folder')) {
        const savedFolder = next.folders?.find(item => item.namespace === folder.namespace && item.rootPath === folder.rootPath);
        if (savedFolder) setFolder(current => ({ ...current, folderId: savedFolder.folderId }));
      }
      if (savedFields.includes('skill')) {
        const savedSkill = next.skills?.find(item => item.folderId === skill.folderId && item.skillRoot === skill.skillRoot);
        if (savedSkill) setSkill(current => ({ ...current, skillId: savedSkill.skillId }));
      }
      if (!skill.folderId && next?.folders?.[0]?.folderId) {
        setSkill((current) => ({ ...current, folderId: next.folders[0].folderId }));
        setFile((current) => useFolderForNewSkillFile(current, next.folders[0]));
      }
    } catch (cause) {
      if (intermediate) {
        setSnapshot(intermediate);
        onChanged?.(intermediate.version);
        setPendingDelete(null);
        setPartialFailure(`A resource change was saved at source revision ${intermediate.version.sourceRevision}, but the skill operation did not finish: ${cause.message}. The serving reader was not republished. Reload resources to inspect the draft before retrying.`);
      } else if (cause?.code === 'conflict') setConflict(cause);
      else setError(cause.message);
    }
    finally { setSaving(false); }
  };
  const folders = snapshot?.folders ?? [];
  const files = (snapshot?.files ?? []).filter(item => mode !== 'resources' || /\.(dql|sql)$/i.test(item.resourcePath));
  const skills = snapshot?.skills ?? [];
  const revision = snapshot?.version?.sourceRevision ?? version?.sourceRevision;
  const resetFile=()=>{setFile({namespace,resourcePath:mode==='resources'?'sql/view.sql':'docs/note.md',content:''});setActiveTab('files');};
  const resetFolder=()=>{setFolder({namespace,rootPath:'guide',uriPrefix:skillPrefix});setActiveTab('folders');};
  const resetSkill=()=>{setSkill({folderId:folders[0]?.folderId||'',skillRoot:'.'});setActiveTab('skills');};
  const skillFileFor=(item)=>{
    const parent=folders.find((folderItem)=>folderItem.folderId===item.folderId);
    if(!parent)return null;
    const relative=[parent.rootPath,item.skillRoot,'.'].filter((part,index)=>index===0||part!=='.').join('/').replace(/\/\.+\//g,'/');
    const resourcePath=`${relative.replace(/\/$/,'')}/SKILL.md`;
    return files.find((fileItem)=>fileItem.namespace===parent.namespace&&fileItem.resourcePath===resourcePath)||{namespace:parent.namespace,resourcePath,content:skillTemplate(report,item.skillRoot==='.'?parent.rootPath:item.skillRoot)};
  };
  const newSkill=()=>requestTransition(()=>{
    const parent=folders[0];
    if(!parent){setActiveTab('folders');return;}
    let index=skills.length+1;
    let name=`skill-${index}`;
    const used=new Set(skills.map((item)=>item.skillRoot));
    while(used.has(name)){index++;name=`skill-${index}`;}
    setSkill({folderId:parent.folderId,skillRoot:name,ordinal:skills.length});
    setFile({namespace:parent.namespace,resourcePath:`${parent.rootPath}/${name}/SKILL.md`,content:skillTemplate(report,name)});
    setActiveTab('skills');
  }, ['file', 'skill']);
  const remove=async()=>{
    if(!pendingDelete)return;
    const target=pendingDelete;
    await apply(async(markChanged)=>{
      let next;
      if(target.kind==='file')next=await api.deleteResourceFile(report.id,version.versionNo,target.item.resourceId,revision);
      else if(target.kind==='folder')next=await api.deleteResourceFolder(report.id,version.versionNo,target.item.folderId,revision);
      else {
        const associated=skillFileFor(target.item);
        next=await api.deleteSkillRoot(report.id,version.versionNo,target.item.skillId,revision);
        markChanged(next);
        if(associated?.resourceId)next=await api.deleteResourceFile(report.id,version.versionNo,associated.resourceId,next.version.sourceRevision);
      }
      setPendingDelete(null);
      if(target.kind==='file'&&file.resourceId===target.item.resourceId)resetFile();
      if(target.kind==='folder'&&folder.folderId===target.item.folderId)resetFolder();
      if(target.kind==='skill'&&skill.skillId===target.item.skillId)resetSkill();
      return next;
    });
  };
  const openSkill=(item)=>requestTransition(()=>{
    setActiveTab('skills');
    selectSkillFrom(item,folders,files);
  }, ['file', 'skill']);
  const skillMarkup=/(^|\/)SKILL\.md$/i.test(file.resourcePath);
  const skillTools = skillMarkup ? skillToolNames(file.content) : [];
  const duplicateTools = skillTools.filter((name, index) => skillTools.indexOf(name) !== index);
  // This version can declare its own tool and skill in one atomic publication.
  // These names are authoring references, never runtime access grants.
  const draftTools = (structure?.component?.routes ?? []).flatMap((route)=>route.mcp ?? []).filter((item)=>item.name && (!item.kind || item.kind==='tool'));
  const availableTools = [...mcpTools,...draftTools.filter((item)=>!mcpTools.some((live)=>live.name===item.name)).map((item)=>({...item,draft:true}))];
  const unknownTools = !toolsLoading && !toolsError ? skillTools.filter((name) => !availableTools.some((item) => item.name === name)) : [];
  const skillToolError = duplicateTools.length ? `Tool list has duplicates: ${[...new Set(duplicateTools)].join(', ')}.` : unknownTools.length ? `Tool is neither published nor declared by this component: ${unknownTools.join(', ')}.` : '';
  const canSaveFile = editable && !saving && (!skillMarkup || (!toolsLoading && !skillToolError));
  const addSkillTool = () => {
    if (!toolToAdd || skillTools.includes(toolToAdd)) return;
    editFile({ ...file, content: withSkillTools(file.content, [...skillTools, toolToAdd]) });
    setToolToAdd('');
  };
  const removeSkillTool = (name) => editFile({ ...file, content: withSkillTools(file.content, skillTools.filter((item) => item !== name)) });
  const updateSkillLocation=(folderId,skillRoot)=>{
    const parent=folders.find((item)=>item.folderId===folderId);
    const root=skillRoot||'.';
    setSkill({...skill,folderId,skillRoot:root}); setDirty((current)=>({...current,file:true,skill:true}));
    if(parent){const relative=root==='.'?'':`${root}/`;setFile({...file,namespace:parent.namespace,resourcePath:`${parent.rootPath}/${relative}SKILL.md`});}
  };
  const saveSkill=()=>apply(async(markChanged)=>{
    const withFile=await api.upsertResourceFile({reportId:report.id,versionNo:version.versionNo,expectedSourceRevision:revision,...file});
    markChanged(withFile);
    return api.upsertSkillRoot({reportId:report.id,versionNo:version.versionNo,expectedSourceRevision:withFile.version.sourceRevision,...skill});
  }, ['file', 'skill']);

  return <Dialog portalClassName="forge-reader-workbench-dialog" className="studio-connector-dialog studio-resources-dialog" isOpen={isOpen} onClose={requestClose} title={mode==='resources'?'Source resources':mode==='skills'?'Skills':'Resources & skills'} icon="folder-open" canOutsideClickClose={!saving&&!pendingTransition} canEscapeKeyClose={!saving&&!pendingTransition}>
    <DialogBody className="studio-connector-dialog-body">
      <div className="studio-validation-revision"><span>Revision {revision ?? '—'}</span><Tag minimal>{mode==='resources'?`${files.length} source files`:`${files.length} files · ${folders.length} folders · ${skills.length} skills`}</Tag></div>
      {error && <Callout {...typographyProps('body')} data-forge-status="danger" icon={<Icon className="bp6-icon" name="lucide:circle-alert"/>} role="alert">{error}</Callout>}
      {!editable && <Callout {...typographyProps('body')} data-forge-status="info" icon={<Icon className="bp6-icon" name="lucide:info"/>}>Published v{version.versionNo} is read-only. The draft preserves resources and access rules. <SharedDialogButton variant="primary"    loading={cloning} onClick={createDraft}>Create editable draft</SharedDialogButton></Callout>}
      {partialFailure && <Callout {...typographyProps('body')} data-forge-status="warning" icon={<Icon className="bp6-icon" name="lucide:info"/>} title="Skill change partly saved" role="alert">{partialFailure}<SharedDialogButton variant="ghost" size="compact" icon="lucide:refresh-cw" onClick={()=>requestTransition(load)}>Reload resources</SharedDialogButton></Callout>}
      {conflict&&<Callout {...typographyProps('body')} data-forge-status="warning" icon={<Icon className="bp6-icon" name="lucide:info"/>} title="Resources changed elsewhere" role="alert">No resource change was applied. Reload the exact version before reviewing and retrying your edit.<SharedDialogButton variant="ghost" size="compact" icon="lucide:refresh-cw" onClick={()=>requestTransition(load)}>Reload resources</SharedDialogButton></Callout>}
      {loading && <div className="studio-muted">Loading versioned resources…</div>}
      {!loading && <>
        <Tabs id="resource-tabs" selectedTabId={activeTab} onChange={setActiveTab} animate={false} renderActiveTabPanelOnly className="studio-resource-tabs forge-form-panel-tabs forge-form-panel-tabs--contained forge-form-panel-tabs--content">
          {mode!=='resources'&&<Tab id="skills" title={`Skills (${skills.length})`} panelClassName="forge-form-panel-tabs__panel" panel={<section className="studio-resource-section">
          <div className="studio-resource-section-heading"><h3>Skills</h3><SharedDialogButton variant="secondary"   disabled={!editable} onClick={newSkill}>New skill</SharedDialogButton></div>
          {folders.length===0?<Callout {...typographyProps('body')} data-forge-status="info" icon={<Icon className="bp6-icon" name="lucide:info"/>}>Create a published folder before adding a skill.<SharedDialogButton variant="ghost"   onClick={()=>setActiveTab('folders')}>Open folders</SharedDialogButton></Callout>:<>
          {skills.length > 0 && <div className="studio-resource-list studio-skill-list">{skills.map((item) => <div key={item.skillId}><SharedDialogButton variant="ghost" type="button" className="studio-dialog-choice" onClick={()=>openSkill(item)}><Code>{item.skillRoot}/SKILL.md</Code><small>{skillFileFor(item)?.resourcePath||'SKILL.md'}</small></SharedDialogButton><ButtonGroup minimal><SharedDialogButton variant="secondary"  icon="edit" aria-label={`Edit skill ${item.skillRoot}`} onClick={()=>openSkill(item)}/><SharedDialogButton variant="ghost" className="studio-destructive-action"  icon="trash"  disabled={!editable} aria-label={`Delete skill ${item.skillRoot}`} onClick={()=>setPendingDelete({kind:'skill',item})}/></ButtonGroup></div>)}</div>}
          <div className="studio-skill-editor-panel">
          <div className="studio-form-grid"><FormGroup label="Published folder" labelFor="skill-folder"><SelectControl {...typographyProps('body')} data-forge-part="input" id="skill-folder" value={skill.folderId} onChange={(event)=>updateSkillLocation(event.target.value,skill.skillRoot)}  disabled={saving || !editable}><option value="">Select a folder</option>{folders.map((item) => <option key={item.folderId} value={item.folderId}>{item.rootPath}</option>)}</SelectControl></FormGroup><FormGroup label="Skill root" labelFor="skill-root"><TextInput {...typographyProps('body')} data-forge-part="input" id="skill-root" value={skill.skillRoot} onChange={(value) =>updateSkillLocation(skill.folderId,value)} disabled={saving || !editable}/></FormGroup></div>
          <FormGroup label="SKILL.md" labelFor="skill-markup-editor"><div className="studio-code-editor studio-skill-editor"><Editor id="skill-markup-editor" ariaLabel="Skill markup" value={file.content} onChange={(content)=>editFile({...file,content})} language="yaml" height="260px" readOnly={saving || !editable}/></div></FormGroup>
          <section className="studio-skill-tools" aria-labelledby="skill-tools-title"><div><h4 id="skill-tools-title">Allowed MCP tools</h4></div>{toolsError&&<Callout {...typographyProps('body')} data-forge-status="warning" icon={<Icon className="bp6-icon" name="lucide:info"/>} role="alert" title="Live MCP tools unavailable">{toolsError} Save is available; tool references are checked when this version validates.<SharedDialogButton variant="ghost" size="compact" onClick={loadMCPTools}>Try again</SharedDialogButton></Callout>}{skillToolError&&<Callout {...typographyProps('body')} data-forge-status="danger" icon={<Icon className="bp6-icon" name="lucide:circle-alert"/>} role="alert">{skillToolError}</Callout>}<div className="studio-skill-tool-picker"><SelectControl {...typographyProps('body')} data-forge-part="input" aria-label="Add MCP tool to skill" value={toolToAdd} onChange={(event)=>setToolToAdd(event.target.value)} disabled={!editable||saving||toolsLoading||Boolean(toolsError && !availableTools.length)}><option value="">{toolsLoading?'Loading MCP tools…':'Choose an MCP tool'}</option>{availableTools.filter((item)=>!skillTools.includes(item.name)).map((item)=><option key={item.name} value={item.name}>{item.name}{item.draft?' · This version':''}</option>)}</SelectControl><SharedDialogButton variant="secondary"  onClick={addSkillTool} disabled={!editable||!toolToAdd||saving||toolsLoading||Boolean(toolsError && !availableTools.length)}>Add</SharedDialogButton></div><div className="studio-skill-tool-list">{skillTools.length?skillTools.map((name)=>editable?<RemovableChip key={name} label={name} onRemove={()=>removeSkillTool(name)}/>:<Tag key={name}>{name}</Tag>):<span className="studio-muted">No tools assigned</span>}</div></section>
          </div></>}
        </section>}/>}
          {mode!=='skills'&&<Tab id="files" title={`Files (${files.length})`} panelClassName="forge-form-panel-tabs__panel" panel={<section className="studio-resource-section">
          <div className="studio-resource-section-heading"><h3>Files</h3>{file.resourceId&&<SharedDialogButton variant="secondary"   disabled={!editable} onClick={()=>requestTransition(resetFile, ['file','skill'])}>New file</SharedDialogButton>}</div>
          <FormGroup label="Namespace" labelFor="resource-namespace" helperText={`Must begin with ${report?.ownerPackage || 'user'}. and is reserved to this reader.`}><TextInput {...typographyProps('body')} data-forge-part="input" id="resource-namespace" value={file.namespace} onChange={(value) => editFile({ ...file, namespace: value })} disabled={saving || !editable}/></FormGroup>
          <FormGroup label="Resource path" labelFor="resource-path"><TextInput {...typographyProps('body')} data-forge-part="input" id="resource-path" value={file.resourcePath} onChange={(value) => editFile({ ...file, resourcePath: value })} disabled={saving || !editable}/></FormGroup>
          <FormGroup label={skillMarkup?'Skill markup':'Text content'} labelFor={skillMarkup?'skill-markup-editor':'resource-content'}><div className={skillMarkup?'studio-code-editor studio-skill-editor':''}>{skillMarkup?<Editor id="skill-markup-editor" ariaLabel="Skill markup" value={file.content} onChange={(content)=>editFile({...file,content})} language="yaml" height="260px" readOnly={saving || !editable}/>:<TextArea {...typographyProps('code')} data-forge-part="input" id="resource-content" value={file.content} onChange={(event) => editFile({ ...file, content: event.target.value })} fill rows={7} className="forge-textarea forge-textarea--resizable" disabled={saving || !editable}/>}</div></FormGroup>
          {files.length > 0 && <div className="studio-resource-list">{files.map((item) => <div key={item.resourceId}><SharedDialogButton variant="ghost" type="button" className="studio-dialog-choice" onClick={()=>openFile(item)}><Code>{item.namespace}:{item.resourcePath}</Code><small>{item.contentSize} B</small></SharedDialogButton><ButtonGroup minimal><Tag minimal>{item.contentSha256?.slice(0,8)||'stored'}</Tag><SharedDialogButton variant="secondary"  icon="edit" aria-label={`Edit ${item.resourcePath}`} onClick={()=>openFile(item)}/><SharedDialogButton variant="ghost" className="studio-destructive-action"  icon="trash"  aria-label={`Delete ${item.resourcePath}`} onClick={()=>setPendingDelete({kind:'file',item})}/></ButtonGroup></div>)}</div>}
        </section>}/>}
          {mode!=='resources'&&<Tab id="folders" title={`Published folders (${folders.length})`} panelClassName="forge-form-panel-tabs__panel" panel={<section className="studio-resource-section">
          <div className="studio-resource-section-heading"><h3>Published folders</h3>{folder.folderId&&<SharedDialogButton variant="secondary"   disabled={!editable} onClick={()=>requestTransition(resetFolder, ['folder'])}>New folder</SharedDialogButton>}</div>
          <FormGroup label="Folder root" labelFor="resource-root"><TextInput {...typographyProps('body')} data-forge-part="input" id="resource-root" value={folder.rootPath} onChange={(value) => editFolder({ ...folder, rootPath: value })} disabled={saving || !editable}/></FormGroup>
          <FormGroup label="URI prefix" labelFor="resource-uri"><TextInput {...typographyProps('body')} data-forge-part="input" id="resource-uri" value={folder.uriPrefix} onChange={(value) => editFolder({ ...folder, uriPrefix: value })} disabled={saving || !editable}/></FormGroup>
          {folders.length > 0 && <div className="studio-resource-list">{folders.map((item) => <div key={item.folderId}><SharedDialogButton variant="ghost" type="button" className="studio-dialog-choice" onClick={()=>openFolder(item)}><Code>{item.namespace}:{item.rootPath}</Code><small>{item.uriPrefix}</small></SharedDialogButton><ButtonGroup minimal><SharedDialogButton variant="secondary"  icon="edit" aria-label={`Edit folder ${item.rootPath}`} onClick={()=>openFolder(item)}/><SharedDialogButton variant="ghost" className="studio-destructive-action"  icon="trash"  disabled={!editable} aria-label={`Delete folder ${item.rootPath}`} onClick={()=>setPendingDelete({kind:'folder',item})}/></ButtonGroup></div>)}</div>}
        </section>}/>}
        </Tabs>

      </>}
    </DialogBody>
    <DialogFooter actions={<>
      <SharedDialogButton variant="ghost" onClick={requestClose} disabled={saving}>Close</SharedDialogButton>
      {!loading && activeTab === 'files' && (
        <SharedDialogButton variant="primary" loading={saving} disabled={!canSaveFile}
          onClick={() => apply(() => api.upsertResourceFile({
            reportId: report.id, versionNo: version.versionNo, expectedSourceRevision: revision, ...file,
          }), ['file'])}>
          {file.resourceId ? 'Update file' : 'Save file'}
        </SharedDialogButton>
      )}
      {!loading && activeTab === 'folders' && (
        <SharedDialogButton variant="primary" loading={saving} disabled={!editable}
          onClick={() => apply(() => api.upsertResourceFolder({
            reportId: report.id, versionNo: version.versionNo, expectedSourceRevision: revision, ...folder,
          }), ['folder'])}>
          {folder.folderId ? 'Update folder' : 'Save folder'}
        </SharedDialogButton>
      )}
      {!loading && activeTab === 'skills' && folders.length > 0 && (
        <SharedDialogButton variant="primary" loading={saving}
          disabled={!editable || !skill.folderId || !canSaveFile} onClick={saveSkill}>
          {skill.skillId ? 'Save skill' : 'Create skill'}
        </SharedDialogButton>
      )}
    </>} />
    <Alert portalClassName="forge-reader-workbench-dialog" isOpen={Boolean(pendingTransition)} intent="warning" confirmButtonText="Discard changes" cancelButtonText="Keep editing" onCancel={()=>setPendingTransition(null)} onConfirm={discardChanges} canEscapeKeyCancel canOutsideClickCancel><p>Discard unsaved resource changes?</p></Alert>
    <Alert portalClassName="forge-reader-workbench-dialog" isOpen={Boolean(pendingDelete)} intent="danger" icon="trash" confirmButtonText={`Delete ${pendingDelete?.kind||'resource'}`} cancelButtonText="Cancel" loading={saving} onCancel={()=>setPendingDelete(null)} onConfirm={remove} canEscapeKeyCancel canOutsideClickCancel><p>Delete <strong>{resourceDeleteLabel(pendingDelete)}</strong> from this exact reader version?</p><p className="studio-muted">Deleting a folder is blocked while a declared skill still depends on it. Every successful change invalidates validation for this source revision.</p></Alert>
  </Dialog>;
}

function resourceDeleteLabel(target){if(!target)return'';if(target.kind==='file')return `${target.item.namespace}:${target.item.resourcePath}`;if(target.kind==='folder')return `${target.item.namespace}:${target.item.rootPath}`;return `${target.item.skillRoot}/SKILL.md`;}

function skillTemplate(report, requestedName = '') {
  const name = (requestedName || `${report?.ownerPackage || 'user'}-guide`).toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'');
  return `---\nname: ${name}\ndescription: Describe how to use this reader.\nallowed-tools: ""\n---\n\nUse the declared MCP tools and resources.`;
}
