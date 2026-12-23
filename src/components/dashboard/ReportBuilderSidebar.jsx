import React, {useCallback, useId, useLayoutEffect, useRef, useState} from 'react';
import {Menu, MenuItem} from '@blueprintjs/core';
import AnchoredSubmenu from '../AnchoredSubmenu.jsx';
import Button from '../Button.jsx';
import DropdownMenu from '../DropdownMenu.jsx';
import Icon from '../Icon.jsx';
import StatusChip from '../StatusChip.jsx';
import Typography, {typographyProps} from '../Typography.jsx';
import {dropdownMenuPopoverProps, menuTriggerMinWidthModifier} from '../anchoredPopoverProps.js';
import SectionPattern from '../patterns/SectionPattern.jsx';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerFooter, ListPageDrawerTitle, listPageDrawerSizes} from '../table/ListPageDrawer.jsx';
import {permittedOptions} from '../../packs/blueprint/permittedOptions.js';
import {isSelectOptionDisabled} from '../../packs/blueprint/selectOptionModel.js';
import {getWidget} from '../../runtime/widgetRegistry.js';
import {LookupSelectionInput} from './reportBuilderComponents.jsx';
import {projectManualSelection} from './reportBuilderDynamicRows.js';
import {leafCycleStates} from '../primitives/treeEditorSelection.js';
import './reportBuilderSidebar.css';

const directions = ['include', 'exclude'];
const directionLabels = {include: 'Included', exclude: 'Excluded'};
const targetingActionLabels = {include: 'Include', exclude: 'Exclude'};
const submenuPopover = {
    ...dropdownMenuPopoverProps({
        placement: 'right-start',
        popoverClassName: 'forge-report-sidebar-submenu',
        enforceFocus: false,
        autoFocus: false,
        hoverCloseDelay: 0,
        transitionDuration: 0,
        modifiersCustom: [menuTriggerMinWidthModifier, {name: 'offset', options: {offset: [0, -1]}}],
    }),
    usePortal: false,
};
submenuPopover.modifiers.flip.options = {
    ...submenuPopover.modifiers.flip.options,
    altAxis: false,
    fallbackPlacements: ['left-start', 'bottom-start', 'top-start'],
};

function moveMenuFocus(event) {
    const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const menu = event.target.closest('[role="menu"]');
    const targets = [...(menu?.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])') || [])]
        .filter(item => item.closest('[role="menu"]') === menu);
    if (!targets.length) return;
    const index = targets.indexOf(event.target);
    const next = {ArrowUp: index < 1 ? targets.length - 1 : index - 1, ArrowDown: (index + 1) % targets.length,
        Home: 0, End: targets.length - 1};
    event.preventDefault();
    targets[next[event.key]].focus();
}

export function ReportSidebarScopeField({id, label, choices, value, multiple, context, presentation, onChange}) {
    const labelId = useId();
    const options = permittedOptions(choices, context);
    const selected = Array.isArray(value) ? value : [];
    const selectedCount = options.filter(option => selected.includes(option.value)).length;
    const Select = getWidget('select');
    const RadioGroup = getWidget('radio');
    const Checkbox = getWidget('checkbox');

    if (presentation.appearance === 'options' && multiple) {
        const countLabel = presentation.allLabel && (!selectedCount || selectedCount === options.length)
            ? presentation.allLabel : null;
        return (
            <fieldset className="forge-report-sidebar-choices">
                <legend>
                    <Typography typeRole="label">{label}</Typography>
                    {countLabel && <Typography typeRole="small">{countLabel}</Typography>}
                </legend>
                <div className="forge-report-sidebar-choice-grid">
                    {options.map(option => <Checkbox key={JSON.stringify(option.value)} label={option.label}
                        value={selected.includes(option.value)} disabled={isSelectOptionDisabled(option)}
                        onChange={checked => onChange(checked ? [...selected, option.value]
                            : selected.filter(item => item !== option.value))}/>)}
                </div>
                {presentation.emptyHint && <Typography as="p" typeRole="small">{presentation.emptyHint}</Typography>}
            </fieldset>
        );
    }

    return (
        <div className="forge-report-sidebar-field">
            <Typography as="span" id={labelId} typeRole="label">{label}</Typography>
            {presentation.appearance === 'options' ? <RadioGroup
                className="forge-report-sidebar-choice-grid" aria-labelledby={labelId}
                options={options.map(option => ({...option, value: String(option.value), disabled: isSelectOptionDisabled(option)}))}
                value={value} context={context} onChange={event => {
                    const option = options.find(entry => String(entry.value) === event.target.value);
                    if (option && !isSelectOptionDisabled(option)) onChange(option.value);
                }}/> : <Select id={id} fill filterable={false} aria-labelledby={labelId}
                data-forge-part="input" {...typographyProps('body')} menuProps={{'aria-labelledby': labelId}}
                options={options} context={context} value={value} onChange={onChange}
                placeholder={presentation.placeholder || 'Choose a value'}/>}
        </div>
    );
}

