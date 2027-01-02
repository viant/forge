import {typographyProps} from '../components/Typography.jsx';
import MissingDataSourceBoundary from '../components/MissingDataSourceBoundary.jsx';
/* -------------------------------------------------------------------------
 * WidgetRenderer – generic control renderer (Phase 1 placeholder)
 * -------------------------------------------------------------------------
 * 1. Determine widget key via explicit item.widget → classifier().
 * 2. Resolve widget factory from registry.
 * 3. Build props using binding helpers (state adapter, event adapter, etc.).
 * 4. Render within ControlWrapper for label / span.
 * ---------------------------------------------------------------------- */

import React from 'react';
import {Tooltip} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';

import {classify} from './widgetClassifier.js';
import {getWidgetEntry} from './widgetRegistry.jsx';
import {getEventAdapter, resolveStateAdapter, runDynamicEvaluators,} from './binding.js';
import {resolveSelector} from '../utils/selector.js';
import { resolveLinkTarget } from '../utils/linkTarget.js';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from '../components/visibleWhen.js';
import {resolveDynamicDataSourceRef} from './dataSourceRef.js';
import {resolveRequiredControlState, usesResolvedRequiredPastel} from './requiredControlState.js';
import MutationCommand from '../components/primitives/MutationCommand.jsx';
import {resolveControlOptions} from './optionFilter.js';

import ControlWrapper from './ControlWrapper.jsx';
import {lazyOptionsState, requestLazyOptions} from './optionsFetch.js';

export {resolveDataSourceOptions} from './optionFilter.js';

// Shared read/activation surfaces use the same legacy visibility evaluation as
// the control itself. In particular, unavailable legacy callbacks stay lenient.
function isWidgetVisible(item, context, value) {
    [item?.visibleWhen, item?.hiddenWhen].forEach(condition => trackVisibleWhen(condition, context));
    let visible = runDynamicEvaluators('onVisible', {item, context, value});
    if (visible === undefined && Array.isArray(item?.on)) {
        try {
            const execution = item.on.find(entry => entry?.event === 'onVisible');
            const handler = execution && context?.lookupHandler?.(execution.handler);
            if (typeof handler === 'function') {
                const result = handler({item, context, value});
                if (typeof result === 'boolean') visible = result;
            }
        } catch (_) { /* Preserve the native control's legacy behavior. */ }
    }
    if (visible === undefined) visible = item?.visibleWhen
        ? evaluatePlainVisibleWhen(item.visibleWhen, context) : undefined;
    if (item?.hiddenWhen && evaluatePlainVisibleWhen(item.hiddenWhen, context)) visible = false;
    return visible !== false;
}

