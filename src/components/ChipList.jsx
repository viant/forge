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
            index, original: value,
        };
    }
    return {key: `${index}:${String(value ?? '')}`, label: String(value ?? ''), excluded: false, index, original: value};
}

export default function ChipList({value = [], onChange, readOnly = true, maxVisible = 4, emptyText = 'None', compact = true, reorderable = false}) {
    const drag = React.useRef(null);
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
    const move = (from, to) => {
        if (readOnly || !reorderable || from === to || from < 0 || to < 0 || to >= chips.length) return;
        const next = values.slice();
        const [item] = next.splice(chips[from].index, 1);
        next.splice(chips[to].index, 0, item);
        onChange?.(next);
    };
    const dragProps = index => ({
        role: 'group',
        draggable: true,
        tabIndex: 0,
        'aria-keyshortcuts': 'Alt+ArrowLeft Alt+ArrowRight',
        'aria-label': chips[index].label + ', ' + (index+1) + ' of ' + chips.length + '. Alt and left or right arrow to move.',
        onKeyDown(event) {
            if (event.target !== event.currentTarget || !event.altKey || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            move(index, index + (event.key === 'ArrowLeft' ? -1 : 1));
        },
        onDragStart(event) {
            drag.current = {index, keys: chips.map(chip => chip.key)};
            event.dataTransfer?.setData('application/x-forge-chip-index', String(index));
        },
        onDragEnd() { drag.current = null; },
        onDragOver(event) { if (drag.current) event.preventDefault(); },
        onDrop(event) {
            const source = drag.current;
            drag.current = null;
            if (!source) return;
            event.preventDefault();
            event.stopPropagation();
            if (source.keys.length === chips.length && chips.every((chip, i) => chip.key === source.keys[i])) {
                move(source.index, index);
            }
        },
    });
    if (chips.length === 0) return <span className="forge-chip-list__empty">{emptyText}</span>;
    return (
        <div className={`forge-chip-list${compact ? ' is-compact' : ''}`}>
            {visible.map((chip,index) => {
                const category = chip.excluded ? 'Exclude' : undefined;
                const title = `${category || 'Include'}: ${chip.label}`;
                if (!readOnly) {
                    const tag = <RemovableChip key={chip.key} label={chip.label} category={category}
                        title={title} removeLabel={`Remove ${chip.label}`} onRemove={() => remove(chip)}/>;
                    // Blueprint strips tabIndex from a non-interactive Tag. Give
                    // the group its own focus target alongside its remove button.
                    return reorderable ? <span key={chip.key} {...dragProps(index)}>{tag}</span> : tag;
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