function TargetingChips({selections, limit = 4}) {
    const [expanded, setExpanded] = useState(false);
    const total = directions.reduce((count, direction) => count + selections[direction].length, 0);
    let shown = 0;
    return <div className="forge-report-sidebar-chips">
        {directions.map(direction => {
            const values = expanded ? selections[direction] : selections[direction].slice(0, Math.max(0, limit - shown));
            shown += values.length;
            return values.length > 0 && <span key={direction} role="group" aria-label={directionLabels[direction]}>
                {values.map((selection, index) => <StatusChip key={JSON.stringify([selection.value, index])}
                    tone={direction === 'include' ? 'info' : 'danger'}>{selection.label || String(selection.value)}</StatusChip>)}
            </span>;
        })}
        {total > limit && <Button variant="link" size="compact" aria-expanded={expanded}
            onClick={() => setExpanded(current => !current)}>{expanded ? 'Show less' : '+' + (total - limit) + ' more'}</Button>}
    </div>;
}

function mergeSelections(filter, previous, incoming) {
    if (!incoming.length) return previous;
    if (filter.multiple === false) return [incoming[0]];
    return [...previous.filter(entry => !incoming.some(next => next.value === entry.value)), ...incoming];
}

function TargetingChoiceList({choices, selections, onChange}) {
    const Checkbox = getWidget('checkbox');
    const ids = Array.from(choices.keys());
    const stateIndex = new Map(ids.map(id => [id, {include: true, exclude: true, leaves: [{id, include: true, exclude: true}]}]));
    const states = leafCycleStates(stateIndex, selections.include.map(item => item.value), selections.exclude.map(item => item.value));
    return <>
        <div className="forge-report-targeting-choice-actions" aria-label="Targeting choices">
            <Button variant="ghost" size="compact" onClick={() => onChange(ids, null)}>Clear all</Button>
            <Button variant="ghost" size="compact" onClick={() => onChange(ids, 'include')}>Target all</Button>
            <Button variant="ghost" size="compact" onClick={() => onChange(ids, 'exclude')}>Exclude all</Button>
        </div>
        <ul className="forge-report-targeting-choices" aria-label="Targeting values">
            {ids.map(id => {
                const choice = choices.get(id);
                const {effective, next, mixedInclude} = states.get(id);
                const label = choice.include.label;
                return <li key={JSON.stringify(id)}>
                    <Checkbox className="forge-report-targeting-choice" value={effective === 'include'}
                        indeterminate={effective === 'exclude' || mixedInclude} label={label}
                        data-selection={effective || undefined}
                        aria-label={(targetingActionLabels[next] || 'Clear') + ' ' + label}
                        aria-description={mixedInclude ? 'Included and excluded' : directionLabels[effective]}
                        onChange={() => onChange([id], next)}>
                        {effective && <Icon name={effective === 'include' ? 'lucide:check' : 'lucide:x'}
                            size={16} aria-hidden="true" className="forge-report-targeting-choice-mark"/>}
                    </Checkbox>
                </li>;
            })}
        </ul>
    </>;
}

