import Dialog from './Dialog.jsx';
import NativeControlTarget from '../runtime/NativeControlTarget.jsx';
import React, {useEffect, useId, useLayoutEffect, useRef, useMemo, useState} from 'react';
import {Dialog as BlueprintDialog, DialogBody, DialogFooter, Button, Classes, InputGroup} from '@blueprintjs/core';
import LayoutRenderer from './LayoutRenderer';
import DataSource from './DataSource.jsx';
import {TargetingDrawerToolbar, TargetingChoicePostal, TargetingChoicesContext, TargetingDrawerTitleContext, TargetingDrawerToolbarContext} from './TargetingChoiceList.jsx';
import {DrawerTreeChoicesContext} from './TreeBrowser.jsx';
import {isRowSelectionDisabled} from './table/rowSelection.js';
import DataSourceContainer from './WindowContentDataSourceContainer.jsx';
import {dialogDataSourceRefs} from './dialogDataSourceRefs.js';
import MessageBus from './MessageBus.jsx';
import {useSignalEffect, useSignals} from '@preact/signals-react/runtime';
import {dialogHandlers} from "../hooks/index.js";
import {resolveTemplate} from "../utils/index.js";
import { getLogger } from '../utils/logger.js';
import { buildQuickFilterSeed, mergeQuickFilterValue, withoutQuickFilterParameters } from './viewDialogQuickFilters.js';
import {evaluatePlainVisibleWhen, isContainerVisible, trackContainerVisibility, trackVisibleWhen} from './visibleWhen.js';
import {dialogCloseDisabledWhen, isDialogCloseDisabled} from './dialogClose.js';
import {consumeDialogFocusRevision, dialogFocusRevision, dialogFreshFormSeed, shouldFetchDialogOnOpen, shouldInitializeDialogRevision} from './viewDialogFreshState.js';
import MutationCommand, {MutationCommandDialogContext} from './primitives/MutationCommand.jsx';
import {takeReviewedRefreshes} from './primitives/reviewedScope.js';
import DisabledActionShell from './DisabledActionShell.jsx';
import ForgeButton from './Button.jsx';
import {TextInput} from '../packs/blueprint/index.jsx';
import Icon from './Icon.jsx';
import FullScreenPattern from './patterns/FullScreenPattern.jsx';
import {DetailsSettingsDrawerBody} from './patterns/details/DetailsSettingsEditDrawer.jsx';
import {hasContainerClass} from './containerClasses.js';
import {InlineDrawerFooterTarget, TableActionDrawerEditor, useTableActionDrawer} from './table/TableActionDrawer.jsx';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerFooter, listPageDrawerSizes} from './table/ListPageDrawer.jsx';
import {fullScreenFormErrors, fullScreenSectionErrorCount, withFullScreenErrors} from './fullScreenFormValidation.js';
import {DraftFormEditorContext} from './primitives/DraftFormEditorContext.jsx';

export function resolveViewDialogDataSourceContext(context, reference, selectionMode = '') {
    if (!reference || !context?.metadata?.dataSource?.[reference]) return null;
    const reuse = context?.identity?.dataSourceRef === reference
        && (!selectionMode || String(context?.dataSource?.selectionMode || '').trim().toLowerCase() === selectionMode);
    // A supplied definition may still fail authorization or initialization. Let
    // that real failure propagate instead of relabelling it as missing metadata.
    return reuse ? context : context.Context(reference, {selectionMode});
}

export function ViewDialogFooterAction({action, context, disabled = false, onClose, onInvoke, onOperateInvoke, dialogId, onConfirmedClose, onConfirmedFailure, invokeBeforeClose = false, variant, onValidate, commandFeedbackTarget, registerActivation}) {
    const [invoking, setInvoking] = useState(false);
    const invocationPending = useRef(false);
    const mounted = useRef(false);
    useLayoutEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    const activate = (event,strict=false) => {
        if (disabled || invocationPending.current) return false;
        if (onValidate?.() === false) return false;
        const invoke=strict?(onOperateInvoke || onInvoke):onInvoke;
        if (action?.close !== true) return invoke?.(event);
        if (!invokeBeforeClose) return onClose?.();
        invocationPending.current = true;
        const complete = (result) => {
            if (onConfirmedFailure && result?.status === 'failed') {
                if (mounted.current) onConfirmedFailure(result.error);
                return result;
            }
            if (result !== false && result !== null) onClose?.();
            return result;
        };
        const release = () => { invocationPending.current = false; setInvoking(false); };
        try {
            const result = invoke?.(event);
            if (result && typeof result.then === 'function') {
                setInvoking(true);
                return Promise.resolve(result).then(complete, () => false).finally(release);
            }
            const outcome = complete(result);
            release();
            return outcome;
        } catch (_) {
            release();
            return false;
        }
    };
    const activation = useRef(null);
    activation.current = activate;
    useLayoutEffect(() => {
        if (!registerActivation) return;
        return registerActivation({enabled: !disabled && !invoking, invoke: event => activation.current(event, true)});
    }, [registerActivation, disabled, invoking]);
    if (registerActivation) return null;
    if (action?.mutationCommand) {
        return <MutationCommand
            dialogId={dialogId}
            closeOnFailure={action.mutationCommand.failureHandler ? onClose : undefined}
            closeOnSuccess={action.close === true ? (onConfirmedClose ? async canClose => {
                const closed = await onClose?.(canClose);
                if (closed) onConfirmedClose();
                return closed;
            } : onClose) : undefined}
            command={{...action.mutationCommand, commandId: action.mutationCommand.commandId || action.id, label: action.label || action.id, icon: action.icon || action.mutationCommand.icon, hideLabel: action.hideLabel === true, intent: action.intent || action.mutationCommand.intent, tooltip: action.tooltip || action.mutationCommand.tooltip}}
            context={context}
            disabled={disabled}
            onValidate={onValidate}
            statusTarget={commandFeedbackTarget}
            renderTrigger={variant ? ({invoke, disabled: blocked, pending}) => <ForgeButton variant={variant}
                disabled={blocked} loading={pending} onClick={invoke}>{action.label || action.id}</ForgeButton> : undefined}
        />;
    }
    const ActionButton = ForgeButton;
    const actionVariant = variant || (action?.intent === 'danger' ? 'danger' : ['primary','warning','success'].includes(action?.intent) ? 'primary' : action?.close ? 'ghost' : 'secondary');
    const button = <NativeControlTarget context={context} controlId={dialogId?`${dialogId}:${action.id}`:action.id} item={{...action,type:'button'}} disabled={disabled||invoking} actions={{click:({event})=>activate(event,true)}}><ActionButton
        variant={actionVariant}
        intent={action?.intent}
        disabled={disabled || invoking}
        loading={invoking}
        title={action?.tooltip || action?.label || action?.id}
        onClick={activate}
    >{action?.label}</ActionButton></NativeControlTarget>;
    return disabled && action?.tooltip ? (
        <DisabledActionShell reason={action.tooltip} label={action?.label || action?.id || 'Action'}>
            {button}
        </DisabledActionShell>
    ) : button;
}

