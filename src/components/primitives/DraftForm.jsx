import {Alert} from '../Dialog.jsx';
import {useRegisteredControlActions} from '../../runtime/useRegisteredControlActions.js';
import {isLiveControlVisible} from '../../core/ui/controlActions.js';
import React from 'react';
import {createPortal} from 'react-dom';
import {Button} from '@blueprintjs/core';
import ForgeButton from '../Button.jsx';
import TableEditReview from '../TableEditReview.jsx';
import {useDraftFormEditor} from './DraftFormEditorContext.jsx';
import {evaluatePlainVisibleWhen} from '../visibleWhen.js';
import MutationCommand, {useMutationCommandState} from './MutationCommand.jsx';
import {resetMutationCommandState} from './primitiveMutation.js';
import {usePredicateSignals} from './usePredicateSignals.js';
import {resolveSelector} from '../../utils/selector.js';
import {useDraftLifecycle} from './useDraftLifecycle.js';
import {draftChangeCount, draftSnapshot, resetDraft, validateDraft, retainedDraftBaseline, retainDraftBaseline} from './draftFormModel.js';

export default function DraftForm({container, context, children}) {
  const spec = container.draftForm || {};
  const operationRoot = React.useRef(null);
  const editor = useDraftFormEditor(container.id);
  const drawerFooter = editor?.kind === 'footer' ? editor : null;
  const inlineDrawer = drawerFooter ? null : editor;
  const presentationBlocked = editor?.disabled === true;
  const editReview = !inlineDrawer && !drawerFooter && container.appearance === 'edit-review';
  const actionLabel = inlineDrawer ? 'Apply' : editReview ? 'Apply changes' : spec.saveLabel || spec.submit?.label || 'Save';
  const resetLabel = editReview ? 'Revert all' : spec.resetLabel || 'Reset';
  const ref = spec.dataSourceRef || container.dataSourceRef;
  const dataContext = !ref || context.identity?.dataSourceRef === ref ? context : context.Context?.(ref) || context;
  usePredicateSignals(dataContext, [spec.dirtyWhen, spec.validWhen, spec.submitWhen]);
  const lifecycle = useDraftLifecycle(spec.lifecycle, dataContext);
  const form = dataContext?.signals?.form?.value || dataContext?.handlers?.dataSource?.getFormData?.() || {};
  const formStatus = dataContext?.signals?.formStatus?.value || {};
  const snapshot = draftSnapshot(form);
  const baselineOwner = dataContext?.signals?.form || dataContext;
  const [baseline, setBaseline] = React.useState(() => retainedDraftBaseline(baselineOwner,snapshot));
  const acceptedBaseline = React.useRef({owner: baselineOwner, version: undefined});
  const [confirmReset, setConfirmReset] = React.useState(false);
  const command = {...spec.submit, synchronizeForm: true, commandId: spec.submit?.commandId || `${container.id || 'draft'}:submit`, label: actionLabel};
  const commandState = useMutationCommandState(dataContext, command);
  const busy = commandState.guarded === true;
  React.useEffect(() => {
    if (formStatus.dirty !== false) return;
    const previous = acceptedBaseline.current;
    // A field value can publish before its dirty flag. Only an accepted clean
    // datasource version (load/reset/save) may replace the reset baseline.
    if (typeof formStatus.version === 'number' && previous.owner === baselineOwner && previous.version === formStatus.version) return;
    acceptedBaseline.current = {owner: baselineOwner, version: formStatus.version};
    retainDraftBaseline(baselineOwner,snapshot,formStatus.version,form);
    setBaseline(snapshot);
  }, [formStatus.dirty, formStatus.version, baselineOwner, snapshot]);
  const dirty = spec.dirtyWhen ? evaluatePlainVisibleWhen(spec.dirtyWhen, dataContext) : typeof formStatus.dirty === 'boolean' ? formStatus.dirty : snapshot !== baseline;
  const validationMessage = validateDraft(spec, dataContext, form);
  const valid = !validationMessage && (!spec.validWhen || evaluatePlainVisibleWhen(spec.validWhen, dataContext));
  const canSubmit = Boolean(spec.submit && (!spec.submitWhen || evaluatePlainVisibleWhen(spec.submitWhen, dataContext)));
  const reviewPhase = commandState.phase === 'succeeded' && !dirty && !commandState.warnings?.length
    ? 'succeeded' : ['pending', 'synchronizing'].includes(commandState.phase) ? 'pending' : 'idle';
  let changeCount = 0;
  if (editReview && dirty) {
    if (spec.countField) {
      const count = resolveSelector(dataContext?.signals?.windowForm?.value || {}, spec.countField);
      // A pending or invalid count must never hide the actions for a dirty draft.
      changeCount = Number.isSafeInteger(count) && count > 0 ? count : 1;
    } else {
      changeCount = draftChangeCount(form, retainedDraftBaseline(baselineOwner, baseline));
    }
  }
  React.useEffect(() => {
    if (editReview && dirty && commandState.phase === 'succeeded' && !commandState.warnings?.length) {
      // A new edit starts a fresh review cycle and dismisses the previous success.
      resetMutationCommandState(dataContext, command);
    }
  }, [editReview, dirty, commandState, dataContext, command]);
  const reset = () => {
    if (!resetDraft(dataContext, retainedDraftBaseline(baselineOwner, baseline), busy)) return false;
    if (editReview || command.before?.some(step => step.reuseReceiptForFile)) resetMutationCommandState(dataContext, command);
    if (spec.onReset && typeof dataContext?.lookupHandler === 'function') {
      const handler = dataContext.lookupHandler(spec.onReset);
      if (typeof handler === 'function') handler({context: dataContext, values: JSON.parse(retainedDraftBaseline(baselineOwner, baseline))});
    }
    return true;
  };
  const editorState = React.useRef(null);
  editorState.current = {dirty, busy, confirmDiscard: spec.confirmDiscard, reset};
  React.useLayoutEffect(() => editor?.registerForm?.(editorState), [editor?.registerForm]);
  React.useLayoutEffect(() => {editor?.formStateChanged?.();},
    [editor?.formStateChanged, dirty, busy, spec.confirmDiscard]);
  const resetControlId=`${container.id || 'draft'}:reset`;
  const operationMeta={windowId:context?.identity?.windowId,dataSourceRef:dataContext?.identity?.dataSourceRef,controlId:resetControlId};
  const requestReset=()=>spec.confirmDiscard?setConfirmReset(true):reset();
  useRegisteredControlActions(operationMeta,()=>({visible:!inlineDrawer&&(!editReview||dirty)&&isLiveControlVisible(operationRoot.current),disabled:!dirty||busy,readOnly:false,actions:{click:requestReset}}),`${dirty}:${busy}`);
  useRegisteredControlActions({...operationMeta,controlId:`${resetControlId}:confirm`},()=>({visible:confirmReset&&isLiveControlVisible(operationRoot.current),disabled:!confirmReset||busy,readOnly:false,actions:{click:()=>{setConfirmReset(false);reset();}}}),`${confirmReset}:${busy}`);
  useRegisteredControlActions({...operationMeta,controlId:`${resetControlId}:cancel`},()=>({visible:confirmReset&&isLiveControlVisible(operationRoot.current),disabled:!confirmReset,readOnly:false,actions:{click:()=>setConfirmReset(false)}}),`${confirmReset}`);
  useRegisteredControlActions({...operationMeta,controlId:`${container.id || 'draft'}:retry`},()=>({visible:lifecycle.status==='failed'&&isLiveControlVisible(operationRoot.current),disabled:lifecycle.status!=='failed'||busy,readOnly:false,actions:{click:lifecycle.retry}}),`${lifecycle.status}:${busy}`);
  const renderReview = ({invoke, disabled} = {}) => <TableEditReview label="Review form changes"
    changeCount={changeCount} phase={reviewPhase} onRevert={requestReset} revertDisabled={busy}
    onApply={invoke} applyDisabled={disabled} hideApply={!canSubmit}/>;
  const submit = canSubmit ? <MutationCommand command={command} context={dataContext} extras={{data: form}} disabled={!dirty || !valid || !lifecycle.ready || presentationBlocked}
      dialogId={inlineDrawer?.dialogId} closeOnSuccess={inlineDrawer?.closeOnSuccess}
      renderTrigger={inlineDrawer || drawerFooter ? ({invoke, disabled, pending}) => <ForgeButton variant="primary"
        disabled={disabled} loading={pending} onClick={invoke}>{actionLabel}</ForgeButton> : editReview ? renderReview : undefined}
      onSettled={({status, warnings = []}) => {
        if (status !== 'succeeded' || warnings.length) return;
        // A child editor is locked for the full command, including synchronization.
        // Standalone draft toolbars must also preserve programmatic edits made in flight.
        const current = dataContext?.handlers?.dataSource?.getFormData?.() || dataContext?.signals?.form?.value || {};
        // A replacement file can serialize exactly like the original. The datasource
        // owns refreshed baselines, so only settle the untouched submission here.
        if (current === form && draftSnapshot(current) === snapshot) {
          setBaseline(snapshot);
          dataContext?.handlers?.dataSource?.resetFormDirty?.();
        }
      }}/>: null;
  const body = children ? <fieldset className="forge-draft-form__fields" data-forge-part="draft-fields" disabled={busy || presentationBlocked}>{children}</fieldset> : null;
  return <div ref={operationRoot} className={`forge-draft-form${inlineDrawer || drawerFooter || editReview || children ? ' forge-draft-form--editor' : ''}`} data-forge-primitive="draftForm" aria-busy={busy || undefined}>
    {inlineDrawer?.footerTarget && createPortal(submit, inlineDrawer.footerTarget)}
    {drawerFooter?.footerTarget && createPortal(submit, drawerFooter.footerTarget)}
    {drawerFooter?.resetTarget && createPortal(
      <ForgeButton variant="secondary" disabled={!dirty || busy || presentationBlocked} onClick={requestReset}>{resetLabel}</ForgeButton>,
      drawerFooter.resetTarget,
    )}
    {!inlineDrawer && !editReview && (!drawerFooter || dirty) && <div className="forge-draft-form__actions" data-forge-part="draft-actions">
      {!drawerFooter && <>
        {submit}
        <Button data-forge-part="button" disabled={!dirty || busy} onClick={requestReset}>{resetLabel}</Button>
      </>}
      <span className="forge-draft-form__status" aria-live="polite">{dirty ? 'Unsaved changes' : 'No unsaved changes'}</span>
      {dirty && validationMessage ? <span data-forge-part="validation-message" role="status">{validationMessage}</span> : null}
    </div>}
    {inlineDrawer && dirty && validationMessage && <span data-forge-part="validation-message" role="alert">{validationMessage}</span>}
    {spec.lifecycle && lifecycle.status === 'waiting' ? <span role="status">Waiting for defaults context</span> : null}
    {spec.lifecycle && lifecycle.status === 'loading' ? <span role="status">Loading defaults…</span> : null}
    {spec.lifecycle && lifecycle.status === 'failed' ? <div role="alert">{lifecycle.error}<ForgeButton variant="ghost" disabled={busy} onClick={lifecycle.retry}>Try again</ForgeButton></div> : null}
    {body}
    {editReview && dirty && validationMessage && <span data-forge-part="validation-message" role="status">{validationMessage}</span>}
    {editReview && <div className="forge-draft-form__review" data-review-phase={reviewPhase}>
      {canSubmit ? submit : renderReview()}
    </div>}
    <Alert isOpen={confirmReset} intent="warning" confirmButtonText={resetLabel} cancelButtonText="Cancel" onCancel={() => setConfirmReset(false)} onConfirm={() => { setConfirmReset(false); reset(); }}>{spec.confirmDiscard}</Alert>
  </div>;
}