function TargetingEditor({isOpen, editor, canBrowse, canBrowseTogether, onBrowse, onApply, onClose, onClosed}) {
    const {option, initial} = editor;
    const [selections, setSelections] = useState(initial);
    const [picked, setPicked] = useState({include: [], exclude: []});
    const [input, setInput] = useState({include: '', exclude: ''});
    const [direction, setDirection] = useState(null);
    const [inlineEditor, setInlineEditor] = useState(null);
    const [choices, setChoices] = useState(() => new Map());
    const lookupTarget = useRef(null);
    const returnPickerFocus = useRef(null);
    const chooserId = useId();
    const [error, setError] = useState('');
    const changed = JSON.stringify(selections) !== JSON.stringify(initial) || directions.some(side => picked[side].length > 0);
    const replace = (side, values) => {
        setSelections(current => ({...current, [side]: values}));
        setPicked(current => ({...current, [side]: current[side].filter(entry => values.some(item => item.value === entry.value))}));
    };
    const add = (side, filter, values) => {
        setSelections(current => ({...current, [side]: mergeSelections(filter, current[side], values)}));
        setPicked(current => ({...current, [side]: mergeSelections(filter, current[side], values)}));
    };

    const registerClose = useCallback((close, disabled) => {
        const editor = {close, disabled};
        setInlineEditor(editor);
        return () => setInlineEditor(current => current === editor ? null : current);
    }, []);
    useLayoutEffect(() => {
        const side = returnPickerFocus.current;
        if (direction || !side) return;
        returnPickerFocus.current = null;
        const chooser = document.getElementById(`${chooserId}-${side}`);
        const target = side === 'both' ? chooser : chooser?.querySelector('.forge-lookup-selection-input__end-button');
        (target || document.getElementById(`${chooserId}-both`))?.focus();
    }, [direction, chooserId]);

    async function browse(side, filter) {
        returnPickerFocus.current = side;
        setDirection(side);
        setError('');
        try {
            const values = await onBrowse(option, side, selections, picked, {
                target: lookupTarget.current,
                registerClose,
            });
            if (side === 'both') {
                setChoices(current => new Map([...current, ...values.map(choice => [choice.include.value, choice])]));
            } else if (values.length) add(side, filter, values);
        } catch {
            setError('The targeting picker could not be opened. Try again.');
        } finally {
            setDirection(null);
        }
    }

    function changeChoices(ids, side) {
        const changedValues = new Set(ids);
        const update = current => Object.fromEntries(directions.map(direction => [
            direction,
            [...current[direction].filter(item => !changedValues.has(item.value)),
                ...(direction === side ? ids.map(id => choices.get(id)[direction]) : [])],
        ]));
        // Only values that completed the native selector can move between
        // directions. Saved values outside this set remain in their own rule.
        setSelections(update);
        setPicked(update);
    }

    function apply() {
        if (directions.some(side => picked[side].some(item => {
            const choice = choices.get(item.value);
            return choice && !choice.isCurrent();
        }))) {
            setError('The active filters changed. Close this drawer and reopen it to edit the current values.');
            return;
        }
        if (!onApply(option, initial, selections, picked)) {
            setError('The active filters changed. Close this drawer and reopen it to edit the current values.');
            return;
        }
        onClose();
    }

    const sharedLookup = canBrowseTogether?.(option, selections, picked);
    const editTitle = 'Edit ' + option.label;
    const pickerTitle = direction === 'both' ? option.label : targetingActionLabels[direction] + ' ' + option.label;
    const closeDisabled = direction && (!inlineEditor || inlineEditor.disabled);
    const close = direction ? inlineEditor?.close : onClose;

    return (
        <ListPageDrawer isOpen={isOpen} title={direction ? <ListPageDrawerTitle title={pickerTitle}
            onBack={close} backLabel="Back to targeting draft" backDisabled={closeDisabled}/> : editTitle}
            accessibleTitle={direction ? pickerTitle : editTitle} size={listPageDrawerSizes.wide}
            className="forge-report-sidebar-targeting-drawer" onClose={close} onClosed={onClosed}
            canEscapeKeyClose={!closeDisabled} canOutsideClickClose={!closeDisabled} isCloseButtonShown={!closeDisabled}>
            <div className="forge-report-inline-lookup" ref={lookupTarget}/>
            {direction && !inlineEditor && <ListPageDrawerBody>
                <Typography as="p" typeRole="body" role="status">Loading targeting values…</Typography>
            </ListPageDrawerBody>}
            {!direction && <>
            <ListPageDrawerBody className="forge-report-sidebar-targeting-editor">
                {sharedLookup && <Button variant="secondary" id={`${chooserId}-both`}
                    onClick={() => browse('both')}>Choose values</Button>}
                {choices.size > 0 && <TargetingChoiceList choices={choices} selections={selections} onChange={changeChoices}/>}
                {directions.map(direction => {
                    const filter = option[direction + 'Filter'];
                    if (!filter) return null;
                    const hasPicker = canBrowse(option, direction);
                    const ordinarySelections = selections[direction].filter(selection => !choices.has(selection.value));
                    const manual = filter.manualEntry === true || (filter.manualEntry == null && !hasPicker);
                    if (sharedLookup && !ordinarySelections.length && !manual) return null;
                    const label = directionLabels[direction];
                    return <div className="forge-report-sidebar-field" key={direction} id={`${chooserId}-${direction}`}>
                        <Typography as="h3" typeRole="label">{label}</Typography>
                        <LookupSelectionInput selections={ordinarySelections} inputValue={input[direction]}
                            placeholder={filter.manualPlaceholder || filter.placeholder || 'Choose values'}
                            browseLabel={'Choose ' + direction + ' values'} aria-label={label + ' values'}
                            allowManualEntry={manual} onInputChange={value => setInput(current => ({...current, [direction]: value}))}
                            onInputCommit={raw => {
                                const value = projectManualSelection(filter, raw);
                                if (!value) {
                                    if (String(raw ?? '').trim()) setError('Enter a valid value.');
                                    return;
                                }
                                setError('');
                                add(direction, filter, [value]);
                                setInput(current => ({...current, [direction]: ''}));
                            }}
                            onBrowse={!sharedLookup && hasPicker ? () => browse(direction, filter) : null}
                            onRemoveSelection={index => replace(direction, selections[direction].filter(item => item !== ordinarySelections[index]))}/>
                    </div>;
                })}
                {error && <Typography as="p" typeRole="small" role="alert">{error}</Typography>}
            </ListPageDrawerBody>
            <ListPageDrawerFooter actions={<>
                <Button variant="secondary" onClick={onClose}>Cancel</Button>
                <Button variant="primary" disabled={!changed} onClick={apply}>Apply targeting</Button>
            </>}/>
            </>}
        </ListPageDrawer>
    );
}

