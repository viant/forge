import React from 'react';
import {Checkbox} from '@blueprintjs/core';
import Button from '../Button.jsx';
import Icon from '../Icon.jsx';
import StatusChip from '../StatusChip.jsx';
import {nextTargetingMode} from '../TargetingChoiceList.jsx';
import './targetingValueRow.css';

export default function TargetingValueRow({label, selection, canTarget, canExclude, mixed, disabled, expanded, onExpand, onChange, nextMode, canChange}) {
    const targeted = selection === 'include';
    const excluded = selection === 'exclude';
    const allowed = [...(canTarget ? ['include'] : []), ...(canExclude ? ['exclude'] : [])];
    const next = nextMode !== undefined ? nextMode : nextTargetingMode(allowed, selection);
    const action = next === 'include' ? 'Target' : next === 'exclude' ? 'Exclude' : 'Clear';
    const selectable = canChange ?? (allowed.length > 0 && (!excluded || canExclude) && (Boolean(next) || !targeted || canTarget));
    const showSelection = !onExpand || selectable || selection || mixed;
    return <div className="forge-targeting-value-row">
        {showSelection && <Checkbox className="forge-targeting-value-row__toggle" checked={targeted} indeterminate={excluded || mixed}
            disabled={disabled || !selectable}
            aria-label={action + ' ' + label} aria-description={targeted ? 'Targeted' : excluded ? 'Excluded' : undefined}
            label={onExpand ? undefined : label} data-selection={selection || undefined}
            onChange={() => onChange(next)}>
            {selection && <Icon name={excluded ? 'lucide:x' : 'lucide:check'} size={16} aria-hidden="true"
                className="forge-targeting-value-row__mark"/>}
        </Checkbox>}
        {onExpand && <Button variant="link" aria-label={(expanded ? 'Collapse ' : 'Open ') + label}
            className="forge-targeting-value-row__branch" aria-expanded={expanded} disabled={disabled}
            onClick={onExpand}>{label}<Icon name={expanded ? 'lucide:chevron-down' : 'lucide:chevron-right'} aria-hidden="true"/></Button>}
        {mixed && !selection && <StatusChip tone="neutral">Mixed</StatusChip>}
    </div>;
}
