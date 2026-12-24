import {signal} from '@preact/signals-react';
import {useSignals} from '@preact/signals-react/runtime';
import React, {useEffect, useId, useRef, useState} from 'react';
import {Menu, MenuItem} from '@blueprintjs/core';
import AnchoredSubmenu from '../AnchoredSubmenu.jsx';
import Button from '../Button.jsx';
import EmptyState from '../EmptyState.jsx';
import DropdownMenu from '../DropdownMenu.jsx';
import Icon from '../Icon.jsx';
import StatusChip from '../StatusChip.jsx';
import {TargetingChoiceEntry} from '../TargetingChoiceList.jsx';
import Typography, {typographyProps} from '../Typography.jsx';
import {dropdownMenuPopoverProps, menuTriggerMinWidthModifier} from '../anchoredPopoverProps.js';
import SectionPattern from '../patterns/SectionPattern.jsx';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerFooter, listPageDrawerSizes} from '../table/ListPageDrawer.jsx';
import {permittedOptions} from '../../packs/blueprint/permittedOptions.js';
import {isSelectOptionDisabled} from '../../packs/blueprint/selectOptionModel.js';
import {getWidget} from '../../runtime/widgetRegistry.js';
import {LookupSelectionInput} from './reportBuilderComponents.jsx';
import {projectLookupSelections, projectManualSelection} from './reportBuilderDynamicRows.js';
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

