import React from 'react';
import Button from './Button.jsx';
import RemovableChip from './RemovableChip.jsx';
import StatusChip from './StatusChip.jsx';
import './ChipList.css';

function normalizeChip(value, index) {
    if (value && typeof value === 'object') {
        return {
            key: String(value.id ?? value.value ?? value.label ?? index),
            label: String(value.label ?? value.name ?? value.value ?? ''),
            excluded: value.excluded === true || String(value.mode || '').toLowerCase() === 'exclude',
            original: value,
        };
    }
    return {key: `${index}:${String(value ?? '')}`, label: String(value ?? ''), excluded: false, original: value};
}

export default function ChipList({value = [], onChange, readOnly = true, maxVisible = 4, emptyText = 'None', compact = true}) {
    const [expanded, setExpanded] = React.useState(false);
    const values = Array.isArray(value) ? value : (value == null || value === '' ? [] : [value]);
    const chips = values.map(normalizeChip).filter((chip) => chip.label);
    const limit = Math.max(1, Number(maxVisible) || 4);
    const overflowCount = Math.max(0, chips.length - limit);
    const visible = expanded ? chips : chips.slice(0, limit);
    const remove = (chip) => {
        if (readOnly || typeof onChange !== 'function') return;
        onChange(values.filter((entry) => entry !== chip.original));
    };
    if (chips.length === 0) return <span className="forge-chip-list__empty">{emptyText}</span>;
    return (
        <div className={`forge-chip-list${compact ? ' is-compact' : ''}`}>
            {visible.map((chip) => {
                const category = chip.excluded ? 'Exclude' : undefined;
                const title = `${category || 'Include'}: ${chip.label}`;
                if (!readOnly) {
                    return <RemovableChip key={chip.key} label={chip.label} category={category}
                        title={title} removeLabel={`Remove ${chip.label}`} onRemove={() => remove(chip)}/>;
                }
                return <StatusChip key={chip.key} tone={chip.excluded ? 'danger' : 'neutral'} title={title}>
                    <span className="forge-chip-list__label">{category ? `${category}: ${chip.label}` : chip.label}</span>
                </StatusChip>;
            })}
            {overflowCount > 0 && (
                <Button variant="ghost" size="compact" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
                    {expanded ? 'Show less' : `+${overflowCount} more`}
                </Button>
            )}
        </div>
    );
}
