import React, {useEffect, useId, useRef, useState} from 'react';
import {Dialog, InputGroup} from '@blueprintjs/core';
import Button from '../../components/Button.jsx';
import Icon from '../../components/Icon.jsx';
import SelectControl from '../../components/SelectControl.jsx';
import Typography from '../../components/Typography.jsx';
import {FullScreenPattern} from '../../components/patterns/index.js';
import ForgeFormGroup from '../../packs/blueprint/ForgeFormGroup.jsx';

// Independently authored, synthetic native composition. The real producer keeps
// its fields, validation and guarded close/submit actions when adopting the recipe.
const outline = [
    {id: 'identity', title: 'Identity'},
    {id: 'settings', title: 'Account Settings'},
    {id: 'contact', title: 'Contact Information'},
];
const empty = {organization: '', name: '', category: '', currency: 'usd', timezone: '', reference: '', contact: '', phone: '', email: ''};
const existing = {...empty, organization: 'design', name: 'Design workspace', category: 'internal', timezone: 'america-los-angeles'};

// Read the browser's existing constraint results; do not create a second set of
// business validators. Product integrations use their existing validation owner.
function nativeErrors(form) {
    return Object.fromEntries(Array.from(form.elements)
        .filter(control => control.name && control.willValidate && !control.validity.valid)
        .map(control => [control.name, control.validity.valueMissing
            ? `${control.labels?.[0]?.textContent.replace(/\s*\*\s*$/, '').trim() || control.name} is required.`
            : control.validationMessage]));
}

function FullScreenForm({variant, state, onClose, onComplete, titleId}) {
    const id = useId();
    const formRef = useRef(null);
    const patternRef = useRef(null);
    const editing = variant === 'Apply';
    const disabled = state === 'Disabled';
    const [values, setValues] = useState(() => ({
        ...(editing ? existing : empty),
        ...(editing && state === 'Validation errors' ? {email: 'invalid-email'} : {}),
    }));
    const [errors, setErrors] = useState({});
    const [attempted, setAttempted] = useState(state === 'Validation errors');
    const title = editing ? 'Edit Workspace' : 'New Workspace';
    const fieldsBySection = {identity: ['organization', 'name', 'category'], settings: ['currency', 'timezone', 'reference'], contact: ['contact', 'phone', 'email']};
    const sectionErrors = section => fieldsBySection[section].filter(name => errors[name]);

    useEffect(() => {
        if (state === 'Validation errors' && formRef.current) setErrors(nativeErrors(formRef.current));
    }, [state]);

    const update = name => event => setValues(current => ({...current, [name]: event.target.value}));
    const field = (name, label, {required = false, options, helper, placeholder, type = 'text'} = {}) => {
        const fieldId = `${id}-${name}`, helperId = `${fieldId}-feedback`, error = errors[name];
        const props = {id: fieldId, name, value: values[name], onChange: update(name), required, disabled,
            'aria-invalid': error ? true : undefined, 'aria-describedby': error || helper ? helperId : undefined, 'data-forge-type': 'body'};
        return <ForgeFormGroup key={name} label={label} labelFor={fieldId} labelInfo={required ? <span className="forge-fullscreen-required" aria-hidden="true">*</span> : undefined}
            helperId={helperId} helperText={error || helper ? <span className="forge-fullscreen-field-feedback"><Icon name={error ? 'lucide:triangle-alert' : 'lucide:info'}/><span>{error || helper}</span></span> : undefined} intent={error ? 'danger' : undefined} feedbackRole="small">
            {options ? <SelectControl {...props} onKeyDown={event => {
                // Let the native open picker consume Escape before Dialog does.
                // Keep its default dismissal; no additional open-state flag.
                if (event.key === 'Escape' && event.currentTarget.matches(':open')) event.stopPropagation();
            }}>{options.map(([value, text]) => <option value={value} key={value}>{text}</option>)}</SelectControl>
                : <InputGroup {...props} intent={error ? 'danger' : undefined} type={type} placeholder={placeholder} autoComplete="off"/>}
        </ForgeFormGroup>;
    };
    const content = {
        identity: <>
            {field('organization', 'Organization', {required: true, options: [['', 'Select an organization…'], ['design', 'Design team'], ['research', 'Research team']]})}
            {field('name', 'Workspace name', {required: true, placeholder: 'Enter a workspace name…'})}
            {field('category', 'Category', {required: true, options: [['', 'Select a category…'], ['internal', 'Internal'], ['shared', 'Shared']]})}
        </>,
        settings: <>
            {field('currency', 'Currency', {required: true, options: [['usd', 'USD — US Dollar'], ['cad', 'CAD — Canadian Dollar']], helper: 'Currency cannot be changed after the workspace is created.'})}
            {field('timezone', 'Time zone', {required: true, options: [['', 'Select a time zone…'], ['america-los-angeles', 'Pacific Time — Los Angeles'], ['america-new-york', 'Eastern Time — New York'], ['utc', 'Coordinated Universal Time']]})}
            {field('reference', 'Reference ID', {placeholder: 'Enter an ID…'})}
        </>,
        contact: <>
            {field('contact', 'Contact name', {placeholder: 'Enter a contact name…'})}
            {field('phone', 'Phone', {type: 'tel', placeholder: 'Enter a phone number…'})}
            {field('email', 'Email', {type: 'email', placeholder: 'Enter an email address…'})}
        </>,
    };
    return <FullScreenPattern as="form" rootRef={formRef} ref={patternRef} title={title} titleId={titleId}
        closeLabel={`Close ${title.toLowerCase()}`} onClose={onClose}
        sections={outline.map(section => ({...section, errorCount: sectionErrors(section.id).length, content: content[section.id]}))}
        footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={disabled}>{editing ? 'Apply' : 'Create Workspace'}</Button></>}
        aria-label={`${title} example`}
        onChangeCapture={event => {
            if (attempted) setErrors(nativeErrors(event.currentTarget));
        }}
        onInvalidCapture={event => {
            event.preventDefault();
            const first = Array.from(event.currentTarget.elements).find(control => control.willValidate && !control.validity.valid);
            if (event.target !== first) return;
            setAttempted(true);
            setErrors(nativeErrors(event.currentTarget));
            const section = first?.closest('[data-fullscreen-section]');
            if (section) patternRef.current?.focusSection(section.dataset.fullscreenSection, first);
        }}
        onSubmit={event => {event.preventDefault(); onComplete(editing ? 'Example changes applied locally.' : 'Example workspace created locally.');}}/>;
}

export default function FullScreenExample({variant = 'Create', state = 'Default', thumbnail = false}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [result, setResult] = useState('');
    const titleId = `${id}-title`;
    const complete = message => {setResult(message); setOpen(false);};
    return <div className="catalog-fullscreen-example">
        <div className="catalog-row"><Button variant="secondary" onClick={() => setOpen(true)}>Open full screen</Button>{!thumbnail && <Typography typeRole="small" className="catalog-muted">Opens over the whole workspace. Synthetic form; no product data is created.</Typography>}</div>
        {result && <Typography typeRole="small" role="status">{result}</Typography>}
        <Dialog className="forge-fullscreen-dialog" isOpen={open} onClose={() => setOpen(false)} aria-labelledby={titleId}
            shouldReturnFocusOnClose onOpened={node => node.querySelector('[data-fullscreen-title]')?.focus()}>
            <FullScreenForm variant={variant} state={state} titleId={titleId} onClose={() => setOpen(false)} onComplete={complete}/>
        </Dialog>
    </div>;
}