function normalizeQuickFilterSpecs(dialog) {
    const specs = Array.isArray(dialog?.properties?.quickFilters) && dialog.properties.quickFilters.length > 0
        ? dialog.properties.quickFilters
        : (dialog?.properties?.quickFilter ? [dialog.properties.quickFilter] : []);
    if (specs.length === 0) {
        return [{
            field: 'name',
            placeholder: 'Search…',
            width: 240,
            icon: 'search',
            trigger: 'debounce',
            debounceMs: 220,
        }];
    }
    return specs.map((spec) => ({
        field: String(spec?.field || 'name').trim() || 'name',
        placeholder: String(spec?.placeholder || 'Search…').trim() || 'Search…',
        width: spec?.width,
        icon: spec?.icon,
        className: spec?.className,
        style: spec?.style,
        trigger: spec?.trigger || 'debounce',
        debounceMs: spec?.debounceMs,
    }));
}

const DialogQuickSearch = ({ dsCtx, dialog, quickFilterSpecs, fill = false, toolbar = false, shared = false }) => {
    useSignals();
    const searchable = !(dialog?.properties && dialog.properties.searchable === false);
    if (!searchable || quickFilterSpecs.length === 0) return null;
    const quickSearch = dialog?.properties?.quickSearch || {};
    const timersRef = React.useRef({});
    const alignMap = {
        left: 'flex-start',
        start: 'flex-start',
        center: 'center',
        right: 'flex-end',
        end: 'flex-end',
    };
    const wrapperStyle = {
        display: 'flex',
        justifyContent: 'flex-end',
        marginBottom: 8,
        ...(quickSearch.align ? { justifyContent: alignMap[quickSearch.align] || quickSearch.align } : {}),
        ...(quickSearch.gap ? { gap: quickSearch.gap } : {}),
        ...(quickSearch.style || {}),
        ...(toolbar && { flexWrap: 'wrap', justifyContent: 'flex-end', margin: 0, padding: 0 }),
    };
    const wrapperClassName = [
        quickSearch.className,
    ].filter(Boolean).join(' ');
    const inputStyle = quickSearch.inputStyle || {};

    const [values, setValues] = React.useState(() => {
        const initial = {};
        quickFilterSpecs.forEach((spec) => {
            initial[spec.field] = '';
        });
        return initial;
    });

    React.useEffect(() => {
        return () => {
            Object.values(timersRef.current || {}).forEach((timer) => clearTimeout(timer));
        };
    }, []);

    const dialogInputValue = dsCtx?.signals?.input?.value || {};
    const currentFilterKey = JSON.stringify(dialogInputValue.filter || {});
    useEffect(() => {
        try {
            const next = {};
            quickFilterSpecs.forEach((spec) => {
                next[spec.field] = dialogInputValue?.filter?.[spec.field] == null ? '' : String(dialogInputValue.filter[spec.field]);
            });
            setValues((prev) => {
                const prevKeys = Object.keys(prev || {});
                const nextKeys = Object.keys(next);
                if (prevKeys.length === nextKeys.length && nextKeys.every((key) => prev[key] === next[key])) {
                    return prev;
                }
                return next;
            });
        } catch (_) {}
    // Match the native quick-filter owner: fetch lifecycle updates do not
    // replace a search draft while its debounce is still pending.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentFilterKey, quickFilterSpecs]);

    const applySearch = (field, text, debounceMs = 0) => {
        try {
            const h = dsCtx?.handlers?.dataSource;
            const currentFilter = h?.peekFilter?.() || {};
            const nextFilter = mergeQuickFilterValue(currentFilter, field, text);
            const fetch = () => {
                h?.setFilter?.({ filter: nextFilter });
            };
            if (debounceMs > 0) {
                if (timersRef.current[field]) clearTimeout(timersRef.current[field]);
                timersRef.current[field] = setTimeout(fetch, debounceMs);
            } else {
                if (timersRef.current[field]) clearTimeout(timersRef.current[field]);
                fetch();
            }
        } catch (_) {}
    };

    const updateQuickFilterValue = (spec, rawValue) => {
        const v = rawValue ?? '';
        setValues((prev) => ({ ...prev, [spec.field]: v }));
        const trigger = spec.trigger || quickSearch.trigger || "commit";
        if (trigger === "change" || trigger === "debounce") {
            const debounceMs = trigger === "debounce" ? (spec.debounceMs ?? quickSearch.debounceMs ?? 220) : 0;
            applySearch(spec.field, v, debounceMs);
        }
    };

    const SearchField = shared ? TextInput : InputGroup;
    return (
        <div className={wrapperClassName} style={wrapperStyle}>
            {quickFilterSpecs.map((spec) => (
                <SearchField
                    key={spec.field}
                    leftIcon={typeof (spec.icon || quickSearch.icon || "search") === "string" && (spec.icon || quickSearch.icon || "search") ? <Icon name={spec.icon || quickSearch.icon || "search"} className="bp6-icon"/> : (spec.icon || quickSearch.icon || "search")}
                    placeholder={spec.placeholder}
                    aria-label={spec.placeholder}
                    type={shared ? 'search' : undefined}
                    data-forge-part={shared ? 'input' : undefined}
                    value={values[spec.field] || ''}
                    onChange={value => updateQuickFilterValue(spec, shared ? value : value?.target?.value)}
                    onInput={shared ? undefined : event => updateQuickFilterValue(spec, event?.target?.value)}
                    onBlur={(e) => {
                        const v = e?.target?.value ?? '';
                        const trigger = spec.trigger || quickSearch.trigger || "commit";
                        if (trigger !== "change" && trigger !== "debounce") {
                            applySearch(spec.field, v);
                        }
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            const v = e?.target?.value ?? '';
                            applySearch(spec.field, v);
                        }
                    }}
                    style={{
                        ...inputStyle,
                        ...(quickSearch.inputWidth ? { width: quickSearch.inputWidth } : {}),
                        ...(spec.width ? { width: spec.width } : {}),
                        ...(spec.style || {}),
                        ...(fill && quickFilterSpecs.length === 1 && {width: '100%'}),
                        ...(toolbar && {maxWidth: '100%', minWidth: 0}),
                    }}
                    className={[
                        shared ? 'forge-drawer-search' : 'bp4-small',
                        !shared || quickSearch.inputClassName !== 'bp4-small' ? quickSearch.inputClassName : undefined,
                        spec.className,
                    ].filter(Boolean).join(" ")}
                />
            ))}
        </div>
    );
};

export function resolveDialogSelectionMode(dialog = {}, callerProps = {}) {
    if (callerProps?.multiple === true) return "multi";
    if (callerProps?.multiple === false) return "single";
    const explicitMode = String(
        dialog?.selectionMode
        || dialog?.properties?.selectionMode
        || ""
    ).trim().toLowerCase();
    if (explicitMode === "multi" || explicitMode === "single") {
        return explicitMode;
    }
    const explicitMultiple = dialog?.multiple ?? dialog?.properties?.multiple;
    if (explicitMultiple === true) return "multi";
    if (explicitMultiple === false) return "single";
    return "";
}

function findDrawerFooterOwner(container) {
    if (container?.id && container.draftForm && hasContainerClass(container, 'forge-drawer-footer-form')) {
        return container.id;
    }
    for (const child of container?.containers || []) {
        const owner = findDrawerFooterOwner(child);
        if (owner) return owner;
    }
    return null;
}

const ViewDialog = ({context, dialog, focusRequest = 0, mountedDataSourceRefs, inlineDrawer = false, inlineHost}) => {
    useSignals();
    const [targetingToolbarActions, setTargetingToolbarActions] = useState(null);
    const registerToolbarActions = React.useCallback(actions => {
        setTargetingToolbarActions(actions);
        return () => setTargetingToolbarActions(current => current === actions ? null : current);
    }, []);
    const targeting = inlineHost?.targeting;
    const hasTargetingToolbar = Boolean(targeting && !targeting.postal);
    const targetingChoices = useMemo(() => hasTargetingToolbar
        ? {...targeting, registerToolbarActions}
        : targeting || null, [targeting, hasTargetingToolbar, registerToolbarActions]);
    const titleId = useId();
    const tableActionDrawer = useTableActionDrawer();
    const useDrawer = inlineDrawer || dialog.properties?.presentation === 'action-drawer';
    const footerOwner = !inlineDrawer && useDrawer ? findDrawerFooterOwner(dialog.content) : null;
    const hasDraftFooter = !!footerOwner;
    // A direct DraftForm owns Apply for an otherwise ordinary action drawer.
    const formDrawer = !inlineDrawer && useDrawer && !hasDraftFooter
        && !!dialog.content?.id && !!dialog.content?.draftForm && !dialog.actions?.length;
    const draftDrawer = formDrawer || hasDraftFooter;
    const formOwner = useRef(null);
    const [formFooterTarget, setFormFooterTarget] = useState(null);
    const [formResetTarget, setFormResetTarget] = useState(null);
    const [formEditorState, setFormEditorState] = useState({busy: false, confirmDiscard: ''});
    const [discardPresentation, setDiscardPresentation] = useState(null);
    const formDismissal = useRef(null);
    const [pendingDismissalPresentation, setPendingDismissalPresentation] = useState(null);
    const formStateChanged = React.useCallback(() => {
        const owner = formOwner.current?.current;
        const next = {busy: owner?.busy === true, confirmDiscard: owner?.confirmDiscard || ''};
        setFormEditorState(current => current.busy === next.busy
            && current.confirmDiscard === next.confirmDiscard ? current : next);
    }, []);
    const registerForm = React.useCallback(owner => {
        formOwner.current = owner;
        formStateChanged();
        return () => {
            if (formOwner.current !== owner) return;
            formOwner.current = null;
            formStateChanged();
        };
    }, [formStateChanged]);
    const fullScreenRoot = useRef(null);
    const fullScreenPattern = useRef(null);
    const [commandFeedbackTarget, setCommandFeedbackTarget] = useState(null);
    const invalidFocusRequest = useRef(null);
    const [submitAttempts, setSubmitAttempts] = useState(0);
    const submitAttempted = submitAttempts > 0;
    useLayoutEffect(() => {
        const id = invalidFocusRequest.current;
        if (!id) return;
        invalidFocusRequest.current = null;
        const node = Array.from(fullScreenRoot.current?.querySelectorAll('[data-forge-control-id]') || [])
            .find(element => element.getAttribute('data-forge-control-id') === id);
        const field = node?.matches('input,textarea,select,button') ? node : node?.querySelector('input,textarea,select,button');
        const section = field?.closest('[data-fullscreen-section]');
        if (section) fullScreenPattern.current?.focusSection(section.dataset.fullscreenSection, field);
    });
    const log = getLogger('dialog');
    const {handlers} = context
    const resolvedDataSourceRef = dialog?.dataSourceRef || context?.identity?.dataSourceRef || '';
    const fetchOnOpen = shouldFetchDialogOnOpen(dialog);
    const dialogCallerProps = handlers.dialog.callerProps?.();
    const currentFormPresentation = draftDrawer ? dialogCallerProps ?? dialog : null;
    const formDismissalPending = pendingDismissalPresentation !== null && pendingDismissalPresentation === currentFormPresentation;
    const discardRequested = discardPresentation !== null && discardPresentation === currentFormPresentation;
    const callerProps = dialogCallerProps || {};
    const selectionModeOverride = resolveDialogSelectionMode(dialog, callerProps);

    const events = dialogHandlers(context, dialog)
    const quickFilterConfigKey = useMemo(() => JSON.stringify({
        quickFilter: dialog?.properties?.quickFilter || null,
        quickFilters: dialog?.properties?.quickFilters || [],
    }), [dialog?.properties?.quickFilter, dialog?.properties?.quickFilters]);
    const quickFilterSpecs = useMemo(() => normalizeQuickFilterSpecs(dialog), [quickFilterConfigKey]);

    const dialogOpen = handlers.dialog.isOpen();
    const definitions = context?.metadata?.dataSource;
    const dependencyRefs = useMemo(
        () => dialogOpen ? dialogDataSourceRefs(dialog, definitions, resolvedDataSourceRef, mountedDataSourceRefs) : [],
        [dialogOpen, dialog, definitions, resolvedDataSourceRef, mountedDataSourceRefs]
    );
    const focusClassName = `forge-dialog-focus-${String(context?.identity?.windowId || 'window').replace(/[^a-zA-Z0-9_-]/g, '-')}-${String(dialog?.id || 'dialog').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const previousOpenRef = useRef(false);
    const pendingOpenRead = useRef(false);
    const focusOwner = context?.signals?.windowControl || context?.windowState || context;
    // The datasource can mount on either side of the parent's open effect.
    // A fresh open owns its read until dispatch. An already-open remount
    // still recovers a read interrupted by the previous datasource instance.
    const hasScheduledOpenRead = () => fetchOnOpen && dialogOpen && (
        pendingOpenRead.current || (!previousOpenRef.current &&
            shouldInitializeDialogRevision(focusRequest, dialogFocusRevision(focusOwner, dialog?.id)))
    );
    // WindowContent removes closed dialogs, so a close can unmount this view
    // before the open-state effect observes the transition.
    const closeEventRef = useRef(null);
    closeEventRef.current = () => {
        if (previousOpenRef.current && !handlers.dialog.isOpen()) {
            previousOpenRef.current = false;
            if (events.onClose.isDefined()) events.onClose.execute({context, dialog});
        }
    };
    useEffect(() => () => closeEventRef.current?.(), []);
    useEffect(() => {
        if (!dialogOpen || Number(focusRequest || 0) <= 0 || typeof document === 'undefined') return;
        const timer = setTimeout(() => {
            const root = document.querySelector(`.${focusClassName}`);
            const target = root?.querySelector('input, textarea, select, button, [tabindex]:not([tabindex="-1"])') || root;
            try { target?.focus?.(); } catch (_) {}
        }, 0);
        return () => clearTimeout(timer);
    }, [dialogOpen, focusClassName, focusRequest]);
    useEffect(() => {
        if (resolvedDataSourceRef && !context?.metadata?.dataSource?.[resolvedDataSourceRef]) {
            previousOpenRef.current = false;
            return;
        }
        const isDialogOpen = dialogOpen;
        const wasOpen = previousOpenRef.current;
        log.debug('open effect', { isDialogOpen, wasOpen, dsRef: resolvedDataSourceRef });
        if (isDialogOpen) {
            const previousRevision = consumeDialogFocusRevision(focusOwner, dialog?.id, focusRequest);
            if (wasOpen || !shouldInitializeDialogRevision(focusRequest, previousRevision)) {
                // Focusing or remounting the open dialog retains its page, filters and in-flight read.
                previousOpenRef.current = true;
                return;
            }
            const dialogContext = (() => {
                try {
                    return resolvedDataSourceRef
                        ? context?.Context?.(resolvedDataSourceRef, selectionModeOverride ? { selectionMode: selectionModeOverride } : {})
                        : null;
                } catch (_) {
                    return null;
                }
            })();
            const dialogDataSourceHandlers = dialogContext?.handlers?.dataSource;
            let initialFilter = {};
            try {
                const args = handlers.dialog.callerArgs();
                const callerProps = handlers.dialog.callerProps?.() || {};
                const explicitParameters = (callerProps?.parameters && typeof callerProps.parameters === 'object')
                    ? callerProps.parameters
                    : {};
                const dsRef = resolvedDataSourceRef;
                let params = {};
                if (Object.keys(explicitParameters).length > 0) {
                    params = explicitParameters;
                } else if (args && typeof args === 'object') {
                    const scoped = (dsRef && args[dsRef]) ? args[dsRef] : args;
                    const inputObj = (scoped && typeof scoped === 'object') ? (scoped.input || scoped) : {};
                    params = (inputObj && typeof inputObj === 'object') ? (inputObj.parameters || inputObj) : {};
                }
                // Lookup bindings resolve into datasource-scoped parameters.
                // Seed the editable filter from the same unwrapped caller input
                // before removing its fields from the fixed parameters.
                const nextFilter = buildQuickFilterSeed(params, quickFilterSpecs);
                initialFilter = nextFilter;
                params = withoutQuickFilterParameters(params, quickFilterSpecs);
                const current = dialogDataSourceHandlers?.peekInput?.() || {};
                const nextArgsStr = JSON.stringify(args || {});
                const prevArgsStr = JSON.stringify((current.args || {}));
                const nextParamsStr = JSON.stringify(params || {});
                const prevParamsStr = JSON.stringify((current.parameters || {}));
                const nextFilterStr = JSON.stringify(nextFilter || {});
                const prevFilterStr = JSON.stringify((current.filter || {}));
                const inputChanged = nextArgsStr !== prevArgsStr || nextParamsStr !== prevParamsStr || nextFilterStr !== prevFilterStr;
                // Responsive metadata can remount an already-open dialog and make
                // caller input look newly bound. A datasource that explicitly
                // preserves dialog state must not lose its live form merely
                // because that remount changed the input identity; its owning
                // open action remains responsible for any intentional reset.
                if (fetchOnOpen) {
                    try {
                        const formSeed = dialogFreshFormSeed(
                            dialogContext?.dataSource,
                            dialogContext?.signals?.collection?.peek?.() || [],
                        );
                        dialogDataSourceHandlers?.resetSelection?.();
                        dialogDataSourceHandlers?.setCollection?.([]);
                        dialogDataSourceHandlers?.setFormData?.({values: formSeed});
                        // A fresh dialog instance starts at the first page. Do
                        // not use setPage here: it schedules a read before the
                        // caller's new parameters and filter have been bound.
                        // Nested content can fetch on mount before the deferred
                        // read, so install the fresh filter in this same reset.
                        if (dialogContext?.signals?.input) {
                            const input = dialogContext.signals.input;
                            input.value = {...input.peek(), filter: nextFilter, page: 1, fetch: false, refresh: false};
                        }
                        if (dialogContext?.signals?.collectionInfo) {
                            dialogContext.signals.collectionInfo.value = {};
                        }
                    } catch (e) {
                        log.warn('reset dialog dataSource state error', { error: String(e?.message || e) });
                    }
                }
                // Only set when changed to avoid signal cycles
                if (nextArgsStr !== prevArgsStr) {
                    log.debug('setInputArgs', { nextArgs: args, prevArgs: current.args || {} });
                    dialogDataSourceHandlers?.setInputArgs?.(args);
                }

                // Seed DS input parameters from dialog args so dataSource.parameters
                // (path/query deps) resolve correctly on first fetch.
                try {
                    if (prevParamsStr !== nextParamsStr) {
                        log.debug('setInputParameters', { ds: dsRef, params, prev: current.parameters || {} });
                        dialogDataSourceHandlers?.setInputParameters?.(params);
                    }
                } catch (e) {
                    log.warn('setInputParameters error', { error: String(e?.message || e) });
                }
            } catch (e) {
                log.warn('setInputArgs error', { error: String(e?.message || e) });
            }
            // Trigger initial fetch using DS helper (deferred to avoid reactive cycle)
            try {
                if (!fetchOnOpen) {
                    previousOpenRef.current = isDialogOpen;
                    if (events.onOpen.isDefined()) {
                        events.onOpen.execute({ context, dialog });
                    }
                    return;
                }
                pendingOpenRead.current = true;
                setTimeout(() => {
                    pendingOpenRead.current = false;
                    if (!handlers.dialog.isOpen()) return;
                    try {
                        const dsC = resolvedDataSourceRef
                            ? context?.Context?.(resolvedDataSourceRef, selectionModeOverride ? { selectionMode: selectionModeOverride } : {})
                            : null;
                        const dsHandlers = dsC?.handlers?.dataSource;
                        const inSig = dsC?.signals?.input;
                        const args = (inSig?.peek?.() || {}).args || {};
                        const callerProps = handlers.dialog.callerProps?.() || {};
                        const explicitParameters = (callerProps?.parameters && typeof callerProps.parameters === 'object')
                            ? callerProps.parameters
                            : {};
                        // Reuse the synchronous seed so a nested table and the
                        // deferred read use exactly the same initial filter.
                        const filter = initialFilter;
                        console.debug(
                            '[lookup-dialog][seed]',
                            JSON.stringify({
                                dialogId: dialog?.id,
                                dataSourceRef: resolvedDataSourceRef,
                                args,
                                explicitParameters,
                                filter,
                            })
                        );
                        log.debug('deferred fetch', { filter, args });
                        dsHandlers?.setInactive?.(false);
                        dsHandlers?.fetchCollection?.({filter, replaceFilter: true, cache: {bypassCache: true}});
                    } catch (err) {
                        log.warn('deferred fetch error', { error: String(err?.message || err) });
                    }
                }, 0);
            } catch (e) {
                log.warn('schedule fetch on open error', { error: String(e?.message || e) });
            }
            if (events.onOpen.isDefined()) {
                events.onOpen.execute({ context, dialog });
            }
        } else if (wasOpen && !isDialogOpen && events.onClose.isDefined()) {
            events.onClose.execute({ context, dialog });
        }
        previousOpenRef.current = isDialogOpen;
    }, [dialogOpen, handlers, resolvedDataSourceRef, selectionModeOverride, context, dialog, events, quickFilterSpecs, fetchOnOpen, focusRequest, log]);

    React.useEffect(()=>{
        context.services?.hostWindow?.setDialogOpen?.(dialog.id,Boolean(dialogOpen));
        return ()=>context.services?.hostWindow?.setDialogOpen?.(dialog.id,false);
    },[context,dialog.id,dialogOpen]);

    const handleClose = (canClose = () => true, actionId, beforeClose) => {
        if (isDialogCloseDisabled(dialog, dsCtx)) return false;
        const presentation = handlers.dialog.callerProps?.();
        const close = () => {
            if (typeof canClose === 'function' && !canClose()) return false;
            if ((inlineDrawer || actionId || beforeClose) && (!handlers.dialog.isOpen() || handlers.dialog.callerProps?.() !== presentation)) return false;
            if (beforeClose?.() === false) return false;
            const refreshes = actionId ? takeReviewedRefreshes(presentation, actionId) : [];
            // This path has already dispatched onClose. Programmatic closes
            // still use the open-state transition or unmount effect.
            previousOpenRef.current = false;
            handlers.dialog.close();
            for (const refresh of refreshes) {
                refresh().catch(error => log.warn('deferred refresh failed', {code: error?.code, status: error?.status}));
            }
            return true;
        };
        if (!events.onClose.isDefined()) return close();
        const result = events.onClose.execute({context: dsCtx, dialog});
        if (result && typeof result.then === 'function') return result.then(value => value === false || value === null ? false : close());
        return result === false || result === null ? false : close();
    };

    // An unresolved local definition omits this dialog without an end-user
    // warning or action buttons accidentally bound to its parent datasource.
    const dsCtx = resolveViewDialogDataSourceContext(context, resolvedDataSourceRef, selectionModeOverride);
    const missingDataSourceDefinition = !!resolvedDataSourceRef && !context?.metadata?.dataSource?.[resolvedDataSourceRef];
    if (missingDataSourceDefinition) log.debug('Omitted dialog with unresolved datasource reference', {dialogId: dialog?.id, dataSourceRef: resolvedDataSourceRef});

    if (dsCtx?.dataSource && selectionModeOverride) {
        dsCtx.dataSource.selectionMode = selectionModeOverride;
    }

    useSignalEffect(() => {
        if (!dialogOpen || !dsCtx?.signals?.selection || !selectionModeOverride) {
            return;
        }
        const current = dsCtx.signals.selection.value || {};
        if (selectionModeOverride === 'multi') {
            if (!Array.isArray(current.selection)) {
                dsCtx.signals.selection.value = { selection: [] };
            }
            return;
        }
        if (Array.isArray(current.selection)) {
            dsCtx.signals.selection.value = { selected: null, rowIndex: -1 };
        }
    });

    useSignalEffect(() => {
        if (!dialogOpen || !dsCtx?.handlers?.dataSource || !dsCtx?.signals?.collection || !dsCtx?.signals?.selection) {
            return;
        }
        const selectionMode = selectionModeOverride || String(dsCtx?.dataSource?.selectionMode || "").trim().toLowerCase() || "single";
        if (selectionMode === "multi" || selectionMode === "none") {
            return;
        }
        const collection = Array.isArray(dsCtx.signals.collection.value) ? dsCtx.signals.collection.value : [];
        const currentSelection = dsCtx.signals.selection.value || {};
        if (collection.length !== 1) {
            return;
        }
        if (currentSelection?.selected && (currentSelection?.rowIndex ?? -1) >= 0) {
            return;
        }
        dsCtx.handlers.dataSource.setSelected?.({ selected: collection[0], rowIndex: 0 });
    });

    // Selection state to drive default footer button enablement (reactive)
    const selectionValue = dsCtx?.signals?.selection?.value;
    const canSelect = !!(selectionValue && (selectionValue.selected || (Array.isArray(selectionValue.selection) && selectionValue.selection.length > 0)));
    const closeDisabledWhen = dialogCloseDisabledWhen(dialog);
    trackVisibleWhen(closeDisabledWhen, dsCtx);
    const closeDisabled = isDialogCloseDisabled(dialog, dsCtx) || (draftDrawer && (formEditorState.busy || formDismissalPending));
    const inlineApply = inlineHost?.registerApply;
    const defaultApply = useRef(null);
    defaultApply.current = () => handlers.dialog.commit?.({context: dsCtx});
    useLayoutEffect(() => {
        if (!inlineApply || !dialogOpen || missingDataSourceDefinition || dialog.actions?.length) return;
        return inlineApply({enabled: canSelect, invoke: () => defaultApply.current()});
    }, [inlineApply, dialogOpen, missingDataSourceDefinition, dialog.actions?.length, canSelect]);
    const validateInlineSelection = inlineHost?.registerValidation;
    const inlineValidation = useRef(null);
    inlineValidation.current = async (stage, event, seed) => {
        const source = dsCtx.handlers.dataSource;
        const parameters = source.peekInput().parameters;
        const originalForm = source.getFormData();
        try {
            if (seed) source.setInputParameters({...parameters, Draft: seed});
            stage();
            const action = dialog.actions?.find(candidate => candidate.intent === 'primary' && !candidate.mutationCommand);
            if (!action) return defaultApply.current();
            if ((action.visibleWhen && !evaluatePlainVisibleWhen(action.visibleWhen, dsCtx))
                || action.disabled === true || (action.disabledWhen && evaluatePlainVisibleWhen(action.disabledWhen, dsCtx))) {
                return false;
            }
            return await events.actions?.[action.id]?.onClick?.executeStrict?.({event, action: action.id, context: dsCtx});
        } finally {
            if (seed && source.peekInput().parameters?.Draft === seed) source.setInputParameters(parameters);
            if (originalForm) source.setEditedFormData({values: originalForm});
        }
    };
    useLayoutEffect(() => {
        if (!validateInlineSelection || !dialogOpen || missingDataSourceDefinition) return;
        return validateInlineSelection((stage, event, seed) => inlineValidation.current(stage, event, seed));
    }, [validateInlineSelection, dialogOpen, missingDataSourceDefinition]);
    const inlineClose = useRef(null);
    inlineClose.current = handleClose;
    useLayoutEffect(() => {
        if (!dialogOpen || missingDataSourceDefinition) return;
        return inlineHost?.registerClose?.(() => inlineClose.current(), closeDisabled, handlers.dialog.isOpen);
    }, [inlineHost, closeDisabled, dialogOpen, missingDataSourceDefinition]);

    if (!dialogOpen || missingDataSourceDefinition) {
        return null;
    }



    const input = handlers.dataSource.peekInput()

    const title = resolveTemplate(dialog.title, {input})

    const {style={}} = dialog
    const dialogStyle = {...style};
    const dialogClassName = [
        "forge-view-dialog",
        focusClassName,
        selectionModeOverride ? "forge-lookup-dialog" : "",
        dialog.className,
        dialog?.properties?.className,
    ].filter(Boolean).join(" ");
    const bodyClassName = dialog?.properties?.bodyClassName;
    const bodyStyle = dialog?.properties?.bodyStyle;
    const contentClassName = dialog?.properties?.contentClassName;
    const contentStyle = dialog?.properties?.contentStyle;
    const discardAndClose = () => {
        const owner = formOwner.current;
        const presentation = handlers.dialog.callerProps?.() ?? dialog;
        if (formDismissal.current?.presentation === presentation || owner?.current?.busy || isDialogCloseDisabled(dialog, dsCtx)) return false;
        const pending = {presentation};
        formDismissal.current = pending;
        setPendingDismissalPresentation(presentation);
        const release = () => {
            if (formDismissal.current !== pending) return;
            formDismissal.current = null;
            setPendingDismissalPresentation(null);
        };
        try {
            const result = handleClose(() => true, undefined, () => {
                if (formOwner.current !== owner || owner?.current?.busy || isDialogCloseDisabled(dialog, dsCtx)) return false;
                return !owner?.current?.dirty || owner.current.reset();
            });
            if (result && typeof result.then === 'function') return result.catch(() => false).finally(release);
            release();
            return result;
        } catch (_) {
            release();
            return false;
        }
    };
    const requestFormClose = () => {
        if (closeDisabled || formDismissal.current?.presentation === currentFormPresentation || formOwner.current?.current?.busy) return false;
        if (discardRequested) {
            setDiscardPresentation(null);
            return false;
        }
        if (formOwner.current?.current?.dirty && formOwner.current.current.confirmDiscard) {
            setDiscardPresentation(currentFormPresentation);
            return false;
        }
        return discardAndClose();
    };
    const discardFooter = <>
        <span role="alert">{formEditorState.confirmDiscard}</span>
        <ForgeButton variant="ghost" onClick={() => setDiscardPresentation(null)}>Keep editing</ForgeButton>
        <ForgeButton variant="primary" disabled={closeDisabled} onClick={() => {
            setDiscardPresentation(null);
            return discardAndClose();
        }}>Discard changes</ForgeButton>
    </>;
    const formFooter = discardRequested ? discardFooter : <>
        <NativeControlTarget context={dsCtx} controlId={`${dialog.id}:cancel`} item={{type: 'button'}}
            disabled={closeDisabled} actions={{click: requestFormClose}}>
            <ForgeButton variant="ghost" disabled={closeDisabled} onClick={requestFormClose}>Cancel</ForgeButton>
        </NativeControlTarget>
        <div className="forge-drawer-draft-actions" ref={setFormFooterTarget}/>
    </>;
    // Build footer actions: prefer metadata actions; otherwise provide defaults
    const targetingDrawer = useDrawer && hasContainerClass({className: contentClassName}, 'forge-targeting-choices');
    const renderFooterActions = () => {
        if (dialog.actions && Array.isArray(dialog.actions) && dialog.actions.length > 0) return undefined; // keep metadata-driven buttons
        return (
            <>
                <NativeControlTarget context={dsCtx} controlId={`${dialog.id}:cancel`} item={{type:'button'}} disabled={closeDisabled} actions={{click:handleClose}}><ForgeButton variant={targetingDrawer ? 'secondary' : 'ghost'} disabled={closeDisabled} onClick={handleClose}>Cancel</ForgeButton></NativeControlTarget>
                <NativeControlTarget context={dsCtx} controlId={`${dialog.id}:select`} item={{type:'button'}} disabled={!canSelect} actions={{click:()=>context.handlers.dialog.commit?.({context:dsCtx})}}><ForgeButton variant="primary" disabled={!canSelect} onClick={() => context.handlers.dialog.commit?.({ context: dsCtx })}>Select</ForgeButton></NativeControlTarget>
            </>
        );
    };

    const visibleDialogActions = Array.isArray(dialog.actions)
        ? dialog.actions.filter((action) => {
            trackVisibleWhen(action?.visibleWhen, dsCtx);
            return !action?.visibleWhen || evaluatePlainVisibleWhen(action.visibleWhen, dsCtx);
        })
        : [];

    const dialogActionDisabled = (action) => {
        trackVisibleWhen(action?.disabledWhen, dsCtx);
        return action?.disabled === true
            || (!!action?.disabledWhen && evaluatePlainVisibleWhen(action.disabledWhen, dsCtx));
    };

    const inlineAccept = inlineApply && !validateInlineSelection && visibleDialogActions.find(action => action.intent === 'primary' && !action.mutationCommand);
    const inlineRequiresSelection = inlineAccept && events.actions?.[inlineAccept.id]?.onClick?.handlerName?.() === 'dialog.commit';
    const fullScreen = dialogClassName.split(/\s+/).includes('forge-fullscreen-dialog');
    const formErrors = fullScreen && submitAttempted ? fullScreenFormErrors(dialog.content, dsCtx) : {};
    const validateFullScreen = () => {
        const errors = fullScreenFormErrors(dialog.content, dsCtx);
        invalidFocusRequest.current = Object.keys(errors)[0] || null;
        setSubmitAttempts(value => value + 1);
        return !invalidFocusRequest.current;
    };
    const sourceMounts = dsCtx && <>
        <DataSource context={dsCtx} hasScheduledFetch={hasScheduledOpenRead}/>
        <MessageBus context={dsCtx}/>
        {dependencyRefs.map(ref => <DataSourceContainer key={ref} windowContext={dsCtx} dsKey={ref} suppressAutomaticFetch/>)}
    </>;
    const nativeTargetingToolbar = !inlineHost && targetingDrawer &&
        dialog.properties?.searchable !== false && quickFilterSpecs.length > 0;
    const resetItems = (dialog.content?.items || []).filter(item => item.type === 'button' &&
        item.on?.some(event => event.event === 'onClick' && event.handler === 'dataSource.resetSelection'));
    const [resetItem] = resetItems;
    const plainReset = resetItems.length === 1 && resetItem.on.length === 1 &&
        Object.keys(resetItem.on[0]).length === 2 &&
        Object.keys(resetItem).every(key => ['id', 'type', 'label', 'disabledWhen', 'on'].includes(key)) &&
        resetItem.disabledWhen?.source === 'selection' && resetItem.disabledWhen.field === 'selection' &&
        resetItem.disabledWhen.empty === true && Object.keys(resetItem.disabledWhen).length === 3;
    const replaceReset = nativeTargetingToolbar && dialog.content?.treeBrowser &&
        !dialog.content.treeBrowser.lazyExpand && plainReset;
    const nativeTargetingControls = targetingDrawer && !inlineHost ? {
        register: nativeTargetingToolbar ? registerToolbarActions : null,
        canClear: !resetItems.length || replaceReset,
    } : null;
    const singleTargetingCatalog = nativeTargetingToolbar && dialog.content?.table?.presentation === 'catalog' &&
        dialog.selectionMode === 'single';
    const catalogRows = singleTargetingCatalog ? dsCtx?.signals?.collection?.value || [] : [];
    const catalogControl = singleTargetingCatalog ? dsCtx?.signals?.control?.value : null;
    const selectionGuard = dialog.content?.table?.columns?.find(column => column.multiSelect)?.selectionDisabledWhen;
    // The single-choice dialog automatically selects its sole result.
    const canClearCatalog = canSelect && catalogRows.length > 1 &&
        !catalogControl?.loading && !catalogControl?.stale && !catalogControl?.error &&
        catalogRows.some(row => !isRowSelectionDisabled(selectionGuard, row, dsCtx) &&
            dsCtx.handlers.dataSource.isSelected?.({row}));
    const nativeToolbarActions = singleTargetingCatalog ? {
        clear: canClearCatalog ? dsCtx.handlers.dataSource.resetSelection : undefined,
    } : targetingToolbarActions;
    const quickSearch = <DialogQuickSearch dsCtx={dsCtx} dialog={dialog} quickFilterSpecs={quickFilterSpecs}
        fill={Boolean(inlineApply) || targetingDrawer} toolbar={hasTargetingToolbar || nativeTargetingToolbar}
        shared={hasTargetingToolbar || targetingDrawer}/>;
    const closeFooter = (action, canClose) => {
        if (hasDraftFooter && action.close && !action.mutationCommand) return requestFormClose();
        const close = () => handleClose(canClose, action.id);
        if (inlineDrawer && action.close && !action.mutationCommand && action.id
            && action.id === dialog.properties?.drawerDismissAction && tableActionDrawer?.dismissEditor) {
            return tableActionDrawer.dismissEditor(close);
        }
        return close();
    };
    const footerActions = inlineApply ? (inlineAccept ? [inlineAccept] : []) : visibleDialogActions;
    const footer = formDrawer ? formFooter : dialog.actions?.length ? footerActions.map(action => (
        <ViewDialogFooterAction key={action.id} action={action} dialogId={dialog.id} context={dsCtx}
            variant={fullScreen || useDrawer || inlineHost
                ? (action.intent === 'primary' || (useDrawer && action.intent === 'danger') ? action.intent
                    : targetingDrawer && action.id === 'cancel' ? 'secondary' : 'ghost')
                : undefined}
            commandFeedbackTarget={fullScreen ? commandFeedbackTarget : undefined}
            registerActivation={action === inlineAccept ? inlineApply : undefined}
            onValidate={fullScreen && action.intent === 'primary' && (!action.close || action.mutationCommand) ? validateFullScreen : undefined}
            onOperateInvoke={event => events.actions?.[action.id]?.onClick?.executeStrict?.({event, action: action.id, context: dsCtx})}
            disabled={dialogActionDisabled(action) || (hasDraftFooter && action.close && closeDisabled)
                || (action === inlineAccept && inlineRequiresSelection && !canSelect)}
            onClose={canClose => closeFooter(action, canClose)}
            onConfirmedClose={inlineDrawer ? tableActionDrawer?.showSuccess : undefined}
            onConfirmedFailure={inlineDrawer && action.intent === 'primary' ? tableActionDrawer?.showFailure : undefined}
            invokeBeforeClose={events.actions?.[action.id]?.onClick?.isDefined?.() === true}
            onInvoke={event => events.actions[action.id]?.onClick?.execute({event, action: action.id, context: dsCtx})}/>
    )) : hasDraftFooter || inlineApply ? null : renderFooterActions();
    const content = {
        dataSourceRef: resolvedDataSourceRef,
        ...dialog.content,
        // Only replace the button when the toolbar can preserve its exact
        // native action and the selection-empty guard.
        ...(replaceReset && {items: dialog.content.items.filter(item => item !== resetItem)}),
        // The open effect binds the caller arguments before reading this
        // source. Distinct child sources retain their own fetch behavior.
        ...(fetchOnOpen && (!dialog.content?.dataSourceRef || dialog.content.dataSourceRef === resolvedDataSourceRef)
            ? {fetchData: false} : {}),
    };
    const renderContent = container => <div className={contentClassName} style={contentStyle}>
        <MutationCommandDialogContext.Provider value={dialog.id}>
            <TargetingDrawerTitleContext.Provider value={targetingDrawer ? title : null}>
                <TargetingDrawerToolbarContext.Provider value={nativeTargetingControls}>
                    <DrawerTreeChoicesContext.Provider value={inlineApply ? inlineHost.direction : null}>
                        <LayoutRenderer context={dsCtx} container={container} sizingMode="content"/>
                    </DrawerTreeChoicesContext.Provider>
                </TargetingDrawerToolbarContext.Provider>
            </TargetingDrawerTitleContext.Provider>
        </MutationCommandDialogContext.Provider>
    </div>;
    if (inlineHost) return <>
        <ListPageDrawerBody className={[focusClassName, dialogClassName, bodyClassName].filter(Boolean).join(' ')}
            style={bodyStyle} tabIndex={-1}>
            {sourceMounts}
            {hasTargetingToolbar ? <TargetingDrawerToolbar actions={targetingToolbarActions}
                search={dialog.properties?.searchable !== false && quickFilterSpecs.length > 0 ? quickSearch : null}/>
                : quickSearch}
            <TargetingChoicesContext.Provider value={targetingChoices}>
                {inlineHost.targeting?.postal ? <TargetingChoicePostal choices={inlineHost.targeting} context={dsCtx} dialog={dialog}/>
                    : renderContent(content)}
            </TargetingChoicesContext.Provider>
        </ListPageDrawerBody>
        {inlineApply ? footer : <ListPageDrawerFooter actions={footer}/>}
    </>;

    const grouped = !dialog.content?.items?.length && dialog.content?.containers?.length > 0;
    if (fullScreen && grouped) trackContainerVisibility(content, dsCtx);
    const renderSections = fullScreen && (!grouped || isContainerVisible(content, dsCtx));
    const sections = renderSections ? (grouped ? dialog.content.containers : [content]).filter(section => {
        trackContainerVisibility(section, dsCtx);
        return isContainerVisible(section, dsCtx);
    }).map(section => ({
        id: section.id,
        title: section.title || title,
        errorCount: fullScreenSectionErrorCount(section, formErrors),
        content: renderContent({
            dataSourceRef: content.dataSourceRef,
            ...withFullScreenErrors(section, formErrors, message => <span className="forge-fullscreen-field-feedback">
                <Icon name="lucide:triangle-alert"/><span>{message}</span>
            </span>),
            title: undefined,
            section: undefined,
            ...(grouped ? {fetchData: false} : {}),
        }),
    })) : [];

    if (useDrawer) {
        const settingsDrawer = !inlineDrawer && hasContainerClass({className: bodyClassName}, 'forge-details-drawer-body');
        const fields = <>{sourceMounts}
            {nativeTargetingToolbar ? <TargetingDrawerToolbar actions={nativeToolbarActions} search={quickSearch}/> : quickSearch}
            {renderContent(content)}
        </>;
        const drawerContent = <>
            {settingsDrawer ? <DetailsSettingsDrawerBody>{fields}</DetailsSettingsDrawerBody> :
                <ListPageDrawerBody>
                    <div className={`forge-drawer-scroll ${inlineDrawer ? focusClassName : ''}`.trimEnd()}>{fields}</div>
                </ListPageDrawerBody>}
            <ListPageDrawerFooter actions={inlineDrawer ? <>{footer}<InlineDrawerFooterTarget/></> :
                hasDraftFooter ? (discardRequested ? discardFooter : <>
                    <div className="forge-drawer-draft-leading" ref={setFormResetTarget}/>
                    {footer}
                    <div className="forge-drawer-draft-actions" ref={setFormFooterTarget}/>
                </>) : footer}/>
        </>;
        if (inlineDrawer) return <TableActionDrawerEditor close={handleClose} closeDisabled={closeDisabled} dialogId={dialog.id}>
            {drawerContent}
        </TableActionDrawerEditor>;
        const standalone = <ListPageDrawer isOpen onClose={draftDrawer ? requestFormClose : () => handleClose()} title={title} accessibleTitle={title}
            isCloseButtonShown={!closeDisabled} canEscapeKeyClose={!closeDisabled} canOutsideClickClose={!closeDisabled}
            size={Object.hasOwn(listPageDrawerSizes, dialog.properties?.drawerSize)
                ? listPageDrawerSizes[dialog.properties.drawerSize] : listPageDrawerSizes.compact}
            className={settingsDrawer ? `${focusClassName} forge-details-drawer` : focusClassName} portalClassName={dialog.properties?.portalClassName}>
            {drawerContent}
        </ListPageDrawer>;
        if (hasDraftFooter) return <DraftFormEditorContext.Provider value={{kind: 'footer', ownerId: footerOwner,
            resetTarget: formResetTarget, footerTarget: formFooterTarget, registerForm, formStateChanged,
            disabled: formDismissalPending}}>{standalone}</DraftFormEditorContext.Provider>;
        return formDrawer ? <DraftFormEditorContext.Provider value={{kind: 'form', ownerId: content.id,
            footerTarget: formFooterTarget, dialogId: dialog.id, registerForm, formStateChanged,
            disabled: formDismissalPending,
            closeOnSuccess: canClose => handleClose(canClose)}}>{standalone}</DraftFormEditorContext.Provider> : standalone;
    }

    const DialogFrame = fullScreen ? BlueprintDialog : Dialog;
    // Blueprint dismisses portaled menus from its native document mousedown listener.
    return <div>
        <DialogFrame isOpen={dialogOpen} onClose={handleClose}
            title={fullScreen ? undefined : title}
            aria-labelledby={fullScreen ? titleId : undefined}
            isCloseButtonShown={fullScreen ? undefined : !closeDisabled}
            canEscapeKeyClose={!closeDisabled}
            canOutsideClickClose={!closeDisabled}
            className={dialogClassName || undefined}
            transitionDuration={fullScreen ? 0 : undefined}
            portalClassName={dialog?.properties?.portalClassName || undefined}
            style={dialogStyle}>
            {fullScreen ? <>
                {sourceMounts}
                <FullScreenPattern ref={fullScreenPattern} rootRef={fullScreenRoot}
                    data-validation-attempted={String(submitAttempted)} title={title} titleId={titleId}
                    onClose={handleClose} closeDisabled={closeDisabled} beforeSections={<>
                        {quickSearch}
                        <div className="forge-fullscreen-command-feedback" ref={setCommandFeedbackTarget}/>
                    </>}
                    sections={sections} footer={footer}/>
            </> : <>
                <DialogBody className={bodyClassName} style={bodyStyle}>
                    {sourceMounts}
                    {quickSearch}
                    {renderContent(content)}
                </DialogBody>
                <DialogFooter actions={footer}/>
            </>}
        </DialogFrame>
    </div>;
};

export default ViewDialog;
