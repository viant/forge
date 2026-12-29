import StudioIcon from '../Icon.jsx';
import SharedRetryButton from '../Button.jsx';
import Popover from '../Popover.jsx';
import {discoverViewColumns,sqlInspection} from './readerColumnDiscovery.js';
import {WorkbenchAlert as Alert} from './WorkbenchMutationContext.jsx';
import './ReaderWorkbench.css';
import {WorkbenchMutationContext} from './WorkbenchMutationContext.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {Button, ButtonGroup, Callout, Card, Code, Divider, HTMLSelect, Icon, InputGroup, Menu, MenuItem, PopoverInteractionKind, Spinner, Tag} from '@blueprintjs/core';
import { LazyEditor as Editor } from './LazyEditor.jsx';
import { DownloadComponentButton, ImportComponentButton } from './ComponentTransfer.jsx';
import { ReaderSubviewDialog } from './ReaderSubviewDialog.jsx';
import { ReaderCreateForm } from './ReaderCreateForm.jsx';
import { ReaderRemoveViewDialog } from './ReaderRemoveViewDialog.jsx';
import { ReaderCubePreview } from './ReaderCubePreview.jsx';
import { ReaderPreviewParameters } from './ReaderPreviewParameters.jsx';
import { ReaderAnalyticsDialog } from './ReaderAnalyticsDialog.jsx';
import { ReaderCacheDialog } from './ReaderCacheDialog.jsx';
import { ResultPreview } from './NestedDataGrid.jsx';
import { ReaderRelationDialog } from './ReaderRelationDialog.jsx';
import { ReaderFieldDialog } from './ReaderFieldDialog.jsx';
import { ReaderExposureDialog } from './ReaderExposureDialog.jsx';
import { ReaderValidationDialog } from './ReaderValidationDialog.jsx';
import { ReaderPublicationDialog } from './ReaderPublicationDialog.jsx';
import { ReaderResourcesDialog } from './ReaderResourcesDialog.jsx';
import { hasRowScopeBinding, ReaderEntityScopeDialog } from './ReaderEntityScopeDialog.jsx';
import ReleaseRevision,{componentReleaseAPI} from '../primitives/ReleaseRevision.jsx';
import { ComponentAccess } from './ComponentAccess.jsx';
import { ReaderACLDialog } from './ReaderACLDialog.jsx';
import { ReaderConflictDialog } from './ReaderConflictDialog.jsx';
import { ContractWorkspace } from './ContractWorkspace.jsx';
import {useReaderLookups} from './useReaderLookups.js';
import { predicateRows } from './predicateCatalog.js';
import { cloneReaderDraft } from './cloneReaderDraft.js';
import { viewSQLResource } from './viewSQLResource.js';