function TargetingEditor({isOpen, editor, canBrowse, onBrowse, onApply, onClose, onClosed}) {
    const {option, initial} = editor;
    const available = directions.filter(side => option[side + 'Filter']);
    const [direction, setDirection] = useState(available[0]);
    const [selections, setSelections] = useState(initial);
    const [picked, setPicked] = useState({include: [], exclude: []});
    const [input, setInput] = useState({include: '', exclude: ''});
    const [error, setError] = useState('');
    const [launch, setLaunch] = useState(0);
    const [ready, setReady] = useState(false);
    const [canSelect, setCanSelect] = useState(false);
    const [pending, setPending] = useState(false);
    const [lookupTarget, setLookupTarget] = useState(null);
    const active = useRef(null);
    const sourceChecks = useRef({});
    const current = useRef(null);
    const hasPicker = canBrowse(option, direction);
    const filter = option[direction + 'Filter'];
    const changed = JSON.stringify(selections) !== JSON.stringify(initial) || directions.some(side => picked[side].length > 0);
    const manual = filter.manualEntry === true || (filter.manualEntry == null && !hasPicker);
    const values = selections[direction];

    const apply = (nextSelections, nextPicked) => {
        if (directions.some(side => nextPicked[side].length && sourceChecks.current[side] && !sourceChecks.current[side]()) ||
            !onApply(option, initial, nextSelections, nextPicked)) {
            setError('The active filters changed. Close this drawer and reopen it to edit the current values.');
            return false;
        }
        onClose();
        return true;
    };

    const withValues = (side, incoming) => ({
        selections: {...selections, [side]: mergeSelections(option[side + 'Filter'], selections[side], incoming)},
        picked: {...picked, [side]: mergeSelections(option[side + 'Filter'], picked[side], incoming)},
    });

    const finish = (intent, result) => {
        if (intent.kind === 'cancel') {
            onClose();
            return;
        }
        const next = result?.values.length ? withValues(direction, result.values) : {selections, picked};
        if (result?.values.length && result.isCurrent) sourceChecks.current[direction] = result.isCurrent;
        setSelections(next.selections);
        setPicked(next.picked);
        if (intent.kind === 'switch') {
            setDirection(intent.side);
            setError('');
        } else if (!apply(next.selections, next.picked) && hasPicker) {
            setLaunch(attempt => attempt + 1);
        }
    };
    current.current = {onBrowse, option, direction, selections, picked, finish};

    useEffect(() => {
        if (!isOpen || !hasPicker || !lookupTarget) return;
        const session = {close: null, apply: null, intent: null, live: true, closed: false};
        active.current = session;
        setReady(false);
        setCanSelect(false);
        const start = current.current;
        const open = start.onBrowse(start.option, start.direction, start.selections[start.direction], start.picked[start.direction], {
            target: lookupTarget,
            direction: start.direction,
            registerClose(close, disabled, isOpen) {
                session.isOpen = isOpen;
                session.close = disabled ? null : close;
                if (session.live) setReady(!disabled);
                return () => {
                    if (session.close === close) session.close = null;
                    if (session.live) setReady(false);
                };
            },
            registerApply(action) {
                session.apply = action;
                if (session.live) setCanSelect(action.enabled);
                return () => {
                    if (session.apply === action) session.apply = null;
                    if (session.live) setCanSelect(false);
                };
            },
        });
        Promise.resolve(open).then(result => {
            if (!session.live) return;
            session.closed = true;
            active.current = null;
            setPending(false);
            setCanSelect(false);
            if (session.intent) current.current.finish(session.intent, result);
            else {
                setReady(false);
                setError('Targeting values could not be opened.');
            }
        }).catch(() => {
            if (!session.live) return;
            active.current = null;
            setReady(false);
            setPending(false);
            setCanSelect(false);
            setError('Targeting values could not be opened.');
        });
        return () => {
            session.live = false;
            if (!session.closed) session.close?.();
        };
    }, [isOpen, hasPicker, direction, launch, lookupTarget]);

    const run = async (kind, event, side) => {
        const intent = {kind, side};
        const session = active.current;
        if (!session) {
            finish(intent);
            return;
        }
        if (session.intent || !session.close) return;
        session.intent = intent;
        setPending(true);
        try {
            if (kind !== 'cancel' && session.apply?.enabled) await session.apply.invoke(event);
            else await session.close();
        } catch {
            setError('Could not apply these targeting values. Try again.');
        } finally {
            // Validation can leave the native editor open with its own error.
            if (session.live && !session.closed && session.isOpen?.() !== false) {
                session.intent = null;
                setPending(false);
            }
        }
    };

    const remove = index => {
        const value = values[index].value;
        setSelections({...selections, [direction]: values.filter(entry => entry.value !== value)});
        setPicked({...picked, [direction]: picked[direction].filter(entry => entry.value !== value)});
    };
    const addManual = raw => {
        const value = projectManualSelection(filter, raw);
        if (!value) {
            if (String(raw ?? '').trim()) setError('Enter a valid value.');
            return;
        }
        setError('');
        const next = withValues(direction, [value]);
        setSelections(next.selections);
        setPicked(next.picked);
        setInput({...input, [direction]: ''});
    };
    const opening = hasPicker && !ready && !error;
    const canCancel = !pending && (!hasPicker || ready || Boolean(error));

    return (
        <ListPageDrawer isOpen={isOpen} title={'Edit ' + option.label} size={listPageDrawerSizes.wide}
            className="forge-report-sidebar-targeting-drawer" onClose={event => run('cancel', event)} onClosed={onClosed}
            canEscapeKeyClose={canCancel} canOutsideClickClose={canCancel} isCloseButtonShown={canCancel}>
            {(available.length > 1 || values.length > 0 || manual) && <div className="forge-report-targeting-controls">
                {available.length > 1 && <div className="forge-report-targeting-directions" role="group" aria-label="Targeting direction">
                    {available.map(side => <Button key={side} variant={direction === side ? 'secondary' : 'ghost'}
                        aria-pressed={direction === side} disabled={pending || opening}
                        onClick={event => direction !== side && run('switch', event, side)}>
                        {targetingActionLabels[side]}{selections[side].length > 0 && ' (' + selections[side].length + ')'}
                    </Button>)}
                </div>}
                {(values.length > 0 || manual) && <LookupSelectionInput selections={values}
                    inputValue={input[direction]} placeholder={filter.manualPlaceholder || filter.placeholder || 'Enter a value'}
                    aria-label={directionLabels[direction] + ' values'} allowManualEntry={manual}
                    onInputChange={value => setInput({...input, [direction]: value})}
                    onInputCommit={addManual} onRemoveSelection={remove}/>}
            </div>}
            <div className="forge-report-inline-lookup" ref={setLookupTarget}/>
            {!hasPicker && !manual && values.length === 0 && <ListPageDrawerBody>
                <EmptyState icon="lucide:list-filter" title="No targeting values available"/>
            </ListPageDrawerBody>}
            {opening && <ListPageDrawerBody>
                <Typography as="p" typeRole="body" role="status">Loading targeting values…</Typography>
            </ListPageDrawerBody>}
            {error && <div className="forge-report-targeting-feedback">
                <Typography as="p" typeRole="small" role="alert">{error}</Typography>
                {hasPicker && !ready && <Button variant="link" onClick={() => {
                    setError('');
                    setLaunch(attempt => attempt + 1);
                }}>Retry</Button>}
            </div>}
            <ListPageDrawerFooter actions={<>
                <Button variant="secondary" disabled={!canCancel} onClick={event => run('cancel', event)}>Cancel</Button>
                <Button variant="primary" disabled={pending || opening || (!changed && !canSelect)}
                    onClick={event => run('apply', event)}>Apply Targeting</Button>
            </>}/>
        </ListPageDrawer>
    );
}

