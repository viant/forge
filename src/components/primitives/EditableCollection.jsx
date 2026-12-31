import {trackVisibleWhen} from '../visibleWhen.js';
import {actionIconOnly, actionAccessibleName} from '../table/basic/actionPresentation.js';
import {containerSizingStyle} from '../containerSizing.js';
import React from 'react';
import {Button, ButtonGroup, Menu, MenuItem} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';
import TablePanel from '../TablePanel.jsx';
import {DrawerFieldMenu, ToolbarMenuItems, toolbarItemShouldDisable} from '../table/basic/Toolbar.jsx';
import ResponsiveDataGrid from './ResponsiveDataGrid.jsx';
import {resolveParameters} from '../../hooks/parameters.js';
import {
  editableCollectionOperationState,
  editableCollectionRows,
  mutationCommandTargetParameters,
} from './editableCollectionModel.js';
import MutationCommand from './MutationCommand.jsx';
import {openPreparedSelection, prepareDialogSources} from './prepareSelection.js';
import {permissionBoundaryAllows, permissionBoundaryAllowsRows} from './PermissionBoundary.jsx';
import DisabledActionShell from '../DisabledActionShell.jsx';
import TableEditReview from '../TableEditReview.jsx';
import {useTableActionDrawer} from '../table/TableActionDrawer.jsx';
import Icon from '../Icon.jsx';
import RegisteredPopover from '../RegisteredPopover.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import {resolveTableThemeOverrides} from '../table/tableThemeOverrides.js';
import {resolveSelector} from '../../utils/selector.js';
import './workflowPrimitives.css';

function OperationDrawerField({context, operation, label, getState, invoke, choose, pending, query}) {
  useSignals();
  const state = getState();
  return <DrawerFieldMenu context={context} owner={operation.id}
    items={state.visible ? [{id:operation.id, label}] : []}
    disabled={pending || state.disabled} choose={choose} query={query} invokeField={invoke}/>;
}

function mutationForOperation(operation, collectionMutation) {
  return !operation.handler && !operation.dialogId ? operation.mutation || collectionMutation : undefined;
}

function operationCommand(operation, command) {
  return {...command, commandId: command.commandId || operation.id, label: operation.label || operation.id,
    intent: operation.intent || command.intent, tooltip: operation.tooltip || command.tooltip};
}

// The command remains in the collection when the transient menu closes.
function MenuMutationTrigger({id, invoke, disabled, blockedExplanation, register}) {
  const latestInvoke = React.useRef(invoke);
  React.useLayoutEffect(() => { latestInvoke.current = invoke; }, [invoke]);
  React.useLayoutEffect(() => register(id, {disabled, blockedExplanation, invoke: () => latestInvoke.current()}),
    [id, disabled, blockedExplanation, register]);
  return null;
}

