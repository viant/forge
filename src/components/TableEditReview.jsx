import React, {useEffect, useId, useState} from 'react';
import {createPortal} from 'react-dom';
import Button from './Button.jsx';
import Icon from './Icon.jsx';
import {typographyProps} from './Typography.jsx';
import './tableEditReview.css';

/**
 * Controlled table-edit presentation. The producer owns drafts, validation,
 * permissions and the authoritative save phase. Only feedback dwell is local.
 *
 * @param {object} props
 * @param {number} props.changeCount Number of currently changed cells.
 * @param {function} props.onRevert Existing reset operation.
 * @param {function} props.onApply Existing apply operation.
 * @param {'idle'|'pending'|'succeeded'|'failed'} [props.phase] Existing save lifecycle.
 * @param {boolean} [props.revertDisabled] Producer-owned reset availability.
 * @param {boolean} [props.applyDisabled] Producer-owned apply availability.
 * @param {string} [props.validationMessage] Existing validation guidance.
 * @param {string} [props.failureMessage] Formatted save failure.
 * @param {string} [props.label] Accessible label for a non-table review region.
 * @param {boolean} [props.hideApply] The producer does not offer apply in this context.
 */
export default function TableEditReview({changeCount, onRevert, onApply, phase = 'idle',
    revertDisabled = false, applyDisabled = false, validationMessage, successTarget, failureMessage,
    label = 'Review table changes', hideApply = false}) {
    const messageId = useId();
    const [feedbackDismissed, setFeedbackDismissed] = useState(false);
    const applying = phase === 'pending';
    const settled = phase === 'succeeded' || (phase === 'failed' && !!failureMessage);
    const feedbackVisible = settled && !feedbackDismissed;
    const feedback = applying || feedbackVisible;
    const displayedPhase = feedback ? phase : 'idle';
    const message = phase === 'failed' ? failureMessage : 'Changes Applied Successfully';
    useEffect(() => {
        setFeedbackDismissed(false);
        if (!settled) return;
        const timer = setTimeout(() => setFeedbackDismissed(true), 4000);
        return () => clearTimeout(timer);
    }, [phase, settled]);
    if (!feedback && !changeCount) return null;
    const review = <div className="forge-table-edit-review" data-forge-component="table-edit-review"
        data-edit-phase={displayedPhase} role="region" aria-label={label}>
        {!feedbackVisible && <>
            <span className="forge-table-edit-review__status" {...typographyProps('body')}
                role="status" aria-live="polite">
                <span className="forge-table-edit-review__dot" aria-hidden="true"/>
                <span><span data-forge-value-type="number">{changeCount}</span> unsaved {changeCount === 1 ? 'change' : 'changes'}
                    {validationMessage && <span id={messageId} className="forge-table-edit-review__error">{validationMessage}</span>}
                </span>
            </span>
            <Button variant="ghost" disabled={applying || revertDisabled}
                onClick={onRevert}>Revert all</Button>
            {!hideApply && <Button variant="primary" loading={applying} disabled={applyDisabled}
                onClick={onApply} aria-describedby={validationMessage ? messageId : undefined}>Apply changes</Button>}
        </>}
        {feedbackVisible && <span className={`forge-table-edit-review__feedback forge-table-edit-review__feedback--${phase}`}
            {...typographyProps('body')} aria-hidden="true">
            <Icon name={phase === 'failed' ? 'lucide:circle-alert' : 'lucide:check'} className={phase === 'failed' ? 'forge-table-edit-review__failure' : 'forge-table-edit-review__check'}/>
            <span>{message}</span>
        </span>}
        <span className="bp6-visually-hidden" role={phase === 'failed' ? 'alert' : 'status'} aria-live={phase === 'failed' ? 'assertive' : 'polite'} aria-atomic="true">
            {applying ? 'Applying Changes' : feedbackVisible ? message : ''}
        </span>
    </div>;
    return displayedPhase === 'succeeded' && successTarget ? createPortal(review, successTarget) : review;
}