export function resolveWidgetPresentation({
    item,
    context = {},
    container = {},
    events: externalEvents = {}, // from useControlEvents
    stateEvents = {},
    state = undefined, // optional override pair {get,set}
}) {
    if (!item) return null;

    const resolveItemBoundValue = (ctx, currentItem) => {
        if (!currentItem?.dataField) return undefined;
        const scope = String(currentItem?.scope || 'form').trim().toLowerCase();
        switch (scope) {
            case 'metrics':
                return resolveSelector(ctx?.signals?.metrics?.peek?.() || ctx?.signals?.metrics?.value || {}, currentItem.dataField);
            case 'windowform':
                return resolveSelector(ctx?.signals?.windowForm?.peek?.() || ctx?.signals?.windowForm?.value || {}, currentItem.dataField);
            case 'input':
                return resolveSelector(ctx?.signals?.input?.peek?.() || ctx?.signals?.input?.value || {}, currentItem.dataField);
            case 'selection': {
                const selection = ctx?.handlers?.dataSource?.getSelection?.() || ctx?.handlers?.dataSource?.peekSelection?.() || {};
                const selected = selection?.selected ?? selection?.selection ?? selection;
                return resolveSelector(selected || {}, currentItem.dataField);
            }
            case 'form':
            default:
                return resolveSelector(ctx?.handlers?.dataSource?.getFormData?.() || ctx?.signals?.form?.peek?.() || ctx?.signals?.form?.value || {}, currentItem.dataField);
        }
    };

    const resolvedDataSourceRef = resolveDynamicDataSourceRef(item, context);
    const resolvedContext = resolvedDataSourceRef ? context.Context(resolvedDataSourceRef) : context;
    // Guards subscribe to their declared fields, independently of the widget value.
    [item.visibleWhen, item.hiddenWhen, item.disabledWhen, item.readOnlyWhen]
        .forEach(condition => trackVisibleWhen(condition, resolvedContext));

    // ------------------------------------------------------------------
    // 1. Resolve widget key / factory
    // ------------------------------------------------------------------
    const classifiedWidgetKey = item.widget || classify(item);
    const resolvedItemLink = item?.link ? resolveLinkTarget({
        linkConfig: item.link,
        value: resolveItemBoundValue(resolvedContext, item),
        context: resolvedContext,
    }) : null;
    const widgetKey = resolvedItemLink?.kind === 'window' || item?.type === 'link'
        ? 'link'
        : classifiedWidgetKey;
    const { factory: Widget, framework } = getWidgetEntry(widgetKey);
    // ------------------------------------------------------------------
    // 2. State adapter (scope-aware)
    // ------------------------------------------------------------------
    const scope = item.scope || 'form';

    const adapterFactory = resolveStateAdapter(scope) || resolveStateAdapter('noop');
    const adapter = adapterFactory(resolvedContext, item, state);

    // ------------------------------------------------------------------
    // 3. Events mapping
    // ------------------------------------------------------------------
    const eventMap = getEventAdapter(widgetKey);
    const events = {};
    const allowedEventKeys = new Set(Object.keys(eventMap));
    for (const [evtName, builder] of Object.entries(eventMap)) {
        events[evtName] = builder({ adapter: adapter, item, context: resolvedContext });
    }



    // ------------------------------------------------------------------
    // 4. Dynamic props (readonly, custom properties, value transformations)
    // ------------------------------------------------------------------
    // Evaluate legacy stateEvents when provided (local dynamic logic)
    let dynValue = undefined;
    if (stateEvents?.onValue) {
        dynValue = stateEvents.onValue({ data: undefined, item, value: adapter.get(), context: resolvedContext });
    }
    let dynReadonlyLocal = undefined;
    if (stateEvents?.onReadonly) {
        dynReadonlyLocal = stateEvents.onReadonly({ data: undefined, item, value: adapter.get(), context: resolvedContext });
    }
    let validationMsgLocal = undefined;
    if (stateEvents?.onValidate) {
        validationMsgLocal = stateEvents.onValidate({ data: undefined, item, value: adapter.get(), context: resolvedContext });
    }
    let dynPropsLocal = {};
    if (stateEvents?.onProperties) {
        dynPropsLocal = stateEvents.onProperties({ data: undefined, item, value: adapter.get(), context: resolvedContext }) || {};
    }

    const currentVal = adapter.get();

    const dynReadonlyGlobal = runDynamicEvaluators('onReadonly', { item, context: resolvedContext, value: currentVal });
    const dynDisabledGlobal = runDynamicEvaluators('onDisabled', { item, context: resolvedContext, value: currentVal });
    const validationMsgGlobal = runDynamicEvaluators('onValidate', { item, context: resolvedContext, value: currentVal });
    const validationMsg = validationMsgLocal !== undefined ? validationMsgLocal : validationMsgGlobal;
    const dynPropsGlobal = runDynamicEvaluators('onProperties', { item, context: resolvedContext, value: adapter.get() }) || {};

    const combinedProps = { ...dynPropsGlobal, ...dynPropsLocal };

    // Merge events: if same key exists in both, chain them
    const mergedEvents = { ...events };
    for (const [k, extFn] of Object.entries(externalEvents)) {
        if (!extFn) continue;
        if (allowedEventKeys.has(k)) {
            if (mergedEvents[k]) {
                const internalFn = mergedEvents[k];
                if (widgetKey === 'file' && k === 'onChange') {
                    // File encoding is asynchronous. Authored handlers must see
                    // the encoded state, not the native input's fake-path string.
                    mergedEvents[k] = async (...args) => {
                        if (await internalFn?.(...args) === false) return;
                        try { return await extFn?.(...args); } catch (e) { console.error(e); }
                    };
                } else {
                    mergedEvents[k] = (...args) => {
                        const arrayEdit = widgetKey === 'arrayFields' && k === 'onChange';
                        const previous = arrayEdit ? adapter.get() : undefined;
                        try { extFn?.(...args); } catch (e) { console.error(e); }
                        try {
                            // Keep an array value already committed by the authored callback.
                            if (!arrayEdit || adapter.get() === previous) internalFn?.(...args);
                        } catch (e) { console.error(e); }
                    };
                }
            } else {
                mergedEvents[k] = extFn;
            }
            continue;
        }
        // Compatibility: map stray onItemSelect into onChange when widget supports onChange.
        if (k === 'onItemSelect' && allowedEventKeys.has('onChange')) {
            const internalFn = mergedEvents.onChange;
            if (internalFn) {
                mergedEvents.onChange = (...args) => {
                    try { extFn?.(...args); } catch (e) { console.error(e); }
                    try { internalFn?.(...args); } catch (e) { console.error(e); }
                };
            } else {
                mergedEvents.onChange = (...args) => { try { extFn?.(...args); } catch (e) { console.error(e); } };
            }
        }
        // Ignore any other external event keys not supported by this widget.
    }


    // Add a strict variant to the same registered callbacks. This is explicit,
    // per invocation and promise-aware; it never affects overlapping human UI.
    for(const [key,external] of Object.entries(externalEvents)) {
        const mapped=allowedEventKeys.has(key)?key:key==='onItemSelect'&&allowedEventKeys.has('onChange')?'onChange':null;
        if(!mapped || typeof mergedEvents[mapped]!=='function')continue;
        const internal=events[mapped];
        mergedEvents[mapped].operate=async(...args)=>{
            const invokeExternal=external.operate || external;
            if(widgetKey==='file' && mapped==='onChange') {await internal?.(...args);return await invokeExternal?.(...args);}
            const arrayEdit = widgetKey === 'arrayFields' && mapped === 'onChange';
            const previous = arrayEdit ? adapter.get() : undefined;
            const pending = invokeExternal?.(...args);
            const synchronousValue = arrayEdit ? adapter.get() : undefined;
            const result=await pending;
            if(result===false)throw new Error('normal UI handler rejected the action');
            if (arrayEdit) {
                const current = adapter.get();
                if (current !== previous) {
                    // A synchronous commit or an explicit accepted receipt belongs
                    // to this callback. A later, unclaimed change may be another edit.
                    if (current === synchronousValue || (result?.accepted === true && typeof result.receipt?.status === 'string')) return result;
                    throw Object.assign(new Error('The array changed during the edit. Review the current values before retrying.'), {
                        code: 'request_superseded',
                    });
                }
            }
            return await internal?.(...args);
        };
    }

    const lazyOptions = lazyOptionsState(item, resolvedContext);
    const options = resolveControlOptions(item, resolvedContext, adapter, lazyOptions);

    const boundValue = adapter.get();
    const literalValue = item?.properties?.value !== undefined
        ? item.properties.value
        : item?.value;
    const baseValue = dynValue !== undefined
        ? dynValue
        : (boundValue !== undefined ? boundValue : literalValue);
    const safeValue = widgetKey === 'label' ? baseValue : ((baseValue === null || baseValue === undefined) ? '' : baseValue);
    const currencySelector = item?.currencySelector || item?.properties?.currencySelector || item?.properties?.currencyField;
    const currencySource = item?.currencySource || item?.properties?.currencySource || item?.scope || 'form';
    const resolvedCurrency = currencySelector
        ? resolveItemBoundValue(resolvedContext, {dataField: currencySelector, scope: currencySource})
        : item?.currency || item?.properties?.currency;

    const widgetProps = {
        id: item.id || undefined,
        'aria-label': item.ariaLabel || item.label || undefined,
        context: resolvedContext,
        adapter: adapter,
        item,
        value: safeValue,
        readOnly:
            dynReadonlyLocal !== undefined
                ? dynReadonlyLocal
                : dynReadonlyGlobal !== undefined
                ? dynReadonlyGlobal
                : item.readOnly,
        disabled: dynDisabledGlobal === undefined ? item.disabled : dynDisabledGlobal,
        onChange: events.onChange,
        options,
        ...item.properties,
        ...combinedProps,
        ...mergedEvents,
    };
    if (widgetProps.typographyRole) {
        Object.assign(widgetProps, typographyProps(widgetProps.typographyRole));
        delete widgetProps.typographyRole;
    }
    if (resolvedCurrency) widgetProps.currency = resolvedCurrency;
    delete widgetProps.currencyField;
    delete widgetProps.currencySelector;
    delete widgetProps.currencySource;

    if (item?.optionsDataSourceRef) {
        const hasResolvedValue = safeValue !== '' && safeValue !== null && safeValue !== undefined;
        widgetProps.className = [
            item?.className,
            'forge-dictionary-input',
            hasResolvedValue ? 'is-resolved' : '',
        ].filter(Boolean).join(' ');
    }


    // No need to expose unsupported event keys to the widget DOM.

    // ------------------------------------------------------------------
    // Stable styling targets for the initial theme-supported widget family.
    const legacyThemeWidget = ['text', 'password', 'number', 'textarea', 'button', 'select'].includes(widgetKey);
    const fieldTrackThemeWidget = item?.wrapper === 'control-only'
        && ['select', 'dateRange', 'booleanPill'].includes(widgetKey);
    if (legacyThemeWidget || fieldTrackThemeWidget) {
        widgetProps['data-forge-widget'] = widgetKey;
        widgetProps['data-forge-control-id'] = item?.id || undefined;
        widgetProps['data-forge-part'] = widgetKey === 'button' ? 'button' : 'input';
    }

    // 5. Pass-through of common display properties present directly on item
    // ------------------------------------------------------------------
    ['icon', 'leftIcon', 'rightIcon', 'intent', 'appearance', 'link', 'format', 'className', 'style', 'title', 'hideLabel'].forEach((k) => {
        if (item?.[k] !== undefined && widgetProps[k] === undefined) {
            widgetProps[k] = item[k];
        }
    });
    if (widgetProps['data-forge-type']) typographyProps(widgetProps['data-forge-type'], widgetProps.style);
    if (resolvedItemLink && widgetProps.link === undefined) {
        widgetProps.link = item?.link;
    }





    // Visibility: allow dynamic evaluator and simple visibleWhen rule on item
    if (!isWidgetVisible(item, resolvedContext, currentVal)) return null;

    if (item?.disabledWhen && evaluatePlainVisibleWhen(item.disabledWhen, resolvedContext)) widgetProps.disabled = true;
    if (item?.readOnlyWhen && evaluatePlainVisibleWhen(item.readOnlyWhen, resolvedContext)) widgetProps.readOnly = true;

    if (lazyOptions) {
        widgetProps.optionsFetchStatus = lazyOptions.status;
        widgetProps.onOptionsRequest = reason => requestLazyOptions(item, resolvedContext, {
            reason, readOnly: widgetProps.readOnly === true, disabled: widgetProps.disabled === true,
        });
    }

    return {item, container, resolvedContext, widgetKey, framework, Widget, widgetProps, validationMsg, safeValue};
}

