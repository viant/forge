import React from 'react';
import {Classes} from '@blueprintjs/core';
import FieldLabel from '../../components/FieldLabel.jsx';

// Forge owns these public label/message targets while retaining Blueprint's
// form-group structure and classes. Blueprint FormGroup has no label props API.
export default function ForgeFormGroup({children, className, label, required, help, labelFor, labelId, inline,
    helperText, helperId, intent, style, feedbackRole}) {
    return <div className={[Classes.FORM_GROUP, inline ? Classes.INLINE : '', Classes.intentClass(intent), className].filter(Boolean).join(' ')} style={style}>
        {label && <FieldLabel className={Classes.LABEL} id={labelId} htmlFor={labelFor}
            required={required} help={help} data-forge-part="label">
            {label}
        </FieldLabel>}
        <div className={Classes.FORM_CONTENT}>
            {children}
            {helperText && <div className={Classes.FORM_HELPER_TEXT} id={helperId}
                data-forge-type={feedbackRole}
                data-forge-part={intent === 'danger' ? 'validation-message' : 'helper-text'}
                role={intent === 'danger' ? 'alert' : undefined}>{helperText}</div>}
        </div>
    </div>;
}
