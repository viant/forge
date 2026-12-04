import React, {useId, useState} from 'react';
import {Card, Checkbox, CheckboxCard} from '@blueprintjs/core';
import FieldLabel from '../../components/FieldLabel.jsx';
import Icon from '../../components/Icon.jsx';
import StatusChip from '../../components/StatusChip.jsx';
import SwitchControl from '../../components/SwitchControl.jsx';
import Typography from '../../components/Typography.jsx';
import TreeEditor from '../../components/primitives/TreeEditor.jsx';
import '../../components/primitives/workflowPrimitives.css';
import './choiceExamples.css';

export function ChoiceCopy({label, description, descriptionId, icon, detail}) {
    return (
        <span className="catalog-choice-copy">
            {icon && <Icon name={icon} className="catalog-choice-icon"/>}
            <span className="catalog-choice-title">{label}{detail}</span>
            {description && <Typography id={descriptionId} typeRole="metadata" className="catalog-choice-description">{description}</Typography>}
        </span>
    );
}

const deliveryOptions = [
    {id: 'email', label: 'Email updates', description: 'Send a summary to your inbox.', icon: 'lucide:mail'},
    {id: 'workspace', label: 'Workspace updates', description: 'Show activity in the workspace.', icon: 'lucide:bell'},
];

const accessTree = [
    {id: 'workspace', name: 'Workspace access', children: [
        {id: 'documents', name: 'Documents', children: [
            {id: 'view', name: 'View documents'},
            {id: 'edit', name: 'Edit documents'},
        ]},
        {id: 'reports', name: 'Reports', children: [
            {id: 'read', name: 'View reports'},
            {id: 'export', name: 'Export reports'},
        ]},
    ]},
];
const treeContext = {signals: {collection: {value: accessTree}, form: {value: {selectedIds: ['view', 'read']}}}};
const treeContainer = {treeEditor: {collapsible: false, searchable: false, cascade: 'descendants'}};

export function CheckboxCompositions({variant, disabled, state, checked, onChange}) {
    const id = useId();
    const [selected, setSelected] = useState(state === 'Disabled' ? [] : ['email']);
    if (variant === 'Nested group') return <TreeEditor container={treeContainer} context={treeContext}/>;
    if (variant === 'Group with field label' || variant === 'Cards with icons') {
        const cards = variant === 'Cards with icons';
        return (
            <div className={cards ? "catalog-choice-group catalog-choice-group--cards" : "catalog-choice-group"}>
                <FieldLabel id={`${id}-label`}>Notification channels</FieldLabel>
                <div role="group" aria-labelledby={`${id}-label`} className={cards ? 'catalog-choice-grid' : 'catalog-choice-options'}>
                    {deliveryOptions.map(option => {
                        const isChecked = selected.includes(option.id);
                        const toggle = event => {
                            const nextChecked = event.target.checked;
                            setSelected(values => nextChecked ? [...values, option.id] : values.filter(value => value !== option.id));
                        };
                        if (!cards) return <Checkbox key={option.id} label={option.label} checked={isChecked} disabled={disabled} onChange={toggle}/>;
                        const descriptionId = `${id}-${option.id}`;
                        return (
                            <CheckboxCard key={option.id} checked={isChecked} onChange={toggle} disabled={disabled} alignIndicator="end"
                                className="catalog-choice-surface catalog-choice-icon-card"
                                inputProps={{'aria-label': option.label, 'aria-describedby': descriptionId}}>
                                <ChoiceCopy label={option.label} description={option.description} descriptionId={descriptionId} icon={option.icon}/>
                            </CheckboxCard>
                        );
                    })}
                </div>
            </div>
        );
    }
    const label = 'Include archived documents';
    const descriptionId = `${id}-description`;
    const copy = <ChoiceCopy label={label} description="Include archived documents in search results." descriptionId={descriptionId}/>;
    if (variant === 'Card') {
        return (
            <CheckboxCard checked={checked} onChange={onChange} disabled={disabled} className="catalog-choice-surface"
                inputProps={{'aria-label': label, 'aria-describedby': descriptionId}}>
                {copy}
            </CheckboxCard>
        );
    }
    return <Checkbox className="catalog-choice-described" labelElement={copy} aria-label={label} aria-describedby={descriptionId}
        checked={checked} disabled={disabled} onChange={onChange}/>;
}

function SwitchSetting({label, description, icon, initialValue, disabled}) {
    const [checked, setChecked] = useState(initialValue);
    const id = useId();
    const copy = <ChoiceCopy label={<span id={`${id}-label`}>{label}</span>} description={description} descriptionId={`${id}-description`}/>;
    return (
        <Card className="catalog-choice-surface catalog-switch-card" data-checked={checked}>
            <div className="catalog-switch-leading">
                <Icon name={icon} className="catalog-choice-icon"/>
                {copy}
            </div>
            <SwitchControl value={checked} onChange={setChecked} disabled={disabled}
                aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`}/>
        </Card>
    );
}

export function SwitchCompositions({variant, disabled, checked, onChange}) {
    const id = useId();
    const label = 'Automatic updates';
    if (variant === 'Cards') {
        return (
            <div className="catalog-choice-grid" role="group" aria-label="Workspace settings">
                <SwitchSetting label="Activity summary" description="Show recent workspace activity." icon="lucide:activity" initialValue={!disabled || checked} disabled={disabled}/>
                <SwitchSetting label="Document history" description="Keep earlier versions of documents." icon="lucide:history" initialValue={false} disabled={disabled}/>
            </div>
        );
    }
    if (variant === 'Off' || variant === 'On') {
        return <SwitchControl value={checked} onChange={onChange} disabled={disabled} aria-label={label} trueLabel={label} falseLabel={label}/>;
    }
    if (variant === 'With field label') {
        return (
            <div className="catalog-choice-group" role="group" aria-labelledby={`${id}-group`}>
                <FieldLabel id={`${id}-group`}>Workspace updates</FieldLabel>
                <SwitchControl value={checked} onChange={onChange} disabled={disabled} aria-label={label} trueLabel={label} falseLabel={label}/>
            </div>
        );
    }
    const hasDescription = variant === 'With description' || variant === 'Trailing switch';
    const control = <SwitchControl id={id} value={checked} onChange={onChange} disabled={disabled}
        aria-labelledby={`${id}-label`} aria-describedby={hasDescription ? `${id}-description` : undefined}/>;
    const copy = variant === 'With help'
        ? <FieldLabel id={`${id}-label`} htmlFor={id} help="Updates apply to this device.">{label}</FieldLabel>
        : <ChoiceCopy label={<label id={`${id}-label`} htmlFor={id}>{label}</label>}
            description={hasDescription ? 'Install updates when the workspace is idle.' : undefined}
            descriptionId={`${id}-description`} detail={variant === 'With badge' ? <StatusChip tone="info">Beta</StatusChip> : undefined}/>;
    return variant === 'Trailing switch'
        ? <div className="catalog-switch-trailing">{copy}{control}</div>
        : <div className="catalog-switch-leading">{control}{copy}</div>;
}