export default function EditableCollection({sizingMode = 'fill', container, context, isActive}) {
  useSignals();
  const operationTrigger = React.useRef(null);
  const [mutationTriggers, setMutationTriggers] = React.useState(() => new Map());
  const registerMutationTrigger = React.useCallback((id, trigger) => {
    setMutationTriggers(current => new Map(current).set(id, trigger));
    return () => setMutationTriggers(current => {
      if (current.get(id) !== trigger) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);
  const spec = container?.editableCollection || {};
  const ref = spec.dataSourceRef || container?.dataSourceRef || context?.identity?.dataSourceRef;
  const dataContext = ref && context?.identity?.dataSourceRef !== ref ? context?.Context?.(ref) : context;
  const selection = dataContext?.signals?.selection?.value || {};
  const operations = Array.isArray(spec.operations) ? spec.operations : [];
  const theme = useForgeTheme();
  const sharedDesignSystem = usesSharedDesignSystem(theme);
  const themedTable = resolveTableThemeOverrides(container?.table, [], theme?.themeId).table;
  const operationToolbar = themedTable?.operationToolbar;
  for (const operation of operations) {
    if (operation.prepareSelection) prepareDialogSources(dataContext.metadata);
  }
  const selectedRows = editableCollectionRows(selection);

  const operationState = (operation, owner = dataContext, currentSelection = owner?.signals?.selection?.value || {}) => {
    trackVisibleWhen(operation.visibleWhen, owner);
    trackVisibleWhen(operation.disabledWhen, owner);
    trackVisibleWhen((operation.selection || spec.selection)?.disabledWhen, owner);
    const state = editableCollectionOperationState({...operation, selection: operation.selection || spec.selection}, owner, currentSelection);
    const boundaryMode = String(container.permissionBoundary?.mode || 'resource').toLowerCase();
    const selectionPermitted = !container.permissionBoundary || (boundaryMode === 'resource'
      ? permissionBoundaryAllows(container.permissionBoundary, owner)
      : permissionBoundaryAllowsRows(container.permissionBoundary, owner, state.rows));
    return {...state, disabled: state.disabled || !selectionPermitted};
  };

  const invoke = (operation, isCurrent) => {
    const state = operationState(operation);
    if (state.disabled) return false;
    if (operation.prepareSelection) {
      return openPreparedSelection(dataContext, operation, owner => {
        // Dismissing the chooser supersedes a pending read before it can seed the editor.
        if (isCurrent && !isCurrent()) return false;
        const live = operationState(operation, owner, owner.signals?.selection?.peek?.() || {});
        return live.visible && !live.disabled;
      });
    }
    const resolved = resolveParameters(operation.parameters || [], dataContext) || {};
    const seed = {
      ...mutationCommandTargetParameters(resolved, ref),
      operationId: operation.id,
      selectedRows: state.rows,
    };
    if (operation.handler) {
      const handler = dataContext?.lookupHandler?.(operation.handler);
      return typeof handler === 'function' ? handler({context: dataContext, operation, parameters: seed}) : false;
    }
    if (operation.dialogId) {
      return dataContext?.handlers?.window?.openDialog?.({
        context: dataContext,
        execution: {args: [operation.dialogId, {awaitResult: false}]},
        parameters: seed,
      });
    }
    return false;
  };

  const byId = new Map(operations.map(operation => [operation.id, operation]));
  const menuOperations = (Array.isArray(operationToolbar?.menu?.operations) ? operationToolbar.menu.operations : []).map(id => byId.get(id))
    .filter(operation => operation && (operation.handler || operation.dialogId || mutationForOperation(operation, spec.mutation)));
  const primaryCandidate = byId.get(operationToolbar?.primary);
  const primary = primaryCandidate && (primaryCandidate.handler || primaryCandidate.dialogId) ? primaryCandidate : null;
  const primaryState = primary && operationState(primary);
  const drawer = useTableActionDrawer();
  const drawerFeedbackTarget = drawer?.feedbackTarget;
  const review = operationToolbar?.editReview;
  const applyCandidate = byId.get(review?.apply), revertCandidate = byId.get(review?.revert);
  const hasReview = !!review?.countField && !!(applyCandidate?.handler || applyCandidate?.dialogId) && !!(revertCandidate?.handler || revertCandidate?.dialogId);
  const applyOperation = hasReview ? applyCandidate : null;
  const revertOperation = hasReview ? revertCandidate : null;
  const form = dataContext?.signals?.windowForm?.value || {};
  const changeCount = hasReview ? Number(resolveSelector(form, review.countField) || 0) : 0;
  const reviewPhase = review?.phaseField ? resolveSelector(form, review.phaseField) || 'idle' : 'idle';
  const groupedIds = new Set(operationToolbar ? [primary?.id, ...menuOperations.map(operation => operation.id),
    applyOperation?.id, revertOperation?.id].filter(Boolean) : []);
  const inlineOperations = operations.filter(operation => !groupedIds.has(operation.id));

  const menu = operationToolbar?.menu;
  const menuItems = menu?.menuItems;
  const hasMenuItems = Array.isArray(menuItems) && menuItems.length > 0;
  if (menu?.disabledWhen || menu?.readOnlyWhen) {
    const menuContext = menu.dataSourceRef ? dataContext.Context(menu.dataSourceRef) : dataContext;
    trackVisibleWhen(menu.disabledWhen, menuContext);
    trackVisibleWhen(menu.readOnlyWhen, menuContext);
  }
  const menuDisabled = !!menu && toolbarItemShouldDisable(menu, dataContext);
  const operationMenuEmpty = !hasMenuItems && !menuOperations.some(operation => operationState(operation).visible);
  const renderOperationMenu = (close, exportState) => {
    const operationItems = menuOperations.flatMap(operation => {
      const state = operationState(operation);
      if (!state.visible) return [];
      const label = operationToolbar.menu.labels?.[operation.id] || operation.label || operation.id;
      const mutation = mutationForOperation(operation, spec.mutation);
      if (mutation) {
        const trigger = mutationTriggers.get(operation.id);
        const explanation = trigger?.blockedExplanation || undefined;
        return [{label, element: <MenuItem key={`operation:${operation.id}`} text={label} intent={operation.intent || mutation.intent}
          aria-haspopup={mutation.confirm || mutation.confirmSelection ? 'dialog' : undefined}
          title={explanation} aria-description={explanation}
          disabled={state.disabled || !trigger || trigger.disabled} shouldDismissPopover={false}
          onClick={() => { if (trigger?.invoke()) close(); }}/> }];
      }
      const option = operationToolbar.menu.drawerLabels?.[operation.id];
      const inDrawer = typeof option === 'string' && option.trim().length > 0;
      const disabled = state.disabled || (inDrawer && !drawer);
      const activate = () => {
        const liveState = operationState(operation);
        if (!liveState.visible || liveState.disabled || (inDrawer && !drawer)) return false;
        close();
        if (!inDrawer) return invoke(operation);
        drawer.open({title:label, returnFocus:() => operationTrigger.current?.focus(),
          renderFields:(choose, pending, query) => <OperationDrawerField context={dataContext}
            operation={operation} label={option} getState={() => operationState(operation)}
            invoke={isCurrent => invoke(operation, isCurrent)} choose={choose} pending={pending} query={query}/>});
        return true;
      };
      return [{label, element: <MenuItem key={`operation:${operation.id}`} text={label} aria-haspopup={inDrawer ? 'dialog' : undefined}
        disabled={disabled} onClick={activate}/> }];
    });
    return <Menu className="forge-toolbar-select-menu forge-dropdown-menu" aria-label={`${operationToolbar.menu.label || 'Actions'} menu`}>
      <ToolbarMenuItems context={dataContext} items={hasMenuItems ? menuItems : undefined} owner={`${container.id}-operations`}
        close={close} hasSelection={selectedRows.length > 0} enforceGuards textOnly alphabetical
        additionalItems={operationItems} exportState={exportState} returnFocus={() => operationTrigger.current?.focus()}/>
    </Menu>;
  };
  const groupedActions = (exportState, renderItems) => {
    if (!operationToolbar || !(primaryState?.visible || hasMenuItems || menuOperations.length || exportState)) return null;
    const disabled = menuDisabled || (!exportState && operationMenuEmpty);
    return <div className="forge-editable-collection__operation-bar forge-editable-collection__operation-menu">
      {renderItems?.('before-primary')}
      {primaryState?.visible && <Button intent="primary" className="forge-toolbar-action" disabled={primaryState.disabled} onClick={() => invoke(primary)}>{primary.label || primary.id}</Button>}
      {renderItems?.('after-primary')}
      {(hasMenuItems || !!menuOperations.length || !!exportState) && <RegisteredPopover
        context={dataContext} item={{id:`${container.id}-operations`,type:'menu',label:operationToolbar.menu.label || 'Actions'}}
        disabled={disabled} placement="bottom-start"
        renderContent={close => renderOperationMenu(close, exportState)}>
        <Button ref={operationTrigger} className={sharedDesignSystem ? "forge-toolbar-action forge-button forge-dropdown-trigger" : "forge-toolbar-action"} rightIcon={<Icon name="lucide:chevron-down"/>} disabled={disabled}>{operationToolbar.menu.label || 'Actions'}</Button>
      </RegisteredPopover>}
      {exportState?.error ? <span className="forge-toolbar-export-error" role="alert">{exportState.error}</span> : null}
    </div>;
  };

  const renderToolbarActions = (exportState, renderItems) => <>{groupedActions(exportState, renderItems)}{inlineOperations.length > 0 ? (
        <ButtonGroup className="forge-editable-collection__operation-bar" minimal={false}>
          {inlineOperations.map((operation) => {
            const state = operationState(operation);
            if (!state.visible) return null;
            const command = mutationForOperation(operation, spec.mutation);
            if (command) {
              return <MutationCommand key={operation.id} command={operationCommand(operation, command)}
                context={dataContext} extras={{selectedRows: state.rows, operationId: operation.id}} disabled={state.disabled}/>;
            }
            const disabled = state.disabled;
            const button = (
              <Button
                icon={typeof (operation.icon) === "string" && (operation.icon) ? <Icon name={operation.icon} className="bp6-icon"/> : (operation.icon)}
                aria-label={actionAccessibleName(operation)}
                className={`forge-toolbar-action${actionIconOnly(operation) ? ' is-icon-only' : ''}`}
                intent={operation.intent || undefined}
                disabled={disabled}
                title={operation.tooltip || actionAccessibleName(operation)}
                onClick={() => invoke(operation)}
              >
                {actionIconOnly(operation) ? null : operation.label || operation.id}
              </Button>
            );
            return disabled && operation.tooltip ? (
              <DisabledActionShell key={operation.id} reason={operation.tooltip} label={operation.label || operation.id}>
                {button}
              </DisabledActionShell>
            ) : React.cloneElement(button, {key: operation.id});
          })}
        </ButtonGroup>
      ) : null}</>;
  const toolbarActions = operationToolbar?.menu ? renderToolbarActions
    : primary || inlineOperations.length ? renderToolbarActions() : undefined;
  return (
    <div style={containerSizingStyle(container,sizingMode,{chrome:true})} className={`forge-editable-collection${operationToolbar && themedTable?.presentation === 'list-page' ? ' forge-list-page-review' : ''}`} data-forge-primitive="editableCollection">
      {spec.selectionStatus === true ? (
        <div className="forge-editable-collection__selection-status" role="status" aria-live="polite">
          {selectedRows.length > 0
            ? `${selectedRows.length} ${selectedRows.length === 1 ? 'row' : 'rows'} selected`
            : (spec.selectionPrompt || 'Select a row to enable row actions.')}
        </div>
      ) : null}
      {container.responsiveDataGrid
        ? <ResponsiveDataGrid toolbarActions={toolbarActions} sizingMode={sizingMode} container={{...container, dataSourceRef: ref}} context={dataContext} isActive={isActive}/>
        : <TablePanel toolbarActions={toolbarActions} sizingMode={sizingMode} container={{...container, dataSourceRef: ref}} context={dataContext} isActive={isActive}/>}
      {menuOperations.map(operation => {
        const command = mutationForOperation(operation, spec.mutation);
        if (!command) return null;
        const state = operationState(operation);
        if (!state.visible) return null;
        const selectionIsCurrent = () => {
          const live = operationState(operation);
          return !live.disabled && live.rows.length === state.rows.length
            && live.rows.every((row, index) => row === state.rows[index]);
        };
        return <MutationCommand key={operation.id} command={operationCommand(operation, command)}
          context={dataContext} extras={{selectedRows: state.rows, operationId: operation.id}}
          disabled={state.disabled} onValidate={selectionIsCurrent} triggerOwnsExplanation
          renderTrigger={trigger => <MenuMutationTrigger {...trigger} id={operation.id} register={registerMutationTrigger}/>}/>;
      })}
      {operationToolbar && applyOperation && revertOperation && <TableEditReview
        changeCount={changeCount} phase={reviewPhase} successTarget={drawerFeedbackTarget}
        revertDisabled={operationState(revertOperation).disabled}
        applyDisabled={operationState(applyOperation).disabled}
        onRevert={() => invoke(revertOperation)} onApply={() => invoke(applyOperation)}/>}
    </div>
  );
}
