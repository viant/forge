import StudioIcon from '../Icon.jsx';
import Button from "../Button.jsx";import SelectControl from "../SelectControl.jsx";import { TextInput } from "../../packs/blueprint/index.jsx";import FormGroup from "../../packs/blueprint/ForgeFormGroup.jsx";import SharedDialogButton from '../Button.jsx';
import Dialog from '../Dialog.jsx';
import { useSignals } from '@preact/signals-react/runtime';
import { resolveSelector } from '../../utils/selector.js';
import React, { useEffect, useRef, useState } from 'react';
import { Callout, DialogBody, DialogFooter, Spinner, Tag } from '@blueprintjs/core';
import { changedPolicies, describePolicy } from './resourcePolicyReview.js';
import './ResourcePolicyEditor.css';
import { NamedPolicyManager } from './NamedPolicyManager.jsx';

const blankRule = () => ({ kind: 'role', value: '' });
const clone = (value) => JSON.parse(JSON.stringify(value));

// Resource types and selector catalogs belong to the embedding application.
// This editor never interprets JWTs or computes an authoritative access decision.
export function ResourceAccessEditor({ api, resource, actions = [], choices = {}, readOnly = false, displayName, onStateChange, publicActionNames = [], relatedActions = [], applyGroupLabel = 'Apply to related actions' }) {
  const publicActions = new Set(publicActionNames);
  const actionNames = [...new Set([...actions, '*'])];
  const policyStatus = (name) => {
    const entry = draft?.policies?.[name];
    if (!entry && name !== '*' && draft?.policies?.['*']) return 'Inherited from *';
    return entry?.mode === 'named' ? 'Named policy' : entry?.mode === 'public' ? 'Public' : entry?.mode === 'protected' ? 'Protected' : entry?.mode === 'deny' ? 'Denied explicitly' : 'Denied · no policy';
  };
  const [document, setDocument] = useState(null);
  const [draft, setDraft] = useState(null);
  const [action, setAction] = useState(actions[0]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [editorContext, setEditorContext] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const sequence = useRef(0);
  const previewSequence = useRef(0);
  const resourceKey = JSON.stringify(resource);
  const clearPreview = () => {previewSequence.current++;setPreview(null);setPreviewing(false);setPreviewError(false);};
  const load = async () => {
    const ticket = ++sequence.current;
    clearPreview();
    setLoading(true);setError(null);setSaved(false);setReviewOpen(false);
    try {
      const [value, context] = await Promise.all([
      api.getResourceAccess(resource),
      api.getResourceAccessContext ? api.getResourceAccessContext(resource) : Promise.resolve(null)]
      );
      if (ticket !== sequence.current) return;
      setDocument(value);setDraft(clone(value));setEditorContext(context);
      if (readOnly) setAction(actions.find((name) => value?.policies?.[name]) || actions[0]);
    } catch (cause) {if (ticket === sequence.current) setError(cause);} finally
    {if (ticket === sequence.current) setLoading(false);}
  };
  useEffect(() => {
    setDocument(null);setDraft(null);setAction(actions[0]);setSaving(false);setReviewOpen(false);load();
    return () => {sequence.current++;previewSequence.current++;};
  }, [api, resourceKey]);
  useEffect(() => {clearPreview();}, [action]);
  const update = (policy) => {
    setDraft((current) => ({ ...current, policies: { ...current.policies, [action]: policy } }));
    setSaved(false);clearPreview();
  };
  const changes = changedPolicies(document, draft);
  const dirty = changes.length > 0;
  useEffect(() => {onStateChange?.({ dirty, saving });}, [dirty, saving, onStateChange]);
  const save = async () => {
    if (incompleteRules || !reviewOpen || !dirty || readOnly || editorContext?.canManage === false) return;
    const ticket = sequence.current;
    setSaving(true);setError(null);
    try {
      const result = document.revision === 0 ? await api.createResourceAccess(draft) : await api.replaceResourceAccess(draft);
      if (ticket !== sequence.current) return;
      setDocument(result);setDraft(clone(result));setSaved(true);setReviewOpen(false);clearPreview();
    } catch (cause) {if (ticket === sequence.current) {setError(cause);setReviewOpen(false);}} finally
    {if (ticket === sequence.current) setSaving(false);}
  };
  const policy = draft?.policies?.[action];
  const checkCurrentAccess = async () => {
    if (!document || typeof api.checkCurrentAccess !== 'function') return;
    const ticket = ++previewSequence.current;
    const loadTicket = sequence.current;
    setPreview(null);setPreviewError(false);setPreviewing(true);
    try {
      const decision = await api.checkCurrentAccess(resource, action);
      if (ticket !== previewSequence.current || loadTicket !== sequence.current) return;
      if (!decision || !['allow', 'deny'].includes(decision.effect)) throw new Error('Authorization check is invalid');
      setPreview({ decision, checkedAt: new Date().toLocaleTimeString() });
    } catch (_) {if (ticket === previewSequence.current && loadTicket === sequence.current) setPreviewError(true);} finally
    {if (ticket === previewSequence.current && loadTicket === sequence.current) setPreviewing(false);}
  };
  useEffect(() => {
    if (!preview) return undefined;
    const timer = setTimeout(() => setPreview(null), 10_000);
    return () => clearTimeout(timer);
  }, [preview]);
  const cannotManage = readOnly || editorContext?.canManage === false;
  const disabled = cannotManage || saving || loading;
  const incompleteRules = Object.values(draft?.policies ?? {}).some((policy) => (policy.mode === 'protected' || policy.mode === 'named') && policy.rule && !completeRule(policy.rule) || policy.mode === 'named' && (!policy.named?.resource?.id || !policy.named?.revision));
  const namedPolicies = editorContext?.namedPolicies || [];
  const namedKey = (ref) => JSON.stringify(ref?.resource || null);
  const selectedNamed = namedPolicies.find((item) => namedKey(item) === namedKey(policy?.named));
  const providerChoices = editorContext?.choices || choices;
  const conflict = error?.code === 'conflict';
  return <section className="forge-resource-access" aria-label="Resource access">
    <header className="forge-resource-access-heading">
      <div><h2>{displayName ? `${displayName} permissions` : 'Access permissions'}</h2><p>{resource.kind} · <strong>{resource.id}</strong> · {resource.tenant} · version {resource.version}</p></div>
      {document && <Tag minimal>Policy revision {document.revision}</Tag>}
    </header>
    {error && <Callout intent={conflict ? 'warning' : 'danger'} role="alert" title={conflict ? 'Permissions changed elsewhere' : 'Access request failed'} icon={typeof (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[conflict ? 'warning' : 'danger']) === "string" && (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[conflict ? 'warning' : 'danger']) ? <StudioIcon name={({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[conflict ? 'warning' : 'danger']} className="bp6-icon"/> : (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[conflict ? 'warning' : 'danger'])}>
      {conflict ? 'Your edits are preserved. Reload the saved policy to review the latest permissions before making changes again.' : error.message}
      <Button onClick={load} disabled={saving} variant="ghost">{dirty ? 'Discard edits and reload' : 'Retry'}</Button>
    </Callout>}
    {loading && <div role="status" className="forge-resource-access-loading"><Spinner size={22} /> Loading permissions…</div>}
    {!loading && draft && <div className="forge-resource-access-layout">
      <div className="forge-resource-action-picker"><FormGroup label="Permission action" labelFor="resource-access-action"><SelectControl id="resource-access-action" value={action} disabled={saving} onChange={(event) => setAction(event.target.value)}>{actionNames.map((name) => <option key={name} value={name}>{name === '*' ? '* · Any action' : name} · {policyStatus(name)}</option>)}</SelectControl></FormGroup></div>
      <nav aria-label="Permission actions">{actionNames.map((name) => <button key={name} type="button" disabled={saving} aria-current={name === action ? 'page' : undefined} onClick={() => setAction(name)}>
        <strong>{name}</strong><span>{policyStatus(name)}</span>
      </button>)}</nav>
      <div className="forge-resource-access-detail">
        <h3>{action}</h3>
        <p>Tenant boundaries and required source permissions apply independently of these rules.</p>
        {editorContext?.source === 'verified-principal' && <p>Choices come from your verified identity. An administrator can configure a provider directory for organization-wide choices.</p>}
        <FormGroup label="Access mode" labelFor="resource-access-mode">
          <SelectControl id="resource-access-mode" disabled={disabled} value={policy?.mode || ''} onChange={(event) => {
            const mode = event.target.value;
            if (!mode) {const policies = { ...draft.policies };delete policies[action];setDraft({ ...draft, policies });clearPreview();} else
            update(mode === 'named' ? { ...policy, mode, named: null } : mode === 'public' || mode === 'deny' ? { mode } : { mode, rule: blankRule() });
          }}>
            <option value="">{action !== '*' && draft.policies['*'] ? 'Inherit from *' : 'No policy (denied)'}</option><option value="deny">Deny access</option><option value="protected">Protected</option>
            {(namedPolicies.length > 0 || policy?.mode === 'named') && <option value="named">Reusable named policy</option>}
            {publicActions.has(action) && <option value="public">Public consumption</option>}
          </SelectControl>
        </FormGroup>
        {!policy && action !== '*' && draft.policies['*'] && <Callout>Uses the policy for any action (*). Choose Deny access to override it.</Callout>}
        {policy && relatedActions.includes(action) && <Button disabled={disabled || incompleteRules} onClick={() => {
          setDraft((current) => ({ ...current, policies: { ...current.policies, ...Object.fromEntries(relatedActions.map((name) => [name, clone(policy)])) } }));
          setSaved(false);clearPreview();
        }} variant="secondary">{applyGroupLabel}</Button>}
        {policy?.mode === 'public' && <Callout icon={<StudioIcon name={"globe"} className="bp6-icon"/>}>No identity rule is required for this action. Dependencies can still restrict access.</Callout>}
        {policy?.mode === 'named' && <>
          <FormGroup label="Named policy" labelFor="resource-access-named" helperText="Assignments follow the current policy. Changes to the named policy apply to every assigned resource.">
            <SelectControl id="resource-access-named" disabled={disabled || !namedPolicies.length} value={policy.named ? namedKey(policy.named) : ''} onChange={(event) => {
              const selected = namedPolicies.find((item) => namedKey(item) === event.target.value);
              if (selected) update({ ...policy, named: { resource: selected.resource, revision: selected.revision } });
            }}>
              <option value="">Choose an existing policy</option>
              {policy.named && !selectedNamed && <option value={namedKey(policy.named)}>{policy.named.resource.id} · reviewed revision {policy.named.revision}</option>}
              {namedPolicies.map((item) => <option key={namedKey(item)} value={namedKey(item)}>{item.displayName} · revision {item.revision}</option>)}
            </SelectControl>
          </FormGroup>
          {!namedPolicies.length && <Callout>Named policy choices are unavailable. The saved reference is preserved. Reload permissions to try again.</Callout>}
          {policy.named && <p>Stable policy ID: {policy.named.resource.id}. Reviewed revision {policy.named.revision}{selectedNamed && selectedNamed.revision !== policy.named.revision ? `; current revision ${selectedNamed.revision}` : ''}.</p>}
          <Button disabled={disabled} onClick={() => {const next = { ...policy };if (next.rule) delete next.rule;else next.rule = blankRule();update(next);}} variant="ghost">{policy.rule ? 'Remove additional restriction' : 'Add an additional restriction'}</Button>
        </>}
        {(policy?.mode === 'protected' || policy?.mode === 'named') && <>

          {(policy.mode === 'protected' || policy.rule) && <RuleEditor rule={policy.rule || blankRule()} onChange={(rule) => update({ ...policy, rule })} choices={providerChoices} disabled={disabled} />}
          <FormGroup label="Required entity scope" labelFor="resource-access-scope" helperText="Applied to every matching rule, including any-match groups.">
            <SelectControl id="resource-access-scope" disabled={disabled} value={policy.entityType || ''} onChange={(event) => update({ ...policy, entityType: event.target.value })}>
              <option value="">No entity scope</option>
              {[...new Set([...(providerChoices.entityTypes || []), ...(policy.entityType ? [policy.entityType] : [])])].map((type) => <option key={type}>{type}</option>)}
            </SelectControl>
          </FormGroup>
        </>}
      </div>
    </div>}
    {document && <footer className="forge-resource-access-footer">
      <span role="status">{cannotManage ? 'You have read-only access.' : saved ? 'Permissions saved.' : dirty ? 'Unsaved permission changes' : 'All changes saved'}</span>
      <div className="forge-resource-access-actions">{typeof api.checkCurrentAccess === 'function' && <Button loading={previewing} disabled={loading || saving} onClick={checkCurrentAccess} variant="ghost">Check my current access</Button>}{!cannotManage && <Button icon="lucide:eye" disabled={disabled || !dirty || conflict || incompleteRules} onClick={() => setReviewOpen(true)} variant="primary">Review changes</Button>}</div>
    </footer>}
    {document && typeof api.checkCurrentAccess === 'function' && <p>This check uses the saved policy and your current verified identity{dirty ? ', not your unsaved draft' : ''}.</p>}
    {preview && <Callout role="status" intent={preview.decision.effect === 'allow' ? 'success' : 'warning'} title={preview.decision.effect === 'allow' ? 'Allowed at last check' : 'Denied at last check'} icon={typeof (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[preview.decision.effect === 'allow' ? 'success' : 'warning']) === "string" && (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[preview.decision.effect === 'allow' ? 'success' : 'warning']) ? <StudioIcon name={({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[preview.decision.effect === 'allow' ? 'success' : 'warning']} className="bp6-icon"/> : (({primary:'lucide:info',success:'lucide:circle-check',warning:'lucide:triangle-alert',danger:'lucide:circle-alert'})[preview.decision.effect === 'allow' ? 'success' : 'warning'])}>{preview.decision.effect === 'allow' ? preview.decision.bounded ? 'Access is limited to your currently allowed entities.' : 'The saved policy allowed this action.' : 'The saved policy denied this action.'} Checked at {preview.checkedAt}.</Callout>}
    {previewError && <Callout role="alert" intent="danger" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>Current access could not be checked. Reload and try again.</Callout>}
    <Dialog className="forge-resource-review-dialog" isOpen={reviewOpen && dirty} title="Review permission changes" icon="eye-open" onClose={() => !saving && setReviewOpen(false)} canEscapeKeyClose={!saving} canOutsideClickClose={!saving}>
      <DialogBody>
        <p>Review {resource.kind} <strong>{displayName || resource.id}</strong> ({resource.id}) at policy revision {document?.revision}. Saving asks the server to compare and replace this exact revision.</p>
        <div className="forge-resource-review-changes">{changes.map((change) => <section key={change.action} aria-label={`${change.action} change`}>
          <h3>{change.action}</h3><dl><div><dt>Current</dt><dd>{describePolicy(change.before)}</dd></div><div><dt>Proposed</dt><dd>{describePolicy(change.after)}</dd></div></dl>
        </section>)}</div>
        <Callout intent="primary" icon={<StudioIcon name={"lucide:info"} className="bp6-icon"/>}>This is a policy-configuration review, not an effective-access decision. The server rechecks your identity and current revision when saving.</Callout>
        <details className="forge-resource-review-raw"><summary>Exact proposed policy JSON</summary><pre>{JSON.stringify(draft?.policies || {}, null, 2)}</pre></details>
      </DialogBody>
      <DialogFooter actions={<><SharedDialogButton variant="ghost" disabled={saving} onClick={() => setReviewOpen(false)}>Back to editor</SharedDialogButton><SharedDialogButton variant="primary" icon="floppy-disk" loading={saving} disabled={saving || conflict || cannotManage || incompleteRules} onClick={save}>Save permissions</SharedDialogButton></>} />
    </Dialog>
  </section>;
}

function RuleEditor({ rule, onChange, choices, disabled, path = 'rule', depth = 0 }) {
  const group = rule.kind === 'all' || rule.kind === 'any';
  const options = choices[rule.kind] || [];
  const value = rule.kind === 'entity' ? JSON.stringify(rule.entity || {}) : rule.value || '';
  const [query, setQuery] = useState('');
  const wildcardOptions = rule.kind === 'entity' ?
  [...new Set([...(choices.entityTypes || []), ...options.map((item) => item.entity?.type).filter(Boolean)])].map((type) => ({ entity: { type, id: '*' }, label: `Any granted ${type}` })) :
  ['subject', 'role', 'exposure'].includes(rule.kind) ? [{ id: '*', label: `* · Any ${rule.kind === 'subject' ? 'authenticated principal' : rule.kind}` }] : [];
  const optionsWithCurrent = [...wildcardOptions, ...options.filter((item) => rule.kind === 'entity' ? item.entity?.id !== '*' : item.id !== '*')];
  const optionValue = (item) => rule.kind === 'entity' ? JSON.stringify(item.entity) : item.id;
  if (value && !optionsWithCurrent.some((item) => optionValue(item) === value)) optionsWithCurrent.unshift({ id: value, entity: rule.entity, label: rule.kind === 'entity' ? `${rule.entity?.type}: ${rule.entity?.id}` : value });
  return <fieldset className="forge-resource-rule" disabled={disabled}>
    <legend>Access rule</legend>
    <SelectControl aria-label={`${path} condition`} value={rule.kind} onChange={(event) => {
      const kind = event.target.value;
      onChange(kind === 'all' || kind === 'any' ? { kind, rules: [blankRule()] } : kind === 'entity' ? { kind, entity: { type: '', id: '' } } : { kind, value: '' });
    }}>
      <option value="subject">Principal</option><option value="role">Role</option><option value="group">Membership group</option><option value="exposure">Feature exposure</option><option value="entity">Allowed entity</option>
      {depth < 12 && <><option value="all">Match all rules</option><option value="any">Match any rule</option></>}
    </SelectControl>
    {group ? <div className="forge-resource-rule-children">
      {(rule.rules || []).map((child, index) => <div key={index}>
        <RuleEditor rule={child} choices={choices} disabled={disabled} depth={depth + 1} path={`${path}.${index + 1}`} onChange={(next) => onChange({ ...rule, rules: rule.rules.map((r, i) => i === index ? next : r) })} />
        <Button icon="lucide:x" aria-label={`Remove ${path}.${index + 1}`} disabled={disabled} onClick={() => onChange({ ...rule, rules: rule.rules.filter((_, i) => i !== index) })} variant="ghost">Remove rule</Button>
      </div>)}
      <Button icon="lucide:plus" disabled={disabled} onClick={() => onChange({ ...rule, rules: [...(rule.rules || []), blankRule()] })} variant="secondary">Add rule</Button>
    </div> : <div className="forge-resource-rule-selector">
      <TextInput aria-label={`Search ${path} choices`} leftIcon="search" placeholder="Search provider choices" value={query} onChange={(nextValue) => setQuery(nextValue)} />
      <SelectControl aria-label={`${path} value`} value={value} onChange={(event) => onChange(rule.kind === 'entity' ? { kind: 'entity', entity: event.target.value ? JSON.parse(event.target.value) : { type: '', id: '' } } : { kind: rule.kind, value: event.target.value })}>
        <option value="">Choose from provider</option>
        {optionsWithCurrent.filter((item) => optionValue(item) === value || `${item.label} ${item.id || ''} ${item.entity?.type || ''}`.toLowerCase().includes(query.toLowerCase())).map((item) => <option key={optionValue(item)} value={optionValue(item)}>{item.label || item.id}{rule.kind === 'entity' ? ` (${item.entity.type}: ${item.entity.id})` : ''}</option>)}
      </SelectControl>
      {(rule.kind === 'role' || rule.kind === 'exposure') && <TextInput
        aria-label={`Custom ${rule.kind === 'role' ? 'role' : 'feature exposure'}`}
        placeholder={`Enter an exact ${rule.kind === 'role' ? 'role' : 'feature exposure'} name`}
        value={value}
        onChange={(nextValue) => onChange({ kind: rule.kind, value: nextValue })} />
      }
      {!options.length && <small>Provider choices are unavailable. Existing rules are preserved.</small>}
    </div>}
  </fieldset>;
}

function completeRule(rule) {
  if (rule.kind === 'all' || rule.kind === 'any') return Array.isArray(rule.rules) && rule.rules.length > 0 && rule.rules.every(completeRule);
  if (rule.kind === 'entity') return Boolean(rule.entity?.type && rule.entity?.id);
  return Boolean(String(rule.value || '').trim());
}

// Every operation is an authored datasource reference. The host supplies its
// authenticated transport; no provider URL or identity facts are accepted here.
export default function ResourcePolicyEditorPanel({ container, context }) {
  useSignals();const spec = container.resourcePolicyEditor || {};
  const ref = spec.dataSourceRef || container.dataSourceRef,scoped = ref ? context.Context(ref) : context;
  const form = scoped.signals.form.value || {},resource = resolveSelector(form, spec.resourceField || 'resource');
  const latestContext = React.useRef(context);latestContext.current = context;
  const [namedGeneration, setNamedGeneration] = useState(0),[editorState, setEditorState] = useState({ dirty: false, saving: false });
  const api = React.useMemo(() => {
    const invoke = async (operation, input, field) => {
      const sourceRef = spec.operations?.[operation];if (!sourceRef) throw new Error('Policy operation is not configured.');
      const result = await latestContext.current.Context(sourceRef).handlers.dataSource.fetchRecords({ parameters: input });
      const payload = result?.rows?.[0] ?? result;
      const value = field ? payload?.[field] : payload;if (!value || typeof value !== 'object') throw new Error('Policy response is missing.');return value;
    };
    return {
      getResourceAccess: (resource) => invoke('get', { resource }, 'document'),
      getResourceAccessContext: spec.operations?.context ? async (resource) => {const result = await invoke('context', { resource }, 'context');if (!spec.operations?.named) return result;try {const named = await invoke('named', { operation: 'list' });return { ...result, namedPolicies: named.policies || [] };} catch {return { ...result, namedPolicies: [], namedPoliciesUnavailable: true };}} : undefined,
      ...(spec.operations?.named ? { listNamedPolicies: async () => (await invoke('named', { operation: 'list' })).policies || [], createNamedPolicy: async (id, definition) => (await invoke('named', { operation: 'create', id, definition })).policy, updateNamedPolicy: (reference, definition) => invoke('named', { operation: 'update', reference, definition }), namedPolicyImpact: async (reference) => (await invoke('named', { operation: 'impact', reference })).impacts || [] } : {}),
      createResourceAccess: (document) => invoke('create', { document }, 'document'),
      replaceResourceAccess: (document) => invoke('replace', { document }, 'document'),
      checkCurrentAccess: spec.operations?.check ? async (resource, action) => {
        try {const result = await invoke('check', { resource, action }, 'decision');const bounded = result.bounded ?? result.Bounded,entities = result.entities ?? result.Entities ?? [];if (typeof bounded !== 'boolean' || !Array.isArray(entities)) throw new Error('Authorization decision is invalid');return { effect: 'allow', bounded, entities };}
        catch (error) {if (error.status === 403 || error.code === 'forbidden') return { effect: 'deny', bounded: false, entities: [] };throw error;}
      } : undefined
    };
  }, [spec.operations, namedGeneration]);
  const changed = React.useCallback((value) => {setEditorState(value);const current = latestContext.current;if (spec.onStateChange) current.lookupHandler?.(spec.onStateChange)?.({ context: current, value });}, [spec.onStateChange]);
  const contracts = (spec.actionsByKindField ? resolveSelector(form, spec.actionsByKindField) : null) ?? spec.actionsByKind;
  const choices = (spec.choicesField ? resolveSelector(form, spec.choicesField) : null) ?? spec.choices;
  const actions = spec.actions || contracts?.[resource?.kind] || [];
  if (!resource) return null;
  if (!actions.length) return <Callout intent="warning" icon={<StudioIcon name={"lucide:triangle-alert"} className="bp6-icon"/>}>Configure the permission actions for this resource type.</Callout>;
  return <>{spec.operations?.named && spec.readOnly !== true && <NamedPolicyManager api={api} disabled={form.readOnly === true || editorState.dirty || editorState.saving} onChange={() => setNamedGeneration((value) => value + 1)} />}<ResourceAccessEditor key={JSON.stringify(resource)} api={api} resource={resource} actions={actions} choices={choices} readOnly={spec.readOnly === true || form.readOnly === true} displayName={resolveSelector(form, spec.displayNameField || 'displayName')} onStateChange={changed} publicActionNames={spec.publicActions} relatedActions={spec.relatedActions} applyGroupLabel={spec.applyGroupLabel} /></>;
}

export { NamedPolicyManager };