function WidgetRendererContent(props) {
    useSignals();
    const presentation = resolveWidgetPresentation(props);
    if (!presentation) return null;
    const {item, container, resolvedContext, widgetKey, framework, Widget, widgetProps, validationMsg, safeValue} = presentation;
    if (item?.mutationCommand) {
        const command = {
            ...item.mutationCommand,
            commandId: item.mutationCommand.commandId || item.id,
            label: item.label || item.id,
            icon: item.icon || item.mutationCommand.icon,
            intent: item.intent || item.mutationCommand.intent,
        };
        return (
            <ControlWrapper item={item} container={container} context={resolvedContext} framework={framework} widgetKey={widgetKey} disabled={widgetProps.disabled === true} readOnly={widgetProps.readOnly === true}>
                <MutationCommand command={command} context={resolvedContext} disabled={widgetProps.disabled === true}/>
            </ControlWrapper>
        );
    }

    const requiredState = resolveRequiredControlState({
        required: !!(item?.required || item?.properties?.required),
        readOnly: widgetProps.readOnly,
        disabled: widgetProps.disabled,
        value: safeValue,
        validationError: validationMsg || item?.validationError,
        widgetKey,
    });
    const renderRequiredState = requiredState && (
        requiredState !== 'resolved' || usesResolvedRequiredPastel({widgetKey, item})
    );
    if (renderRequiredState) {
        widgetProps.className = [widgetProps.className, `forge-required-${requiredState}`].filter(Boolean).join(' ');
    }
    if (requiredState) widgetProps['aria-invalid'] ??= requiredState === 'invalid';
    if (validationMsg || item?.validationError) widgetProps['aria-invalid'] = true;
    const itemWithError = validationMsg || item?.validationError || requiredState
        ? { ...item, validationError: validationMsg || item?.validationError || undefined, requiredState }
        : item;

    if (validationMsg) {
        widgetProps.intent = 'danger';
    }
    if (widgetProps.readOnly === true && widgetProps.disabled !== true) {
        widgetProps.className = [widgetProps.className, 'forge-widget-readonly'].filter(Boolean).join(' ');
    }
    const controlHelp = item.properties?.controlHelp;
    const locked = widgetProps.disabled === true || widgetProps.readOnly === true;
    if (controlHelp?.when) trackVisibleWhen(controlHelp.when, resolvedContext);
    const showControlHelp = locked && typeof controlHelp?.text === 'string'
        && (!controlHelp.when || evaluatePlainVisibleWhen(controlHelp.when, resolvedContext));
    const {controlHelp: _controlHelp, ...controlProps} = widgetProps;
    const control = <Widget {...controlProps}/>;
    const hasDisabledTrigger = widgetProps.disabled === true || ['date', 'dateTime'].includes(widgetKey);
    return (
        <ControlWrapper item={itemWithError} container={container} context={resolvedContext} framework={framework} widgetKey={widgetKey} disabled={widgetProps.disabled === true} readOnly={widgetProps.readOnly === true}>
            {showControlHelp ? <Tooltip content={controlHelp.text} placement="top" minimal
                targetTagName="div" targetProps={{style: {display: 'block', inlineSize: '100%'}}}>
                <div role="group" aria-label={[item.label, controlHelp.text].filter(Boolean).join('. ')}
                    tabIndex={hasDisabledTrigger ? 0 : undefined}>{control}</div>
            </Tooltip> : control}
        </ControlWrapper>
    );
}

export default function WidgetRenderer(props) {
    useSignals();
    const reference = resolveDynamicDataSourceRef(props.item, props.context);
    return <MissingDataSourceBoundary metadata={props.context?.metadata} reference={reference}><WidgetRendererContent {...props}/></MissingDataSourceBoundary>;
}
