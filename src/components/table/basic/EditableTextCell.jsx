import NativeControlTarget from '../../../runtime/NativeControlTarget.jsx';
import {validateWidgetControlValue} from '../../../core/ui/controlActions.js';
import React, {useEffect, useId, useRef, useState} from 'react';
import {useForgeTheme, usesSharedDesignSystem} from '../../ThemeBoundary.jsx';
import {getWidgetEntry} from '../../../runtime/widgetRegistry.jsx';
import ControlWrapper from '../../../runtime/ControlWrapper.jsx';
import {editableCellError, editableCellKind} from './editableCellValue.js';
import {Tooltip} from '@blueprintjs/core';
import {formatTableNumber} from './tableNumericFormat.js';
import {resolveTableLink} from '../../../utils/tableLink.js';
import {renderTableLink} from './renderTableLink.jsx';
import Button from '../../Button.jsx';
import SelectControl from '../../SelectControl.jsx';

export default function EditableTextCell({value, displayText, label, readOnly = false, disabled = false, onChange, onClick, commitOnBlur = false, operationContext, operationItem, operationControlId, operationRow, operationState, ...properties}) {
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    const select = properties.type === 'select';
    const deferred = !select && commitOnBlur && editableCellKind(properties) === 'text';
    const edit = useRef(null);
    const kind = sharedDesignSystem ? editableCellKind(properties) : 'text';
    const text = kind === 'number' ? (value ?? (properties.nullable ? null : '')) : String(value ?? '');
    const generatedId = useId();
    const [draft, setDraft] = useState(text);
    const [editing, setEditing] = useState(false);
    const editOwner = deferred ? operationControlId : undefined;
    const mayEdit = deferred && !readOnly && !disabled;
    useEffect(() => {
        setDraft(text);
        if (deferred) {
            edit.current = null;
            setEditing(false);
        }
    }, [text, deferred, editOwner, mayEdit]);
    const change = (event,strict=false) => {
        event.stopPropagation();
        if (readOnly || disabled) return;
        if (!select) {
            if ((sharedDesignSystem || deferred) && !strict) setEditing(true);
            setDraft(event.target.value);
            if (deferred && !strict) return;
        }
        return (strict && onChange?.operate?onChange.operate:onChange)?.(event);
    };
    const beginEdit = event => {
        if (mayEdit) edit.current = {id:operationControlId, original:text};
        setEditing(true);
        properties.onFocus?.(event);
    };
    const finishEdit = event => {
        const session = edit.current;
        edit.current = null;
        setEditing(false);
        if (deferred) {
            const next = event.currentTarget.value;
            // The producer controls the accepted value, including after a rejected save.
            setDraft(text);
            if (session && session.id === operationControlId && session.original === text &&
                !readOnly && !disabled && next !== text && !properties.validationError && !editableCellError(next, properties)) {
                onChange?.({target:{value:next},stopPropagation(){}});
            }
        }
        properties.onBlur?.(event);
    };
    const keyDown = event => {
        if (!(sharedDesignSystem || deferred) || event.key !== 'Tab') event.stopPropagation();
        if (!deferred || event.nativeEvent?.isComposing || !['Enter','Escape'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'Escape') edit.current = null;
        else if (properties.validationError || editableCellError(event.currentTarget.value, properties)) return;
        event.currentTarget.blur();
    };
    if (select) {
        const accessibleName = properties['aria-label'] || label;
        const display = properties.title ?? properties.placeholder ?? String(value ?? '');
        if (onClick && properties.options == null) {
            return <NativeControlTarget context={operationContext} item={operationItem} controlId={operationControlId}
                row={operationRow} invokeState={operationState} readOnly={readOnly} disabled={disabled} value={value}
                actions={{click:({event}) => (onClick.operate || onClick)(event)}}>
                <div className="forge-table-cell-edit" data-edit-state={properties['data-edit-state']}>
                    <span data-forge-part="cell-value">{display}</span>
                    {!readOnly && !disabled && <Button variant="ghost" size="compact" icon="lucide:pencil" hideLabel
                        aria-label={`Edit ${accessibleName}`} onClick={event => { event.stopPropagation(); onClick(event); }}/>}
                </div>
            </NativeControlTarget>;
        }
        const options = Array.isArray(properties.options) ? properties.options : [];
        const item = {...operationItem, type: 'select'};
        const validate = next => validateWidgetControlValue(next, {item, props: properties});
        const unavailable = disabled || !options.some(option => !option?.disabled);
        const commit = (next, strict = false) => {
            const state = operationState?.();
            if (unavailable || readOnly || state?.visible === false || state?.disabled || state?.readOnly ||
                Object.is(value, next) || validate(next)) return;
            return change({target: {value: next}, stopPropagation() {}}, strict);
        };
        // Native controls return strings. Keep the declared option type for
        // both row callbacks and registered actions, including false and zero.
        const optionValue = option => option?.value ?? option;
        const current = options.some(option => Object.is(optionValue(option), value));
        return <NativeControlTarget context={operationContext} item={item} controlId={operationControlId}
            row={operationRow} invokeState={operationState} readOnly={readOnly} disabled={unavailable}
            value={value} options={options} validate={validate} actions={{setValue: ({value}) => commit(value, true)}}>
            <SelectControl key={operationControlId} data-forge-type="body" aria-label={accessibleName}
                data-edit-state={properties['data-edit-state']} aria-description={properties['aria-description']}
                required={properties.required} disabled={readOnly || unavailable} value={value ?? ''}
                onClick={event => event.stopPropagation()}
                onKeyDown={event => { if (event.key !== 'Tab') event.stopPropagation(); }}
                onChange={event => {
                    event.stopPropagation();
                    const choice = options.find(option => String(optionValue(option)) === event.target.value);
                    if (choice !== undefined) commit(optionValue(choice));
                }}>
                {!current && <option disabled value={value ?? ''}>{display}</option>}
                {options.map(option => <option key={optionValue(option)} value={optionValue(option)}
                    disabled={option?.disabled} title={option?.title}>{option?.label ?? String(optionValue(option))}</option>)}
            </SelectControl>
        </NativeControlTarget>;
    }
    let field;
    if (sharedDesignSystem || deferred) {
        const {type, validationError, ...fieldProperties} = properties;
        const {factory: Field, defaults, framework} = getWidgetEntry(kind === 'number' ? 'number' : 'text');
        const error = editing || properties['data-edit-state'] === 'pending' || validationError ? validationError || editableCellError(draft, properties) : null;
        const link = operationItem?.link ? resolveTableLink({row:operationRow, column:operationItem, value:draft, context:operationContext}) : null;
        const id = operationControlId || generatedId;
        const errorId = `${id}-validation-error`;
        const renderedValue = kind === 'number' && !editing && !error && typeof draft === 'number' && operationItem?.numericFormat
            ? formatTableNumber(draft, operationItem.numericFormat) : draft;
        const update = value => change({target: {value}, stopPropagation() {}});
        // The native field layout stays fixed; its error is an owned floating hint.
        // The surrounding NativeControlTarget remains the sole row-action owner.
        field = <><Tooltip minimal popoverClassName="forge-table-cell-error" intent="danger" position="bottom-left" targetTagName="div"
            isOpen={!!error && editing && !readOnly && !disabled} content={<span aria-hidden="true">{error}</span>}>
            <ControlWrapper item={{id, type: kind, wrapper: 'control-only'}} widgetKey={kind} framework={framework} readOnly={readOnly} disabled={disabled}>
            <Field {...defaults} {...fieldProperties} id={id} {...(kind === 'number' ? {asyncControl: true, onValueChange: update} : {type: type || 'text', onChange: update})}
                value={renderedValue} autoFocus={editing} aria-label={properties['aria-label'] || label} aria-invalid={error ? true : undefined} aria-errormessage={error ? errorId : undefined}
                aria-describedby={[fieldProperties['aria-describedby'], error ? errorId : ''].filter(Boolean).join(' ') || undefined}
                onFocus={beginEdit} onBlur={finishEdit}
                readOnly={readOnly} disabled={disabled} onClick={event=>event.stopPropagation()} onKeyDown={keyDown}/>
            </ControlWrapper>
        </Tooltip>{error && <span id={errorId} className="bp6-visually-hidden" role="alert">{error}</span>}</>;
        if (!editing && !error) field = <div className="forge-table-cell-edit" data-forge-value-type={kind === 'number' ? 'number' : undefined} data-edit-state={properties['data-edit-state']} aria-description={properties['aria-description']}>
            {(link || (deferred && onClick)) && !disabled
                ? renderTableLink({link:link || {},context:operationContext,text:String(draft ?? ''),showTitle:false,onActivate:deferred ? onClick : undefined})
                : <span data-forge-part="cell-value" title={properties.title} aria-description={properties['aria-description']}>{displayText ?? renderedValue ?? ''}</span>}
            {!readOnly && !disabled && <Button variant="ghost" size="compact" icon="lucide:pencil" hideLabel aria-label={`Edit ${properties['aria-label'] || label}`} onClick={event=>{event.stopPropagation();setEditing(true);}}/>}
        </div>;
    } else {
        field = <input {...properties} className={properties.className || "bp6-input bp6-small"} type="text" value={draft} aria-label={properties['aria-label'] || label}
            readOnly={readOnly} disabled={disabled} onChange={change} onClick={event=>event.stopPropagation()} onKeyDown={keyDown}/>;
    }
    return <NativeControlTarget context={operationContext} item={operationItem || {type:'text'}} controlId={operationControlId} row={operationRow} invokeState={operationState} readOnly={readOnly} disabled={disabled} value={draft}
        validate={value=>sharedDesignSystem || deferred ? editableCellError(value,properties) : validateWidgetControlValue(value,{item:{type:'text'},props:properties})}
        actions={{setValue:({value})=>change({target:{value},stopPropagation(){}},true),
            ...(deferred && onClick ? {click:({event})=>(onClick.operate || onClick)(event)} : {})}}>{field}</NativeControlTarget>;
}
