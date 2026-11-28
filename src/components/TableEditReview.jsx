import React, {useEffect, useId, useState} from 'react';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import {typographyProps} from './Typography.jsx';
import './tableEditReview.css';

/**
 * Controlled table-edit presentation. The producer owns drafts, validation,
 * permissions and the authoritative save phase. Only success dwell is local.
 *
 * @param {object} props
 * @param {number} props.changeCount Number of currently changed cells.
 * @param {function} props.onRevert Existing reset operation.
 * @param {function} props.onApply Existing apply operation.
 * @param {'idle'|'pending'|'succeeded'} [props.phase] Existing save lifecycle.
 * @param {boolean} [props.revertDisabled] Producer-owned reset availability.
 * @param {boolean} [props.applyDisabled] Producer-owned apply availability.
 * @param {string} [props.validationMessage] Existing validation guidance.
 */
export default function TableEditReview({changeCount, onRevert, onApply, phase = 'idle',
    revertDisabled = false, applyDisabled = false, validationMessage}) {
    const messageId = useId();
    const applying = phase === 'pending', succeeded = phase === 'succeeded';
    const feedback = applying || succeeded;
    const [successDismissed, setSuccessDismissed] = useState(false);
    useEffect(() => {
        setSuccessDismissed(false);
        if (!succeeded) return;
        const timer = setTimeout(() => setSuccessDismissed(true), 4000);
        return () => clearTimeout(timer);
    }, [succeeded]);
    if ((!changeCount && !feedback) || (succeeded && successDismissed)) return null;
    return <div className="forge-table-edit-review" data-forge-component="table-edit-review"
        data-edit-phase={phase} role="region" aria-label="Review table changes">
        {!succeeded && <>
            <span className="forge-table-edit-review__status" {...typographyProps('body')}
                role="status" aria-live="polite">
                <span className="forge-table-edit-review__dot" aria-hidden="true"/>
                <span><span data-forge-value-type="number">{changeCount}</span> unsaved {changeCount === 1 ? 'change' : 'changes'}
                    {validationMessage && <span id={messageId} className="forge-table-edit-review__error">{validationMessage}</span>}
                </span>
            </span>
            <Button variant="ghost" disabled={applying || revertDisabled}
                onClick={onRevert}>Revert all</Button>
            <Button variant="primary" loading={applying} disabled={applyDisabled}
                onClick={onApply} aria-describedby={validationMessage ? messageId : undefined}>Apply changes</Button>
        </>}
        {succeeded && <span className="forge-table-edit-review__feedback forge-table-edit-review__feedback--succeeded"
            {...typographyProps('body')} aria-hidden="true">
            <Icon name="lucide:check" className="forge-table-edit-review__check"/>
            <span>Changes Applied Successfully</span>
        </span>}
        <span className="bp6-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
            {applying ? 'Applying Changes' : succeeded ? 'Changes Applied Successfully' : ''}
        </span>
    </div>;
}
