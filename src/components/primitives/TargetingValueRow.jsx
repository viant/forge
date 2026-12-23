import React from 'react';
import {Checkbox} from '@blueprintjs/core';
import Button from '../Button.jsx';
import Icon from '../Icon.jsx';
import StatusChip from '../StatusChip.jsx';
import {nextTargetingMode} from '../TargetingChoiceList.jsx';
import './targetingValueRow.css';

export default function TargetingValueRow({label, selection, canTarget, canExclude, mixed, disabled, expanded, onExpand, onChange}) {
    const targeted = selection === 'include';
    const excluded = selection === 'exclude';
    const allowed = [...(canTarget ? ['include'] : []), ...(canExclude ? ['exclude'] : [])];
    const next = nextTargetingMode(allowed, selection);
    const action = next === 'include' ? 'Target' : next === 'exclude' ? 'Exclude' : 'Clear';
    return <div className="forge-targeting-value-row">
        <Checkbox className="forge-targeting-value-row__toggle" checked={targeted} indeterminate={excluded || mixed}
            disabled={disabled || !(canTarget || canExclude) || (selection === 'exclude' && !canExclude) || (!next && targeted && !canTarget)}
            aria-label={action + ' ' + label} aria-description={targeted ? 'Targeted' : excluded ? 'Excluded' : undefined}
            label={onExpand ? undefined : label} data-selection={selection || undefined}
            onChange={() => onChange(next)}>
            {excluded && <Icon name="lucide:x" size={14} aria-hidden="true" className="forge-targeting-value-row__excluded"/>}
        </Checkbox>
        {onExpand && <Button variant="link" aria-label={(expanded ? 'Collapse ' : 'Open ') + label}
            className="forge-targeting-value-row__branch" aria-expanded={expanded} disabled={disabled}
            onClick={onExpand}>{label}<Icon name={expanded ? 'lucide:chevron-down' : 'lucide:chevron-right'} aria-hidden="true"/></Button>}
        {targeted && <StatusChip tone="info">Targeted</StatusChip>}
        {excluded && <StatusChip tone="danger">Excluded</StatusChip>}
        {mixed && !selection && <StatusChip tone="neutral">Mixed</StatusChip>}
    </div>;
}
