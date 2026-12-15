import {useControlEvents} from '../hooks/event.js';
import {classify} from '../runtime/widgetClassifier.js';
import {resolveStateAdapter, runDynamicEvaluators} from '../runtime/binding.js';
import {resolveDynamicDataSourceRef} from '../runtime/dataSourceRef.js';
import {normalizeMultiValues, resolveControlOptions} from '../runtime/optionFilter.js';
import {lazyOptionsState} from '../runtime/optionsFetch.js';
import {hasRequiredControlValue} from '../runtime/requiredControlState.js';
import {validateWidgetControlValue} from '../core/ui/controlValueValidation.js';
import {fieldValueError} from '../validation/fieldValue.js';
import {permittedOptions} from '../packs/blueprint/permittedOptions.js';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from './visibleWhen.js';
import {permissionBoundaryAllows} from './primitives/PermissionBoundary.jsx';

// Read the same adapters, declared constraints and synchronous authored validators
// as the native controls. Producer command/schema validation remains authoritative.
export function fullScreenFormErrors(container, context, errors = {}) {
    if (!container) return errors;
    const source = container.dataSourceRef && context?.Context ? context.Context(container.dataSourceRef) : context;
    if (container.permissionBoundary) {
        trackVisibleWhen(container.permissionBoundary.visibleWhen, source);
        if (!permissionBoundaryAllows(container.permissionBoundary, source)) return errors;
    }
    if ((container.visibleWhen && !evaluatePlainVisibleWhen(container.visibleWhen, source))
        || (container.hiddenWhen && evaluatePlainVisibleWhen(container.hiddenWhen, source))) return errors;
    for (const item of container.items || []) {
        if (!item.dataField || ['label', 'button', 'link', 'progressBar'].includes(item.type)) continue;
        const reference = resolveDynamicDataSourceRef(item, source);
        const target = reference && source?.Context ? source.Context(reference) : source;
        // Subscribe through the same form signal so corrected values clear feedback.
        if (target?.signals?.form) void target.signals.form.value;
        if ((item.visibleWhen && !evaluatePlainVisibleWhen(item.visibleWhen, target))
            || (item.hiddenWhen && evaluatePlainVisibleWhen(item.hiddenWhen, target))) continue;
        const state = useControlEvents(target, [item])[item.id]?.stateEvents || {};
        const adapter = resolveStateAdapter(item.scope || 'form')?.(target, item);
        const raw = adapter?.get?.();
        const args = {item, context: target, value: raw};
        const localValue = state.onValue?.(args);
        const value = localValue !== undefined ? localValue : raw;
        const globalProps = runDynamicEvaluators('onProperties', args) || {};
        const localProps = state.onProperties?.(args) || {};
        const localReadonly = state.onReadonly?.(args);
        const globalReadonly = runDynamicEvaluators('onReadonly', args);
        const globalDisabled = runDynamicEvaluators('onDisabled', args);
        const props = {readOnly: localReadonly ?? globalReadonly ?? item.readOnly,
            disabled: globalDisabled ?? item.disabled, ...item.properties, ...globalProps, ...localProps};
        if (props.disabled || props.readOnly
            || (item.disabledWhen && evaluatePlainVisibleWhen(item.disabledWhen, target))
            || (item.readOnlyWhen && evaluatePlainVisibleWhen(item.readOnlyWhen, target))) continue;
        const localVisible = state.onVisible?.(args);
        const globalVisible = runDynamicEvaluators('onVisible', args);
        if ((globalVisible ?? localVisible) === false) continue;
        const localError = state.onValidate?.({...args, value});
        const authoredError = localError !== undefined ? localError : runDynamicEvaluators('onValidate', {...args, value});
        let message = typeof authoredError === 'string' ? authoredError : item.validationError;
        const required = item.required || props.required;
        if (!message && required && !hasRequiredControlValue(value)) message = 'This field is required.';
        const kind = item.widget || classify(item);
        if (!message && hasRequiredControlValue(value)) {
            if (['text', 'password', 'textarea', 'email', 'number', 'currency'].includes(kind)) {
                message = fieldValueError(value, {...props, type: props.type || (['number', 'currency'].includes(kind) ? 'number' : kind)});
            } else if (!['select', 'lookup', 'radio'].includes(kind)) {
                // Select admission stays with its native option owner/producer;
                // an unloaded list must not invent a stricter form rejection.
                let validationValue = value;
                if (kind === 'multiSelect') {
                    const options = Object.hasOwn(props, 'options') ? props.options
                        : resolveControlOptions(item, target, adapter, lazyOptionsState(item, target), null);
                    props.options = Array.isArray(options) ? permittedOptions(options, target).map(option => ({
                        value: String(option?.value ?? option),
                        disabled: option?.disabled === true,
                    })) : options;
                    if (Array.isArray(value)) validationValue = normalizeMultiValues(value);
                }
                message = validateWidgetControlValue(validationValue, {item: {...item, type: kind}, props});
            }
        }
        if (message) errors[item.id] = String(message);
    }
    for (const child of container.containers || []) fullScreenFormErrors(child, source, errors);
    return errors;
}

export function withFullScreenErrors(container, errors, renderMessage = message => message) {
    if (!container) return container;
    return {...container,
        ...(container.items ? {items: container.items.map(item => errors[item.id] ? {...item, validationError: renderMessage(errors[item.id])} : item)} : {}),
        ...(container.containers ? {containers: container.containers.map(child => withFullScreenErrors(child, errors, renderMessage))} : {}),
    };
}

export function fullScreenSectionErrorCount(container, errors) {
    return (container?.items || []).filter(item => errors[item.id]).length
        + (container?.containers || []).reduce((count, child) => count + fullScreenSectionErrorCount(child, errors), 0);
}