function SidebarTargeting({categories, canBrowse, canBrowseTogether, onBrowse, onApply, onChangeRows}) {
    const trigger = useRef(null);
    const menu = useRef(null);
    const returnTo = useRef(null);
    const [open, setOpen] = useState(false);
    const [editor, setEditor] = useState(null);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const rules = categories.flatMap(category => category.options.filter(option => option.rows.length));
    const edit = (option, anchor = trigger.current) => {
        returnTo.current = anchor;
        setOpen(false);
        setEditor({option, initial: option.selections});
        setDrawerOpen(true);
    };
    const restoreFocus = () => {
        setEditor(null);
        const anchor = returnTo.current;
        (anchor?.isConnected ? anchor : trigger.current)?.focus();
    };
    const changeRows = (rows, operation) => {
        if (onChangeRows(rows, operation)) trigger.current?.focus();
    };

    return <div className="forge-report-sidebar-field forge-report-sidebar-targeting">
        <Typography as="h3" typeRole="label">Targeting</Typography>
        <DropdownMenu isOpen={open} onInteraction={setOpen} placement="bottom-start" triggerStyle="dropdown"
            modifiersCustom={[{name: 'offset', options: {offset: [0, 2]}}]}
            onOpened={() => {
                if (menu.current?.ownerDocument.activeElement === trigger.current) {
                    menu.current.querySelector('[role="menuitem"]')?.focus({preventScroll: true});
                }
            }}
            content={<Menu ulRef={menu} className="forge-toolbar-select-menu" aria-label="Targeting categories" onKeyDown={moveMenuFocus}>
                {categories.map(category => <AnchoredSubmenu key={category.id} text={category.label} openOnClick
                    className="forge-toolbar-submenu--text-only" labelElement={<Icon name="lucide:chevron-right" aria-hidden="true"/>}
                    popoverProps={submenuPopover} submenuProps={{className: 'forge-toolbar-select-menu', 'aria-label': category.label + ' options'}}>
                    {category.options.map(option => <MenuItem key={option.key} text={option.label} onClick={() => edit(option)}/>)}
                </AnchoredSubmenu>)}
            </Menu>}>
            <Button ref={trigger} className="forge-report-sidebar-targeting-trigger" variant="secondary">
                <span>Add targeting</span><Icon name="lucide:chevron-down" aria-hidden="true"/>
            </Button>
        </DropdownMenu>
        {!rules.length && <Typography as="p" typeRole="small">No targeting applied.</Typography>}
        {rules.map(option => {
            const active = option.rows.filter(row => row.enabled !== false);
            const paused = option.rows.filter(row => row.enabled === false);
            const remove = (rows, label) => <Button variant="ghost" size="compact" hideLabel icon="lucide:trash-2"
                aria-label={'Remove ' + label + ' targeting'} onClick={() => changeRows(rows, 'remove')}/>;
            return <React.Fragment key={option.identity}>
                {active.length > 0 && <SectionPattern appearance="primary" contentInset="flush"
                    className="forge-report-sidebar-rule" compact collapsible={false}
                    title={<Button variant="link" size="compact" aria-label={'Edit ' + option.label}
                        onClick={event => edit(option, event.currentTarget)}>{option.label}</Button>}
                    rightElement={<>
                        <Button variant="ghost" size="compact" hideLabel icon="lucide:eye"
                            aria-label={'Pause ' + option.label + ' targeting'} onClick={() => changeRows(active, 'pause')}/>
                        {remove(active, option.label)}
                    </>}>
                    <TargetingChips key={JSON.stringify(option.selections)} selections={option.selections}/>
                </SectionPattern>}
                {paused.map(row => <SectionPattern key={row.direction + ':' + row.id} appearance="primary" contentInset="flush"
                    className="forge-report-sidebar-rule" compact collapsible={false}
                    title={option.label + ' (paused)'}
                    rightElement={<>
                        <Button variant="ghost" size="compact" hideLabel icon="lucide:eye-off"
                            aria-label={'Resume ' + option.label + ' ' + row.direction + ' rule'}
                            onClick={() => changeRows([row], 'resume')}/>
                        {remove([row], 'paused ' + option.label + ' ' + row.direction)}
                    </>}>
                    <TargetingChips selections={{include: [], exclude: [], [row.direction]: row.selections}}/>
                </SectionPattern>)}
            </React.Fragment>;
        })}
        {editor && <TargetingEditor isOpen={drawerOpen} editor={editor} canBrowse={canBrowse} onBrowse={onBrowse}
            canBrowseTogether={canBrowseTogether} onApply={onApply} onClose={() => setDrawerOpen(false)} onClosed={restoreFocus}/>}
    </div>;
}

export default function ReportBuilderSidebar({entries, targeting, onReset, onApply, changesPending, children}) {
    const titleId = useId();
    return <SectionPattern appearance="primary" contentInset="flush" collapsible={false} className="forge-report-sidebar-card">
        <aside className="forge-report-sidebar" aria-labelledby={titleId}
            data-report-filter-surface="true" data-report-filter-surface-placement="left">
            <header className="forge-report-sidebar-header">
                <Typography as="h2" typeRole="section" id={titleId}>Filter</Typography>
                <Button variant="link" size="compact" onClick={onReset}>Reset all</Button>
            </header>
            <div className="forge-report-sidebar-body">
                {entries.map(entry => <div className="forge-report-sidebar-field" key={entry.id}>{entry.control || entry.render()}</div>)}
                {targeting?.categories.length > 0 && <SidebarTargeting {...targeting}/>}
                {children}
            </div>
            {onApply && <footer className="forge-report-sidebar-footer">
                <Button variant="primary" disabled={!changesPending} onClick={onApply}>Apply filters</Button>
            </footer>}
        </aside>
    </SectionPattern>;
}