// ReaderBuilder renders the canonical structure returned by the Studio SDK's
// Datly reader-builder bridge. It does not parse DQL or invent a browser graph.
function ReaderWorkbenchView({ api, report, openResources = false, resourceAction = '', onReportUpdated, onResourcesClosed, onBack, onStateChange, onReleases, subject, defaults = {} }) {
  const mutationState=React.useContext(WorkbenchMutationContext);
  const headingRef = useRef(null);
  const previewTriggerRef = useRef(null);
  const [inspection, setInspection] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const deletionPending = useRef(false);
  const confirmVersionDeletion = () => {
    setDeleteError('');
    setDeleteTarget({id:report.id,title:report.title,versionNo:version.versionNo,sourceRevision:version.sourceRevision});
  };
  const returnToComponents = async () => {
    setDeleteError('');
    try { await onBack?.(); }
    catch (cause) { setDeleteError(`Version deleted. Could not return to Components: ${cause.message}`); }
  };
  const deleteSelectedVersion = async () => {
    if (!deleteTarget || deletionPending.current) return;
    const target = deleteTarget;
    deletionPending.current = true; setDeleting(true); setDeleteError('');
    try {
      await api.deleteVersion(target.id, target.versionNo, target.sourceRevision);
    } catch (cause) {
      setDeleteError(cause.message); setDeleteTarget(null);
      deletionPending.current = false; setDeleting(false); return;
    }
    // Never reload through load(): it can select another draft or the deleted version.
    setDeleted(true); setDeleteTarget(null);
    await refreshVersions();
    try { await returnToComponents(); }
    finally { deletionPending.current = false; setDeleting(false); }
  };
  const [version, setVersion] = useState(null);
  const [versions, setVersions] = useState([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState('');
  const [versionsNextOffset, setVersionsNextOffset] = useState(null);
  const [publication, setPublication] = useState(null);
  const [switchingVersion, setSwitchingVersion] = useState(false);
  const [versionSwitchError, setVersionSwitchError] = useState('');
  const versionsGeneration = useRef(0);
  const publicationGeneration = useRef(0);
  const initialVersionsRequest = useRef(null);
  const refreshVersions = async (offset = 0, request) => {
    if (!api.listVersions) return;
    const generation = ++versionsGeneration.current;
    setVersionsLoading(true); setVersionsError('');
    try {
      const page = await (request ?? api.listVersions(report.id, {limit:100, offset}));
      if (generation !== versionsGeneration.current) return;
      const items = page?.items ?? [];
      setVersions(current => offset ? [...current.filter(item=>!items.some(next=>next.versionNo===item.versionNo)), ...items] : items);
      const limit = page?.limit || 100;
      setVersionsNextOffset(items.length >= limit ? (page?.offset ?? offset) + limit : null);
    } catch (cause) { if (generation === versionsGeneration.current) setVersionsError(cause.message); }
    finally { if (generation === versionsGeneration.current) setVersionsLoading(false); }
  };
  const refreshPublication = async () => {
    if (!api.getPublication) return;
    const generation = ++publicationGeneration.current;
    try { const value = await api.getPublication(report.id); if (generation === publicationGeneration.current) setPublication(value); }
    catch (cause) { if (generation === publicationGeneration.current) { setPublication(null); if(cause.code!=='not_found')setVersionsError(cause.message); } }
  };
  useEffect(() => {
    setVersions([]); setPublication(null); setVersionsNextOffset(null);
    const request = api.listVersions ? Promise.resolve().then(() => api.listVersions(report.id, {limit:100})) : undefined;
    initialVersionsRequest.current = request;
    // Share only this initialization request; retain no resolved page cache.
    const clearRequest = () => { if (initialVersionsRequest.current === request) initialVersionsRequest.current = null; };
    request?.then(clearRequest, clearRequest);
    refreshVersions(0, request); refreshPublication();
    return () => { clearRequest(); versionsGeneration.current++; publicationGeneration.current++; };
  }, [api, report?.id, report?.currentDraftVersion]);
  const [creatingReader, setCreatingReader] = useState(true);
  const [rootDraftDirty, setRootDraftDirty] = useState(false);
  const [rootDraftSaving, setRootDraftSaving] = useState(false);
  const [sqlFiles, setSQLFiles] = useState([]);
  const [sqlResourceError, setSQLResourceError] = useState('');
  const [sqlResourcesLoading, setSQLResourcesLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [subviewDialogOpen, setSubviewDialogOpen] = useState(false);
  const [removeViewDialogOpen, setRemoveViewDialogOpen] = useState(false);
  const [analyticsDialogOpen, setAnalyticsDialogOpen] = useState(false);
  const [cacheDialogOpen, setCacheDialogOpen] = useState(false);
  const [exposureDialogOpen, setExposureDialogOpen] = useState(false);
  const [validationDialogOpen, setValidationDialogOpen] = useState(false);
  const [publicationDialogOpen, setPublicationDialogOpen] = useState(false);
  const [resourcesDialogOpen, setResourcesDialogOpen] = useState(false);
  const [resourceMode, setResourceMode] = useState('skills');
  const [cloningDraft, setCloningDraft] = useState(false);
  useEffect(() => { if (openResources) setResourcesDialogOpen(true); }, [openResources, report?.id]);
  const [assigning,setAssigning]=useState(false);
  const [assigningBusy,setAssigningBusy]=useState(false);
  const [releaseNote,setReleaseNote]=useState('');
  const releaseNamespace=report?.namespace||api.namespaceName;
  const audienceAPI=useMemo(()=>componentReleaseAPI(api,releaseNamespace),[api,releaseNamespace]);
  const [accessOpen,setAccessOpen] = useState(false);
  const [aclDialogOpen, setACLDialogOpen] = useState(false);
  const [entityScopeOpen, setEntityScopeOpen] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [conflictReloading, setConflictReloading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewTarget, setPreviewTarget] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [cubePreviewOpen, setCubePreviewOpen] = useState(false);
  const [previewParametersOpen, setPreviewParametersOpen] = useState(false);
  const [testedView, setTestedView] = useState(null);
  const [testedRelation, setTestedRelation] = useState(null);
  const [testingView, setTestingView] = useState('');
  const [testingRelation, setTestingRelation] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [graphBrowse, setGraphBrowse] = useState({query:'',page:0});
  useEffect(() => { setGraphBrowse({query:'',page:0}); }, [report?.id, report?.versionNo]);
  const [discoveredOutputCount, setDiscoveredOutputCount] = useState(undefined);
  const [inputTab, setInputTab] = useState('parameters');
  const [editRelation, setEditRelation] = useState(null);
  const [editFields, setEditFields] = useState(null);
  const [workspaceTab,setWorkspaceTab] = useState('graph');
  const [sqlTab,setSQLTab] = useState('');
  const [outputTab,setOutputTab] = useState('parameters');
  const [toolsOpen,setToolsOpen] = useState(false);
  const [previewError,setPreviewError] = useState('');
  const [previewOrigin,setPreviewOrigin] = useState('graph');
  const [previewRefreshSchema,setPreviewRefreshSchema]=useState(false);
  const lastPreviewRequest=useRef(null);
  const previewGeneration=useRef(0);
  const previewRevisionKey = JSON.stringify([report?.id, inspection?.version?.versionNo, inspection?.version?.sourceRevision]);
  const previewRevisionRef = useRef(previewRevisionKey);
  previewRevisionRef.current=previewRevisionKey;
  const previewMetadataGeneration = useRef(0);
  const [previewProjection,setPreviewProjection]=useState({});
  const currentPreview = previewProjection.key===previewRevisionKey ? previewProjection : {status:'notRequested'};
  const cancelPendingPreviewMetadata = () => {
    previewMetadataGeneration.current++;
    setPreviewProjection(current=>current.status==='loading'?{}:current);
  };
  const previewContractKey = JSON.stringify([previewRevisionKey,currentPreview.metadata]);
  useEffect(() => { lastPreviewRequest.current=null; setPreviewParametersOpen(false); setPreviewRefreshSchema(false); }, [previewRevisionKey]);
  useEffect(() => { setPreviewProjection({}); return () => { previewMetadataGeneration.current++; }; }, [api,previewRevisionKey]);
  const inputSelection=useMemo(()=>({type:'input'}),[]);
  const outputSelection=useMemo(()=>({type:'output'}),[]);
  const [viewTabs, setViewTabs] = useState([]);
  const [showRawDQL, setShowRawDQL] = useState(false);
  const [dqlDraft, setDQLDraft] = useState(null);
  const [dqlSaving, setDQLSaving] = useState(false);
  const [dqlError, setDQLError] = useState('');
  const dqlSavePending = useRef(false);
  const [dirtyTabs,setDirtyTabs]=useState(()=>new Set());
  const [contractEditing,setContractEditing]=useState(false);
  const authoringSaveBusy = rootDraftSaving || dqlSaving;
  useEffect(()=>{onStateChange?.({dirty:rootDraftDirty||dirtyTabs.size>0||contractEditing,busy:authoringSaveBusy||deleting||assigningBusy});},[assigningBusy,rootDraftDirty,dirtyTabs,contractEditing,authoringSaveBusy,deleting,onStateChange]);
  const [pendingTabAction,setPendingTabAction]=useState(null);
  // Blueprint retains closing alert handlers during its exit transition.
  const pendingTabActionRef=useRef(null);
  pendingTabActionRef.current=pendingTabAction;

  const loadGeneration = useRef(0);
  const load = async (preferredVersionNo = version?.versionNo, switching = false, initialPageRequest) => {
    if (!report) return;
    const generation = ++loadGeneration.current;
    const current = () => generation === loadGeneration.current;
    setLoading(true); setSwitchingVersion(switching); setVersionSwitchError('');
    previewGeneration.current++; cancelPendingPreviewMetadata(); setPreviewing(false); setTestingView(''); setTestingRelation('');
    if (!switching) { setError(''); setPreview(null); setCubePreviewOpen(false); setTestedView(null); setTestedRelation(null); }
    try {
      const selectedVersionNo = Number.isInteger(preferredVersionNo) && preferredVersionNo > 0 ? preferredVersionNo : report.versionNo;
      let selected;
      if (selectedVersionNo) {
        selected = await api.inspectVersion(report.id, selectedVersionNo, { discoverColumns: false, includePreviewInput: false, includeEffectiveWarmup: false });
      } else {
        if (report.currentDraftVersion) {
          const draft = await api.inspectVersion(report.id, report.currentDraftVersion, { discoverColumns: false, includePreviewInput: false, includeEffectiveWarmup: false });
          if (!current()) return;
          if (draft.version.state === 'draft') selected = draft;
        }
        if (!selected) {
          const request = initialPageRequest ?? api.listVersions(report.id, {limit:100, offset:0});
          if (!initialPageRequest) refreshVersions(0, request);
          const page = await request;
          if (!current()) return;
          const version = page?.items?.find(item => item.state === 'draft') || page?.items?.[0];
          if (!version) { setVersion(null); setInspection(null); return; }
          selected = await api.inspectVersion(report.id, version.versionNo, { discoverColumns: false, includePreviewInput: false, includeEffectiveWarmup: false });
        }
      }
      if (current()) {
        if (switching || (version && selected.version.versionNo!==version.versionNo)) resetVersionContext();
        setVersion(selected.version); setInspection(selected);
      }
    } catch (cause) {
      if (current()) { if (switching) setVersionSwitchError(`Could not open version v${preferredVersionNo}: ${cause.message}`); else setError(cause.message); }
    } finally { if (current()) { setLoading(false); setSwitchingVersion(false); } }
  };
  useEffect(() => { load(report?.versionNo ?? null, false, initialVersionsRequest.current); return () => { loadGeneration.current++; }; }, [api, report?.id, report?.versionNo]);

  useEffect(() => { setCreatingReader(true);setWorkspaceTab('graph');setSQLTab('');setViewTabs([]);setDirtyTabs(new Set());setPreviewError('');setDQLDraft(null);setDQLError(''); }, [report?.id]);

  useEffect(()=>{previewGeneration.current++;setPreview(null);setTestedView(null);setPreviewError('');setPreviewing(false);setTestingView('');},[report?.id,version?.versionNo,version?.sourceRevision]);

  const rootView = inspection?.structure?.component?.rootView;
  useEffect(() => { setDiscoveredOutputCount(undefined); }, [rootView]);
  const compiledOutputCount = collectViewEntries(rootView).reduce((count, entry) => count + (entry.view?.columns?.length ?? 0), 0);
  const outputCount = discoveredOutputCount === undefined ? (compiledOutputCount > 0 ? compiledOutputCount : null) : discoveredOutputCount;
  const diagnostics = inspection?.diagnostics ?? [];
  const source = inspection?.dql ?? '';
  const capabilities = inspection?.capabilities ?? {};
  const lookups=useReaderLookups(api,report,version,inspection?.structure,workspaceTab==='inputs');
  const needsReader = !rootView && !source.trim() && (!version?.state || version.state === 'draft');
  const ready = !loading && !error && Boolean(inspection);
  const canEdit = ready && capabilities.canEdit !== false && (!version?.state || version.state === 'draft');
  const canRun = ready && capabilities.canRun !== false;
  const canPublish = ready && capabilities.canPublish !== false;
  const canUseDQL = (ready || switchingVersion) && capabilities.canUseDql === true;
  const canEditDQL = ready && canUseDQL && capabilities.canEdit === true && version?.state === 'draft' && typeof api.applyVersionEdit === 'function';
  const versionOptions = versions.map(item=>item.versionNo===version?.versionNo ? version : item);
  if(version && !versions.some(item=>item.versionNo===version.versionNo))versionOptions.push(version);
  useEffect(() => {
    let cancelled = false;
    setSQLFiles([]); setSQLResourceError('');
    if (!canUseDQL || !version?.versionNo || !api.getResources) return;
    setSQLResourcesLoading(true);
    api.getResources(report.id, version.versionNo).then(snapshot => {
      if (!cancelled) setSQLFiles(snapshot?.files ?? []);
    }).catch(cause => { if (!cancelled) setSQLResourceError(cause.message); }).finally(() => { if (!cancelled) setSQLResourcesLoading(false); });
    return () => { cancelled = true; };
  }, [api, report?.id, version?.versionNo, version?.sourceRevision, canUseDQL]);
  const rowAccessScope = defaults.rowAccessScope;
  const serverScoped = hasRowScopeBinding(inspection?.structure, rowAccessScope);
  const canPreview = canRun;
  const createDraft = async () => {
    if (!report?.id || !version?.versionNo || cloningDraft) return;
    setCloningDraft(true); setError('');
    try {
      const draft = await cloneReaderDraft(api, report.id, version.versionNo);
      if (onReportUpdated) onReportUpdated({ ...report, versionNo: draft.versionNo, currentDraftVersion: draft.versionNo });
      else await load(draft.versionNo, true);
      await refreshVersions();
    } catch (cause) {
      setError(cause.message);
    } finally { setCloningDraft(false); }
  };
  const createReader = async (reader, visibility) => {
    const draft = version || await api.createVersion(report.id, { authoringMode: 'dql', notes: 'Created from source SQL.' });
    // Keep the empty draft for retry when compilation fails, including after cancel.
    setVersion(draft);
    if (!version) await refreshVersions();
    const operation = visibility === 'internal' ? {type:'batch',operations:[
      {type:'createReader',reader:{...reader,package:`${report.componentScope}/${report.componentName}`,connector:report.defaultConnectorName}},
      {type:'setSetting',setting:{name:'internal',args:['true']}},
    ]} : {type:'createReader',reader};
    await applyCommand(operation, draft);
    setCreatingReader(false);
    setWorkspaceTab('graph');
    requestAnimationFrame(() => headingRef.current?.focus());
  };
  const acceptForgeResult = (result) => {
    if(!result?.applied||!result.inspection?.version)throw new Error('The Forge editor did not return an accepted reader revision.');
    setInspection(result.inspection);setVersion(result.inspection.version);setPreview(null);setPreviewError('');setTestedView(null);setTestedRelation(null);
  };
  const readerContext={reportId:report.id,versionNo:inspection?.version?.versionNo,sourceRevision:inspection?.version?.sourceRevision};
  const applyCommand = async (operation, targetVersion = inspection?.version) => {
    if (!targetVersion) throw new Error('Reader inspection is unavailable.');
    let result;
    try {
      result = await api.applyReaderCommand(report.id, targetVersion.versionNo, {
        expectedSourceRevision: targetVersion.sourceRevision,
        operation,
      });
    } catch (cause) {
      if (isReaderRevisionConflict(cause)) setConflict(cause);
      throw cause;
    }
    if (!result?.applied) {
      const message = result?.inspection?.diagnostics?.[0]?.message || 'Datly rejected the reader-builder command.';
      throw new Error(message);
    }
    if (commandChangesColumns(operation)) {
      try {
        const resolved = await api.inspectVersion(report.id, result.inspection.version.versionNo, { discoverColumns: true, includePreviewInput: false, includeEffectiveWarmup: false });
        if (resolved?.version?.sourceRevision === result.inspection.version.sourceRevision && resolved.version.versionNo === result.inspection.version.versionNo) {
          result = { ...result, inspection: resolved };
        } else {
          setError('Changes were saved, but column metadata changed during refresh. Reload the reader before editing columns.');
        }
      } catch (cause) {
        setError(`Changes were saved, but column metadata could not be refreshed: ${cause.message}`);
      }
    }
    setInspection(result.inspection);
    setVersion(result.inspection.version);
    setPreview(null);setPreviewError(''); setTestedView(null); setTestedRelation(null);
    return result;
  };
  const runPreview = async (target = null, input = {}, cube = false, refreshSchema = false) => {
    if (!inspection?.version) return;
    const key=previewRevisionKey,generation=++previewGeneration.current;
    const current=()=>generation===previewGeneration.current&&previewRevisionRef.current===key;
    cancelPendingPreviewMetadata();
    const submitted = structuredClone(input);
    lastPreviewRequest.current={target,input:submitted,cube,refreshSchema};
    setPreviewRefreshSchema(refreshSchema);
    if(refreshSchema)setPreviewProjection({key,status:'notRequested'});
    if(workspaceTab!=='preview')setPreviewOrigin(workspaceTab);
    setWorkspaceTab('preview');setCubePreviewOpen(false);setPreviewParametersOpen(false);
    setPreviewing(true); setPreviewError(''); setPreview(null);setTestedView(null); setPreviewTarget(target);
    const args=[report.id,inspection.version.versionNo,structuredClone(submitted),50,inspection?.structure?.component?.routes?.[0]?.path,cube];
    if(refreshSchema)args.push({refreshSchema:true});
    try { const result=await api.previewReader(...args);if(current())setPreview(result); }
    catch (cause) {
      const diagnostic = cube && cause.diagnostics?.find(item => item.code === 'cube_input_contract_mismatch');
      if (current()) setPreviewError(diagnostic?.message || cause.message);
    }
    finally {
      if(current()){
        setPreviewing(false);
        if(refreshSchema)await loadPreviewInput(generation);
      }
    }
  };
  const openCubePreview = () => {
    previewTriggerRef.current = document.activeElement;
    if(workspaceTab!=='preview')setPreviewOrigin(workspaceTab);
    setWorkspaceTab('preview');setCubePreviewOpen(true);setPreviewParametersOpen(false);
  };
  const closeCubePreview = () => {
    setCubePreviewOpen(false);
    previewTriggerRef.current?.focus();
  };
  const loadPreviewInput = async (executionGeneration = null) => {
    if (!inspection?.version) return;
    const key=previewRevisionKey, target=inspection.version, componentId=report.id;
    const generation=++previewMetadataGeneration.current;
    const current=()=>generation===previewMetadataGeneration.current&&previewRevisionRef.current===key&&(executionGeneration===null||executionGeneration===previewGeneration.current);
    setPreviewProjection({key,status:'loading'});
    try {
      const result=await api.inspectVersion(componentId,target.versionNo,{discoverColumns:false,includePreviewInput:true,includeEffectiveWarmup:false});
      if(!current())return;
      const matches=item=>item?.reportId===componentId&&item.versionNo===target.versionNo&&item.sourceRevision===target.sourceRevision;
      const identities=[result?.version,result?.previewInput].filter(Boolean);
      if(!identities.length||!identities.every(matches))throw new Error('Preview metadata does not match the inspected saved revision. Refresh the reader and try again.');
      setPreviewProjection({key,status:result.previewInput?.schema?.type==='object'?'resolved':'unavailable',metadata:result.previewInput,diagnostics:result.diagnostics??[]});
    } catch(cause) {
      if(current())setPreviewProjection({key,status:'unavailable',diagnostics:[{code:'preview_input_unavailable',message:cause.message}]});
    }
  };
  const requestPreview = (target = null, refreshSchema = false) => {
    if (!target && inspection?.structure?.component?.settings?.report?.enabled) openCubePreview();
    else if (target) runPreview(target);
    else {
      setPreviewRefreshSchema(refreshSchema);
      const schema=currentPreview.metadata?.schema;
      if(currentPreview.status==='resolved'&&Object.keys(schema.properties||{}).length===0) { runPreview(null,{},false,refreshSchema); return; }
      if(workspaceTab!=='preview')setPreviewOrigin(workspaceTab);
      setWorkspaceTab('preview');setCubePreviewOpen(false);setPreviewParametersOpen(true);
      if(currentPreview.status==='notRequested')loadPreviewInput();
    }
  };
  const viewNames = useMemo(() => collectViews(inspection?.structure), [inspection]);
  const runViewTest = async (view) => {
    if (!inspection?.version || !view) return;
    const root = inspection.structure?.component?.rootView;
    if (inspection.structure?.component?.settings?.report?.enabled && [root?.name,root?.namespace].includes(view)) {openCubePreview();return;}
    if(workspaceTab!=='preview')setPreviewOrigin(workspaceTab);
    setWorkspaceTab('preview');setCubePreviewOpen(false);setPreviewParametersOpen(false);setPreview(null);
    const generation=++previewGeneration.current;
    cancelPendingPreviewMetadata();
    lastPreviewRequest.current={view};
    setTestingView(view); setPreviewError(''); setTestedView(null);
    try { const result=await api.testReaderView(report.id, inspection.version.versionNo, view);if(generation===previewGeneration.current)setTestedView(result); }
    catch (cause) { if(generation===previewGeneration.current)setPreviewError(cause.message); }
    finally { if(generation===previewGeneration.current)setTestingView(''); }
  };
  const runWarmup = async () => {
    if (!inspection?.version) throw new Error('Reader inspection is unavailable.');
    setError('');
    return api.warmupReader(report.id, inspection.version.versionNo);
  };
  const runCompose = async (input) => {
    if (!inspection?.version) throw new Error('Reader inspection is unavailable.');
    return api.testCubeCompose(report.id, inspection.version.versionNo, input);
  };
  const validateDraft = async () => {
    if (!inspection?.version) throw new Error('Reader inspection is unavailable.');
    const result = await api.validateVersion(report.id, inspection.version.versionNo, inspection.version.sourceRevision);
    setVersion(result.version);
    setInspection((current) => current ? { ...current, version: result.version } : current);
    return result;
  };
  const publishDraft = async (reason) => {
    if (!inspection?.version) throw new Error('Reader inspection is unavailable.');
    let result;
    try { result = await api.publishReader(report.id, inspection.version.versionNo, inspection.version.sourceRevision, reason); }
    catch (cause) { if (cause?.code === 'conflict') setConflict(cause); throw cause; }
    await load(inspection.version.versionNo); await refreshVersions(); await refreshPublication();
    return result;
  };
  const promoteVersion = async (selected,reason) => {
    const result=await api.publishReader(report.id,selected.versionNo,selected.sourceRevision,reason);
    await load(selected.versionNo, selected.versionNo!==version?.versionNo); await refreshVersions(); await refreshPublication(); return result;
  };
  const unpublishDraft = async (expectedActiveGeneration, reason) => {
    if (!report) throw new Error('Component is unavailable.');
    const result = await api.unpublishReader(report.id, expectedActiveGeneration, reason);
    await load(); await refreshVersions(); await refreshPublication();
    return result;
  };
  const rollbackDraft = async (historicalVersion, reason) => {
    if (!report || !historicalVersion) throw new Error('Selected version is unavailable.');
    let result;
    try { result = await api.rollbackReader(report.id, historicalVersion.versionNo, historicalVersion.sourceRevision, reason); }
    catch (cause) { if (cause?.code === 'conflict') setConflict(cause); throw cause; }
    await load(historicalVersion.versionNo, historicalVersion.versionNo!==version?.versionNo); await refreshVersions(); await refreshPublication();
    return result;
  };
  const resourceChanged = (updated) => {
    if (!updated) return;
    setVersion(updated);
    setInspection((current) => current ? { ...current, version: updated } : current);
  };
  const openSQLTab = (node) => {
    const target = selectedViewNode(node);
    if (!target) return;
    const view=findView(rootView,target.name)||target.view;
    const name=view?.namespace||view?.name||target.name;
    setSelectedNode(node);
    setViewTabs((current) => current.some((item) => item.name === name) ? current : [...current, { ...target, name, view, mode: 'sql' }]);
    setSQLTab(`sql:${name}`);setWorkspaceTab('sql');
  };
  const closeViewTabNow = (name, mode) => {
    setViewTabs((current) => current.filter((item) => item.name !== name || item.mode !== mode));
    setDirtyTabs((current)=>{const next=new Set(current);next.delete(`${mode}:${name}`);return next;});
    if (sqlTab === `${mode}:${name}`) {const next=viewTabs.find((item)=>item.name!==name);setSQLTab(next?`sql:${next.name}`:'');}
  };
  const closeViewTab=(name,mode)=>{const key=`${mode}:${name}`;if(dirtyTabs.has(key)){setPendingTabAction({kind:'close',name,mode});return;}closeViewTabNow(name,mode);};
  const selectSQLTab = (next) => setSQLTab(next);
  const navigateWorkspace = (next) => {
    if(next==='sql'&&!sqlTab&&rootView)openSQLTab({type:'view',name:rootView.namespace||rootView.name,label:rootView.name,view:rootView});
    setWorkspaceTab(next);
  };
  const resetVersionContext = () => {
    setViewTabs([]); setDirtyTabs(new Set()); setRootDraftDirty(false); setContractEditing(false);
    setCreatingReader(true); setWorkspaceTab('graph'); setSQLTab(''); setInputTab('parameters'); setOutputTab('parameters');
    setSelectedNode(null); setGraphBrowse({query:'',page:0}); setShowRawDQL(false); setDQLDraft(null); setDQLError(''); setToolsOpen(false);
    setSubviewDialogOpen(false); setRemoveViewDialogOpen(false); setEditRelation(null); setEditFields(null);
    setAnalyticsDialogOpen(false); setCacheDialogOpen(false); setExposureDialogOpen(false);
    setValidationDialogOpen(false); setPublicationDialogOpen(false); setResourcesDialogOpen(false);
    setACLDialogOpen(false); setEntityScopeOpen(false); setConflict(null); setDeleteTarget(null); setDeleteError('');
    setPreview(null); setTestedView(null); setTestedRelation(null); setPreviewError(''); setPreviewTarget(null);
    setCubePreviewOpen(false); setPreviewParametersOpen(false); setPreviewRefreshSchema(false); lastPreviewRequest.current=null; setError('');
  };
  const requestVersion = (versionNo) => {
    if (versionNo===version?.versionNo || loading || mutationState.busy || authoringSaveBusy || deleting || cloningDraft) return;
    if (rootDraftDirty || dirtyTabs.size || contractEditing) { setPendingTabAction({kind:'version',versionNo}); return; }
    load(versionNo, true);
  };
  const discardPendingTab=()=>{const action=pendingTabActionRef.current;if(!action||action!==pendingTabAction)return;pendingTabActionRef.current=null;if(action.kind==='version')load(action.versionNo,true);else if(action.kind==='close')closeViewTabNow(action.name,action.mode);else if(action.kind==='cancel-root'){setCreatingReader(false);}else if(action.kind==='back'){setDirtyTabs(new Set());onBack();}setPendingTabAction(null);};
  const requestBack=()=>{if(rootDraftDirty||dirtyTabs.size||contractEditing){setPendingTabAction({kind:'back',reason:contractEditing?'contract':''});return;}onBack();};
  const runTool=(action)=>{setToolsOpen(false);action();};
  const retryPreview=()=>{const previous=lastPreviewRequest.current;if(previous?.view)runViewTest(previous.view);else if(previous)runPreview(previous.target,previous.input,previous.cube,previous.refreshSchema);else requestPreview();};
  const reloadAfterConflict = async () => {
    setConflictReloading(true);
    setSubviewDialogOpen(false); setRemoveViewDialogOpen(false);
    setEditRelation(null); setEditFields(null); setAnalyticsDialogOpen(false); setCacheDialogOpen(false);
    setExposureDialogOpen(false); setValidationDialogOpen(false); setPublicationDialogOpen(false); setResourcesDialogOpen(false);
    try { await load(); setConflict(null); requestAnimationFrame(()=>headingRef.current?.focus()); }
    finally { setConflictReloading(false); }
  };
  const selectView = (node) => {
    if(node?.type==='input'){setWorkspaceTab('inputs');return;}
    if(node?.type==='output'){setWorkspaceTab('outputs');return;}
    setSelectedNode(node);setWorkspaceTab('graph');
  };
  const testSelectedView = (node) => {
    const target = selectedViewNode(node);
    if (!target) return;
    runViewTest(target.name);
  };
  const testSelectedRelation = async (node) => {
    if (!inspection?.version || node?.type !== 'relation') return;
    const identity = `${node.parentName}->${node.child?.name || node.relation?.name}`;
    const generation=previewGeneration.current;
    setTestingRelation(node.key); setError(''); setTestedRelation(null);
    try { const result=await api.testReaderRelation(report.id, inspection.version.versionNo, identity, {}, 50);if(generation===previewGeneration.current)setTestedRelation(result); }
    catch (cause) { if(generation===previewGeneration.current)setError(cause.message); }
    finally { if(generation===previewGeneration.current)setTestingRelation(''); }
  };
  const removeSelectedView = (node) => {
    const target = selectedViewNode(node);
    if (!target) return;
    setSelectedNode(target);
    setRemoveViewDialogOpen(true);
  };
  const activeViewName = sqlTab.startsWith('sql:') ? sqlTab.slice(4) : '';
  const saveViewSQL = async (operation, name=activeViewName) => {
    const activeSQL=viewSQLResource(inspection,name,sqlFiles);
    if (!activeSQL.file) return applyCommand(operation);
    try {
      const snapshot = await api.upsertResourceFile({ ...activeSQL.file, reportId: report.id,
        versionNo: version.versionNo, content: operation.view.sql,
        expectedSourceRevision: version.sourceRevision });
      setSQLFiles(snapshot.files ?? []);
      const next = await api.inspectVersion(report.id, version.versionNo, {discoverColumns:false,includePreviewInput:false,includeEffectiveWarmup:false});
      setInspection(next); setVersion(next.version);
      setPreview(null);setPreviewError(''); setTestedView(null); setTestedRelation(null);
    } catch (cause) { if (cause.code === 'conflict') setConflict(cause); throw cause; }
  };
  const updateDQLDraft = (value) => {
    const dirty = value !== source;
    setDQLDraft(current => dirty ? {value, revision:current?.revision ?? version.sourceRevision} : null);
    setDirtyTabs(current => {
      const next = new Set(current);
      if (dirty) next.add('advanced');
      else next.delete('advanced');
      return next;
    });
    setDQLError('');
  };
  const saveDQL = async () => {
    if (!canEditDQL || !dqlDraft?.value.trim() || mutationState.busy || dqlSavePending.current) return;
    const generation = loadGeneration.current;
    const versionNo = version.versionNo;
    dqlSavePending.current = true;
    setDQLSaving(true);
    setDQLError('');
    try {
      const saved = await api.applyVersionEdit(report.id, versionNo, {
        kind: 'set_dql',
        expectedSourceRevision: dqlDraft.revision,
        payload: {authoredDql:dqlDraft.value},
      });
      if (generation !== loadGeneration.current) return;
      if (saved?.version?.versionNo !== versionNo || saved.version.sourceRevision !== dqlDraft.revision + 1) {
        throw new Error('The save did not confirm a new DQL revision. Reload the component to check.');
      }
      updateDQLDraft(source);
      try {
        const next = await api.inspectVersion(report.id, versionNo, {discoverColumns:false,includePreviewInput:false,includeEffectiveWarmup:false});
        if (generation !== loadGeneration.current) return;
        if (next?.version?.versionNo !== versionNo || next.version.sourceRevision < saved.version.sourceRevision) {
          throw new Error('The saved revision is not ready for inspection.');
        }
        setInspection(next);
        setVersion(next.version);
        setTestedRelation(null);
      } catch (cause) {
        if (generation === loadGeneration.current) {
          setVersion(saved.version);
          setError(`DQL saved. Reload the reader to inspect the new revision. ${cause.message}`);
        }
      }
    } catch (cause) {
      if (generation === loadGeneration.current) setDQLError(isReaderRevisionConflict(cause)
        ? 'The saved revision changed while you were editing. Copy your changes before reloading the component.'
        : cause.message);
    } finally {
      dqlSavePending.current = false;
      setDQLSaving(false);
    }
  };

  if (deleted) return <main aria-label="Component editor"><Callout intent={deleteError?'warning':'success'} role="status" icon={typeof (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[deleteError?'warning':'success']) === "string" && (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[deleteError?'warning':'success']) ? <StudioIcon name={({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[deleteError?'warning':'success']} className="bp6-icon"/> : (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[deleteError?'warning':'success'])}>{deleteError || 'Version permanently deleted.'}</Callout><Button onClick={returnToComponents}>Components</Button></main>;

  return <main key={`${report.id}:${inspection?.version?.versionNo}`} ref={headingRef} tabIndex={-1} aria-label="Component editor" className="studio-workspace studio-builder-workspace">
    <div className="studio-builder-header">
      <div><Button minimal icon={<StudioIcon name={"arrow-left"} className="bp6-icon"/>} disabled={authoringSaveBusy||deleting||mutationState.busy} onClick={requestBack}>Components</Button></div>
      {version && <div className="studio-builder-header-actions"><DownloadComponentButton api={api} report={report} versionNo={version.versionNo} disabled={!canUseDQL}/><div className="studio-builder-status" aria-label="Component revision status"><Tag minimal>{report?.namespace ?? 'general'}</Tag><><HTMLSelect aria-label="Component version" value={version.versionNo} disabled={loading||deleting||mutationState.busy||authoringSaveBusy||cloningDraft||Boolean(deleteTarget)||Boolean(pendingTabAction)} onChange={event=>requestVersion(Number(event.target.value))}>{versionOptions.map(item=><option key={item.versionNo} value={item.versionNo}>v{item.versionNo} · {item.state || 'Version'}{item.versionNo===report.currentDraftVersion?' · Current draft':''}{publication?.status!=='unpublished'&&item.versionNo===publication?.activeVersionNo?' · Published':''}</option>)}</HTMLSelect>{versionsNextOffset!==null&&<Button small loading={versionsLoading} disabled={loading||mutationState.busy} onClick={()=>refreshVersions(versionsNextOffset)}>Load older versions</Button>}</><Tag minimal>rev {version.sourceRevision}</Tag><Tag intent={version.compileStatus === 'valid' ? 'success' : version.compileStatus === 'invalid' ? 'danger' : 'warning'} minimal>{version.compileStatus}</Tag>{serverScoped&&<Tag minimal intent="warning" title="Server-owned access context narrows this reader at runtime">Scoped</Tag>}</div>{version.state&&version.state!=='draft'?<Button icon={<StudioIcon name={"duplicate"} className="bp6-icon"/>} loading={cloningDraft} disabled={!ready || capabilities.canEdit===false} onClick={createDraft}>Create editable draft</Button>:<Button icon={<StudioIcon name={"edit"} className="bp6-icon"/>} disabled={!canEdit} onClick={()=>setExposureDialogOpen(true)}>Edit component</Button>}</div>}
    </div>
    {version && !needsReader && <div className="studio-builder-actions" role="toolbar" aria-label="Component authoring commands">
      <Button intent="primary" icon={<StudioIcon name={"play"} className="bp6-icon"/>} disabled={!canPreview} loading={previewing || Boolean(testingView) || currentPreview.status==='loading'} onClick={()=>requestPreview()}>Run preview</Button>
      {!inspection?.structure?.component?.settings?.report?.enabled && <Button icon={<StudioIcon name={"refresh"} className="bp6-icon"/>} disabled={!canPreview} loading={previewing || Boolean(testingView) || currentPreview.status==='loading'} onClick={()=>requestPreview(null,true)}>Refresh schema and run preview</Button>}
      <Button icon={<StudioIcon name={"endorsed"} className="bp6-icon"/>} disabled={!canEdit} onClick={()=>setValidationDialogOpen(true)}>Validate</Button>
      {audienceAPI&&version&&<Button disabled={!canPublish||authoringSaveBusy||mutationState.busy||assigningBusy||rootDraftDirty||dirtyTabs.size>0||contractEditing} onClick={()=>{setReleaseNote('');setAssigning(true)}}>Revision audience</Button>}
      <Button icon={<StudioIcon name={"rocket-slant"} className="bp6-icon"/>} disabled={!canPublish} onClick={()=>setPublicationDialogOpen(true)}>Release</Button>
      <Popover isOpen={toolsOpen} onInteraction={setToolsOpen} placement="bottom-start" content={<Menu>
        <MenuItem text="Composition lab" icon={<StudioIcon name={"heatmap"} className="bp6-icon"/>} disabled={!canPreview} onClick={()=>runTool(()=>setAnalyticsDialogOpen(true))}/>
        <MenuItem text="Cache & warmup" icon={<StudioIcon name={"database"} className="bp6-icon"/>} disabled={!canEdit&&!canPublish} onClick={()=>runTool(()=>setCacheDialogOpen(true))}/>
        {rowAccessScope && <MenuItem text="Row access scope" icon={<StudioIcon name={"filter"} className="bp6-icon"/>} disabled={!canEdit||serverScoped} onClick={()=>runTool(()=>setEntityScopeOpen(true))}/>}
        {api.getResourceAccess&&api.checkCurrentAccess&&<MenuItem text="Show effective access" disabled={!ready||!version} onClick={()=>runTool(()=>setAccessOpen(true))}/>}
        {onReleases&&<MenuItem text="Named release assignments" icon={<StudioIcon name={"tag"} className="bp6-icon"/>} disabled={!ready||capabilities.canPublish===false} onClick={()=>runTool(()=>onReleases(version))}/>}
        <MenuItem text="Source resources" icon={<StudioIcon name={"folder-open"} className="bp6-icon"/>} disabled={!ready||capabilities.canView===false} onClick={()=>runTool(()=>{setResourceMode('resources');setResourcesDialogOpen(true);})}/>
        <MenuItem text="Skills" icon={<StudioIcon name={"learning"} className="bp6-icon"/>} disabled={!ready||capabilities.canView===false} onClick={()=>runTool(()=>{setResourceMode('skills');setResourcesDialogOpen(true);})}/>
        {capabilities.canManageAcl===true&&<MenuItem text="Permissions" icon={<StudioIcon name={"lock"} className="bp6-icon"/>} disabled={!canPublish} onClick={()=>runTool(()=>setACLDialogOpen(true))}/>}
        <MenuItem text="Refresh component" icon={<StudioIcon name={"refresh"} className="bp6-icon"/>} onClick={()=>runTool(load)}/>
      </Menu>}><Button icon={<StudioIcon name={"more"} className="bp6-icon"/>} aria-label="More actions" disabled={loading}>More</Button></Popover>
    </div>}
    {version && !needsReader && (!canEdit || serverScoped) && <p className="studio-muted">{!canEdit && 'Create an editable draft to validate or change this version. '}{serverScoped && 'Preview uses your verified runtime access; the server enforces entity scope.'}</p>}
    {typeof api.deleteVersion==='function' && subject && report.ownerId===subject && version && <Button intent="danger" icon={<StudioIcon name={"trash"} className="bp6-icon"/>} disabled={loading||deleting||mutationState.busy||authoringSaveBusy} onClick={confirmVersionDeletion}>Delete version v{version.versionNo}</Button>}
    {deleteError && <Callout intent="danger" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{deleteError}</Callout>}
    <Alert portalClassName="forge-reader-workbench-dialog" isOpen={Boolean(deleteTarget)} intent="danger" icon="trash" confirmButtonText="Permanently delete version" cancelButtonText="Cancel" loading={deleting} onCancel={()=>{if(!deletionPending.current)setDeleteTarget(null);}} onConfirm={deleteSelectedVersion} canEscapeKeyCancel={!deleting} canOutsideClickCancel={!deleting}>
      <p>Permanently delete <strong>{deleteTarget?.title} ({deleteTarget?.id}) · version {deleteTarget?.versionNo}</strong>?</p>
      <p>Source, resources, and completed warmup evidence will be permanently removed. Retained publication and audit history survives. Unsaved edits for this version will also be discarded.</p>
    </Alert>
    {versionsLoading && <span role="status">Loading versions…</span>}
    {releaseNote&&<p role="status">{releaseNote}</p>}
    {versionsError && <Callout intent="warning" title="Version list unavailable" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>{versionsError}<Button small onClick={()=>{refreshVersions();refreshPublication();}}>Retry version list</Button></Callout>}
    {versionSwitchError && <Callout intent="danger" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{versionSwitchError}</Callout>}
    {error && <Callout intent="danger" title="Reader Builder request failed" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error}<SharedRetryButton variant="ghost" size="compact" onClick={()=>load()}>Try again</SharedRetryButton></Callout>}
    {loading && <div className="studio-loading"><Spinner size={28} /></div>}
    {(!loading || switchingVersion) && !error && needsReader && (creatingReader ? <ReaderCreateForm routePrefix={defaults.routePrefix} key={report.id} report={report} disabled={loading||capabilities.canEdit===false} onCreate={createReader} onDirtyChange={setRootDraftDirty} onBusyChange={setRootDraftSaving} onCancel={()=>rootDraftDirty ? setPendingTabAction({kind:'cancel-root'}) : setCreatingReader(false)} importAction={<ImportComponentButton api={api} report={report} label="Load DQL" onImported={(updated)=>onReportUpdated ? onReportUpdated(updated) : load()}/>}/> : <Card className="studio-card studio-empty" elevation={0}><h2>No reader definition yet</h2><p>Create a reader from SQL, or load an existing DQL file or archive.</p><div className="studio-schema-actions"><Button intent="primary" icon={<StudioIcon name={"new-object"} className="bp6-icon"/>} disabled={capabilities.canEdit===false} onClick={()=>setCreatingReader(true)}>Create reader</Button><ImportComponentButton api={api} report={report} label="Load DQL" onImported={(updated)=>onReportUpdated ? onReportUpdated(updated) : load()}/></div></Card>)}
    {(!loading || switchingVersion) && version && !needsReader && <>
      <WorkspaceTabs value={workspaceTab} onSelect={navigateWorkspace} pending={previewing||Boolean(testingView)}/>
      <div className="studio-builder-content">
        <section className="studio-workspace-panel" role="tabpanel" id="reader-panel-graph" aria-labelledby="reader-tab-graph" hidden={workspaceTab!=='graph'}>
          <div className={`studio-graph-workspace ${selectedNode?'has-selection':''}`}>
            <Card className="studio-card studio-graph-panel" elevation={0}><div className="studio-panel-heading"><h2>Component graph</h2></div>
              {rootView&&<ComponentGraph root={rootView} browse={graphBrowse} onBrowse={setGraphBrowse} selected={selectedNode} inputCount={inputDeclarationCount(inspection?.structure)} predicateCount={predicateOptionCount(inspection?.structure)} outputCount={outputCount} canEdit={canEdit} canRun={canPreview} onSelect={selectView} onOpen={selectView} onOpenSQL={openSQLTab} onAdd={(node)=>{setSelectedNode(node);setSubviewDialogOpen(true);}} onEdit={selectView} onTest={testSelectedView} onRemove={removeSelectedView}/>}
            </Card>
            {selectedNode?.type==='views'&&<ContractWorkspace onEditingChange={setContractEditing} readerContext={readerContext} onReaderApplied={acceptForgeResult} api={api} selection={selectedNode} structure={inspection?.structure} root={rootView} connector={report?.defaultConnectorName} canEdit={canEdit} onClear={()=>setSelectedNode(null)} onApply={applyCommand} onSelectView={(view)=>selectView({type:'view',name:view.namespace||view.name,label:view.name,view})}/>}
            {selectedNode&&selectedNode.type!=='views'&&<SelectionWorkspace readerContext={readerContext} api={api} structure={inspection?.structure} selection={selectedNode} root={rootView} connector={report?.defaultConnectorName} functions={inspection?.structure?.functions ?? []} version={version} relationTest={testedRelation} canEdit={canEdit} canCreateDraft={ready && capabilities.canEdit !== false && version?.state === 'published'} onCreateDraft={createDraft} cloningDraft={cloningDraft} canRun={canPreview} testingView={testingView} testingRelation={testingRelation} onClear={() => setSelectedNode(null)} onOpenSQL={openSQLTab} onAdd={(node) => { setSelectedNode(node); setSubviewDialogOpen(true); }} onEditRelation={setEditRelation} onFields={(node) => setEditFields(node)} onTest={testSelectedView} onRunRelation={testSelectedRelation} onPreviewRelation={(node) => runPreview({type:'relation',label:`${displayNodeName(node.parentName, rootView)} → ${displayViewName(node.child?.view)}`})} onRemove={removeSelectedView}/>}
          </div>
        </section>
        <section className="studio-workspace-panel" role="tabpanel" id="reader-panel-inputs" aria-labelledby="reader-tab-inputs" hidden={workspaceTab!=='inputs'}>
          <ContractWorkspace onEditingChange={setContractEditing} readerContext={readerContext} onReaderApplied={acceptForgeResult} lookups={lookups} active={workspaceTab==='inputs'} api={api} selection={inputSelection} structure={lookups.structure} root={rootView} connector={report?.defaultConnectorName} canEdit={canEdit} activeInputTab={inputTab} onInputTab={setInputTab} onClear={()=>setWorkspaceTab('graph')} onApply={applyCommand} onSelectView={selectView}/>
        </section>
        <section className="studio-workspace-panel" role="tabpanel" id="reader-panel-outputs" aria-labelledby="reader-tab-outputs" hidden={workspaceTab!=='outputs'}>
          <ContractWorkspace onEditingChange={setContractEditing} readerContext={readerContext} onReaderApplied={acceptForgeResult} active={workspaceTab==='outputs'} api={api} selection={outputSelection} structure={inspection?.structure} root={rootView} connector={report?.defaultConnectorName} onOutputCount={setDiscoveredOutputCount} canEdit={canEdit} activeOutputTab={outputTab} onOutputTab={setOutputTab} onClear={()=>setWorkspaceTab('graph')} onApply={applyCommand} onSelectView={(view)=>selectView({type:'view',name:view.namespace||view.name,label:view.name,view})} onEditOutput={({view,column})=>setEditFields({name:view.namespace||view.name,label:view.name,view,column})} onOutputSQL={(view)=>openSQLTab({type:'view',name:view.namespace||view.name,label:view.name,view})}/>
        </section>
        <section className="studio-workspace-panel" role="tabpanel" id="reader-panel-sql" aria-labelledby="reader-tab-sql" hidden={workspaceTab!=='sql'}>
          <SQLTabs value={sqlTab} viewTabs={viewTabs} views={collectViewEntries(rootView)} canUseDQL={canUseDQL} onSelect={selectSQLTab} onClose={closeViewTab} onOpen={openSQLTab}/>
          <div className="studio-sql-panels">
            {!sqlTab&&<div className="studio-empty-compact">Choose a view to open its SQL.</div>}
            {viewTabs.map((item)=>{const key=`sql:${item.name}`;const view=findView(rootView,item.name);const resource=viewSQLResource(inspection,item.name,sqlFiles);return view&&<section className="studio-sql-panel" role="tabpanel" id={workspacePanelId(key)} aria-labelledby={workspaceTabId(key)} hidden={sqlTab!==key} key={key}>
              <ViewWorkspace view={view} viewName={item.name} root={rootView} sql={resource.sql} resourcePath={resource.path} resourceError={sqlResourcesLoading?'Loading SQL resource…':sqlResourceError||resource.error} canEdit={canEdit&&!sqlResourcesLoading&&!sqlResourceError&&!resource.error} canRun={canPreview} onDirtyChange={(dirty)=>setDirtyTabs((current)=>{const next=new Set(current);if(dirty)next.add(key);else next.delete(key);return next;})} onApply={(operation)=>saveViewSQL(operation,item.name)} onTest={()=>runViewTest(item.name)} testing={testingView===item.name}/>
            </section>;})}
            {canUseDQL&&<section className="studio-sql-panel" role="tabpanel" id={workspacePanelId('advanced')} aria-labelledby={workspaceTabId('advanced')} hidden={sqlTab!=='advanced'}><Card className="studio-card studio-advanced-panel" elevation={0}><div className="studio-panel-heading"><div><h2>Advanced component source</h2><p className="studio-muted">Component DQL is structural. View SQL opens in a dedicated SQL tab.</p></div><Button small minimal icon={typeof (showRawDQL ? 'eye-off' : 'eye-open') === "string" && (showRawDQL ? 'eye-off' : 'eye-open') ? <StudioIcon name={showRawDQL ? 'eye-off' : 'eye-open'} className="bp6-icon"/> : (showRawDQL ? 'eye-off' : 'eye-open')} onClick={() => setShowRawDQL((current) => !current)}>{showRawDQL ? 'Hide raw DQL' : 'Show raw DQL'}</Button></div>{showRawDQL ? (canEditDQL ? <>
              <div className="studio-sql-actions">
                {dqlDraft && <Tag minimal intent="warning">Unsaved DQL changes</Tag>}
                {dqlDraft && <Button minimal disabled={dqlSaving} onClick={()=>updateDQLDraft(source)}>Discard DQL edits</Button>}
                <Button intent="primary" icon={<StudioIcon name={"floppy-disk"} className="bp6-icon"/>} disabled={!dqlDraft?.value.trim() || mutationState.busy} loading={dqlSaving} onClick={saveDQL}>Save DQL</Button>
              </div>
              {dqlError && <Callout intent="danger" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{dqlError}</Callout>}
              <div className="studio-code-editor studio-code-editor-resizable" aria-label="DQL editor pane">
                <Editor ariaLabel="Component DQL source" value={dqlDraft?.value ?? source} onChange={updateDQLDraft} language="sql" height="100%" readOnly={dqlSaving || mutationState.busy}/>
              </div>
              {diagnostics.filter(item=>item.severity==='error').map((item,index)=><Callout key={index} intent="danger" title={item.code || 'DQL diagnostic'} role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{item.message}</Callout>)}
            </> : <pre className="studio-dql-source">{source || 'No DQL source is defined.'}</pre>) : <><div className="studio-dql-resource-list">{collectViewEntries(rootView).map((entry) => <Button key={entry.view.name} minimal icon={<StudioIcon name={"code"} className="bp6-icon"/>} onClick={() => openSQLTab({ type: 'view', name: entry.view.name, label: entry.view.name, view: entry.view })}>{viewSQLResource(inspection,entry.view.name,sqlFiles).path ? `embed:${viewSQLResource(inspection,entry.view.name,sqlFiles).path}` : `${displayViewName(entry.view)} · inline SQL`}</Button>)}</div><Divider/><h3>Diagnostics</h3>{diagnostics.length === 0 ? <div className="studio-diagnostic-ok">Datly inspection completed without diagnostics.</div> : diagnostics.map((item, index) => <Callout key={`${item.code}-${index}`} intent={item.severity === 'error' ? 'danger' : 'warning'} title={item.code || item.severity} icon={typeof (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[item.severity === 'error' ? 'danger' : 'warning']) === "string" && (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[item.severity === 'error' ? 'danger' : 'warning']) ? <StudioIcon name={({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[item.severity === 'error' ? 'danger' : 'warning']} className="bp6-icon"/> : (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[item.severity === 'error' ? 'danger' : 'warning'])}>{item.message}</Callout>)}</>}</Card></section>}
          </div>
        </section>
        <section className="studio-workspace-panel studio-preview-workspace" role="tabpanel" id="reader-panel-preview" aria-labelledby="reader-tab-preview" hidden={workspaceTab!=='preview'}>
          <div className="studio-preview-navigation"><Button minimal icon={<StudioIcon name={"arrow-left"} className="bp6-icon"/>} onClick={()=>navigateWorkspace(previewOrigin)}>Back to {previewOrigin==='sql'?'SQL':previewOrigin.charAt(0).toUpperCase()+previewOrigin.slice(1)}</Button>{inspection?.structure?.component?.settings?.report?.enabled&&<Button small icon={<StudioIcon name={"settings"} className="bp6-icon"/>} onClick={()=>setCubePreviewOpen((value)=>!value)}>{cubePreviewOpen?'Results':'Preview settings'}</Button>}</div>
          {inspection?.structure?.component?.settings?.report?.enabled&&<div className="studio-cube-configuration" hidden={!cubePreviewOpen}><ReaderCubePreview key={`${report.id}:${version.versionNo}`} structure={inspection?.structure} pending={previewing} onRun={(input)=>runPreview(null,input,true)} onClose={closeCubePreview}/></div>}
          {!inspection?.structure?.component?.settings?.report?.enabled && <div className="studio-preview-parameters-slot" hidden={!previewParametersOpen}>
            <ReaderPreviewParameters key={previewContractKey} metadata={currentPreview.metadata} status={currentPreview.status} diagnostics={currentPreview.diagnostics} pending={previewing || !canPreview}
              runLabel={previewRefreshSchema?'Refresh schema and run preview':'Run with parameters'} onRun={input=>runPreview(null,input,false,previewRefreshSchema)} onClose={()=>setPreviewParametersOpen(false)}
              onRefresh={()=>loadPreviewInput()}/>
          </div>}
          <div className="studio-preview-results" hidden={cubePreviewOpen || previewParametersOpen}>
            {lastPreviewRequest.current?.refreshSchema && currentPreview.status==='loading' && <p role="status">Refreshing preview parameter metadata…</p>}
            {lastPreviewRequest.current?.refreshSchema && currentPreview.status==='unavailable' && <Callout intent="warning" title="Preview parameter metadata unavailable" role="status" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>
              {currentPreview.diagnostics?.find(item=>item.code==='preview_input_unavailable')?.message||'Preview parameter metadata is unavailable.'}
              <Button small onClick={()=>loadPreviewInput()}>Refresh parameters</Button>
            </Callout>}
            {dirtyTabs.size>0&&<Callout compact intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>Preview uses the saved revision. Save your source edits to include them.</Callout>}
            {(previewing||testingView)&&<div className="studio-loading" role="status"><Spinner size={24}/><span>{testingView?`Testing ${testingView}…`:'Running preview…'}</span></div>}
            {previewError&&<Callout intent="danger" role="alert" title="Preview failed" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{previewError}<Button small intent="danger" onClick={retryPreview}>Retry preview</Button></Callout>}
            {!preview&&!testedView&&!previewError&&!previewing&&!testingView&&<div className="studio-empty-compact"><h2>Reader preview</h2><p>Run this revision to inspect its response. Source changes clear earlier results.</p><Button intent="primary" icon={<StudioIcon name={"play"} className="bp6-icon"/>} disabled={!canPreview} onClick={()=>requestPreview()}>Run this revision</Button></div>}
      {preview && <Card className="studio-card studio-preview-panel" elevation={0}>
        <div className="studio-panel-heading"><div><h2>{previewTarget?.type==='relation'?`Graph preview · ${previewTarget.label}`:'Reader preview'}</h2><p className="studio-muted">{previewTarget?.type==='relation'?'Full exact-version graph preview with the selected relation in context; relation-specific assertions are reported only by a dedicated relation test.':'Exact-version execution through the authorized component service.'}</p></div><Code>{formatDuration(preview.duration)}</Code></div>
        <ExecutionEvidence evidence={preview.evidence}/>
        <div className="studio-preview-result-body"><ResultPreview data={preview.data}/></div>
      </Card>}
      {testedView && <Card className="studio-card studio-preview-panel" elevation={0}>
        <div className="studio-panel-heading"><div><h2>View test · {testedView.view}</h2><p className="studio-muted">A dynamically generated Datly reader for this view only.</p></div><Code>{formatDuration(testedView.duration)}</Code></div>
        <ExecutionEvidence evidence={testedView.evidence}/>
        <div className="studio-preview-result-body"><ResultPreview data={testedView.data}/></div>
      </Card>}
          </div>
        </section>
      </div>
    </>}
    <ReaderEntityScopeDialog binding={rowAccessScope} isOpen={entityScopeOpen} report={report} root={rootView} structure={inspection?.structure} onClose={()=>setEntityScopeOpen(false)} onApply={applyCommand}/>
    <ReaderSubviewDialog isOpen={subviewDialogOpen} structure={inspection?.structure} initialParent={selectedNode?.type==='view'?selectedNode.name:''} onClose={() => setSubviewDialogOpen(false)} onApply={applyCommand} />
    <ReaderRemoveViewDialog isOpen={removeViewDialogOpen} structure={inspection?.structure} initialView={selectedNode?.type==='view'?selectedNode.name:''} onClose={() => setRemoveViewDialogOpen(false)} onApply={applyCommand} />
    <ReaderRelationDialog isOpen={Boolean(editRelation)} node={editRelation} structure={inspection?.structure} onClose={()=>setEditRelation(null)} onApply={async(operation)=>{await applyCommand(operation);setSelectedNode(null);}}/>
    <ReaderFieldDialog isOpen={Boolean(editFields)} node={editFields} columnContracts={inspection?.structure?.columnContracts ?? []} onClose={()=>setEditFields(null)} onApply={async(operation)=>{await applyCommand(operation);if(workspaceTab==='graph')setSelectedNode(null);}}/>
    <ReaderAnalyticsDialog isOpen={analyticsDialogOpen} structure={inspection?.structure} onClose={() => setAnalyticsDialogOpen(false)} onTestCompose={runCompose} />
    <ReaderCacheDialog api={api} report={report} version={version} canWarmup={canPublish} canSchedule={inspection?.version?.reportId===report.id&&capabilities.canPublish!==false} canEdit={canEdit} isOpen={cacheDialogOpen} structure={inspection?.structure} onClose={() => setCacheDialogOpen(false)} onApply={applyCommand} onWarmup={runWarmup} />
    <ReaderExposureDialog isOpen={exposureDialogOpen} readOnly={!canEdit} onCache={()=>{setExposureDialogOpen(false);setCacheDialogOpen(true);}} api={api} structure={inspection?.structure} version={version} report={report} onReportUpdated={onReportUpdated} onClose={()=>setExposureDialogOpen(false)} onApply={applyCommand}/>
    <ReaderValidationDialog isOpen={validationDialogOpen} version={version} canUseDQL={canUseDQL} onClose={()=>setValidationDialogOpen(false)} onValidate={validateDraft} onOpenSource={()=>{setValidationDialogOpen(false);setWorkspaceTab('sql');setSQLTab('advanced');setShowRawDQL(true);}}/>
    <ReaderPublicationDialog isOpen={publicationDialogOpen} api={api} report={report} version={version} inspection={inspection} onClose={()=>setPublicationDialogOpen(false)} onPublish={publishDraft} onPromote={promoteVersion} onUnpublish={unpublishDraft} onRollback={rollbackDraft}/>
    <ReaderResourcesDialog mode={resourceMode} isOpen={resourcesDialogOpen} initialAction={resourceAction} initialSkillId={report?.resourceSkillId || ''} api={api} report={report} version={version} structure={inspection?.structure} onClose={()=>{setResourcesDialogOpen(false);onResourcesClosed?.();}} onChanged={resourceChanged} onDraftCreated={async(draft)=>{if(onReportUpdated)onReportUpdated({...report,versionNo:draft.versionNo,currentDraftVersion:draft.versionNo});else await load(draft.versionNo,true);await refreshVersions();}}/>
    {assigning&&version&&audienceAPI&&<ReleaseRevision key={JSON.stringify([report.id,version.versionNo])} api={audienceAPI} namespace={releaseNamespace}
      defaultDraftRole={api.windowServices?.hostWindow?.parameters?.defaultDraftRole}
      title={report.title||report.id} uri={'component://'+releaseNamespace+'/'+report.id} version={version.versionNo} sourceRevision={version.sourceRevision}
      onBusy={setAssigningBusy} onClose={()=>setAssigning(false)} onApplied={result=>{setAssigning(false);setReleaseNote('v'+result.version+' assigned to '+result.audience+'.')}}
      onCreate={version.state==='draft'&&version.compileStatus!=='valid'?async()=>{
       const {version:validated}=await validateDraft();
       if(validated?.compileStatus!=='valid')throw new Error('Validation failed. Correct the component before assigning it.');
       return {version:validated.versionNo,sourceRevision:validated.sourceRevision};
      }:undefined}/>}
    {accessOpen&&version&&<ComponentAccess api={api} report={report} version={version.versionNo} onClose={()=>setAccessOpen(false)}/>}
    <ReaderACLDialog isOpen={aclDialogOpen} api={api} report={report} onClose={()=>setACLDialogOpen(false)}/>
    <ReaderConflictDialog conflict={conflict} reloading={conflictReloading} onReview={()=>setConflict(null)} onReload={reloadAfterConflict}/>
    <Alert portalClassName="forge-reader-workbench-dialog" isOpen={Boolean(pendingTabAction)} intent="warning" icon="warning-sign" confirmButtonText="Discard changes" cancelButtonText="Keep editing" onCancel={()=>setPendingTabAction(null)} onConfirm={discardPendingTab} canEscapeKeyCancel canOutsideClickCancel><p>{pendingTabAction?.kind==='version'?`Open version v${pendingTabAction.versionNo}? Your unsaved edits will be discarded only after that version loads successfully.`:pendingTabAction?.reason==='contract'?'An input or output editor is still open. Leaving now discards its unsaved changes.':needsReader ? 'Your root SQL has unsaved changes. Leaving now discards the query you entered.' : 'This SQL tab has unsaved changes. Leaving it now discards the draft; the saved Datly view remains unchanged.'}</p></Alert>
  </main>;
}

function moveTab(event, tabs, current, onSelect, id) {
  const index=tabs.indexOf(current);let next;
  if(event.key==='ArrowRight')next=(index+1)%tabs.length;
  else if(event.key==='ArrowLeft')next=(index-1+tabs.length)%tabs.length;
  else if(event.key==='Home')next=0;
  else if(event.key==='End')next=tabs.length-1;
  else return;
  event.preventDefault();onSelect(tabs[next]);requestAnimationFrame(()=>document.getElementById(id(tabs[next]))?.focus());
}
function WorkspaceTabs({value,onSelect,pending,locked}) {
  const tabs=['graph','inputs','outputs','sql','preview'];
  const labels={graph:'Graph',inputs:'Inputs',outputs:'Outputs',sql:'SQL',preview:'Preview'};
  const icons={graph:'git-branch',inputs:'log-in',outputs:'log-out',sql:'code',preview:'play'};
  return <div className="studio-builder-tabs studio-primary-tabs" role="tablist" aria-label="Reader workspaces">{tabs.map((tab)=><button type="button" className={`studio-workspace-tab studio-tab-${tab}`} key={tab} role="tab" id={`reader-tab-${tab}`} aria-controls={`reader-panel-${tab}`} disabled={locked&&value!==tab} aria-selected={value===tab} tabIndex={value===tab?0:-1} onKeyDown={(event)=>moveTab(event,tabs,tab,onSelect,(key)=>`reader-tab-${key}`)} onClick={()=>onSelect(tab)}><span className="studio-tab-icon"><Icon icon={<StudioIcon name={icons[tab]} className="bp6-icon" size={16}/>} size={16} aria-hidden="true"/></span><span>{labels[tab]}</span>{tab==='preview'&&pending&&<span className="studio-tab-running" aria-label="Running"> · running</span>}</button>)}</div>;
}
function SQLTabs({value,viewTabs,views,canUseDQL,onSelect,onClose,onOpen}) {
  const tabs=[...viewTabs.map((view)=>`sql:${view.name}`),...(canUseDQL?['advanced']:[])];
  return <div className="studio-builder-tabs studio-sql-tabs" role="tablist" aria-label="SQL views">
    <HTMLSelect aria-label="Open view SQL" value="" onChange={(event)=>{const entry=views.find(({view})=>(view.namespace||view.name)===event.target.value);if(entry)onOpen({type:'view',name:entry.view.namespace||entry.view.name,label:entry.view.name,view:entry.view});}}><option value="">Open view…</option>{views.map(({view})=><option key={view.namespace||view.name} value={view.namespace||view.name}>{displayViewName(view)}</option>)}</HTMLSelect>
    {viewTabs.map((view)=>{const key=`sql:${view.name}`;return <div role="presentation" className={`studio-builder-tab-view ${value===key?'active':''}`} key={key}><button type="button" className="studio-sql-tab" role="tab" id={workspaceTabId(key)} aria-controls={workspacePanelId(key)} tabIndex={value===key?0:-1} aria-selected={value===key} onKeyDown={(event)=>moveTab(event,tabs,key,onSelect,workspaceTabId)} onClick={()=>onSelect(key)}><Icon icon={<StudioIcon name={"code"} className="bp6-icon"/>} aria-hidden="true"/>{displayViewName(view.view||view)} SQL</button><button type="button" className="studio-tab-close" aria-label={`Close ${displayViewName(view.view||view)} SQL tab`} onClick={()=>onClose(view.name,'sql')}><Icon icon={<StudioIcon name={"cross"} className="bp6-icon" size={12}/>} size={12} aria-hidden="true"/></button></div>;})}
    {canUseDQL&&<button type="button" className="studio-sql-tab studio-dql-tab" role="tab" id={workspaceTabId('advanced')} aria-controls={workspacePanelId('advanced')} tabIndex={value==='advanced'?0:-1} aria-selected={value==='advanced'} aria-label="Advanced component DQL" onKeyDown={(event)=>moveTab(event,tabs,'advanced',onSelect,workspaceTabId)} onClick={()=>onSelect('advanced')}><Icon icon={<StudioIcon name={"document"} className="bp6-icon"/>} aria-hidden="true"/>Component DQL</button>}
  </div>;
}

function workspaceToken(value) { return String(value || 'component').replace(/[^A-Za-z0-9_-]+/g, '-'); }
function workspaceTabId(value) { return `component-workspace-tab-${workspaceToken(value)}`; }
function workspacePanelId(value) { return `component-workspace-panel-${workspaceToken(value)}`; }

function ViewWorkspace({ view, viewName, root, sql, resourcePath, resourceError, canEdit, canRun, onDirtyChange, onApply, onTest, testing }) {
  const [draft, setDraft] = useState(sql || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setDraft(sql || ''); setError(''); setSaving(false); onDirtyChange?.(false); }, [view?.name, sql]);
  const lineage = viewLineage(root, view?.name).map(displayViewName).join(' / ');
  const save = async () => { if (!draft.trim()) { setError('View SQL is required.'); return; } setSaving(true); setError(''); try { await onApply({ type: 'updateView', view: { name: viewName || view.name, sql: draft } }); } catch (cause) { setError(cause.message); } finally { setSaving(false); } };
  const dirty = draft !== (sql || '');
  useEffect(()=>()=>onDirtyChange?.(false),[view?.name]);
  useEffect(()=>{const warn=(event)=>{if(!dirty)return;event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
  const relation=findRelationContext(root,view?.name);
  return <Card className="studio-card studio-view-workspace" elevation={0}><div className="studio-sql-header"><div><h2><Icon icon={<StudioIcon name={"code"} className="bp6-icon"/>} aria-hidden="true"/>{displayViewName(view)} SQL</h2><p className="studio-muted">{lineage || displayViewName(view)} · <code>{resourcePath ? `embed:${resourcePath}` : 'Inline view SQL'}</code></p></div><div className="studio-sql-actions"><Tag minimal intent={dirty ? 'warning' : 'success'}>{dirty ? 'Unsaved changes' : 'Saved'}</Tag><Button icon={<StudioIcon name={"play"} className="bp6-icon"/>} disabled={!canRun} loading={testing} onClick={onTest}>Test view</Button><Button intent="primary" icon={<StudioIcon name={"floppy-disk"} className="bp6-icon"/>} disabled={!canEdit || !dirty} loading={saving} onClick={save}>Save SQL</Button></div></div>{relation&&<div className="studio-sql-relation-keys"><span>Join keys</span>{(relation.relation.on??[]).map((item,index)=><code key={`${item.parentColumn}-${item.childColumn}-${index}`}>{item.parentColumn} → {item.childColumn}</code>)}</div>}{(error || resourceError) && <Callout intent="danger" role="alert" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error || resourceError}</Callout>}<div className="studio-code-editor studio-code-editor-resizable" aria-label="SQL editor pane"><Editor ariaLabel={`${displayViewName(view)} SQL source`} value={draft} onChange={(value)=>{setDraft(value);onDirtyChange?.(value!==(sql||''));}} language="sql" height="100%" readOnly={saving || !canEdit}/></div></Card>;
}

function SelectionWorkspace({ readerContext, api, structure, selection, root, connector, functions, version, relationTest, canEdit, canCreateDraft, onCreateDraft, cloningDraft, canRun, testingView, testingRelation, onClear, onOpenSQL, onAdd, onEditRelation, onFields, onTest, onRunRelation, onPreviewRelation, onRemove }) {
  const target = selectedViewNode(selection);
  const view = target?.view;
  const effectiveConnector = viewLineage(root, view?.name).reduce((current,item)=>item.source?.bindings?.connector || current,connector);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [sqlView,setSQLView]=useState(null);
  const [metadataError, setMetadataError] = useState('');
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [metadataReload, setMetadataReload] = useState(0);
  useEffect(() => { setQuery(''); setPage(0); }, [target?.name]);
  useEffect(() => {
    let cancelled = false;
    if (!view || !api || !effectiveConnector) { setSQLView(null); setMetadataError(''); setMetadataLoading(false); return () => { cancelled = true; }; }
    setMetadataError(''); setSQLView(null); setMetadataLoading(true);
    discoverViewColumns(view,sqlInspection(api,readerContext)).then((detail) => {
      if (!cancelled) setSQLView(detail.view);
    }).catch((cause) => { if (!cancelled) setMetadataError(cause.message); }).finally(() => { if (!cancelled) setMetadataLoading(false); });
    return () => { cancelled = true; };
  }, [api, effectiveConnector, view?.name, view?.source?.table, view?.columns, view?.source?.sql, readerContext?.reportId, readerContext?.versionNo, readerContext?.sourceRevision, metadataReload]);
  if (!target || !view) return <Card className="studio-card studio-view-inspector studio-view-inspector-empty" elevation={0}><span>Select a view or relation to inspect its settings and columns.</span></Card>;
  const resolvedView = sqlView || view;
  const columns = (resolvedView.columns ?? []).filter((column) => `${column.name} ${column.source || ''} ${column.type?.name || column.databaseType || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(columns.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const visibleColumns = columns.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
  const relation = selection?.type === 'relation';
  const derived = selection?.relationKind === 'derived';
  const relationCurrent = relation && relationTest && normalizedIdentity(relationTest.parentView) === normalizedIdentity(selection.parentName) && normalizedIdentity(relationTest.childView) === normalizedIdentity(target.name) && relationTest.evidence?.versionNo === version?.versionNo && relationTest.evidence?.sourceRevision === version?.sourceRevision;
  const parentLabel = relation ? displayNodeName(selection.parentName, root) : '';
  const viewFunctions = (functions ?? []).filter((fn) => String(fn.args?.[0] || '').split('.')[0] === view?.name && !['tag', 'cast'].includes(String(fn.name || '').toLowerCase()));
  const sourceLabel = view?.source?.table || `embed:sql/${viewResourcePath(view, root)}`;
  return <>
    <Card className="studio-card studio-view-inspector" elevation={0}>
      <div className="studio-inspector-heading"><div><span>{relation ? 'Relation' : target.root ? 'Root view' : 'View settings'}</span><h2>{relation ? `${parentLabel} → ${displayViewName(view)}` : displayViewName(view)}</h2></div><Button minimal small icon={<StudioIcon name={"cross"} className="bp6-icon"/>} aria-label="Clear graph selection" onClick={onClear}/></div>
      {relation&&<div className="studio-relation-classification"><Tag minimal intent="primary">{derived?'derived output':String(selection.relationKind||'subview')}</Tag><Tag minimal>{String(selection.relation?.cardinality||'many')}</Tag></div>}
      <dl className="studio-view-settings"><div><dt>Source</dt><dd><code>{sourceLabel}</code></dd></div><div><dt>Connector</dt><dd>{effectiveConnector || 'Inherited'}</dd></div><div><dt>Contract</dt><dd><code>{view.name || view.namespace}</code></dd></div>{relation && <div><dt>{derived ? 'Output' : 'Keys'}</dt><dd>{derived?<code>Independent output; no parent attachment</code>:<div className="studio-relation-keys">{(selection.relation?.on??[]).map((key,index)=><code key={`${key.parentColumn}-${key.childColumn}-${index}`}>{key.parentColumn} → {key.childColumn}</code>)}</div>}</dd></div>}</dl>
      {viewFunctions.length > 0 && <div className="studio-inspector-policies"><span>Policies</span><div>{viewFunctions.map((fn) => <Tag key={`${fn.name}:${fn.occurrence}`} minimal>{formatFunction(fn)}</Tag>)}</div></div>}
      <div className="studio-inspector-actions" role="toolbar" aria-label="Selected view actions"><Button small icon={<StudioIcon name={"code"} className="bp6-icon"/>} onClick={() => onOpenSQL(selection)}>{relation?'Child SQL':'Open SQL'}</Button><Button small icon={<StudioIcon name={"play"} className="bp6-icon"/>} disabled={!canRun} loading={testingView === target.name} onClick={() => onTest(selection)}>{relation?'Test child':'Test view'}</Button>{relation && <Button small icon={<StudioIcon name={"diagram-tree"} className="bp6-icon"/>} disabled={!canRun} onClick={() => onPreviewRelation(selection)}>Preview full graph</Button>}{!relation && !derived && <Button small icon={<StudioIcon name={"git-branch"} className="bp6-icon"/>} disabled={!canEdit} onClick={() => onAdd(target)}>Add child</Button>}{relation && !derived && <Button small icon={<StudioIcon name={"flows"} className="bp6-icon"/>} disabled={!canEdit} onClick={() => onEditRelation(selection)}>Edit relation</Button>}<Button small icon={<StudioIcon name={"trash"} className="bp6-icon"/>} intent="danger" disabled={!canEdit || target.root} onClick={() => onRemove(selection)}>{relation?'Remove child':'Remove view'}</Button></div>
      {relation&&<section className="studio-relation-evidence" aria-label="Relation test evidence"><div className="studio-panel-heading"><div><h3>Relation test</h3><p>{derived?'Not applicable to independent derived output.':'Attachment evidence for this exact component revision.'}</p></div>{!derived&&<Button small intent="primary" icon={<StudioIcon name={"endorsed"} className="bp6-icon"/>} loading={testingRelation===selection.key} disabled={!canRun} onClick={()=>onRunRelation(selection)}>Run relation test</Button>}</div>{!derived&&(relationCurrent?<RelationEvidence result={relationTest}/>:<div className="studio-empty-compact">No relation test has been run for this exact revision.</div>)}</section>}
    </Card>
    <Card className="studio-card studio-columns-panel" elevation={0}>
      <div className="studio-columns-heading"><div><h2>Columns</h2><span>{columns.length} available</span></div><div className="studio-column-tools"><InputGroup leftIcon={<StudioIcon name={"search"} className="bp6-icon"/>} aria-label="Search view columns" placeholder="Find column, source, or type" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }}/><Button icon={<StudioIcon name={"properties"} className="bp6-icon"/>} disabled={!canEdit} onClick={() => onFields({ ...target, view: resolvedView })}>Manage columns</Button></div></div>
      {!canEdit && <Callout className="studio-columns__read-only" intent="none">{canCreateDraft ? <>This published version is read-only. <Button small icon={<StudioIcon name={"duplicate"} className="bp6-icon"/>} loading={cloningDraft} onClick={onCreateDraft}>Create draft to edit columns</Button></> : 'Columns are read-only for this version.'}</Callout>}
      {metadataError && <Callout intent="warning" title="SQL column discovery unavailable" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>{metadataError}<Button small minimal intent="warning" icon={<StudioIcon name={"refresh"} className="bp6-icon"/>} onClick={() => setMetadataReload((value) => value + 1)}>Retry discovery</Button></Callout>}
      {!metadataError && visibleColumns.length === 0 ? <div className="studio-empty-compact">{metadataLoading ? 'Discovering SQL columns…' : query ? 'No columns match this search.' : 'No columns are exposed by this view.'}</div> : <div className="studio-view-column-list">{visibleColumns.map((column) => <button type="button" disabled={!canEdit} key={columnIdentity(column)} onClick={() => onFields({ ...target, view: resolvedView, column })}><span><strong>{column.name}</strong><small>{column.source || column.name}</small></span><span>{column.type?.name || column.databaseType || 'inferred'}</span><Tag minimal intent={column.groupable ? 'primary' : 'none'}>{column.groupable ? 'dimension' : 'field'}</Tag><span className="studio-column-edit">{canEdit ? 'Edit' : 'Read-only'}</span></button>)}</div>}
      {columns.length > pageSize && <ButtonGroup minimal className="studio-column-pages"><Button small icon={<StudioIcon name={"chevron-left"} className="bp6-icon"/>} aria-label="Previous column page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}/><span>{currentPage + 1} / {pages}</span><Button small icon={<StudioIcon name={"chevron-right"} className="bp6-icon"/>} aria-label="Next column page" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}/></ButtonGroup>}
    </Card>
  </>;
}

function ComponentGraph({root,browse,onBrowse,selected,inputCount,predicateCount,outputCount,canEdit,canRun,onSelect,onOpen,onOpenSQL,onAdd,onEdit,onTest,onRemove}) {
  const entries = useMemo(() => collectViewEntries(root), [root]);
  const query = browse.query;
  const setQuery = (query) => onBrowse({query,page:0});
  const [collapsed, setCollapsed] = useState(() => new Set());
  const childPage = browse.page;
  const setChildPage = (page) => onBrowse({...browse,page});
  const compact = entries.length > 12;
  const children = entries.slice(1).filter((entry) => !query.trim() || `${entry.lineage.join(' / ')} ${entry.canonicalPath.join(' / ')} ${entry.view.name} ${entry.view.namespace || ''} ${entry.view?.source?.table || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const childPages = Math.max(1, Math.ceil(children.length / 10));
  const currentChildPage = Math.min(childPage, childPages - 1);
  useEffect(() => { setCollapsed(new Set()); }, [root?.name]);
  const normalized = query.trim().toLowerCase();
  const matches = normalized ? entries.filter((entry) => `${entry.lineage.join(' / ')} ${entry.view?.name || ''} ${entry.view?.source?.table || ''}`.toLowerCase().includes(normalized)) : [];
  const branchNames = entries.filter((entry) => (entry.view?.relations ?? []).length > 0).map((entry) => entry.view.namespace || entry.view.name);
  return <div className="studio-graph-browser">
    <div className="studio-graph-controls"><InputGroup leftIcon={<StudioIcon name={"search"} className="bp6-icon"/>} aria-label="Find graph view" placeholder="Find a view, path, or table" value={query} onChange={(event) => setQuery(event.target.value)} rightElement={query ? <Button minimal icon={<StudioIcon name={"cross"} className="bp6-icon"/>} aria-label="Clear graph search" onClick={() => setQuery('')}/> : undefined}/><Tag minimal>{entries.length} {entries.length === 1 ? 'view' : 'views'}</Tag>{entries.length > 12 ? <Button small icon={<StudioIcon name={"properties"} className="bp6-icon"/>} onClick={() => onSelect({type:'views'})}>Browse views</Button> : <ButtonGroup minimal><Button small icon={<StudioIcon name={"collapse-all"} className="bp6-icon"/>} disabled={branchNames.length === 0} onClick={() => setCollapsed(new Set(branchNames))}>Collapse</Button><Button small icon={<StudioIcon name={"expand-all"} className="bp6-icon"/>} disabled={collapsed.size === 0} onClick={() => setCollapsed(new Set())}>Expand</Button></ButtonGroup>}</div>
    {normalized && !compact && <div className="studio-graph-matches" aria-live="polite"><span>{matches.length} {matches.length === 1 ? 'match' : 'matches'}</span>{matches.slice(0, 8).map((entry) => <button type="button" key={entry.view.name} onClick={() => onOpen({type:'view',name:entry.view.namespace||entry.view.name,label:entry.view.name,view:entry.view})}>{entry.lineage.join(' / ')}</button>)}{matches.length > 8 && <span>+{matches.length - 8} more</span>}</div>}
    <div className="studio-contract-graph"><button type="button" className={`studio-contract-node ${selected?.type === 'input' ? 'selected' : ''}`} aria-pressed={selected?.type === 'input'} onClick={() => onSelect({type:'input'})}><strong>Input</strong><small>{inputCount} inputs · {predicateCount} predicates</small></button><div className="studio-component-graph">{compact ? <div className="studio-large-view-browser"><ViewBlock view={root} root hideChildren selected={selected} canEdit={canEdit} canRun={canRun} onOpen={onOpen} onOpenSQL={onOpenSQL} onAdd={onAdd} onTest={onTest} onRemove={onRemove}/><div className="studio-child-view-list" aria-label="Child views">{children.slice(currentChildPage * 10, (currentChildPage + 1) * 10).map((entry) => { const name = entry.view.namespace || entry.view.name; const node = {type:'view',name,label:entry.view.name,view:entry.view,relationKind:entry.relation?.kind || 'subview'}; const parentName = entry.parent.namespace || entry.parent.name; return <div className="studio-child-view-row" key={entry.canonicalPath.join('/')}><button type="button" aria-label={`Open child view ${entry.lineage.join(' / ')}`} aria-pressed={selected?.type === 'view' && selected.name === name} onClick={() => onOpen(node)}><strong>{displayViewName(entry.view)}</strong><small>{entry.canonicalPath.join(' / ')}</small></button><Button small minimal icon={<StudioIcon name={"flows"} className="bp6-icon"/>} aria-pressed={selected?.type === 'relation' && selected.key === `${parentName}->${name}`} intent={selected?.type === 'relation' && selected.key === `${parentName}->${name}` ? 'primary' : undefined} aria-label={`Open relation ${entry.lineage.join(' / ')}`} onClick={() => onSelect({type:'relation',key:`${parentName}->${name}`,relation:entry.relation,relationKind:node.relationKind,label:entry.relation.name,parentName,child:node})}>Relation</Button></div>; })}{!children.length && <div className="studio-empty-compact">No child views match this search.</div>}</div><div className="studio-column-pages"><span aria-live="polite">{children.length ? `${currentChildPage * 10 + 1}–${Math.min((currentChildPage + 1) * 10, children.length)} of ${children.length}` : '0 children'}</span>{childPages > 1 && <ButtonGroup minimal><Button small icon={<StudioIcon name={"chevron-left"} className="bp6-icon"/>} aria-label="Previous child views" disabled={currentChildPage === 0} onClick={() => setChildPage(currentChildPage - 1)}/><Button small icon={<StudioIcon name={"chevron-right"} className="bp6-icon"/>} aria-label="Next child views" disabled={currentChildPage + 1 >= childPages} onClick={() => setChildPage(currentChildPage + 1)}/></ButtonGroup>}</div></div> : <ViewBlock view={root} root selected={selected} canEdit={canEdit} canRun={canRun} query={normalized} collapsed={collapsed} onCollapse={(name) => setCollapsed((current) => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next; })} onSelect={onSelect} onOpen={onOpen} onOpenSQL={onOpenSQL} onAdd={onAdd} onEdit={onEdit} onTest={onTest} onRemove={onRemove}/>}</div><button type="button" className={`studio-contract-node ${selected?.type === 'output' ? 'selected' : ''}`} aria-pressed={selected?.type === 'output'} onClick={() => onSelect({type:'output'})}><strong>Output</strong><small>{outputCount == null ? 'Browse columns' : `${outputCount} columns`} · {entries.length} views</small></button></div>
  </div>;
}
function ViewBlock({view,root=false,relationKind='',selected,canEdit,canRun,query='',collapsed,onCollapse,onSelect,onOpen,onOpenSQL,onAdd,onEdit,onTest,onRemove,hideChildren=false}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const name=view.namespace||view.name;
  const node={type:'view',name,label:view.name,root,relationKind,view};
  const relations=view.relations??[];
  const isCollapsed=collapsed?.has(name) && !query;
  const isMatch=query && `${displayViewName(view)} ${view.name || ''} ${view?.source?.table || ''}`.toLowerCase().includes(query);
  return <div className="studio-view-branch">
    <div className={`studio-view-block ${selected?.type==='view'&&selected.name===name?'selected':''} ${isMatch?'matched':''}`}>
      <button type="button" aria-pressed={selected?.type==='view'&&selected.name===name} className="studio-view-select" title={displayViewName(view)} onClick={()=>onOpen(node)}>
        <span className="studio-view-kind-icon" aria-hidden="true">{root ? '◈' : '◇'}</span><strong>{displayViewName(view)}</strong>
      </button>
      <span className="studio-view-node-actions">{relations.length > 0 && !hideChildren && <Button minimal small icon={typeof (isCollapsed ? 'chevron-right' : 'chevron-down') === "string" && (isCollapsed ? 'chevron-right' : 'chevron-down') ? <StudioIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} className="bp6-icon"/> : (isCollapsed ? 'chevron-right' : 'chevron-down')} aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${displayViewName(view)} descendants`} onClick={(event)=>{event.stopPropagation();onCollapse(name)}}/>}<Popover isOpen={menuOpen} onInteraction={setMenuOpen} interactionKind={PopoverInteractionKind.CLICK} placement="right-start" content={<Menu><MenuItem icon={<StudioIcon name={"git-branch"} className="bp6-icon"/>} text="Add child view" disabled={!canEdit||relationKind==='derived'} onClick={()=>{setMenuOpen(false);onAdd(node)}}/><MenuItem icon={<StudioIcon name={"code"} className="bp6-icon"/>} text="Open SQL tab" onClick={()=>{setMenuOpen(false);onOpenSQL(node)}}/><MenuItem icon={<StudioIcon name={"play"} className="bp6-icon"/>} text="Test view" disabled={!canRun} onClick={()=>{setMenuOpen(false);onTest(node)}}/><MenuItem icon={<StudioIcon name={"trash"} className="bp6-icon"/>} intent="danger" disabled={!canEdit||root} text="Remove view" onClick={()=>{setMenuOpen(false);onRemove(node)}}/></Menu>}><Button minimal small icon={<StudioIcon name={"more"} className="bp6-icon"/>} aria-label={`Actions for ${displayViewName(view)}`} onClick={(event)=>{event.stopPropagation();setMenuOpen((current)=>!current)}}/></Popover></span>
    </div>
    {relations.length>0&&!hideChildren&&!isCollapsed&&<div className={`studio-view-children ${relations.length>1?'branched':''}`}>{relations.map((relation)=>{
    const childView=relation.view||{name:relation.name,namespace:relation.name,source:{}};
    const childName=childView.namespace||childView.name;
    const relationKey=`${name}->${childName}`;
    const kind=relation.kind||'subview';
    const relationNode={type:'relation',key:relationKey,relation,relationKind:kind,label:relation.name,parentName:name,child:{type:'view',name:childName,label:childView.name,root:false,relationKind:kind,view:childView}};
    const relationSelected=selected?.type==='relation'&&selected.key===relationKey;
    const relationLabel=`${displayViewName(view)} → ${displayViewName(childView)}`;
    return <div className="studio-relation-branch" key={relation.name}><button type="button" aria-label={`${kind} relation, ${relationLabel}`} aria-pressed={relationSelected} className={`studio-relation-edge ${relationSelected?'selected':''}`} title={relationLabel} onClick={()=>onSelect(relationNode)}><code>{relationLabel}</code></button><ViewBlock view={childView} relationKind={kind} selected={selected} canEdit={canEdit} canRun={canRun} query={query} collapsed={collapsed} onCollapse={onCollapse} onSelect={onSelect} onOpen={onOpen} onOpenSQL={onOpenSQL} onAdd={onAdd} onEdit={onEdit} onTest={onTest} onRemove={onRemove}/></div>;
    })}</div>}
  </div>;
}
function selectedViewNode(node){return node?.type==='relation'?node.child:node?.type==='view'?node:null;}
function joinText(relation){return (relation?.on??[]).map((item)=>`${item.parentColumn} = ${item.childColumn}`).join(' AND ')||'Join condition';}
function viewSourceSQL(inspection,name){const authored=(inspection?.structure?.views??[]).find((view)=>view?.name===name||view?.name===findView(inspection?.structure?.component?.rootView,name)?.namespace)?.sql;return authored||findView(inspection?.structure?.component?.rootView,name)?.source?.sql||'';}
function findView(view,name){if(!view)return null;if(view.name===name||view.namespace===name)return view;for(const relation of view.relations??[]){const found=findView(relation.view,name);if(found)return found;}return null;}
function findRelationContext(view,name){if(!view)return null;for(const relation of view.relations??[]){const child=relation.view;if(child&&(child.name===name||child.namespace===name))return{parent:view,relation};const nested=findRelationContext(child,name);if(nested)return nested;}return null;}
function displayViewName(view){const raw=view?.name==='reader'?(view?.source?.table||view?.namespace||view?.name):(view?.name||view?.namespace||'View');return String(raw).replace(/^ci_/i,'').split(/[_\s-]+/).filter(Boolean).map((part)=>part.charAt(0).toUpperCase()+part.slice(1).toLowerCase()).join(' ') || 'View';}
function displayNodeName(name,root){return displayViewName(findView(root,name));}
function viewLineage(root,targetName,path=[]){if(!root)return[];const next=[...path,root];if(root.name===targetName||root.namespace===targetName)return next;for(const relation of root.relations??[]){const found=viewLineage(relation.view,targetName,next);if(found.length)return found;}return[];}
function collectViewEntries(root,path=[],relation=null){if(!root)return[];const next=[...path,root];return [{view:root,parent:path.at(-1),relation,canonicalPath:next.map((view)=>view.namespace||view.name),lineage:next.map(displayViewName)},...(root.relations??[]).flatMap((childRelation)=>collectViewEntries(childRelation.view,next,childRelation))];}
function viewResourcePath(view,root){return `${viewLineage(root,view?.name).map((item)=>displayViewName(item).toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'')).join('/')}.sql`;}
function columnIdentity(column){return String(column?.name||column?.source||'');}
function formatFunction(functionOccurrence){return `${functionOccurrence.name}(${(functionOccurrence.args ?? []).join(', ')})`;}
function normalizedIdentity(value){return String(value||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'');}

function collectViews(structure) {
  if (Array.isArray(structure?.views) && structure.views.length > 0) {
    return structure.views.map((view) => view.name).filter(Boolean);
  }
  const result = [];
  const visit = (view) => {
    if (!view?.name || result.includes(view.name)) return;
    result.push(view.name);
    for (const relation of view.relations ?? []) visit(relation.view);
  };
  visit(structure?.component?.rootView);
  return result;
}

function ExecutionEvidence({ evidence }) {
  if (!evidence) return null;
  return <div className="studio-execution-evidence" aria-label="Execution evidence"><span><strong>Version</strong> v{evidence.versionNo || '—'} · rev {evidence.sourceRevision || '—'}</span><span><strong>Connector</strong> {evidence.connector || '—'}</span><span><strong>Rows</strong> {evidence.returnedRows ?? 0} / {evidence.limit ?? '—'}</span><span><strong>Encoded</strong> {formatBytes(evidence.encodedBytes)}</span><Tag minimal intent={evidence.truncated ? 'warning' : 'success'}>{evidence.truncated ? 'Truncated to budget' : 'Complete within budget'}</Tag></div>;
}

function RelationEvidence({ result }) {
  const metrics = [
    ['Parent rows', result?.parentRows ?? 0],
    ['Matched', result?.matchedParents ?? 0],
    ['Unmatched', result?.unmatchedParents ?? 0],
    ['Children attached', result?.attachedChildren ?? 0],
  ];
  return <div className="studio-relation-test-result">
    <div className="studio-relation-metrics">{metrics.map(([label,value])=><div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>
    <div className="studio-relation-test-meta"><Tag minimal intent="success">Executed</Tag><span>{formatDuration(result?.duration)}</span><span>v{result?.evidence?.versionNo ?? '—'} · rev {result?.evidence?.sourceRevision ?? '—'}</span></div>
  </div>;
}

function formatBytes(value) {
  const bytes=Number(value)||0;
  if(bytes<1024)return`${bytes} B`;
  if(bytes<1024*1024)return`${(bytes/1024).toFixed(1)} KB`;
  return`${(bytes/(1024*1024)).toFixed(1)} MB`;
}

function formatDuration(value) {
  const nanoseconds = Number(value);
  if (!Number.isFinite(nanoseconds)) return 'completed';
  if (nanoseconds < 1e6) return `${Math.round(nanoseconds / 1e3)}µs`;
  return `${(nanoseconds / 1e6).toFixed(1)}ms`;
}
function inputDeclarationCount(structure){return (structure?.declarations??[]).filter((item)=>item?.parameter&&String(item.parameter.source?.kind||'').toLowerCase()!=='output').length;}
function predicateOptionCount(structure){return predicateRows(structure).length;}

function commandChangesColumns(operation) {
  return ['createReader', 'updateView', 'setColumnContract', 'updateOutputField', 'removeOutputField'].includes(operation?.type)
    || (operation?.type === 'batch' && (operation.operations ?? []).some(commandChangesColumns));
}

export function ReaderBuilder(props) {
 return <div data-forge-primitive="readerWorkbench"><ReaderWorkbenchView {...props}/></div>;
}

export function isReaderRevisionConflict(cause) {
  return cause?.code === 'conflict' && cause?.field === 'sourceRevision';
}
