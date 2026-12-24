import StudioIcon from '../Icon.jsx';
import Button from '../Button.jsx';
import FilePicker from '../FilePicker.jsx';
import {Alert} from '../Dialog.jsx';
import React from 'react';
import {Callout, Tag} from '@blueprintjs/core';
import {validateUploadCollection} from './workflowModels.js';
import MutationCommand, {useMutationCommandState} from './MutationCommand.jsx';
import {encodeUploadFiles} from './uploadCollectionModel.js';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import {usePredicateSignals} from './usePredicateSignals.js';
import {resetMutationCommandState} from './primitiveMutation.js';
import {resolveParameters} from '../../hooks/parameters.js';
import {stableContextOwner} from './commandExecutor.js';
import {protectedWindowEpoch} from '../../core/store/signals.js';

function UploadOnSelection({selection, scope, pendingSelection, invoke, disabled, explanation}) {
  React.useEffect(() => {
    if (!selection || pendingSelection.current !== selection) return;
    // A chooser event authorizes one attempt for these exact files. Renders,
    // failures and restores must never submit the same selection again.
    pendingSelection.current = null;
    if (!disabled && selection.scope === scope) void invoke();
  }, [selection, scope, pendingSelection, invoke, disabled]);
  return explanation ? <span role="status">{explanation}</span> : null;
}

