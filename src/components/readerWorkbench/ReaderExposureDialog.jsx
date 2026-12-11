import FormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';
import {typographyProps} from '../Typography.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import SwitchControl from '../SwitchControl.jsx';
import Icon from '../Icon.jsx';
import SelectControl from '../SelectControl.jsx';
import SharedDialogButton from '../Button.jsx';
import {WorkbenchDialog as Dialog} from './WorkbenchMutationContext.jsx';
import React, { useEffect, useState } from 'react';
import {Callout, Code, DialogBody, DialogFooter, Spinner, Tag, TextArea} from '@blueprintjs/core';
import {
  baseRoute,
  componentSettingsOperation,
  canonicalMCPName,
  suggestExposureName,
  toolExposure,
  projectionOperation,
  pagingOperation,
  groupingOperation,
  validateExposure,
} from './readerExposure.js';

export function ReaderExposureDialog({ isOpen, readOnly = false, onCache, api, structure, version, report, onClose, onApply, onReportUpdated }) {
  const component = structure?.component;
  const route = baseRoute(structure);
  const exposure = toolExposure(structure);
  const reportSettings = component?.settings?.report;
  const compose = reportSettings?.compose;
  const [cubeEnabled, setCubeEnabled] = useState(Boolean(reportSettings?.enabled));
  const [fieldSelection, setFieldSelection] = useState(Boolean(component?.rootView?.selector?.allowFields));
  const [fieldSelectionChanged, setFieldSelectionChanged] = useState(false);
  const [allowLimit, setAllowLimit] = useState(Boolean(component?.rootView?.selector?.allowLimit));
  const [allowOffset, setAllowOffset] = useState(Boolean(component?.rootView?.selector?.allowOffset));
  const [limitChanged, setLimitChanged] = useState(false);
  const [offsetChanged, setOffsetChanged] = useState(false);
  const [cubeMCP, setCubeMCP] = useState(reportSettings?.mcpTool == null ? true : Boolean(reportSettings.mcpTool));
  const [composeEnabled, setComposeEnabled] = useState(Boolean(compose?.enabled));
  const [composeMCP, setComposeMCP] = useState(Boolean(compose?.mcpTool));
  const [maxCubes, setMaxCubes] = useState(String(compose?.maxCubes ?? 8));
  const [maxLimit, setMaxLimit] = useState(String(compose?.maxLimit ?? 100));
  const [timeout, setTimeoutMs] = useState(String(compose?.timeoutMs ?? 30000));
  const [enabled, setEnabled] = useState(Boolean(exposure));
  const [visibility, setVisibility] = useState(route?.internal ? (exposure ? 'mcp-only' : 'internal') : 'public');
  const [name, setName] = useState(exposure?.name ?? '');
  const [description, setDescription] = useState(exposure?.description ?? '');
  const [descriptionPath, setDescriptionPath] = useState(exposure?.descriptionPath ?? '');
  const [title, setTitle] = useState(report?.title ?? '');
  const [componentDescription, setComponentDescription] = useState(report?.description ?? '');
  const [connector, setConnector] = useState(report?.defaultConnectorName ?? '');
  const [connectors, setConnectors] = useState([]);
  const [loadingConnectors, setLoadingConnectors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setCubeEnabled(Boolean(reportSettings?.enabled));
    setFieldSelection(Boolean(component?.rootView?.selector?.allowFields));
    setFieldSelectionChanged(false);
    setAllowLimit(Boolean(component?.rootView?.selector?.allowLimit));
    setAllowOffset(Boolean(component?.rootView?.selector?.allowOffset));
    setLimitChanged(false);setOffsetChanged(false);
    setCubeMCP(reportSettings?.mcpTool == null ? true : Boolean(reportSettings.mcpTool));
    setComposeEnabled(Boolean(compose?.enabled));
    setComposeMCP(Boolean(compose?.mcpTool));
    setMaxCubes(String(compose?.maxCubes ?? 8));
    setMaxLimit(String(compose?.maxLimit ?? 100));
    setTimeoutMs(String(compose?.timeoutMs ?? 30000));
    setEnabled(Boolean(exposure));
    setVisibility(route?.internal ? (exposure ? 'mcp-only' : 'internal') : 'public');
    setName(exposure?.name ?? suggestExposureName(component, report?.ownerPackage));
    setDescription(exposure?.description ?? component?.description ?? '');
    setDescriptionPath(exposure?.descriptionPath ?? '');
    setTitle(report?.title ?? '');
    setComponentDescription(report?.description ?? '');
    setConnector(report?.defaultConnectorName ?? '');
    setSaving(false);
    setError('');
    if (api) {
      setLoadingConnectors(true);
      api.listConnectors({ status: 'active', limit: 100 }).then((page)=>setConnectors(page?.items??[])).catch((cause)=>setError(cause.message)).finally(()=>setLoadingConnectors(false));
    }
  }, [api, isOpen, exposure?.name, exposure?.description, exposure?.descriptionPath, route?.internal, component?.name, report?.ownerPackage, report?.title, report?.description, report?.defaultConnectorName, reportSettings?.enabled, reportSettings?.mcpTool, compose?.enabled, compose?.mcpTool, compose?.maxCubes, compose?.maxLimit, compose?.timeoutMs]);

  const submit = async (event) => {
    event.preventDefault();
    const message = validateExposure({ enabled, name, description, descriptionPath, route, ownerPackage: report?.ownerPackage });
    if (message) {
      setError(message);
      return;
    }
    if (!title.trim() || !connector) {
      setError('Enter a component title and select an active connector.');
      return;
    }
    const budgets = [maxCubes, maxLimit, timeout].map(Number);
    if (composeEnabled && budgets.some((value) => !Number.isInteger(value) || value <= 0)) {
      setError('Maximum cubes, result rows, and timeout must be positive integers.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const pagingChanges = [...(limitChanged ? [pagingOperation(structure,'limit',allowLimit)] : []), ...(offsetChanged ? [pagingOperation(structure,'offset',allowOffset)] : [])];
      await onApply(componentSettingsOperation({ connector, cubeEnabled, cubeMCP: visibility !== 'internal' && cubeMCP, composeEnabled, composeMCP: visibility !== 'internal' && composeMCP, maxCubes: budgets[0], maxLimit: budgets[1], timeoutMs: budgets[2], visibility, exposure: { enabled, name, description, descriptionPath }, groupingChange: cubeEnabled ? groupingOperation(structure) : undefined, projectionChange: fieldSelectionChanged ? projectionOperation(structure, fieldSelection) : undefined, pagingChanges }));
      if (api && report?.id) {
        let current = await api.getComponent(report.id);
        if (title.trim() !== current.title || componentDescription.trim() !== (current.description || '')) {
          current = await api.updateComponent(report.id, { title: title.trim(), description: componentDescription.trim(), etag: current.etag });
        }
        onReportUpdated?.(current);
      }
      onClose();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog portalClassName="forge-reader-workbench-dialog"
      className="studio-connector-dialog studio-exposure-dialog"
      isOpen={isOpen}
      onClose={onClose}
      title="Component settings"
      icon="cog"
      canOutsideClickClose={!saving}
    >
      <form onSubmit={submit}>
        <DialogBody className="studio-connector-dialog-body">
          {readOnly && <Callout compact>Create an editable draft to change these settings.</Callout>}
          {onCache && <SharedDialogButton variant="secondary" icon="database" onClick={onCache}>Cache &amp; warmup</SharedDialogButton>}
          <fieldset disabled={readOnly || saving} style={{border:0,padding:0,margin:0,minWidth:0}}>
          <p className="studio-dialog-lead">Manage the component identity, connector, analytics and MCP exposure. Edit SQL and column contracts in the relevant view.</p>
          {error && <Callout intent="danger" role="alert" className="studio-dialog-callout" icon={<Icon name={"lucide:circle-alert"} className="bp6-icon"/>}>{error}</Callout>}

          <section className="studio-component-settings-section" aria-labelledby="component-identity-title">
            <div><h3 id="component-identity-title">Component</h3><p>Catalog identity and the active connector used by this versioned reader.</p></div>
            <FormGroup label="Component name" labelFor="component-title" required><TextInput {...typographyProps('body')} data-forge-part="input" id="component-title" value={title} onChange={(value) =>setTitle(value)} disabled={saving}/></FormGroup>
            <FormGroup label="Connector" labelFor="component-connector" helperText="Changing the connector updates the versioned Datly connector setting and the component catalog together." required>{loadingConnectors?<Spinner size={20}/>:<SelectControl {...typographyProps('body')} data-forge-part="input" id="component-connector" value={connector} onChange={(event)=>setConnector(event.target.value)}  disabled={saving}><option value="">Select an active connector</option>{connectors.map((item)=><option key={item.name} value={item.name}>{item.name} · {item.driver}</option>)}</SelectControl>}</FormGroup>
            <FormGroup label="Description" labelFor="component-description"><TextArea className="forge-textarea forge-textarea--resizable" {...typographyProps('body')} data-forge-part="input" id="component-description" value={componentDescription} onChange={(event)=>setComponentDescription(event.target.value)} fill rows={2} disabled={saving}/></FormGroup>
          </section>

          <section className="studio-exposure-contract" aria-label="Compiled route contract">
            <div>
              <Icon name="lucide:link" />
              <span>HTTP route</span>
            </div>
            <Code>{route ? `${route.method} ${route.path}` : 'No compiled route'}</Code>
            <Tag minimal intent={version?.compileStatus === 'valid' ? 'success' : 'warning'}>
              {version?.compileStatus ?? 'draft'}
            </Tag>
          </section>

          <section className="studio-component-settings-section" aria-labelledby="analytics-settings-title">
            <div><h3 id="analytics-settings-title">Analytics</h3><p>Cube validation and bounded composition apply to the complete reader component.</p></div>
            <label className="studio-switch-field"><SwitchControl value={cubeEnabled} aria-label="Enable cube" onChange={(value) => { const checked = value; setCubeEnabled(checked); if (!checked) setComposeEnabled(false); }} disabled={saving}/><span>Enable cube</span></label>
            <label className="studio-switch-field"><SwitchControl value={fieldSelection} aria-label="Allow field selection" onChange={(value)=>{setFieldSelection(value);setFieldSelectionChanged(true);}} disabled={saving}/><span>Allow field selection</span></label>
            <label className="studio-switch-field"><SwitchControl value={allowLimit} aria-label="Allow result limit" onChange={value=>{setAllowLimit(value);setLimitChanged(true);}} disabled={saving}/><span>Allow result limit</span></label>
            <label className="studio-switch-field"><SwitchControl value={allowOffset} aria-label="Allow result offset" onChange={value=>{setAllowOffset(value);setOffsetChanged(true);}} disabled={saving}/><span>Allow result offset</span></label>
            {cubeEnabled && !fieldSelection && <Callout compact intent="warning" icon={<Icon name={"lucide:triangle-alert"} className="bp6-icon"/>}>Enable field selection to preview selected cube dimensions and measures. This also permits field selection on the source reader.</Callout>}
            {cubeEnabled && <label className="studio-switch-field"><SwitchControl value={visibility !== 'internal' && cubeMCP} aria-label="Expose cube as an MCP tool" onChange={(value)=>setCubeMCP(value)} disabled={saving || visibility === 'internal'}/><span>Expose cube as an MCP tool</span></label>}
            <label className="studio-switch-field"><SwitchControl value={composeEnabled} aria-label="Enable cube composition" onChange={(value) => setComposeEnabled(value)} disabled={saving || !cubeEnabled}/><span>Enable cube composition</span></label>
            {composeEnabled && <div className="studio-component-settings-details"><div className="studio-form-grid"><FormGroup label="Maximum cubes" labelFor="compose-max-cubes"><TextInput {...typographyProps('body')} data-forge-part="input" id="compose-max-cubes" value={maxCubes} onChange={(value) => setMaxCubes(value)} inputMode="numeric" disabled={saving}/></FormGroup><FormGroup label="Maximum result rows" labelFor="compose-max-limit"><TextInput {...typographyProps('body')} data-forge-part="input" id="compose-max-limit" value={maxLimit} onChange={(value) => setMaxLimit(value)} inputMode="numeric" disabled={saving}/></FormGroup></div><FormGroup label="Timeout (ms)" labelFor="compose-timeout"><TextInput {...typographyProps('body')} data-forge-part="input" id="compose-timeout" value={timeout} onChange={(value) => setTimeoutMs(value)} inputMode="numeric" disabled={saving}/></FormGroup><label className="studio-switch-field"><SwitchControl value={visibility !== 'internal' && composeMCP} aria-label="Expose composition as an MCP tool" onChange={(value) => setComposeMCP(value)} disabled={saving}/><span>Expose composition as an MCP tool</span></label></div>}
          </section>

          <section className="studio-component-settings-section" aria-labelledby="mcp-settings-title">
            <div><h3 id="mcp-settings-title">MCP reader tool</h3><p>The named tool reuses this route’s typed input, authorization predicates, output contract, and connector bindings.</p></div>

          <label className="studio-switch-field"><SwitchControl value={enabled} aria-label="Enable MCP tool" onChange={(value) => setEnabled(value)} disabled={saving || !route || visibility !== 'public'}/><span>Enable MCP tool</span></label>

          <FormGroup label="Route visibility" labelFor="route-visibility" helperText="Public enables HTTP routing. Authentication and authorization still apply. Internal exposes neither HTTP nor MCP; MCP only excludes HTTP.">
            <SelectControl {...typographyProps('body')} data-forge-part="input" id="route-visibility" value={visibility} onChange={event => {const value=event.target.value;setVisibility(value);if(value==='internal')setEnabled(false);if(value==='mcp-only')setEnabled(true);}} disabled={saving || !route}>
              <option value="internal">Internal</option><option value="public">Public HTTP route</option><option value="mcp-only">MCP only</option>
            </SelectControl>
          </FormGroup>

          {enabled && (
            <div className="studio-exposure-form">
              <FormGroup label="Canonical MCP tool name" labelFor="mcp-tool-name" required helperText={`System-wide public identity. The component service requires the owner prefix ${report?.ownerPackage ?? ''}; Cube and CubeCompose names are reserved automatically.`}>
                <TextInput {...typographyProps('body')} data-forge-part="input"
                  id="mcp-tool-name"
                  value={name}
                  onChange={(value) => setName(value)}
                  onBlur={() => setName(canonicalMCPName(name))}
                  disabled={saving}
                  autoComplete="off"
                />
              </FormGroup>
              <FormGroup label="Description" labelFor="mcp-description" helperText={`${description.trim().length}/512 characters`}>
                <TextInput {...typographyProps('body')} data-forge-part="input"
                  id="mcp-description"
                  value={description}
                  onChange={(value) => setDescription(value)}
                  disabled={saving}
                />
              </FormGroup>
              <FormGroup label="Description resource" labelFor="mcp-description-path" helperText="Optional relative path to a versioned documentation resource. Publication fails if the resource is unavailable.">
                <TextInput {...typographyProps('body')} data-forge-part="input"
                  id="mcp-description-path"
                  placeholder="docs/vendor-summary.md"
                  value={descriptionPath}
                  onChange={(value) => setDescriptionPath(value)}
                  disabled={saving}
                  autoComplete="off"
                />
              </FormGroup>
            </div>
          )}

          </section>

        </fieldset>
        </DialogBody>
        <DialogFooter actions={(
          <>
            <SharedDialogButton variant="ghost" onClick={onClose} disabled={saving}>Cancel</SharedDialogButton>
            <SharedDialogButton variant="primary" type="submit" icon="floppy-disk" loading={saving} disabled={readOnly || !route || loadingConnectors}>
              Save component
            </SharedDialogButton>
          </>
        )} />
      </form>
    </Dialog>
  );
}
