import React, {useId} from 'react';
import WidgetRenderer from '../../../runtime/WidgetRenderer.jsx';
import DetailView from '../../primitives/DetailView.jsx';
import FieldLabel from '../../FieldLabel.jsx';
import SelectControl from '../../SelectControl.jsx';
import SwitchControl from '../../SwitchControl.jsx';
import Typography, {typographyProps} from '../../Typography.jsx';
import {DetailsCardTitle} from './DetailsPagePattern.jsx';

export function DetailsSettingsCard({title, sections, values, actions, overview = false, className = ''}) {
    const titleId = useId();
    return <section aria-labelledby={titleId}
        className={`forge-details-card forge-details-settings-summary${overview ? ' forge-details-properties' : ''} ${className}`.trim()}>
        <header className="forge-details-card-heading">
            <DetailsCardTitle id={titleId}>{title}</DetailsCardTitle>
            {actions}
        </header>
        <DetailView context={{signals: {form: {value: values}}}} container={{detailView: {source: 'form', columns: 1, sections}}}/>
    </section>;
}

export function DetailsSettingsEditor({fields, review, children}) {
    return <div className={`forge-details-advanced-panel${children ? ' forge-details-advanced-panel--with-related' : ''}`}>
        <div className="forge-details-editor-sections">{fields}{children}</div>
        {review && <div className="forge-details-advanced-review">{review}</div>}
    </div>;
}

export function DetailsSettingsFields({sections, draft, disabledFields = [], errors = {}, heading = 'h4'}) {
    const id = useId();
    const [values, setValues] = draft;
    const change = (field, value) => setValues(current => ({...current, [field]: value}));
    return sections.map(group => <section className="forge-details-card forge-details-editor-section"
        key={group.id} aria-labelledby={`${id}-${group.id}`}>
        <Typography as={heading} typeRole="section" id={`${id}-${group.id}`}>{group.label}</Typography>
        {group.fields.map(({id: field, label, widget, options, properties, readOnly, disabled: fieldDisabled}) => {
            const fieldId = `${id}-${field}`;
            const disabled = fieldDisabled || disabledFields.includes(field);
            if (widget === 'switch') return <div className="forge-details-switch-field" key={field}>
                <FieldLabel id={`${fieldId}-label`} htmlFor={fieldId}>{label}</FieldLabel>
                <SwitchControl id={fieldId} aria-labelledby={`${fieldId}-label`}
                    value={values[field]} disabled={disabled} readOnly={readOnly} onChange={next => change(field, next)} {...typographyProps('body')}/>
            </div>;
            if (options && widget !== 'multiSelect') return <div className="forge-details-select-field" key={field}>
                <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
                <SelectControl id={fieldId} value={values[field]} disabled={disabled || readOnly} onChange={event => change(field, event.target.value)}
                    {...typographyProps('body')}>
                    {options.map(value => <option key={value}>{value}</option>)}
                </SelectControl>
            </div>;
            return <WidgetRenderer key={field} state={draft} item={{
                id: fieldId, name: field, dataField: field, scope: 'local', widget: widget || 'text', label, readOnly,
                disabled, options, properties, validationError: errors[field],
            }}/>;
        })}
    </section>);
}