export default function UploadCollection({container, context, dialogId}) {
  const spec = container.uploadCollection || {};
  usePredicateSignals(context);
  const unavailable = () => !!((container.disabledWhen && evaluatePlainVisibleWhen(container.disabledWhen, context)) || (container.readOnlyWhen && evaluatePlainVisibleWhen(container.readOnlyWhen, context)));
  const mutationState = useMutationCommandState(context, spec.upload);
  const [files, setFiles] = React.useState([]);
  const [prepared, setPrepared] = React.useState(null);
  const [encodingError, setEncodingError] = React.useState('');
  const [encoding, setEncoding] = React.useState(false);
  const [replacement, setReplacement] = React.useState(null);
  const pendingSelection = React.useRef(null);
  const owner = stableContextOwner(context);
  const command = spec.upload;
  const authority = context?.signals?.authorization?.value ?? context?.authorization;
  const epoch = context?.identity?.protectedWindow ? protectedWindowEpoch(context.identity.windowId) : undefined;
  const scope = React.useMemo(() => ({}), [owner, command, dialogId,
    authority, epoch, spec.uploadOnSelect, spec.transport, spec.blobField, spec.metadataField]);
  const busy = mutationState.pending || mutationState.guarded || ['validating', 'confirming', 'preparing', 'pending'].includes(mutationState.phase);
  const blocked = unavailable();
  const validation = validateUploadCollection(files, spec);
  const preparedForSelection = prepared?.files === files && prepared?.transport === spec.transport && prepared?.blobField === spec.blobField && prepared?.prepare === spec.upload?.prepare;
  const blobs = preparedForSelection ? prepared.blobs : [];
  const change = (next, operation) => {
    if (busy || unavailable()) return;
    resetMutationCommandState(context, spec.upload);
    pendingSelection.current = spec.uploadOnSelect === true && operation === 'select' && validateUploadCollection(next, spec).valid
      ? {files: next, scope} : null;
    setFiles(next);
    // File references remain local. Authored handlers receive selection metadata
    // so forms can coordinate surrounding controls without reading file bytes.
    const selection = next.map(({name, size, type}) => ({name, size, type}));
    for (const execution of container.on || []) {
      if (execution?.event !== 'onSelectionChange' || !execution.handler) continue;
      const handler = context?.lookupHandler?.(execution.handler);
      if (!handler) continue;
      const parameters = execution.parameters?.length ? resolveParameters(execution.parameters, context) : {};
      handler({context, execution, parameters, files: selection, operation});
    }
  };
  const select = event => {
    const next = Array.from(event.currentTarget.files || []);
    // Reset the native chooser even on cancellation of a later confirmation,
    // so selecting the same path again still emits a browser change event.
    event.currentTarget.value = '';
    if (!next.length || busy || unavailable() || replacement) return;
    if (files.length && spec.replaceConfirmation) {
      setReplacement({next, previous: files, scope});
      return;
    }
    change(next, 'select');
  };
  const remove = index => {if (!replacement) change(files.filter((_, fileIndex) => fileIndex !== index), 'remove');};
  const confirmReplacement = () => {
    const pending = replacement;
    setReplacement(null);
    if (!pending || pending.previous !== files || pending.scope !== scope) return;
    change(pending.next, 'select');
  };
  React.useEffect(() => {setReplacement(null);}, [blocked, busy, scope]);
  React.useEffect(() => {
    let active = true;
    setEncodingError('');
    if (!files.length || !validation.valid) { setPrepared(null); setEncoding(false); return () => { active = false; }; }
    setEncoding(true);
    encodeUploadFiles(files, {...spec, multiple: true}).then((payload) => {
      if (active) setPrepared({files, transport: spec.transport, blobField: spec.blobField, prepare: spec.upload?.prepare, blobs: payload[spec.blobField || 'files']});
    }, (error) => { if (active) { setPrepared(null); setEncodingError(error.message); } }).finally(() => { if (active) setEncoding(false); });
    return () => { active = false; };
  }, [files, validation.valid, spec.transport, spec.blobField, spec.upload?.prepare]);
  const uploadExtras = {
    transport: spec.transport || 'mcpBlob',
    [spec.blobField || 'files']: spec.multiple === false ? blobs[0] : blobs,
    ...(spec.metadataField ? {[spec.metadataField]: context?.handlers?.dataSource?.getFormData?.() || context?.signals?.form?.value || {}} : {}),
  };
  const multiple = spec.multiple !== false;
  const selectedName = multiple && files.length ? `${files.length} file${files.length === 1 ? '' : 's'} selected` : files[0]?.name;
  const uploadLabel = encoding ? 'Preparing…' : (command?.label || 'Upload');
  return (
    <div className="forge-upload-collection" data-forge-primitive="uploadCollection">
      <FilePicker selectedName={selectedName} emptyMessage={spec.emptyMessage}
        disabled={busy || blocked || !!replacement} multiple={multiple}
        inputProps={{accept: (spec.accept || []).join(',')}}
        onInputChange={select} onClear={multiple ? undefined : () => remove(0)}/>
      {multiple && files.length ? <div className="forge-upload-collection__files">{files.map((file, index) => <Tag key={`${file.name}:${file.size}:${index}`} onRemove={busy || blocked || replacement ? undefined : () => remove(index)}>{file.name}</Tag>)}</div> : null}
      {!validation.valid || encodingError ? <Callout intent="danger" icon={<StudioIcon name={"lucide:circle-alert"} className="bp6-icon"/>}>{[...validation.errors, encodingError].filter(Boolean).join(' ')}</Callout> : null}
      <MutationCommand
        command={{...spec.upload, label: uploadLabel, intent: 'primary'}}
        context={context} extras={uploadExtras} dialogId={dialogId}
        disabled={blocked || !!replacement || !files.length || !validation.valid || encoding || !!encodingError || blobs.length !== files.length}
        triggerOwnsExplanation={spec.uploadOnSelect === true}
        renderTrigger={({invoke, disabled, pending, blockedExplanation}) => spec.uploadOnSelect === true
          ? <UploadOnSelection selection={preparedForSelection && !encoding && !replacement && pendingSelection.current?.files === files
            ? pendingSelection.current : null}
            scope={scope} pendingSelection={pendingSelection} invoke={invoke} disabled={disabled} explanation={blockedExplanation}/>
          : <Button variant="secondary" className={command?.className} icon={command?.icon}
            hideLabel={command?.hideLabel} aria-label={uploadLabel} title={blockedExplanation || uploadLabel}
            disabled={disabled} loading={pending} onClick={invoke}>{uploadLabel}</Button>}
        onSettled={({status}) => { if (status === 'succeeded' && !spec.retainOnSuccess) setFiles([]); }}
      />
      <Alert isOpen={!!replacement} confirmButtonText="Replace" cancelButtonText="Cancel" onConfirm={confirmReplacement} onCancel={() => setReplacement(null)}>{spec.replaceConfirmation}</Alert>
    </div>
  );
}