function SharedTargetingEditor({isOpen, editor, lookup, onApply, onClose, onClosed}) {
    useSignals();
    const {option, initial} = editor;
    const [draft] = useState(() => signal(new Map()));
    const [entryInvalid] = useState(() => signal(false));
    const [busy] = useState(() => signal(false));
    const [target, setTarget] = useState(null);
    const [ready, setReady] = useState(Boolean(lookup.manual));
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const session = useRef(null);
    const latest = useRef({onClose, onApply});
    latest.current = {onClose, onApply};

    const match = (row, side) => {
        const record = row.selection || {value: row.id, label: row.label};
        const values = projectLookupSelections(option[side + 'Filter'], record).map(entry => String(entry.value));
        return initial[side].filter(entry => values.includes(String(entry.value)));
    };
    const initialMode = row => lookup.available.find(side => match(row, side).length) || null;
    const mode = (row, changes) => changes.has(row.id) ? changes.get(row.id).side : initialMode(row);
    const retained = rows => {
        const scan = rows => rows.flatMap(row => [
            ...lookup.available.flatMap(side => match(row, side).map(entry => JSON.stringify([side, entry.value]))),
            ...scan(row.children || []),
        ]);
        const visible = new Set(scan(rows));
        return lookup.available.flatMap(side => initial[side].flatMap(entry =>
            visible.has(JSON.stringify([side, entry.value])) ? [] : [{
                id: 'saved:' + JSON.stringify([side, entry.value]), label: entry.label,
                selection: entry.record || {value: entry.value, label: entry.label},
                clearable: true, allowed: {},
            }]));
    };
    const change = (rows, side) => {
        if (busy.value) return;
        const next = new Map(draft.value);
        if (side && lookup.single[side]) {
            for (const [id, entry] of next) if (entry.side === side) next.delete(id);
        }
        for (const row of rows) {
            if (side === initialMode(row)) next.delete(row.id);
            else next.set(row.id, {row, side});
        }
        draft.value = next;
    };

    const choiceProps = {
        title: option.label,
        allowed: lookup.available,
        single: lookup.single,
        treeSpecs: lookup.treeSpecs,
        seeds: lookup.seeds,
        postal: lookup.postal,
        entry: lookup.manual || lookup.postal,
        initialValues: lookup.available.flatMap(side => initial[side].map(entry => entry.value)),
        busy, draft, entryInvalid, mode, change, retained,
        describe: record => projectLookupSelections(option[lookup.available[0] + 'Filter'], record)[0],
    };
    const readManual = raw => {
        const projected = Object.fromEntries(lookup.available.map(side =>
            [side, projectManualSelection(option[side + 'Filter'], raw)]));
        const first = Object.values(projected).find(Boolean);
        return first ? [{
            id: String(first.value), label: first.label, selection: first.record, projected,
            allowed: Object.fromEntries(lookup.available.map(side => [side, Boolean(projected[side])])),
        }] : [];
    };

    useEffect(() => {
        if (!target || !isOpen || lookup.manual) return;
        const request = {live: true};
        session.current = request;
        setReady(false);
        const targeting = {
            ...choiceProps,
            registerStage(stage) {
                request.stage = stage;
                return () => {
                    if (request.stage === stage) request.stage = null;
                };
            },
        };
        lookup.open({
            target,
            targeting,
            registerApply: () => undefined,
            registerClose(close, disabled, isOpen) {
                request.close = disabled ? null : close;
                request.isOpen = isOpen;
                if (request.live) setReady(!disabled);
            },
            registerValidation(validate) {
                request.validate = validate;
                return () => {
                    if (request.validate === validate) request.validate = null;
                };
            },
            captureSelection(payload) {
                if (!request.capture) return false;
                request.capture(payload);
                return true;
            },
        }).then(() => {
            if (!request.live || request.dismissed) return;
            setReady(false);
            setError('Could not open targeting values.');
        }).catch(() => {
            if (request.live) {
                setReady(false);
                setError('Could not open targeting values.');
            }
        });
        return () => {
            request.live = false;
            if (request.isOpen?.()) request.close?.();
        };
    }, [target, isOpen, attempt]);

    const dismiss = async () => {
        const request = session.current;
        if (request?.isOpen?.() && !request.close) return;
        if (request) request.dismissed = true;
        const closed = await request?.close?.();
        if (closed !== false) latest.current.onClose();
        else if (request) request.dismissed = false;
    };

    const apply = async event => {
        const request = session.current;
        if (busy.value || entryInvalid.value) return;
        if (!request && !lookup.manual) return;
        busy.value = true;
        setPending(true);
        setError('');
        try {
            const updated = {...initial};
            const picked = {include: [], exclude: []};
            const changes = [...draft.value.values()];
            for (const side of lookup.available) {
                const removed = new Set(changes.flatMap(({row}) => match(row, side).map(entry => entry.value)));
                const added = changes.filter(entry => entry.side === side).map(entry => entry.row);
                if (added.length && lookup.manual) {
                    picked[side] = added.map(row => row.projected[side]).filter(Boolean);
                } else if (added.length) {
                    if (!lookup.isCurrent() || !request.stage || !request.validate) throw new Error();
                    let payload;
                    request.capture = value => { payload = value; };
                    const seed = lookup.seeds?.[side];
                    await request.validate(() => request.stage(added, side, seed), event, seed);
                    request.capture = null;
                    picked[side] = projectLookupSelections(option[side + 'Filter'], payload);
                    if (!picked[side].length) throw new Error();
                }
                updated[side] = mergeSelections(option[side + 'Filter'],
                    initial[side].filter(entry => !removed.has(entry.value)), picked[side]);
            }
            if (!lookup.isCurrent() || !latest.current.onApply(option, initial, updated, picked)) {
                throw new Error();
            }
            await dismiss();
        } catch {
            setError('Could not apply targeting. Check the current values or close and reopen the drawer.');
        } finally {
            if (request) request.capture = null;
            busy.value = false;
            setPending(false);
        }
    };

    const changed = draft.value.size > 0;
    return <ListPageDrawer isOpen={isOpen} title={'Edit ' + option.label} size={listPageDrawerSizes.wide}
        className="forge-report-sidebar-targeting-drawer" onClose={dismiss} onClosed={onClosed}
        canEscapeKeyClose={!pending && (ready || Boolean(error))}
        canOutsideClickClose={!pending && (ready || Boolean(error))} isCloseButtonShown={!pending && (ready || Boolean(error))}>
        {lookup.manual ? <ListPageDrawerBody><TargetingChoiceEntry choices={choiceProps} label={option.label}
            placeholder={(option.includeFilter || option.excludeFilter)?.manualPlaceholder || 'Enter a value'} read={readManual}/>
        </ListPageDrawerBody> : <div className="forge-report-inline-lookup" ref={setTarget}/>}
        {!ready && !error && <ListPageDrawerBody><Typography as="p" typeRole="body" role="status">Loading targeting values…</Typography></ListPageDrawerBody>}
        {error && <div className="forge-report-targeting-feedback">
            <Typography as="p" typeRole="small" role="alert">{error}</Typography>
            {!ready && <Button variant="link" onClick={() => {
                setError('');
                setAttempt(current => current + 1);
            }}>Retry</Button>}
        </div>}
        <ListPageDrawerFooter actions={<>
            <Button variant="secondary" disabled={pending || (!ready && !error)} onClick={dismiss}>Cancel</Button>
            <Button variant="primary" disabled={!changed || !ready || pending || entryInvalid.value} onClick={apply}>Apply Targeting</Button>
        </>}/>
    </ListPageDrawer>;
}

function SidebarTargeting({categories, canBrowse, getSharedLookup, onBrowse, onApply, onChangeRows}) {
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
        setEditor({option, initial: option.selections, sharedLookup: getSharedLookup?.(option, option.selections)});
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
        {editor?.sharedLookup ? <SharedTargetingEditor isOpen={drawerOpen} editor={editor} lookup={editor.sharedLookup}
            onApply={onApply} onClose={() => setDrawerOpen(false)} onClosed={restoreFocus}/>
            : editor && <TargetingEditor isOpen={drawerOpen} editor={editor} canBrowse={canBrowse} onBrowse={onBrowse}
                onApply={onApply} onClose={() => setDrawerOpen(false)} onClosed={restoreFocus}/>}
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
