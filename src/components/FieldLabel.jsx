import React, {useId} from 'react';
import {Classes} from '@blueprintjs/core';
import Button from './Button.jsx';
import Popover from './Popover.jsx';
import './fieldLabel.css';

export function FieldLabelHelp({label, help}) {
    const helpId = useId();
    return (
        <Popover minimal placement="top-start" interactionKind="hover" canEscapeKeyClose
            enforceFocus={false} popoverClassName={Classes.TOOLTIP}
            content={<div id={helpId} role="tooltip">{help}</div>}
            renderTarget={({isOpen, className: targetClass, onMouseEnter, onMouseLeave, ...target}) => (
                <Button {...target} className={`${targetClass} forge-field-label__help`}
                    variant="ghost" size="compact" icon="lucide:info" hideLabel
                    aria-label={`Help for ${label}`} aria-haspopup={undefined} aria-expanded={undefined}
                    aria-describedby={isOpen ? helpId : undefined}
                    aria-description={!isOpen && typeof help === 'string' ? help : undefined}
                    onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}
                    onKeyDown={event => {
                        if (isOpen && event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            onMouseLeave(event);
                        }
                    }} onClick={event => {
                        event.currentTarget.focus();
                        onMouseEnter(event);
                    }}/>
            )}/>
    );
}

export default function FieldLabel({children, id, htmlFor, required = false, help, className, ...props}) {
    return (
        <div {...props} className={['forge-field-label', className].filter(Boolean).join(' ')}>
            <label id={id} htmlFor={htmlFor} className="forge-field-label__text">
                {children}
                {required && <span className="forge-field-label__required" aria-hidden="true">*</span>}
            </label>
            {help && <FieldLabelHelp label={typeof children === 'string' ? children : 'this field'} help={help}/>}
        </div>
    );
}
